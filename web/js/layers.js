// Satellite texture and terrain relief, streamed as tiles.
//
// Both layers are drawn over the filled countries through the stencil buffer, so they appear
// only on places the player has visited, and only those tiles are ever requested. Texture
// replaces the fill colour; relief brightens or darkens whatever is beneath it, so the two
// work alone or together.
import * as THREE from "three";
import { toVector } from "./geometry.js";

const LEVELS = 6;             // level 5 is 128 x 64 tiles, each lower level half that
const KEEP = 96;              // tiles kept in memory per layer
const MAX_LOADING = 8;
const columns = (level) => 4 << level;
const keyOf = (level, x, y) => level * 65536 + y * 256 + x;

const VERTEX = /* glsl */ `
  varying vec3 vN; varying vec3 vEarth; varying vec2 vUv;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vN = world.xyz; vEarth = position; vUv = uv;
    gl_Position = projectionMatrix * viewMatrix * world;
  }`;

const TEXTURE_FRAGMENT = /* glsl */ `
  varying vec3 vN; varying vec2 vUv; uniform sampler2D map;
  void main() {
    vec3 n = normalize(vN); hideFarSide(n);
    vec3 c = pow(texture2D(map, vUv).rgb, vec3(0.78)) * 1.12; // the source is dark on screen
    gl_FragColor = vec4(light(c, n), 1.0);
  }`;

const RELIEF_FRAGMENT = /* glsl */ `
  varying vec3 vN; varying vec3 vEarth; varying vec2 vUv; uniform sampler2D map;
  uniform mat3 turn;
  void main() {
    vec3 n = normalize(vN); hideFarSide(n);
    vec2 v = clamp((texture2D(map, vUv).rg * 255.0 - 128.0) / 127.0, -0.98, 0.98);
    vec2 slope = v / sqrt(1.0 - v * v);
    vec3 up = normalize(vEarth);
    vec3 east = normalize(vec3(up.z, 0.0, -up.x) + vec3(1e-7, 0.0, 0.0));
    vec3 tilted = turn * normalize(up - 0.62 * (slope.x * east + slope.y * cross(up, east)));
    vec3 sun = normalize(vec3(-0.45, 0.6, 0.75));
    float change = dot(tilted, sun) - dot(n, sun);
    // Blended as 2 * this * what is underneath, so 0.5 leaves it alone.
    gl_FragColor = vec4(vec3(clamp(0.5 + change * (change < 0.0 ? 0.62 : 0.5), 0.12, 0.95)), 1.0);
  }`;

export class Layers {
  constructor(shared, shading, redraw) {
    this.shared = shared;
    this.shading = shading;
    this.redraw = redraw;
    this.group = new THREE.Group();
    this.turn = { value: new THREE.Matrix3() };
    this.wanted = new Map(); // finest tile number -> how many shown places need it
    this.shapes = new Map(); // key -> { geometry, centre, radius }
    this.layers = {
      texture: { on: false, tiles: new Map(), order: 2.2 },
      relief: { on: false, tiles: new Map(), order: 2.6 },
    };
    this.loading = 0;
    this.tick = 0;
  }

  async set(name, on) {
    this.layers[name].on = on;
    if (on && !this.index) {
      this.index ??= fetch("tiles/index.json").then((r) => {
        if (!r.ok) throw new Error(`tiles/index.json: ${r.status}`);
        return r.json();
      });
      try {
        const { tiles } = await this.index;
        this.exists = new Set(tiles);
        this.#collect();
      } catch (err) {
        console.error(err);
        this.index = null;
        this.layers[name].on = false;
        this.redraw();
        return false;
      }
    }
    this.redraw();
    return true;
  }

  // `tiles` are the finest-level tiles a shown place covers.
  add(tiles) { for (const t of tiles) this.wanted.set(t, (this.wanted.get(t) ?? 0) + 1); this.#collect(); }

  remove(tiles) {
    for (const t of tiles) {
      const n = this.wanted.get(t) - 1;
      if (n) this.wanted.set(t, n); else this.wanted.delete(t);
    }
    this.#collect();
  }

  // Every tile, at any level, that holds part of a shown place.
  #collect() {
    this.needed = new Set();
    if (!this.exists) return;
    for (const t of this.wanted.keys()) {
      if (!this.exists.has(t)) continue;
      let x = t % 128, y = Math.floor(t / 128);
      for (let level = LEVELS - 1; level >= 0; level--, x >>= 1, y >>= 1) this.needed.add(keyOf(level, x, y));
    }
  }

  // Choose and place tiles for this frame. `pixels` is screen pixels per radian at distance 1.
  update(camera, earth, distance, pixels) {
    this.tick++;
    this.turn.value.setFromMatrix4(earth.matrixWorld);
    const view = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(earth.matrixWorld);
    const frustum = new THREE.Frustum().setFromProjectionMatrix(view);
    const eye = camera.position.clone().applyQuaternion(earth.quaternion.clone().invert());
    const queue = [];
    for (const layer of Object.values(this.layers)) {
      for (const tile of layer.tiles.values()) if (tile.mesh) tile.mesh.visible = false;
      if (!layer.on || !this.exists) continue;
      const seen = (key, level, x, y) => {
        if (!this.needed.has(key)) return false;
        const s = this.#shape(key, level, x, y);
        // over the horizon, or out of frame
        if (s.centre.angleTo(eye) - s.angle > Math.acos(1 / distance)) return false;
        return frustum.intersectsSphere(s.sphere);
      };
      const visit = (level, x, y) => {
        const key = keyOf(level, x, y);
        const s = this.#shape(key, level, x, y);
        const near = Math.max(distance - 1, eye.distanceTo(s.centre) - s.sphere.radius);
        const sharpEnough = 675 / (Math.PI / 2 / (1 << level)) >= 0.8 * pixels / near;
        const tile = this.#tile(layer, key);
        tile.used = this.tick;
        if (level < LEVELS - 1 && !sharpEnough) {
          const kids = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([i, j]) => [level + 1, 2 * x + i, 2 * y + j])
            .filter((k) => seen(keyOf(...k), ...k));
          // Swap in the finer tiles only when all of them are ready, so there are no holes.
          const ready = kids.filter((k) => { const t = this.#tile(layer, keyOf(...k)); t.used = this.tick; return t.state === "ready"; });
          if (ready.length === kids.length) { for (const k of kids) visit(...k); return; }
          for (const k of kids) {
            const t = this.#tile(layer, keyOf(...k));
            if (t.state === "new") queue.push([level + 1, layer, t, k]);
          }
        }
        if (tile.state === "ready") tile.mesh.visible = true;
        else if (tile.state === "new") queue.push([level, layer, tile, [level, x, y]]);
      };
      for (let y = 0; y < 2; y++) for (let x = 0; x < 4; x++) if (seen(keyOf(0, x, y), 0, x, y)) visit(0, x, y);
    }
    queue.sort((a, b) => a[0] - b[0]);
    for (const [, layer, tile, place] of queue) {
      if (this.loading >= MAX_LOADING) break;
      this.#load(layer, tile, place);
    }
    this.#evict();
  }

  #tile(layer, key) {
    let tile = layer.tiles.get(key);
    if (!tile) layer.tiles.set(key, tile = { state: "new", used: 0 });
    return tile;
  }

  async #load(layer, tile, [level, x, y]) {
    tile.state = "loading";
    this.loading++;
    const name = layer === this.layers.texture ? "texture" : "relief";
    try {
      const r = await fetch(`tiles/${name}/${level}/${x}_${y}.webp`);
      if (!r.ok) throw new Error(`tile ${name} ${level}/${x}_${y}: ${r.status}`);
      const image = await createImageBitmap(await r.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
      const texture = name === "texture" ? new THREE.Texture(image) : slopeTexture(image);
      texture.flipY = false;
      texture.generateMipmaps = true;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.anisotropy = 4;
      texture.needsUpdate = true;
      if (name === "texture") texture.onUpdate = () => image.close();
      tile.mesh = this.#mesh(name, layer, texture, this.#shape(keyOf(level, x, y), level, x, y));
      tile.state = "ready";
    } catch (err) {
      console.warn(err.message);
      tile.state = "failed";
      setTimeout(() => { if (tile.state === "failed") { tile.state = "new"; this.redraw(); } }, 10000);
    }
    this.loading--;
    this.redraw();
  }

  #mesh(name, layer, texture, shape) {
    const relief = name === "relief";
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: this.shading + (relief ? RELIEF_FRAGMENT : TEXTURE_FRAGMENT),
      uniforms: { map: { value: texture }, camera: this.shared.camera, turn: this.turn },
      transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
      stencilWrite: true, stencilFunc: THREE.EqualStencilFunc, stencilRef: 1,
      ...(relief && {
        blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.SrcColorFactor,
        blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      }),
    });
    const mesh = new THREE.Mesh(shape.geometry, material);
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.renderOrder = layer.order;
    this.group.add(mesh);
    return mesh;
  }

  #evict() {
    for (const layer of Object.values(this.layers)) {
      const limit = layer.on ? KEEP : 0;
      const old = [...layer.tiles].filter(([, t]) => t.state === "ready" && t.used < this.tick).sort((a, b) => a[1].used - b[1].used);
      let ready = 0;
      for (const t of layer.tiles.values()) if (t.state === "ready") ready++;
      for (const [key, tile] of old) {
        if (ready <= limit) break;
        tile.mesh.removeFromParent();
        tile.mesh.material.uniforms.map.value.dispose();
        tile.mesh.material.dispose();
        layer.tiles.delete(key);
        ready--;
      }
    }
  }

  // The patch of sphere a tile covers, shared by both layers.
  #shape(key, level, x, y) {
    let shape = this.shapes.get(key);
    if (shape) return shape;
    const size = 360 / columns(level);
    const n = level > 2 ? 12 : 32;
    const west = -180 + x * size, north = 90 - y * size;
    const positions = [], uvs = [], index = [];
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) {
        positions.push(...toVector(west + size * i / n, north - size * j / n));
        uvs.push((1 + 675 * i / n) / 677, (1 + 675 * j / n) / 677); // inside the one-pixel border
        if (i < n && j < n) {
          const a = j * (n + 1) + i;
          index.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2);
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(index);
    const centre = toVector(west + size / 2, north - size / 2);
    let radius = 0;
    const p = new THREE.Vector3();
    for (let i = 0; i < positions.length; i += 3) radius = Math.max(radius, p.fromArray(positions, i).distanceTo(centre));
    shape = { geometry, centre, angle: 2 * Math.asin(Math.min(1, radius / 2)), sphere: new THREE.Sphere(centre, radius) };
    this.shapes.set(key, shape);
    return shape;
  }
}

// Relief tiles hold the east slope above the north slope; pack them side by side in two channels.
function slopeTexture(image) {
  const { width: w, height } = image, h = height / 2;
  const canvas = new OffscreenCanvas(w, height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(image, 0, 0);
  image.close();
  const from = context.getImageData(0, 0, w, height).data;
  const to = new Uint8Array(w * h * 2);
  for (let i = 0, half = w * h * 4; i < w * h; i++) {
    to[2 * i] = from[4 * i];
    to[2 * i + 1] = from[4 * i + half];
  }
  const texture = new THREE.DataTexture(to, w, h, THREE.RGFormat);
  texture.unpackAlignment = 1;
  return texture;
}

// Finest-level tiles touched by a triangle given as three [lon, lat] points.
export function tilesUnder(a, b, c, into) {
  const col = (lon) => Math.max(0, Math.min(127, Math.floor((lon + 180) / 2.8125)));
  const row = (lat) => Math.max(0, Math.min(63, Math.floor((90 - lat) / 2.8125)));
  const x1 = col(Math.max(a.x, b.x, c.x)), y1 = row(Math.min(a.y, b.y, c.y));
  for (let y = row(Math.max(a.y, b.y, c.y)); y <= y1; y++) {
    for (let x = col(Math.min(a.x, b.x, c.x)); x <= x1; x++) into.add(x + 128 * y);
  }
}

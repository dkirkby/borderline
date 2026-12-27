// Satellite texture, terrain relief and city lights, streamed as tiles.
//
// All layers are drawn over the filled countries through the stencil buffer, so they appear
// only on places the player has visited, and only those tiles are ever requested. Texture
// replaces the fill colour; relief brightens or darkens whatever is beneath it; lights cover
// only the built-up areas, as streets and buildings by day and warm lights by night. They work
// alone or together.
import * as THREE from "three";
import { toVector } from "./geometry.js";
import { urbanTexture, URBAN_SIZE } from "./urban.js";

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

const SLOPES = /* glsl */ `
  uniform mat3 turn;
  // How much the lie of the land brightens or darkens it, where 0.5 is no change. \`two\` is from a relief tile.
  float shade(vec2 two, vec3 earth, vec3 n) {
    vec2 v = clamp((two * 255.0 - 128.0) / 127.0, -0.98, 0.98);
    vec2 slope = v / sqrt(1.0 - v * v);
    vec3 up = normalize(earth);
    vec3 east = normalize(vec3(up.z, 0.0, -up.x) + vec3(1e-7, 0.0, 0.0));
    vec3 tilted = turn * normalize(up - 0.62 * (slope.x * east + slope.y * cross(up, east)));
    vec3 sun = normalize(vec3(-0.45, 0.6, 0.75));
    float change = dot(tilted, sun) - dot(n, sun);
    return clamp(0.5 + change * (change < 0.0 ? 0.62 : 0.5), 0.12, 0.95);
  }`;

const RELIEF_FRAGMENT = SLOPES + /* glsl */ `
  varying vec3 vN; varying vec3 vEarth; varying vec2 vUv; uniform sampler2D map;
  void main() {
    vec3 n = normalize(vN); hideFarSide(n);
    gl_FragColor = vec4(vec3(shade(texture2D(map, vUv).rg, vEarth, n)), 1.0); // blended as 2 * this * what is underneath
  }`;

// The made-up city at a size that suits the zoom. Zoomed right in, a block is about 100 m. Zoomed
// out, blocks double in size as needed to stay 2 to 4 pixels across, fading from one size to the next.
// The ground is split into districts. Each turns its streets by an angle read from smooth noise over
// the sphere, so streets nearly line up from one district to the next but drift with distance.
const CITY = /* glsl */ `
  varying vec3 vN; varying vec3 vEarth; varying vec2 vUv;
  uniform sampler2D map;     // r: light, g: root of its glow
  uniform sampler2D urban;
  uniform float density;     // device pixels per screen pixel
  uniform vec3 sunward; uniform float clock;
  const float SMALLEST = 1.0 / 2048.0; // least size of the pattern, in earth radii: 3.1 km
  const float ACROSS = 51.0;           // screen pixels it should cover, at least
  const float DISTRICT = 0.9;          // size of a district, as a share of the pattern

  vec3 random(ivec3 at) { // three values from 0 to 1 (pcg3d, Jarzynski and Olano 2020)
    uvec3 v = uvec3(at) * 1664525u + 1013904223u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    v ^= v >> 16u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    return vec3(v >> 8u) / 16777216.0;
  }
  float noise(vec3 p) {
    ivec3 i = ivec3(floor(p)); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    vec4 a = vec4(random(i).x, random(i + ivec3(1, 0, 0)).x, random(i + ivec3(0, 1, 0)).x, random(i + ivec3(1, 1, 0)).x);
    vec4 b = vec4(random(i + ivec3(0, 0, 1)).x, random(i + ivec3(1, 0, 1)).x, random(i + ivec3(0, 1, 1)).x, random(i + ivec3(1)).x);
    vec4 c = mix(a, b, f.z);
    return mix(mix(c.x, c.y, f.x), mix(c.z, c.w, f.x), f.y);
  }
  // at is a place on one side of a cube round the globe; pixel is a device pixel in earth radii.
  vec4 pattern(vec2 at, int side, float size, float pixel) {
    float cell = DISTRICT * size;
    vec2 here = at / cell, corner = floor(here);
    vec2 centre = vec2(0.0), beside = vec2(0.0);
    float near = 1e9, next = 1e9;
    ivec2 id = ivec2(0);
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      ivec2 k = ivec2(corner) + ivec2(i, j);
      vec2 c = vec2(k) + 0.1 + 0.8 * random(ivec3(k, side)).xy;
      float d = dot(here - c, here - c);
      if (d < near) { next = near; beside = centre; near = d; centre = c; id = k; }
      else if (d < next) { next = d; beside = c; }
    }
    vec3 on = side < 2 ? vec3(1.0, centre * cell) : side < 4 ? vec3(centre.y * cell, 1.0, centre.x * cell) : vec3(centre * cell, 1.0);
    on = normalize(on) * (side % 2 == 0 ? 1.0 : -1.0) / cell;
    float turn = 6.2832 * (0.75 * noise(on / 8.0) + 0.25 * noise(on / 2.5 + 31.0));
    vec2 from = (here - centre) * DISTRICT;
    from = vec2(from.x * cos(turn) + from.y * sin(turn), from.y * cos(turn) - from.x * sin(turn));
    float texels = pixel * ${URBAN_SIZE}.0 / size;
    vec4 c = textureLod(urban, from + random(ivec3(id, side + 6)).xy, log2(max(texels, 1.0)));
    // Lighter and darker neighbourhoods, so a big city is not one even grey
    c.r *= 0.78 + 0.3 * noise(vec3(at, float(side)) / size * vec3(1.7, 1.7, 0.0) + 7.0) + 0.14 * random(ivec3(id, side + 12)).x;
    // An avenue between districts, one pixel wide or its real width
    float edge = (next - near) / (2.0 * distance(centre, beside)) * cell;
    float avenue = 1.0 - smoothstep(0.5, 1.2, edge / max(pixel * 0.7, size * 1.3 / ${URBAN_SIZE}.0));
    return mix(c, vec4(0.32, 0.35, 0.95, c.a), 0.8 * avenue);
  }
  float pixelSize(vec3 e) { return max(length(dFdx(e)), length(dFdy(e))); }
  vec4 city(vec3 e, float pixel) {
    vec3 a = abs(e); // laying it on the sides of a cube keeps it nearly square everywhere
    vec2 at; int side;
    if (a.x > a.y && a.x > a.z) { at = e.yz / e.x; side = e.x > 0.0 ? 0 : 1; }
    else if (a.y > a.z) { at = e.zx / e.y; side = e.y > 0.0 ? 2 : 3; }
    else { at = e.xy / e.z; side = e.z > 0.0 ? 4 : 5; }
    float zoom = max(0.0, log2(pixel * density * ACROSS / SMALLEST));
    float size = SMALLEST * exp2(floor(zoom)), blend = smoothstep(0.35, 0.65, fract(zoom));
    if (blend <= 0.0) return pattern(at, side, size, pixel);
    if (blend >= 1.0) return pattern(at, side, 2.0 * size, pixel);
    return mix(pattern(at, side, size, pixel), pattern(at, side, 2.0 * size, pixel), blend);
  }
`;

const URBAN_FRAGMENT = CITY + /* glsl */ `
  void main() {
    vec3 n = normalize(vN); hideFarSide(n);
    vec3 e = normalize(vEarth);
    float pixel = pixelSize(e);
    float lit = texture2D(map, vUv).r;
    float day = 1.0 - clock * nightfall(dot(e, sunward));
    if (lit < 0.004 || day < 0.004) discard;
    vec4 c = city(e, pixel);
    // Bright areas are solid city. Dimmer ones are scattered blocks with the land showing between.
    float cover = smoothstep(0.6 * c.a, 0.6 * c.a + 0.16, 1.4 * lit) * day;
    vec3 tint = mix(vec3(0.90, 0.96, 1.04), vec3(1.08, 0.98, 0.87), c.g);
    gl_FragColor = vec4(light(c.r * tint, n), 0.94 * cover);
  }`;

const LIGHTS_FRAGMENT = CITY + SLOPES + /* glsl */ `
  uniform sampler2D relief;  // the relief tile here, or a coarser one
  uniform vec3 within;       // its place in that tile: scale and offset. The scale is 0 with no relief
  void main() {
    vec3 n = normalize(vN); hideFarSide(n);
    vec3 e = normalize(vEarth);
    float night = clock * nightfall(dot(e, sunward));
    float pixel = pixelSize(e);
    vec2 t = texture2D(map, vUv).rg;
    if (night < 0.004 || t.g < 0.01) discard;
    // Closer than the data's own detail, the light gathers along the streets and the haze thins.
    float near = smoothstep(0.5, 3.5, log2(7.3e-5 / pixel));
    float lamp = city(e, pixel).b;
    float level = 0.85 * t.r * mix(0.45 + 1.1 * lamp, 0.10 + 1.30 * lamp * lamp, near) + mix(0.6, 0.20, near) * t.g * t.g;
    vec3 warm = mix(vec3(1.0, 0.50, 0.16), vec3(1.0, 0.86, 0.60), smoothstep(0.15, 1.0, level));
    float slope = within.x > 0.0 ? 2.0 * shade(texture2D(relief, vUv * within.x + within.yz).rg, vEarth, n) : 1.0;
    gl_FragColor = vec4(min(min(warm * level, 1.0) * slope, 1.0) * night, 1.0);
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
      lights: { on: false, tiles: new Map(), order: 2.4 },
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
        const { tiles, lights } = await this.index;
        this.exists = new Set(tiles);
        this.layers.lights.exists = withParents(lights); // the other layers cover all land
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
    this.needed = withParents(this.exists ? [...this.wanted.keys()].filter((t) => this.exists.has(t)) : []);
  }

  // Choose and place tiles for this frame. `pixels` is screen pixels per radian at distance 1.
  update(camera, earth, distance, pixels) {
    this.tick++;
    this.turn.value.setFromMatrix4(earth.matrixWorld);
    const view = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(earth.matrixWorld);
    const frustum = new THREE.Frustum().setFromProjectionMatrix(view);
    const eye = camera.position.clone().applyQuaternion(earth.quaternion.clone().invert());
    const queue = [], lit = [];
    for (const layer of Object.values(this.layers)) {
      for (const tile of layer.tiles.values()) if (tile.mesh) tile.mesh.visible = false;
      if (!layer.on || !this.exists) continue;
      const seen = (key, level, x, y) => {
        if (!this.needed.has(key) || layer.exists?.has(key) === false) return false;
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
        if (tile.state === "ready") {
          tile.mesh.visible = true;
          if (layer === this.layers.lights) lit.push([tile, level, x, y]);
        }
        else if (tile.state === "new") queue.push([level, layer, tile, [level, x, y]]);
      };
      for (let y = 0; y < 2; y++) for (let x = 0; x < 4; x++) if (seen(keyOf(0, x, y), 0, x, y)) visit(0, x, y);
    }
    for (const [tile, ...place] of lit) this.#shadeLights(tile, ...place);
    queue.sort((a, b) => a[0] - b[0]);
    for (const [, layer, tile, place] of queue) {
      if (this.loading >= MAX_LOADING) break;
      this.#load(layer, tile, place);
    }
    this.#evict();
  }

  // The relief layer lies under the night lights, so they shade themselves, with the finest relief loaded so far.
  #shadeLights(tile, level, x, y) {
    const { relief, within } = tile.mesh.lights.uniforms;
    const { on, tiles } = this.layers.relief;
    relief.value = null;
    within.value.set(0, 0, 0);
    for (let up = 0; on && up <= level; up++) {
      const over = tiles.get(keyOf(level - up, x >> up, y >> up));
      if (over?.state !== "ready") continue;
      over.used = this.tick;
      const scale = 1 / (1 << up);
      const offset = (n) => (1 - scale + 675 * scale * (n & ((1 << up) - 1))) / 677; // tiles have a one-pixel border
      relief.value = over.mesh.material.uniforms.map.value;
      within.value.set(scale, offset(x), offset(y));
      return;
    }
  }

  #tile(layer, key) {
    let tile = layer.tiles.get(key);
    if (!tile) layer.tiles.set(key, tile = { state: "new", used: 0 });
    return tile;
  }

  async #load(layer, tile, [level, x, y]) {
    tile.state = "loading";
    this.loading++;
    const name = Object.keys(this.layers).find((n) => this.layers[n] === layer);
    try {
      const r = await fetch(`tiles/${name}/${level}/${x}_${y}.webp`);
      if (!r.ok) throw new Error(`tile ${name} ${level}/${x}_${y}: ${r.status}`);
      const image = await createImageBitmap(await r.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
      const texture = name === "texture" ? new THREE.Texture(image) : pairTexture(image);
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
    if (name === "lights") return this.#lights(layer, texture, shape);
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

  // Buildings under the relief and the night shadow, and lights above both.
  #lights(layer, texture, shape) {
    this.urban ??= { value: urbanTexture() };
    const { camera, sunward, clock, density } = this.shared;
    const both = new THREE.Object3D();
    both.visible = false;
    for (const [fragment, order, blend] of [
      [URBAN_FRAGMENT, layer.order, {}],
      [LIGHTS_FRAGMENT, 2.97, { // screen: adds light without going past white
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcColorFactor,
        blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      }],
    ]) {
      const mesh = new THREE.Mesh(shape.geometry, new THREE.ShaderMaterial({
        vertexShader: VERTEX, fragmentShader: this.shading + fragment,
        uniforms: { map: { value: texture }, urban: this.urban, camera, sunward, clock, density,
          turn: this.turn, relief: { value: null }, within: { value: new THREE.Vector3() } },
        transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
        stencilWrite: true, stencilFunc: THREE.EqualStencilFunc, stencilRef: 1, ...blend,
      }));
      mesh.frustumCulled = false;
      mesh.renderOrder = order;
      both.add(mesh);
      both.lights = mesh.material; // the last one
    }
    this.group.add(both);
    return both;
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
        tile.mesh.traverse(({ material }) => { material?.uniforms.map.value.dispose(); material?.dispose(); });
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

// Finest-level tiles given as x + 128 * y, and every coarser tile over them, as keys.
function withParents(tiles) {
  const all = new Set();
  for (const t of tiles) {
    let x = t % 128, y = Math.floor(t / 128);
    for (let level = LEVELS - 1; level >= 0; level--, x >>= 1, y >>= 1) all.add(keyOf(level, x, y));
  }
  return all;
}

// Relief tiles hold the east slope above the north slope, and light tiles the light above its
// glow. Put the two halves in two channels.
function pairTexture(image) {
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

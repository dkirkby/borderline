// The globe: a true perspective camera above a unit sphere, which is exactly the
// general (vertical) perspective projection. View state is an orientation quaternion
// plus a viewing height, so tilt or a texture map can be added without changing callers.
import * as THREE from "three";
import { Layers } from "./layers.js";
import { Waterlines } from "./waterlines.js";
import { CityLabels } from "./cities.js";
import { fillGeometry, atlasGeometry, outlineGeometry, pathGeometry, ferryGeometry, waterGeometry, toVector, DEG } from "./geometry.js";

THREE.ColorManagement.enabled = false; // colours below are plain sRGB

const HALF_FOV = 17.5 * DEG;
const MIN_HEIGHT = 0.004, MAX_HEIGHT = 5; // in earth radii
export const START_HEIGHT = 2.9;

const INK = { 1: "#e2b544", 2: "#d98293", 3: "#86ab62", 4: "#df9160", 5: "#a08cc2", 6: "#bcc457", 7: "#cf7461" };

const SHADING = /* glsl */ `
  uniform float camera;     // distance from the centre of the earth, in radii
  vec3 light(vec3 color, vec3 n) {
    float sun = max(dot(n, normalize(vec3(-0.45, 0.6, 0.75))), 0.0);
    float facing = clamp(dot(n, normalize(vec3(0.0, 0.0, camera) - n)), 0.0, 1.0);
    float level = 0.70 + 0.33 * sun;
    level *= mix(0.78, 1.0, smoothstep(0.0, 0.5, facing));
    vec3 shadowTint = mix(vec3(0.92, 0.96, 1.0), vec3(1.0), smoothstep(0.55, 1.0, level));
    return min(color * level * shadowTint, vec3(1.0));
  }
  // How dark it is where the sun's height has this sine: from 0 at sunset to 1 when the sun is
  // 14 degrees down.
  float nightfall(float sine) { return 1.0 - smoothstep(-0.24, 0.02, sine); }
  void hideFarSide(vec3 n) { if (n.z * camera < 1.0) discard; }
`;

// For layers drawn as one sheet over the whole screen.
const SHEET_VERTEX = `varying vec2 ndc; void main() { ndc = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const SHEET = /* glsl */ `
  varying vec2 ndc;
  uniform vec2 halfSize;    // tangent of the half field of view, per axis
  uniform vec2 offset;      // where the view centre sits, from mid-screen
  // The point on the globe under this pixel. Returns 0 off the globe, with a soft edge.
  float surface(out vec3 n) {
    vec3 ray = normalize(vec3((ndc - offset) * halfSize, -1.0));
    float b = camera * ray.z;               // ray from (0, 0, camera)
    float miss = sqrt(max(camera * camera - b * b, 0.0)); // closest approach to the centre
    float soft = fwidth(miss);
    n = normalize(vec3(0.0, 0.0, camera) + ray * (-b - sqrt(max(1.0 - miss * miss, 0.0))));
    return 1.0 - smoothstep(1.0 - soft, 1.0, miss);
  }
`;

const BASE = {
  vertexShader: SHEET_VERTEX,
  fragmentShader: SHADING + SHEET + /* glsl */ `
    uniform mat3 toEarth;
    uniform vec3 plaster;
    uniform vec3 ink;
    uniform vec3 route;
    uniform vec2 crossed; // on a trip around the world: the longitude it began at, and degrees covered since, east positive
    uniform float touring; // 1 on such a trip, else 0
    float gridLine(float value, float width) {
      float d = abs(fract(value - 0.5) - 0.5) / max(width, 1e-7);
      return 1.0 - smoothstep(0.5, 1.5, d);
    }
    void main() {
      vec3 n;
      float inside = surface(n);
      vec3 e = toEarth * n;
      float lat = degrees(asin(clamp(e.y, -1.0, 1.0)));
      float lon = degrees(atan(e.x, e.z));
      // derivative of longitude without the jump at 180 degrees
      vec2 dl = vec2(dFdx(e.x) * e.z - dFdx(e.z) * e.x, dFdy(e.x) * e.z - dFdy(e.z) * e.x)
                / max(dot(e.xz, e.xz), 1e-6);
      float perPixel = degrees(length(dl));
      float meridians = gridLine(lon / 15.0, perPixel / 15.0) * step(abs(lat), 75.0);
      float lines = max(gridLine(lat / 15.0, fwidth(lat) / 15.0) * step(abs(lat), 82.0), meridians);
      vec3 color = mix(plaster, ink, lines * 0.16);
      // Meridians the player has crossed, and a heavier one to start and finish at
      float along = mod((lon - crossed.x) * sign(crossed.y), 360.0);
      float off = abs(mod(lon - crossed.x + 180.0, 360.0) - 180.0) / max(perPixel, 1e-7);
      float start = (1.0 - smoothstep(0.7, 1.7, off)) * step(abs(lat), 82.0);
      color = mix(color, route, touring * max(meridians * step(along + 0.001, abs(crossed.y)) * 0.42, start * 0.75));
      gl_FragColor = vec4(light(color, n), inside);
      if (inside <= 0.0) discard;
    }`,
};

// A dark veil over the night side: everything under it is darker and has less contrast.
const NIGHT = {
  vertexShader: SHEET_VERTEX,
  fragmentShader: SHADING + SHEET + /* glsl */ `
    uniform vec3 sun; uniform vec3 color; uniform float strength;
    void main() {
      vec3 n;
      float inside = surface(n);
      gl_FragColor = vec4(color, inside * nightfall(dot(n, sun)) * strength);
    }`,
};

const SURFACE_VERTEX = /* glsl */ `
  varying vec3 vN;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vN = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }`;

const FILL = {
  vertexShader: SURFACE_VERTEX,
  fragmentShader: SHADING + /* glsl */ `
    varying vec3 vN; uniform vec3 color; uniform float opacity;
    void main() {
      vec3 n = normalize(vN); hideFarSide(n);
      gl_FragColor = vec4(light(color, n), opacity);
    }`,
};

// A whole body of water, let through more or less
const SEA = {
  vertexShader: SURFACE_VERTEX,
  fragmentShader: FILL.fragmentShader.replace("uniform float opacity;", "uniform float opacity; uniform float strength;").replace(", opacity)", ", opacity * strength)"),
};

// Every country at once, for studying the map
const ATLAS = {
  vertexShader: `attribute vec3 ink; varying vec3 vInk;` + SURFACE_VERTEX.replace("gl_Position", "vInk = ink; gl_Position"),
  fragmentShader: FILL.fragmentShader.replace("uniform vec3 color;", "varying vec3 vInk;").replace("light(color", "light(vInk"),
};
// Mark where countries are, so texture and relief are drawn only there.
const MARK = { stencilWrite: true, stencilRef: 1, stencilZPass: THREE.ReplaceStencilOp };

const WATER = {
  vertexShader: `attribute float near; varying float vNear;` + SURFACE_VERTEX.replace("gl_Position", "vNear = near; gl_Position"),
  fragmentShader: SHADING + /* glsl */ `
    varying vec3 vN; varying float vNear; uniform vec3 color; uniform float opacity;
    void main() {
      vec3 n = normalize(vN); hideFarSide(n);
      float a = clamp(vNear, 0.0, 1.0);
      gl_FragColor = vec4(light(color, n), opacity * 0.92 * a * a * (3.0 - 2.0 * a));
    }`,
};

const LINE = {
  vertexShader: /* glsl */ `
    attribute vec3 from; attribute vec3 to; attribute float coast;
    uniform vec2 pixels; uniform float width; varying vec3 vN;
    uniform float coasts; // which coasts to draw: 0 none, 1 all but those of undivided islands, 2 all (but never those marked 3)
    void main() {
      if (coast > coasts + 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; } // off the screen
      vec4 a = modelMatrix * vec4(from, 1.0), b = modelMatrix * vec4(to, 1.0);
      vec4 ca = projectionMatrix * viewMatrix * a, cb = projectionMatrix * viewMatrix * b;
      vec2 pa = ca.xy / ca.w * pixels, pb = cb.xy / cb.w * pixels;
      vec2 dir = pb - pa; float len = length(dir);
      dir = len > 1e-5 ? dir / len : vec2(1.0, 0.0);
      vec4 c = position.x < 0.5 ? ca : cb;
      vec2 off = dir * (position.x < 0.5 ? -1.0 : 1.0) * 0.35 + vec2(-dir.y, dir.x) * position.y;
      c.xy += off * width / pixels * c.w;
      vN = position.x < 0.5 ? a.xyz : b.xyz;
      gl_Position = c;
    }`,
  fragmentShader: SHADING + /* glsl */ `
    varying vec3 vN; uniform vec3 color; uniform float opacity;
    void main() { hideFarSide(normalize(vN)); gl_FragColor = vec4(color, opacity); }`,
};

// Ferries, as from ferryGeometry: all of them or only those used, which are stronger. They are magenta, as on sea
// charts, to tell them from the water lines.
const FERRY = {
  vertexShader: /* glsl */ `
    attribute vec3 from; attribute vec3 to; attribute vec2 along; attribute float used;
    uniform vec2 pixels; uniform float all;
    varying vec3 vN; varying float vAlong; varying vec2 vDot; varying float vUsed;
    void main() {
      if (used + all < 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; } // off the screen
      vec4 a = modelMatrix * vec4(from, 1.0), b = modelMatrix * vec4(to, 1.0);
      vec4 ca = projectionMatrix * viewMatrix * a, cb = projectionMatrix * viewMatrix * b;
      bool first = position.x < 0.5;
      vec4 c = first ? ca : cb;
      vDot = vec2(0.0);
      if (along.x < 0.0) {
        vDot = vec2(position.x * 2.0 - 1.0, position.y * 2.0);
        c.xy += vDot * mix(2.4, 3.6, used) / pixels * c.w;
      } else {
        vec2 dir = cb.xy / cb.w * pixels - ca.xy / ca.w * pixels; float len = length(dir);
        dir = len > 1e-5 ? dir / len : vec2(1.0, 0.0);
        c.xy += vec2(-dir.y, dir.x) * position.y * mix(1.5, 2.6, used) / pixels * c.w;
      }
      vN = first ? a.xyz : b.xyz;
      vAlong = first ? along.x : along.y;
      vUsed = used;
      gl_Position = c;
    }`,
  fragmentShader: SHADING + /* glsl */ `
    varying vec3 vN; varying float vAlong; varying vec2 vDot; varying float vUsed;
    uniform vec3 color; uniform vec3 strong; uniform float dash; // length of a dash and the gap after it, in radians
    void main() {
      hideFarSide(normalize(vN));
      if (dot(vDot, vDot) > 1.0 || (vAlong >= 0.0 && fract(vAlong / dash) > 0.6)) discard;
      gl_FragColor = vec4(mix(color, strong, vUsed), 1.0);
    }`,
};
const HULL_STRENGTH = 0.38; // how much of the color shows between scattered islands
const HULL_WATER = "#5b9fc4"; // what that color is over satellite texture
const DASH_PX = 9; // at least this long, with the gap after it, and up to twice that as the player zooms in

const ANCHOR = `<svg viewBox="0 0 24 24"><path d="M12 7.5v13M7.5 11h9M4.5 14c.4 4 3.5 6.5 7.5 6.5s7.1-2.5 7.5-6.5"/><circle cx="12" cy="5" r="2.5"/></svg>`;
const SHIP = `<svg viewBox="0 0 32 24"><path d="M2 14h28l-4 7H6z"/><path d="M6 14V8h5v6M13 14v-4h5v4M18 14v-4h5v4"/></svg>`;
const SEA_STRENGTH = { active: 0.62, visited: 0.34, hint: 0.3 };

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

export class Globe {
  constructor(canvas, labels, shapes, world) {
    this.canvas = canvas;
    this.labelLayer = labels;
    this.shapes = shapes;
    this.world = world;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, stencil: true });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // no conversion on output
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera();
    this.earth = new THREE.Group();
    this.scene.add(this.earth);
    this.height = START_HEIGHT;
    this.insets = [0, 0, 0]; // pixels covered by panels at the top, bottom and left
    this.lift = 0;        // view centre above mid-screen, as a fraction of half the height
    this.slide = 0;       // and to the right of it, as a fraction of half the width
    this.shared = { camera: { value: 1 }, pixels: { value: new THREE.Vector2(1, 1) },
      coasts: { value: 1 }, sunward: { value: new THREE.Vector3() }, clock: { value: 0 }, density: { value: this.renderer.getPixelRatio() } };
    this.places = new Map(); // name -> { fill, line, label }
    this.hulls = new Map(); // name -> mesh
    this.waters = new Map(); // name -> { mesh, label, from: [place] }
    this.ports = new Map();  // name -> label
    this.course = null;      // { line, core, ship, end, before } for Seafaring
    this.crossed = 0;        // see showCrossed
    this.names = [];         // labels for unvisited places while studying: { label, radius }
    this.fades = new Set();
    this.layers = new Layers(this.shared, SHADING, () => this.invalidate());
    this.earth.add(this.layers.group);
    this.reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
    this.onview = () => {};

    const sheet = { halfSize: { value: new THREE.Vector2() }, offset: { value: new THREE.Vector2() } };
    this.base = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.#material(BASE, {
      ...sheet, toEarth: { value: new THREE.Matrix3() },
      plaster: { value: new THREE.Color("#f3f3f0") }, ink: { value: new THREE.Color("#31505f") },
      route: { value: new THREE.Color("#b3362f") }, crossed: { value: new THREE.Vector2() }, touring: { value: 0 },
    }));
    this.base.frustumCulled = false;
    this.scene.add(this.base);
    this.night = new THREE.Mesh(this.base.geometry, this.#material(NIGHT, {
      ...sheet, sun: { value: new THREE.Vector3() }, color: { value: new THREE.Color("#1a2b45") }, strength: { value: 0.54 },
    }));
    this.night.renderOrder = 2.95; // over the surface, under the outlines of visited places
    this.night.frustumCulled = this.night.visible = false;
    this.scene.add(this.night);
    this.waterlines = new Waterlines({
      uniforms: { ...sheet, camera: this.shared.camera, density: this.shared.density,
        clock: this.shared.clock, sun: this.night.material.uniforms.sun }, vertexShader: SHEET_VERTEX, glsl: SHADING + SHEET,
    });
    this.scene.add(this.waterlines.mesh);

    this.#controls();
    new ResizeObserver(() => this.#resize()).observe(canvas);
    this.#resize();
    this.look([-20, 18]);
  }

  // ---- what is on the globe

  clear() {
    this.study(false);
    for (const { fill, line, core, label, filled } of this.places.values()) {
      if (filled) this.layers.remove(fill.geometry.userData.tiles);
      for (const m of [fill, line, core]) this.#drop(m);
      label.remove();
    }
    for (const { mesh, label } of this.waters.values()) { this.#drop(mesh); label.remove(); }
    this.places.clear();
    this.waters.clear();
    for (const label of this.ports.values()) label.remove();
    this.ports.clear();
    this.showCourse(null);
    this.showCrossed(null);
    this.ferries?.geometry.attributes.used.array.fill(0);
    if (this.ferries) this.ferries.geometry.attributes.used.needsUpdate = true;
    this.waiting = [];
    for (const mesh of this.hulls.values()) this.#drop(mesh);
    this.hulls.clear();
    this.fades.clear();
    this.invalidate();
  }

  // style: "active" | "visited" | "target" | "hint" (outline only)
  showPlace(name, style) {
    let item = this.places.get(name);
    if (!item) {
      const rings = this.shapes.outlines[name];
      const fill = new THREE.Mesh(fillGeometry(rings), this.#material(FILL, {
        color: { value: new THREE.Color() }, opacity: { value: 0 },
      }));
      Object.assign(fill.material, MARK);
      const line = new THREE.Mesh(outlineGeometry(rings, true, this.shapes.shores[name]), this.#material(LINE, {
        color: { value: new THREE.Color("#22343d") }, opacity: { value: 0 }, width: { value: 1 }, coasts: { value: 1 }, pixels: this.shared.pixels,
      }));
      // A light line inside the dark one keeps borders clear over satellite texture.
      const core = new THREE.Mesh(line.geometry, this.#material(LINE, {
        color: { value: new THREE.Color("#fbf7e6") }, opacity: { value: 0 }, width: { value: 1 }, coasts: line.material.uniforms.coasts, pixels: this.shared.pixels,
      }));
      fill.renderOrder = 2;
      this.earth.add(fill, line, core);
      for (const m of [fill, line, core]) { m.frustumCulled = false; this.#fadeIn(m); }
      const p = this.world.places[name];
      item = { fill, line, core, label: this.#label(name, "place", p.label), radius: p.radius };
      this.places.set(name, item);
    }
    item.style = style;
    const filled = style !== "hint";
    if (filled !== !!item.filled) this.layers[filled ? "add" : "remove"](item.fill.geometry.userData.tiles);
    item.filled = item.fill.visible = filled;
    item.label.text.textContent = name;
    item.line.renderOrder = style === "active" ? 4 : 3;
    item.core.renderOrder = item.line.renderOrder + 0.5;
    const ink = new THREE.Color(INK[this.world.places[name].color]);
    if (style === "visited") ink.lerp(new THREE.Color("#f3f3f0"), 0.38);
    item.fill.material.uniforms.color.value.copy(ink);
    item.label.el.dataset.style = style;
    item.label.order = ++this.labelOrder;
    this.#drawHull(name);
    this.invalidate();
  }

  // Tint the sea between the islands of a filled country that is mostly water: a faint version of its own color, or blue
  // when it has satellite texture. Most countries have no such hull, and none is drawn unless the player asks for them.
  #drawHull(name) {
    const rings = this.shapes.hulls[name];
    if (!rings) return;
    const place = this.places.get(name);
    let mesh = this.hulls.get(name);
    if (!this.hullsOn || (!place?.filled && !this.studying)) {
      if (mesh) this.#drop(mesh);
      this.hulls.delete(name);
      return;
    }
    if (!mesh) {
      mesh = new THREE.Mesh(fillGeometry(rings), this.#material(SEA, {
        color: { value: new THREE.Color() }, opacity: { value: 0 }, strength: { value: HULL_STRENGTH },
      }));
      mesh.renderOrder = 1.25; // over the sea and any tint along coasts, under the water lines
      mesh.frustumCulled = false;
      this.earth.add(mesh);
      this.#fadeIn(mesh);
      this.hulls.set(name, mesh);
    }
    const textured = this.layers.layers.texture.on, { color } = mesh.material.uniforms;
    color.value.set(textured ? HULL_WATER : INK[this.world.places[name].color]);
    if (!textured && (!place?.filled || place.style === "visited")) color.value.lerp(new THREE.Color("#f3f3f0"), 0.38); // as the islands are
  }

  setHulls(on) {
    this.hullsOn = on;
    this.#drawHulls();
  }

  #drawHulls() {
    for (const name of Object.keys(this.shapes.hulls)) this.#drawHull(name);
    this.invalidate();
  }

  // Turn "texture", "relief" or "lights" on or off. Resolves to false if its data could not be loaded.
  async setLayer(name, on) {
    const ok = await this.layers.set(name, on);
    this.labelLayer.dataset.texture = this.layers.layers.texture.on;
    this.#drawHulls();
    this.#drawBorders();
    return ok;
  }

  // Name the cities of filled countries. Resolves to false if the list could not be loaded.
  async setCities(on) {
    this.citiesOn = on;
    if (on && !this.cities) {
      try {
        const r = await fetch("data/cities.json");
        if (!r.ok) throw new Error(`data/cities.json: ${r.status}`);
        this.cities ??= new CityLabels(await r.json(), this.world.places, this.labelLayer);
      } catch (e) {
        console.error(e);
        return false;
      }
    }
    if (!this.citiesOn) this.cities?.clear();
    this.invalidate();
    return true;
  }

  // Draw moving rings in the water along the coasts of filled countries, in place of a line on the coast.
  setWaterlines(on) {
    this.waterlinesOn = on;
    this.invalidate();
  }

  // Shade the night side. `sun` is called for each frame and gives { at: [lon, lat], moving },
  // or null for no shading. Pass null to turn it off.
  setSun(sun) {
    this.sun = sun;
    this.invalidate();
  }

  // All borders, and ferries if there are any in this game, with no names, and the coasts of countries that are not filled. They are in a light warm gray, to
  // tell them from the blue of the water lines.
  setBorders(on) {
    this.bordersOn = on;
    this.#drawBorders();
  }

  // Show ferries, or none where they can't be taken: all of them along with all borders, or else those used so far.
  setFerries(on) {
    this.ferriesOn = on;
    if (on && !this.ferries) {
      const geometry = ferryGeometry(this.world.ferries.map(([, , , flat]) => flat.flatMap((_, i) => (i % 2 ? [] : [[flat[i], flat[i + 1]]]))));
      this.ferries = new THREE.Mesh(geometry, this.#material(FERRY, {
        color: { value: new THREE.Color("#b65f9f") }, strong: { value: new THREE.Color("#8a1f6c") }, all: { value: 0 }, dash: { value: 1 }, pixels: this.shared.pixels,
      }));
      this.ferries.renderOrder = 3.4; // over the edges of visited places
      this.ferries.frustumCulled = false;
      this.earth.add(this.ferries);
    }
    this.#drawBorders();
  }

  // Mark the ferry between two countries as used.
  useFerry(a, b) {
    const i = this.world.ferries.findIndex((f) => (f[0] === a && f[1] === b) || (f[0] === b && f[1] === a));
    const { attributes, userData } = this.ferries.geometry;
    attributes.used.array.fill(1, userData.starts[i], userData.starts[i + 1]);
    attributes.used.needsUpdate = true;
    this.invalidate();
  }

  // Fill in and name every country, or go back to showing only visited ones. With `waters`,
  // also colour the sea, name every body of water and draw the lines between them.
  study(on, waters = false, canals = {}) {
    waters &&= on;
    if (on === !!this.studying && waters === !!this.seas && !Object.keys(canals).length) return;
    if (on !== !!this.studying) this.#showAtlas(on);
    this.studying = on;
    this.#drawHulls();
    this.seas = waters;
    this.base.material.uniforms.plaster.value.set(waters ? "#cfe3ee" : "#f3f3f0");
    if (waters && !this.divides) {
      this.divides = new THREE.Mesh(outlineGeometry([this.shapes.divides], false), this.#material(LINE, {
        color: { value: new THREE.Color("#4a86a8") }, opacity: { value: 1 }, width: { value: 1.3 }, coasts: this.shared.coasts, pixels: this.shared.pixels,
      }));
      this.divides.renderOrder = 1.2; // under the land
      this.divides.frustumCulled = false;
      this.earth.add(this.divides);
    }
    if (this.divides) this.divides.visible = waters;
    for (const { mesh } of this.waters.values()) mesh.visible = !waters; // the tint spreads past the lines
    for (const { label } of this.names) label.remove();
    const name = (all, kind, shown) => Object.entries(all).filter(([name]) => !shown.has(name)).map(([name, p]) => {
      const label = this.#label(name, kind, p.label);
      label.el.dataset.style = "study";
      label.order = p.radius - 1000; // after the route, biggest first
      return { label, radius: p.radius, place: kind === "place" && name };
    });
    this.names = [...(on ? name(this.world.places, "place", this.places) : []),
      ...(waters ? name({ ...this.world.waters, ...canals }, "water", this.waters) : [])];
    this.#drawBorders();
  }

  #showAtlas(on) {
    if (on && !this.atlas) {
      const paper = new THREE.Color("#f3f3f0");
      const entries = Object.entries(this.world.places).map(([name, p]) =>
        [this.shapes.outlines[name], new THREE.Color(INK[p.color]).lerp(paper, 0.55).toArray()]);
      this.atlas = new THREE.Mesh(atlasGeometry(entries), this.#material(ATLAS, { opacity: { value: 1 } }));
      Object.assign(this.atlas.material, MARK);
      this.atlas.renderOrder = 1.4; // under the visited places
      this.atlas.frustumCulled = false;
      this.earth.add(this.atlas);
    }
    if (this.atlas) {
      this.atlas.visible = on;
      this.layers[on ? "add" : "remove"](this.atlas.geometry.userData.tiles);
    }
  }

  #drawBorders() {
    const show = this.studying || this.bordersOn;
    if (show && !this.borders) {
      const names = Object.keys(this.shapes.outlines);
      const all = outlineGeometry(names.flatMap((n) => this.shapes.outlines[n]), true, names.flatMap((n) => this.shapes.shores[n]));
      const coasts = { value: 1 };
      const line = () => {
        const mesh = new THREE.Mesh(all, this.#material(LINE, {
          color: { value: new THREE.Color() }, opacity: { value: 1 }, width: { value: 1 }, coasts, pixels: this.shared.pixels,
        }));
        mesh.frustumCulled = false;
        this.earth.add(mesh);
        return mesh;
      };
      this.borders = { line: line(), core: line() };
      const coast = all.attributes.coast.array;
      let ring = 0;
      this.borders.coasts = names.map((name) => { // where each country's edges are, and what they were
        const start = all.userData.starts[ring];
        ring += this.shapes.shores[name].length;
        return { name, start, own: coast.slice(start, all.userData.starts[ring]), filled: false };
      });
      this.borders.core.material.uniforms.color.value.set("#fbf7e6");
      this.borders.core.material.uniforms.width.value = 0.7;
    }
    if (this.borders) {
      const { line, core } = this.borders;
      const textured = !!this.studying && this.layers.layers.texture.on;
      line.visible = !!show;
      core.visible = textured;
      line.material.uniforms.color.value.set(this.studying ? "#22343d" : "#b9a995");
      line.material.uniforms.width.value = textured ? 1.9 : this.studying ? 0.8 : 1;
      line.renderOrder = this.studying ? 2.8 : 1.5; // over the texture while studying, else under visited places
      core.renderOrder = 2.9;
    }
    if (this.ferries) {
      this.ferries.visible = !!this.ferriesOn;
      this.ferries.material.uniforms.all.value = show ? 1 : 0;
    }
    this.invalidate();
  }

  // Filled countries have their own way of showing a coast, so mark theirs not to be drawn in gray.
  #drawCoasts() {
    const { line, coasts } = this.borders;
    line.material.uniforms.coasts.value = this.studying ? this.shared.coasts.value : 2;
    const { coast } = line.geometry.attributes;
    for (const c of coasts) {
      const filled = !!this.places.get(c.name)?.filled;
      if (filled === c.filled) continue;
      c.filled = filled;
      coast.array.set(filled ? c.own.map((v) => v && 3) : c.own, c.start);
      coast.needsUpdate = true;
    }
  }

  // ---- seafaring

  // Colour in a whole body of water, or a canal's banks. `sea` has the shapes, and `at` is where to put the name.
  showSea(name, style, sea, at) {
    let item = this.waters.get(name);
    if (!item) {
      const canal = name in sea.canals;
      const color = { value: new THREE.Color(canal ? "#2f7fae" : "#5b9fc4") };
      const mesh = canal
        ? new THREE.Mesh(pathGeometry(sea.canalPath(name)), this.#material(LINE, { color, opacity: { value: 0 }, width: { value: 9 }, coasts: { value: 1 }, pixels: this.shared.pixels }))
        : new THREE.Mesh(fillGeometry(sea.shapes[name]), this.#material(SEA, { color, opacity: { value: 0 }, strength: { value: 0 } }));
      mesh.renderOrder = canal ? 3.1 : 1;
      mesh.frustumCulled = false;
      this.earth.add(mesh);
      this.#fadeIn(mesh);
      item = { mesh, label: this.#label(name, "water", at), from: [], sea };
      this.waters.set(name, item);
    }
    if (item.mesh.material.uniforms.strength) item.mesh.material.uniforms.strength.value = SEA_STRENGTH[style];
    item.label.at = toVector(...at);
    item.label.el.dataset.style = style;
    item.label.text.textContent = name;
    item.label.order = ++this.labelOrder;
    this.invalidate();
  }

  // Fill in countries a few at a time, nearest to `from` first, so that a big ocean doesn't stop the game.
  showPlacesSoon(names, from) {
    const here = toVector(...from);
    const far = (name) => here.angleTo(toVector(...this.world.places[name].at));
    this.waiting = names.filter((n) => !this.places.get(n)?.filled || this.places.get(n).style === "target").sort((a, b) => far(a) - far(b));
    this.invalidate();
  }

  #fillWaiting() {
    const start = performance.now();
    while (this.waiting?.length && performance.now() - start < 8) this.showPlace(this.waiting.shift(), "visited");
    if (this.waiting?.length) this.invalidate();
  }

  // Mark a port with an anchor and its name.
  showPort(name, at) {
    if (this.ports.has(name)) return;
    const label = this.#label(name, "port", at);
    label.el.firstChild.innerHTML = ANCHOR;
    this.ports.set(name, label);
    this.invalidate();
  }

  hidePort(name) {
    this.ports.get(name)?.remove();
    this.ports.delete(name);
    this.invalidate();
  }

  // Draw a ship's course, with the ship at the end of it unless it has come to port. Pass null for none.
  showCourse(points, inPort = false) {
    if (this.course) {
      this.#drop(this.course.line);
      this.course.core.removeFromParent(); // shares its geometry with the line
      this.course.core.material.dispose();
      this.course.ship?.remove();
      this.course = null;
    }
    if (points) {
      const geometry = pathGeometry(points);
      const line = (color, width, order) => {
        const mesh = new THREE.Mesh(geometry, this.#material(LINE, {
          color: { value: new THREE.Color(color) }, opacity: { value: 1 }, width: { value: width }, coasts: { value: 1 }, pixels: this.shared.pixels,
        }));
        mesh.renderOrder = order;
        mesh.frustumCulled = false;
        this.earth.add(mesh);
        return mesh;
      };
      this.course = { line: line("#fffdf6", 5.5, 5), core: line("#b3362f", 2.6, 5.1), before: toVector(...points.at(-3)) };
      if (!inPort) {
        this.course.ship = this.#label("", "ship", points.at(-1));
        this.course.ship.el.firstChild.innerHTML = SHIP;
      }
    }
    this.invalidate();
  }

  // Show where ship canals run, given as { name: points }, or null to hide them.
  setCanals(paths) {
    for (const mesh of this.canals ?? []) this.#drop(mesh);
    this.canals = Object.values(paths ?? {}).flatMap((points) => [["#fffdf6", 4.6, 3.2], ["#2f7fae", 2.4, 3.3]].map(([color, width, order]) => {
      const mesh = new THREE.Mesh(pathGeometry(points), this.#material(LINE, {
        color: { value: new THREE.Color(color) }, opacity: { value: 1 }, width: { value: width }, coasts: { value: 1 }, pixels: this.shared.pixels,
      }));
      mesh.renderOrder = order;
      mesh.frustumCulled = false;
      this.earth.add(mesh);
      return mesh;
    }));
    this.invalidate();
  }

  // On a trip around the world, mark the meridian it began at and those crossed since: `degrees` of them, east positive.
  // Pass null for none.
  showCrossed(from, degrees = 0) {
    const { crossed, touring } = this.base.material.uniforms;
    touring.value = from === null ? 0 : 1;
    if (from === null || from !== crossed.value.x) crossed.value.set(from ?? 0, 0);
    this.crossed = degrees;
    this.invalidate();
  }

  hide(name) {
    const place = this.places.get(name), water = this.waters.get(name);
    if (place) {
      if (place.filled) this.layers.remove(place.fill.geometry.userData.tiles);
      for (const m of [place.fill, place.line, place.core]) this.#drop(m);
      place.label.remove();
      this.places.delete(name);
      this.#drawHull(name);
    }
    if (water) { this.#drop(water.mesh); water.label.remove(); this.waters.delete(name); }
    this.invalidate();
  }

  // Put a visited place or water back to normal after a hint pointed at it.
  settle(name) {
    if (this.places.has(name)) this.showPlace(name, "visited");
    const water = this.waters.get(name);
    if (water?.mesh.material.uniforms.strength) water.mesh.material.uniforms.strength.value = SEA_STRENGTH.visited;
    if (water) { water.label.el.dataset.style = "visited"; water.label.text.textContent = name; this.invalidate(); }
  }

  // Show something other than the full name on a label, while a hint spells it out.
  setLabel(name, text) {
    const item = this.places.get(name) ?? this.waters.get(name);
    if (item) item.label.text.textContent = text;
    this.invalidate();
  }

  // Tint `water` along the coast of `place`. Colour fades with distance from that coast
  // and ignores all other land, so it gives nothing away about unvisited countries. If `place` has no coast on it, because
  // the player came from another water, tint it along every coast, since they could land on any.
  showWater(water, place, style) {
    const old = this.waters.get(water);
    const { at, label: middle, radius } = this.world.waters[water];
    const whole = !(place in at) || old?.whole;
    const from = whole ? Object.keys(at) : [...(old?.from ?? []), place].filter((p, i, all) => all.indexOf(p) === i);
    const coasts = from.map((p) => ({
      points: this.shapes.coasts[water][p],
      reach: Math.min(4, Math.max(1.3, (whole ? radius : this.world.places[p].radius) * 0.5)) * DEG,
    }));
    const mesh = new THREE.Mesh(waterGeometry(coasts), this.#material(WATER, {
      color: { value: new THREE.Color("#5b9fc4") }, opacity: { value: old ? 1 : 0 },
    }));
    mesh.renderOrder = 1;
    mesh.frustumCulled = false;
    this.earth.add(mesh);
    if (old) this.#drop(old.mesh); else this.#fadeIn(mesh);
    const label = old?.label ?? this.#label(water, "water", at[place] ?? middle);
    label.el.dataset.style = style;
    label.text.textContent = water;
    label.order = ++this.labelOrder;
    this.waters.set(water, { mesh, label, from, whole });
    this.invalidate();
  }

  labelOrder = 0;

  #label(name, kind, at) {
    const el = document.createElement("div");
    el.className = `label ${kind}`;
    el.innerHTML = "<i></i><span></span>";
    el.lastChild.textContent = name;
    this.labelLayer.append(el);
    return { el, text: el.lastChild, at: toVector(...at), order: 0, remove: () => el.remove() };
  }

  #material(shader, uniforms) {
    return new THREE.ShaderMaterial({
      ...shader, uniforms: { ...uniforms, camera: this.shared.camera },
      transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    });
  }

  #drop(mesh) {
    this.fades.delete(mesh);
    mesh.removeFromParent();
    mesh.geometry.dispose();
    mesh.material.dispose();
  }

  #fadeIn(mesh) {
    if (this.reduceMotion.matches) mesh.material.uniforms.opacity.value = 1;
    else { mesh.fadeStart = performance.now(); this.fades.add(mesh); }
  }

  // ---- the view

  get distance() { return 1 + this.height; }

  look([lon, lat], height = this.height) {
    this.flight = null;
    this.earth.quaternion.copy(northUp(lon, lat));
    this.height = height;
    this.invalidate();
  }

  // Tell the globe how much of each side is covered, so it can centre in what is left.
  setInsets(top, bottom, left = 0) {
    this.insets = [top, bottom, left];
    this.invalidate();
  }

  // Height at which a cap of `radius` degrees comfortably fills the view.
  heightFor(radius) {
    const r = Math.min(60, Math.max(1, radius)) * DEG;
    const open = Math.max(0.3, 1 - (this.insets[0] + this.insets[1]) / this.size[1]);
    const across = 1 - this.insets[2] / this.size[0];
    const room = 0.74 * Math.min(this.half[0] * across, this.half[1] * open);
    return clampHeight(Math.cos(r) + Math.sin(r) / room - 1);
  }

  flyTo([lon, lat], radius) {
    this.#fly(northUp(lon, lat), this.heightFor(radius), true);
  }

  // Frame two caps, each { at: [lon, lat], radius }, in one view.
  flyToBoth(a, b) {
    const va = toVector(...a.at), vb = toVector(...b.at);
    const apart = va.angleTo(vb) / DEG;
    const radius = (apart + a.radius + b.radius) / 2;
    if (apart < 1e-6 || radius <= Math.max(a.radius, b.radius)) {
      const larger = a.radius > b.radius ? a : b;
      return this.flyTo(larger.at, larger.radius);
    }
    const axis = va.clone().cross(vb).normalize();
    const c = va.applyAxisAngle(axis, (radius - a.radius) * DEG);
    this.flyTo([Math.atan2(c.x, c.z) / DEG, Math.asin(Math.max(-1, Math.min(1, c.y))) / DEG], radius);
  }

  zoomBy(factor) {
    this.#fly(this.earth.quaternion.clone(), clampHeight(this.height * factor), false, 250);
  }

  // Turn about the view centre until north is up; centre and height are untouched.
  faceNorth() {
    const a = this.bearing();
    if (a === null) return;
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), a);
    this.#fly(turn.multiply(this.earth.quaternion), this.height, false, 450);
  }

  // Clockwise angle on screen from up to north, or null when centred on a pole.
  bearing() {
    const n = new THREE.Vector3(0, 1, 0).applyQuaternion(this.earth.quaternion);
    return Math.hypot(n.x, n.y) < 1e-6 ? null : Math.atan2(n.x, n.y);
  }

  center() {
    const v = new THREE.Vector3(0, 0, 1).applyQuaternion(this.earth.quaternion.clone().invert());
    return [Math.atan2(v.x, v.z) / DEG, Math.asin(Math.max(-1, Math.min(1, v.y))) / DEG];
  }

  #fly(q1, h1, arc, ms) {
    if (this.reduceMotion.matches) {
      this.earth.quaternion.copy(q1);
      this.height = h1;
      return this.invalidate();
    }
    const q0 = this.earth.quaternion.clone();
    const h0 = this.height;
    const angle = q0.angleTo(q1);
    // On long trips climb far enough to see where we are going.
    const climb = arc ? Math.max(0, Math.log(Math.min(2.5, angle * 1.3) / Math.max(h0, h1))) : 0;
    this.flight = { q0, q1, h0, h1, climb, start: performance.now(), ms: ms ?? 900 + 700 * Math.min(1, angle) + 250 * climb };
    this.invalidate();
  }

  spin(on) { this.spinning = on && !this.reduceMotion.matches; this.lastSpin = null; this.invalidate(); }

  // ---- drawing

  invalidate() {
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame((t) => { this.pending = false; this.#frame(performance.now()); });
  }

  #resize() {
    const w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.size = [w, h];
    const t = Math.tan(HALF_FOV);
    this.half = w >= h ? [t * w / h, t] : [t, t * h / w];
    this.invalidate();
  }

  #frame(now) {
    this.#fillWaiting();
    if (this.flight) {
      const f = this.flight, t = Math.min(1, (now - f.start) / f.ms), k = ease(t);
      this.earth.quaternion.slerpQuaternions(f.q0, f.q1, k);
      this.height = clampHeight(Math.exp(Math.log(f.h0) * (1 - k) + Math.log(f.h1) * k + f.climb * Math.sin(Math.PI * k)));
      if (t === 1) this.flight = null;
    } else if (this.spinning) {
      const dt = this.lastSpin ? Math.min(50, now - this.lastSpin) : 0;
      this.lastSpin = now;
      this.earth.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), dt * 6e-5));
    }
    const lift = (this.insets[1] - this.insets[0]) / this.size[1];
    const slide = this.insets[2] / this.size[0];
    const settling = Math.max(Math.abs(lift - this.lift), Math.abs(slide - this.slide)) > 5e-4 && !this.reduceMotion.matches;
    this.lift = settling ? this.lift + (lift - this.lift) * 0.12 : lift;
    this.slide = settling ? this.slide + (slide - this.slide) * 0.12 : slide;
    for (const mesh of this.fades) {
      const t = Math.min(1, (now - mesh.fadeStart) / 700);
      mesh.material.uniforms.opacity.value = t;
      if (t === 1) this.fades.delete(mesh);
    }

    const { crossed } = this.base.material.uniforms;
    const more = this.crossed - crossed.value.y;
    const crossing = Math.abs(more) > 0.2 && !this.reduceMotion.matches;
    crossed.value.y += crossing ? more * 0.06 : more;

    // Heavy outline for the active country, lighter from high up so island groups stay legible.
    const close = Math.min(1, Math.max(0, 1.4 - this.height));
    const heavy = 1.5 + 1.1 * close;
    const textured = this.layers.layers.texture.on;
    this.shared.coasts.value = this.waterlinesOn ? 0 : 1;
    if (this.borders) this.#drawCoasts();
    for (const p of this.places.values()) {
      p.line.material.uniforms.coasts.value = p.style === "hint" ? 2 : this.shared.coasts.value; // a hint is only an outline
      const width = p.style === "active" ? heavy : p.style === "hint" ? heavy * 0.7 : 1;
      p.core.visible = textured && p.filled;
      const inner = p.style === "active" ? 0.9 + 1.5 * close : 0.7;
      p.core.material.uniforms.width.value = inner;
      p.line.material.uniforms.width.value = p.core.visible ? inner + 1 + close : width;
    }

    const d = this.distance, near = Math.max(1e-4, this.height * 0.5);
    this.camera.position.set(0, 0, d);
    this.camera.projectionMatrix.makePerspective(
      (-1 - this.slide) * this.half[0] * near, (1 - this.slide) * this.half[0] * near, (1 - this.lift) * this.half[1] * near, (-1 - this.lift) * this.half[1] * near, near, d + 2);
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    this.shared.camera.value = d;
    this.shared.pixels.value.set(this.size[0] / 2, this.size[1] / 2);
    if (this.ferries) { // in steps, so that dashes stay where they are for most of a zoom
      const perPixel = this.height * this.half[1] / (this.size[1] / 2);
      this.ferries.material.uniforms.dash.value = 2 ** Math.ceil(Math.log2(DASH_PX * perPixel));
    }
    const u = this.base.material.uniforms;
    u.halfSize.value.set(...this.half);
    u.offset.value.set(this.slide, this.lift);
    u.toEarth.value.setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(this.earth.quaternion.clone().invert()));
    const sun = this.sun?.();
    this.night.visible = !!sun;
    this.sunward = sun && toVector(...sun.at);
    this.shared.clock.value = sun ? 1 : 0;
    if (sun) this.shared.sunward.value.copy(this.sunward);
    if (sun) this.night.material.uniforms.sun.value.copy(this.sunward).applyQuaternion(this.earth.quaternion);
    this.scene.updateMatrixWorld();
    this.layers.update(this.camera, this.earth, d, this.size[1] / 2 / this.half[1] * this.renderer.getPixelRatio());
    const coasts = !this.waterlinesOn ? [] : this.studying ? [{ geometry: this.borders.line.geometry, opacity: 1 }]
      : [...this.places.values()].filter((p) => p.filled).map((p) => ({ geometry: p.line.geometry, opacity: p.line.material.uniforms.opacity.value }));
    const rippling = coasts.some((c) => c.geometry.userData.coastal) && !this.reduceMotion.matches;
    this.waterlines.update(this.renderer, this.camera, this.earth, this.size, this.size[1] / 2 / this.half[1] / this.height, coasts, rippling ? now : null);
    this.renderer.render(this.scene, this.camera);
    this.#placeLabels();
    this.onview(this);
    if (this.flight || this.fades.size || this.spinning || settling || crossing) this.invalidate();
    else if (sun?.moving || rippling) { // slow enough that 30 frames a second will do
      clearTimeout(this.tick);
      this.tick = setTimeout(() => this.invalidate(), 30);
    }
  }

  // Screen position of a point on the earth, or null when it is over the horizon.
  project(v) {
    const p = v.clone().applyQuaternion(this.earth.quaternion);
    if (p.z * this.distance < 1.0005) return null;
    const depth = this.distance - p.z;
    return [(p.x / depth / this.half[0] + 1 + this.slide) * this.size[0] / 2, (1 - this.lift - p.y / depth / this.half[1]) * this.size[1] / 2];
  }

  #placeLabels() {
    const taken = [];
    const isNight = (at) => !!this.sunward && at.dot(this.sunward) < -0.11; // halfway into the shadow
    const pxPerRadian = this.size[1] / 2 / this.half[1] / this.height;
    const project = (label) => {
      const xy = this.project(label.at);
      label.el.hidden = !xy;
      if (xy) label.el.style.transform = `translate(${xy[0].toFixed(1)}px, ${xy[1].toFixed(1)}px)`;
      return xy;
    };
    const ship = this.course?.ship, ahead = ship && project(ship);
    if (ahead) {
      const before = this.project(this.course.before);
      ship.el.classList.toggle("west", !!before && before[0] > ahead[0]);
      taken.push([ahead[0] - 17, ahead[1] - 15, ahead[0] + 17, ahead[1] + 13]);
    }
    for (const label of this.ports.values()) { // always shown, with the name under the anchor
      const xy = project(label);
      if (!xy) continue;
      label.text.measured ??= { w: label.text.offsetWidth, h: label.text.offsetHeight };
      const { w, h } = label.text.measured;
      label.el.classList.toggle("night", isNight(label.at));
      taken.push([xy[0] - 13, xy[1] - 13, xy[0] + 13, xy[1] + 13], [xy[0] - w / 2 - 3, xy[1] + 12, xy[0] + w / 2 + 3, xy[1] + 12 + h]);
    }
    const marks = [...taken].sort((a, b) => a[1] - b[1]);
    const alone = (place) => !this.world.places[place].borders.length;
    const items = [
      ...[...this.places].map(([place, p]) => ({ ...p.label, place: p.filled && place, island: alone(place), px: p.radius * DEG * pxPerRadian })),
      ...[...this.waters.values()].map((w) => ({ ...w.label, px: Infinity })),
      ...this.names.map((n) => ({ ...n.label, place: n.place, island: n.place && alone(n.place), px: n.radius * DEG * pxPerRadian })),
    ].sort((a, b) => b.order - a.order); // newest first, so the active one always wins
    for (const { el, text, at, px, place, island } of items) {
      const xy = this.project(at);
      const style = el.dataset.style;
      const active = style === "active" || style === "hint";
      el.hidden = !xy;
      if (!xy) continue;
      el.classList.toggle("night", isNight(at));
      // Measuring forces a layout, so do it only when the text or its style has changed.
      const key = `${style} ${text.textContent}`;
      if (text.measured?.key !== key) text.measured = { key, w: text.offsetWidth, h: text.offsetHeight };
      const { w, h } = text.measured;
      // A speck gets a dot, with its name below. So does an island, until its name fits on it. Names never wait for that,
      // or zooming in would take some away.
      const tiny = !el.classList.contains("water") && (px < 9 || (island && px < w * 0.26));
      el.classList.toggle("tiny", tiny);
      if (place && !tiny && this.citiesOn && this.cities) xy[1] += this.cities.makeRoom(place, xy, w, h, pxPerRadian, (v) => this.project(v));
      if (active) { // shown whatever is in the way, so step down past any ship or port
        for (const m of marks) if (Math.abs(xy[0] - (m[0] + m[2]) / 2) < (w + m[2] - m[0]) / 2 && xy[1] + h / 2 > m[1] && xy[1] - h / 2 < m[3]) xy[1] = m[3] + h / 2 + 1;
      }
      const top = tiny ? xy[1] + 8 : xy[1] - h / 2;
      const box = [xy[0] - w / 2 - 3, top, xy[0] + w / 2 + 3, top + h];
      const clash = taken.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1]);
      const minor = style === "study" && px < 2.5; // specks wait until you zoom in
      const show = active || (!clash && (style === "target" || !minor));
      el.classList.toggle("quiet", !show);
      if (show) taken.push(box);
      if (show && tiny) taken.push([xy[0] - 6, xy[1] - 6, xy[0] + 6, xy[1] + 6]);
      el.style.transform = `translate(${xy[0].toFixed(1)}px, ${xy[1].toFixed(1)}px)`;
    }
    if (!this.citiesOn || !this.cities) return;
    // The view reaches at most as far as a flat earth would let it, or the horizon.
    const corner = this.height * Math.hypot(this.half[0] * (1 + Math.abs(this.slide)), this.half[1] * (1 + Math.abs(this.lift)));
    this.cities.update({
      scale: pxPerRadian, size: this.size, taken, isNight,
      center: new THREE.Vector3(0, 0, 1).applyQuaternion(this.earth.quaternion.clone().invert()),
      reach: Math.max(1 / this.distance, Math.cos(Math.min(1.5, corner * 1.7))),
      project: (v) => this.project(v),
      inPlace: (name) => this.studying || !!this.places.get(name)?.filled,
      dots: !this.layers.layers.lights.on, // the lights are mark enough
    });
  }

  // ---- dragging and zooming

  // Point on the unit sphere under a screen position, in the camera's frame. Off the
  // globe, this is the nearest point on the limb, so drags carry on smoothly.
  #under(x, y) {
    const [w, h] = this.size;
    const d = this.distance;
    const ray = new THREE.Vector3((2 * x / w - 1 - this.slide) * this.half[0], (1 - 2 * y / h - this.lift) * this.half[1], -1).normalize();
    const b = d * ray.z;
    const c = b * b - d * d + 1;
    const s = -b - (c > 0 ? Math.sqrt(c) : 0);
    return ray.multiplyScalar(s).add(new THREE.Vector3(0, 0, d)).normalize();
  }

  #controls() {
    const el = this.canvas;
    const fingers = new Map();
    let grab = null;
    const state = () => {
      const p = [...fingers.values()];
      const mid = p.length > 1 ? [(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2] : p[0];
      const gap = p.length > 1 ? [p[1][0] - p[0][0], p[1][1] - p[0][1]] : null;
      return { mid, gap };
    };
    const start = () => {
      if (!fingers.size) { grab = null; el.classList.remove("dragging"); return; }
      this.flight = null;
      const { mid, gap } = state();
      grab = { v: this.#under(...mid), q: this.earth.quaternion.clone(), height: this.height, gap };
      el.classList.add("dragging");
    };
    const at = (e) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    el.addEventListener("pointerdown", (e) => {
      if (fingers.size >= 2 || e.button) return;
      try { el.setPointerCapture(e.pointerId); } catch { /* synthetic events have no pointer to capture */ }
      fingers.set(e.pointerId, at(e));
      start();
    });
    el.addEventListener("pointermove", (e) => {
      if (!fingers.has(e.pointerId)) return;
      fingers.set(e.pointerId, at(e));
      const { mid, gap } = state();
      if (gap && grab.gap) this.height = clampHeight(grab.height * Math.hypot(...grab.gap) / Math.max(20, Math.hypot(...gap)));
      // Versor drag: the rotation that carries the grabbed point to the pointer.
      const v = this.#under(...mid);
      const q = new THREE.Quaternion().setFromUnitVectors(grab.v, v);
      if (gap && grab.gap) {
        const twist = Math.atan2(grab.gap[1], grab.gap[0]) - Math.atan2(gap[1], gap[0]);
        q.premultiply(new THREE.Quaternion().setFromAxisAngle(v, twist));
      }
      this.earth.quaternion.copy(q.multiply(grab.q)).normalize();
      this.invalidate();
    });
    const end = (e) => { if (fingers.delete(e.pointerId)) start(); };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener("wheel", (e) => {
      e.preventDefault();
      const px = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
      this.flight = null;
      this.height = clampHeight(this.height * Math.exp(Math.max(-120, Math.min(120, px)) * (e.ctrlKey ? 0.01 : 0.0022)));
      if (fingers.size) start();
      this.invalidate();
    }, { passive: false });
  }
}

function clampHeight(h) { return Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, h)); }

function northUp(lon, lat) {
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), lat * DEG);
  return q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -lon * DEG));
}

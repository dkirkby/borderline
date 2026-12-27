// Waterlines: rings that drift out from the coast, as on old engraved maps. Outlines are drawn into
// a small off-screen picture, then each pixel near them finds its closest point on an outline ("jump
// flooding"). That picture only changes with the view. Each frame draws rings by distance from it.
import * as THREE from "three";

const REACH = 44, LEAST = 14;   // how far the rings go, in screen pixels ...
const REACH_KM = 130 / 6371;    // ... but no further than this on the ground, in earth radii
const RING = 7.3;               // average spacing in pixels
const PERIOD = 2600;            // milliseconds for a ring to reach the place of the next

const WHOLE = `void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// Each pixel of the picture holds the way to the closest outline (r, g: pixels), whether that is
// land border (0.5) or coast (1.0) in b, and in a how far its country has faded in. Out at sea, the
// point where a border reaches the coast is on both. Coast has to win there, or rounding leaves gaps
// in the rings that come and go with the view. So coast is drawn on top, and borders count as a little further off.
const LENGTH = /* glsl */ `
  float span(vec4 s) { return length(s.xy) + (s.z < 0.75 ? 0.35 : 0.0); }`;
const SEED = {
  vertexShader: /* glsl */ `
    attribute vec3 from; attribute vec3 to; attribute float coast;
    uniform vec2 pixels;
    varying vec3 vN; varying float vCoast; varying vec2 vAt; flat varying vec3 vLine;
    const float WIDTH = 1.5; // enough to leave no gaps
    void main() {
      vec4 a = modelMatrix * vec4(from, 1.0), b = modelMatrix * vec4(to, 1.0);
      vec4 ca = projectionMatrix * viewMatrix * a, cb = projectionMatrix * viewMatrix * b;
      vec2 dir = cb.xy / cb.w * pixels - ca.xy / ca.w * pixels;
      float len = length(dir);
      dir = len > 1e-5 ? dir / len : vec2(1.0, 0.0);
      vec2 across = vec2(-dir.y, dir.x) * position.y * WIDTH;
      vLine = vec3(dir, len);
      vAt = vec2(position.x < 0.5 ? -0.5 : len + 0.5, position.y * WIDTH); // along the edge and across it
      vec4 c = position.x < 0.5 ? ca : cb;
      c.xy += (dir * (position.x < 0.5 ? -0.5 : 0.5) + across) / pixels * c.w;
      vN = position.x < 0.5 ? a.xyz : b.xyz;
      vCoast = coast;
      c.z = 0.0; // the fragment shader sets the depth
      gl_Position = c;
    }`,
  fragmentShader: /* glsl */ `
    uniform float camera; uniform float opacity;
    varying vec3 vN; varying float vCoast; varying vec2 vAt; flat varying vec3 vLine;
    void main() {
      if (normalize(vN).z * camera < 1.0) discard; // over the horizon
      vec2 dir = vLine.xy;
      vec2 way = dir * (clamp(vAt.x, 0.0, vLine.z) - vAt.x) - vec2(-dir.y, dir.x) * vAt.y;
      gl_FragDepth = (vCoast > 0.5 ? 0.0 : 0.5) + 0.25 * min(length(way), 1.5); // coast first, then the closest
      gl_FragColor = vec4(way, vCoast > 0.5 ? 1.0 : 0.5, opacity);
    }`,
};

const SPREAD = LENGTH + /* glsl */ `
  uniform sampler2D field; uniform int hop;
  void main() {
    ivec2 at = ivec2(gl_FragCoord.xy), size = textureSize(field, 0);
    vec4 best = vec4(0.0);
    float least = 1e9;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      ivec2 step = hop * ivec2(i, j), p = at + step;
      if (p.x < 0 || p.y < 0 || p.x >= size.x || p.y >= size.y) continue;
      vec4 s = texelFetch(field, p, 0);
      s.xy += vec2(step);
      if (s.z > 0.0 && span(s) < least) { least = span(s); best = s; }
    }
    gl_FragColor = best;
  }`;

const RINGS = LENGTH + /* glsl */ `
  uniform sampler2D field; uniform float density; uniform float time; uniform float reach; uniform vec3 color;
  uniform vec3 sun; uniform float clock;
  void main() {
    vec3 n;
    float inside = surface(n);
    if (inside <= 0.0) discard;
    vec2 at = gl_FragCoord.xy / density;
    ivec2 corner = ivec2(floor(at - 0.5)), size = textureSize(field, 0);
    float d = 1e9, least = 1e9; vec2 shore = vec2(0.0);
    for (int j = 0; j <= 1; j++) for (int i = 0; i <= 1; i++) {
      ivec2 p = clamp(corner + ivec2(i, j), ivec2(0), size - 1);
      vec4 s = texelFetch(field, p, 0);
      s.xy += vec2(p) + 0.5 - at;
      if (s.z > 0.0 && span(s) < least) { least = span(s); d = length(s.xy); shore = s.zw; }
    }
    if (shore.x < 0.75 || d > reach) discard;
    // Rings are closest together at the coast, and spread out and fade away from it.
    float x = d / reach, count = reach / ${RING.toFixed(1)};
    float ring = count * pow(x, 0.62) - time;
    float slope = count * 0.62 * pow(max(x, 0.01), -0.38) / reach; // rings per pixel
    float off = abs(fract(ring + 0.5) - 0.5) / slope;
    float line = 1.0 - smoothstep(0.45, 0.45 + 1.2 / density, off);
    float fade = (1.0 - x) * (0.25 + 0.75 * smoothstep(0.0, 0.12, x));
    fade /= 1.0 + 1.1 * fade; // softens the rings by the coast, and hardly touches the faint ones further out
    vec3 ink = mix(color, vec3(0.02, 0.16, 0.27), clock * nightfall(dot(n, sun))); // the night veil goes on top and pales it
    gl_FragColor = vec4(ink, line * fade * shore.y * inside);
  }`;

export class Waterlines {
  // `sheet` has the uniforms, vertex shader and GLSL for layers that cover the whole screen.
  constructor(sheet) {
    const options = { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
    this.fields = [new THREE.WebGLRenderTarget(1, 1, options), new THREE.WebGLRenderTarget(1, 1, { ...options, depthBuffer: false })];
    const plain = { depthTest: false, depthWrite: false, blending: THREE.NoBlending };
    this.seed = new THREE.ShaderMaterial({
      ...SEED, blending: THREE.NoBlending, side: THREE.DoubleSide,
      uniforms: { camera: sheet.uniforms.camera, pixels: { value: new THREE.Vector2() }, opacity: { value: 1 } },
    });
    this.seeds = new THREE.Scene();
    const square = new THREE.PlaneGeometry(2, 2);
    this.spread = new THREE.Mesh(square, new THREE.ShaderMaterial({
      vertexShader: WHOLE, fragmentShader: SPREAD, ...plain, uniforms: { field: { value: null }, hop: { value: 1 } },
    }));
    this.spread.frustumCulled = false;
    this.mesh = new THREE.Mesh(square, new THREE.ShaderMaterial({
      vertexShader: sheet.vertexShader, fragmentShader: sheet.glsl + RINGS, transparent: true, depthTest: false, depthWrite: false,
      uniforms: { ...sheet.uniforms, field: { value: null }, time: { value: 0 }, reach: { value: REACH }, color: { value: new THREE.Color("#1b78bd") } },
    }));
    this.mesh.renderOrder = 1.3; // over the sea, under the land
    this.mesh.frustumCulled = this.mesh.visible = false;
  }

  // outlines: [{ geometry, opacity }]. `scale` is pixels per earth radius at the middle of the view,
  // and `now` is null to keep the rings still.
  update(renderer, camera, earth, size, scale, outlines, now) {
    this.mesh.visible = outlines.some((o) => o.geometry.userData.coastal);
    if (!this.mesh.visible) return;
    const u = this.mesh.material.uniforms;
    u.time.value = now === null ? 0.5 : (now / PERIOD) % 1;
    u.reach.value = Math.max(LEAST, Math.min(REACH, REACH_KM * scale));
    const view = [...size, ...earth.quaternion.toArray(), ...camera.projectionMatrix.elements, camera.position.z,
      ...outlines.flatMap((o) => [o.geometry.id, o.opacity])].join();
    if (view === this.view) return;
    this.view = view;

    this.seeds.clear();
    for (const { geometry, opacity } of outlines) {
      const m = new THREE.Mesh(geometry, this.seed);
      m.frustumCulled = m.matrixAutoUpdate = false;
      m.matrix.copy(earth.matrixWorld);
      m.onBeforeRender = () => { this.seed.uniforms.opacity.value = opacity; this.seed.uniformsNeedUpdate = true; };
      this.seeds.add(m);
    }
    this.seed.uniforms.pixels.value.set(size[0] / 2, size[1] / 2);
    let [from, to] = this.fields;
    for (const f of this.fields) f.setSize(...size);
    renderer.setRenderTarget(from);
    renderer.render(this.seeds, camera);
    const { field, hop } = this.spread.material.uniforms;
    for (hop.value = 32; hop.value >= 1; hop.value /= 2) {
      field.value = from.texture;
      renderer.setRenderTarget(to);
      renderer.render(this.spread, camera);
      [from, to] = [to, from];
    }
    renderer.setRenderTarget(null);
    u.field.value = from.texture;
  }
}

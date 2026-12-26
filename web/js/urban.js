// A made-up street grid seen from above, as a square texture that repeats without seams: blocks of
// uneven size, filled with buildings in greys. The globe cuts it into districts and turns each one
// its own way (see `city` in layers.js), so it needs no variety of its own beyond the blocks.
import * as THREE from "three";

export const URBAN_SIZE = 512;
const STREET = 4;

const hash = (a, b, c) => { // 0 to 1, the same every time
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2147483647 ^ 0x5bd1e995);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

// Cut the width into `n` uneven strips -> for each pixel, [strip, distance into it, its width]
function strips(n, seed) {
  const widths = Array.from({ length: n }, (_, i) => 0.75 + 0.5 * hash(i, seed, 3));
  const scale = URBAN_SIZE / widths.reduce((a, b) => a + b);
  const at = [];
  let start = 0;
  widths.forEach((w, i) => {
    const end = i === n - 1 ? URBAN_SIZE : start + w * scale;
    for (let x = Math.ceil(start); x < end; x++) at.push([i, x - start, end - start]);
    start = end;
  });
  return at;
}

// Channels: brightness, warmth (cool grey to brick), street and window light at night, and a random
// value for each block, which thins out the edge of town block by block.
export function urbanPixels() {
  const N = URBAN_SIZE;
  const out = new Uint8Array(N * N * 4);
  const across = strips(23, 1), down = strips(33, 2);
  for (let y = 0, o = 0; y < N; y++) {
    const [bv, pv, high] = down[y];
    for (let x = 0; x < N; x++, o += 4) {
      const [bu, pu] = across[x];
      const block = hash(bu, bv, 11);
      const main = (pu < STREET && bu % 6 === 0) || (pv < STREET && bv % 8 === 0);
      let tone, warm = 0.35, lamp;
      if (main) { tone = 0.22; lamp = 1; }
      else if (pu < STREET || pv < STREET) { tone = 0.3; lamp = 0.75; }
      else {
        // Each block is cut into plots, some joined up, with a dark gap or shadow between them.
        const du = 4 + Math.floor(3 * hash(bu, bv, 23)), dv = (high - STREET) / 2;
        const pi = Math.floor((pu - STREET) / du), pj = Math.floor((pv - STREET) / dv);
        const plot = hash(bu * 31 + pi, bv * 31 + pj, 41);
        const eu = pu - STREET - pi * du, ev = pv - STREET - pj * dv;
        if (block > 0.95) { tone = 0.45; warm = 0.4; lamp = 0.12; } // open square
        else if ((eu < 1 && plot > 0.25) || (ev < 0.9 && pj > 0)) { tone = 0.42; lamp = 0.1; }
        else {
          // Buildings in a block are alike, so blocks still differ when they are too small to see into.
          tone = 0.52 + 0.16 * hash(bu, bv, 53) + 0.18 * hash(bu * 17 + pi, bv * 13 + pj, 54);
          warm = 0.6 * hash(bu, bv, 67) + 0.4 * hash(bu * 7 + pi, bv * 11 + pj, 68);
          lamp = plot > 0.8 ? 0.6 : 0.15;
        }
      }
      out[o] = 255 * tone;
      out[o + 1] = 255 * warm;
      out[o + 2] = 255 * lamp;
      out[o + 3] = 255 * block;
    }
  }
  return out;
}

// Smaller copies for drawing the pattern small. Plain averaging would fade them to flat grey, so
// the contrast lost at each step is put back.
export function urbanLevels() {
  let size = URBAN_SIZE, from = Float32Array.from(urbanPixels());
  const spread = (a) => [0, 1, 2, 3].map((c) => {
    let sum = 0, square = 0;
    for (let i = c; i < a.length; i += 4) { sum += a[i]; square += a[i] * a[i]; }
    const mean = sum / (a.length / 4);
    return [mean, Math.sqrt(Math.max(0, square / (a.length / 4) - mean * mean))];
  });
  const first = spread(from);
  const levels = [];
  for (;;) {
    const now = spread(from);
    const gain = now.map(([, s], c) => (size < 16 || s < 1 ? 1 : Math.min(3, 0.9 * first[c][1] / s)));
    levels.push({
      width: size, height: size,
      data: levels.length ? Uint8Array.from(from, (v, i) => Math.max(0, Math.min(255, now[i % 4][0] + (v - now[i % 4][0]) * gain[i % 4])))
        : Uint8Array.from(from),
    });
    if (size === 1) return levels;
    const half = size / 2, to = new Float32Array(half * half * 4);
    for (let y = 0; y < half; y++) {
      for (let x = 0; x < half; x++) {
        for (let c = 0; c < 4; c++) {
          const i = (2 * y * size + 2 * x) * 4 + c;
          to[(y * half + x) * 4 + c] = (from[i] + from[i + 4] + from[i + 4 * size] + from[i + 4 * size + 4]) / 4;
        }
      }
    }
    from = to;
    size = half;
  }
}

export function urbanTexture() {
  const levels = urbanLevels();
  const t = new THREE.DataTexture(levels[0].data, URBAN_SIZE, URBAN_SIZE, THREE.RGBAFormat);
  t.mipmaps = levels;
  t.generateMipmaps = false;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

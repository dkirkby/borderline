// Turning longitude/latitude outlines into meshes on the unit sphere.
// Axes: +y is the north pole and +z is longitude 0 on the equator.
import * as THREE from "three";
import { tilesUnder } from "./layers.js";

export const DEG = Math.PI / 180;
const MAX_EDGE = 3; // degrees; longer edges are split so they follow the sphere

export function toVector(lon, lat) {
  const c = Math.cos(lat * DEG);
  return new THREE.Vector3(c * Math.sin(lon * DEG), Math.sin(lat * DEG), c * Math.cos(lon * DEG));
}

function decode(ring) {
  const out = [];
  let x = 0, y = 0;
  for (let i = 0; i < ring.length; i += 2) {
    x += ring[i];
    y += ring[i + 1];
    out.push(new THREE.Vector2(x / 1e4, y / 1e4));
  }
  return out;
}

export function fillGeometry(polygons) {
  const positions = [], index = [], tiles = new Set();
  for (const rings of polygons) {
    const [outer, ...holes] = rings.map(decode);
    if (THREE.ShapeUtils.isClockWise(outer)) outer.reverse();
    for (const h of holes) if (!THREE.ShapeUtils.isClockWise(h)) h.reverse();
    const pts = [outer, ...holes].flat();
    const base = positions.length / 3;
    const middles = new Map();
    const middle = (a, b) => {
      const key = a < b ? a * 4194304 + b : b * 4194304 + a;
      let m = middles.get(key);
      if (m === undefined) {
        m = pts.push(new THREE.Vector2((pts[a].x + pts[b].x) / 2, (pts[a].y + pts[b].y) / 2)) - 1;
        middles.set(key, m);
      }
      return m;
    };
    const stack = THREE.ShapeUtils.triangulateShape(outer, holes);
    while (stack.length) {
      const [a, b, c] = stack.pop();
      const ab = pts[a].distanceTo(pts[b]), bc = pts[b].distanceTo(pts[c]), ca = pts[c].distanceTo(pts[a]);
      const longest = Math.max(ab, bc, ca);
      if (longest <= MAX_EDGE) {
        index.push(base + a, base + b, base + c);
        tilesUnder(pts[a], pts[b], pts[c], tiles);
      }
      else if (longest === ab) { const m = middle(a, b); stack.push([a, m, c], [m, b, c]); }
      else if (longest === bc) { const m = middle(b, c); stack.push([a, b, m], [a, m, c]); }
      else { const m = middle(c, a); stack.push([a, b, m], [m, b, c]); }
    }
    for (const p of pts) positions.push(...toVector(p.x, p.y));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(index);
  g.userData.tiles = tiles; // map tiles this place covers
  return g;
}

// Every place in one mesh, coloured per vertex. entries: [[polygons, [r, g, b]], ...]
export function atlasGeometry(entries) {
  const positions = [], colors = [], index = [], tiles = new Set();
  for (const [polygons, rgb] of entries) {
    const g = fillGeometry(polygons);
    const base = positions.length / 3;
    for (const v of g.attributes.position.array) positions.push(v);
    for (let i = positions.length / 3 - base; i > 0; i--) colors.push(...rgb);
    for (const i of g.index.array) index.push(base + i);
    for (const t of g.userData.tiles) tiles.add(t);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("ink", new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(index);
  g.userData.tiles = tiles;
  return g;
}

// `shores` says which edges are coast, as runs of edges for each ring (see tools/build_data.py). Each
// edge's "coast" value is 0 on a border, 1 on a coast and 2 round an island with no borders at all.
export function outlineGeometry(polygons, closed = true, shores = null) {
  const from = [], to = [], coast = [], starts = []; // starts: the first edge of each ring
  for (const [r, ring] of polygons.flat().entries()) {
    const pts = decode(ring);
    const wet = shores ? coastEdges(shores[r], pts.length) : [];
    const first = coast.length;
    starts.push(first);
    for (let i = 0; i < pts.length - (closed ? 0 : 1); i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      // Cuts along the antimeridian and round the pole are not real edges.
      if (Math.abs(a.x) > 179.999 && Math.abs(b.x) > 179.999) continue;
      if (a.y < -89.9 || b.y < -89.9) continue;
      const n = Math.max(1, Math.ceil(a.distanceTo(b) / MAX_EDGE));
      let p = toVector(a.x, a.y);
      for (let k = 1; k <= n; k++) {
        const q = toVector(a.x + (b.x - a.x) * k / n, a.y + (b.y - a.y) * k / n);
        from.push(p.x, p.y, p.z);
        to.push(q.x, q.y, q.z);
        coast.push(wet[i] ?? 0);
        p = q;
      }
    }
    if (!coast.includes(0, first)) coast.fill(2, first);
  }
  const g = edges(from, to, coast);
  g.userData.coastal = coast.some((c) => c > 0);
  g.userData.starts = starts;
  return g;
}

// An open line through points given as [lon, lat]
export function pathGeometry(points) {
  const v = points.map((p) => toVector(...p).toArray());
  return edges(v.slice(0, -1).flat(), v.slice(1).flat(), new Array(v.length - 1).fill(0));
}

// Ferry routes, each a list of points, as dashes to draw and a dot at each end. Each edge has how far along its route it
// runs, in radians, or -1 for a dot. `userData.starts` has where each route's edges begin, and the end of the last.
export function ferryGeometry(routes) {
  const from = [], to = [], along = [], starts = [0];
  for (const points of routes) {
    const v = points.map((p) => toVector(...p));
    let far = 0;
    for (let i = 1; i < v.length; i++) {
      const next = far + v[i - 1].angleTo(v[i]);
      from.push(...v[i - 1].toArray());
      to.push(...v[i].toArray());
      along.push(far, next);
      far = next;
    }
    for (const end of [v[0], v.at(-1)]) {
      from.push(...end.toArray());
      to.push(...end.toArray());
      along.push(-1, -1);
    }
    starts.push(along.length / 2);
  }
  const g = edges(from, to, new Array(along.length / 2).fill(0));
  g.deleteAttribute("coast");
  g.setAttribute("along", new THREE.InstancedBufferAttribute(new Float32Array(along), 2));
  g.setAttribute("used", new THREE.InstancedBufferAttribute(new Float32Array(along.length / 2), 1));
  g.userData.starts = starts;
  return g;
}

function edges(from, to, coast) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([0, -0.5, 0, 1, -0.5, 0, 1, 0.5, 0, 0, 0.5, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute("from", new THREE.InstancedBufferAttribute(new Float32Array(from), 3));
  g.setAttribute("to", new THREE.InstancedBufferAttribute(new Float32Array(to), 3));
  g.setAttribute("coast", new THREE.InstancedBufferAttribute(new Float32Array(coast), 1));
  g.instanceCount = from.length / 3;
  return g;
}

// Runs of edges, land first -> 1 for each edge that is coast, else 0
export function coastEdges(runs, count) {
  const wet = new Array(count).fill(0);
  for (let k = 0, i = 0; k < runs.length; k += 2) {
    i += runs[k];
    const end = k + 1 < runs.length ? i + runs[k + 1] : count;
    while (i < end) wet[i++] = 1;
  }
  return wet;
}

const FACES = [ // [normal, u axis, v axis] for the six sides of a cube round the globe
  [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
  [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
  [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [0, 1, 0], [1, 0, 0]],
];

// A patch of sphere round some coasts, with a "near" value on each vertex that runs
// from 1 at the coast to 0 at its reach. coasts: [{ points: [lon, lat, ...] / 100, reach: radians }]
export function waterGeometry(coasts) {
  const smallest = Math.min(...coasts.map((c) => c.reach));
  const N = Math.min(4000, Math.ceil(2 / (smallest / 9))); // grid cells along a cube edge
  const positions = [], near = [], index = [];
  const dot = (a, b) => a[0] * b.x + a[1] * b.y + a[2] * b.z;
  for (const [normal, uAxis, vAxis] of FACES) {
    const grid = new Map(); // cell corner -> nearness
    for (const { points, reach } of coasts) {
      for (let k = 0; k < points.length; k += 2) {
        const p = toVector(points[k] / 100, points[k + 1] / 100);
        const w = dot(normal, p);
        if (w < 0.4) continue;
        const cu = dot(uAxis, p) / w, cv = dot(vAxis, p) / w;
        const r = reach * (1 + cu * cu + cv * cv) * 1.05; // covers the stretch towards cube corners
        if (cu - r > 1 || cu + r < -1 || cv - r > 1 || cv + r < -1) continue;
        const cell = (x) => Math.max(0, Math.min(N, Math.round((x + 1) / 2 * N)));
        for (let i = cell(cu - r); i <= cell(cu + r); i++) {
          for (let j = cell(cv - r); j <= cell(cv + r); j++) {
            const u = 2 * i / N - 1, v = 2 * j / N - 1;
            const len = Math.sqrt(1 + u * u + v * v);
            const dx = (normal[0] + u * uAxis[0] + v * vAxis[0]) / len - p.x;
            const dy = (normal[1] + u * uAxis[1] + v * vAxis[1]) / len - p.y;
            const dz = (normal[2] + u * uAxis[2] + v * vAxis[2]) / len - p.z;
            const value = 1 - Math.sqrt(dx * dx + dy * dy + dz * dz) / reach;
            const key = i * 8192 + j;
            if (value > (grid.get(key) ?? -0.4)) grid.set(key, value);
          }
        }
      }
    }
    const ids = new Map();
    for (const [key, value] of grid) {
      const u = 2 * Math.floor(key / 8192) / N - 1, v = 2 * (key % 8192) / N - 1;
      const len = Math.sqrt(1 + u * u + v * v);
      ids.set(key, near.length);
      near.push(value);
      for (let a = 0; a < 3; a++) positions.push((normal[a] + u * uAxis[a] + v * vAxis[a]) / len);
    }
    for (const [key, a] of ids) {
      const b = ids.get(key + 8192), c = ids.get(key + 8193), d = ids.get(key + 1);
      if (b !== undefined && c !== undefined && d !== undefined) index.push(a, b, c, a, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("near", new THREE.Float32BufferAttribute(near, 1));
  g.setIndex(index);
  return g;
}

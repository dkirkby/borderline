// Seafaring: from one port to another, naming each body of water on the way. The rules, and the course a ship
// takes through the waters named. No drawing or page code in here.
import { isWithin, the, cap } from "./rules.js";

const DEG = Math.PI / 180;
const EARTH_KM = 6371.0088;
const LANE_COST = [1, 1.25, 1.8, 3]; // how much longer each grade of lane counts as, the last being tight to the shore
const TURN = 6;                      // corners are eased over up to this many degrees either side

export class Sea {
  // `data` is web/data/sea.json, made by tools/build_sea.py
  constructor(world, data) {
    this.groups = world.groups;
    this.ports = data.ports;
    this.canals = data.canals;
    this.shapes = data.shapes;
    this.waters = {};
    for (const [name, w] of Object.entries(world.waters)) this.waters[name] = { ...w, coasts: Object.keys(w.at) };
    Object.assign(this.waters, data.canals);
    this.nodes = [];
    for (let i = 0; i < data.nodes.length; i += 2) this.nodes.push([data.nodes[i] / 1000, data.nodes[i + 1] / 1000]);
    this.lanes = data.waters;
    this.gates = {}; // gates[a][b] = openings between two waters, each a list of nodes along it
    for (const [a, b, openings] of data.gates) {
      (this.gates[a] ??= {})[b] = openings;
      (this.gates[b] ??= {})[a] = openings;
    }
  }

  adjoining(water) {
    return Object.keys(this.gates[water] ?? {});
  }

  // Where a canal runs, as a list of points
  canalPath(name) {
    const [lanes] = this.lanes[name].lanes;
    return [this.nodes[lanes[0]], ...lanes.filter((_, i) => i % 2).map((n) => this.nodes[n])];
  }

  // Fewest waters to name to reach `target`, from a port ({ port }) or from a water ({ water, at: where the ship is }).
  // Among equals, roughly the shortest to sail.
  route({ port, water, at }, target) {
    const goal = this.ports[target];
    const best = new Map(); // "water|came from" -> cost
    const queue = [];
    const add = (name, from, here, cost, prev) => {
      const key = `${name}|${from}`;
      if (cost >= (best.get(key) ?? Infinity)) return;
      best.set(key, cost);
      queue.push({ name, here, cost, prev, key });
    };
    const STEP = 1e6; // more than any number of kilometers
    if (port) for (const w of Object.keys(this.ports[port].via)) add(w, "", this.ports[port].at, STEP, null);
    else add(water, "", at, 0, null);
    while (queue.length) {
      let i = 0;
      for (let k = 1; k < queue.length; k++) if (queue[k].cost < queue[i].cost) i = k;
      const [node] = queue.splice(i, 1);
      if (node.cost > best.get(node.key)) continue;
      if (node.done) {
        const out = [];
        for (let n = node.prev; n; n = n.prev) out.unshift(n.name);
        return port ? out : out.slice(1);
      }
      if (goal.via[node.name]) {
        const cost = node.cost + kmBetween(node.here, goal.at);
        best.set("done", Math.min(cost, best.get("done") ?? Infinity));
        queue.push({ done: true, key: "done", cost, prev: node });
        continue;
      }
      for (const [next, openings] of Object.entries(this.gates[node.name] ?? {})) {
        let near = Infinity, gate;
        for (const n of openings.flat()) {
          const d = kmBetween(node.here, this.nodes[n]) + kmBetween(this.nodes[n], goal.at);
          if (d < near) { near = d; gate = this.nodes[n]; }
        }
        add(next, node.name, gate, node.cost + STEP + kmBetween(node.here, gate), node);
      }
    }
    return null;
  }

  // ---- the ship's course

  #links(water) {
    const w = this.lanes[water];
    if (w.links) return w.links;
    w.links = new Map();
    const add = (a, b, cost) => (w.links.get(a) ?? w.links.set(a, []).get(a)).push([b, cost]);
    w.lanes.forEach((lanes, grade) => {
      for (let i = 0; i < lanes.length; i += 2) {
        const cost = kmBetween(this.nodes[lanes[i]], this.nodes[lanes[i + 1]]) * LANE_COST[grade];
        add(lanes[i], lanes[i + 1], cost);
        add(lanes[i + 1], lanes[i], cost);
      }
    });
    return w.links;
  }

  // Shortest ways through one water, from any of `starts` (node -> cost so far)
  #spread(water, starts) {
    const links = this.#links(water);
    const cost = new Map(starts), prev = new Map(), done = new Set();
    const open = new Set(cost.keys());
    while (open.size) {
      let at, least = Infinity;
      for (const n of open) if (cost.get(n) < least) { least = cost.get(n); at = n; }
      open.delete(at);
      done.add(at);
      for (const [to, c] of links.get(at) ?? []) {
        if (done.has(to) || least + c >= (cost.get(to) ?? Infinity)) continue;
        cost.set(to, least + c);
        prev.set(to, at);
        open.add(to);
      }
    }
    return { cost, back: (to) => { const path = [to]; while (prev.has(path[0])) path.unshift(prev.get(path[0])); return path; } };
  }

  // The course of a ship that left `port` and has been through `waters` in turn. It ends at the port `target` if given,
  // or else a little way into the last water. -> { points: [[lon, lat], ...], km, end: [lon, lat], beyond: a point further into the last water, for its name }
  course(port, waters, target = null) {
    const from = this.ports[port].via[waters[0]];
    const legs = [];
    let starts = new Map([[from.at(-1), 0]]);
    waters.forEach((water, i) => {
      const leg = this.#spread(water, starts);
      legs.push(leg);
      if (i === waters.length - 1) return;
      starts = new Map();
      for (const n of this.gates[water][waters[i + 1]].flat()) if (leg.cost.has(n)) starts.set(n, leg.cost.get(n));
    });
    const last = waters.at(-1);
    const landfall = target && this.ports[target].via[last];
    let node = landfall ? landfall.at(-1) : this.lanes[last].middle;
    // Back through the legs. Each entry is one stretch of the course: { at, gate: the opening it slides along }
    const stops = [];
    let beyond;
    for (let i = legs.length - 1; i >= 0; i--) {
      const path = legs[i].back(node);
      const leg = path.map((n) => ({ at: this.nodes[n] }));
      if (i === legs.length - 1) {
        const inward = landfall ? legs[i].back(this.lanes[last].middle).map((n) => ({ at: this.nodes[n] })) : leg.slice();
        beyond = this.#rest(inward, last, 3);
        if (!landfall) this.#rest(leg, last);
      }
      if (i > 0) {
        const opening = this.gates[waters[i - 1]][waters[i]].find((o) => o.includes(path[0]));
        leg[0].gate = opening.map((n) => this.nodes[n]);
        // Having gone in and come straight back out, show the ship to have been there.
        if (waters[i + 1] === waters[i - 1] && leg.length === 1) {
          const spur = this.#spread(waters[i], new Map([[path[0], 0]])).back(this.lanes[waters[i]].middle).map((n) => ({ at: this.nodes[n] }));
          this.#rest(spur, waters[i]);
          leg.push(...spur.slice(1), ...spur.slice(0, -1).reverse());
        }
      }
      stops.unshift(...(i < legs.length - 1 ? leg.slice(0, -1) : leg));
      node = path[0];
    }
    slide(stops);
    const points = smooth([this.ports[port].at, ...from.slice(0, -1).map((n) => this.nodes[n]), ...stops.map((s) => s.at),
      ...(landfall ? [...landfall.slice(0, -1).reverse().map((n) => this.nodes[n]), this.ports[target].at] : [])]);
    let km = 0;
    for (let i = 1; i < points.length; i++) km += kmBetween(points[i - 1], points[i]);
    return { points, km, end: points.at(-1), beyond };
  }

  // Cut a course towards the middle of a water short, once it is well inside. Returns where it ends.
  #rest(leg, water, times = 1) {
    let left = times * Math.min(5, Math.max(0.12, 0.4 * this.waters[water].radius)) * DEG * EARTH_KM;
    for (let i = 1; i < leg.length; i++) {
      const d = kmBetween(leg[i - 1].at, leg[i].at);
      if (d >= left) {
        leg[i] = { at: toLonLat(between(toXyz(leg[i - 1].at), toXyz(leg[i].at), left / d)) };
        leg.length = i + 1;
        break;
      }
      left -= d;
    }
    return leg.at(-1).at;
  }
}

export class Voyage {
  seafaring = true;

  constructor(sea, start, target) {
    this.map = sea;
    this.start = start;
    this.target = target;
    this.sea = null; // the water the ship is in, or null in port
    this.waters = []; // in the order they were sailed
    this.visited = new Set();
    this.trail = [{ name: start, kind: "port" }];
    this.steps = this.misses = this.hints = 0;
    this.status = "playing";
    this.best = sea.route({ port: start }, target);
    this.course = null;
  }

  get at() { return this.course?.end ?? this.map.ports[this.start].at; }

  // Waters the ship could sail into next
  get next() { return this.sea ? this.map.adjoining(this.sea) : Object.keys(this.map.ports[this.start].via); }

  // Every country with a coast on a water sailed so far, and the one the ship set out from
  get seen() {
    return new Set([this.map.ports[this.start].place, ...this.waters.flatMap((w) => this.map.waters[w].coasts)]);
  }

  hasBeen(name) { return this.visited.has(name); }

  // Turn a name covering several waters ("Atlantic") into the one next to this one.
  resolve(entry) {
    if (entry.kind !== "group") return { entry };
    const here = entry.members.filter((w) => this.next.includes(w));
    if (here.length > 1 || (here.length && entry.members.includes(this.sea))) return { choices: here };
    return { entry: { name: here[0] ?? entry.members[0], kind: "water", said: here.length ? undefined : entry.name } };
  }

  objection({ name, said = name }) {
    if (name === this.sea) return { text: `You’re already in ${the(name)}.`, free: true };
    if (this.next.includes(name)) return null;
    const smaller = this.next.some((w) => isWithin(this.map, w, said));
    if (this.sea) {
      return smaller
        ? { text: `On this map, ${the(this.sea)} opens only onto smaller waters split off from ${the(said)}. Name one of those.`, free: true }
        : { text: `${cap(the(this.sea))} doesn’t open onto ${the(said)}.` };
    }
    if (smaller) return { text: `On this map, ${this.start} is on a smaller water split off from ${the(said)}. Name that one.`, free: true };
    if (this.map.ports[this.start].near.includes(name)) {
      return { text: `${cap(the(name))} is close, but on this map ${this.start} is on the water next to it.`, free: true };
    }
    return { text: `${this.start} isn’t on ${the(said)}.` };
  }

  move(entry) {
    if (this.status !== "playing") return { ok: false, text: "This round is over.", counted: false };
    const no = this.objection(entry);
    if (no) {
      if (!no.free) this.misses++;
      return { ok: false, text: no.text, counted: !no.free };
    }
    this.sea = entry.name;
    this.waters.push(entry.name);
    this.visited.add(entry.name);
    this.trail.push({ name: entry.name, kind: "water" });
    this.steps++;
    if (this.map.ports[this.target].via[entry.name]) {
      this.status = "won";
      this.trail.push({ name: this.target, kind: "port" });
    }
    this.course = this.map.course(this.start, this.waters, this.status === "won" ? this.target : null);
    return { ok: true };
  }

  // The next water on the way with the fewest left to name
  hint() {
    if (this.status !== "playing") return null;
    const way = this.map.route(this.sea ? { water: this.sea, at: this.at } : { port: this.start }, this.target);
    if (!way) return null;
    this.hints++;
    return { name: way[0], kind: "water" };
  }
}

// Pick two ports in different countries with a sensible number of waters between them.
export function pickVoyage(sea, { min = 3, max = 9, random = Math.random } = {}) {
  const pool = Object.keys(sea.ports);
  const pick = () => pool[Math.floor(random() * pool.length)];
  for (;;) {
    const start = pick(), target = pick();
    if (sea.ports[start].place === sea.ports[target].place) continue;
    const { length } = sea.route({ port: start }, target);
    if (length >= min && length <= max) return { start, target };
  }
}

// ---- geometry on the sphere

function toXyz([lon, lat]) {
  const c = Math.cos(lat * DEG);
  return [c * Math.cos(lon * DEG), c * Math.sin(lon * DEG), Math.sin(lat * DEG)];
}
const toLonLat = ([x, y, z]) => [Math.atan2(y, x) / DEG, Math.atan2(z, Math.hypot(x, y)) / DEG];
const angle = (a, b) => 2 * Math.asin(Math.min(1, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 2));
const kmBetween = (a, b) => angle(toXyz(a), toXyz(b)) * EARTH_KM;

function between(a, b, t) { // along the great circle
  const w = angle(a, b);
  if (w < 1e-9) return a;
  const p = Math.sin((1 - t) * w) / Math.sin(w), q = Math.sin(t * w) / Math.sin(w);
  return a.map((v, i) => p * v + q * b[i]);
}

// Openings are only sampled here and there, so move each crossing along to where the course runs straightest.
function slide(stops) {
  for (let pass = 0; pass < 4; pass++) {
    stops.forEach((stop, i) => {
      if (!(stop.gate?.length > 2) || !i || i === stops.length - 1) return;
      stop.k ??= stop.gate.findIndex((p) => p[0] === stop.at[0] && p[1] === stop.at[1]);
      const a = toXyz(stops[i - 1].at), b = toXyz(stops[i + 1].at);
      if (stop.k < 1 || stop.k > stop.gate.length - 2) return; // against the shore, so stay put
      let least = Infinity;
      for (let t = stop.k - 0.7; t <= stop.k + 0.7; t += 0.05) {
        const f = Math.floor(t);
        const p = between(toXyz(stop.gate[f]), toXyz(stop.gate[f + 1]), t - f);
        const d = angle(a, p) + angle(p, b);
        if (d < least) { least = d; stop.at = toLonLat(p); }
      }
    });
  }
}

// Ease the ship round each corner. The curve goes through the corner and swings wide of it, because
// what the ship is turning round, such as a cape, is on the inside.
function smooth(list) {
  const v = [];
  for (const p of list.map(toXyz)) if (!v.length || angle(v.at(-1), p) > 1e-6) v.push(p);
  const heading = (from, to) => { // along the ground, setting out from `from`
    const dot = from[0] * to[0] + from[1] * to[1] + from[2] * to[2];
    return unit(to.map((x, j) => x - dot * from[j]));
  };
  const out = [v[0]];
  const curve = (a, da, b, db, d) => { // from a heading da to b heading db, about d apart
    const c = a.map((x, j) => x + da[j] * d / 3), e = b.map((x, j) => x - db[j] * d / 3);
    const n = d > 0.5 * DEG ? 14 : 6;
    for (let k = 1; k <= n; k++) {
      const t = k / n, u = 1 - t;
      out.push(unit(a.map((x, j) => u ** 3 * x + 3 * u * u * t * c[j] + 3 * u * t * t * e[j] + t ** 3 * b[j])));
    }
  };
  const turn = v.map((p, i) => { // which way the ship points at each corner
    const ahead = i < v.length - 1 && heading(p, v[i + 1]), behind = i > 0 && heading(p, v[i - 1]);
    const way = !ahead ? behind.map((x) => -x) : !behind ? ahead : ahead.map((x, j) => x - behind[j]);
    return Math.hypot(...way) < 0.2 ? ahead : unit(way); // turned right round
  });
  for (let i = 1; i < v.length; i++) {
    const a = v[i - 1], b = v[i], length = angle(a, b);
    const d = Math.min(length / 2, TURN * DEG);
    const p = between(a, b, d / length), q = between(b, a, d / length);
    curve(a, turn[i - 1], p, heading(p, b), d);
    for (let n = Math.ceil((length - 2 * d) / (1.5 * DEG)), k = 1; k <= n; k++) out.push(between(p, q, k / n));
    curve(q, heading(q, b), b, turn[i], d);
  }
  return out.map(toLonLat);
}

function unit(p) {
  const r = Math.hypot(...p) || 1;
  return p.map((x) => x / r);
}

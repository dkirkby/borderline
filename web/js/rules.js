// The rules of the game. No drawing or page code in here, so it can be tested on its own.

export const MAX_CROSSING_KM = 1300;

// A hint may name a country on a route up to this many steps longer than the best one.
const HINT_DETOUR = 2;
const HINT_BUDGET = 3000; // places to try per route when weighing up a hint

// Whether `water` is commonly thought of as part of the water or group called `bigger`.
export function isWithin({ waters, groups }, water, bigger) {
  const group = Object.entries(groups).find(([, g]) => g.members.includes(bigger))?.[0];
  for (let w = waters[water]?.within; w; w = waters[w]?.within) {
    if (w === bigger || w === group || groups[bigger]?.members.includes(w)) return true;
  }
  return false;
}

// With `waters` on, a crossing is two moves: into a named body of water, then onto land. With it
// off, a crossing is one move straight to the far coast, over any single body of water.
// Either way, it can only end somewhere that no chain of land borders leads to from the coast it left.
export class Atlas {
  constructor(world, { waters = false, maxKm = MAX_CROSSING_KM } = {}) {
    this.namesWaters = waters;
    this.places = world.places;
    this.waters = world.waters;
    this.groups = world.groups;
    this.maxKm = maxKm;
    this.watersOf = {};
    for (const name of Object.keys(this.places)) this.watersOf[name] = [];
    for (const [w, { km }] of Object.entries(this.waters)) {
      for (const name of Object.keys(km)) this.watersOf[name].push(w);
    }
    // Places joined by land borders, directly or through others, share a landmass number.
    this.landmass = {};
    let count = 0;
    for (const first of Object.keys(this.places)) {
      if (first in this.landmass) continue;
      this.landmass[first] = count;
      const joined = [first];
      for (const name of joined) { // grows as it goes
        for (const next of this.places[name].borders) {
          if (next in this.landmass) continue;
          this.landmass[next] = count;
          joined.push(next);
        }
      }
      count++;
    }
    // landings[water][from] = places a crossing of that water can end
    this.landings = {};
    for (const [w, { km }] of Object.entries(this.waters)) {
      this.landings[w] = {};
      for (const [from, row] of Object.entries(km)) {
        this.landings[w][from] = Object.keys(row).filter((to) => row[to] <= maxKm && !this.byLand(from, to));
      }
    }
    // Waters that lead somewhere, which is all a route needs to consider.
    this.crossings = {};
    for (const name of Object.keys(this.places)) {
      this.crossings[name] = !waters ? [] : this.watersOf[name].filter((w) => this.landings[w][name].length);
    }
    // Places one move away without naming any water.
    this.nextTo = {};
    for (const [name, { borders }] of Object.entries(this.places)) {
      const across = waters ? [] : this.watersOf[name].flatMap((w) => this.landings[w][name]);
      this.nextTo[name] = [...new Set([...borders, ...across])];
    }
  }

  // Whether land borders alone lead from one place to another, however long the way round.
  byLand(from, to) {
    return this.landmass[from] === this.landmass[to];
  }

  // Shortest distance from one coast to another over a single body of water, or undefined if they share none.
  kmAcross(from, to) {
    const all = this.watersOf[from].map((w) => this.waters[w].km[from][to]).filter((km) => km !== undefined);
    return all.length ? Math.min(...all) : undefined;
  }

  // Steps to `target` from everywhere, ignoring that waters get used up. This never
  // overestimates, so it can guide the real search below.
  stepsTo(target, visited) {
    const dist = { [target]: 0 };
    const levels = [[target]];
    for (let d = 0; d < levels.length; d++) {
      for (const place of levels[d] ?? []) {
        if (dist[place] !== d) continue;
        const reach = (to, cost) => {
          if (visited.has(to) || dist[to] <= d + cost) return;
          dist[to] = d + cost;
          (levels[d + cost] ??= []).push(to);
        };
        for (const to of this.nextTo[place]) reach(to, 1);
        for (const w of this.crossings[place]) {
          if (!visited.has(w)) for (const to of this.landings[w][place]) reach(to, 2);
        }
      }
    }
    return dist;
  }

  // Fewest-step route that visits nowhere twice. Returns null if there is
  // none, or undefined if the search was cut short without an answer.
  // `state` is { at, sea, visited }: `at` is the last land, `sea` the water the player is in (or null).
  //
  // Waters are used up as they are crossed, so arriving somewhere cheaply but with an
  // ocean spent is not always best. Each place keeps every arrival that is not beaten
  // on both steps and waters used.
  route(state, target, budget = 20000) {
    const { at, sea, visited } = state;
    const blocked = new Set(visited);
    blocked.delete(at); // where the player is standing is still a valid place to leave from
    const togo = this.stepsTo(target, blocked);
    const seen = new Map(); // place -> arrivals kept, as { steps, used }
    const queue = []; // queue[estimated total steps] = nodes
    const add = (prev, place, via, cost) => {
      if (visited.has(place) || togo[place] === undefined) return;
      const steps = prev.steps + cost;
      const used = via ? [...prev.used, via] : prev.used;
      (queue[steps + togo[place]] ??= []).push({ place, via, prev, steps, used });
    };
    const root = { place: at, via: null, prev: null, steps: 0, used: [] };
    if (sea) for (const to of this.landings[sea][at]) add(root, to, null, 1);
    else if (togo[at] !== undefined) queue[togo[at]] = [root];

    for (let total = 0; total < queue.length; total++) {
      const level = queue[total] ?? [];
      while (level.length) {
        const node = level.pop();
        if (node.place === target) return this.#unwind(node);
        const kept = seen.get(node.place) ?? [];
        if (kept.some((k) => k.steps <= node.steps && k.used.every((w) => node.used.includes(w)))) continue;
        if (--budget < 0) return undefined;
        kept.push(node);
        seen.set(node.place, kept);
        for (const to of this.nextTo[node.place]) add(node, to, null, 1);
        for (const w of this.crossings[node.place]) {
          if (visited.has(w) || node.used.includes(w)) continue;
          for (const to of this.landings[w][node.place]) add(node, to, w, 2);
        }
      }
    }
    return null;
  }

  #unwind(node) {
    const out = [];
    for (let n = node; n?.prev; n = n.prev) {
      out.unshift(n.place);
      if (n.via) out.unshift(n.via);
    }
    return out;
  }
}

export class Game {
  constructor(atlas, start, target) {
    this.atlas = atlas;
    this.start = start;
    this.target = target;
    this.at = start;       // last land stood on
    this.sea = null;       // water the player is currently in
    this.visited = new Set([start]);
    this.trail = [{ name: start, kind: "place" }];
    this.steps = 0;
    this.misses = 0;
    this.hints = 0;
    this.status = "playing"; // playing | won
    this.best = atlas.route(this, target);
  }

  // Turn a name covering several waters ("Atlantic") into the one on this coast.
  // -> { entry } or { choices: [name, ...] }
  resolve(entry) {
    if (entry.kind !== "group") return { entry };
    const here = entry.members.filter((w) => this.at in this.atlas.waters[w].km);
    if (here.length > 1 && !this.sea) return { choices: here };
    return { entry: { name: here[0] ?? entry.members[0], kind: "water", said: here.length ? undefined : entry.name } };
  }

  // Why `entry` cannot be entered now, or null if it can.
  // `free` marks slips that are not wrong geography and so do not count as misses.
  objection(entry) {
    const { name, kind } = entry;
    const { places, waters, maxKm } = this.atlas;
    if (name === (this.sea ?? this.at)) return { text: `You’re already in ${the(name)}.`, free: true };
    if (this.sea && kind === "water") {
      return { text: `You’re at sea, so your next move has to be onto land.`, free: true };
    }
    if (kind === "water") {
      if (this.at in waters[name].km) return null;
      const said = entry.said ?? name;
      if (this.atlas.watersOf[this.at].some((w) => isWithin(this.atlas, w, said))) {
        return { text: `On this map, ${the(this.at)} touches only smaller waters split off from ${the(said)}. Name one of those.`, free: true };
      }
      return { text: `${cap(the(this.at))} ${has(this.at)} no coast on ${the(said)}.` };
    }
    if (this.sea) {
      if (name === this.at) return null; // turning back to the coast just left
      const km = waters[this.sea].km[this.at][name];
      if (km === undefined) return { text: `${cap(the(name))} ${has(name)} no coast on ${the(this.sea)}.` };
      if (this.atlas.byLand(this.at, name)) return { text: this.#overland(this.at, name) };
      if (km > maxKm) {
        return { text: `Too far: ${the(name)} is ${km.toLocaleString("en")} km from ${the(this.at)} across ${the(this.sea)}. ` +
                       `The limit is ${maxKm.toLocaleString("en")} km.` };
      }
      return null;
    }
    if (this.atlas.nextTo[this.at].includes(name)) return null;
    if (!this.atlas.namesWaters) {
      if (this.atlas.byLand(this.at, name)) return { text: this.#overland(this.at, name) };
      const km = this.atlas.kmAcross(this.at, name);
      return { text: km === undefined
        ? `${cap(the(this.at))} and ${the(name)} share neither a land border nor a body of water.`
        : `Too far: ${the(name)} is ${km.toLocaleString("en")} km from ${the(this.at)} across the water. ` +
          `The limit is ${maxKm.toLocaleString("en")} km.` };
    }
    return { text: `${cap(the(name))} ${isPlural(name) ? "don’t" : "doesn’t"} share a land border with ${the(this.at)}.` };
  }

  // Why water can't be crossed between two places on the same landmass. From the sea, the two may well be neighbors.
  #overland(from, to) {
    return this.atlas.places[from].borders.includes(to)
      ? `${cap(the(from))} and ${the(to)} share a land border, so you can’t cross water between them.`
      : `You can get from ${the(from)} to ${the(to)} by land, but they do not share a land border.`;
  }

  // A good next move, as { name, kind }, or null. Prefers a country, and suggests water only
  // when every bordering country is a dead end or takes the player well out of their way.
  // If the only way on is back through somewhere already visited, it suggests that instead.
  hint() {
    if (this.status !== "playing") return null;
    const { atlas, at, sea, visited, target } = this;
    const goal = atlas.places[target].at;
    const here = atlas.places[at].at;
    const off = (point) => { // angle between the way to `point` and the way to the target
      const d = Math.abs(bearing(here, point) - bearing(here, goal));
      return Math.min(d, 2 * Math.PI - d);
    };
    const better = (a, b) => a.steps - b.steps || a.off - b.off;
    const nextLands = sea ? [...atlas.landings[sea][at], at] : atlas.nextTo[at];
    const nextWaters = sea ? [] : atlas.crossings[at];
    const rank = (stepsAfter, open) => {
      const option = (kind, where, stateAt) => (name) => ({
        name, kind, off: off(where(name)), steps: name === target ? 1 : 1 + stepsAfter(stateAt(name), name),
      });
      return [
        nextLands.filter(open).map(option("place", (n) => atlas.places[n].at, (n) => ({ at: n, sea: null }))).sort(better),
        nextWaters.filter(open).map(option("water", (n) => atlas.waters[n].at[at], (n) => ({ at, sea: n }))).sort(better),
      ];
    };
    let lands = [], waters = [];
    if (atlas.route(this, target, HINT_BUDGET)) {
      [lands, waters] = rank(
        (state, name) => atlas.route({ ...state, visited: new Set([...visited, name]) }, target, HINT_BUDGET)?.length ?? Infinity,
        (name) => !visited.has(name));
    }
    let best = Math.min(lands[0]?.steps ?? Infinity, waters[0]?.steps ?? Infinity);
    if (best === Infinity) { // backtracking needed: head straight for the target
      const togo = atlas.stepsTo(target, new Set());
      const landing = (w) => 1 + Math.min(...atlas.landings[w][at].map((n) => togo[n] ?? Infinity));
      [lands, waters] = rank((state) => (state.sea ? landing(state.sea) : togo[state.at] ?? Infinity), () => true);
      best = Math.min(lands[0]?.steps ?? Infinity, waters[0]?.steps ?? Infinity);
      if (best === Infinity) return null;
      lands = lands.filter((l) => l.steps === best);
    }
    const [land] = lands, [water] = waters;
    this.hints++;
    const pick = land && land.steps <= best + HINT_DETOUR ? land : water;
    return { name: pick.name, kind: pick.kind };
  }

  // -> { ok: true, km? } or { ok: false, text, counted }
  move(entry) {
    if (this.status !== "playing") return { ok: false, text: "This round is over.", counted: false };
    const no = this.objection(entry);
    if (no) {
      if (!no.free) this.misses++;
      return { ok: false, text: no.text, counted: !no.free };
    }
    const result = { ok: true };
    const { places } = this.atlas;
    if (entry.kind === "water") {
      this.sea = entry.name;
    } else {
      if (this.sea && entry.name !== this.at) result.km = this.atlas.waters[this.sea].km[this.at][entry.name];
      else if (!this.sea && !places[this.at].borders.includes(entry.name)) result.km = this.atlas.kmAcross(this.at, entry.name);
      this.at = entry.name;
      this.sea = null;
    }
    this.visited.add(entry.name);
    this.trail.push({ name: entry.name, kind: entry.kind });
    this.steps++;
    if (this.at === this.target) this.status = "won";
    return result;
  }
}

// Initial compass bearing from one [lon, lat] to another, in radians.
function bearing([lon0, lat0], [lon1, lat1]) {
  const r = Math.PI / 180;
  const dl = (lon1 - lon0) * r;
  return Math.atan2(Math.sin(dl) * Math.cos(lat1 * r),
    Math.cos(lat0 * r) * Math.sin(lat1 * r) - Math.sin(lat0 * r) * Math.cos(lat1 * r) * Math.cos(dl));
}

// Pick a start and a non-adjacent target whose best route has a sensible length.
export function pickRound(atlas, { min = 3, max = 8, random = Math.random } = {}) {
  const pool = Object.keys(atlas.places).filter((n) => atlas.places[n].target);
  const pick = () => pool[Math.floor(random() * pool.length)];
  for (;;) {
    const start = pick();
    const target = pick();
    if (start === target || atlas.nextTo[start].includes(target)) continue;
    const route = atlas.route({ at: start, sea: null, visited: new Set([start]) }, target);
    if (route && route.length >= min && route.length <= max) return { start, target };
  }
}

// ---- small words

const PLURAL = /(Islands|Emirates|States|Netherlands|Philippines|Bahamas|Maldives|Seychelles|Comoros|Grenadines|Territories|Lands)$/;
const WITH_THE = /(Islands|Emirates|United States|Netherlands|Philippines|Bahamas|Maldives|Seychelles|Comoros|Republic|Kingdom|Lands|Territory|Republic of the Congo|DR Congo|Gambia|Isle of Man|Sea|Ocean|Gulf|Channel|Canal|Strait|Passage|Bight|River|Lagoon|Reef|Passages|Skagerrak|Kattegat|Bab-el-Mandeb|Río de la Plata|Bosporus|Dardanelles|Øresund)$/;
const isPlural = (name) => PLURAL.test(name) && !/^United/.test(name);
const has = (name) => (isPlural(name) ? "have" : "has");
export const cap = (s) => s[0].toUpperCase() + s.slice(1);
export const the = (name) =>
  WITH_THE.test(name) || /^(Gulf|Bay|Bight|Sea|Straits?) of /.test(name) ? `the ${name}` : name;

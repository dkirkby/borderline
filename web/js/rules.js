// The rules of the game. No drawing or page code in here, so it can be tested on its own.

export const MAX_CROSSING_KM = 1300;

// A hint may name a country on a route up to this many steps longer than the best one.
const HINT_DETOUR = 2;

// Landmasses with more than one country, each by one of its countries. Places joined by a chain of land
// borders count as one landmass here, so Afro-Eurasia runs on through Borneo and New Guinea.
const LANDMASSES = {
  Egypt: { name: "Afro-Eurasia", about: "Africa, Asia and Europe", continent: true },
  Panama: { name: "the Americas", continent: true },
  Haiti: { name: "Hispaniola" },
  Ireland: { name: "Great Britain and Ireland" },
  "Saint Martin": { name: "the island of Saint Martin" },
};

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
// Either way, it can only end somewhere that no chain of land borders leads to from the coast it left,
// and once off a landmass, the only way back onto it is at the country the player left it from.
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
    this.landmassInfo = {}; // number -> { name, about?, continent? }, for those with more than one country
    for (const [name, info] of Object.entries(LANDMASSES)) this.landmassInfo[this.landmass[name]] = info;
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
    // Places one move away without naming any water, and those of them that take a crossing.
    this.nextTo = {};
    this.across = {};
    for (const [name, { borders }] of Object.entries(this.places)) {
      this.across[name] = waters ? [] : [...new Set(this.watersOf[name].flatMap((w) => this.landings[w][name]))];
      this.nextTo[name] = [...borders, ...this.across[name]];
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

  // The landmasses left behind after crossing water, or null if the crossing is not allowed.
  // `left` lists the country each one was left from, oldest first. Going back to one of those picks up
  // from there as if the player had never gone on.
  cross(left, from, to) {
    const back = left.indexOf(to);
    if (back >= 0) return left.slice(0, back);
    return left.some((name) => this.byLand(name, to)) ? null : [...left, from];
  }

  // Every sensible move from a state, as the state it leads to plus the `name` to give for it.
  // A state is { at, sea, left }: `at` is the last land, `sea` the water the player is in (or null).
  moves({ at, sea = null, left = [] }) {
    const out = [];
    const land = (to) => {
      const after = this.cross(left, at, to);
      if (after) out.push({ name: to, at: to, sea: null, left: after });
    };
    if (sea) {
      this.landings[sea][at].forEach(land);
      out.push({ name: at, at, sea: null, left });
      return out;
    }
    for (const to of this.places[at].borders) out.push({ name: to, at: to, sea: null, left });
    this.across[at].forEach(land);
    for (const w of this.crossings[at]) out.push({ name: w, at, sea: w, left });
    return out;
  }

  // Steps to `target` from every place, if nothing had been left behind yet. No state is ever closer than this.
  stepsTo(target) {
    const togo = { [target]: 0 };
    const queue = [target];
    const reach = (from, to, cost) => {
      if (togo[to] <= togo[from] + cost) return;
      togo[to] = togo[from] + cost;
      queue.push(to);
    };
    for (const place of queue) { // grows as it goes
      for (const to of this.places[place].borders) reach(place, to, 1);
      // Leaving the target's landmass never helps, since the way back is where it was left.
      const cross = (to, cost) => { if (this.byLand(place, target) || !this.byLand(to, target)) reach(place, to, cost); };
      for (const to of this.across[place]) cross(to, 1);
      for (const w of this.crossings[place]) for (const to of this.landings[w][place]) cross(to, 2);
    }
    return togo;
  }

  // Fewest-step route from a state, as the names to give, or null if there is none that stays out of `avoid`.
  // With `togo` from stepsTo, it looks only for routes of up to `limit` steps, which is much quicker.
  route(state, target, { avoid = new Set(), togo = {}, limit = Infinity } = {}) {
    const { left: before = [] } = state;
    // States with the same key have the same ways on. Of the landmasses left along the way, only those with
    // several countries matter, since the shortest route never goes back to somewhere it has been.
    const behind = (left) => left.map((name, i) =>
      (name === before[i] ? name : this.landmassInfo[this.landmass[name]]?.name ?? "")).filter(Boolean).join("|");
    const seen = {}; // what is left behind -> names got to like that
    const queue = [{ at: state.at, sea: state.sea, left: before, behind: behind(before), steps: 0 }];
    (seen[queue[0].behind] = new Set()).add(state.sea ? `${state.sea}|${state.at}` : state.at);
    for (const node of queue) { // grows as it goes
      for (const next of this.moves(node)) {
        next.steps = node.steps + 1;
        if (avoid.has(next.name) || next.steps + (togo[next.at] ?? 0) - (next.sea ? 1 : 0) > limit) continue;
        next.behind = next.left === node.left ? node.behind : behind(next.left);
        const got = seen[next.behind] ??= new Set();
        const k = next.sea ? `${next.sea}|${next.at}` : next.at;
        if (got.has(k)) continue;
        got.add(k);
        next.prev = node;
        if (next.at === target && !next.sea) {
          const out = [];
          for (let n = next; n.prev; n = n.prev) out.unshift(n.name);
          return out;
        }
        queue.push(next);
      }
    }
    return null;
  }
}

export class Game {
  constructor(atlas, start, target) {
    this.atlas = atlas;
    this.start = start;
    this.target = target;
    this.at = start;       // last land stood on
    this.sea = null;       // water the player is currently in
    this.left = [];        // the country each landmass left behind was left from, oldest first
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
      return this.#noReturn(name);
    }
    if (this.atlas.places[this.at].borders.includes(name)) return null;
    if (this.atlas.nextTo[this.at].includes(name)) return this.#noReturn(name);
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

  // Why a landmass left behind can't be returned to at `name`, or null if it can or was never left.
  #noReturn(name) {
    const { atlas, left, at } = this;
    if (atlas.cross(left, at, name)) return null;
    const exit = left.find((l) => atlas.byLand(l, name));
    return { text: `You left ${atlas.landmassInfo[atlas.landmass[name]].name} from ${the(exit)}, so you can only return to it there.` };
  }

  // What to warn the player of before a move that takes them off a landmass and onto an island, or null.
  // Nothing is lost by going back the way they came, or by arriving.
  caution({ name, kind }) {
    const { atlas, at, left, target } = this;
    if (kind !== "place" || name === target || atlas.byLand(at, name) || this.objection({ name, kind })) return null;
    const leaving = atlas.landmassInfo[atlas.landmass[at]];
    if (!leaving || left.includes(name) || atlas.landmassInfo[atlas.landmass[name]]?.continent) return null;
    return `Going to ${the(name)} takes you off ${leaving.name}${leaving.about ? ` (${leaving.about})` : ""}. ` +
      `From there, you can only continue to a different landmass, or go back to ${the(at)}.`;
  }

  // Why water can't be crossed between two places on the same landmass. From the sea, the two may well be neighbors.
  #overland(from, to) {
    return this.atlas.places[from].borders.includes(to)
      ? `${cap(the(from))} and ${the(to)} share a land border, so you can’t cross water between them.`
      : `You can get from ${the(from)} to ${the(to)} by land, but they do not share a land border.`;
  }

  // A good next move, as { name, kind }, or null. Prefers a country the player has not been to, and
  // suggests water, or going back, only when every such country is well out of their way.
  hint() {
    if (this.status !== "playing") return null;
    const { atlas, at, visited, target } = this;
    const goal = atlas.places[target].at;
    const here = atlas.places[at].at;
    const off = (point) => { // angle between the way to `point` and the way to the target
      const d = Math.abs(bearing(here, point) - bearing(here, goal));
      return Math.min(d, 2 * Math.PI - d);
    };
    const togo = atlas.stepsTo(target);
    const most = (atlas.route(this, target)?.length ?? -Infinity) + HINT_DETOUR;
    const stepsVia = (next, avoid) =>
      1 + (next.name === target ? 0 : atlas.route(next, target, { avoid, togo, limit: most - 1 })?.length ?? Infinity);
    const options = atlas.moves(this).map((next) => ({
      next,
      name: next.name,
      kind: next.sea ? "water" : "place",
      steps: stepsVia(next),
      off: off(next.sea ? atlas.waters[next.sea].at[at] : atlas.places[next.at].at),
      again: visited.has(next.name), // been there
    })).filter((o) => o.steps < Infinity).sort((a, b) => a.steps - b.steps || a.again - b.again || a.off - b.off);
    if (!options.length) return null;
    this.hints++;
    const { name, kind } = options.find((o) => o.kind === "place" && !o.again && stepsVia(o.next, visited) <= most) ?? options[0];
    return { name, kind };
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
      if (!this.atlas.byLand(this.at, entry.name)) this.left = this.atlas.cross(this.left, this.at, entry.name);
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
export function pickRound(atlas, { min = 3, max = 12, random = Math.random } = {}) {
  const pool = Object.keys(atlas.places).filter((n) => atlas.places[n].target);
  const pick = () => pool[Math.floor(random() * pool.length)];
  for (;;) {
    const start = pick();
    const target = pick();
    if (start === target || atlas.nextTo[start].includes(target)) continue;
    const route = atlas.route({ at: start }, target);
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

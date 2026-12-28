// The rules of the game. No drawing or page code in here, so it can be tested on its own.

// Between the closest points of two coastlines, whichever waters lie there
export const MAX_CROSSING_KM = 700;

// The same, where a chain of land borders joins the two countries
export const SHORT_CROSSING_KM = 100;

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

// How many turns round the world, either way, a route may be from where the player set out.
const MAX_TURN = 2;

// A key for a place on a given turn round the world
const spot = (name, turn = 0) => (turn ? `${name}@${turn}` : name);

// Whether `water` is commonly thought of as part of the water or group called `bigger`.
export function isWithin({ waters, groups }, water, bigger) {
  const group = Object.entries(groups).find(([, g]) => g.members.includes(bigger))?.[0];
  for (let w = waters[water]?.within; w; w = waters[w]?.within) {
    if (w === bigger || w === group || groups[bigger]?.members.includes(w)) return true;
  }
  return false;
}

// With `waters` on, a crossing is two moves: into a named body of water, then onto land. With it
// off, a crossing is one move straight to the far coast, over any single body of water. Both coasts have to be on that
// water, but how far apart they are is measured wherever they are closest, even if that is on some other water.
// Either way, if a chain of land borders leads from the coast it left to where it ends, only a short crossing will do, and
// none at all between two countries that share a border. Such a crossing counts as staying on the landmass.
// Once off a landmass, the only way back onto it is at the country the player left it from, however short the crossing.
// With `around` on, for trips around the world, that last rule holds only until the player has been right round:
// see `turnOver`.
// `world` is web/data/world.json, with web/data/distances.json as its `distances`.
export class Atlas {
  #row = {}; // place -> its place in the table of distances
  #table;

  constructor(world, { waters = false, around = false, maxKm = MAX_CROSSING_KM, shortKm = SHORT_CROSSING_KM } = {}) {
    this.namesWaters = waters;
    this.around = around;
    this.places = world.places;
    this.waters = world.waters;
    this.groups = world.groups;
    this.maxKm = maxKm;
    this.shortKm = shortKm;
    this.#table = world.distances.km;
    world.distances.names.forEach((name, i) => { this.#row[name] = i; });
    this.watersOf = {};
    for (const name of Object.keys(this.places)) this.watersOf[name] = [];
    for (const w of Object.keys(this.waters)) for (const name of this.coasts(w)) this.watersOf[name].push(w);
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
    for (const w of Object.keys(this.waters)) {
      this.landings[w] = {};
      for (const from of this.coasts(w)) {
        this.landings[w][from] = this.coasts(w).filter((to) => to !== from && this.inReach(from, to));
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

  // Whether water between two different coasts is narrow enough to cross.
  inReach(from, to) {
    if (this.places[from].borders.includes(to)) return false;
    return this.km(from, to) <= (this.byLand(from, to) ? this.shortKm : this.maxKm);
  }

  shareWater(from, to) {
    return this.watersOf[from].some((w) => this.onCoast(to, w));
  }

  // Every place with a coast on a body of water
  coasts(water) {
    return Object.keys(this.waters[water].at);
  }

  onCoast(name, water) {
    return name in this.waters[water].at;
  }

  // Shortest distance between two different places' coastlines, or null if either has none.
  km(from, to) {
    const i = this.#row[from], j = this.#row[to];
    return this.#table[Math.max(i, j)][Math.min(i, j)];
  }

  // How many times round the world a move over water adds: 1 going east over the 180th meridian, -1 going west,
  // or else 0. It goes by the middle of each country, and no crossing is long enough to leave the way in doubt.
  // No landmass here reaches right round, so moves by land never count, and `turn` is the same all over a landmass
  // until the player has left it and come at it from the other side.
  turnOver(from, to) {
    return this.around ? Math.round((this.places[from].at[0] - this.places[to].at[0]) / 360) || 0 : 0; // never -0
  }

  // What crossing water to `to` does to a state, as its new { left, turn }, or null if the crossing is not allowed.
  // `left` lists the country each landmass was left from, oldest first, and which `turn` that was on. Going back to
  // one of those picks up from there as if the player had never gone on.
  cross({ at, left = [], turn = 0 }, to) {
    if (this.byLand(at, to)) return { left, turn };
    const now = turn + this.turnOver(at, to);
    const back = left.findIndex((l) => l.name === to && l.turn === now);
    if (back >= 0) return { left: left.slice(0, back), turn: now };
    if (left.some((l) => l.turn === now && this.byLand(l.name, to))) return null;
    return { left: [...left, { name: at, turn }], turn: now };
  }

  // Every sensible move from a state, as the state it leads to plus the `name` to give for it.
  // A state is { at, sea, left, turn }: `at` is the last land, `sea` the water the player is in (or null).
  moves({ at, sea = null, left = [], turn = 0 }) {
    const out = [];
    const land = (to) => {
      const after = this.cross({ at, left, turn }, to);
      if (after) out.push({ name: to, at: to, sea: null, ...after });
    };
    if (sea) {
      this.landings[sea][at].forEach(land);
      out.push({ name: at, at, sea: null, left, turn });
      return out;
    }
    for (const to of this.places[at].borders) out.push({ name: to, at: to, sea: null, left, turn });
    this.across[at].forEach(land);
    for (const w of this.crossings[at]) out.push({ name: w, at, sea: w, left, turn });
    return out;
  }

  // Steps to `target`, on the given turn, from everywhere (by `spot`), if nothing had been left behind yet.
  // No state is ever closer than this.
  stepsTo(target, goal = 0) {
    const togo = { [spot(target, goal)]: 0 };
    const queue = [{ place: target, turn: goal }];
    const home = (place, turn) => turn === goal && this.byLand(place, target);
    for (const { place, turn } of queue) { // grows as it goes
      const steps = togo[spot(place, turn)];
      const reach = (to, there, cost) => {
        if (Math.abs(there) > MAX_TURN || togo[spot(to, there)] <= steps + cost) return;
        togo[spot(to, there)] = steps + cost;
        queue.push({ place: to, turn: there });
      };
      for (const to of this.places[place].borders) reach(to, turn, 1);
      // Leaving the target's landmass never helps, since the way back is where it was left.
      const cross = (to, cost) => {
        const there = turn + this.turnOver(place, to);
        if (home(place, turn) || !home(to, there)) reach(to, there, cost);
      };
      for (const to of this.across[place]) cross(to, 1);
      for (const w of this.crossings[place]) for (const to of this.landings[w][place]) cross(to, 2);
    }
    return togo;
  }

  // Fewest-step route from a state to `target`, on turn `goal`, as the names to give. Null if there is none that stays
  // out of `avoid`, a set of spots. With `togo` from stepsTo, it looks only for routes of up to `limit` steps, which is
  // much quicker.
  route(state, target, { goal = 0, avoid = new Set(), togo = {}, limit = Infinity } = {}) {
    const { left: before = [], turn = 0 } = state;
    // States with the same key have the same ways on. Of the landmasses left along the way, only those with
    // several countries matter, since the shortest route never goes back to somewhere it has been.
    const behind = (left) => left.map((l, i) => {
      const name = l === before[i] ? l.name : this.landmassInfo[this.landmass[l.name]]?.name;
      return name ? spot(name, l.turn) : "";
    }).filter(Boolean).join("/");
    const seen = {}; // what is left behind -> spots got to like that
    const queue = [{ at: state.at, sea: state.sea, left: before, turn, behind: behind(before), steps: 0 }];
    (seen[queue[0].behind] = new Set()).add(spot(state.sea ? `${state.sea}|${state.at}` : state.at, turn));
    for (const node of queue) { // grows as it goes
      for (const next of this.moves(node)) {
        next.steps = node.steps + 1;
        if (Math.abs(next.turn) > MAX_TURN || avoid.has(spot(next.name, next.turn))) continue;
        if (next.steps + (togo[spot(next.at, next.turn)] ?? 0) - (next.sea ? 1 : 0) > limit) continue;
        next.behind = next.left === node.left ? node.behind : behind(next.left);
        const got = seen[next.behind] ??= new Set();
        const k = spot(next.sea ? `${next.sea}|${next.at}` : next.at, next.turn);
        if (got.has(k)) continue;
        got.add(k);
        next.prev = node;
        if (next.at === target && next.turn === goal && !next.sea) {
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

// From one country to another or, with `around` 1 (east) or -1 (west), around the world and back to the same one.
// That needs an atlas with `around` on.
export class Game {
  constructor(atlas, start, target, around = 0) {
    this.atlas = atlas;
    this.start = start;
    this.target = target;
    this.around = around;
    this.at = start;       // last land stood on
    this.sea = null;       // water the player is currently in
    this.turn = 0;         // times round the world, as in Atlas.turnOver
    this.left = [];        // where each landmass left behind was left, as in Atlas.cross
    this.been = new Set([start]); // as spots
    this.visited = new Set([start]);
    this.trail = [{ name: start, kind: "place" }];
    this.steps = 0;
    this.misses = 0;
    this.hints = 0;
    this.status = "playing"; // playing | won
    this.best = atlas.route(this, target, { goal: around });
  }

  // Degrees of longitude covered in the right direction on a trip around the world, from the middle of one country to
  // the middle of the next. Every meridian has been crossed when it gets to 360 with the player back at the start.
  get degrees() {
    const { places } = this.atlas;
    return this.around * (places[this.at].at[0] - places[this.start].at[0] + 360 * this.turn);
  }

  // Whether the player has already been to `name` (this time round, on a trip around the world)
  hasBeen(name) {
    const water = !(name in this.atlas.places);
    return this.been.has(spot(name, this.turn + (water ? 0 : this.atlas.turnOver(this.at, name))));
  }

  // Turn a name covering several waters ("Atlantic") into the one on this coast.
  // -> { entry } or { choices: [name, ...] }
  resolve(entry) {
    if (entry.kind !== "group") return { entry };
    const here = entry.members.filter((w) => this.atlas.onCoast(this.at, w));
    if (here.length > 1 && !this.sea) return { choices: here };
    return { entry: { name: here[0] ?? entry.members[0], kind: "water", said: here.length ? undefined : entry.name } };
  }

  // Why `entry` cannot be entered now, or null if it can.
  // `free` marks slips that are not wrong geography and so do not count as misses.
  objection(entry) {
    const { name, kind } = entry;
    if (name === (this.sea ?? this.at)) return { text: `You’re already in ${the(name)}.`, free: true };
    if (this.sea && kind === "water") {
      return { text: `You’re at sea, so your next move has to be onto land.`, free: true };
    }
    if (kind === "water") {
      if (this.atlas.onCoast(this.at, name)) return null;
      const said = entry.said ?? name;
      if (this.atlas.watersOf[this.at].some((w) => isWithin(this.atlas, w, said))) {
        return { text: `On this map, ${the(this.at)} touches only smaller waters split off from ${the(said)}. Name one of those.`, free: true };
      }
      return { text: `${cap(the(this.at))} ${has(this.at)} no coast on ${the(said)}.` };
    }
    if (this.sea) {
      if (name === this.at) return null; // turning back to the coast just left
      if (!this.atlas.onCoast(name, this.sea)) return { text: `${cap(the(name))} ${has(name)} no coast on ${the(this.sea)}.` };
      if (this.atlas.landings[this.sea][this.at].includes(name)) return this.#noReturn(name);
      return this.atlas.byLand(this.at, name) ? { text: this.#overland(this.at, name) } : this.#tooFar(name);
    }
    if (this.atlas.places[this.at].borders.includes(name)) return null;
    if (this.atlas.nextTo[this.at].includes(name)) return this.#noReturn(name);
    if (!this.atlas.namesWaters) {
      if (this.atlas.byLand(this.at, name)) return { text: this.#overland(this.at, name) };
      if (this.atlas.shareWater(this.at, name)) return this.#tooFar(name);
      return { text: `${cap(the(this.at))} and ${the(name)} share neither a land border nor a body of water.` };
    }
    return { text: `${cap(the(name))} ${isPlural(name) ? "don’t" : "doesn’t"} share a land border with ${the(this.at)}.` };
  }

  // Why a coast on another landmass is too far away to cross to.
  #tooFar(name) {
    const { maxKm } = this.atlas, km = this.atlas.km(this.at, name);
    return { text: `Too far: ${the(name)} ${isPlural(name) ? "are" : "is"} ${km.toLocaleString("en")} km from ${the(this.at)}, coast to coast. ` +
                   `The limit is ${maxKm.toLocaleString("en")} km.` };
  }

  // Why a landmass left behind can't be returned to at `name`, or null if it can or was never left.
  #noReturn(name) {
    const { atlas, left, at } = this;
    if (atlas.cross(this, name)) return null;
    const turn = this.turn + atlas.turnOver(at, name);
    const exit = left.find((l) => l.turn === turn && atlas.byLand(l.name, name)).name;
    return { text: `You left ${atlas.landmassInfo[atlas.landmass[name]].name} from ${the(exit)}, so you can only return to it there` +
                   `${this.around ? ", or from the other side of the world" : ""}.` };
  }

  // What to warn the player of before a move that takes them off a landmass and onto an island, or null.
  // Nothing is lost by going back the way they came, or by arriving.
  caution({ name, kind }) {
    const { atlas, at, target } = this;
    if (kind !== "place" || name === target || atlas.byLand(at, name) || this.objection({ name, kind })) return null;
    const leaving = atlas.landmassInfo[atlas.landmass[at]];
    if (!leaving || this.hasBeen(name) || atlas.landmassInfo[atlas.landmass[name]]?.continent) return null;
    return `Going to ${the(name)} takes you off ${leaving.name}${leaving.about ? ` (${leaving.about})` : ""}. ` +
      `From there, you can only continue to a different landmass, or go back to ${the(at)}` +
      `${this.around ? ", until you’ve gone round the world" : ""}.`;
  }

  // Why water can't be crossed between two places on the same landmass. From the sea, the two may well be neighbors.
  #overland(from, to) {
    const { atlas } = this;
    if (atlas.places[from].borders.includes(to)) {
      return `${cap(the(from))} and ${the(to)} share a land border, so you can’t cross water between them.`;
    }
    const text = `You can get from ${the(from)} to ${the(to)} by land, but they do not share a land border.`;
    if (!atlas.shareWater(from, to)) return text;
    return `${text} Crossing water instead is only for coasts within ${atlas.shortKm} km, and theirs are ${atlas.km(from, to).toLocaleString("en")} km apart.`;
  }

  // A good next move, as { name, kind }, or null. Prefers a country the player has not been to, and
  // suggests water, or going back, only when every such country is well out of their way.
  hint() {
    if (this.status !== "playing") return null;
    const { atlas, at, target, around: goal } = this;
    const here = atlas.places[at].at;
    // Due east or west, until the target is this side of the 180th meridian
    const ahead = this.turn === goal ? bearing(here, atlas.places[target].at) : Math.sign(goal - this.turn) * Math.PI / 2;
    const off = (point) => { // angle between the way to `point` and the way to go
      const d = Math.abs(bearing(here, point) - ahead);
      return Math.min(d, 2 * Math.PI - d);
    };
    const togo = atlas.stepsTo(target, goal);
    const most = (atlas.route(this, target, { goal, togo })?.length ?? -Infinity) + HINT_DETOUR;
    const stepsVia = (next, avoid) =>
      1 + (next.name === target && next.turn === goal ? 0 : atlas.route(next, target, { goal, avoid, togo, limit: most - 1 })?.length ?? Infinity);
    const options = atlas.moves(this).map((next) => ({
      next,
      name: next.name,
      kind: next.sea ? "water" : "place",
      steps: stepsVia(next),
      off: off(next.sea ? atlas.waters[next.sea].at[at] : atlas.places[next.at].at),
      again: this.been.has(spot(next.name, next.turn)),
    })).filter((o) => o.steps < Infinity).sort((a, b) => a.steps - b.steps || a.again - b.again || a.off - b.off);
    if (!options.length) return null;
    this.hints++;
    const { name, kind } = options.find((o) => o.kind === "place" && !o.again && stepsVia(o.next, this.been) <= most) ?? options[0];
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
    if (entry.kind === "water") {
      this.sea = entry.name;
    } else {
      if (entry.name !== this.at && !this.atlas.places[this.at].borders.includes(entry.name)) {
        result.km = this.atlas.km(this.at, entry.name);
        Object.assign(this, this.atlas.cross(this, entry.name));
      }
      this.at = entry.name;
      this.sea = null;
    }
    this.visited.add(entry.name);
    this.been.add(spot(entry.name, this.turn));
    this.trail.push({ name: entry.name, kind: entry.kind });
    this.steps++;
    if (this.at === this.target && this.turn === this.around && !this.sea) this.status = "won";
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

// Pick a country and a direction for a trip around the world, from those where there is a way.
export function pickAround(atlas, { random = Math.random } = {}) {
  const pool = Object.keys(atlas.places).filter((n) => atlas.places[n].target);
  for (;;) {
    const start = pool[Math.floor(random() * pool.length)];
    const around = random() < 0.5 ? 1 : -1;
    if (atlas.route({ at: start }, start, { goal: around })) return { start, target: start, around };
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

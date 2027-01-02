// The rules of the game. No drawing or page code in here, so it can be tested on its own.

// How many turns round the world, either way, a route may be from where the player set out.
const MAX_TURN = 2;

// A key for a place or body of water on a given turn round the world
const spot = (name, turn = 0) => (turn ? `${name}@${turn}` : name);

// Whether `water` is commonly thought of as part of the water or group called `bigger`.
export function isWithin({ waters, groups }, water, bigger) {
  const group = Object.entries(groups).find(([, g]) => g.members.includes(bigger))?.[0];
  for (let w = waters[water]?.within; w; w = waters[w]?.within) {
    if (w === bigger || w === group || groups[bigger]?.members.includes(w)) return true;
  }
  return false;
}

// Which moves are allowed. Every one of them works both ways.
//
// The player can always go over a land border. Otherwise it is by ferry, in one move to the country on the other side, or
// with `waters` on, by moving freely between a country and the waters on its coast, and from one body of water to any that
// adjoins it. There are no ferries then.
// With `around` on, for trips around the world, moves also count turns round the world: see `turnOver`.
//
// `world` is web/data/world.json, with web/data/ferries.json as its `ferries` and web/data/adjoining.json as its
// `adjoining`.
export class Atlas {
  constructor(world, { waters = false, around = false } = {}) {
    this.namesWaters = waters;
    this.around = around;
    this.places = world.places;
    this.waters = world.waters;
    this.groups = world.groups;
    this.adjoining = world.adjoining;
    this.watersOf = {};
    for (const name of Object.keys(this.places)) this.watersOf[name] = [];
    for (const w of Object.keys(this.waters)) for (const name of this.coasts(w)) this.watersOf[name].push(w);
    this.ferries = {}; // ferries[a][b] = km, both ways
    for (const name of Object.keys(this.places)) this.ferries[name] = {};
    if (!waters) for (const [a, b, km] of world.ferries) this.ferries[a][b] = this.ferries[b][a] = km;
    // Everything one move away from each place and body of water, countries first
    this.nextTo = {};
    for (const [name, { borders }] of Object.entries(this.places)) {
      this.nextTo[name] = [...borders, ...Object.keys(this.ferries[name]), ...(waters ? this.watersOf[name] : [])];
    }
    if (waters) for (const w of Object.keys(this.waters)) this.nextTo[w] = [...this.coasts(w), ...this.adjoining[w]];
  }

  // Every place with a coast on a body of water
  coasts(water) {
    return Object.keys(this.waters[water].at);
  }

  onCoast(name, water) {
    return name in this.waters[water].at;
  }

  // Somewhere to stand for a body of water: off the coast of `near` if it has one there, or else in the middle.
  seaPoint(water, near) {
    return this.waters[water].at[near] ?? this.waters[water].label;
  }

  // How many times round the world a move between countries adds: 1 going east over the 180th meridian, -1 going west, or
  // else 0. It goes by the middle of each country, and no ferry is long enough to leave the way in doubt.
  turnOver(from, to) {
    return this.around ? Math.round((this.places[from].at[0] - this.places[to].at[0]) / 360) || 0 : 0; // never -0
  }

  // Every move from a country or body of water, as { name, turn }
  moves({ name, turn = 0 }) {
    return this.nextTo[name].map((to) => ({ name: to, turn: turn + this.turnOver(name, to) }));
  }

  // Where a game ends: at the target or, with `nextDoor`, at any country one move from it. That doesn't count if the
  // game starts at one.
  goals(start, target, nextDoor) {
    const beside = nextDoor ? this.nextTo[target].filter((name) => name in this.places) : [];
    return beside.includes(start) ? [target] : [target, ...beside];
  }

  // Steps to the nearest of `goals`, on the given turn, from everywhere that leads to one (by `spot`)
  stepsTo(goals, goal = 0) {
    const queue = goals.map((name) => ({ name, turn: goal }));
    const togo = Object.fromEntries(queue.map(({ name, turn }) => [spot(name, turn), 0]));
    for (const at of queue) { // grows as it goes
      for (const from of this.moves(at)) { // every move works both ways
        if (Math.abs(from.turn) > MAX_TURN || spot(from.name, from.turn) in togo) continue;
        togo[spot(from.name, from.turn)] = togo[spot(at.name, at.turn)] + 1;
        queue.push(from);
      }
    }
    return togo;
  }

  // A route with the fewest steps to any of `goals`, on turn `goal`, as the names to give. Null if there is none. `from`
  // is { name, turn }, a country or a body of water.
  route(from, goals, goal = 0) {
    const togo = this.stepsTo(goals, goal);
    const left = ({ name, turn }) => togo[spot(name, turn)];
    if (left(from) === undefined) return null;
    const out = [];
    let at = from;
    while (left(at)) {
      at = this.moves(at).find((next) => left(next) === left(at) - 1);
      out.push(at.name);
    }
    return out;
  }
}

// From one country to another or, with `around` 1 (east) or -1 (west), around the world and back to the same one.
// That needs an atlas with `around` on. With `nextDoor`, for when the player can see where the target is, it is enough to get
// to a country that borders it or has a ferry to it. Trips around the world still have to end at home.
export class Game {
  constructor(atlas, start, target, around = 0, nextDoor = false) {
    this.atlas = atlas;
    this.start = start;
    this.target = target;
    this.around = around;
    this.at = start;       // last land stood on
    this.sea = null;       // water the player is currently in
    this.turn = 0;         // times round the world, as in Atlas.turnOver
    this.been = new Set([start]); // as spots
    this.visited = new Set([start]);
    this.trail = [{ name: start, kind: "place" }];
    this.steps = 0;
    this.misses = 0;
    this.hints = 0;
    this.status = "playing"; // playing | won
    this.setNextDoor(nextDoor);
  }

  // Change whether next door is near enough. The game is won at once if the player is there.
  setNextDoor(on) {
    this.goals = this.atlas.goals(this.start, this.target, on && !this.around);
    this.best = this.atlas.route({ name: this.start }, this.goals, this.around);
    this.#checkWon();
  }

  #checkWon() {
    if (!this.sea && this.steps && this.turn === this.around && this.goals.includes(this.at)) this.status = "won";
  }

  // The country or body of water the player is in
  get here() {
    return this.sea ?? this.at;
  }

  // Degrees of longitude covered in the right direction on a trip around the world, from the middle of one country to
  // the middle of the next. Every meridian has been crossed when it gets to 360 with the player back at the start.
  get degrees() {
    const { places } = this.atlas;
    return this.around * (places[this.at].at[0] - places[this.start].at[0] + 360 * this.turn);
  }

  // Whether the player has already been to `name` (this time round, on a trip around the world)
  hasBeen(name) {
    return this.been.has(spot(name, this.turn + this.atlas.turnOver(this.here, name)));
  }

  // Turn a name covering several waters ("Atlantic") into the one next to where the player is.
  // -> { entry } or { choices: [name, ...] }
  resolve(entry) {
    if (entry.kind !== "group") return { entry };
    const next = entry.members.filter((w) => this.atlas.nextTo[this.here].includes(w));
    if (next.length > 1 || (next.length && entry.members.includes(this.sea))) return { choices: next };
    return { entry: { name: next[0] ?? entry.members[0], kind: "water", said: next.length ? undefined : entry.name } };
  }

  // Why `entry` cannot be entered now, or null if it can.
  // `free` marks slips that are not wrong geography and so do not count as misses.
  objection({ name, kind, said = name }) {
    const { atlas, at, sea } = this;
    if (name === this.here) return { text: `You’re already in ${the(name)}.`, free: true };
    const next = atlas.nextTo[this.here];
    if (next.includes(name)) return null;
    if (kind === "water") {
      if (next.some((w) => isWithin(atlas, w, said))) {
        return { text: `On this map, ${sea ? `${the(sea)} opens only onto` : `${the(at)} touches only`} smaller waters split off from ${the(said)}. Name one of those.`, free: true };
      }
      return { text: sea ? `${cap(the(sea))} doesn’t open onto ${the(said)}.` : `${cap(the(at))} ${has(at)} no coast on ${the(said)}.` };
    }
    if (sea) return { text: `${cap(the(name))} ${has(name)} no coast on ${the(sea)}.` };
    if (atlas.namesWaters) return { text: `${cap(the(name))} ${isPlural(name) ? "don’t" : "doesn’t"} share a land border with ${the(at)}.` };
    return { text: `There is no land border or ferry between ${the(at)} and ${the(name)}.` };
  }

  // A good next move, as { name, kind }, or null if there is no way to the target. It is always on a route with the
  // fewest steps. Where there are several, it is to a country the player has not been to if possible, and closest to
  // the direction of the target.
  hint() {
    if (this.status !== "playing") return null;
    const { atlas, at, sea, target, turn, around: goal } = this;
    const here = sea ? atlas.seaPoint(sea, at) : atlas.places[at].at;
    // Due east or west, until the target is this side of the 180th meridian
    const ahead = turn === goal ? bearing(here, atlas.places[target].at) : Math.sign(goal - turn) * Math.PI / 2;
    const off = (point) => { // angle between the way to `point` and the way to go
      const d = Math.abs(bearing(here, point) - ahead);
      return Math.min(d, 2 * Math.PI - d);
    };
    const togo = atlas.stepsTo(this.goals, goal);
    const left = togo[spot(this.here, turn)];
    if (left === undefined) return null;
    const [best] = atlas.moves({ name: this.here, turn }).filter((next) => togo[spot(next.name, next.turn)] === left - 1).map((next) => {
      const kind = next.name in atlas.places ? "place" : "water";
      const again = this.been.has(spot(next.name, next.turn));
      return { name: next.name, kind, last: kind === "water" || again, again, off: off(kind === "water" ? atlas.seaPoint(next.name, at) : atlas.places[next.name].at) };
    }).sort((a, b) => a.last - b.last || a.again - b.again || a.off - b.off);
    this.hints++;
    return { name: best.name, kind: best.kind };
  }

  // -> { ok: true, ferry: km, if it took one } or { ok: false, text, counted }
  move(entry) {
    if (this.status !== "playing") return { ok: false, text: "This round is over.", counted: false };
    const no = this.objection(entry);
    if (no) {
      if (!no.free) this.misses++;
      return { ok: false, text: no.text, counted: !no.free };
    }
    const result = { ok: true };
    this.turn += this.atlas.turnOver(this.here, entry.name);
    if (entry.kind === "water") {
      this.sea = entry.name;
    } else {
      const ferry = !this.sea && this.atlas.ferries[this.at][entry.name];
      if (ferry) result.ferry = ferry;
      this.at = entry.name;
      this.sea = null;
    }
    this.visited.add(entry.name);
    this.been.add(spot(entry.name, this.turn));
    this.trail.push({ name: entry.name, kind: entry.kind });
    this.steps++;
    this.#checkWon();
    return result;
  }
}

// Fill in the whole world, one country at a time. Each has to border one that is already there, or have a ferry to one. The
// few places that nothing leads to are left out.
export class Jigsaw {
  constructor(atlas, start) {
    this.jigsaw = true;
    this.atlas = atlas;
    this.start = start;
    this.at = start;       // the latest country
    this.visited = new Set([start]);
    this.trail = [{ name: start, kind: "place" }];
    this.steps = 0;
    this.misses = 0;
    this.hints = 0;
    this.status = "playing"; // playing | won
    this.best = Object.keys(atlas.stepsTo([start])).filter((name) => name !== start); // every one of them has to be named
  }

  // How many countries there are to fill in, with the first
  get total() {
    return this.best.length + 1;
  }

  get here() {
    return this.at;
  }

  hasBeen(name) {
    return this.visited.has(name);
  }

  resolve(entry) {
    return { entry };
  }

  // The countries already there that `name` can be reached from
  #from(name) {
    return this.atlas.nextTo[name].filter((next) => this.visited.has(next));
  }

  // The closest country to the latest one that could go in now, as { name, kind }
  hint() {
    if (this.status !== "playing") return null;
    const { places } = this.atlas;
    const [name] = this.best.filter((n) => !this.visited.has(n) && this.#from(n).length)
      .map((n) => [n, apart(places[this.at].at, places[n].at)])
      .reduce((a, b) => (b[1] < a[1] ? b : a));
    this.hints++;
    return { name, kind: "place" };
  }

  // -> { ok: true, and if it took a ferry, ferry: km, from: name } or { ok: false, text, counted }
  move({ name }) {
    if (this.status !== "playing") return { ok: false, text: "This round is over.", counted: false };
    if (this.visited.has(name)) return { ok: false, text: `${cap(the(name))} ${isPlural(name) ? "are" : "is"} already on your map.`, counted: false };
    const from = this.#from(name);
    if (!from.length) {
      this.misses++;
      return { ok: false, text: `There is no land border or ferry to ${the(name)} from any country on your map.`, counted: true };
    }
    const result = { ok: true };
    if (!from.some((n) => this.atlas.places[n].borders.includes(name))) {
      const ferries = this.atlas.ferries[name];
      result.from = from.reduce((a, b) => (ferries[b] < ferries[a] ? b : a));
      result.ferry = ferries[result.from];
    }
    this.at = name;
    this.visited.add(name);
    this.trail.push({ name, kind: "place" });
    this.steps++;
    if (this.visited.size === this.total) this.status = "won";
    return result;
  }
}

// The angle between two points given as [lon, lat], in radians
function apart([lon0, lat0], [lon1, lat1]) {
  const r = Math.PI / 180;
  const h = Math.sin((lat1 - lat0) * r / 2) ** 2 + Math.cos(lat0 * r) * Math.cos(lat1 * r) * Math.sin((lon1 - lon0) * r / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Initial compass bearing from one [lon, lat] to another, in radians.
function bearing([lon0, lat0], [lon1, lat1]) {
  const r = Math.PI / 180;
  const dl = (lon1 - lon0) * r;
  return Math.atan2(Math.sin(dl) * Math.cos(lat1 * r),
    Math.cos(lat0 * r) * Math.sin(lat1 * r) - Math.sin(lat0 * r) * Math.cos(lat1 * r) * Math.cos(dl));
}

// Pick a start and a non-adjacent target whose best route has a sensible length.
export function pickRound(atlas, { min = 3, max = 12, nextDoor = false, random = Math.random } = {}) {
  const pool = Object.keys(atlas.places).filter((n) => atlas.places[n].target);
  const pick = () => pool[Math.floor(random() * pool.length)];
  for (;;) {
    const start = pick();
    const target = pick();
    if (start === target || atlas.nextTo[start].includes(target)) continue;
    const route = atlas.route({ name: start }, atlas.goals(start, target, nextDoor));
    if (route && route.length >= min && route.length <= max) return { start, target };
  }
}

// Pick a country and a direction for a trip around the world, from those where there is a way.
export function pickAround(atlas, { random = Math.random } = {}) {
  const pool = Object.keys(atlas.places).filter((n) => atlas.places[n].target);
  for (;;) {
    const start = pool[Math.floor(random() * pool.length)];
    const around = random() < 0.5 ? 1 : -1;
    if (atlas.route({ name: start }, [start], around)) return { start, target: start, around };
  }
}

// Pick a country to start a jigsaw from.
export function pickJigsaw(atlas, { random = Math.random } = {}) {
  const pool = Object.keys(atlas.places).filter((n) => atlas.places[n].target);
  return { start: pool[Math.floor(random() * pool.length)] };
}

// ---- small words

const PLURAL = /(Islands|Emirates|States|Netherlands|Philippines|Bahamas|Maldives|Seychelles|Comoros|Grenadines|Territories|Lands)$/;
const WITH_THE = /(Islands|Emirates|United States|Netherlands|Philippines|Bahamas|Maldives|Seychelles|Comoros|Republic|Kingdom|Lands|Territory|Republic of the Congo|DR Congo|Gambia|Isle of Man|Sea|Ocean|Gulf|Channel|Canal|Strait|Passage|Bight|River|Lagoon|Reef|Passages|Skagerrak|Kattegat|Bab-el-Mandeb|Río de la Plata|Bosporus|Dardanelles|Øresund)$/;
const isPlural = (name) => PLURAL.test(name) && !/^United/.test(name);
const has = (name) => (isPlural(name) ? "have" : "has");
export const cap = (s) => s[0].toUpperCase() + s.slice(1);
export const the = (name) =>
  WITH_THE.test(name) || /^(Gulf|Bay|Bight|Sea|Straits?) of /.test(name) ? `the ${name}` : name;

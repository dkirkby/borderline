import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { Atlas, Game, Jigsaw, pickRound, pickAround, pickJigsaw, the } from "../web/js/rules.js";
import { NameIndex, normalize } from "../web/js/names.js";
import { earthDate, sunAt } from "../web/js/sun.js";
import { registerHooks } from "node:module";

// The page maps "three" to its own copy, so do the same here.
const three = new URL("../web/vendor/three.module.js", import.meta.url).href;
registerHooks({ resolve: (name, context, next) => (name === "three" ? { url: three, shortCircuit: true } : next(name, context)) });
const { outlineGeometry } = await import("../web/js/geometry.js");

const read = (name) => JSON.parse(readFileSync(new URL(`../web/data/${name}.json`, import.meta.url)));
const world = { ...read("world"), ferries: read("ferries"), adjoining: read("adjoining") };
const atlas = new Atlas(world, { waters: true }); // Overland, naming bodies of water
const direct = new Atlas(world); // Overland, by ferry
const round = new Atlas(world, { around: true }); // Around the world
const names = new NameIndex(world);
const go = (game, text) => game.move(game.resolve(names.lookup(text).match).entry);

test("borders and ferries are symmetric, and no name is both a country and a water", () => {
  for (const [a, p] of Object.entries(world.places)) {
    for (const b of p.borders) assert.ok(world.places[b].borders.includes(a), `${a}-${b}`);
    for (const [b, km] of Object.entries(direct.ferries[a])) assert.equal(direct.ferries[b][a], km);
    assert.ok(!(a in world.waters), a);
  }
});

test("known neighbours", () => {
  const n = (c) => world.places[c].borders.length;
  assert.deepEqual([n("China"), n("Russia"), n("Brazil"), n("Germany"), n("DR Congo"), n("France")], [16, 12, 10, 9, 9, 8]);
  assert.ok(world.places["French Guiana"].borders.includes("Brazil"));
  assert.ok(!world.places.France.borders.includes("Brazil"));
  assert.ok(world.places.Botswana.borders.includes("Zambia"));
  assert.ok(!world.places.Namibia.borders.includes("Zimbabwe"));
});

test("landlocked countries touch only the Caspian, if any water", () => {
  for (const c of ["Bolivia", "Chad", "Mongolia", "Austria", "Moldova", "Serbia", "Paraguay", "Laos", "Uganda"]) {
    assert.deepEqual(atlas.watersOf[c], [], c);
  }
  assert.deepEqual(atlas.watersOf.Kazakhstan, ["Caspian Sea"]);
});

test("going back is a move like any other", () => {
  const g = new Game(atlas, "Italy", "Lesotho");
  go(g, "Vatican City");
  assert.equal(g.status, "playing");
  assert.deepEqual(go(g, "Italy"), { ok: true });
  go(g, "Adriatic Sea");
  assert.ok(go(g, "Italy").ok); // straight back to the coast just left
  assert.ok(go(g, "Adriatic Sea").ok);
  assert.deepEqual([g.steps, g.misses], [5, 0]);
});

for (const [rules, atlas] of [["naming waters", new Atlas(world, { waters: true })], ["crossing directly", direct]]) test(`routes are legal and as short as promised, ${rules}`, () => {
  let seed = 7;
  const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  let slowest = 0;
  for (let i = 0; i < 150; i++) {
    const { start, target } = pickRound(atlas, { random });
    const g = new Game(atlas, start, target);
    const best = g.best;
    for (const step of best) {
      const t = performance.now();
      const r = g.move({ name: step, kind: step in world.places ? "place" : "water" });
      slowest = Math.max(slowest, performance.now() - t);
      assert.ok(r.ok, `${start}->${target} at ${step}: ${r.text}`);
    }
    assert.equal(g.status, "won");
    assert.equal(g.steps, best.length);
  }
  assert.ok(slowest < 250, `slowest move took ${slowest} ms`);
});

test("hints still arrive after wandering at random", () => {
  let seed = 5;
  const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  for (let i = 0; i < 40; i++) {
    const { start, target } = pickRound(atlas, { random });
    const g = new Game(atlas, start, target);
    for (let k = 0; k < 12 && g.status === "playing"; k++) {
      const next = atlas.nextTo[g.here];
      const name = next[Math.floor(random() * next.length)];
      assert.ok(g.move({ name, kind: name in world.places ? "place" : "water" }).ok);
    }
    for (let k = 0; g.status === "playing"; k++) {
      assert.ok(k < 60, `${start}->${target} went round in circles`);
      assert.ok(g.move(g.hint()).ok);
    }
  }
});

test("spelling mistakes are corrected", () => {
  const cases = {
    Phillipines: "Philippines", Kirgistan: "Kyrgyzstan", Morroco: "Morocco", Columbia: "Colombia", Equador: "Ecuador",
    Lichtenstien: "Liechtenstein", Azerbijan: "Azerbaijan", Switserland: "Switzerland", Turkeministan: "Turkmenistan",
    Kwatar: "Qatar", Mauretania: "Mauritania", "Papau New Ginea": "Papua New Guinea", "Bosnia Herzegovena": "Bosnia and Herzegovina",
    Madagasgar: "Madagascar", Zimbabwee: "Zimbabwe", Ethopia: "Ethiopia", Venezula: "Venezuela", Urugay: "Uruguay",
    "Medeteranian Sea": "Mediterranean Sea", Adriadic: "Adriatic Sea", "Agean Sea": "Aegean Sea", "Carribean": "Caribbean Sea",
    "Bay of Bengle": "Bay of Bengal", "Straight of Gibralter": "Strait of Gibraltar", "Bengal Bay": "Bay of Bengal",
  };
  for (const [typed, want] of Object.entries(cases)) {
    const r = names.lookup(typed);
    assert.equal(r.match?.name, want, `${typed} -> ${JSON.stringify(r)}`);
  }
  assert.equal(names.lookup("Kirgistan").corrected, true);
  assert.equal(names.lookup("USA").corrected, undefined);
  for (const nonsense of ["narnia", "wakanda", "banana", "xyzzy", "hello"]) assert.equal(names.lookup(nonsense).match, undefined, nonsense);
  // every proper name must match itself exactly
  for (const n of [...Object.keys(world.places), ...Object.keys(world.waters)]) assert.equal(names.lookup(n).match.name, n);
});

test("name matching", () => {
  const m = (s) => names.lookup(s).match?.name;
  assert.equal(m("USA"), "United States");
  assert.equal(m("the netherlands"), "Netherlands");
  assert.equal(m("cote d'ivoire"), "Ivory Coast");
  assert.equal(m("St. Lucia"), "Saint Lucia");
  assert.equal(m("Kazakstan"), "Kazakhstan");
  assert.equal(m("Astralia"), "Australia");
  assert.equal(m("Khazakstan"), "Kazakhstan");
  assert.equal(m("bass strait"), "Bass Strait");
  assert.equal(m("narnia"), undefined);
  assert.deepEqual(names.lookup("congo").choices, ["DR Congo", "Republic of the Congo"]);
  assert.deepEqual(names.lookup("Nigera").choices.sort(), ["Niger", "Nigeria"]);
  assert.equal(normalize("  São  Tomé & Príncipe "), "sao tome principe");
  assert.equal(the("Gulf of Oman"), "the Gulf of Oman");
  assert.equal(the("Chad"), "Chad");
});

test("disputed places", () => {
  for (const c of ["Kosovo", "Taiwan", "Palestine", "Western Sahara"]) assert.ok(world.places[c].target, c);
  for (const c of ["Northern Cyprus", "Somaliland", "Crimea", "Golan Heights"]) assert.ok(!(c in world.places), c);
  assert.ok(world.places.Somalia.borders.includes("Djibouti"));
});

test("Kaliningrad is a place of its own, but never a start or a target", () => {
  const { borders, target } = world.places["Kaliningrad Oblast"];
  assert.deepEqual([borders, target], [["Lithuania", "Poland"], false]);
  assert.equal(names.lookup("Kaliningrad").match.name, "Kaliningrad Oblast");
  const no = go(new Game(direct, "Poland", "Chad"), "Russia");
  assert.deepEqual([no.ok, no.counted], [false, true]);
  const g = new Game(direct, "Poland", "Latvia");
  for (const name of ["Kaliningrad", "Lithuania", "Latvia"]) assert.ok(go(g, name).ok, name);
  assert.equal(g.status, "won");
});

test("Western Sahara is the whole territory, up to its border near 27.67 N", () => {
  const { outlines } = JSON.parse(readFileSync(new URL("../web/data/shapes.json", import.meta.url)));
  const latitudes = (name) => outlines[name].flatMap(([ring]) => {
    let lat = 0;
    return ring.filter((_, i) => i % 2).map((step) => (lat += step) / 1e4);
  });
  assert.ok(Math.min(...latitudes("Morocco")) > 27.6);
  assert.deepEqual(world.places["Western Sahara"].borders, ["Algeria", "Mauritania", "Morocco"]);
  assert.deepEqual(world.places.Morocco.borders, ["Algeria", "Spain", "Western Sahara"]);
});

test("waters are split as Natural Earth splits them", () => {
  assert.equal(go(new Game(atlas, "Croatia", "Egypt"), "Adriatic").ok, true);
  const vague = go(new Game(atlas, "Croatia", "Egypt"), "Mediterranean");
  assert.deepEqual([vague.ok, vague.counted], [false, false]);
  assert.match(vague.text, /smaller waters/);
  assert.equal(go(new Game(atlas, "Spain", "Egypt"), "Adriatic Sea").counted, true);
  assert.equal(go(new Game(atlas, "India", "Egypt"), "Indian Ocean").counted, false);
  assert.equal(go(new Game(atlas, "Mongolia", "Egypt"), "Indian Ocean").counted, true);
});

test("a name for several waters picks the one on this coast", () => {
  const pick = (from, text) => new Game(atlas, from, "Egypt").resolve(names.lookup(text).match);
  assert.equal(pick("Portugal", "Atlantic").entry.name, "North Atlantic Ocean");
  assert.equal(pick("Namibia", "the Atlantic Ocean").entry.name, "South Atlantic Ocean");
  assert.deepEqual(pick("Brazil", "Atlantic").choices, ["North Atlantic Ocean", "South Atlantic Ocean"]);
  const g = new Game(atlas, "Nigeria", "Egypt");
  assert.equal(g.move(g.resolve(names.lookup("Atlantic").match).entry).counted, false);
});

test("New Zealand is reachable", () => {
  const g = new Game(atlas, "Indonesia", "New Zealand");
  assert.ok(g.best);
});

for (const [rules, atlas] of [["naming waters", new Atlas(world, { waters: true })], ["crossing directly", direct]]) test(`hints are legal and always arrive, ${rules}`, () => {
  let seed = 11;
  const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  let slowest = 0;
  for (let i = 0; i < 80; i++) {
    const { start, target } = pickRound(atlas, { random });
    const g = new Game(atlas, start, target);
    while (g.status === "playing") {
      const t = performance.now();
      const h = g.hint();
      slowest = Math.max(slowest, performance.now() - t);
      assert.ok(h, `${start}->${target} no hint at ${g.at}`);
      assert.ok(g.move(h).ok);
      assert.ok(g.steps < 60);
    }
    assert.equal(g.status, "won");
  }
  assert.ok(slowest < 1000, `slowest hint took ${slowest} ms`);
});

test("hints prefer countries and fall back to water", () => {
  assert.equal(new Game(atlas, "France", "Hungary").hint().kind, "place");
  const boxedIn = new Game(atlas, "Italy", "Lesotho");
  go(boxedIn, "Vatican City");
  assert.deepEqual(boxedIn.hint(), { name: "Italy", kind: "place" });
  assert.deepEqual(new Game(atlas, "Japan", "Mongolia").hint(), { name: "Sea of Japan", kind: "water" });
  const g = new Game(atlas, "Japan", "Mongolia");
  go(g, "Sea of Japan");
  assert.deepEqual(g.hint(), { name: "Russia", kind: "place" });
});

// ---- Overland

const place = (name) => ({ name, kind: "place" });
const water = (name) => ({ name, kind: "water" });

test("waters adjoin each other both ways, as they do for Seafaring", () => {
  const { gates, canals } = read("sea");
  const { adjoining } = world;
  assert.deepEqual(Object.keys(adjoining).sort(), Object.keys(world.waters).sort());
  const pairs = gates.filter(([a, b]) => !(a in canals || b in canals));
  assert.equal(Object.values(adjoining).flat().length, 2 * pairs.length);
  for (const [a, b] of pairs) assert.ok(adjoining[a].includes(b) && adjoining[b].includes(a), `${a}-${b}`);
});

test("naming waters, the player moves freely on and between them", () => {
  for (const [name, { borders }] of Object.entries(world.places)) {
    const g = new Game(atlas, name, name);
    for (const to in world.places) if (to !== name) assert.equal(g.objection(place(to)) === null, borders.includes(to), `${name}-${to}`);
    for (const w in world.waters) assert.equal(g.objection(water(w)) === null, name in world.waters[w].at, `${name}-${w}`);
  }
  for (const w in world.waters) {
    const g = new Game(atlas, Object.keys(world.waters[w].at)[0], "Chad");
    assert.ok(g.move(water(w)).ok);
    for (const to in world.places) assert.equal(g.objection(place(to)) === null, to in world.waters[w].at, `${w}-${to}`);
    for (const to in world.waters) if (to !== w) assert.equal(g.objection(water(to)) === null, world.adjoining[w].includes(to), `${w}-${to}`);
  }
  const g = new Game(atlas, "Croatia", "Brazil");
  for (const name of ["Adriatic Sea", "Ionian Sea", "Mediterranean Sea", "Alboran Sea", "North Atlantic Ocean"]) assert.deepEqual(go(g, name), { ok: true }, name);
  assert.match(go(g, "Croatia").text, /no coast on the North Atlantic Ocean/);
  assert.deepEqual(go(g, "Brazil"), { ok: true }); // however far
  assert.deepEqual([g.status, g.steps, g.misses], ["won", 6, 1]);
});

test("naming waters, there are no limits on where to land", () => {
  const g = new Game(atlas, "Greece", "Chad");
  for (const name of ["Mediterranean", "Egypt", "Mediterranean", "Malta", "Mediterranean", "Italy", "Mediterranean", "France", "Mediterranean", "Spain"]) {
    assert.ok(go(g, name).ok, name);
  }
});

test("naming a water that doesn't adjoin this one", () => {
  const g = new Game(atlas, "Croatia", "Chad");
  go(g, "Adriatic");
  const vague = go(g, "Mediterranean");
  assert.deepEqual([vague.ok, vague.counted], [false, false]);
  assert.match(vague.text, /^On this map, the Adriatic Sea opens only onto smaller waters split off from the Mediterranean Sea/);
  assert.deepEqual(go(g, "Red Sea"), { ok: false, text: "The Adriatic Sea doesn’t open onto the Red Sea.", counted: true });
  assert.equal(go(g, "Adriatic").counted, false); // already there
  const pick = (from, sea, text) => {
    const g = new Game(atlas, from, "Chad");
    assert.ok(go(g, sea).ok);
    return g.resolve(names.lookup(text).match);
  };
  assert.equal(pick("Spain", "Strait of Gibraltar", "Atlantic").entry.name, "North Atlantic Ocean");
  assert.deepEqual(pick("Portugal", "North Atlantic Ocean", "Atlantic").choices, ["South Atlantic Ocean"]);
});

test("ferries reach everywhere people live", () => {
  const empty = ["Bouvet Island", "British Indian Ocean Territory", "French Southern and Antarctic Lands", "Heard Island and McDonald Islands",
    "Jan Mayen", "South Georgia"];
  const togo = direct.stepsTo(["France"]);
  assert.deepEqual(Object.keys(world.places).filter((n) => !(n in togo)).sort(), empty);
  for (const [name, { borders, target }] of Object.entries(world.places)) {
    if (!borders.length && !empty.includes(name)) assert.ok(Object.keys(direct.ferries[name]).length, name);
    if (empty.includes(name)) assert.ok(!target);
  }
});

test("no ferry joins countries with only one between them by land", () => {
  for (const [a, b] of world.ferries) {
    assert.deepEqual(world.places[a].borders.filter((c) => world.places[c].borders.includes(b)), [], `${a}-${b}`);
  }
  assert.ok(!("Italy" in direct.ferries.Spain) && !("Russia" in direct.ferries.Turkey));
});

test("ferries join countries that don't share a border, and start and end at them", () => {
  const { outlines } = read("shapes");
  const rad = Math.PI / 180;
  const degrees = ([a, b], [c, d]) => Math.hypot((((a - c + 540) % 360) - 180) * Math.cos(b * rad), b - d);
  const fromCoast = (name, at) => Math.min(...outlines[name].map(([ring]) => {
    let x = 0, y = 0, near = Infinity;
    for (let i = 0; i < ring.length; i += 2) near = Math.min(near, degrees([(x += ring[i]) / 1e4, (y += ring[i + 1]) / 1e4], at));
    return near;
  }));
  const seen = new Set();
  for (const [a, b, km, flat] of world.ferries) {
    assert.ok(!world.places[a].borders.includes(b), `${a}-${b}`);
    assert.ok(!seen.has(`${b}-${a}`) && !seen.has(`${a}-${b}`), `${a}-${b}`);
    seen.add(`${a}-${b}`);
    assert.ok(km >= 1 && km < 2000, `${a}-${b}: ${km} km`);
    for (const [name, at] of [[a, flat.slice(0, 2)], [b, flat.slice(-2)]]) assert.ok(fromCoast(name, at) < 0.3, `${a}-${b} at ${name}: ${fromCoast(name, at)}`);
  }
});

test("by ferry, a move is over a border or on a ferry, and can always be undone", () => {
  for (const [name, { borders }] of Object.entries(world.places)) {
    for (const rules of [direct, round]) {
      const g = new Game(rules, name, "Chad");
      for (const to in world.places) if (to !== name) assert.equal(g.objection(place(to)) === null, borders.includes(to) || to in direct.ferries[name], `${name}-${to}`);
    }
    for (const to of direct.nextTo[name]) assert.ok(direct.nextTo[to].includes(name), `${to}-${name}`);
  }
  const g = new Game(direct, "United Kingdom", "Tunisia");
  assert.deepEqual(go(g, "France"), { ok: true, ferry: 33 });
  assert.deepEqual(go(g, "Germany"), { ok: true });
  assert.deepEqual(go(g, "United Kingdom"), { ok: false, counted: true, text: "There is no land border or ferry between Germany and the United Kingdom." });
  // No rule about where to come ashore: an island is as good a way as any.
  const isle = new Game(direct, "Tunisia", "Albania");
  for (const name of ["Italy", "Malta", "Italy", "Albania"]) assert.ok(go(isle, name).ok, name);
  assert.deepEqual([isle.status, isle.steps, isle.misses], ["won", 4, 0]);
  assert.deepEqual(atlas.ferries.France, {}); // none when naming waters
});

test("with the target shown, next door to it is near enough", () => {
  const g = new Game(direct, "Italy", "Tunisia", 0, true); // Italy has a ferry there itself, so the target it is
  assert.deepEqual(g.best, ["Tunisia"]);
  const land = new Game(direct, "Portugal", "Germany", 0, true);
  assert.deepEqual(land.best, ["Spain", "France"]);
  for (const name of land.best) assert.ok(go(land, name).ok, name);
  assert.deepEqual([land.status, land.at, land.steps], ["won", "France", 2]);
  const ferry = new Game(direct, "Mexico", "Jamaica", 0, true);
  assert.ok(go(ferry, "Cuba").ok);
  assert.equal(ferry.status, "won");
  // Not when the target is hidden
  const hidden = new Game(direct, "Mexico", "Jamaica");
  go(hidden, "Cuba");
  assert.equal(hidden.status, "playing");
  assert.equal(hidden.best.length, 2);
  // Showing it part of the way through counts where the player is.
  hidden.setNextDoor(true);
  assert.deepEqual([hidden.status, hidden.best.length], ["won", 1]);
  // Naming waters there are no ferries, so an island has to be reached itself, and water is not a country next door.
  const isle = new Game(atlas, "Spain", "Iceland", 0, true);
  go(isle, "Atlantic");
  assert.equal(isle.status, "playing");
  go(isle, "Iceland");
  assert.equal(isle.status, "won");
  // Trips around the world still end at home.
  assert.deepEqual(new Game(round, "Portugal", "Portugal", 1, true).goals, ["Portugal"]);
});

test("with the target shown, rounds are as long as ever and hints lead next door", () => {
  let seed = 9;
  const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  for (const rules of [atlas, direct]) for (let i = 0; i < 60; i++) {
    const { start, target } = pickRound(rules, { random, nextDoor: true });
    const g = new Game(rules, start, target, 0, true);
    assert.ok(g.best.length >= 3 && g.best.length <= 12);
    while (g.status === "playing" && g.steps < 20) assert.ok(g.move(g.hint()).ok);
    assert.deepEqual([g.status, g.steps], ["won", g.best.length], `${start}->${target}`);
    assert.ok(g.at === target || rules.nextTo[target].includes(g.at));
  }
});

test("scattered island groups have a hull that holds all their islands", () => {
  const { hulls, outlines } = read("shapes");
  for (const name of ["Marshall Islands", "Vanuatu", "Kiribati", "Fiji", "Bahamas", "Maldives"]) assert.ok(hulls[name], name);
  for (const name of ["Japan", "New Zealand", "Iceland", "Chile", "French Southern and Antarctic Lands"]) assert.ok(!hulls[name], name);
  const points = (ring) => {
    let x = 0, y = 0;
    return ring.flatMap((_, i) => (i % 2 ? [] : [[(x += ring[i]) / 1e4, (y += ring[i + 1]) / 1e4]]));
  };
  for (const [name, polygons] of Object.entries(hulls)) {
    assert.equal(world.places[name].borders.length, 0, name);
    const parts = polygons.map(([ring]) => points(ring));
    for (const [ring] of outlines[name]) for (const [px, py] of points(ring)) {
      const near = parts.some((pts) => {
        let inside = false;
        return pts.some(([x1, y1], i) => {
          const [x0, y0] = pts.at(i - 1);
          if (y0 > py !== y1 > py && px < x0 + (py - y0) * (x1 - x0) / (y1 - y0)) inside = !inside;
          const t = Math.min(1, Math.max(0, ((px - x0) * (x1 - x0) + (py - y0) * (y1 - y0)) / ((x1 - x0) ** 2 + (y1 - y0) ** 2 || 1)));
          return Math.hypot(px - x0 - t * (x1 - x0), py - y0 - t * (y1 - y0)) < 0.02; // on the edge, give or take simplifying
        }) || inside;
      });
      assert.ok(near, `${name} at ${px}, ${py}`);
    }
  }
});

test("Overland, hints follow a shortest route", () => {
  let seed = 3;
  const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  for (const rules of [atlas, direct]) for (let i = 0; i < 60; i++) {
    const { start, target } = pickRound(rules, { random });
    const g = new Game(rules, start, target);
    while (g.status === "playing" && g.steps < 20) assert.ok(g.move(g.hint()).ok);
    assert.deepEqual([g.status, g.steps], ["won", g.best.length], `${start}->${target}`);
  }
});

// ---- Jigsaw World

test("a jigsaw grows from any country already in it, by land or ferry", () => {
  const g = new Jigsaw(direct, "Spain");
  const add = (text) => g.move(g.resolve(names.lookup(text).match).entry);
  assert.deepEqual(add("France"), { ok: true });
  assert.deepEqual(add("Portugal"), { ok: true }); // from Spain, though France came last
  assert.deepEqual(add("Morocco"), { ok: true });
  assert.deepEqual(add("UK"), { ok: true, from: "France", ferry: 33 }); // not the longer one from Spain
  assert.deepEqual(add("Spain"), { ok: false, text: "Spain is already on your map.", counted: false });
  assert.deepEqual(add("Japan"), { ok: false, text: "There is no land border or ferry to Japan from any country on your map.", counted: true });
  assert.deepEqual([g.steps, g.misses, g.visited.size, g.at, g.status], [4, 1, 5, "United Kingdom", "playing"]);
});

test("a jigsaw is done when every country that can be reached is in, and hints get there", () => {
  let seed = 4;
  const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  for (let i = 0; i < 5; i++) {
    const { start } = pickJigsaw(direct, { random });
    assert.ok(world.places[start].target);
    const g = new Jigsaw(direct, start);
    assert.equal(g.total, 245); // all but the six without a ferry
    while (g.status === "playing") {
      assert.ok(g.visited.size < g.total);
      assert.ok(g.move(g.hint()).ok);
    }
    assert.deepEqual([g.status, g.steps, g.visited.size, g.misses], ["won", 244, 245, 0]);
    assert.equal(g.hint(), null);
    assert.equal(g.move({ name: "Chad", kind: "place" }).ok, false);
  }
});

// ---- Around the world

test("there is a way around the world from every country, both ways, and not only by the Bering Strait", () => {
  const starts = Object.keys(world.places).filter((n) => world.places[n].target);
  assert.equal(starts.length, 199);
  const without = new Atlas({ ...world, ferries: world.ferries.filter(([a, b]) => !(a === "United States" && b === "Russia")) }, { around: true });
  for (const start of starts) for (const goal of [1, -1]) {
    assert.ok(round.route({ name: start }, [start], goal), `${start} ${goal}`);
    assert.ok(without.route({ name: start }, [start], goal), `${start} ${goal} without the Bering Strait`);
  }
});

test("a ferry goes the way round the world that the middles of its countries say", () => {
  const turned = (a, b) => ((b - a + 540) % 360) - 180; // the short way, east positive
  for (const [a, b, , flat] of world.ferries) {
    const lons = [world.places[a].at[0], ...flat.filter((_, i) => i % 2 === 0), world.places[b].at[0]];
    const went = lons.slice(1).reduce((sum, lon, i) => sum + turned(lons[i], lon), 0);
    const want = world.places[b].at[0] - world.places[a].at[0] + 360 * round.turnOver(a, b);
    assert.ok(Math.abs(went - want) < 1e-6, `${a}-${b}: ${went} not ${want}`);
  }
});

test("countries that share a land border are never on different turns", () => {
  for (const [name, { borders }] of Object.entries(world.places)) for (const b of borders) assert.equal(round.turnOver(name, b), 0, `${name}-${b}`);
  assert.equal(round.turnOver("Russia", "United States"), 1); // east over the 180th meridian
  assert.equal(round.turnOver("United States", "Russia"), -1);
  assert.equal(round.turnOver("Greenland", "Russia"), 0);
  assert.equal(direct.turnOver("Russia", "United States"), 0); // counts only on trips around the world
});

test("around the world from the United Kingdom", () => {
  const g = new Game(round, "United Kingdom", "United Kingdom", 1);
  assert.deepEqual(g.best, ["Norway", "Russia", "United States", "Canada", "Greenland", "Iceland", "Faroe Islands", "United Kingdom"]);
  let before = 0;
  for (const name of g.best) {
    assert.equal(g.status, "playing");
    assert.ok(go(g, name).ok, name);
    assert.ok(g.degrees > before);
    before = g.degrees;
  }
  assert.equal(g.status, "won");
  assert.ok(Math.abs(g.degrees - 360) < 1e-9);
});

test("coming home without going round, or the wrong way round, is not enough", () => {
  const back = new Game(round, "France", "France", 1);
  for (const name of ["Germany", "France"]) go(back, name);
  assert.deepEqual([back.status, back.degrees], ["playing", 0]);
  const west = new Game(round, "United Kingdom", "United Kingdom", -1);
  for (const name of round.route({ name: "United Kingdom" }, ["United Kingdom"], 1)) assert.ok(go(west, name).ok, name);
  assert.deepEqual([west.status, Math.round(west.degrees)], ["playing", -360]);
});

test("trips around the world can be won by following the hints", () => {
  let seed = 5;
  const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  let slowest = 0;
  for (let i = 0; i < 80; i++) {
    const { start, target, around } = pickAround(round, { random });
    assert.equal(start, target);
    const g = new Game(round, start, target, around);
    while (g.status === "playing") {
      const t = performance.now();
      const h = g.hint();
      slowest = Math.max(slowest, performance.now() - t);
      assert.ok(h && g.move(h).ok, `${start} ${around} at ${g.at}`);
    }
    assert.equal(g.steps, g.best.length);
    assert.ok(Math.abs(g.degrees - 360) < 1e-9);
  }
  assert.ok(slowest < 1000, `slowest hint took ${slowest} ms`);
});

test("names work without spaces", () => {
  for (const [typed, name] of [["southkorea", "South Korea"], ["trinidadandtobago", "Trinidad and Tobago"],
    ["trinidadtobago", "Trinidad and Tobago"], ["stlucia", "Saint Lucia"], ["bayofbengal", "Bay of Bengal"]]) {
    assert.equal(names.lookup(typed).match?.name, names.lookup(name).match.name, typed);
  }
  for (const name of [...Object.keys(atlas.places), ...Object.keys(atlas.waters)]) {
    assert.equal(names.lookup(name.replace(/[^\p{L}]/gu, "")).match?.name, name);
  }
});

test("completion works a word at a time", () => {
  const land = (text) => names.complete(text, ["place"]);
  assert.equal(land("no")[0], "North ");
  assert.equal(names.complete("no")[0], "North ");
  assert.deepEqual(land("north "), ["North Korea", "North Macedonia"]);
  assert.deepEqual(land("northk"), ["North Korea"]); // no space needed
  assert.deepEqual(land("sau"), ["Saudi Arabia"]); // only one way on from "Saudi"
  assert.deepEqual(land("Trinidad "), ["Trinidad and Tobago"]);
  assert.deepEqual(names.complete("bay"), ["Bay of "]); // several, but not until after "of"
  assert.deepEqual(land("trinidadt"), ["Trinidad and Tobago"]);
  assert.deepEqual(land("niger"), ["Niger", "Nigeria"]);
  assert.deepEqual(land("st l"), ["Saint Lucia"]);
  assert.deepEqual(land("and"), ["Andorra"]);
  for (const nothing of ["", "n", "ma", "xyz", "chad ", "nor "]) assert.deepEqual(land(nothing), [], nothing);
  assert.deepEqual(land("adri"), []); // waters are left out when they can't be named
  assert.deepEqual(names.complete("adri"), ["Adriatic Sea"]);
  assert.deepEqual(names.complete("adriatic "), ["Adriatic Sea"]);
  for (const text of ["no", "so", "united ", "republic of ", "gulf ", "cook "]) {
    for (const offer of names.complete(text)) assert.ok(offer.endsWith(" ") || names.lookup(offer).match, offer);
  }
});

test("without waters, their names are recognised but not accepted", () => {
  for (const [typed, water] of [["north sea", "North Sea"], ["english chanel", "English Channel"], ["Atlantic", "Atlantic Ocean"]]) {
    assert.deepEqual(names.lookupOnly(typed, true), { other: water });
  }
  assert.equal(names.lookupOnly("Kirgistan", true).match.name, "Kyrgyzstan");
  assert.deepEqual(names.lookupOnly("Nigera", true).choices.sort(), ["Niger", "Nigeria"]);
  for (const name of Object.keys(world.places)) assert.equal(names.lookupOnly(name, true).match.name, name);
});

test("the Earth clock runs a day a minute from the start of 2027", () => {
  assert.equal(earthDate(0).toISOString(), "2027-01-01T00:00:00.000Z");
  assert.equal(earthDate(60000).toISOString(), "2027-01-02T00:00:00.000Z");
  assert.equal(earthDate(90500).toISOString(), "2027-01-02T12:12:00.000Z");
});

test("the sun is overhead in the right place", () => {
  const near = (date, [lon, lat], tol = 0.1) => {
    const [x, y] = sunAt(new Date(date));
    assert.ok(Math.abs(((x - lon + 540) % 360) - 180) < tol && Math.abs(y - lat) < tol, `${date}: ${x}, ${y}`);
  };
  near("2027-01-01T00:00Z", [-179.2, -23.03]); // midnight in London, noon at the date line
  near("2027-01-01T12:00Z", [0.85, -22.98]);
  near("2027-03-20T20:25Z", [-124.4, 0]);      // equinox
  near("2027-06-21T14:11Z", [-32.3, 23.44]);   // solstice
  near("2027-11-03T12:00Z", [-4.1, -15.0], 0.15);    // sundials run 16 minutes fast
});

test("every city light tile can be reached from the ones above it", () => {
  const dir = new URL("../web/tiles/", import.meta.url);
  const { tiles, lights, levels } = JSON.parse(readFileSync(new URL("index.json", dir)));
  const land = new Set(tiles);
  assert.ok(lights.length > 2000 && lights.length < tiles.length);
  for (const t of lights) {
    assert.ok(land.has(t));
    for (let level = levels - 1, x = t % 128, y = Math.floor(t / 128); level >= 0; level--, x >>= 1, y >>= 1) {
      assert.ok(existsSync(new URL(`lights/${level}/${x}_${y}.webp`, dir)), `${level}/${x}_${y}`);
    }
  }
});

test("water lines follow the coast and nothing else", () => {
  const { outlines, shores } = JSON.parse(readFileSync(new URL("../web/data/shapes.json", import.meta.url)));
  const coastal = new Set(Object.values(world.waters).flatMap((w) => Object.keys(w.at)));
  for (const [name, polygons] of Object.entries(outlines)) {
    const rings = polygons.flat();
    assert.equal(shores[name].length, rings.length, name);
    shores[name].forEach((runs, i) => assert.ok(runs.reduce((a, b) => a + b, 0) <= rings[i].length / 2, name));
    assert.equal(shores[name].some((runs) => runs.length > 0), coastal.has(name), name);
  }
  assert.equal(shores.Belgium.flat().length, 2); // one stretch, without the port of Antwerp
});

test("islands of one country are told apart from shared ones", () => {
  const { outlines, shores } = JSON.parse(readFileSync(new URL("../web/data/shapes.json", import.meta.url)));
  const kinds = (name) => new Set(outlineGeometry(outlines[name], true, shores[name]).attributes.coast.array);
  for (const name of ["Madagascar", "Iceland", "Fiji", "Australia"]) assert.deepEqual([...kinds(name)], [2], name);
  assert.deepEqual([...kinds("Chad")], [0]);
  assert.deepEqual([...kinds("Haiti")].sort(), [0, 1, 2]); // a shared island and some small ones of its own
  assert.deepEqual([...kinds("Russia")].sort(), [0, 1, 2]);
});

test("Crimea is in Ukraine, and in no other country", () => {
  const { outlines } = JSON.parse(readFileSync(new URL("../web/data/shapes.json", import.meta.url)));
  const holds = (ring, [px, py]) => { // even-odd rule
    const pts = [];
    let x = 0, y = 0, inside = false;
    for (let i = 0; i < ring.length; i += 2) pts.push([(x += ring[i]) / 1e4, (y += ring[i + 1]) / 1e4]);
    pts.forEach(([x1, y1], i) => {
      const [x0, y0] = pts.at(i - 1);
      if (y0 > py !== y1 > py && px < x0 + (py - y0) * (x1 - x0) / (y1 - y0)) inside = !inside;
    });
    return inside;
  };
  const owners = (at) => Object.keys(outlines).filter((n) => outlines[n].some((p) => p.filter((ring) => holds(ring, at)).length % 2));
  for (const at of [[34.1, 45.0], [33.86, 44.75], [36.4, 45.3]]) assert.deepEqual(owners(at), ["Ukraine"]); // Simferopol, Bakhchysarai, Kerch
  assert.deepEqual(owners([37.6, 55.75]), ["Russia"]);
});

test("merged countries are named near their middle", () => {
  const near = (name, lon, lat) => {
    const [x, y] = world.places[name].label;
    assert.ok(Math.hypot(x - lon, y - lat) < 1, `${name} is named at ${x}, ${y}`);
  };
  near("Serbia", 20.8, 44.2);
  near("Iraq", 43.5, 33.2);
  near("United Kingdom", -2, 53.8);
  near("Syria", 38.4, 35);
});

// ---- cities

const cityData = JSON.parse(readFileSync(new URL("../web/data/cities.json", import.meta.url)));
const { listCities, leastPeople } = await import("../web/js/cities.js");
const cityIn = (place, name) => cityData[place].find((c) => c[0] === name);
const partsOf = (place, name) => (cityIn(place, name)[6] ?? []).map((c) => c[0]);

test("the city list has every place that has a city", () => {
  for (const place of Object.keys(cityData)) assert.ok(world.places[place], place);
  const without = Object.keys(world.places).filter((p) => !cityData[p]);
  assert.deepEqual(without.sort(), ["Antarctica", "Bouvet Island", "British Indian Ocean Territory",
    "Heard Island and McDonald Islands", "Jan Mayen", "Tokelau"]);
});

test("metro areas gather their cities", () => {
  const la = partsOf("United States", "Los Angeles");
  for (const c of ["Long Beach", "Anaheim", "Santa Ana", "Pasadena", "Santa Monica", "Beverly Hills", "Burbank"]) assert.ok(la.includes(c), c);
  assert.ok(!la.includes("Los Angeles"));
  assert.ok(partsOf("Japan", "Tokyo").includes("Yokohama"));
  assert.ok(partsOf("Philippines", "Manila").includes("Quezon City"));
  assert.ok(partsOf("United States", "San Francisco").includes("Oakland"));
  for (const [place, name] of [["United States", "San Diego"], ["Mexico", "Tijuana"], ["Japan", "Kyoto"], ["Japan", "Osaka"],
    ["United States", "Baltimore"], ["Pakistan", "Islamabad"]]) assert.ok(cityIn(place, name), `${name} stands alone`);
});

test("a metro area gives way to its cities as you zoom in", () => {
  const cities = listCities(cityData, world.places);
  const at = (kmPerPixel) => cities.filter((c) => c.from <= 6371 / kmPerPixel && c.place === "United States").map((c) => c.name);
  for (let i = 1; i < cities.length; i++) assert.ok(cities[i - 1].from <= cities[i].from);
  const far = at(15), middling = at(1), close = at(0.3), closest = at(0.03);
  assert.ok(far.includes("Los Angeles") && !far.includes("Long Beach") && !far.includes("San Diego"));
  assert.ok(middling.includes("Los Angeles") && middling.includes("San Diego") && !middling.includes("Long Beach"));
  assert.ok(close.includes("Los Angeles") && close.includes("Long Beach") && !close.includes("Malibu"));
  assert.ok(closest.includes("Malibu"));
  assert.ok(Math.abs(leastPeople(6371 / 17) - 11e6) < 1);
});

test("cities fill empty country, but keep their distance from bigger ones", () => {
  const cities = listCities(cityData, world.places).filter((c) => Number.isFinite(c.from));
  const within = (place, [west, south, east, north], kmPerPixel) => cities.filter((c) => c.place === place && c.from <= 6371 / kmPerPixel
    && c.at[0] > west && c.at[0] < east && c.at[1] > south && c.at[1] < north).map((c) => c.name);
  const paris = within("France", [-0.75, 47.5, 3.3, 49.7], 0.35); // about 850 by 700 pixels
  assert.ok(paris.length >= 10 && paris.length <= 20, paris.join(", "));
  for (const c of ["Paris", "Le Mans", "Chartres", "Rouen"]) assert.ok(paris.includes(c), c);
  // Once two cities of a country both show, they are never too close, so nothing has to give way as you zoom in.
  const some = cities.filter((c) => c.place === "France").sort((a, b) => a.rank - b.rank).slice(0, 400);
  some.forEach((c, i) => some.slice(0, i).forEach((d) => {
    const scale = Math.max(c.from, d.from) * Math.PI / 180;
    const px = [(c.at[0] - d.at[0]) * Math.cos(c.at[1] * Math.PI / 180) * scale, (c.at[1] - d.at[1]) * scale];
    assert.ok(Math.hypot(px[0] / 135, px[1] / 80) > 0.99, `${c.name} and ${d.name}`);
  }));
});

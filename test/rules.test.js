import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { Atlas, Game, pickRound, pickAround, the } from "../web/js/rules.js";
import { NameIndex, normalize } from "../web/js/names.js";
import { earthDate, sunAt } from "../web/js/sun.js";
import { registerHooks } from "node:module";

// The page maps "three" to its own copy, so do the same here.
const three = new URL("../web/vendor/three.module.js", import.meta.url).href;
registerHooks({ resolve: (name, context, next) => (name === "three" ? { url: three, shortCircuit: true } : next(name, context)) });
const { outlineGeometry } = await import("../web/js/geometry.js");

const read = (name) => JSON.parse(readFileSync(new URL(`../web/data/${name}.json`, import.meta.url)));
const world = { ...read("world"), distances: read("distances") };
const atlas = new Atlas(world, { waters: true });
const direct = new Atlas(world); // bodies of water are crossed without naming them
const names = new NameIndex(world);
const go = (game, text) => game.move(game.resolve(names.lookup(text).match).entry);

test("borders are symmetric, and every place has a row of distances", () => {
  for (const [a, p] of Object.entries(world.places)) {
    for (const b of p.borders) assert.ok(world.places[b].borders.includes(a), `${a}-${b}`);
  }
  const { names, km } = world.distances;
  assert.deepEqual([...names].sort(), Object.keys(world.places).sort());
  km.forEach((row, i) => assert.equal(row.length, i));
  // Anywhere on a body of water has a coast to measure from.
  for (const w in world.waters) for (const a of atlas.coasts(w)) for (const b of atlas.coasts(w)) {
    if (a !== b) assert.ok(atlas.km(a, b) !== null && atlas.km(a, b) === atlas.km(b, a), `${a}-${b}`);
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

test("known distances between coasts", () => {
  const near = (a, b, want, tol) => assert.ok(Math.abs(atlas.km(a, b) - want) <= tol, `${a}-${b}: ${atlas.km(a, b)} vs ${want}`);
  near("France", "United Kingdom", 33, 2);
  near("Madagascar", "Mozambique", 415, 15);
  near("Canada", "Greenland", 20, 2);
  near("Russia", "United States", 4, 1);
  near("Australia", "New Zealand", 616, 2); // between islands far to the south of both
  assert.ok(atlas.km("Brazil", "Senegal") > 1800);
  assert.equal(atlas.km("Chad", "France"), null);
});

test("distance is measured where two coasts are closest, whichever water they share", () => {
  const g = new Game(atlas, "Canada", "Greenland"); // far apart on the Atlantic, but not in the Arctic
  go(g, "Atlantic");
  assert.deepEqual(go(g, "Greenland"), { ok: true, km: 19 });
  assert.deepEqual(go(new Game(direct, "Kiribati", "Fiji"), "Marshall Islands"), { ok: true, km: 340 });
  assert.equal(go(new Game(direct, "Iceland", "Chad"), "United Kingdom").ok, true); // 697 km
  assert.equal(go(new Game(direct, "Maldives", "Chad"), "Sri Lanka").text,
    "Too far: Sri Lanka is 706 km from the Maldives, coast to coast. The limit is 700 km.");
});

test("landlocked countries touch only the Caspian, if any water", () => {
  for (const c of ["Bolivia", "Chad", "Mongolia", "Austria", "Moldova", "Serbia", "Paraguay", "Laos", "Uganda"]) {
    assert.deepEqual(atlas.watersOf[c], [], c);
  }
  assert.deepEqual(atlas.watersOf.Kazakhstan, ["Caspian Sea"]);
});

test("moving by land, by sea, and being refused", () => {
  const g = new Game(atlas, "France", "Malta");
  assert.equal(go(g, "Poland").counted, true);
  assert.equal(g.misses, 1);
  assert.equal(g.steps, 0);
  assert.equal(go(g, "italy").ok, true);
  assert.equal(go(g, "mediterranean").ok, true);
  assert.equal(g.sea, "Mediterranean Sea");
  const twice = go(g, "Adriatic Sea");
  assert.equal(twice.ok, false);
  assert.equal(twice.counted, false);
  assert.match(go(g, "Portugal").text, /no coast/);
  const overland = go(g, "Libya"); // not close enough, as Italy is joined to it by land
  assert.deepEqual([overland.ok, overland.counted], [false, true]);
  assert.equal(overland.text, "You can get from Italy to Libya by land, but they do not share a land border. " +
    "Crossing water instead is only for coasts within 100 km, and theirs are 275 km apart.");
  assert.match(go(g, "France").text, /^Italy and France share a land border/); // neighbors, but not across the sea
  const landed = go(g, "Malta");
  assert.ok(landed.ok && landed.km < 200);
  assert.equal(g.steps, 3);
  assert.equal(g.misses, 4);
  assert.equal(g.status, "won");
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

test("water is only crossed to places land borders don't lead to, unless it is narrow", () => {
  const joined = (a, b) => atlas.byLand(a, b);
  assert.ok(joined("Portugal", "South Africa") && joined("Canada", "Argentina") && joined("Haiti", "Dominican Republic"));
  assert.ok(!joined("France", "United Kingdom") && !joined("Russia", "United States") && !joined("Cuba", "Haiti"));
  for (const rules of [atlas, direct]) {
    for (const rows of Object.values(rules.landings)) {
      for (const [from, tos] of Object.entries(rows)) {
        for (const to of tos) {
          assert.ok(rules.km(from, to) <= (joined(from, to) ? 100 : 700), `${from}-${to}`);
          assert.ok(!world.places[from].borders.includes(to), `${from}-${to}`);
          if (joined(from, to)) assert.equal(round.turnOver(from, to), 0, `${from}-${to}`);
        }
      }
    }
  }
  // Every shore of the Black Sea is joined by land and none are close, so the only way out is back.
  const g = new Game(atlas, "Romania", "Malta");
  assert.ok(go(g, "Black Sea").ok);
  assert.match(go(g, "Turkey").text, /by land/);
  assert.deepEqual(g.hint(), { name: "Romania", kind: "place" });
  assert.ok(go(g, "Romania").ok);
});

test("a short crossing can end on the same landmass, and counts as staying on it", () => {
  for (const [from, km] of [["Eritrea", 29], ["Djibouti", 19], ["Somalia", 95]]) {
    const g = new Game(direct, from, "Chad");
    assert.equal(g.caution({ name: "Yemen", kind: "place" }), null, from);
    assert.deepEqual(go(g, "Yemen"), { ok: true, km }, from);
    assert.deepEqual(g.left, []);
    assert.equal(go(g, "Saudi Arabia").km, undefined); // on by land
  }
  assert.match(go(new Game(direct, "Sudan", "Chad"), "Yemen").text, /theirs are 481 km apart\.$/);
  const sea = new Game(atlas, "Djibouti", "Oman");
  assert.deepEqual(sea.best, ["Bab-el-Mandeb", "Yemen", "Oman"]);
  for (const name of sea.best) assert.ok(go(sea, name).ok, name);
  assert.equal(sea.status, "won");
  // It is no way back onto a landmass from an island, though Malta is close to Italy.
  const island = new Game(direct, "Tunisia", "France");
  assert.deepEqual(island.best, ["Italy", "France"]);
  go(island, "Malta");
  assert.match(go(island, "Italy").text, /only return to it there/);
});

test("a landmass can only be returned to where it was left", () => {
  const land = (name) => ({ name, kind: "place" });
  const g = new Game(direct, "Greece", "Tunisia");
  assert.ok(g.best.length === 3 && !g.best.includes("Malta"));
  assert.ok(go(g, "Malta").ok);
  const no = go(g, "Italy");
  assert.deepEqual([no.ok, no.counted], [false, true]);
  assert.equal(no.text, "You left Afro-Eurasia from Greece, so you can only return to it there.");
  assert.deepEqual(g.hint(), land("Greece"));
  assert.ok(go(g, "Greece").ok);
  for (const name of ["Albania", "Montenegro", "Croatia", "Slovenia", "Italy", "Malta"]) assert.ok(go(g, name).ok, name);
  assert.equal(go(g, "Greece").ok, false); // leaving from somewhere else is a fresh start
  // Going back to where you started from undoes a crossing, and lets you leave again another way.
  const uk = new Game(direct, "United Kingdom", "Mongolia");
  for (const name of ["France", "United Kingdom", "Norway", "Sweden"]) assert.ok(go(uk, name).ok, name);
  assert.equal(go(uk, "Ireland").ok, false);
  // The rule holds however many islands come between, and when naming waters.
  const far = new Game(direct, "United States", "Chad");
  for (const name of ["Cuba", "Jamaica", "Haiti"]) assert.ok(go(far, name).ok, name);
  assert.match(go(far, "Colombia").text, /^You left the Americas from the United States/);
  const sea = new Game(atlas, "Greece", "France");
  for (const name of ["Mediterranean Sea", "Malta", "Mediterranean Sea"]) assert.ok(go(sea, name).ok, name);
  assert.match(go(sea, "Tunisia").text, /only return to it there/);
  assert.ok(go(sea, "Greece").ok);
});

test("the player is warned before leaving a landmass for an island", () => {
  const warn = (from, to, target = "Chad", rules = direct) => new Game(rules, from, target).caution({ name: to, kind: "place" });
  assert.equal(warn("Greece", "Malta"), "Going to Malta takes you off Afro-Eurasia (Africa, Asia and Europe). " +
    "From there, you can only continue to a different landmass, or go back to Greece.");
  assert.match(warn("United States", "Cuba"), /off the Americas\. .* back to the United States\.$/);
  assert.equal(warn("Greece", "Turkey"), null);        // by land
  assert.equal(warn("Greece", "Malta", "Malta"), null); // arriving
  assert.equal(warn("Russia", "United States"), null); // not an island
  assert.equal(warn("Cuba", "Jamaica"), null);         // nowhere else on Cuba to go back to
  assert.equal(warn("Turkey", "Malta"), null);         // too far
  const back = new Game(direct, "United Kingdom", "Chad");
  go(back, "France");
  assert.equal(back.caution({ name: "United Kingdom", kind: "place" }), null); // going back
  assert.deepEqual([back.misses, back.steps], [0, 1]);
  const sea = new Game(atlas, "Greece", "France");
  assert.equal(sea.caution({ name: "Mediterranean Sea", kind: "water" }), null);
  go(sea, "Mediterranean Sea");
  assert.match(sea.caution({ name: "Malta", kind: "place" }), /back to Greece\.$/);
  // Every landmass with more than one country has a name.
  const size = {};
  for (const n of Object.values(direct.landmass)) size[n] = (size[n] ?? 0) + 1;
  assert.deepEqual(Object.keys(size).filter((n) => size[n] > 1), Object.keys(direct.landmassInfo));
});

test("water crossings are limited", () => {
  const g = new Game(atlas, "Brazil", "Senegal");
  go(g, "North Atlantic");
  const r = go(g, "Senegal");
  assert.equal(r.ok, false);
  assert.match(r.text, /Too far/);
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
      const next = g.sea ? atlas.moves(g).map((m) => m.name) : [...atlas.places[g.at].borders, ...atlas.watersOf[g.at]];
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
  // Its coast faces the Canary Islands, and Morocco no longer reaches Senegal.
  assert.ok(atlas.km("Western Sahara", "Spain") < 150);
  assert.ok(atlas.km("Morocco", "Senegal") > 1200);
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

const round = new Atlas(world, { around: true });
const roundByWater = new Atlas(world, { waters: true, around: true });

test("there is a way around the world from every country, both ways", () => {
  const starts = Object.keys(world.places).filter((n) => world.places[n].target);
  assert.equal(starts.length, 199);
  for (const start of starts) for (const goal of [1, -1]) {
    assert.ok(round.route({ at: start }, start, { goal }), `${start} ${goal}`);
    assert.ok(roundByWater.route({ at: start }, start, { goal }), `${start} ${goal} naming waters`);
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
  assert.deepEqual(g.best, ["Norway", "Russia", "United States", "Canada", "Greenland", "Iceland", "United Kingdom"]);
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
  for (const name of west.atlas.route({ at: "United Kingdom" }, "United Kingdom", { goal: 1 })) assert.ok(go(west, name).ok, name);
  assert.deepEqual([west.status, Math.round(west.degrees)], ["playing", -360]);
});

test("around the world, a landmass can be returned to only from the other side", () => {
  const g = new Game(round, "Greece", "Greece", 1);
  assert.ok(go(g, "Malta").ok);
  assert.equal(go(g, "Italy").text,
    "You left Afro-Eurasia from Greece, so you can only return to it there, or from the other side of the world.");
  assert.ok(g.hasBeen("Greece"));
  for (const name of ["Greece", "Turkey", "Georgia", "Russia", "United States", "Canada", "Greenland"]) assert.ok(go(g, name).ok, name);
  assert.ok(!g.hasBeen("Russia")); // not this time round
  assert.equal(g.caution({ name: "Iceland", kind: "place" }), null); // Greenland is not on a bigger landmass
  for (const name of ["Iceland", "United Kingdom", "Norway"]) assert.ok(go(g, name).ok, name);
});

test("trips around the world can be won by following the hints", () => {
  let seed = 5;
  const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  let slowest = 0;
  for (const atlas of [round, roundByWater]) for (let i = 0; i < 40; i++) {
    const { start, target, around } = pickAround(atlas, { random });
    assert.equal(start, target);
    const g = new Game(atlas, start, target, around);
    while (g.status === "playing") {
      const t = performance.now();
      const h = g.hint();
      slowest = Math.max(slowest, performance.now() - t);
      assert.ok(h && g.move(h).ok, `${start} ${around} at ${g.at}`);
      assert.ok(g.steps <= g.best.length * 1.5 + 4, `${start} ${around}: ${g.steps} steps, not ${g.best.length}`);
    }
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

test("without waters, one move crosses a single body of water", () => {
  const g = new Game(direct, "United Kingdom", "Tunisia");
  assert.deepEqual(go(g, "France"), { ok: true, km: 33 });
  assert.equal(go(g, "Germany").km, undefined); // a land border, though both have coasts
  assert.equal(g.steps, 2);
  const no = (from, to) => go(new Game(direct, from, "Mongolia"), to);
  assert.match(no("Brazil", "Senegal").text, /Too far: Senegal is 1,887 km from Brazil/);
  assert.match(no("Croatia", "Malta").text, /neither a land border nor a body of water/); // Adriatic, then Mediterranean
  assert.equal(no("Croatia", "Malta").counted, true);
  assert.equal(no("Palestine", "Syria").text, "You can get from Palestine to Syria by land, but they do not share a land border. " +
    "Crossing water instead is only for coasts within 100 km, and theirs are 368 km apart.");
  assert.equal(no("Chad", "France").text, "You can get from Chad to France by land, but they do not share a land border.");
  // exactly the pairs that could be crossed by naming one water, plus land borders
  for (const [name, { borders }] of Object.entries(world.places)) {
    const across = atlas.crossings[name].flatMap((w) => atlas.landings[w][name]);
    assert.deepEqual([...direct.nextTo[name]].sort(), [...new Set([...borders, ...across])].sort());
    assert.deepEqual(direct.crossings[name], []);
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

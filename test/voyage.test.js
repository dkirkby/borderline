import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Sea, Voyage, pickVoyage } from "../web/js/voyage.js";
import { NameIndex } from "../web/js/names.js";

const read = (f) => JSON.parse(readFileSync(new URL(`../web/data/${f}.json`, import.meta.url)));
const world = read("world");
const sea = new Sea(world, read("sea"));
const names = new NameIndex({ ...world, waters: sea.waters });
const go = (v, text) => {
  const { entry, choices } = v.resolve(names.lookupOnly(text, false).match);
  return choices ? { choices } : v.move(entry);
};
const sail = (start, target, ...waters) => {
  const v = new Voyage(sea, start, target);
  for (const w of waters) assert.ok(go(v, w).ok, `${start}: ${w}`);
  return v;
};
const away = ([lon, lat], [x, y]) => Math.hypot((lon - x) * Math.cos(lat * Math.PI / 180), lat - y);
const nearest = (points, at) => Math.min(...points.map((p) => away(p, at)));

test("there are 49 ports, each on a known water and in a known country", () => {
  const ports = Object.entries(sea.ports);
  assert.equal(ports.length, 49); // the top 50 without Amsterdam, which is up a canal
  for (const [name, p] of ports) {
    assert.ok(world.places[p.place], name);
    assert.ok(Object.keys(p.via).length, name);
    for (const w of Object.keys(p.via)) assert.ok(world.waters[w], `${name}: ${w}`);
  }
  assert.ok(!sea.ports.Amsterdam);
});

test("waters adjoin both ways, and all but the Caspian are joined up", () => {
  for (const [a, all] of Object.entries(sea.gates)) for (const b in all) assert.ok(sea.adjoining(b).includes(a), `${a}-${b}`);
  const seen = ["North Sea"];
  for (const w of seen) for (const n of sea.adjoining(w)) if (!seen.includes(n)) seen.push(n);
  assert.deepEqual(Object.keys(sea.waters).filter((w) => !seen.includes(w)).sort(), ["Caspian Sea", "Garabogazköl"]);
  assert.deepEqual(sea.adjoining("Suez Canal").sort(), ["Gulf of Suez", "Mediterranean Sea"]);
  assert.deepEqual(sea.adjoining("Panama Canal").sort(), ["Caribbean Sea", "Gulf of Panama"]);
  assert.deepEqual(sea.adjoining("Drake Passage").sort(), ["South Atlantic Ocean", "South Pacific Ocean", "Southern Ocean"]);
  assert.deepEqual(sea.adjoining("Luzon Strait").sort(), ["Philippine Sea", "South China Sea"]);
});

test("canals can be named only when seafaring", () => {
  assert.equal(names.lookup("suez canal").match.name, "Suez Canal");
  assert.equal(names.lookup("Panama Canal").match.name, "Panama Canal");
  const plain = new NameIndex(world).lookup("Panama Canal").match;
  assert.notEqual(plain?.name, "Panama Canal");
  for (const n of Object.keys(sea.waters)) assert.equal(names.lookup(n).match.name, n);
  assert.deepEqual(names.lookupOnly("France", false), { other: "France" });
});

test("a voyage through Panama", () => {
  const v = new Voyage(sea, "Houston", "Vancouver");
  assert.deepEqual([...v.seen], ["United States"]);
  assert.equal(go(v, "Atlantic").counted, false); // on a part of it
  assert.equal(go(v, "Baltic Sea").counted, true);
  assert.ok(go(v, "Gulf of Mexico").ok);
  assert.ok(["United States", "Mexico", "Cuba"].every((c) => v.seen.has(c)) && !v.seen.has("Canada"));
  assert.equal(go(v, "Gulf of Mexico").counted, false);
  for (const w of ["Caribbean", "Panama Canal", "Gulf of Panama", "Pacific"]) assert.ok(go(v, w).ok, w);
  assert.equal(v.sea, "North Pacific Ocean");
  assert.equal(v.status, "playing");
  assert.ok(go(v, "Salish Sea").ok);
  assert.equal(v.status, "won");
  assert.deepEqual([v.steps, v.misses, v.best.length], [6, 1, 6]);
  assert.ok(nearest(v.course.points, [-79.69, 9.11]) < 0.1); // Gamboa, on the canal
  assert.ok(Math.abs(v.course.km - 10300) < 700, v.course.km);
});

test("ships can go back, and round and round", () => {
  const v = sail("Rotterdam", "Santos", "North Sea", "Skagerrak", "North Sea", "English Channel", "North Atlantic");
  assert.ok(nearest(v.course.points, [9, 57.8]) < 1.5); // the course still shows the way into the Skagerrak
  assert.deepEqual(go(v, "Atlantic").choices, ["South Atlantic Ocean"]);
  assert.equal(v.steps, 5);
});

test("the course so far starts in port and ends in the last water", () => {
  const v = sail("Algeciras", "Colombo", "Alboran Sea", "Mediterranean", "Suez Canal");
  const { points, end } = v.course;
  assert.deepEqual(points[0].map((c) => +c.toFixed(2)), [-5.43, 36.13]);
  assert.deepEqual(end, points.at(-1));
  assert.ok(away(end, [32.32, 30.85]) < 0.6);
  assert.ok(nearest(points, [15.5, 36]) < 2); // south of Sicily
});

test("courses are smooth", () => {
  for (const [a, b] of [["Rotterdam", "Singapore"], ["Santos", "Tokyo"], ["Dubai", "Houston"]]) {
    const { points } = sail(a, b, ...new Voyage(sea, a, b).best).course;
    const sharp = points.slice(1, -1).filter((p, i) => {
      const [u, v] = [points[i], points[i + 2]].map((q) => [(q[0] - p[0]) * Math.cos(p[1] * Math.PI / 180), q[1] - p[1]]);
      if (Math.hypot(...u) < 0.2 || Math.hypot(...v) < 0.2 || Math.abs(points[i][0] - points[i + 2][0]) > 180) return false;
      return -(u[0] * v[0] + u[1] * v[1]) / Math.hypot(...u) / Math.hypot(...v) < Math.cos(30 * Math.PI / 180);
    });
    assert.deepEqual(sharp, [], `${a}-${b}`);
  }
});

test("picked voyages can be won by following the hints", () => {
  let seed = 3;
  const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  for (let i = 0; i < 60; i++) {
    const { start, target } = pickVoyage(sea, { random });
    const v = new Voyage(sea, start, target);
    assert.ok(v.best.length >= 3 && v.best.length <= 9);
    while (v.status === "playing") assert.ok(v.move(v.hint()).ok && v.steps < 20, `${start}-${target}`);
    assert.equal(v.steps, v.best.length, `${start}-${target}`);
  }
});

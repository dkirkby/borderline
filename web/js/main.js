import { Atlas, Game, pickRound, the, MAX_CROSSING_KM } from "./rules.js";
import { NameIndex } from "./names.js";
import { Pad } from "./pad.js";
import { Globe, START_HEIGHT } from "./globe.js";
import { toVector, DEG } from "./geometry.js";

const $ = (id) => document.getElementById(id);
const screen = (name) => { document.body.dataset.screen = name; };
const HINT_LETTER_MS = 5000; // time between letters of a hint
let atlas, names, globe, game, hint, clock, pad;

async function load() {
  const [world, shapes] = await Promise.all(["world", "shapes"].map(async (f) => {
    const r = await fetch(`data/${f}.json`);
    if (!r.ok) throw new Error(`data/${f}.json: ${r.status}`);
    return r.json();
  }));
  atlas = new Atlas(world);
  names = new NameIndex(world);
  globe = new Globe($("globe"), $("labels"), shapes, world);
  globe.onview = () => {
    const a = globe.bearing();
    if (a !== null) $("compass").firstElementChild.style.transform = `rotate(${a}rad)`;
  };
  addEventListener("resize", measurePanels);
  setUpLayers();
  setUpPad();
  showTitle();
  $("play").disabled = false;
  $("play").textContent = "Start";
}

// ---- screens

// Keep the view centred in the space the panels leave open.
function measurePanels() {
  if (document.body.dataset.screen !== "game") return globe.setInsets(0, 0);
  const top = $("status").getBoundingClientRect().bottom;
  const bottom = innerHeight - $("move").getBoundingClientRect().top;
  document.body.style.setProperty("--panel-height", `${bottom}px`);
  if (matchMedia("(max-height: 480px) and (min-width: 641px)").matches) { // panel beside the globe: see style.css
    return globe.setInsets(top, 0, $("move").getBoundingClientRect().right);
  }
  globe.setInsets(top, bottom);
}

function showTitle() {
  clearHint();
  stopClock();
  game = null;
  screen("title");
  globe.clear();
  measurePanels();
  globe.look([-20, 18], START_HEIGHT);
  globe.spin(true);
}

function begin(round) {
  game = new Game(atlas, round.start, round.target);
  clearHint();
  screen("game");
  toggleMenu(false);
  globe.spin(false);
  globe.clear();
  globe.showPlace(game.start, "active");
  $("result").hidden = $("study-bar").hidden = true;
  $("move-form").hidden = false;
  clearEntry();
  say(`Name a country that borders ${the(game.start)}` +
    (atlas.watersOf[game.start].length ? ", or a body of water on its coast." : "."));
  refresh();
  measurePanels();
  lookAtPlayer();
  startClock();
  focusEntry();
}

function startClock() {
  stopClock();
  clock = { start: performance.now(), timer: setInterval(showTime, 250) };
  showTime();
}

function stopClock() {
  clearInterval(clock?.timer);
}

// Whole seconds as 4:07, or 1:04:07 past the hour
function showTime() {
  const t = Math.floor((performance.now() - clock.start) / 1000);
  const two = (n) => String(n).padStart(2, "0");
  const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60;
  $("time").textContent = h ? `${h}:${two(m)}:${two(t % 60)}` : `${m}:${two(t % 60)}`;
}

// ?from=Chad&to=Mongolia sets up a particular round
function firstRound() {
  const q = new URLSearchParams(location.search);
  const [start, target] = ["from", "to"].map((k) => names.lookup(q.get(k) ?? "").match);
  if (start?.kind === "place" && target?.kind === "place" && start.name !== target.name) {
    const round = { start: start.name, target: target.name };
    if (atlas.route({ at: round.start, sea: null, visited: new Set([round.start]) }, round.target)) return round;
  }
  return pickRound(atlas);
}

function refresh() {
  $("target").textContent = the(game.target);
  $("steps").textContent = game.steps;
  $("misses").textContent = game.misses;
  $("backtracks").textContent = game.backtracks;
  listRoute($("trail"), game.trail);
  $("trail").scrollTop = $("trail").scrollHeight;
  $("prompt").textContent = game.sea
    ? `From ${the(game.sea)}, land in:`
    : `From ${the(game.at)}, go to:`;
  $("where").placeholder = pad.on ? $("prompt").textContent : "";
}

function listRoute(ol, stops) {
  ol.replaceChildren(...stops.map(({ name, kind }) => {
    const li = document.createElement("li");
    li.className = kind;
    li.textContent = name;
    return li;
  }));
}

function say(text, miss = false) {
  $("message").textContent = text;
  $("message").classList.toggle("miss", miss);
}

// What to frame for a country, or for the part of a sea off the player's coast.
function frameOf(name, kind) {
  const place = atlas.places[kind === "place" ? name : game.at];
  if (kind === "place") return place;
  const at = atlas.waters[name].at[game.at];
  const away = toVector(...at).angleTo(toVector(...place.at)) / DEG;
  return { at, radius: Math.min(14, Math.max(2.5, away)) };
}

function lookAtPlayer() {
  const { at, radius } = game.sea ? frameOf(game.sea, "water") : frameOf(game.at, "place");
  globe.flyTo(at, radius);
}

// ---- hints

// Outline a good next move, then spell its name on the map and in the panel.
function giveHint() {
  if (hint || game?.status !== "playing") return;
  const move = game.hint();
  focusEntry();
  if (!move) return say("No hint for this one, sorry.");
  hint = { ...move, shown: 0 };
  $("hint").disabled = true;
  if (move.kind === "place") globe.showPlace(move.name, "hint");
  else globe.showWater(move.name, game.at, "hint");
  say("");
  spell();
  measurePanels();
  const here = game.sea ? frameOf(game.sea, "water") : frameOf(game.at, "place");
  globe.flyToBoth(here, frameOf(move.name, move.kind));
  hint.timer = setInterval(() => { hint.shown++; spell(); }, HINT_LETTER_MS);
}

function spell() {
  let left = hint.shown;
  const text = [...hint.name].map((c) => (/\p{L}/u.test(c) && left-- <= 0 ? "_" : c)).join("");
  if (text === hint.name) clearInterval(hint.timer);
  globe.setLabel(hint.name, text);
  const b = document.createElement("b");
  b.textContent = text.replace(/ /g, "\u2002").replace(/_/g, "_\u200a");
  $("hint-text").replaceChildren(
    game.visited.has(hint.name) ? "Go back to: " : hint.kind === "place" ? "Try this country: " : "Try this body of water: ", b);
  $("hint-text").hidden = false;
}

function clearHint() {
  $("hint").disabled = false;
  $("hint-text").hidden = true;
  if (!hint) return;
  clearInterval(hint.timer);
  if (game?.visited.has(hint.name)) globe.settle(hint.name);
  else globe.hide(hint.name);
  hint = null;
}

// ---- playing

function submit(event) {
  event.preventDefault();
  const typed = $("where").value.trim();
  if (!typed || game?.status !== "playing") return;
  const found = names.lookup(typed);
  const { entry: match, choices } = found.match ? game.resolve(found.match) : found;
  if (choices) return retry(`Did you mean ${listNames(choices)}?`);
  if (!match) return retry(`“${typed}” isn’t a country or body of water in this game. Check the spelling?`);

  const fixed = found.corrected ? `“${typed}” corrected to ${match.said ?? match.name}. ` : "";
  if (fixed) $("where").value = match.said ?? match.name;

  const from = { at: game.at, sea: game.sea };
  const result = game.move(match);
  if (!result.ok) {
    refresh();
    return retry(fixed + result.text, result.counted);
  }

  clearHint();
  if (match.kind === "water") {
    globe.showPlace(game.at, "visited");
    globe.showWater(match.name, game.at, "active");
  } else {
    globe.showPlace(from.at, "visited");
    if (from.sea) globe.showWater(from.sea, game.at, "visited");
    globe.showPlace(game.at, "active");
  }
  const notes = [];
  if (fixed) notes.push(fixed.trim());
  if (result.back) notes.push(`You’ve been to ${the(match.name)} before, so that’s a backtrack.`);
  if (match.kind === "water" && game.status === "playing") {
    notes.push(`Next, land somewhere within ${MAX_CROSSING_KM.toLocaleString("en")} km of ${the(game.at)}.`);
  }
  if (result.km) notes.push(`Crossed ${result.km.toLocaleString("en")} km of water.`);
  say(notes.join(" "));
  clearEntry();
  refresh();
  if (game.status !== "playing") finish();
  measurePanels();
  lookAtPlayer();
}

function listNames(list) {
  return list.length > 2 ? `${list.slice(0, -1).join(", ")} or ${list.at(-1)}` : list.join(" or ");
}

function retry(text, miss = false) {
  say(text, miss);
  measurePanels();
  $("suggestions").replaceChildren();
  if (pad.on) pad.startOver(); else $("where").select();
}

// ---- typing

function focusEntry() {
  if (!pad.on) $("where").focus({ preventScroll: true });
}

function clearEntry() {
  $("where").value = "";
  suggest();
}

// Offer whole names to tap once a few letters narrow them down. At sea only land will do.
function suggest() {
  const found = pad.on && game ? names.complete($("where").value, game.sea ? ["place"] : undefined) : [];
  $("suggestions").replaceChildren(...found.map((name) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = name;
    b.onclick = () => { $("where").value = name; $("move-form").requestSubmit(); };
    return b;
  }));
}

function setUpPad() {
  pad = new Pad($("pad"), $("where"), { onchange: suggest, submit: () => $("move-form").requestSubmit() });
  const touch = navigator.maxTouchPoints > 0;
  const phone = matchMedia("(pointer: coarse)").matches || (touch && innerWidth < 768);
  const box = $("use-pad");
  $("pad-choice").hidden = !touch;
  box.checked = touch && remembered("pad", phone);
  pad.set(box.checked);
  box.onchange = () => {
    remember("pad", box.checked);
    pad.set(box.checked);
    suggest();
    if (game) refresh();
    measurePanels();
  };
}

// ---- studying the whole map after a game

function setStudy(on) {
  globe.study(on);
  $("study-bar").hidden = !on;
  $("result").hidden = on;
  if (on) say("");
  measurePanels();
  const { at, radius } = atlas.places[game.at];
  globe.flyTo(at, on ? Math.max(24, radius) : radius);
  $(on ? "study-done" : "study").focus({ preventScroll: true });
}

function finish() {
  stopClock();
  showTime();
  const best = game.best.length;
  const count = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const extras = [game.misses && `${game.misses} ${game.misses === 1 ? "miss" : "misses"}`,
    game.backtracks && count(game.backtracks, "backtrack"), game.hints && count(game.hints, "hint")].filter(Boolean);
  const tally = `${count(game.steps, "step")} in ${$("time").textContent}` +
    (extras.length ? `, with ${extras.join(", ").replace(/, ([^,]*)$/, " and $1")}` : "");
  const perfect = game.steps === best;
  $("result-title").textContent = `You made it to ${the(game.target)}`;
  $("result-text").textContent = perfect ? `${tally}. That’s the fewest steps possible.` : `${tally}. It can be done in ${best}:`;
  listRoute($("result-route"), perfect ? [] :
    [game.start, ...game.best].map((name) => ({ name, kind: name in atlas.places ? "place" : "water" })));
  $("move-form").hidden = true;
  $("result").hidden = false;
  $("next").focus({ preventScroll: true });
}

// ---- controls

function toggleMenu(open) {
  $("menu").hidden = !open;
  $("menu-button").setAttribute("aria-expanded", open);
}

// Texture and relief are off until chosen, then remembered on this device.
const remembered = (key, usual = false) => {
  try { return (localStorage.getItem(key) ?? (usual ? "on" : "off")) === "on"; } catch { return usual; }
};
const remember = (key, on) => { try { localStorage.setItem(key, on ? "on" : "off"); } catch { /* private window */ } };

function setUpLayers() {
  for (const name of ["texture", "relief"]) {
    const box = $(`show-${name}`);
    const apply = async () => {
      if (await globe.setLayer(name, box.checked)) return remember(name, box.checked);
      box.checked = false;
      say("That map layer didn’t load. Check your connection and try again.");
    };
    box.checked = remembered(name);
    box.onchange = apply;
    if (box.checked) apply();
  }
  const borders = $("show-borders");
  borders.checked = remembered("borders");
  borders.onchange = () => { remember("borders", borders.checked); globe.setBorders(borders.checked); };
  if (borders.checked) globe.setBorders(true);
}

$("play").onclick = () => begin(firstRound());
$("next").onclick = () => begin(pickRound(atlas));
$("again").onclick = $("restart").onclick = () => begin(game);
$("study").onclick = () => setStudy(true);
$("study-done").onclick = () => setStudy(false);
$("quit").onclick = () => { toggleMenu(false); showTitle(); $("play").focus(); };
$("move-form").onsubmit = submit;
$("hint").onclick = giveHint;
$("recenter").onclick = lookAtPlayer;
$("compass").onclick = () => globe.faceNorth();
$("zoom-in").onclick = () => globe.zoomBy(0.6);
$("zoom-out").onclick = () => globe.zoomBy(1 / 0.6);
$("menu-button").onclick = () => toggleMenu($("menu").hidden);
document.addEventListener("pointerdown", (e) => { if (!e.target.closest(".menu")) toggleMenu(false); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("menu").hidden) { toggleMenu(false); $("menu-button").focus(); }
});

load().catch((err) => {
  console.error(err);
  $("play").textContent = "The map didn’t load";
});

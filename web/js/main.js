import { Atlas, Game, pickRound, the, cap, MAX_CROSSING_KM } from "./rules.js";
import { NameIndex, normalize } from "./names.js";
import { Pad } from "./pad.js";
import { Globe, START_HEIGHT } from "./globe.js";
import { toVector, DEG } from "./geometry.js";
import { earthDate, sunAt } from "./sun.js";

const $ = (id) => document.getElementById(id);
const screen = (name) => { document.body.dataset.screen = name; };
const HINT_LETTER_MS = 5000; // time between letters of a hint
let world, atlas, names, globe, game, hint, clock, pad; // `atlas` has the rules for the next game, `game.atlas` for this one
let round; // { start, target } of the latest game, for Restart

async function load() {
  const [data, shapes] = await Promise.all(["world", "shapes"].map(async (f) => {
    const r = await fetch(`data/${f}.json`);
    if (!r.ok) throw new Error(`data/${f}.json: ${r.status}`);
    return r.json();
  }));
  world = data;
  setUpRules();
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
  if (document.body.dataset.screen === "title") return globe.setInsets(0, 0);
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
  game = clock = null;
  screen("title");
  globe.clear();
  measurePanels();
  globe.look([-20, 18], START_HEIGHT);
  globe.spin(true);
}

function begin({ start, target }) {
  round = { start, target };
  game = new Game(atlas, start, target);
  clearHint();
  screen("game");
  toggleMenu(false);
  globe.spin(false);
  globe.clear();
  drawTarget();
  globe.showPlace(game.start, "active");
  $("result").hidden = $("study-bar").hidden = $("pause-bar").hidden = true;
  $("move-form").hidden = false;
  clearEntry();
  say(opening());
  refresh();
  measurePanels();
  lookAtPlayer();
  startClock();
  focusEntry();
}

function opening() {
  const { atlas, start } = game;
  const borders = atlas.places[start].borders.length > 0;
  const coast = atlas.namesWaters ? atlas.crossings[start].length : atlas.nextTo[start].length > atlas.places[start].borders.length;
  const sea = atlas.namesWaters ? `a body of water on ${borders ? "its" : "the"} coast`
    : `${borders ? "one" : "a country"} within ${MAX_CROSSING_KM.toLocaleString("en")} km across the water${borders ? " that you can’t reach by land" : ""}`;
  if (!borders) return `Name ${sea}${atlas.namesWaters ? ` of ${the(start)}` : ` from ${the(start)}`}.`;
  return `Name a country that borders ${the(start)}${coast ? `, or ${sea}` : ""}.`;
}

function startClock() {
  stopClock();
  clock = { start: performance.now(), timer: setInterval(showTime, 250) };
  showTime();
}

function stopClock() {
  if (!clock) return;
  clearInterval(clock.timer);
  clock.end ??= clock.paused ?? performance.now();
}

const elapsed = () => (clock.end ?? clock.paused ?? performance.now()) - clock.start;

// Where the sun is on the Earth clock. It stops with the game, or while paused.
const sun = () => (clock ? { at: sunAt(earthDate(elapsed())), moving: !clock.end && !clock.paused } : null);

// Stop the timer, and with it the sun and any hint being spelled out, until the player is back. The panel for
// typing (or, while exploring, the one for leaving) makes way for a Resume button.
function pause() {
  if (!clock || clock.end || clock.paused) return;
  toggleMenu(false);
  clock.paused = performance.now();
  showTime();
  clearInterval(hint?.timer);
  offer([]);
  $("pause-note").textContent = game ? "Paused. The timer is stopped." : "Paused. The Earth clock is stopped.";
  $("move-form").hidden = $("study-bar").hidden = true;
  $("pause-bar").hidden = false;
  measurePanels();
  $("resume").focus({ preventScroll: true });
}

function resume() {
  if (!clock?.paused) return;
  toggleMenu(false);
  clock.start += performance.now() - clock.paused;
  clock.paused = null;
  if (hint && !hint.spelled) startSpelling();
  $("pause-bar").hidden = true;
  $(game ? "move-form" : "study-bar").hidden = false;
  suggest();
  measurePanels();
  globe.invalidate(); // sets the sun moving again
  if (game) focusEntry(); else $("explore-done").focus({ preventScroll: true });
}

// There is something to pause during a game, and while exploring with the Earth clock on.
function updatePause() {
  $("pause").textContent = clock?.paused ? "Resume" : "Pause";
  $("pause").disabled = !clock || !!clock.end || !(game || clock.paused || $("show-clock").checked);
}

// Whole seconds as 4:07, or 1:04:07 past the hour
function showTime() {
  const t = Math.floor(elapsed() / 1000);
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
  $("hints").textContent = game.hints;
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
  const place = world.places[kind === "place" ? name : game.at];
  if (kind === "place") return place;
  const at = world.waters[name].at[game.at];
  const away = toVector(...at).angleTo(toVector(...place.at)) / DEG;
  return { at, radius: Math.min(14, Math.max(2.5, away)) };
}

function lookAtPlayer() {
  const { at, radius } = game.sea ? frameOf(game.sea, "water") : frameOf(game.at, "place");
  globe.flyTo(at, radius);
}

// Show where the target is, if the player has chosen to see it.
function drawTarget() {
  if (!game || game.visited.has(game.target) || hint?.name === game.target) return;
  if ($("show-target").checked) globe.showPlace(game.target, "target");
  else globe.hide(game.target);
}

// ---- hints

// Outline a good next move, then spell its name on the map, in the panel and in the text box.
function giveHint() {
  if (hint || game?.status !== "playing") return;
  const move = game.hint();
  focusEntry();
  if (!move) return say("No hint for this one, sorry.");
  hint = { ...move, shown: 0 };
  $("hint").disabled = true;
  refresh();
  if (move.kind === "place") globe.showPlace(move.name, "hint");
  else globe.showWater(move.name, game.at, "hint");
  say("");
  spell();
  measurePanels();
  const here = game.sea ? frameOf(game.sea, "water") : frameOf(game.at, "place");
  globe.flyToBoth(here, frameOf(move.name, move.kind));
  startSpelling();
}

function startSpelling() {
  hint.timer = setInterval(() => { hint.shown++; spell(); }, HINT_LETTER_MS);
}

function spell() {
  let left = hint.shown;
  const text = [...hint.name].map((c) => (/\p{L}/u.test(c) && left-- <= 0 ? "_" : c)).join("");
  hint.spelled = text === hint.name;
  if (hint.spelled) clearInterval(hint.timer);
  globe.setLabel(hint.name, text);
  const b = document.createElement("b");
  b.textContent = text.replace(/ /g, "\u2002").replace(/_/g, "_\u200a");
  $("hint-text").replaceChildren(
    game.visited.has(hint.name) ? "Go back to: " : hint.kind === "place" ? "Try this country: " : "Try this body of water: ", b);
  $("hint-text").hidden = false;
  if (hint.shown) fillIn(hint.name, text);
}

// Put the letters given so far in the text box, up to the next one to find. `text` has "_" for the rest.
// Someone who has already typed those letters and more keeps what they have.
function fillIn(name, text) {
  const next = text.indexOf("_");
  const given = next < 0 ? name : name.slice(0, next);
  const box = $("where");
  if (normalize(box.value).startsWith(normalize(given))) return;
  pad.put(given);
  box.setSelectionRange(given.length, given.length);
}

function clearHint() {
  $("hint").disabled = false;
  $("hint-text").hidden = true;
  if (!hint) return;
  clearInterval(hint.timer);
  if (game?.visited.has(hint.name)) globe.settle(hint.name);
  else globe.hide(hint.name);
  hint = null;
  drawTarget();
}

// ---- playing

function submit(event) {
  event.preventDefault();
  const typed = $("where").value.trim();
  if (!typed || game?.status !== "playing") return;
  const waters = game.atlas.namesWaters;
  const found = waters ? names.lookup(typed) : names.lookupPlace(typed);
  if (found.water) return retry(`${cap(the(found.water))} is a body of water. In this game, name the country on the other side.`);
  const { entry: match, choices } = found.match ? game.resolve(found.match) : found;
  if (choices) return retry(`Did you mean ${listNames(choices)}?`);
  if (!match) return retry(`“${typed}” isn’t a country${waters ? " or body of water" : ""} in this game. Check the spelling?`);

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
  if (match.kind === "water" && game.status === "playing") {
    notes.push(`Next, land within ${MAX_CROSSING_KM.toLocaleString("en")} km of ${the(game.at)}, somewhere you can’t reach from there by land.`);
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
  offer([]);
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

// Offer the next word of any name that fits. Waters count only when the player could name one.
function suggest() {
  if (clock?.paused) return offer([]);
  const landOnly = game?.sea || !game?.atlas.namesWaters;
  offer(game ? names.complete($("where").value, landOnly ? ["place"] : undefined) : []);
  if (hint) measurePanels(); // with no message to replace, the offers make the panel taller
}

function offer(list) {
  $("suggestions").replaceChildren(...list.map((text) => {
    const b = document.createElement("button");
    b.type = "button";
    b.tabIndex = -1; // reached with Tab or the arrow keys from the text box
    b.value = text;
    b.textContent = text.trim();
    b.classList.toggle("more", text.endsWith(" "));
    b.onpointerdown = (e) => e.preventDefault(); // keep the cursor, and any phone keyboard, where they are
    b.onclick = () => take(text, true);
    return b;
  }));
}

// Put a suggestion in the text box. A whole name can go straight in as the player's move.
function take(text, play) {
  pad.put(text);
  if (play && !text.endsWith(" ")) return $("move-form").requestSubmit();
  focusEntry();
}

// Tab takes the first suggestion. The up and down arrows pick another, for Tab or Enter to take.
function suggestionKeys(e) {
  const all = [...$("suggestions").children];
  if (!all.length || e.isComposing || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
  const at = all.findIndex((b) => b.classList.contains("picked"));
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    const to = e.key === "ArrowDown" ? at + 1 : (at < 0 ? all.length : at) - 1;
    all.forEach((b, i) => b.classList.toggle("picked", i === (to + all.length) % all.length));
  } else if (e.key === "Tab" && all[Math.max(0, at)].value !== $("where").value) take(all[Math.max(0, at)].value, false);
  else if (e.key === "Enter" && at >= 0) take(all[at].value, true);
  else if (e.key === "Escape") offer([]);
  else return;
  e.preventDefault();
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
  drawStudy(on);
  $("study-bar").hidden = !on;
  $("result").hidden = on;
  if (on) say("");
  measurePanels();
  const { at, radius } = world.places[game.at];
  globe.flyTo(at, on ? Math.max(24, radius) : radius);
  $(on ? "study-done" : "study").focus({ preventScroll: true });
}

function drawStudy(on) {
  const waters = $("name-waters").checked;
  globe.study(on, waters);
  $("study-note").textContent = `Every country${waters ? " and body of water" : ""} on the map. Zoom in to see more names.`;
}

// Leave the game for a map of every country, with none picked out. The Earth clock carries on.
function explore() {
  resume();
  toggleMenu(false);
  clearHint();
  const { at } = world.places[game?.at ?? round.start];
  game = null;
  screen("explore");
  globe.clear();
  drawStudy(true);
  $("move-form").hidden = $("result").hidden = true;
  $("study-bar").hidden = false;
  say("");
  offer([]);
  measurePanels();
  globe.flyTo(at, 45);
  $("explore-done").focus({ preventScroll: true });
}

function finish() {
  stopClock();
  showTime();
  const best = game.best.length;
  const count = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const extras = [game.misses && `${game.misses} ${game.misses === 1 ? "miss" : "misses"}`, game.hints && count(game.hints, "hint")].filter(Boolean);
  const tally = `${count(game.steps, "step")} in ${$("time").textContent}` +
    (extras.length ? `, with ${extras.join(" and ")}` : "");
  const perfect = game.steps === best;
  $("result-title").textContent = `You made it to ${the(game.target)}`;
  $("result-text").textContent = perfect ? `${tally}. That’s the fewest steps possible.` : `${tally}. It can be done in ${best}:`;
  listRoute($("result-route"), perfect ? [] :
    [game.start, ...game.best].map((name) => ({ name, kind: name in world.places ? "place" : "water" })));
  $("move-form").hidden = true;
  $("result").hidden = false;
  $("next").focus({ preventScroll: true });
}

// ---- controls

function toggleMenu(open) {
  updatePause();
  $("menu").hidden = !open;
  $("menu-button").setAttribute("aria-expanded", open);
}

// Options start as they are here (off, unless `usual`), then are remembered on this device.
const remembered = (key, usual = false) => {
  try { return (localStorage.getItem(key) ?? (usual ? "on" : "off")) === "on"; } catch { return usual; }
};
const remember = (key, on) => { try { localStorage.setItem(key, on ? "on" : "off"); } catch { /* private window */ } };

function setUpLayers() {
  for (const [name, layers] of [["terrain", ["texture", "relief"]], ["urban", ["lights"]]]) {
    const box = $(`show-${name}`);
    const apply = async () => {
      for (const layer of layers) {
        if (await globe.setLayer(layer, box.checked)) continue;
        box.checked = false;
        return say("That map layer didn’t load. Check your connection and try again.");
      }
      remember(name, box.checked);
    };
    box.checked = remembered(name, layers.some((layer) => remembered(layer))); // these had their own keys once
    box.onchange = apply;
    if (box.checked) apply();
  }
  const cities = $("show-cities");
  cities.checked = remembered("cities");
  cities.onchange = async () => {
    if (await globe.setCities(cities.checked)) return remember("cities", cities.checked);
    cities.checked = false;
    globe.setCities(false);
    say("The list of cities didn’t load. Check your connection and try again.");
  };
  if (cities.checked) cities.onchange();
  const option = (id, key, set, usual) => {
    const box = $(id);
    box.checked = remembered(key, usual);
    box.onchange = () => { remember(key, box.checked); set(box.checked); };
    if (box.checked) set(true);
  };
  option("show-clock", "clock", (on) => { globe.setSun(on ? sun : null); updatePause(); });
  option("show-borders", "borders", (on) => globe.setBorders(on));
  option("show-target", "target", (on) => {
    drawTarget();
    if (on && game?.status === "playing") globe.flyToBoth(world.places[game.at], world.places[game.target]);
  });
  option("show-waterlines", "waterlines", (on) => globe.setWaterlines(on), true);
}

// Whether bodies of water have to be named. A game keeps the rules it started with.
function setUpRules() {
  const box = $("name-waters");
  box.checked = remembered("waters");
  const apply = () => { atlas = new Atlas(world, { waters: box.checked }); };
  apply();
  box.onchange = () => {
    remember("waters", box.checked);
    apply();
    if (globe.studying) return drawStudy(true);
    if (game?.status !== "playing") return;
    if (game.steps || game.misses || game.hints) {
      say(game.atlas.namesWaters === box.checked ? "This game carries on as it is."
        : `Your next game will ${box.checked ? "include" : "leave out"} bodies of water. To switch now, choose Restart.`);
      return measurePanels();
    }
    // Nothing done yet, so switch at once, with a new destination if this one is now too close.
    begin(atlas.route({ at: game.start, sea: null, visited: new Set([game.start]) }, game.target)?.length >= 3 ? game : pickRound(atlas));
    toggleMenu(true);
    box.focus({ preventScroll: true });
  };
}

$("play").onclick = () => begin(firstRound());
$("next").onclick = () => begin(pickRound(atlas));
$("again").onclick = $("restart").onclick = () => begin(round);
$("pause").onclick = () => (clock.paused ? resume() : pause());
$("resume").onclick = resume;
$("explore").onclick = explore;
$("explore-done").onclick = () => begin(pickRound(atlas));
$("study").onclick = () => setStudy(true);
$("study-done").onclick = () => setStudy(false);
$("quit").onclick = () => { toggleMenu(false); showTitle(); $("play").focus(); };
$("move-form").onsubmit = submit;
$("where").oninput = suggest;
$("where").onkeydown = suggestionKeys;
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

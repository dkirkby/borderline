import { Atlas, Game, Jigsaw, pickRound, pickAround, pickJigsaw, the, cap } from "./rules.js";
import { Sea, Voyage, pickVoyage } from "./voyage.js";
import { NameIndex, normalize } from "./names.js";
import { Pad } from "./pad.js";
import { Globe, START_HEIGHT } from "./globe.js";
import { toVector, DEG } from "./geometry.js";
import { earthDate, sunAt } from "./sun.js";

const $ = (id) => document.getElementById(id);
const screen = (name) => { document.body.dataset.screen = name; };
const HINT_LETTER_MS = 5000; // time between letters of a hint
let sea, seaNames; // for Seafaring: ports, canals and sea lanes, loaded when first needed
let world, atlas, names, globe, game, hint, clock, pad;
let round; // the latest game, for Restart: { type: "overland" | "seafaring" | "around" | "jigsaw", start, target, around }

async function fetchData(name) {
  const r = await fetch(`data/${name}.json`);
  if (!r.ok) throw new Error(`data/${name}.json: ${r.status}`);
  return r.json();
}

async function load() {
  const [data, ferries, adjoining, shapes] = await Promise.all(["world", "ferries", "adjoining", "shapes"].map(fetchData));
  world = { ...data, ferries, adjoining };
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
  $("play").textContent = "New game";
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

// Ask which type of game to play. Whatever was on the screen stays there underneath, to go back to.
function choose() {
  $("chooser-note").textContent = "";
  $("chooser").showModal();
}

async function chosen(type) {
  const buttons = document.querySelectorAll(".journeys button");
  if (type === "seafaring" && !sea) {
    $("chooser-note").textContent = "Loading the sea lanes…";
    for (const b of buttons) b.disabled = true;
    try {
      await loadSea();
    } catch (e) {
      console.error(e);
      $("chooser-note").textContent = "The sea lanes didn’t load. Check your connection and try again.";
      return;
    } finally {
      for (const b of buttons) b.disabled = false;
    }
    if (!$("chooser").open) return; // called off while it loaded
  }
  const next = pickNext(type);
  $("chooser").close();
  begin(next);
}

async function loadSea() {
  const data = await fetchData("sea");
  sea = new Sea(world, data);
  seaNames = new NameIndex({ ...world, waters: sea.waters });
}

// A game of the given type: the one in the address, if this is the first, or else any
function pickNext(type) {
  const pick = { overland: () => pickRound(atlas.overland, { nextDoor: $("show-target").checked }), seafaring: () => pickVoyage(sea), around: () => pickAround(atlas.world),
    jigsaw: () => pickJigsaw(atlas.jigsaw) }[type];
  return { type, ...((!round && fromAddress(type)) || pick()) };
}

// The same game again. If the rules have changed since, there may be no way to its destination any more.
function restart() {
  if (newGame(round).best) return begin(round);
  const { start, target } = round;
  begin(pickNext(round.type));
  say(`There is no way from ${the(start)} to ${the(target)} without naming bodies of water, so this is a new game. ${opening()}`);
  measurePanels();
}

function newGame({ type, start, target, around }) {
  if (type === "seafaring") return new Voyage(sea, start, target);
  if (type === "jigsaw") return new Jigsaw(atlas.jigsaw, start);
  return new Game(type === "around" ? atlas.world : atlas.overland, start, target, around, $("show-target").checked);
}

function begin(next) {
  clearHint();
  round = next;
  const { start } = round;
  game = newGame(round);
  $("name-waters").disabled = round.type !== "overland";
  $("show-target").disabled = !!game.jigsaw; // it has none
  globe.setFerries(!game.seafaring && !game.atlas.namesWaters);
  globe.setCanals(game.seafaring ? Object.fromEntries(Object.keys(sea.canals).map((name) => [name, sea.canalPath(name)])) : null);
  screen("game");
  toggleMenu(false);
  globe.spin(false);
  globe.clear();
  drawTarget();
  if (game.seafaring) {
    globe.showPlace(sea.ports[start].place, "visited");
    globe.showPort(start, sea.ports[start].at);
  } else globe.showPlace(game.start, "active");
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
  const { atlas, start, around } = game;
  if (game.seafaring) return `Name the body of water at ${start}.`;
  const ways = [];
  if (atlas.places[start].borders.length) ways.push(`a country that borders ${the(start)}`);
  if (Object.keys(atlas.ferries[start]).length) ways.push(ways.length ? "one you can reach by ferry" : `a country you can reach by ferry from ${the(start)}`);
  if (atlas.namesWaters && atlas.watersOf[start].length) ways.push(`a body of water on ${ways.length ? "its coast" : `the coast of ${the(start)}`}`);
  return `${around ? `You’re heading ${heads(around)}. ` : ""}Name ${ways.join(", or ")}.${game.jigsaw ? " After that, go on from any country on your map." : ""}`;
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

// ?from=Chad&to=Mongolia sets up a particular round, ?from=Chad&go=east one around the world, and ?from=Chad a jigsaw. Null
// if it is not for this type of game, or can't be done.
function fromAddress(type) {
  const q = new URLSearchParams(location.search);
  if (type === "seafaring") {
    const [start, target] = ["from", "to"].map((k) => Object.keys(sea.ports).find((p) => normalize(p) === normalize(q.get(k) ?? "")));
    return start && target && start !== target ? { start, target } : null;
  }
  const [start, target] = ["from", "to"].map((k) => names.lookup(q.get(k) ?? "").match).map((m) => (m?.kind === "place" ? m.name : null));
  if (!start) return null;
  if (type === "jigsaw") return atlas.jigsaw.nextTo[start].length ? { start } : null;
  if (type === "around") {
    const around = { east: 1, west: -1 }[q.get("go")];
    return around && atlas.world.route({ name: start }, [start], around) ? { start, target: start, around } : null;
  }
  return target && start !== target && atlas.overland.route({ name: start }, [target]) ? { start, target } : null;
}

const heads = (around) => (around > 0 ? "east" : "west");

function refresh() {
  const { around } = game;
  $("aim").textContent = game.jigsaw ? "Fill in" : around ? `Go ${heads(around)} around the world, back to` : game.goals?.length > 1 ? "Get next door to" : "Get to";
  $("progress").hidden = !around && !game.jigsaw;
  if (around) {
    const degrees = Math.round(game.degrees);
    $("progress-text").textContent = degrees >= 360 && game.status === "playing" ? "All 360°. Now head home."
      : `${degrees < 0 ? "−" : ""}${Math.abs(degrees)}° of 360°`;
    globe.showCrossed(world.places[game.start].at[0], Math.max(0, game.degrees) * around);
    $("progress-bar").style.width = `${Math.min(100, Math.max(0, degrees / 3.6))}%`;
  }
  if (game.jigsaw) {
    const { size } = game.visited;
    $("progress-text").textContent = `${size} of ${game.total} countries`;
    $("progress-bar").style.width = `${100 * size / game.total}%`;
  }
  $("target").textContent = game.jigsaw ? "the whole world" : game.seafaring ? portName(game.target) : the(game.target);
  $("steps").textContent = game.steps;
  $("misses").textContent = game.misses;
  $("hints").textContent = game.hints;
  listRoute($("trail"), game.trail);
  $("trail").classList.toggle("pieces", !!game.jigsaw);
  $("trail").ariaLabel = game.jigsaw ? "Countries on your map" : "Your route so far";
  $("trail").scrollTop = $("trail").scrollHeight;
  $("prompt").textContent = game.seafaring ? `From ${game.sea ? the(game.sea) : game.start}, sail into:`
    : game.jigsaw ? "Next to any country on your map, add:" : `From ${the(game.here)}, go to:`;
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

// What to frame for a country, or for the part of a sea off the player's coast. If they came to it from another sea, and
// were last on land somewhere else, that is the middle of it.
function frameOf(name, kind) {
  const place = world.places[kind === "place" ? name : game.at];
  if (kind === "place") return place;
  const at = world.waters[name].at[game.at];
  if (!at) return { at: world.waters[name].label, radius: Math.min(20, Math.max(2.5, 0.8 * world.waters[name].radius)) };
  const away = toVector(...at).angleTo(toVector(...place.at)) / DEG;
  return { at, radius: Math.min(14, Math.max(2.5, away)) };
}

// "Itaqui, Brazil", but not "Singapore, Singapore"
const portName = (name) => (sea.ports[name].place === name ? name : `${name}, ${sea.ports[name].place}`);

// What to frame round the ship: more on an ocean than in a strait
function frameOfShip() {
  return { at: game.at, radius: game.sea ? Math.min(20, Math.max(2.5, 0.8 * sea.waters[game.sea].radius)) : 5 };
}

function lookAtPlayer() {
  if (game.seafaring) return globe.flyTo(...Object.values(frameOfShip()));
  const { at, radius } = game.sea ? frameOf(game.sea, "water") : frameOf(game.at, "place");
  globe.flyTo(at, game.jigsaw && game.status === "won" ? 45 : radius); // stand back to see a finished world
}

// Show where the target is, if the player has chosen to see it.
function drawTarget() {
  if (game?.seafaring) {
    const { place, at } = sea.ports[game.target];
    if (game.status !== "playing" || !$("show-target").checked) {
      if (game.status === "playing") globe.hidePort(game.target);
      if (!game.seen.has(place)) globe.hide(place);
    } else {
      globe.showPort(game.target, at);
      if (!game.seen.has(place)) globe.showPlace(place, "target");
    }
    return;
  }
  if (!game || game.jigsaw || game.visited.has(game.target) || hint?.name === game.target) return;
  if ($("show-target").checked) globe.showPlace(game.target, "target");
  else globe.hide(game.target);
}

// ---- hints

// Outline a good next move, then spell its name on the map, in the panel and in the text box.
function giveHint() {
  if (hint || game?.status !== "playing") return;
  const move = game.hint();
  focusEntry();
  if (!move) return say(`There is no way to ${the(game.target)} from here. To try again, choose Restart in the menu.`);
  hint = { ...move, shown: 0 };
  $("hint").disabled = true;
  refresh();
  if (game.seafaring) return hintAtSea(move.name);
  if (move.kind === "place") globe.showPlace(move.name, "hint");
  else globe.showWater(move.name, game.at, "hint");
  say("");
  spell();
  measurePanels();
  const here = game.sea ? frameOf(game.sea, "water") : frameOf(game.at, "place");
  globe.flyToBoth(here, frameOf(move.name, move.kind));
  startSpelling();
}

function hintAtSea(name) {
  const { end, beyond } = sea.course(game.start, [...game.waters, name]);
  globe.showSea(name, "hint", sea, beyond);
  say("");
  spell();
  measurePanels();
  globe.flyToBoth(frameOfShip(), { at: end, radius: Math.min(8, sea.waters[name].radius) });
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
    game.hasBeen(hint.name) ? "Go back to: " : hint.kind === "place" ? "Try this country: " : "Try this body of water: ", b);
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
  const waters = game.seafaring || game.atlas.namesWaters;
  const found = game.seafaring ? seaNames.lookupOnly(typed, false) : waters ? names.lookup(typed) : names.lookupOnly(typed, true);
  if (found.other) {
    return retry(game.seafaring ? `${cap(the(found.other))} is a country. When seafaring, name only bodies of water.`
      : `${cap(the(found.other))} is a body of water. In this game, name the country at the other end of the ferry.`);
  }
  const { entry: match, choices } = found.match ? game.resolve(found.match) : found;
  if (choices) return retry(`Did you mean ${listNames(choices)}?`);
  if (!match) return retry(`“${typed}” isn’t a ${game.seafaring ? "body of water" : `country${waters ? " or body of water" : ""}`} in this game. Check the spelling?`);

  const fixed = found.corrected ? `“${typed}” corrected to ${match.said ?? match.name}. ` : "";
  if (fixed) $("where").value = match.said ?? match.name;

  play(match, fixed);
}

// Make a move. `fixed` says how the spelling was corrected, if it was.
function play(match, fixed) {
  const from = { at: game.at, sea: game.sea };
  const result = game.move(match);
  if (!result.ok) {
    refresh();
    return retry(fixed + result.text, result.counted);
  }

  clearHint();
  if (game.seafaring) return sailed(from.sea, fixed);
  if (match.kind === "water") {
    if (from.sea) globe.settle(from.sea);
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
    notes.push("Next, name any country on its coast, or a body of water it opens onto.");
  }
  if (result.ferry) {
    globe.useFerry(result.from ?? from.at, game.at);
    notes.push(`The ferry ${result.from ? `from ${the(result.from)} ` : ""}went ${result.ferry.toLocaleString("en")} km.`);
  }
  say(notes.join(" "));
  clearEntry();
  refresh();
  if (game.status !== "playing") finish();
  measurePanels();
  lookAtPlayer();
}

// Show a move at sea: the water, every country with a coast on it, and the ship's course so far.
function sailed(before, note) {
  const { course, target } = game;
  const won = game.status !== "playing";
  if (before) globe.settle(before);
  globe.showSea(game.sea, "active", sea, course.beyond);
  if (won) globe.showPort(target, sea.ports[target].at);
  globe.showCourse(course.points, won);
  globe.showPlacesSoon([...game.seen, ...(won ? [sea.ports[target].place] : [])], course.end);
  say(note.trim());
  clearEntry();
  refresh();
  if (won) finish();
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
  if (game?.seafaring) offer(seaNames.complete($("where").value, ["water", "group"]));
  else {
    const landOnly = !game?.atlas.namesWaters;
    offer(game ? names.complete($("where").value, landOnly ? ["place"] : undefined) : []);
  }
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
  const { at, radius } = game.seafaring ? frameOfShip() : world.places[game.at];
  if (on) globe.flyTo(at, Math.max(24, radius)); else lookAtPlayer();
  $(on ? "study-done" : "study").focus({ preventScroll: true });
}

function drawStudy(on) {
  const sailing = round.type === "seafaring";
  const waters = ($("name-waters").checked && round.type === "overland") || sailing;
  globe.setFerries(!waters);
  globe.study(on, waters, sailing ? sea.canals : {});
  $("study-note").textContent = `Every country${waters ? " and body of water" : ""} on the map. Zoom in to see more names.`;
}

// Leave the game for a map of every country, with none picked out. The Earth clock carries on.
function explore() {
  resume();
  toggleMenu(false);
  clearHint();
  const at = game?.seafaring ? game.at : game ? world.places[game.at].at : (round.type === "seafaring" ? sea.ports : world.places)[round.start].at;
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
  const count = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const extras = [game.misses && `${game.misses} ${game.misses === 1 ? "miss" : "misses"}`, game.hints && count(game.hints, "hint")].filter(Boolean);
  const withExtras = extras.length ? `, with ${extras.join(" and ")}` : "";
  const tally = `${count(game.steps, "step")} in ${$("time").textContent}${withExtras}`;
  $("move-form").hidden = true;
  $("result").hidden = false;
  $("next").focus({ preventScroll: true });
  if (game.jigsaw) {
    $("result-title").textContent = "You filled in the whole world";
    $("result-text").textContent = `All ${game.total} countries in ${$("time").textContent}${withExtras}.`;
    return listRoute($("result-route"), []);
  }
  const best = game.best.length;
  const perfect = game.steps === best;
  const nextDoor = !game.seafaring && game.at !== game.target;
  const ferry = nextDoor && game.atlas.ferries[game.at][game.target];
  $("result-title").textContent = game.around ? "You made it around the world"
    : nextDoor ? `You made it to ${the(game.at)}, ${ferry ? "a ferry ride from" : "next door to"} ${the(game.target)}` : `You made it to ${the(game.target)}`;
  const sailed = game.seafaring ? ` You sailed about ${(Math.round(game.course.km / 100) * 100 || 100).toLocaleString("en")} km.` : "";
  const days = game.around ? ` On the Earth clock that took ${daysTaken()}. Phileas Fogg took 80 days.` : "";
  $("result-text").textContent = `${tally}.${sailed}${days} ${perfect ? "That’s the fewest steps possible." : `It can be done in ${best}:`}`;
  listRoute($("result-route"), perfect ? [] : game.seafaring
    ? [{ name: game.start, kind: "port" }, ...game.best.map((name) => ({ name, kind: "water" })), { name: game.target, kind: "port" }]
    : [game.start, ...game.best].map((name) => ({ name, kind: name in world.places ? "place" : "water" })));
}

// Playing time as days on the Earth clock
function daysTaken() {
  const days = Math.round(elapsed() / 60000);
  return days < 1 ? "less than a day" : days === 1 ? "a day" : `${days} days`;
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
  option("show-borders", "borders", (on) => globe.setBorders(on), true);
  option("show-target", "target", (on) => {
    drawTarget();
    if (game?.status === "playing" && !game.seafaring && !game.jigsaw) {
      game.setNextDoor(on);
      if (game.status !== "playing") { // already there
        resume();
        clearHint();
        toggleMenu(false);
        finish();
        measurePanels();
      }
      refresh();
    }
    if (!on || game?.status !== "playing" || game.jigsaw) return;
    if (game.seafaring) globe.flyToBoth(frameOfShip(), { at: sea.ports[game.target].at, radius: 5 });
    else globe.flyToBoth(world.places[game.at], world.places[game.target]);
  }, true);
  option("show-hulls", "hulls", (on) => globe.setHulls(on));
  option("show-waterlines", "waterlines", (on) => globe.setWaterlines(on), true);
}

// Whether Overland is by way of bodies of water, which have to be named, or by ferry. Seafaring always names them, and
// Around the world and Jigsaw World never do. A game keeps the rules it started with, and `atlas` has those for the next one.
function setUpRules() {
  const box = $("name-waters");
  box.checked = remembered("waters");
  const apply = () => {
    const waters = box.checked;
    atlas = { overland: new Atlas(world, { waters }), world: new Atlas(world, { around: true }), jigsaw: new Atlas(world) };
  };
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
    begin(newGame(round).best?.length >= 3 ? round : pickNext(round.type));
    toggleMenu(true);
    box.focus({ preventScroll: true });
  };
}

$("play").onclick = $("next").onclick = $("explore-done").onclick = choose;
for (const b of document.querySelectorAll(".journeys button")) b.onclick = () => chosen(b.dataset.type);
$("chooser-cancel").onclick = () => $("chooser").close();
$("chooser").onclick = (e) => { if (e.target === $("chooser")) $("chooser").close(); }; // on the backdrop
$("again").onclick = $("restart").onclick = restart;
$("pause").onclick = () => (clock.paused ? resume() : pause());
$("resume").onclick = resume;
$("explore").onclick = explore;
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
  if (e.key !== "Escape") return;
  if (!$("menu").hidden) { toggleMenu(false); $("menu-button").focus(); }
});

load().catch((err) => {
  console.error(err);
  $("play").textContent = "The map didn’t load";
});

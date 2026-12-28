// Matching what a player types to a place or body of water, forgiving spelling mistakes.

export function normalize(text) {
  return text
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/ø/g, "o").replace(/ı/g, "i")
    .replace(/&/g, " and ")
    .replace(/['’‘`.]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(st|ste)\b/g, "saint")
    .replace(/\b(the|and)\b/g, " ").replace(/ +/g, " ")
    .trim();
}

// Letters only, so names can be typed without spaces.
const joined = (text) => text.normalize("NFD").toLowerCase().replace(/ø/g, "o").replace(/ı/g, "i").replace(/[^a-z]/g, "");

// Rough sound of a normalized name, so "Phillipines" and "Kirgistan" land on the right key.
function sound(key) {
  return key
    .replace(/ph/g, "f").replace(/ck|[cq]/g, "k").replace(/z/g, "s").replace(/y/g, "i")
    .replace(/(.)\1+/g, "$1");
}

// Edit distance where swapping two neighbouring letters counts as one edit.
export function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

// How many mistakes to forgive in a name of this length.
const tolerance = (length) => (length < 4 ? 0 : length < 5 ? 1 : length < 8 ? 2 : length < 12 ? 3 : 4);

// Short names that genuinely mean more than one country.
const AMBIGUOUS = {
  congo: ["DR Congo", "Republic of the Congo"],
  korea: ["North Korea", "South Korea"],
  "virgin islands": ["US Virgin Islands", "British Virgin Islands"],
};

// "X Sea" can be typed as "X", except where X alone suggests something else.
const NOT_SHORT = new Set(["north", "philippine", "solomon", "timor", "irish", "greenland", "white", "black"]);

// Where some names, as lists of words that share their first `n`, next end or part ways: [text, how many names] for each.
// The text ends in a space if they part ways there.
function forks(names, n) {
  const text = names[0].slice(0, n).join(" ");
  const longer = names.filter((words) => words.length > n);
  const out = longer.length < names.length ? [[text, names.length - longer.length]] : [];
  if (!longer.length) return out;
  const together = longer.every((words) => words[n] === longer[0][n]);
  return [...out, ...(together ? forks(longer, n + 1) : [[`${text} `, longer.length]])];
}

// `words` up to and including the one being typed, null if they don't begin like any of `starts`,
// or "" if nothing is left to add. `next` means the last word typed is finished.
function nextWord(words, starts, next) {
  const small = /^(and|the)$/i; // may be left out, as in "Trinidad Tobago"
  for (const skip of words.some((w) => small.test(w)) ? [false, true] : [false]) {
    const used = words.map((w, i) => [joined(w), i]).filter(([w]) => !skip || !small.test(w));
    const whole = used.map(([w]) => w).join("");
    const typed = starts.find((s) => whole.startsWith(s));
    if (typed === undefined) continue;
    let length = 0, finished = false;
    for (const [w, i] of used) {
      length += w.length;
      if (length < typed.length) continue;
      if (length === typed.length && next) { finished = true; continue; }
      if (next && !finished) break; // the space came in the middle of this word
      return words.slice(0, i + 1).join(" ") + (i + 1 < words.length ? " " : "");
    }
    if (finished) return "";
  }
  return null;
}

export class NameIndex {
  constructor(world) {
    this.keys = new Map(); // normalized spelling -> { name, kind, members? }
    this.joined = new Map(); // the same without spaces, with and without "and" and "the"
    const add = (spelling, entry, optional = false) => {
      const key = normalize(spelling);
      const old = this.keys.get(key);
      if (old && old.name !== entry.name && !optional) {
        throw new Error(`"${spelling}" could mean ${old.name} or ${entry.name}`);
      }
      if (!old) this.keys.set(key, entry);
      for (const j of [joined(key), joined(spelling)]) if (!this.joined.has(j)) this.joined.set(j, this.keys.get(key));
    };
    for (const [name, p] of Object.entries(world.places)) {
      for (const s of [name, ...p.aliases]) add(s, { name, kind: "place" });
    }
    for (const [name, g] of Object.entries(world.groups)) {
      for (const s of [name, ...g.aliases]) add(s, { name, kind: "group", members: g.members });
    }
    const waters = Object.entries(world.waters);
    for (const [name, w] of waters) {
      for (const s of [name, ...w.aliases]) add(s, { name, kind: "water" });
    }
    for (const [name] of waters) {
      const entry = { name, kind: "water", loose: true }; // informal, so forgive only one slip
      const short = normalize(name).match(/^(.{5,}) sea$/)?.[1];
      if (short && !NOT_SHORT.has(short)) add(short, entry, true);
      const turned = name.match(/^(Bay|Gulf|Sea|Strait) of (?:the )?(.+)$/); // "Bengal Bay"
      if (turned) add(`${turned[2]} ${turned[1]}`, entry, true);
      const plain = name.match(/^(.+) (Bay|Gulf|Strait)$/); // "Strait of Bass"
      if (plain) add(`${plain[2]} of ${plain[1]}`, entry, true);
    }
    const spelled = (kind, all) => Object.entries(all).map(([name, { aliases }]) =>
      ({ kind, spellings: [name, ...aliases].filter((s) => !/^the /i.test(s)).map((s) => s.split(" ")) }));
    this.spelled = [...spelled("place", world.places), ...spelled("water", world.waters), ...spelled("group", world.groups)];
    this.sounds = [...this.keys].map(([key, entry]) => ({ key, heard: sound(key), entry }));
  }

  // The next word of any name that begins like `text`, as the text to put in its place. It ends in
  // a space if more words follow: "no" offers "North ", and "North K" offers "North Korea". Words that can only be
  // followed in one way come with what follows: "sau" offers "Saudi Arabia", and "tri" offers "Trinidad and Tobago".
  // Words shared by several names come first. The rest wait until there are few enough to show.
  // They come from the whole world, never just from legal moves, so they give no answers away.
  complete(text, kinds = ["place", "water", "group"], limit = 5) {
    const typed = joined(text);
    if (typed.length < 2) return [];
    const starts = [typed];
    if (typed.startsWith("st")) starts.push("saint" + typed.slice(2)); // "St Lucia"
    if (typed.startsWith("the") && typed.length > 3) starts.push(typed.slice(3));
    const ways = new Map(); // text up to the next word -> the names it leads to, as lists of words
    for (const { kind, spellings } of this.spelled) {
      if (!kinds.includes(kind)) continue;
      for (const words of spellings) { // the proper name first, and an alias only if that doesn't fit
        const offer = nextWord(words, starts, /\s$/.test(text));
        if (offer === null) continue;
        const way = offer.trim();
        if (way) (ways.get(way) ?? ways.set(way, []).get(way)).push(words);
        break;
      }
    }
    const offers = []; // [text, how many names it leads to]
    for (const [way, names] of ways) offers.push(...forks(names, way.split(" ").length));
    const all = offers.sort(([a, n], [b, m]) => m - n || a.localeCompare(b));
    return (all.length <= limit ? all : all.filter(([, n]) => n > 1).slice(0, limit)).map(([offer]) => offer);
  }

  // Like `lookup`, for a game played with only countries or, with `land` false, only bodies of water. A name that
  // means, or looks most like, the other kind gives { other: name } rather than being forced onto one that counts.
  lookupOnly(text, land) {
    const counts = (entry) => (entry.kind === "place") === land;
    const found = this.lookup(text);
    if (found.match) return counts(found.match) ? found : { other: found.match.name };
    if (!found.choices) return found;
    const names = found.choices.filter((name) => counts(this.lookup(name).match));
    if (!names.length) return { other: found.choices[0] };
    return names.length > 1 ? { choices: names } : { match: this.lookup(names[0]).match, corrected: true };
  }

  // -> { match: { name, kind, members? }, corrected? } | { choices: [name, ...] } | {}
  lookup(text) {
    const typed = normalize(text);
    if (!typed) return {};
    if (AMBIGUOUS[typed]) return { choices: AMBIGUOUS[typed] };
    const run = joined(text);
    const exact = this.keys.get(typed) ?? this.joined.get(run) ?? this.joined.get(run.replace(/^st/, "saint")); // "stlucia"
    if (exact) return { match: exact };

    const allowed = tolerance(typed.length);
    const heard = sound(typed);
    let best = Infinity;
    let hits = new Map();
    for (const { key, heard: keyHeard, entry } of this.sounds) {
      if (key.length < 4 || Math.abs(key.length - typed.length) > allowed + 1) continue;
      const limit = entry.loose ? 1 : Math.min(allowed, tolerance(key.length));
      const d = Math.min(editDistance(typed, key), editDistance(heard, keyHeard) + 0.5);
      // Two or more slips as well as a different first letter is more likely a different name.
      if (d > limit || (d >= 2 && heard[0] !== keyHeard[0])) continue;
      if (d < best) { best = d; hits = new Map(); }
      if (d === best) hits.set(entry.name, entry);
    }
    if (hits.size === 1) return { match: [...hits.values()][0], corrected: true };
    if (hits.size > 1 && hits.size <= 3) return { choices: [...hits.keys()] };
    return {};
  }
}

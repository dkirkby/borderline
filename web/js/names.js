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
    this.sounds = [...this.keys].map(([key, entry]) => ({ key, heard: sound(key), entry }));
  }

  // Names that begin with these letters, once there are few enough to show. They come from the
  // whole world, never just from legal moves, so they save typing without giving answers away.
  complete(text, kinds = ["place", "water", "group"], limit = 3) {
    const typed = joined(text);
    if (typed.length < 2) return [];
    const starts = [typed];
    if (typed.startsWith("st")) starts.push("saint" + typed.slice(2)); // "St Lucia"
    if (typed.startsWith("the")) starts.push(typed.slice(3));
    const found = new Set();
    for (const [key, { name, kind }] of this.joined) {
      if (!kinds.includes(kind) || !starts.some((s) => s && key.startsWith(s))) continue;
      found.add(name);
      if (found.size > limit) return [];
    }
    return [...found].sort();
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

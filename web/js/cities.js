// Cities: which ones to name at each scale, and where their labels go.
import { toVector, DEG } from "./geometry.js";

const EARTH_KM = 6371;
const APART = [135, 80]; // cities are left out if a bigger one is nearer than this across and up, in pixels
const SPLIT_PX = 80;   // a metro area shows as the cities in it once its radius is this long on screen
const FILL = 12;       // where there is room, name cities down to this fraction of the usual size ...
const ROOMY = 0.3;     // ... if they are up to this much further apart than APART
const DOT = 4;         // half the width of a dot and the space round it, in pixels
const GAP = 7;         // from the middle of a dot to its label
const HEIGHT = 14;     // of a line of type
const SIDES = {        // where a label can go: how far its middle is from the city, as fractions of its size, and in pixels
  right: [0.5, 0, GAP, 0], left: [-0.5, 0, -GAP, 0], above: [0, -0.5, 0, -GAP + 1], below: [0, 0.5, 0, GAP - 1], on: [0, 0, 0, 0],
};

// People in the smallest city worth naming when a radian of the earth is this many pixels long: 11 million with
// the whole globe in view, 450,000 at 1 km to a pixel, 30,000 at 0.1 km, and everything at the closest zoom.
export const leastPeople = (scale) => 11e6 * (EARTH_KM / scale / 17) ** 1.134;
const scaleFor = (people) => EARTH_KM / 17 * (11e6 / Math.max(1, people)) ** (1 / 1.134);

// How much more room than usual a city needs: none if it is big enough for this scale, then more the smaller it is.
// Towns fill in empty country this way without crowding places that are full already.
const roomFor = (people, scale) => 1 + ROOMY * Math.max(0, Math.log(leastPeople(scale) / people) / Math.log(FILL));

// Hold back each city until it has room beside the bigger ones in its country. A city that is due to have a bigger one
// appear too near it waits for that one, so zooming in never takes a name away. `cities` are one country's, biggest first.
function spaceOut(cities) {
  const cells = new Map(), cell = (lon, lat) => Math.floor(lon) * 1000 + Math.floor(lat);
  cities.forEach((city, i) => {
    const [lon, lat] = city.at, squash = Math.cos(lat * DEG);
    const reach = Math.max(...APART) * (1 + ROOMY) / city.from / DEG; // degrees within which another could matter
    const wide = reach / Math.max(0.05, squash);
    const check = (other) => {
      const east = Math.abs(((other.at[0] - lon + 540) % 360) - 180) * squash * DEG, north = (other.at[1] - lat) * DEG;
      const apart = Math.max(1e-7, Math.hypot(east / APART[0], north / APART[1])); // at a scale of 1
      if (apart * Math.max(city.from, other.from) >= 1 + ROOMY) return;
      const enough = (scale) => apart * scale >= roomFor(city.weight, scale);
      if (enough(Math.max(city.from, other.from))) return;
      let low = Math.max(city.from, other.from), high = Math.max(low, 1 / apart) * (1 + ROOMY);
      for (let n = 0; n < 12; n++) { const mid = Math.sqrt(low * high); if (enough(mid)) high = mid; else low = mid; }
      city.from = high;
    };
    if ((2 * wide + 1) * (2 * reach + 1) > i) for (let j = 0; j < i; j++) check(cities[j]);
    else {
      for (let x = Math.floor(lon - wide); x <= lon + wide; x++) {
        for (let y = Math.floor(lat - reach); y <= lat + reach; y++) for (const other of cells.get(x * 1000 + y) ?? []) check(other);
      }
    }
    const key = cell(lon, lat);
    if (cells.has(key)) cells.get(key).push(city); else cells.set(key, [city]);
  });
}

// The cities of data/cities.json (see tools/build_cities.py) in one list, each with `from`, the least scale at
// which it can show. The city that leads a metro area stands for all of it from far off. Closer in, the
// others appear and its label is left standing for the city alone.
export function listCities(data, places) {
  const all = [];
  for (const [place, cities] of Object.entries(data)) {
    const first = all.length;
    const add = ([name, lon, lat, people], weight, from) => {
      // A city state needs only one label until there is room for two.
      if (name === place) from = Math.max(from, 60 / (places[place].radius * DEG));
      all.push({ name, place, at: [lon, lat], people, weight, from });
    };
    for (const city of cities) {
      const [,,, people, metro = people, radius, members = []] = city;
      add(city, metro, scaleFor(FILL * metro));
      const split = SPLIT_PX / (radius / EARTH_KM);
      for (const m of members) add(m, m[3], Math.max(split, scaleFor(FILL * m[3])));
    }
    spaceOut(all.slice(first).sort((a, b) => b.weight - a.weight));
  }
  all.sort((a, b) => b.weight - a.weight).forEach((c, i) => { c.rank = i; });
  return all.sort((a, b) => a.from - b.from);
}

export class CityLabels {
  constructor(data, places, layer) {
    this.layer = layer;
    this.cities = listCities(data, places);
    this.at = new Float32Array(this.cities.length * 3);
    this.cities.forEach((c, i) => toVector(...c.at).toArray(this.at, 3 * i));
    this.main = new Map(); // place -> its biggest city
    for (const c of this.cities) if (!(c.weight <= this.main.get(c.place)?.weight)) this.main.set(c.place, c);
    this.shown = new Map(); // city -> { el, side }
    this.ruler = document.createElement("canvas").getContext("2d");
    this.face = getComputedStyle(layer).fontFamily;
  }

  #width(city) {
    if (!city.width) {
      this.ruler.font = `12px ${this.face}`;
      city.width = this.ruler.measureText(city.name).width + 4;
    }
    return city.width;
  }

  // How far to move the label of a country, `w` by `h` pixels (and 3 of margin at each side) with its middle at `xy`,
  // to leave room for the country's biggest city.
  makeRoom(place, xy, w, h, scale, project) {
    const city = this.main.get(place);
    if (!city || city.from > scale || city.name === place) return 0;
    const at = project(toVector(...city.at));
    if (!at || Math.abs(at[0] - xy[0]) > w / 2 + 3 + DOT) return 0;
    const room = (h + HEIGHT) / 2 + 1, dy = xy[1] - at[1];
    return Math.abs(dy) < room ? (dy < 0 ? -room : room) - dy : 0;
  }

  // Label the cities in view. `scale` is in pixels per radian, `center` the point of the earth in mid-view, `reach` the
  // cosine of the angle from there to the edge of the view, and `taken` the boxes other labels fill.
  update({ scale, center, reach, size, project, inPlace, dots, taken, isNight }) {
    let count = 0, past = this.cities.length;
    while (count < past) { // cities showing at this scale come first in the list
      const mid = (count + past) >> 1;
      if (this.cities[mid].from <= scale) count = mid + 1; else past = mid;
    }
    const near = [];
    for (let i = 0, k = 0; i < count; i++, k += 3) {
      if (this.at[k] * center.x + this.at[k + 1] * center.y + this.at[k + 2] * center.z < reach) continue;
      if (inPlace(this.cities[i].place)) near.push(i);
    }
    near.sort((a, b) => this.cities[a].rank - this.cities[b].rank);

    const shown = new Map(), spots = [];
    for (const i of near) {
      const city = this.cities[i];
      const v = center.clone().fromArray(this.at, 3 * i);
      const xy = project(v);
      // Go a little past the edges, so that a big city leaving the view doesn't let its neighbours pop up.
      if (!xy || xy.some((p, axis) => p < -APART[axis] || p > size[axis] + APART[axis])) continue;
      const room = roomFor(city.weight, scale);
      // spaceOut has seen to cities in the same country. Neighbours aren't always both showing.
      if (spots.some((s) => s[2] !== city.place && Math.hypot((s[0] - xy[0]) / APART[0], (s[1] - xy[1]) / APART[1]) < room)) continue;
      const clear = (box) => !taken.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1]);
      const dot = [xy[0] - DOT, xy[1] - DOT, xy[0] + DOT, xy[1] + DOT];
      if (dots && !clear(dot)) continue;
      const w = this.#width(city);
      const before = this.shown.get(city);
      const box = (side) => {
        const [fx, fy, dx, dy] = SIDES[side];
        const x = xy[0] + fx * w + dx, y = xy[1] + fy * HEIGHT + dy;
        return [x - w / 2, y - HEIGHT / 2, x + w / 2, y + HEIGHT / 2];
      };
      const sides = dots ? ["right", "left", "above", "below"] : ["on"];
      // Stay on the same side while there is room, so labels don't hop about as the map moves.
      if (sides.includes(before?.side)) sides.unshift(before.side);
      const side = sides.find((s) => clear(box(s)));
      if (!side) continue;
      taken.push(box(side));
      if (dots) taken.push(dot);
      const el = before?.el ?? this.#element(city);
      el.dataset.side = side;
      el.classList.toggle("night", isNight(v));
      el.style.transform = `translate(${xy[0].toFixed(1)}px, ${xy[1].toFixed(1)}px)`;
      shown.set(city, { el, side });
      spots.push([...xy, city.place]);
    }
    for (const [city, { el }] of this.shown) if (!shown.has(city)) el.remove();
    this.shown = shown;
  }

  #element(city) {
    const el = document.createElement("div");
    el.className = "label city";
    el.innerHTML = "<i></i><span></span>";
    el.lastChild.textContent = city.name;
    this.layer.append(el);
    return el;
  }

  clear() {
    for (const { el } of this.shown.values()) el.remove();
    this.shown.clear();
  }
}

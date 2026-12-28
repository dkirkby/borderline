"""Build the two-level list of cities, web/data/cities.json: metro areas and the cities that make them up.

  {place: [[name, lon, lat, population], ...
           [name, lon, lat, population, metro population, metro radius in km, [[name, lon, lat, population], ...]], ...]}

Every entry is a city. One with seven fields also stands for the metro area round it. Its own city is
not repeated among the members.

Cities and their populations come from GeoNames, and metro populations from Natural Earth. Neither says which
cities make up a metro area, so this works it out: a city joins a bigger one that is close enough for the
bigger one's size, if the night lights between them are unbroken.

Run tools/download_lights.sh and tools/build_data.py first, then:  .venv/bin/python tools/build_cities.py
Needs in data/raw/cities:
  cities5000.txt, from https://download.geonames.org/export/dump/cities5000.zip
  ne_10m_populated_places_simple.geojson, from https://github.com/nvkelso/natural-earth-vector
"""
import collections, json, math, re, unicodedata
import numpy as np
import rasterio, rasterio.enums
import shapely
from build_data import RAW, OUT, build_places, polys, xyz
from cities import NOT_CITIES, CITIES_TOO, PLAIN, SOFT_SIGNS, RENAME, DROP, NUMBERED, DISTRICTS, DISTRICT_TOWN, PEOPLE, SAME

LEAST = 5000            # people in the smallest city listed. Capitals are always listed
KM = 6371.0088
REACH_KM = 23           # how far a metro area of a million people stretches, growing as population ** 0.4 ...
MOST_KM = 70            # ... up to this
CORE = 0.75             # within this fraction of the reach, cities join whether or not the lights do
LEAST_METRO = 100000    # people in the smallest metro area
LIT = 40                # brightness (0 to 255) of built-up land at night
DARK_KM = 8             # longest dark stretch that still counts as unbroken
LIGHTS = 4              # shrink the night lights by this, to about 2 km a pixel


def fold(s):
    return "".join(c for c in unicodedata.normalize("NFKD", s.lower()) if c.isalnum())


def tidy(name, country):
    if (country, name) in RENAME:
        return RENAME[country, name]
    if country == "KR":
        name = re.sub(r"-(si|gun|eup|dong)$", "", name)
    if country == "CN":
        name = name.removesuffix(" Chengguanzhen")  # "the county's main town"
    if country == "JP":
        name = name.removesuffix("-shi")
    if country in PLAIN:
        name = "".join(c for c in unicodedata.normalize("NFD", name) if not unicodedata.combining(c))
        name = re.sub("[‘ʻʿʾ`]", "", name).replace("ʼ", "’").replace("'", "’")
    if country in SOFT_SIGNS:
        name = name.replace("’", "")
    return unicodedata.normalize("NFC", name)


def load_cities():
    """GeoNames cities, biggest first."""
    out = []
    special = DROP | DISTRICTS | PEOPLE.keys()
    for line in open(RAW / "cities/cities5000.txt", encoding="utf8"):
        f = line.rstrip("\n").split("\t")
        name, code, country, people = f[1], f[7], f[8], int(f[14])
        capital = code == "PPLC"
        if (code in NOT_CITIES and int(f[0]) not in CITIES_TOO) or (people < LEAST and not capital):
            continue
        shown = tidy(name, country)
        keys = {(country, name), (country, shown)}
        special -= keys
        if keys & DROP or re.match(NUMBERED, name):
            continue
        if keys & DISTRICTS:
            people = min(people, DISTRICT_TOWN)
        for k in keys & PEOPLE.keys():
            people = PEOPLE[k]
        out.append({"name": shown, "at": (float(f[5]), float(f[4])), "people": people, "country": country, "capital": capital,
                    "town": bool(keys & DISTRICTS),
                    "folded": {fold(name), fold(shown), *map(fold, f[3].split(","))}})
    assert not special, f"in cities.py but not in GeoNames: {special}"
    out.sort(key=lambda c: -c["people"])
    return out


class Near:
    """Finds points close to another on the sphere."""
    def __init__(self, at):
        self.v = xyz(np.array(at))
        self.tree = shapely.STRtree(shapely.points(at))

    def __call__(self, at, km):
        lat = math.degrees(km / KM)
        lon = lat / max(0.05, math.cos(math.radians(at[1])))
        i = self.tree.query(shapely.box(at[0] - lon, at[1] - lat, at[0] + lon, at[1] + lat))
        d = np.linalg.norm(self.v[i] - xyz(np.array([at]))[0], axis=1) * KM
        order = np.argsort(d)
        return [(int(i[k]), float(d[k])) for k in order if d[k] <= km]


def drop_repeats(cities):
    """Some cities are listed twice, a few kilometres apart."""
    near = Near([c["at"] for c in cities])
    gone = set()
    for i, c in enumerate(cities):
        if i not in gone:
            gone |= {j for j, _ in near(c["at"], 12) if j > i and fold(cities[j]["name"]) == fold(c["name"])}
    return [c for i, c in enumerate(cities) if i not in gone]


def place_cities(cities):
    """Which of the game's places each city is in, by the game's own borders."""
    geo, _ = build_places()
    owner, shapes = zip(*((n, p) for n, g in geo.items() for p in polys(g)))
    tree = shapely.STRtree(shapes)
    pts = shapely.points([c["at"] for c in cities])
    inside = collections.defaultdict(set)
    for i, j in tree.query(pts, predicate="intersects").T:
        inside[i].add(owner[j])
    votes = collections.defaultdict(collections.Counter)
    for i, names in inside.items():
        for n in names:
            votes[cities[i]["country"]][n] += 1
    lost = []
    for i, c in enumerate(cities):
        # A city on a border or a waterfront can fall just outside its own country's outline.
        close = {owner[j]: float(shapes[j].distance(pts[i])) for j in tree.query(pts[i], predicate="dwithin", distance=0.05)}
        # Then it goes to whichever nearby place has most of that country's cities, or else the nearest.
        usual = votes[c["country"]]
        c["place"] = c["name"] if c["name"] in close else min(close, key=lambda n: (-usual[n], close[n]), default=None)
        if not c["place"]:
            lost.append((c["name"], c["country"], c["people"]))
    print("in no place:", lost)
    return [c for c in cities if c["place"]]


def metro_populations(cities):
    """Natural Earth's population for the whole metro area, for each city it lists."""
    near = Near([c["at"] for c in cities])
    rows = [f["properties"] for f in json.load(open(RAW / "cities/ne_10m_populated_places_simple.geojson"))["features"]]
    for p in sorted(rows, key=lambda p: -p["pop_max"]):
        found = [i for i, _ in near((p["longitude"], p["latitude"]), 25) if fold(SAME.get(p["name"], p["name"])) in cities[i]["folded"]]
        if found and not cities[min(found)]["town"]:
            c = cities[min(found)]
            c["metro"] = max(c.get("metro", 0), p["pop_max"])
    for c in cities:
        # For China, GeoNames often gives everyone in a district the size of a small country.
        if c["country"] == "CN" and c["people"] > 200000:
            c["people"] = min(c["people"], c.get("metro") or 400000)
        c["weight"] = max(c["people"], c.get("metro", 0))


def night_lights():
    size = 21600 // LIGHTS
    a = np.zeros((2 * size, 4 * size), np.uint8)
    for col, letter in enumerate("ABCD"):
        for row in (0, 1):
            with rasterio.open(RAW / f"blackmarble/{letter}{row + 1}.tif") as d:
                a[row * size:(row + 1) * size, col * size:(col + 1) * size] = d.read(
                    1, out_shape=(size, size), resampling=rasterio.enums.Resampling.average)
    return a


def lit_between(lights, a, b, km):
    n = max(2, math.ceil(km / 0.7))
    t = np.linspace(0, 1, n)
    x = ((a[0] + (b[0] - a[0]) * t + 180) / 360 * lights.shape[1]).astype(int) % lights.shape[1]
    y = np.clip(((90 - a[1] - (b[1] - a[1]) * t) / 180 * lights.shape[0]).astype(int), 0, lights.shape[0] - 1)
    dark = run = 0
    for lit in lights[y, x] >= LIT:
        run = 0 if lit else run + 1
        dark = max(dark, run)
    return dark * km / n <= DARK_KM


def group(cities, lights):
    """Give each member of a metro area the index of the city that leads it."""
    order = sorted(range(len(cities)), key=lambda i: -cities[i]["weight"])
    near = Near([c["at"] for c in cities])
    reaches = [min(MOST_KM, REACH_KM * (c["weight"] / 1e6) ** 0.4) for c in cities]
    taken = {}
    for i in order:
        c, reach = cities[i], reaches[i]
        if i in taken or c["weight"] < LEAST_METRO:
            continue
        todo = []
        for j, km in near(c["at"], reach):
            d = cities[j]
            if j == i or j in taken or d["place"] != c["place"] or d["weight"] > c["weight"]:
                continue
            if d["capital"] and d["name"] != "New Delhi":
                continue
            # A big city towards the edge stands on its own: Kyoto is not a part of Osaka.
            if km > 0.55 * reach and d["people"] > max(500000, 0.1 * c["weight"]):
                continue
            todo.append((j, km))
        if not todo:
            continue
        # Work outwards, so that a chain of towns along a valley or round a bay counts as joined.
        taken[i] = i
        for j, km in todo:
            d = cities[j]
            if km <= CORE * reach or any(lit_between(lights, d["at"], cities[k]["at"], gap)
                                         for k, gap in near(d["at"], 25) if taken.get(k) == i):
                taken[j] = i
    # A city between two metro areas belongs to the one it is deeper inside: Schiedam to Rotterdam, not The Hague.
    leaders = [i for i in taken if taken[i] == i]
    near = Near([cities[i]["at"] for i in leaders])
    for j in [j for j in taken if taken[j] != j]:
        depth = {leaders[k]: km / reaches[leaders[k]] for k, km in near(cities[j]["at"], MOST_KM)
                 if cities[leaders[k]]["place"] == cities[j]["place"]}
        taken[j] = min(depth, key=depth.get)
    return taken


def main():
    cities = drop_repeats(load_cities())
    print(len(cities), "cities")
    cities = place_cities(cities)
    metro_populations(cities)
    leader = group(cities, night_lights())
    members = collections.defaultdict(list)
    for j, i in leader.items():
        if i != j:
            members[i].append(j)
    near = lambda a, b: float(np.linalg.norm(np.subtract(*xyz(np.array([a["at"], b["at"]])))) * KM)
    out = collections.defaultdict(list)
    row = lambda c: [c["name"], round(c["at"][0], 3), round(c["at"][1], 3), c["people"]]
    for i, c in enumerate(cities):
        if leader.get(i, i) != i:
            continue
        r = row(c)
        if members.get(i):
            each = sorted((cities[j] for j in members[i]), key=lambda d: -d["people"])
            total = c.get("metro") or c["people"] + sum(d["people"] for d in each)
            spread = float(np.quantile([near(c, d) for d in each], 0.8))
            r += [max(total, c["people"]), round(spread, 1), [row(d) for d in each]]
        elif c["weight"] > c["people"]:
            r += [c["weight"], 0, []]
        out[c["place"]].append((c["weight"], r))
    out = {n: [r for _, r in sorted(rs, key=lambda x: -x[0])] for n, rs in sorted(out.items())}
    (OUT / "cities.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    print("metro areas:", len(members), " cities in them:", sum(map(len, members.values())),
          " size:", (OUT / "cities.json").stat().st_size)


if __name__ == "__main__":
    main()

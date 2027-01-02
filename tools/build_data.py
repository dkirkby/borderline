"""Turn the Natural Earth 1:10m layers into the two files the game loads.

  web/data/world.json   places, waters, land borders
  web/data/shapes.json  simplified country outlines, coast points, which edges are coast, and the
                        hulls of scattered island groups, for drawing

Run:  .venv/bin/python tools/build_data.py  and then tools/build_ferries.py
"""
import collections, json, math, pathlib
import numpy as np
import shapely, shapely.affinity
from shapely.geometry import shape, Point, MultiPolygon
from shapely.ops import unary_union
from places import MERGE, DROP, RENAME, ALIASES, NOT_TARGETS, EXTRA_TARGETS, EXTRA_BORDERS, COLORS
from waters import RENAME as WATER_NAMES, GROUPS, PARTS, ALIASES as WATER_ALIASES, NOT_COASTS

ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW, OUT = ROOT / "data/raw", ROOT / "web/data"
EARTH_KM = 6371.0088
SIMPLIFY_DEG = 0.012     # outline simplification tolerance
COAST_TOL_DEG = 0.03     # how close a coast must be to a water polygon to count
MIN_MOUTH_KM = 3.0       # an inlet narrower than this gets no waterlines, if the place has another coast
MIN_COAST_KM = 2.0       # ignore incidental contact shorter than this
BORDER_TOL_DEG = 1e-6
HULL_LAND_KM2 = 30000    # island groups with no more land than this ...
HULL_LAND_SHARE = 0.2    # ... which is at most this much of their convex hull, have the hull tinted


def load(name):
    return json.load(open(RAW / f"{name}.geojson"))["features"]


def xyz(ll):
    lon, lat = np.radians(ll[:, 0]), np.radians(ll[:, 1])
    return np.c_[np.cos(lat) * np.cos(lon), np.cos(lat) * np.sin(lon), np.sin(lat)]


def lonlat(v):
    v = v / np.linalg.norm(v)
    return [round(math.degrees(math.atan2(v[1], v[0])), 3), round(math.degrees(math.asin(v[2])), 3)]


def polys(g):
    return [p for p in getattr(g, "geoms", [g]) if p.geom_type == "Polygon" and not p.is_empty]


# ---------------------------------------------------------------- places
def middle(g):
    """Where to put a name: the point nearest the centre of the biggest piece that is not close to its edge."""
    big = max(polys(g), key=lambda p: p.area)
    k = math.cos(math.radians(big.centroid.y))  # so that a degree is as wide as it is high
    flat = shapely.affinity.scale(big, k, 1, origin=(0, 0))
    widest = shapely.maximum_inscribed_circle(flat, 0.01).length
    roomy = flat.buffer(-0.6 * widest)
    spot = flat.centroid if roomy.contains(flat.centroid) else shapely.shortest_line(roomy, flat.centroid).interpolate(0)
    return spot.x / k, spot.y


def build_places():
    """-> {name: shape}, {name: Natural Earth's properties}"""
    parts, units = collections.defaultdict(list), collections.defaultdict(list)
    for f in load("ne_10m_admin_0_map_units"):
        p = f["properties"]
        unit = p["GEOUNIT"]
        if unit in DROP:
            continue
        name = MERGE.get(unit, RENAME.get(unit, unit))
        parts[name].append(shapely.make_valid(shape(f["geometry"])))
        units[name].append((unit == name, parts[name][-1].area, len(units[name]), p))
    geo = {n: unary_union(g) for n, g in parts.items()}

    # Crimea: Natural Earth draws de facto control; follow the UN position instead.
    russia = polys(geo["Russia"])
    crimea = [p for p in russia if p.contains(Point(34.0, 45.2))]
    assert len(crimea) == 1 and crimea[0].area < 5, "Crimea is not a separate polygon"
    geo["Russia"] = MultiPolygon([p for p in russia if p is not crimea[0]])
    geo["Ukraine"] = unary_union([geo["Ukraine"], crimea[0]])

    # Western Sahara: Natural Earth gives Morocco everything it controls. Follow the territory's own northern border
    # instead, a line due west to the sea from the corner that Algeria, Morocco and Western Sahara share.
    corner = shapely.get_coordinates(shapely.intersection_all([geo[n] for n in ("Algeria", "Morocco", "Western Sahara")]))
    assert len(corner) == 1 and 27.6 < corner[0][1] < 27.7, "Algeria, Morocco and Western Sahara do not meet at one point"
    south = shapely.intersection(geo["Morocco"], shapely.box(-180, -90, 180, corner[0][1]))
    geo["Western Sahara"] = unary_union([geo["Western Sahara"], south])
    geo["Morocco"] = shapely.difference(geo["Morocco"], south)

    # Kaliningrad Oblast: part of Russia, but cut off from the rest, so it is a place of its own here.
    russia = polys(geo["Russia"])
    apart = [p for p in russia if p.contains(Point(20.5, 54.7))]
    assert len(apart) == 1 and apart[0].area < 3, "Kaliningrad is not a separate polygon"
    geo["Russia"] = MultiPolygon([p for p in russia if p is not apart[0]])
    geo["Kaliningrad Oblast"] = MultiPolygon(apart)

    geo = {n: MultiPolygon(polys(g)) for n, g in geo.items()}
    # A place made of several units takes after the one with its name, or else the biggest. If that is
    # not nearly all of it, the unit's own label would be off to one side.
    info = {}
    for n, us in units.items():
        _, area, _, p = max(us)
        info[n] = p if area > 0.9 * sum(u[1] for u in us) else {**p, **dict(zip(("LABEL_X", "LABEL_Y"), middle(geo[n])))}
    info["Kaliningrad Oblast"] = {**info["Russia"], **dict(zip(("LABEL_X", "LABEL_Y"), middle(geo["Kaliningrad Oblast"])))}
    names, shapes = list(geo), list(geo.values())
    for i, j in shapely.STRtree(shapes).query(shapes, predicate="intersects").T:
        overlap = shapely.intersection(shapes[i], shapes[j]).area if i < j else 0
        assert overlap < 1e-6, f"{names[i]} and {names[j]} overlap by {overlap} square degrees"
    return dict(sorted(geo.items())), info


def land_borders(names, geo):
    tree = shapely.STRtree(geo)
    adj = {n: [] for n in names}
    lengths = {}
    for i, g in enumerate(geo):
        for j in tree.query(g, predicate="intersects"):
            if j <= i:
                continue
            shared = shapely.intersection(g.boundary, geo[j].boundary)
            if shared.length > 1e-4:
                adj[names[i]].append(names[j])
                adj[names[j]].append(names[i])
                lengths[names[i], names[j]] = shared.length
    for a, b in EXTRA_BORDERS:
        assert b not in adj[a], f"{a}-{b} is already in the data"
        adj[a].append(b)
        adj[b].append(a)
    return adj, lengths


# ---------------------------------------------------------------- waters
def build_waters():
    """Natural Earth's marine areas -> {name: shape}, and {name: the bigger water it is part of}."""
    pieces, unnamed = collections.defaultdict(list), []
    for f in load("ne_10m_geography_marine_polys"):
        p = f["properties"]
        g = shapely.make_valid(shape(f["geometry"]))
        if p["name"]:
            pieces[WATER_NAMES.get(p["name"], p["name_en"] or p["name"])].append(g)
        else:
            unnamed.append(g)

    def shared_edges(g, names, shapes, tree):
        score = collections.Counter()
        for j in tree.query(g, predicate="intersects"):
            score[names[j]] += shapely.intersection(g, shapes[j].buffer(1e-4)).length
        return score

    # A few slivers have no name to type, so they go with the named water they adjoin most.
    names = [n for n, gs in pieces.items() for _ in gs]
    shapes = [g for gs in pieces.values() for g in gs]
    tree = shapely.STRtree(shapes)
    for g in unnamed:
        score = shared_edges(g, names, shapes, tree)
        if score:
            pieces[score.most_common(1)[0][0]].append(g)
    waters = {n: unary_union(gs) for n, gs in sorted(pieces.items())}

    within = {c: p for p, cs in PARTS.items() for c in cs}
    for n in [*within, *(m for g in GROUPS.values() for m in g["members"]), *(p for p in PARTS if p not in GROUPS), *WATER_ALIASES]:
        assert n in waters, f"no marine area called {n!r}"
    placed = set(within) | {p for p in PARTS} | {m for g in GROUPS.values() for m in g["members"]}
    names, shapes = list(waters), list(waters.values())
    tree = shapely.STRtree(shapes)
    todo = {n: shared_edges(waters[n], names, shapes, tree) for n in names if n not in placed}
    while todo:
        found = {}
        for n, score in todo.items():
            near = [(v, m) for m, v in score.items() if m in placed]
            if near:
                found[n] = max(near)[1]
        if not found:
            break
        for n, parent in found.items():
            within[n] = parent
            placed.add(n)
            del todo[n]
    print("no bigger water:", sorted(todo))
    return waters, within


def coast_points(names, geo, step):
    """Densified boundary points of each place that are not on a land border."""
    tree = shapely.STRtree(geo)
    out = {}
    for i, g in enumerate(geo):
        line = g.boundary
        others = [geo[j].boundary for j in tree.query(g, predicate="intersects") if j != i]
        if others:
            line = shapely.difference(line, unary_union(others).buffer(BORDER_TOL_DEG))
        pts = shapely.get_coordinates(shapely.segmentize(line, step)) if not line.is_empty else np.zeros((0, 2))
        # The antimeridian and the pole are cuts in the data, not coastline.
        keep = (np.abs(pts[:, 0]) < 179.9999) & (pts[:, 1] > -89.9)
        out[names[i]] = pts[keep]
    return out


def thin(pts, cell):
    if len(pts) == 0:
        return pts
    v = xyz(pts)
    _, idx = np.unique(np.round(v / cell).astype(int), axis=0, return_index=True)
    return pts[np.sort(idx)]


def water_label(coast, water, all_land_tree):
    """A spot a little offshore, as far from any land as nearby water allows."""
    v = xyz(coast)
    mid = v.mean(axis=0)
    mid /= np.linalg.norm(mid)
    # anchor on the real coast point nearest the middle of this coast
    anchor = coast[(v @ mid).argmax()]
    best, spot = -1, None
    k = max(0.15, math.cos(math.radians(anchor[1])))
    for r in np.linspace(0.2, 4.0, 14):
        for th in np.linspace(0, 2 * np.pi, 28, endpoint=False):
            q = (anchor[0] + r * math.cos(th) / k, anchor[1] + r * math.sin(th))
            if not (-180 < q[0] < 180 and -90 < q[1] < 90):
                continue
            pt = Point(q)
            if not shapely.contains(water, pt):
                continue
            _, d = all_land_tree.query_nearest(pt, return_distance=True, all_matches=False)
            score = min(float(d[0]), 1.5) - 0.12 * r
            if score > best:
                best, spot = score, q
    return [round(float(c), 3) for c in (spot if spot else anchor)]


def water_middle(g):
    """Where to put a water's name, and roughly how big it is as a radius in degrees."""
    edge = shapely.get_coordinates(shapely.segmentize(g.boundary, 0.25))
    edge = edge[(np.abs(edge[:, 0]) < 179.99) & (np.abs(edge[:, 1]) < 89.9)]  # cuts in the data, not edges
    best, spot, area = -1, None, 0
    for p in polys(g):
        minx, miny, maxx, maxy = p.bounds
        x, y = np.meshgrid(np.linspace(minx, maxx, 82)[1:-1], np.linspace(miny, maxy, 82)[1:-1])
        x, y = x.ravel(), y.ravel()
        inside = shapely.contains_xy(p, x, y)
        area += (np.cos(np.radians(y[inside])).sum() / len(x)) * (maxx - minx) * (maxy - miny)
        pts = np.c_[x, y][inside]
        pts = np.vstack([pts, shapely.get_coordinates(p.representative_point())])
        reach = np.array([(xyz(pts[k:k + 500]) @ xyz(edge).T).max(axis=1) for k in range(0, len(pts), 500)], dtype=object)
        reach = np.arccos(np.clip(np.concatenate(reach).astype(float), -1, 1))
        if reach.max() > best:
            best, spot = reach.max(), pts[reach.argmax()]
    size = math.sqrt(area / math.pi)
    minx, miny, maxx, maxy = g.bounds
    if maxx - minx > 180:  # crosses the antimeridian, so take the bigger side
        minx, miny, maxx, maxy = max(polys(g), key=lambda p: p.area).bounds
    extent = math.hypot((maxx - minx) * math.cos(math.radians((miny + maxy) / 2)), maxy - miny) / 2
    if size < extent / 10:  # Natural Earth draws a few straits as slivers, so their middle says more than their area
        spot = ((minx + maxx) / 2, (miny + maxy) / 2)
    return [round(float(c), 3) for c in spot], round(max(size, extent / 2), 3)


def divides(waters):
    """Lines where two waters meet, as open delta-coded lines."""
    shapes = list(waters.values())
    tree = shapely.STRtree(shapes)
    lines = []
    for i, g in enumerate(shapes):
        for j in tree.query(g, predicate="intersects"):
            if j > i:
                shared = shapely.intersection(g.boundary, shapes[j].boundary)
                lines += [s for s in getattr(shared, "geoms", [shared]) if s.geom_type == "LineString"]
    merged = shapely.line_merge(shapely.MultiLineString(lines)).simplify(SIMPLIFY_DEG)
    out = []
    for line in getattr(merged, "geoms", [merged]):
        q = np.round(np.asarray(line.coords) * 1e4).astype(int)
        out.append(np.vstack([q[:1], np.diff(q, axis=0)]).ravel().tolist())
    return out


def frame(g):
    """Centre and angular radius of a cap round the main landmass(es)."""
    ps = polys(g)
    area = [p.area * math.cos(math.radians(p.centroid.y)) for p in ps]
    main = [p for p, a in zip(ps, area) if a >= 0.25 * max(area)]
    if sum(area) < 0.5:  # scattered islands: frame the group round the largest one
        big = ps[int(np.argmax(area))]
        main = [p for p in main if p.distance(big) < 1.5]
    v = xyz(np.vstack([np.asarray(p.exterior.coords) for p in main]))
    c = v.mean(axis=0)
    c /= np.linalg.norm(c)
    for i in range(400):  # walk towards the farthest point (Badoiu-Clarkson)
        far = v[(v @ c).argmin()]
        c = c + (far - c) / (i + 2)
        c /= np.linalg.norm(c)
    return lonlat(c), round(math.degrees(math.acos(min(1, (v @ c).min()))), 3)


def hulls(geo, adj):
    """The convex hull of each group of islands that is mostly water -> {place: [polygon, ...]}, cut at the antimeridian.

    Those are places with no land border, little land and a hull that is nearly all sea, without anyone else's land in it.
    """
    out = {}
    for n, g in geo.items():
        ps = polys(g)
        v = [xyz(np.asarray(p.exterior.coords)) for p in ps]
        c = np.concatenate(v).mean(axis=0)
        c /= np.linalg.norm(c)
        if adj[n] or len(ps) < 2 or (np.concatenate(v) @ c).min() < 0.5:
            continue
        east = np.cross([0, 0, 1], c)
        east /= np.linalg.norm(east)
        north = np.cross(c, east)
        # Great circles are straight seen from the centre of the earth, and areas are true in the other projection.
        straight = lambda v: np.c_[v @ east, v @ north] / (v @ c)[:, None]
        area = lambda v: shapely.Polygon(np.c_[v @ east, v @ north] * np.sqrt(2 / (1 + v @ c))[:, None] * EARTH_KM).area
        hull = shapely.MultiPoint(straight(np.concatenate(v))).convex_hull
        edge = np.asarray(hull.segmentize(0.01).exterior.coords)
        edge = c + edge[:, :1] * east + edge[:, 1:] * north
        edge /= np.linalg.norm(edge, axis=1)[:, None]
        land = sum(map(area, v))
        if land > HULL_LAND_KM2 or land > HULL_LAND_SHARE * area(edge):
            continue
        ll = np.degrees(np.c_[np.arctan2(edge[:, 1], edge[:, 0]), np.arcsin(edge[:, 2])])
        whole = shapely.Polygon(np.c_[np.degrees(np.unwrap(np.radians(ll[:, 0]))), ll[:, 1]])
        world = shapely.box(-180, -90, 180, 90)
        parts = [q for d in (-360, 0, 360) for q in polys(shapely.intersection(shapely.affinity.translate(whole, d), world)) if q.area > 1e-9]
        inside = {m for m, other in geo.items() if m != n for q in parts if shapely.intersection(q, other).area > 1e-4 * whole.area}
        if inside:
            print("hull of", n, "left out, because it holds", inside)
            continue
        out[n] = [[encode(q.exterior)] for q in parts]
    print(len(out), "hulls:", ", ".join(out))
    return out


def encode(ring):
    """Closed ring -> flat delta-coded integers at 1e-4 degree."""
    q = np.round(np.asarray(ring.coords)[:-1] * 1e4).astype(int)
    q = q[np.r_[True, np.any(np.diff(q, axis=0) != 0, axis=1)]]
    if len(q) < 3:
        return None
    return np.vstack([q[:1], np.diff(q, axis=0)]).ravel().tolist()



def shores(outlines, coasts):
    """Which edges of each outline are coast -> {place: one list per ring}. A list gives lengths of
    runs of edges, land first: [] is all land, [0] all coast, [12, 30] land, coast, then land again."""
    owners, rings = collections.Counter(), {}
    for n, shape_ in outlines.items():
        rings[n] = [(k, np.array(r).reshape(-1, 2).cumsum(axis=0)) for p in shape_ for k, r in enumerate(p)]
        for _, pts in rings[n]:
            for a, b in zip(map(tuple, pts), map(tuple, np.roll(pts, -1, axis=0))):
                if a != b:
                    owners[min(a, b), max(a, b)] += 1
    points = collections.defaultdict(list)
    for places in coasts.values():
        for n, c in places.items():
            points[n].append(np.array(c).reshape(-1, 2) / 100)
    out, dropped = {}, []
    for n, each in rings.items():
        sea = shapely.MultiPoint(np.concatenate(points[n])) if points[n] else None
        out[n] = []
        for hole, pts in each:
            ends = np.roll(pts, -1, axis=0)
            # Neighbours share their border point for point, so an edge with one owner is coast ...
            wet = np.array([a != b and owners[min(a, b), max(a, b)] == 1 for a, b in zip(map(tuple, pts), map(tuple, ends))])
            if wet.any() and not wet.all():
                start = int(np.argmin(wet))
                order = np.roll(np.arange(len(wet)), -start)
                runs = [r for r in np.split(order, np.flatnonzero(np.diff(wet[order])) + 1) if wet[r[0]]]
                for r in runs:
                    path = np.vstack([pts[r], ends[r[-1]]]) / 1e4
                    mouth = float(np.linalg.norm(np.diff(xyz(path[[0, -1]]), axis=0))) * EARTH_KM
                    # ... unless it is a gap between two borders on land, or a river mouth.
                    if sea is None or shapely.distance(shapely.LineString(path), sea) > 0.06 or (mouth < MIN_MOUTH_KM and len(runs) > 1):
                        wet[r] = False
                        dropped.append((n, *np.round(path[len(path) // 2], 1).tolist()))
            elif wet.all() and hole: # small gaps in the border data, not lakes
                wet[:] = False
                dropped.append((n, "hole", *np.round(pts[0] / 1e4, 1).tolist()))
            runs = np.diff(np.flatnonzero(np.diff(np.r_[False, wet])) , prepend=-1).tolist()
            if runs:
                runs[0] = int(np.argmax(wet))
            out[n].append(runs)
    print("no waterlines at:", dropped)
    return out


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    geo, info = build_places()
    names, shapes = list(geo), list(geo.values())
    print(len(names), "places")
    adj, lengths = land_borders(names, shapes)
    waters, within = build_waters()

    fine = coast_points(names, shapes, 0.01)
    land_tree = shapely.STRtree([p for g in shapes for p in polys(g)])
    weak = []

    def contacts(w, wg):
        """Coast points of every place that touches the water shape `wg`."""
        shapely.prepare(wg)
        minx, miny, maxx, maxy = wg.bounds
        found = {}
        for n, pts in fine.items():
            if n in NOT_COASTS.get(w, ()):
                continue
            box = pts[(pts[:, 0] > minx - 1) & (pts[:, 0] < maxx + 1) & (pts[:, 1] > miny - 1) & (pts[:, 1] < maxy + 1)]
            if not len(box):
                continue
            hit = box[shapely.dwithin(wg, shapely.points(box), COAST_TOL_DEG)]
            if not len(hit):
                continue
            km = len(thin(hit, 1 / EARTH_KM))
            if km < MIN_COAST_KM and shapely.area(geo[n]) >= 0.01:
                weak.append((w, n, km))
                continue
            found[n] = hit
        return found

    touching = {w: contacts(w, wg) for w, wg in waters.items()}
    print("weak contacts:", weak)

    labels, coast_draw = {}, {}
    for w, places in touching.items():
        for n, pts in places.items():
            labels.setdefault(w, {})[n] = water_label(pts, waters[w], land_tree)
            coast_draw.setdefault(w, {})[n] = np.round(thin(pts, 12 / EARTH_KM) * 100).astype(int).ravel().tolist()
    waters_out = {}
    for w in waters:
        if touching[w]:
            label, radius = water_middle(waters[w])
            waters_out[w] = {"within": within.get(w), "aliases": WATER_ALIASES.get(w, []), "label": label, "radius": radius,
                             "at": labels[w]}
    print("waters nobody touches:", [w for w in waters if not touching[w]])

    simple = shapely.coverage_simplify(np.array(shapes, dtype=object), SIMPLIFY_DEG)
    outlines, places_out, nv = {}, {}, 0
    for n, s, g in zip(names, simple, shapes):
        rings = []
        src = polys(s)
        for p in src:
            enc = [encode(r) for r in [p.exterior, *p.interiors]]
            if enc[0]:
                rings.append([e for e in enc if e])
        assert rings, f"{n} vanished when simplified"
        nv += sum(len(e) // 2 for r in rings for e in r)
        outlines[n] = rings
        p = info[n]
        at, radius = frame(g)
        sovereign = (p["TYPE"] in ("Sovereign country", "Country", "Sovereignty", "Geo core") and p["ADMIN"] == p["SOVEREIGNT"])
        target = (sovereign or n in EXTRA_TARGETS) and n not in NOT_TARGETS
        big = max(polys(g), key=lambda q: q.area)
        label = Point(p["LABEL_X"], p["LABEL_Y"])
        if not g.contains(label):
            label = big.representative_point()
        places_out[n] = {"aliases": ALIASES.get(n, []), "borders": sorted(adj[n]), "at": at, "radius": radius,
                         "label": [round(label.x, 3), round(label.y, 3)], "color": COLORS.get(n, p["MAPCOLOR7"]), "target": bool(target)}
    print(nv, "outline vertices")
    dump = lambda name, d: (OUT / name).write_text(json.dumps(d, ensure_ascii=False, separators=(",", ":")))
    dump("world.json", {"earthKm": EARTH_KM, "places": places_out, "waters": waters_out, "groups": GROUPS})
    dump("shapes.json", {"outlines": outlines, "coasts": coast_draw, "shores": shores(outlines, coast_draw), "hulls": hulls(geo, adj), "divides": divides(waters)})
    for f in OUT.iterdir():
        print(f.name, f.stat().st_size)
    print("shortest borders:", sorted(((round(l, 4), *k) for k, l in lengths.items()))[:25])
    print("targets:", sum(p["target"] for p in places_out.values()), [n for n, p in places_out.items() if not p["target"]])
    print("same colour neighbours:", [(a, b) for a in names for b in adj[a] if a < b and places_out[a]["color"] == places_out[b]["color"]])


if __name__ == "__main__":
    main()

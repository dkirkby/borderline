"""Build web/data/sea.json, which Seafaring loads: ports, canals, which waters adjoin, their shapes, and sea lanes.

Each body of water gets a small network of lanes between its gates (points along its edges with other waters),
its ports and its middle. Lanes are great circles that keep off the land and stay in that water, bending round
capes. The game strings them together for whatever waters the player names, so a route never needs working out here.

Also writes web/data/adjoining.json, the waters next to each body of water, for Overland. Canals are left out.

Run after tools/build_data.py:  .venv/bin/python tools/build_sea.py
"""
import collections, json, math
import numpy as np
import shapely
from shapely.geometry import LineString, MultiLineString, Point
from shapely.ops import unary_union
from build_data import build_places, build_waters, polys, xyz, encode, OUT
from ports import PORTS, ALSO, CANALS, SLIVERS

# How far lanes try to keep off land, in degrees, best first. `BEND` is where they turn, `KEEP` what they must clear.
BEND, KEEP, COST = (0.22, 0.07, 0.02, 0.006), (0.13, 0.042, 0.012, 0.0), (1, 1.25, 1.8, 3)
BRIDGE = 0.1           # a gap in the lanes up to this wide, in degrees, can be crossed regardless of land
SPECK = 0.001          # islands under this many square degrees are ignored
NEAR_PORT = 0.03       # how close to a water a port's approach has to end
NEARBY = 0.6           # naming a water this close to a port is an understandable slip
LOOSE = {"North Atlantic Ocean": ["Sargasso Sea"]}  # lanes through the first may cut across the second


def arc(a, b, step=1.0):
    """Great circle between two lon/lat points, cut at the antimeridian."""
    (u, v) = xyz(np.array([a, b]))
    w = math.acos(max(-1, min(1, float(u @ v))))
    n = max(1, math.ceil(math.degrees(w) / step))
    if n == 1 and abs(a[0] - b[0]) < 180:
        return LineString([a, b])
    t = np.linspace(0, 1, n + 1)[:, None]
    p = (np.sin((1 - t) * w) * u + np.sin(t * w) * v) / math.sin(w)
    pts = np.c_[np.degrees(np.arctan2(p[:, 1], p[:, 0])), np.degrees(np.arcsin(np.clip(p[:, 2], -1, 1)))]
    pts[0], pts[-1] = a, b
    lines, line = [], [tuple(pts[0])]
    for p, q in zip(pts, pts[1:]):
        if abs(p[0] - q[0]) > 180:
            side = 180 if p[0] > 0 else -180
            far = q[0] + 2 * side
            lat = p[1] + (q[1] - p[1]) * ((side - p[0]) / (far - p[0]) if far != p[0] else 0)
            lines.append(line + [(side, lat)])
            line = [(-side, lat)]
        line.append(tuple(q))
    lines = [l for l in [*lines, line] if len(set(l)) > 1]
    return LineString(lines[0]) if len(lines) == 1 else MultiLineString(lines)


def parts(g, kind="LineString"):
    return [p for p in getattr(g, "geoms", [g]) if p.geom_type == kind and not p.is_empty]


def reflex(poly):
    """Corners that a taut string could bend round, each with the corners before and after it: x, y, x, y, x, y."""
    out = []
    for ring in [poly.exterior, *poly.interiors]:
        p = np.asarray(ring.coords)[:-1]
        inward = 1 if (ring.is_ccw == (ring is poly.exterior or ring.equals(poly.exterior))) else -1
        before, after = np.roll(p, 1, axis=0), np.roll(p, -1, axis=0)
        a, b = p - before, after - p
        out.append(np.c_[p, before, after][inward * (a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]) < 0])
    return np.vstack(out)


class Coasts:
    """Land grown by each clearance, and the water left over."""
    def __init__(self, geo):
        land = [p.simplify(0.004) for g in geo.values() for p in polys(g) if p.area > SPECK]
        self.land = {}
        for c in sorted({*BEND, *KEEP}):
            grown = [p.buffer(c, quad_segs=2) if c else p.buffer(0) for p in land]
            self.land[c] = polys(unary_union(grown))
            self.land[c] = (self.land[c], shapely.STRtree(self.land[c]))

    def off(self, region, c):
        ps, tree = self.land[c]
        near = [ps[i] for i in tree.query(region, predicate="intersects")]
        box = shapely.box(*region.bounds).buffer(1)
        return shapely.make_valid(region.difference(unary_union([p.intersection(box) for p in near]))) if near else region


def gate_points(edge, coasts):
    """Points along the edge between two waters, one list for each opening."""
    lines = parts(shapely.line_merge(edge)) if edge.geom_type != "LineString" else [edge]
    groups = []
    for line in lines:
        for c in KEEP:  # stay away from the shore if there is room to
            clear = parts(coasts.off(line, c))
            if clear:
                break
        for seg in clear or [line]:
            n = 1 if seg.length < 0.5 else min(14, 2 + math.ceil(seg.length / 1.5))
            at = [0.5] if n == 1 else np.linspace(0.02, 0.98, n)
            groups.append([tuple(seg.interpolate(t, normalized=True).coords[0]) for t in at])
    biggest = max(len(g) for g in groups)
    return [g for g in groups if len(g) > 1 or biggest == 1] if biggest > 1 else groups[:6]


def grazes(corners, v, i, j, slack=0.09):
    """Whether the way from corner i to point j leaves the corner's two edges on the same side, as a taut string would."""
    q = xyz(corners[:, :2])[i]
    def heading(to):
        d = to - (to * q).sum(axis=1)[:, None] * q
        return d / np.maximum(np.linalg.norm(d, axis=1), 1e-12)[:, None]
    way = heading(v[j])
    side = [(np.cross(way, heading(xyz(corners[:, k:k + 2])[i])) * q).sum(axis=1) for k in (2, 4)]
    return ~(((side[0] > slack) & (side[1] < -slack)) | ((side[0] < -slack) & (side[1] > slack)))


def dijkstra(cost, start):
    n = len(cost)
    dist, prev, done = np.full(n, np.inf), np.full(n, -1), np.zeros(n, bool)
    dist[start] = 0
    for _ in range(n):
        i = int(np.where(done, np.inf, dist).argmin())
        if done[i] or not np.isfinite(dist[i]):
            break
        done[i] = True
        d = dist[i] + cost[i]
        better = d < dist - 1e-9
        dist[better], prev[better] = d[better], i
    return dist, prev


def lanes(name, region, ends, coasts, everywhere=False):
    """Shortest ways between `ends`, a list of (group, point) -> points, {(i, j): cost level}. Ends come first."""
    given, region = region, region.buffer(0.03, quad_segs=2)
    keep = [coasts.off(given.buffer(0.08, quad_segs=2), c) for c in KEEP]  # a little slack, for lanes along the edge
    bends, wider = [], None
    for c in BEND:
        free = coasts.off(region, c)
        nodes = [reflex(p) for p in polys(free.simplify(c / 5))]
        nodes = np.vstack(nodes) if nodes else np.zeros((0, 6))
        if wider is not None and len(nodes):  # finer detail only where there is no room for the wider berth ...
            nodes = nodes[~shapely.covered_by(shapely.points(nodes[:, :2]), wider.buffer((last - c) * 1.3, quad_segs=2))]
            if not everywhere:  # ... and somewhere to go
                nodes = nodes[shapely.dwithin(shapely.points(nodes[:, :2]), shapely.MultiPoint([p for _, p in ends]), 1.5 if c > 0.01 else 0.3)]
        bends.append(nodes)
        wider, last = free, c
    corners = np.vstack(bends)
    pts = np.vstack([np.array([p for _, p in ends]), corners[:, :2]])
    n, m = len(pts), len(ends)
    v = xyz(pts)
    i, j = np.triu_indices(n, 1)
    good = np.ones(len(i), bool)
    for a, b in ((i, j), (j, i)):
        bend = a >= m
        good[bend] &= grazes(corners, v, a[bend] - m, b[bend])
    i, j = i[good], j[good]
    lines = np.array([arc(pts[a], pts[b]) for a, b in zip(i, j)], dtype=object)
    level = np.full(len(i), 9)
    for k, k_region in enumerate(keep):
        todo = np.flatnonzero(level == 9)
        shapely.prepare(k_region)
        level[todo[shapely.covers(k_region, lines[todo])]] = k
    cost = np.full((n, n), np.inf)
    ok = level < 9
    length = np.degrees(np.arccos(np.clip((v[i] * v[j]).sum(axis=1), -1, 1)))
    cost[i[ok], j[ok]] = (length * np.array([*COST, *[9] * 6])[level])[ok]
    lookup = dict(zip(zip(i.tolist(), j.tolist()), level.tolist()))
    cost = np.minimum(cost, cost.T)
    # Straits too narrow for all that, and ends right on the shore, are joined to the closest lanes.
    while True:
        joined = np.isfinite(dijkstra(cost, 0)[0])
        if joined[:m].all():
            break
        lost = np.isfinite(dijkstra(cost, int(np.flatnonzero(~joined[:m])[0]))[0])
        here, there = np.flatnonzero(lost), np.flatnonzero(~lost)
        near = v[here] @ v[there].T
        p, q = np.unravel_index(near.argmax(), near.shape)
        p, q = int(here[p]), int(there[q])
        gap = math.degrees(math.acos(min(1, near.max())))
        if gap > BRIDGE and not everywhere:
            return lanes(name, given, ends, coasts, True)
        if gap > BRIDGE and not keep[-1].covers(arc(pts[p], pts[q])):
            print("  bridged", name, round(gap, 2), "degrees from", np.round(pts[p], 2), "to", np.round(pts[q], 2))
        cost[p, q] = cost[q, p] = 3 * gap + 1e-6
        lookup[min(p, q), max(p, q)] = 3
    used = set()
    for e in range(m):
        dist, prev = dijkstra(cost, e)
        for f in range(e + 1, m):
            if ends[e][0] == ends[f][0]:
                continue
            q = f
            while q != e:
                used.add((min(q, prev[q]), max(q, prev[q])))
                q = prev[q]
    return pts, {(int(a), int(b)): int(min(3, lookup[int(a), int(b)])) for a, b in used}


def whole(g):
    """Natural Earth draws a few straits, such as Gibraltar, as a thin outline round nothing. Fill those in."""
    return g.convex_hull if 2 * g.area / g.length < 0.03 else g


def shapes_of(waters):
    """Waters to colour in. They run a little way under the land, which is drawn on top, so they need few corners."""
    names, gs = list(waters), list(waters.values())
    tree = shapely.STRtree(gs)
    grown = []
    for i, g in enumerate(gs):
        big = g.buffer(0.12, quad_segs=1)
        others = unary_union([gs[j] for j in tree.query(big, predicate="intersects") if j != i])
        big = shapely.intersection(shapely.make_valid(big.difference(others)), shapely.box(-180, -90, 180, 90))
        grown.append(shapely.MultiPolygon([shapely.Polygon(p.exterior, [h for h in p.interiors if others.intersects(shapely.Polygon(h).buffer(-0.02))])
                                           for p in polys(big) if p.intersects(g)]))
    out = {}
    for n, g in zip(names, grown):
        simple = g.simplify(0.05) if whole(waters[n]) is waters[n] else whole(waters[n])
        rings = [[encode(r) for r in [p.exterior, *p.interiors]] for p in polys(simple) if p.area > 2e-4]
        out[n] = [[r for r in ring if r] for ring in rings if ring[0]]
    return out


def main():
    world = json.load(open(OUT / "world.json"))
    geo, _ = build_places()
    waters, _ = build_waters()
    waters = {n: g for n, g in waters.items() if n in world["waters"]}
    coasts = Coasts(geo)
    names, gs = list(waters), list(waters.values())
    tree = shapely.STRtree(gs)

    nodes, index = [], {}
    def node(p):
        key = (round(p[0] * 1000), round(p[1] * 1000))
        if key not in index:
            index[key] = len(nodes)
            nodes.append(key)
        return index[key]

    ends = collections.defaultdict(list)  # water -> [(group, point)]
    gates = {}
    for i, a in enumerate(names):
        for j in tree.query(gs[i], predicate="intersects"):
            if j <= i:
                continue
            edge = shapely.intersection(gs[i].boundary, gs[j].boundary)
            edge = unary_union(parts(edge))
            if edge.is_empty or edge.length < 0.01 or min(gs[i].area, gs[j].area) < 1e-4:
                continue
            b = names[j]
            groups = [[(round(x, 3), round(y, 3)) for x, y in g] for g in gate_points(edge, coasts)]
            gates[a, b] = groups
            for w, other in ((a, b), (b, a)):
                ends[w] += [(other, p) for g in groups for p in g]
    assert {n for n in names if waters[n].area < 1e-4} == set(SLIVERS)
    for n, joins in SLIVERS.items():
        for m, at in joins.items():
            assert waters[m].contains(Point(at)), (n, m)
            gates[tuple(sorted((n, m)))] = [[at]]
            ends[m].append((n, at))
    canals = {}
    for name, c in CANALS.items():
        a, b = c["joins"]
        first, last = c["path"][0], c["path"][-1]
        assert waters[a].contains(Point(first)) and waters[b].contains(Point(last)), name
        gates[a, name], gates[b, name] = [[first]], [[last]]
        ends[a].append((name, first))
        ends[b].append((name, last))
        middle = c["path"][len(c["path"]) // 2]
        xs, ys = zip(*c["path"])
        canals[name] = {"within": None, "aliases": c["aliases"], "label": middle, "radius": round(math.hypot(max(xs) - min(xs), max(ys) - min(ys)) / 2, 3),
                        "coasts": [c["place"]], "path": [node(p) for p in c["path"]]}

    ports = {}
    for name, place, *way in PORTS:
        assert place in geo and geo[place].distance(Point(way[0])) < 0.06, name
        via = {}
        for w in names:
            if waters[w].distance(Point(way[-1])) > NEAR_PORT and waters[w].distance(Point(way[0])) > NEAR_PORT and w not in ALSO.get(name, []):
                continue
            stop = max((k for k, p in enumerate(way) if waters[w].buffer(0.001).contains(Point(p))), default=len(way) - 1)
            end = way[stop]
            if w in ALSO.get(name, []):  # head straight for it
                end = shapely.shortest_line(waters[w].buffer(-0.3), Point(way[-1])).coords[0]
                end, stop = (round(end[0], 3), round(end[1], 3)), stop + 1
            via[w] = [*way[:stop], end]
            ends[w].append((f"port {name}", end))
        near = [w for w in names if w not in via and waters[w].distance(Point(way[0])) < NEARBY]
        ports[name] = {"place": place, "at": way[0], "via": {w: [node(p) for p in ps] for w, ps in via.items()}, "near": near}
        print(name, list(via), "near", near)

    out = {}
    for w in names:
        middle = tuple(world["waters"][w]["label"])
        if waters[w].area < 1e-4:
            continue
        region = unary_union([whole(waters[w]), *(waters[m] for m in LOOSE.get(w, []))])
        pts, used = lanes(w, region, [("middle", middle), *ends[w]], coasts)
        ids = {k: node(np.round(pts[k], 3)) for k in {q for e in used for q in e} | {0}}
        flat = [[], [], [], []]
        for (a, b), k in sorted(used.items()):
            if ids[a] != ids[b]:
                flat[k] += [ids[a], ids[b]]
        out[w] = {"middle": ids[0], "lanes": flat}
        print(w, len(pts), "points,", len(used), "lanes", flush=True)
    for n, c in canals.items():
        out[n] = {"middle": c["path"][len(c["path"]) // 2], "lanes": [[q for ab in zip(c["path"], c["path"][1:]) for q in ab], [], [], []]}
        del c["path"]
    for n, joins in SLIVERS.items():
        ids = [node(p) for p in joins.values()]
        out[n] = {"middle": node(np.mean([*joins.values()][:2], axis=0)), "lanes": [[], [], [], []]}
        out[n]["lanes"][0] += [q for k in ids for q in (k, out[n]["middle"])]

    gate_ids = [[a, b, [[node(p) for p in g] for g in groups]] for (a, b), groups in sorted(gates.items())]
    data = {"ports": ports, "canals": canals, "nodes": np.array(nodes).ravel().tolist(), "gates": gate_ids, "waters": out, "shapes": shapes_of(waters)}
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    (OUT / "sea.json").write_text(text)
    save_adjoining(gate_ids, canals)
    print(len(nodes), "nodes", sum(len(l) // 2 for w in out.values() for l in w["lanes"]), "lanes", len(gate_ids), "gates;",
          {k: len(json.dumps(v)) for k, v in data.items()}, "size", len(text))


def save_adjoining(gates, canals):
    adjoining = collections.defaultdict(list)
    for a, b, _ in gates:
        if a not in canals and b not in canals:
            adjoining[a].append(b)
            adjoining[b].append(a)
    data = {w: sorted(adjoining[w]) for w in sorted(adjoining)}
    (OUT / "adjoining.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))


if __name__ == "__main__":
    main()

"""Build web/data/ferries.json: where each ferry in tools/ferries.py runs, and how far it is.

A ferry is the shortest line between the closest points of two coasts, or between the ports given for it. If land is in the
way, it goes round. Coasts are those of tools/build_data.py, so land borders and lakes do not count, but the Caspian Sea does.

The result is a list of [place, place, whole km, [lon, lat, lon, lat, ...]].

Run after changing places in tools/build_data.py, or ferries in tools/ferries.py:  .venv/bin/python tools/build_ferries.py
"""
import heapq, json, math
import numpy as np
import shapely
from shapely.geometry import LineString
from build_data import build_places, coast_points, land_borders, polys, xyz, OUT, EARTH_KM
from build_sea import arc
from ferries import FERRIES, UNINHABITED, EXCEPT, PORTS

STEP = 0.01                  # degrees between points along a coast, so distances of 1 km or more are good to 0.2 km
CELL = 0.006                 # radians; size of the clumps that coasts are first compared by
REACH = CELL * math.sqrt(3)  # no point is further than this from the head of its clump
GRID = 0.1                   # degrees between the points that a ferry going round land is steered by
CLEAR = (0.15, 0.06, 0.02)   # how far those try to keep off land, in degrees, best first
OVERLAP = 0.02               # the most of a ferry's way that may be over land, such as small islands
LONG = 0.5                   # degrees between points along the way


class Coast:
    """A coast's points, sorted into clumps, with one point standing for each clump."""
    def __init__(self, pts):
        v = xyz(pts)
        _, first, clump = np.unique(np.floor(v / CELL).astype(int), axis=0, return_index=True, return_inverse=True)
        order = np.argsort(clump.ravel(), kind="stable")
        self.v, self.at = v[order], pts[order]
        self.starts = np.r_[0, np.cumsum(np.bincount(clump.ravel()))]
        self.heads = v[first]

    def points(self, clumps):
        return np.concatenate([np.arange(self.starts[c], self.starts[c + 1]) for c in clumps])


def closest(a, b):
    """-> km between two coasts, and the point on each where they are closest"""
    dot = a.heads @ b.heads.T
    # Points can be nearer than the heads of their clumps by up to twice REACH, so keep all clumps still in the running.
    near = dot >= math.cos(min(math.pi, math.acos(min(1, dot.max())) + 2 * REACH))
    p, q = a.points(np.flatnonzero(near.any(axis=1))), b.points(np.flatnonzero(near.any(axis=0)))
    best, i, j = -2, 0, 0
    for k in range(0, len(p), 2000):
        dot = a.v[p[k:k + 2000]] @ b.v[q].T
        m, n = np.unravel_index(dot.argmax(), dot.shape)
        if dot[m, n] > best:
            best, i, j = dot[m, n], p[k + m], q[n]
    chord = float(np.linalg.norm(a.v[i] - b.v[j]))  # more accurate than the dot product when tiny
    return 2 * math.asin(min(1, chord / 2)) * EARTH_KM, a.at[i], b.at[j]


def km_of(pts):
    v = xyz(np.array(pts))
    return float((2 * np.arcsin(np.clip(np.linalg.norm(np.diff(v, axis=0), axis=1) / 2, 0, 1))).sum()) * EARTH_KM


def over_land(line, land, tree):
    """The share of a line that is over land"""
    near = tree.query(line, predicate="intersects")
    return sum(shapely.intersection(line, land[i]).length for i in near) / line.length if line.length else 0


def way_round(a, b, land, tree, clear):
    """A way by sea from a to b, or None. It works in degrees, with longitudes squeezed to suit the latitude."""
    squeeze = math.cos(math.radians((a[1] + b[1]) / 2))
    x0, x1 = sorted((a[0], b[0]))
    y0, y1 = sorted((a[1], b[1]))
    xs, ys = np.arange(x0 - 6, x1 + 6, GRID / squeeze), np.arange(max(-85, y0 - 6), min(85, y1 + 6), GRID)
    box = shapely.box(xs[0], ys[0], xs[-1], ys[-1])
    shore = shapely.union_all([shapely.intersection(land[i], box) for i in tree.query(box)]).buffer(clear)
    ends = shapely.union_all([shapely.Point(p).buffer(0.35) for p in (a, b)])  # ports are on land, or nearly
    solid = shapely.difference(shore, ends)
    shapely.prepare(solid)
    gx, gy = np.meshgrid(xs, ys)
    blocked = shapely.contains_xy(solid, gx, gy)
    pts = lambda k: (float(xs[k[1]]), float(ys[k[0]]))
    nearest = lambda p: (int(np.abs(ys - p[1]).argmin()), int(np.abs(xs - p[0]).argmin()))
    start, goal = nearest(a), nearest(b)
    far = lambda k: math.hypot(k[0] - goal[0], k[1] - goal[1])
    cost, prev, queue = {start: 0}, {}, [(far(start), start)]
    while queue:
        _, k = heapq.heappop(queue)
        if k == goal:
            break
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                n = (k[0] + di, k[1] + dj)
                if not (0 <= n[0] < len(ys) and 0 <= n[1] < len(xs)) or blocked[n]:
                    continue
                c = cost[k] + math.hypot(di, dj)
                if c < cost.get(n, math.inf):
                    cost[n], prev[n] = c, k
                    heapq.heappush(queue, (c + far(n), n))
    if goal not in prev:
        return None
    path = [goal]
    while path[-1] != start:
        path.append(prev[path[-1]])
    path = [tuple(a), *map(pts, path[::-1][1:-1]), tuple(b)]
    # Pull it tight, then round the corners.
    tight, i = [path[0]], 0
    while i < len(path) - 1:
        i = next(k for k in range(len(path) - 1, i, -1) if k == i + 1 or not solid.intersects(LineString([path[i], path[k]])))
        tight.append(path[i])
    for _ in range(3):
        v = np.array(tight)
        cuts = np.stack([0.8 * v[:-1] + 0.2 * v[1:], 0.2 * v[:-1] + 0.8 * v[1:]], axis=1).reshape(-1, 2)
        tight = [tight[0], *map(tuple, cuts[1:-1]), tight[-1]]
    return tight


def along(pts):
    """Points no more than LONG apart on great circles through those given"""
    out = [tuple(pts[0])]
    for a, b in zip(pts, pts[1:]):
        for part in lines_of(arc(a, b, LONG)):
            out += [tuple(p) for p in part.coords if tuple(p) != out[-1]]
    return out


def lines_of(g):
    return list(getattr(g, "geoms", [g]))


def check(geo, borders, coasts, ferries):
    """Hold the list to the aims set out in tools/ferries.py."""
    pairs = {frozenset(f) for f in ferries}
    assert len(pairs) == len(ferries), "a ferry is listed twice"
    for a, b in ferries:
        assert a in coasts and b in coasts, (a, b)
        assert b not in borders[a], f"{a} and {b} share a border"
        assert not set(borders[a]) & set(borders[b]), f"{a} and {b} are only two steps apart by land"
        assert a not in UNINHABITED and b not in UNINHABITED, (a, b)
    ports = [n for n in coasts if n not in UNINHABITED]
    for a in ports:
        if borders[a] or a in EXCEPT:
            continue
        nearest = min((b for b in ports if b != a), key=lambda b: closest(coasts[a], coasts[b])[0])
        assert frozenset((a, nearest)) in pairs, f"{a} has no ferry to {nearest}"
    joined = ["France"]
    for a in joined:  # grows as it goes
        joined += [b for b in geo if b not in joined and (b in borders[a] or frozenset((a, b)) in pairs)]
    assert set(geo) - set(joined) == set(UNINHABITED), set(geo) - set(joined) ^ set(UNINHABITED)


def main():
    geo, _ = build_places()
    names = list(geo)
    borders, _ = land_borders(names, list(geo.values()))
    coasts = {n: Coast(p) for n, p in coast_points(names, list(geo.values()), STEP).items() if len(p)}
    ferries = [(a, b) for a, others in FERRIES.items() for b in others]
    check(geo, borders, coasts, ferries)
    assert set(PORTS) <= set(ferries), set(PORTS) - set(ferries)
    land = [p for g in geo.values() for p in polys(g)]
    tree = shapely.STRtree(land)
    out, bad = [], []
    for a, b in ferries:
        ends = PORTS.get((a, b)) or closest(coasts[a], coasts[b])[1:]
        pts = along([tuple(map(float, p)) for p in ends])
        over = over_land(LineString(pts), land, tree) if abs(ends[0][0] - ends[1][0]) < 180 else 0
        for clear in CLEAR:
            if over <= OVERLAP:
                break
            way = way_round(*ends, land, tree, clear)
            if way:
                pts = along(way)
                over = over_land(LineString(pts), land, tree)
                print(f"{a}-{b} goes round: {km_of(pts):.0f} km, {over:.1%} over land")
        if over > OVERLAP:
            bad.append(f"{a}-{b} is {over:.0%} over land")
        out.append([a, b, max(1, round(km_of(pts))), np.round(np.array(pts), 3).ravel().tolist()])
    assert not bad, bad
    (OUT / "ferries.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    print(len(out), "ferries,", (OUT / "ferries.json").stat().st_size, "bytes. Longest:", sorted(((f[2], *f[:2]) for f in out), reverse=True)[:8])


if __name__ == "__main__":
    main()

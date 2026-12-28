"""Build web/data/distances.json: the shortest distance between the coastlines of every two places.

It is the great-circle distance between the closest points of the two sea coasts, whichever waters lie between and even
if the way is over someone else's land. Coasts are those of tools/build_data.py, so land borders and lakes do not count,
but the Caspian Sea does.

  names  every place, in order
  km     a row for each place, with its distance in whole km to each place before it, or null if either has no coast

Run after changing places in tools/build_data.py:  .venv/bin/python tools/build_distances.py
"""
import json, math
import numpy as np
from build_data import build_places, coast_points, xyz, OUT, EARTH_KM

STEP = 0.01                  # degrees between points along a coast, so distances of 1 km or more are good to 0.2 km
CELL = 0.006                 # radians; size of the clumps that coasts are first compared by
REACH = CELL * math.sqrt(3)  # no point is further than this from the head of its clump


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


def distances():
    """-> names, {(name, earlier name): (km, point, point)} for those with coasts"""
    geo, _ = build_places()
    names = list(geo)
    coasts = {n: Coast(p) for n, p in coast_points(names, list(geo.values()), STEP).items() if len(p)}
    print(len(names), "places,", len(coasts), "with a coast")
    return names, {(a, b): closest(coasts[a], coasts[b]) for i, a in enumerate(names) if a in coasts for b in names[:i] if b in coasts}


def main():
    names, found = distances()
    km = [[round(found[a, b][0]) if (a, b) in found else None for b in names[:i]] for i, a in enumerate(names)]
    out = OUT / "distances.json"
    out.write_text(json.dumps({"names": names, "km": km}, ensure_ascii=False, separators=(",", ":")))
    print(out.name, out.stat().st_size, "bytes,", len(found), "distances")
    return found


if __name__ == "__main__":
    main()

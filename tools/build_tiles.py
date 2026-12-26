"""Cut Blue Marble imagery and ETOPO 2022 elevation into the tiles the globe streams.

  web/tiles/texture/<level>/<x>_<y>.webp   colour
  web/tiles/relief/<level>/<x>_<y>.webp    slope of the ground: east half on top, north half below
  web/tiles/index.json                     which tiles exist, and the scale of each relief level

Both sources are 240 pixels per degree (about 460 m), which the finest level keeps pixel for
pixel. Each tile is TILE pixels square plus a one-pixel border shared with its neighbours, so
edges blend without seams. Tiles with no land are left out.

Run tools/download_layers.sh first, then:  .venv/bin/python tools/build_tiles.py
Needs about 45 GB free in data/raw/work while it runs.
"""
import io, json, multiprocessing, pathlib, shutil, sys
import numpy as np
import rasterio
import rasterio.features
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW, OUT = ROOT / "data/raw", ROOT / "web/tiles"
WORK = RAW / "work"
TILE = 675
LEVELS = 6                      # level 5 is 128 x 64 tiles, each level below halves that
W, H = 86400, 43200
TEXTURE_QUALITY, RELIEF_QUALITY = 88, 60  # imagery shows losses sooner than shading does
METRES_PER_DEGREE = 111195.0


def disk(name, shape, dtype, mode="r"):
    return np.lib.format.open_memmap(WORK / f"{name}.npy", mode=mode, dtype=dtype, shape=shape) if mode == "w+" \
        else np.load(WORK / f"{name}.npy", mmap_mode="r")


def stage(name):
    """Skip finished stages when the script is run again."""
    return not (WORK / f"{name}.done").exists()


def finish(name):
    (WORK / f"{name}.done").touch()
    print("built", name, flush=True)


def build_colour():
    a = disk("colour5", (H, W, 3), np.uint8, "w+")
    for col, letter in enumerate("ABCD"):
        for row in (0, 1):
            im = np.asarray(Image.open(RAW / f"bluemarble/{letter}{row + 1}.jpg").convert("RGB"))
            assert im.shape == (21600, 21600, 3), im.shape
            a[row * 21600:(row + 1) * 21600, col * 21600:(col + 1) * 21600] = im


def build_mask():
    from build_data import load
    from places import DROP
    shapes = [f["geometry"] for f in load("ne_10m_admin_0_map_units") if f["properties"]["GEOUNIT"] not in DROP]
    a = disk("mask", (H, W), np.uint8, "w+")
    step = 5400
    for top in range(0, H, step):
        t = rasterio.transform.from_origin(-180, 90 - top / 240, 1 / 240, 1 / 240)
        a[top:top + step] = rasterio.features.rasterize(shapes, (step, W), transform=t, all_touched=True, dtype=np.uint8)


def build_height():
    a = disk("height5", (H, W), np.float32, "w+")
    mask = disk("mask", None, None)
    files = sorted((RAW / "etopo").glob("*.tif"))
    assert len(files) == 288, f"{len(files)} elevation tiles, expected 288"
    for f in files:
        with rasterio.open(f) as d:
            z = d.read(1)
            x, y = round((d.bounds.left + 180) * 240), round((90 - d.bounds.top) * 240)
        assert z.shape == (3600, 3600) and z.min() > -20000, f
        # Flatten the sea bed, but keep land that lies below sea level.
        sea = (z < 0) & (mask[y:y + 3600, x:x + 3600] == 0)
        z[sea] = 0
        a[y:y + 3600, x:x + 3600] = z


def halve(name, level):
    src = disk(f"{name}{level + 1}", None, None)
    h, w = src.shape[0] // 2, src.shape[1] // 2
    out = disk(f"{name}{level}", (h, w, *src.shape[2:]), src.dtype, "w+")
    for r in range(0, h, 675):
        block = src[2 * r:2 * (r + 675)].astype(np.float32)
        block = (block[0::2] + block[1::2]) / 2
        block = (block[:, 0::2] + block[:, 1::2]) / 2
        out[r:r + 675] = np.round(block) if src.dtype == np.uint8 else block


def window(a, level, x, y, pad):
    """Tile pixels plus `pad` on each side, wrapping east-west and repeating at the poles."""
    rows = np.clip(np.arange(y * TILE - pad, (y + 1) * TILE + pad), 0, a.shape[0] - 1)
    lo, hi = x * TILE - pad, (x + 1) * TILE + pad
    r0, r1 = rows[0], rows[-1] + 1
    if lo >= 0 and hi <= a.shape[1]:
        block = a[r0:r1, lo:hi]
    else:
        block = a[r0:r1][:, np.arange(lo, hi) % a.shape[1]]
    return np.asarray(block)[rows - r0]


def slopes(level, x, y):
    z = window(disk(f"height{level}", None, None), level, x, y, 2)
    per_degree = 240 / 2 ** (5 - level)
    lat = 90 - (np.arange(y * TILE - 1, (y + 1) * TILE + 1) + 0.5) / per_degree
    run = 2 * METRES_PER_DEGREE / per_degree
    east = (z[1:-1, 2:] - z[1:-1, :-2]) / (run * np.maximum(np.cos(np.radians(lat)), 0.05))[:, None]
    north = (z[:-2, 1:-1] - z[2:, 1:-1]) / run
    return east, north


def encode(array, quality):
    f = io.BytesIO()
    Image.fromarray(array).save(f, "WEBP", quality=quality, method=6)
    return f.getvalue()


def make(job):
    kind, level, x, y, scale = job
    if kind == "texture":
        data = encode(window(disk(f"colour{level}", None, None), level, x, y, 1), TEXTURE_QUALITY)
    else:
        packed = [s * scale / np.sqrt(1 + (s * scale) ** 2) for s in slopes(level, x, y)]
        data = encode(np.round(128 + 127 * np.vstack(packed)).astype(np.uint8), RELIEF_QUALITY)
    path = OUT / kind / str(level) / f"{x}_{y}.webp"
    path.write_bytes(data)
    return kind, level, len(data)


def main():
    WORK.mkdir(exist_ok=True)
    for name, build in [("colour5", build_colour), ("mask", build_mask), ("height5", build_height)]:
        if stage(name):
            build()
            finish(name)
    for level in range(LEVELS - 2, -1, -1):
        for name in ("colour", "height"):
            if stage(f"{name}{level}"):
                halve(name, level)
                finish(f"{name}{level}")

    top = LEVELS - 1
    mask = disk("mask", None, None)
    land = {top: sorted((x, y) for y in range(H // TILE) for x in range(W // TILE) if window(mask, top, x, y, 8).any())}
    for level in range(top - 1, -1, -1):
        land[level] = sorted({(x // 2, y // 2) for x, y in land[level + 1]})

    # Steeper than this is rare at each level, so relief keeps the same contrast at every zoom.
    scale = {}
    rng = np.random.default_rng(1)
    for level, tiles in land.items():
        some = [tiles[i] for i in rng.choice(len(tiles), min(60, len(tiles)), replace=False)]
        steep = np.concatenate([np.hypot(*slopes(level, x, y)).ravel()[::17] for x, y in some if y < (H // TILE >> (top - level)) * 0.8])
        scale[level] = round(float(1.2 / np.percentile(steep[steep > 0], 95)), 2)
    print("tiles", {k: len(v) for k, v in land.items()}, "relief scale", scale, flush=True)

    jobs = [(kind, level, x, y, scale[level]) for kind in ("texture", "relief") for level in land for x, y in land[level]]
    if "--sample" in sys.argv:
        global OUT
        OUT = WORK / "sample"
        jobs = [jobs[i] for i in rng.choice(len(jobs), 400, replace=False)]
    shutil.rmtree(OUT, ignore_errors=True)
    for kind in ("texture", "relief"):
        for level in land:
            (OUT / kind / str(level)).mkdir(parents=True)
    total, largest = {}, 0
    with multiprocessing.get_context("fork").Pool() as pool:
        for kind, level, size in pool.imap_unordered(make, jobs, chunksize=8):
            n, s = total.get((kind, level), (0, 0))
            total[kind, level] = n + 1, s + size
            largest = max(largest, size)
    for (kind, level), (n, s) in sorted(total.items()):
        print(f"{kind} {level}: {n} tiles, {s / 1e6:.1f} MB, {s / n / 1000:.0f} kB each")
    print(f"total {sum(s for _, s in total.values()) / 1e6:.0f} MB, largest file {largest / 1000:.0f} kB")
    # Tiles at the finest level as x + 128 * y; the rest follow from these.
    (OUT / "index.json").write_text(json.dumps(
        {"tile": TILE, "levels": LEVELS, "tiles": [x + 128 * y for x, y in land[top]]}, separators=(",", ":")))


if __name__ == "__main__":
    main()

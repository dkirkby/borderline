"""Cut NASA Black Marble 2016 night lights into tiles, on the same grid as the other map layers.

  web/tiles/lights/<level>/<x>_<y>.webp   lights on the top half, their glow on the bottom half
  web/tiles/index.json                    gains "lights", the finest-level tiles with any light

The source is brightness from 0 to 255, at 240 pixels per degree. Below THRESHOLD is mostly light
scattered in the air round a city rather than anything built, so it becomes zero, which the game
draws as transparent. About 2% of all land is brighter than that.

Run tools/build_tiles.py, then tools/download_lights.sh, then:  .venv/bin/python tools/build_lights.py
Needs about 9 GB free in data/raw/work while it runs.
"""
import json, multiprocessing, shutil
import numpy as np
import rasterio
from build_tiles import RAW, OUT, WORK, TILE, LEVELS, W, H, disk, stage, finish, window, encode, build_mask

THRESHOLD = 48
QUALITY = 78
PAD = 28  # pixels the glow reaches


def build_lights():
    a = disk("lights5", (H, W), np.uint8, "w+")
    scale = np.clip((np.arange(256) - THRESHOLD) / (255 - THRESHOLD), 0, 1)
    scale = np.round(255 * scale).astype(np.uint8)
    for col, letter in enumerate("ABCD"):
        for row in (0, 1):
            with rasterio.open(RAW / f"blackmarble/{letter}{row + 1}.tif") as d:
                assert d.shape == (21600, 21600), d.shape
                a[row * 21600:(row + 1) * 21600, col * 21600:(col + 1) * 21600] = scale[d.read(1)]


def halve(level):
    """Root mean square rather than mean, so towns don't fade away as the map zooms out."""
    src = disk(f"lights{level + 1}", None, None)
    h, w = src.shape[0] // 2, src.shape[1] // 2
    out = disk(f"lights{level}", (h, w), np.uint8, "w+")
    for r in range(0, h, 675):
        block = src[2 * r:2 * (r + 675)].astype(np.float32) ** 2
        block = (block[0::2] + block[1::2]) / 2
        block = (block[:, 0::2] + block[:, 1::2]) / 2
        out[r:r + 675] = np.round(np.sqrt(block))


def blur(a, sigma):
    r = np.arange(-PAD, PAD + 1)
    k = np.exp(-r ** 2 / (2 * sigma ** 2))
    k /= k.sum()
    for axis in (0, 1):
        n = a.shape[axis] + 2 * PAD
        a = np.fft.irfft(np.fft.rfft(a, n, axis) * np.expand_dims(np.fft.rfft(k, n), 1 - axis), n, axis)
        a = np.take(a, np.arange(PAD, n - PAD), axis)
    return a


def make(job):
    level, x, y = job
    a = window(disk(f"lights{level}", None, None), level, x, y, 1 + PAD).astype(np.float32) / 255
    glow = np.clip(0.6 * blur(a, 3) + 0.4 * blur(a, 10), 0, 1)
    inner = slice(PAD, -PAD)
    light, glow = a[inner, inner], np.sqrt(glow[inner, inner])  # the root keeps faint glow smooth in 8 bits
    # Only the finest tiles can be left out: the game reaches them through the coarser ones.
    if level == LEVELS - 1 and light.max() < 0.03 and glow.max() < 0.08:
        return None
    data = encode(np.round(255 * np.vstack([light, glow])).astype(np.uint8), QUALITY)
    (OUT / "lights" / str(level) / f"{x}_{y}.webp").write_bytes(data)
    return level, x, y, len(data)


def main():
    WORK.mkdir(exist_ok=True)
    for name, build in [("mask", build_mask), ("lights5", build_lights)]:
        if stage(name):
            build()
            finish(name)
    for level in range(LEVELS - 2, -1, -1):
        if stage(f"lights{level}"):
            halve(level)
            finish(f"lights{level}")

    index = json.loads((OUT / "index.json").read_text())
    top = LEVELS - 1
    shutil.rmtree(OUT / "lights", ignore_errors=True)
    for level in range(LEVELS):
        (OUT / "lights" / str(level)).mkdir(parents=True)
    total, largest = {}, 0
    with multiprocessing.get_context("fork").Pool() as pool:
        # Tiles with land, finest first; a coarser tile is needed if any finer one under it is.
        jobs = sorted((top, t % 128, t // 128) for t in index["tiles"])
        for level in range(top, -1, -1):
            made = [r for r in pool.imap_unordered(make, jobs, chunksize=8) if r]
            total[level] = (len(made), sum(r[3] for r in made))
            largest = max(largest, *(r[3] for r in made))
            if level == top:
                index["lights"] = sorted(x + 128 * y for _, x, y, _ in made)
            jobs = sorted({(level - 1, x // 2, y // 2) for _, x, y, _ in made})
    for level, (n, s) in total.items():
        print(f"lights {level}: {n} tiles, {s / 1e6:.1f} MB, {s / n / 1000:.0f} kB each")
    print(f"total {sum(s for _, s in total.values()) / 1e6:.0f} MB, largest file {largest / 1000:.0f} kB")
    (OUT / "index.json").write_text(json.dumps(index, separators=(",", ":")))


if __name__ == "__main__":
    main()

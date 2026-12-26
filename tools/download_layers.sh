#!/bin/sh
# Fetch the imagery and elevation that tools/build_tiles.py needs (about 5.4 GB). Safe to re-run.
cd "$(dirname "$0")/../data/raw" || exit 1
mkdir -p bluemarble etopo
BM=https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-base/july
ET=https://www.ngdc.noaa.gov/mgg/global/relief/ETOPO2022/data/15s/15s_surface_elev_gtif

get() { # url file
  [ -s "$2" ] && return 0
  curl -sSfL --retry 12 --retry-all-errors --retry-delay 5 -o "$2.part" "$1" && mv "$2.part" "$2" || echo "failed: $2"
}

for t in A1 B1 C1 D1 A2 B2 C2 D2; do
  get "$BM/world.200407.3x21600x21600.$t.jpg" "bluemarble/$t.jpg"
done
for f in $(curl -sSf --retry 5 "$ET/" | grep -oE 'ETOPO_2022_v1_15s_[NS][0-9]+[EW][0-9]+_surface\.tif' | sort -u); do
  echo "$ET/$f etopo/$f"
done | xargs -P 6 -n 2 sh -c '
  [ -s "$1" ] || { curl -sSfL --retry 12 --retry-all-errors --retry-delay 5 -o "$1.part" "$0" && mv "$1.part" "$1" || echo "failed: $1"; }'
echo "imagery: $(ls bluemarble/*.jpg | wc -l) of 8, elevation: $(ls etopo/*.tif | wc -l) of 288"

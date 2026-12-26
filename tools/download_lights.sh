#!/bin/sh
# Fetch the night lights that tools/build_lights.py needs: NASA Black Marble 2016, grayscale. Safe to re-run.
mkdir -p "$(dirname "$0")/../data/raw/blackmarble" && cd "$(dirname "$0")/../data/raw/blackmarble" || exit 1
URL=https://assets.science.nasa.gov/content/dam/science/esd/eo/images/imagerecords/144000/144897
for t in A1 B1 C1 D1 A2 B2 C2 D2; do
  [ -s "$t.tif" ] || { curl -sSfL --retry 12 --retry-all-errors --retry-delay 5 -o "$t.part" "$URL/BlackMarble_2016_${t}_geo_gray.tif" &&
    mv "$t.part" "$t.tif"; } || echo "failed: $t"
done
echo "night lights: $(ls ./*.tif | wc -l) of 8"

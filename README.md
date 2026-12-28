# Borderline

**Play it at <https://dkirkby.github.io/borderline/>**

Get from one country to another by naming neighbours and hopping across seas. **New game** offers three journeys:
**Overland**, **Seafaring** and **Around the world**.

## Run it locally

    npm start        # then open http://localhost:8137

No install step is needed. To set up a particular first game, add `?from=Chad&to=Mongolia` to the address for Overland,
`?from=Houston&to=Vancouver` for Seafaring, or `?from=Chad&go=east` (or `west`) for Around the world.

## Rules

### Overland

- Name a country that shares a land border with yours, or one across a single body of water. Each is one step.
- If a chain of land borders joins the two countries, however long, you can only cross water between them where their
  coasts are within 100 km. Djibouti to Yemen (19 km) and Italy to Tunisia (70 km) are allowed, but Sudan to Yemen
  (481 km) and Greece to Egypt (364 km) are not. Countries that share a border are never crossed between by water.
- Once you leave a landmass by water, you can only come back to it at the country you left, so an island is no short cut
  round a land route: from Greece you can go to Malta, but not on to Italy. A landmass here is everything joined by land
  borders. Going back undoes the crossing, as if you had never left.
- Before you go to an island that way, the game says what it closes off and asks you to confirm. Cancelling costs nothing.
- Any other crossing is at most 700 km from coast to coast. Distances are measured where the two countries' coastlines
  are closest, on a spherical earth, even if it is on a different body of water from the one you cross: Canada to
  Greenland is 19 km.
  To adjust the limits, change `SHORT_CROSSING_KM` and `MAX_CROSSING_KM` in `web/js/rules.js`. With the second below 616,
  New Zealand can't be reached.
- Waters are split exactly as Natural Earth splits them. Croatia is on the Adriatic Sea and not the Mediterranean, so
  Croatia to Malta is not a single crossing.
- The game picks pairs whose shortest route is 3 to 12 steps (`pickRound` in `web/js/rules.js`). A pair set in the address can be any length.
- Going back somewhere you have already visited is a move like any other, and costs a step.
- **Hint** outlines a good next move and spells out its name, one letter every 5 seconds (`HINT_LETTER_MS` in
  `web/js/main.js`), which also go in the text box for you to carry on from. If going back is
  the best way on, it says so. Hints are counted beside your steps and misses.
- Naming a real place you can't go to is a miss. Unrecognised or ambiguous names cost nothing.
- Spelling mistakes are corrected, and the correction is shown.

### With "Bodies of water" on

This menu option makes you name each sea you cross. It is off at first. Changing it mid-game applies from the next game or
restart.

- From land, name a country that shares a land border, or a body of water on your coast. From water, the next move must
  be land, within the same limits of the coast you left. Entering water is one step and
  landing is another. The rule about coming back to a landmass applies here too.
- You can always turn back to the coast you left. From some waters, that is the only way out.
- If you name a bigger water than the one on your coast, the game says so without counting a miss. "Atlantic" and
  "Pacific" pick the north or south half on your coast.
- A hint picks a country if one lies on a route within 2 steps of the shortest, otherwise a body of water.
- **Study the map** also names every body of water and draws the lines between them.

### Around the world

Leave a country and come back to it having gone right round the globe, east or west as told. The rules are those of
Overland, with "Bodies of water" on or off, except that a landmass can also be entered from the other side once you have
gone round.

- You finish when you are home with every meridian crossed in the right direction. Going back the other way undoes the
  meridians it crosses, so the trip counts only if you have gone 360° round in all.
- The bar at the top shows how far round you are, measured between the middles of countries. On the globe, meridians you
  have crossed turn red, and a heavier line marks the one you started from.
- Any of the 199 countries the game starts from can come up, because all of them have a way round in both directions. The
  shortest take 5 steps (Russia, the United States, Canada, Greenland) and the longest 25 (Lesotho). The United Kingdom
  takes 7. About half take 12 or fewer.
- Every way round uses the Bering Strait, between Russia and the United States, and goes from Canada to Greenland and on
  to Iceland or Svalbard. The other oceans are too wide for the 700 km limit, and Antarctica is out of reach.

### Seafaring

Ports take the place of countries here: sail from one major port to another, naming only bodies of water.

- An anchor marks the port you start from, and its country is filled in. Name the body of water it is on, then one that
  adjoins that, and so on. You arrive when you name the water your destination is on.
- Every country with a coast on a water you have sailed is filled in. There is no distance limit, and going back is a
  move like any other.
- The "Bodies of water" option makes no difference here.
- The **Suez Canal** and **Panama Canal** are drawn on the map and count as bodies of water, in this mode only.
- A ship shows where you are, at the end of a course drawn through the waters you named. Its last stretch can shift when you
  name the next water.
- Some ports accept more than one water, such as the Yangtze River or the East China Sea for Shanghai.
- Naming a water that doesn't adjoin yours is a miss. Naming a country, or a bigger water than the one there, costs nothing.

The ports are the 50 busiest by total cargo in the American Association of Port Authorities' 2016 ranking, the newest full
list found. It leaves out some big Chinese ports, such as Tangshan. Amsterdam is left out here because ships only reach it
by a canal. River ports, such as Antwerp and Hamburg, are kept.

## Map layers

These menu options are remembered on each device. Water lines, All borders and Target are on at first, and the rest off:

- **Water lines** draws rings that drift out from the coasts of the countries you have visited, as on old engraved maps.
  They show where a country meets the sea, but not which sea, and take the place of a line along the coast. Stretches of land border get none, and the rings stand still
  on devices set to reduce motion. The idea comes from Olivia Vane's [notebooks on
  waterlines](https://observablehq.com/@oliviafvane/-/collection/watermarks).
- **Terrain** shows NASA's Blue Marble imagery (July 2004) in place of the flat country colours, with mountains and
  valleys shaded from NOAA's ETOPO 2022 elevation model, using the globe's own light.
- **Urban** covers built-up areas, taken from NASA's Black Marble night lights (2016). By day they look like
  streets and buildings, in a pattern the game makes up (`web/js/urban.js`). With the Earth clock on, they glow with warm
  light on the night side. With **Terrain** on too, hills shade the city by day and night.
- **Cities** names the cities in the countries that are filled in, the biggest first and smaller ones as you zoom in, down
  to 5,000 people. A metro area such as Los Angeles is one name until you are close enough to tell its cities apart. Each
  has a dot, except with **Urban** on, when the name sits on the city itself.
- **Earth clock** shades the night side of the globe. Each minute of play is a day on earth, starting at midnight UTC on
  1 January 2027, and the sun is where it would really be at that date and time (`web/js/sun.js`).
- **All borders** draws the outline of every country that isn't filled in, coasts included, in a light warm gray without names.
- **Target** shows and names the country you are heading for.

Terrain and urban work alone or together, and only on countries that are filled in. Only the tiles in view are downloaded.

Filled countries have lines along their borders and, with water lines off, along their coasts. An island that belongs to
one country gets none once it is filled in.

**Pause** in the menu stops the timer, and with it the Earth clock and any hint being spelled out, until you press **Resume**.

**Explore** leaves the game and shows every country with its name, in whatever style is chosen. **Restart**
goes back to the start of the same game. After a game, **Study the map** does the same with your route picked out.

## Typing

Once two letters are typed, the game offers the next word of any name that fits: "no" offers "North " and then "North K"
offers "North Korea". Words shared by several names come first, and the rest wait until at most five fit. They come from
the whole world, not just from legal moves, so they give no answers away. Tap one, or press Tab to take the first. The up
and down arrows choose another.

On touch screens a three-row letter pad replaces the phone's keyboard, which would hide half the globe. Spaces aren't
needed. **Compact letter pad** in the menu turns it off.

## Code

| File | What it does |
|---|---|
| `web/js/rules.js` | Rules, route finding, choosing rounds. No page code |
| `web/js/voyage.js` | Seafaring: its rules, and the ship's course |
| `web/js/names.js` | Matches typed names: aliases, accents, small typos |
| `web/js/globe.js` | three.js globe, general perspective view, versor drag, zoom, labels |
| `web/js/sun.js` | Turns game time into a date and the sun's position |
| `web/js/pad.js` | Letter pad for phones |
| `web/js/layers.js` | Streams and draws the terrain and city light tiles |
| `web/js/urban.js` | Makes the pattern of streets and buildings |
| `web/js/cities.js` | Chooses which cities to name at each zoom level, and places their labels |
| `web/js/waterlines.js` | Draws the rings along the coasts |
| `web/js/geometry.js` | Outlines and coasts to meshes on the sphere |
| `web/js/main.js` | Connects the game to the page |
| `web/img/` | Pictures for choosing a game |
| `test/` | `npm test` |

## Map data

`web/data/` is built from Natural Earth 1:10m (public domain) by `tools/build_data.py`, which takes about two minutes:

    uv venv --python 3.12 .venv && uv pip install --python .venv/bin/python shapely==2.2.0 numpy
    .venv/bin/python tools/build_data.py

It needs `ne_10m_admin_0_map_units.geojson` and `ne_10m_geography_marine_polys.geojson` from
<https://github.com/nvkelso/natural-earth-vector> in `data/raw/`.

Which places are separate, merged or left out is decided in `tools/places.py`. Natural Earth draws Crimea and Western
Sahara by who controls them, so `build_places()` in `tools/build_data.py` redraws those two. It also cuts Kaliningrad
Oblast off from the rest of Russia, so Poland and Lithuania don't border Russia. Water names, aliases and
which waters count as part of a bigger one (for messages only) are in `tools/waters.py`.

Names sit where Natural Earth puts them. A country merged from several of its units, such as Serbia, has no such point, so
`middle()` picks the spot nearest the centre of its biggest piece that isn't close to an edge.

`shores()` in the same file works out which edges of each outline are coast, for the water lines. Neighbours share their
borders exactly, so an edge that only one country has is coast. It leaves out river mouths under 3 km wide and a few gaps
between borders on land, such as Bir Tawil between Egypt and Sudan.

### Distances between coasts

`web/data/distances.json` holds the shortest distance between the coastlines of every two places, whichever waters lie
between. The limit on crossings goes by it. To rebuild it, after changing places in `build_data.py` (about two minutes):

    .venv/bin/python tools/build_distances.py

### Ports and sea lanes

`web/data/sea.json` is loaded when Seafaring is first chosen. To rebuild it, after `build_data.py` (about six minutes):

    .venv/bin/python tools/build_sea.py

Ports, canals and the points ships pass on their way into port are in `tools/ports.py`. The script finds which waters adjoin
and, inside each one, lanes between its neighbours, ports and middle that keep off the land. The game joins those up for the
waters you name, then smooths the result. A course can still brush a small island or a very narrow strait.

### Cities

`web/data/cities.json` lists about 64,000 cities, 18,500 of them inside 2,200 metro areas. It is loaded when Cities is first
turned on. To rebuild it, put `cities5000.txt` from <https://download.geonames.org/export/dump/cities5000.zip> and
`ne_10m_populated_places_simple.geojson` from Natural Earth in `data/raw/cities/`, get the night lights
(`tools/download_lights.sh`, below), and run:

    .venv/bin/python tools/build_cities.py

Cities and their populations are from GeoNames, and the populations of whole metro areas from Natural Earth. Neither says
which cities make up a metro area, so the script works it out. A city joins a bigger one in the same country when it is
close enough for the bigger one's size and, towards the edge, when the lights between them at night are unbroken. Capitals,
and big cities near the edge such as Kyoto beside Osaka, stay separate. The results are sensible groups, not official
ones. Names, corrections and exceptions are in `tools/cities.py`.

In `web/js/cities.js`, `leastPeople` sets how soon a city shows, `SPLIT_PX` how soon a metro area splits, and `APART` how
much room a city keeps clear of smaller ones. Where there is empty space, smaller cities show sooner, down to 1/`FILL` of the
usual size. The smaller they are, the more room they need, up to `ROOMY` more than usual.

### Map tiles

`web/tiles/` holds six zoom levels of 675-pixel WebP tiles, about 520 MB in all, with no file over 400 kB. The finest level
keeps the full detail of both sources, 240 pixels per degree (about 460 m). To rebuild:

    tools/download_layers.sh        # 5.4 GB into data/raw/
    uv pip install --python .venv/bin/python rasterio==1.5.2 pillow==13.0.0
    .venv/bin/python tools/build_tiles.py
    tools/download_lights.sh        # 180 MB into data/raw/
    .venv/bin/python tools/build_lights.py

City lights must be built last, because `build_tiles.py` starts `web/tiles/` afresh. Light dimmer than 48 out of 255
(`THRESHOLD` in `tools/build_lights.py`) is mostly glare around cities, so it is left out. What remains covers about 2% of
all land. Gas flares and other bright lights outside cities count as built up too.

The build takes about seven minutes and needs about 45 GB of free disk for working files in `data/raw/work/`, which can be
deleted afterwards.

## Publishing

Every push to `main` runs the tests and publishes `web/` to GitHub Pages (`.github/workflows/pages.yml`).

## License and credits

The code is under the [MIT License](LICENSE). It includes [three.js](https://threejs.org), also MIT
(`web/vendor/LICENSE`). The map data keeps its own terms:

- Borders, coasts and seas: [Natural Earth](https://www.naturalearthdata.com), public domain
- Imagery: [Blue Marble Next Generation](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/),
  NASA Earth Observatory
- City lights: [Black Marble 2016](https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps), NASA Earth
  Observatory
- Cities: [GeoNames](https://www.geonames.org), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), with names tidied,
  some populations corrected and cities grouped into metro areas. Metro populations: Natural Earth
- Ports: ranked by the American Association of Port Authorities, World Port Rankings 2016
- Elevation: [ETOPO 2022](https://doi.org/10.25921/fd45-gt74), NOAA National Centers for Environmental Information

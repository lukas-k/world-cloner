<img src="public/favicon.svg" width="64" height="64" alt="">

# World Cloner

Draw an area on a map and download it as a Minecraft world (Java Edition, or
Bedrock Edition for phones, tablets and Windows), with
real terrain, buildings, roads, water and trees. Everything is generated in the
browser; the only server-side code is a relay for one data source that browsers
may not read directly.

**Try it: https://worldcloner.app**

![Hallstatt, Austria, as a generated world: block houses with gabled roofs on a lake shore under a forested mountain](marketing/media/hallstatt-3d.jpg)

- **What is in and what is not:** [docs/feature-spec.md](docs/feature-spec.md)
- **Opens in:** Minecraft: Java Edition 1.21.1 and newer (the game upgrades the world on first open),
  or Minecraft: Bedrock Edition 1.26.70 and newer as a `.mcworld` (without the things only Java
  Edition can show: text, cars, maps, villagers, goals)

## How it works

1. The app downloads elevation tiles (Mapterhorn's laser surveys where it has
   them, else the world-wide Mapzen terrain tiles on AWS) and map
   features for the selected rectangle from two places at once: detailed
   OpenStreetMap data (Overpass API) and OpenFreeMap vector tiles. The detailed
   data is used when it arrives within 12 seconds; otherwise the world is built
   from the tiles, which are always there but coarser (see
   [the limits](docs/feature-spec.md#limits-worth-knowing)). Buildings also come
   from Overture Maps, which adds footprints traced from aerial imagery where
   nobody has mapped them by hand, and heights where nobody has tagged them.
   Land cover from satellite images (ESA WorldCover, 10 m) fills in what the
   map leaves open: where trees stand in gardens and along streams, which
   ground in a town is sealed, what grows where no land use is mapped. Browsers
   may not read those files directly, so the site asks its own `/api/landcover`,
   a small function that passes the needed part on. Tree heights measured from
   above (Meta and WRI, about 1 m) come the same way through `/api/canopy`:
   every peak in them is a tree, planted where it stands and as tall as it is.
   In the Netherlands every roof is the measured one (3DBAG: each roof face at
   its own slope and height); in much of Switzerland buildings have their
   measured eaves and ridge heights (swissBUILDINGS3D).
   Where open street photographs exist (Panoramax), up to 240 small ones are read
   for what the walls along the street are: brick, pale render, sandstone, white.
   All but the detailed OpenStreetMap data are fetched for a strip of 96 to 256
   blocks round the area as well, so that the world does not end at a cliff.
2. A web worker turns them into a grid of columns: ground height, surface,
   water level, building, decoration (`src/gen`).
   Where the player starts it stands a guide: a board of maps drawn from the
   finished world, a book, and goals for the places the map names (`src/gen/guide.ts`).
3. The columns are written as Anvil chunks and region files, with a `level.dat`
   whose overworld generates nothing outside the area, and zipped. For Bedrock
   Edition they are written as subchunks into a LevelDB instead
   (`src/gen/bedrock.ts`, `src/gen/leveldb.ts`), each block under its Bedrock
   name from a table generated from [GeyserMC's mappings](https://github.com/GeyserMC/mappings) (MIT).

| Path                                                                 | What it holds                                                |
| -------------------------------------------------------------------- | ------------------------------------------------------------ |
| `src/gen/features.ts`                                                | OpenStreetMap tags to roads, buildings, land cover           |
| `src/gen/tiles.ts`                                                   | The same from vector tiles (OpenMapTiles layers)             |
| `src/gen/overture.ts`                                                | Buildings and their heights from Overture Maps               |
| `src/gen/outline.ts`, `palette.ts`                                   | Wall directions of a footprint; colours to blocks            |
| `src/gen/landcover.ts`, `api/landcover.ts`                           | Satellite land cover, and the relay that fetches it          |
| `src/gen/canopy.ts`, `api/canopy.ts`, `trees.ts`                     | Measured tree heights and their relay; how trees grow        |
| `src/gen/biome.ts`, `look.ts`, `facade.ts`                           | Climate per column; regional looks; what stands out of walls |
| `src/gen/street.ts`, `interior.ts`                                   | Names, street furniture, cars and life; rooms and stairs     |
| `src/gen/terrain.ts`                                                 | Elevation cleanup, height fit, water, sea, default surface   |
| `src/gen/buildings.ts`, `vegetation.ts`, `structures.ts`             | Things standing on the ground                                |
| `src/gen/assemble.ts`, `chunk.ts`, `region.ts`, `nbt.ts`, `level.ts` | The Minecraft file formats                                   |
| `src/ui`, `src/App.tsx`                                              | Map, area selection, panel, install guide                    |

## Develop

```sh
npm install
npm run dev        # the app
npm test           # unit tests
npm run build      # type-check and production build
npm run e2e        # browser tests against `npm run preview` (needs Google Chrome)
```

`DETAIL=refuse node e2e/smoke.mjs <url>` (or `DETAIL=hang`) runs the browser
test with the detailed map servers turning the page away or never answering.
`BROWSER=firefox` or `BROWSER=webkit` runs the tests in those browsers
(`npx playwright-core install firefox webkit` first), `PHONE=1` as a phone.
`node e2e/large.mjs <url>` builds the largest world the app allows (2 km at
1 m per block).

Generate a world without the browser, same code path:

```sh
npm run generate -- 13.6447,47.5578,13.6547,47.5646 1 out "Hallstatt"
#                   west,south,east,north           scale  dir  name
```

`MAP_SOURCE=tiles` builds from the vector tiles only, `MAP_SOURCE=none` from
terrain alone. `GAME_MODE=survival` makes a survival world.

### Checking a world in the real game

`scripts/verify-server.py` loads a generated world in a Minecraft server and
checks known blocks with `/execute if block`. It needs a server jar from
Mojang, a matching Java, and your acceptance of the
[Minecraft EULA](https://aka.ms/MinecraftEULA):

```sh
python3 scripts/verify-server.py --accept-eula server.jar /path/to/java out
```

Worlds from this code were checked this way on 1.21.1, 1.21.5, 1.21.11, 26.1.2,
26.2 and 26.4.1.

For Bedrock Edition, `scripts/verify-bedrock.py` does the same with the official
Bedrock Dedicated Server, run in Docker (it is a Linux x86-64 program):

```sh
EDITION=bedrock npm run generate -- "13.6446,47.5578,13.6548,47.5646" 1 out Hallstatt
python3 scripts/verify-bedrock.py --accept-eula /path/to/bedrock-server out
```

Checked on Bedrock 1.26.71. `scripts/bedrock-blocks.ts` makes the table of
Bedrock names again when blocks are added or the game renames some.

### Pictures and video

The 3D pictures in `marketing/media` and the link preview `public/og.jpg` are
renders of generated worlds. To make them again after the look of worlds has
changed: generate the worlds, render them with
[BlueMap](https://bluemap.bluecolored.de) (`ignore-missing-light-data: true`
and `ambient-light: 1` in its map settings, because the worlds carry no light
data), start its web server, then use `scripts/media/shot.mjs` for stills,
`orbit.mjs` and `flow.mjs` for the two halves of the video, `compose.py` to
put everything together and `short.py` for the upright version of the video.
Each script says at its top how to call it.

## Data and credits

- Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL)
- Buildings also from [Overture Maps Foundation](https://overturemaps.org), which
  includes footprints by Microsoft, Google and Esri Community Maps contributors; names
  of shops, where the map has few, from Overture's places (Meta, Microsoft and others)
- Land cover: © [ESA WorldCover](https://esa-worldcover.org) project 2021, contains
  modified Copernicus Sentinel data (2021) processed by the ESA WorldCover consortium (CC BY 4.0)
- Tree heights: [High Resolution Canopy Height Maps](https://registry.opendata.aws/dataforgood-fb-forests/)
  by Meta and the World Resources Institute (CC BY 4.0)
- Roofs in the Netherlands: © [3DBAG by tudelft3d and 3DGI](https://docs.3dbag.nl/en/copyright/)
  (CC BY 4.0), cut into blocks
- Building heights in much of Switzerland: © [swisstopo](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices),
  swissBUILDINGS3D 3.0
- Wall colours of some buildings: read from street photographs by [Panoramax](https://panoramax.fr)
  contributors (CC BY-SA 4.0 or Licence Ouverte)
- Single trees, each of its kind, from the registers of six cities: Baumbestand Berlin
  (dl-de/zero-2-0); Straßenbaumkataster, Freie und Hansestadt Hamburg, BUKEA (dl-de/by-2-0);
  Baumkataster, Stadt Wien, data.wien.gv.at (CC BY 4.0); Les arbres, Ville de Paris (ODbL);
  Bomen, Gemeente Amsterdam; Forestry Tree Points, NYC Parks (NYC Open Data)
- Street furniture nobody mapped, when the visitor gives a token of their own:
  detections by [Mapillary](https://www.mapillary.com)
- Elevation: [Mapterhorn](https://mapterhorn.com/attribution) (open laser surveys of many
  countries) where available, else [Mapzen terrain tiles](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)
- Base map and vector tiles: [OpenFreeMap](https://openfreemap.org), © [OpenMapTiles](https://openmaptiles.org)
- Search: [Nominatim](https://nominatim.org) on openstreetmap.org, used within its
  [usage policy](https://operations.osmfoundation.org/policies/nominatim/): searches run
  when asked for, never while typing, at most one request a second

The code is under the [MIT licence](LICENSE).

Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.

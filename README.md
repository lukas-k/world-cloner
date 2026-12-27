<img src="public/favicon.svg" width="64" height="64" alt="">

# World Cloner

Draw an area on a map and download it as a Minecraft: Java Edition world, with
real terrain, buildings, roads, water and trees. Everything is generated in the
browser; there is no backend.

- **What is in and what is not:** [docs/feature-spec.md](docs/feature-spec.md)
- **Opens in:** Minecraft: Java Edition 1.18.2 and newer (the game upgrades the world on first open)

## How it works

1. The app downloads elevation tiles (Mapzen terrain tiles on AWS) and
   OpenStreetMap features (Overpass API) for the selected rectangle.
2. A web worker turns them into a grid of columns: ground height, surface,
   water level, building, decoration (`src/gen`).
3. The columns are written as Anvil chunks and region files, with a `level.dat`
   whose overworld generates nothing outside the area, and zipped.

| Path | What it holds |
| --- | --- |
| `src/gen/features.ts` | OpenStreetMap tags to roads, buildings, land cover |
| `src/gen/terrain.ts` | Elevation cleanup, height fit, water, sea, default surface |
| `src/gen/buildings.ts`, `vegetation.ts`, `structures.ts` | Things standing on the ground |
| `src/gen/assemble.ts`, `chunk.ts`, `region.ts`, `nbt.ts`, `level.ts` | The Minecraft file formats |
| `src/ui`, `src/App.tsx` | Map, area selection, panel, install guide |

## Develop

```sh
npm install
npm run dev        # the app
npm test           # unit tests
npm run build      # type-check and production build
npm run e2e        # browser tests against `npm run preview` (needs Google Chrome)
```

Generate a world without the browser, same code path:

```sh
npm run generate -- 13.6447,47.5578,13.6547,47.5646 1 out "Hallstatt"
#                   west,south,east,north           scale  dir  name
```

### Checking a world in the real game

`scripts/verify-server.py` loads a generated world in a Minecraft server and
checks known blocks with `/execute if block`. It needs a server jar from
Mojang, a matching Java, and your acceptance of the
[Minecraft EULA](https://aka.ms/MinecraftEULA):

```sh
python3 scripts/verify-server.py --accept-eula server.jar /path/to/java out
```

Worlds from this code were checked this way on 1.18.2, 1.21.11 and 26.4.1.

## Data and credits

- Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL)
- Elevation: [Mapzen terrain tiles](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)
- Base map: [OpenFreeMap](https://openfreemap.org), search: [Photon](https://photon.komoot.io)

Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.

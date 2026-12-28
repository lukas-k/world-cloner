# Posts, ready to use

Link in every post: `https://worldcloner.app`.

Before posting anywhere: read that community's rules on tools and
self-promotion on the day, because they change. If a community says no, skip
it. Every post says who made the tool, and where the question comes up or the
audience is technical, that an AI coding agent wrote most of the code. Some
communities and lists refuse AI-built projects (the awesome-openstreetmap list
does); respect that and do not post there.

Pictures and video are in `marketing/media`:

| File                          | Shows                                                        |
| ----------------------------- | ------------------------------------------------------------ |
| `world-cloner-demo.mp4`       | 22 s: move the area, build, then a flight around the village |
| `world-cloner-short.mp4`      | The same, upright (1080 x 1920) with name and address        |
| `hallstatt-map-and-world.jpg` | The map picture of the world next to the 3D view             |
| `hallstatt-3d.jpg`            | Hallstatt from the lake                                      |
| `goettingen-3d.jpg`           | Old town roofs, Göttingen                                    |
| `brooklyn-bridge-3d.jpg`      | Brooklyn Bridge over the East River                          |
| `matterhorn-3d.jpg`           | The Matterhorn at 10 m per block                             |

The 3D pictures are renders of the generated world files (made with BlueMap,
which uses the game's own block textures). Call them "render", not "in-game
screenshot".

---

## Reddit

One community per post, different picture each time, a few days apart.

### Players (for example r/Minecraft, if its rules allow tools that week)

**Title:** I made a free site that turns any real place into a Java world: this
is Hallstatt, Austria, straight from map data

**Media:** `world-cloner-demo.mp4`

**First comment (post it yourself right away):**

> I built this, with an AI coding agent writing most of the code (the source
> is public, it says so in the commits). You draw a rectangle on a map (up to
> 2 km at 1 block per metre, or up to 20 km at coarser scales), it downloads
> elevation and OpenStreetMap data and builds the world in your browser. No
> account, no mod, nothing to install: you get a zip to drop into your saves
> folder. Java Edition 1.18.2 or newer.
>
> What to expect: terrain, water, roads and forests are real. Houses stand
> where they really stand, with the right footprint and about the right height,
> but they are generic shells with a guessed roof, not copies of the real
> facades. Empty inside. Outside your rectangle the world is void.
>
> Link: https://worldcloner.app
>
> Tell me what your home town looks like. The weak spots I know of are houses
> standing at an angle to the grid, and bridges.

### Map people (r/openstreetmap)

**Title:** Your mapping, walkable: a browser tool that builds a Minecraft world
from OSM data and elevation tiles

**Media:** `hallstatt-map-and-world.jpg`

**Text:**

> I made a small web tool that takes a bounding box and writes a Minecraft:
> Java Edition world from it: buildings (footprint, `height` /
> `building:levels`, roof by type), highways with widths by class, railways,
> waterways, natural and landuse polygons, single trees and tree rows, and
> coastlines turned into sea. Terrain comes from the Mapzen terrain tiles.
>
> It runs entirely in the browser. Data comes from Overpass, with OpenFreeMap
> vector tiles as a fallback when Overpass is busy. Attribution is in the app
> and in a README inside every world.
>
> It makes it very visible how well a place is mapped: a village with
> `building:levels` everywhere looks right, one without is all the same
> height.
>
> https://worldcloner.app (free, no account). Source, MIT:
> https://github.com/lukas-k/world-cloner. I would like to hear where the tag
> handling is wrong.

### Makers (r/SideProject or r/webdev on its show-off day)

**Title:** A Minecraft world generator with no backend: the browser writes the
region files itself

**Media:** `world-cloner-demo.mp4`

**Text:**

> Static site, no server of mine. A web worker downloads elevation and map
> data, builds a column model, and writes Minecraft's Anvil region files, NBT
> and `level.dat` by hand, then zips them. A 2 x 2 km town with 5,000
> buildings takes about 7 seconds. I checked the output by loading worlds in
> the official server for three game versions.
>
> Written mostly by an AI coding agent (Claude) under my direction; the commits
> say so. https://worldcloner.app, source: https://github.com/lukas-k/world-cloner

---

## YouTube

Upload twice: `world-cloner-demo.mp4` as a normal video and
`world-cloner-short.mp4` as a Short.

**Title:** Turn any real place into a Minecraft world (free, in the browser)

**Description:**

> Draw an area on a map and download it as a Minecraft: Java Edition world,
> with real terrain, buildings, roads and water.
>
> Try it: https://worldcloner.app
>
> Shown: Hallstatt, Austria, 760 x 760 blocks at 1 block per metre. The fly-around
> is a 3D render of the generated world.
>
> Works with Java Edition 1.18.2 and newer. Map data (c) OpenStreetMap
> contributors.
>
> Not an official Minecraft product. Not approved by or associated with Mojang
> or Microsoft.

**Tags:** minecraft real world, minecraft map generator, openstreetmap
minecraft, real city in minecraft, minecraft java world download

**Channel name:** World Cloner. **Channel description:** the first and last
paragraph of the video description.

---

## Planet Minecraft

Three map projects, one per place, each with the world zip attached. Generate
them fresh from the site so they carry full detail.

**Hallstatt (Austria), 1:1 from real map data**

> The lakeside village of Hallstatt at 1 block per metre: 760 x 760 blocks,
> 185 buildings, real terrain from elevation data, the lake, roads and about
> 5,700 trees.
>
> Not hand-built. I generated it with World Cloner, a free site I made that
> turns any place into a world: https://worldcloner.app. Houses are in their
> real positions with their real footprints; walls and roofs are generic.
>
> Java Edition 1.18.2 or newer. Creative, cheats on. Outside the map the world
> is empty.
>
> Map data (c) OpenStreetMap contributors (ODbL). Elevation: Mapzen terrain
> tiles.

Same text shape for **Brooklyn Bridge and Lower Manhattan (1:1)** and **The
Matterhorn (1 block = 10 m)**, with their own numbers from the result screen.

---

## Hacker News

**Title:** Show HN: Draw a rectangle on a map, get a Minecraft world (all in the
browser)

**URL:** https://worldcloner.app

**First comment:**

> I wanted my home town as a Minecraft world without installing a mod or
> running a server-side pipeline. This is a static page: a web worker fetches
> Terrarium elevation tiles and OpenStreetMap data (Overpass, with OpenFreeMap
> vector tiles as fallback), rasterises everything into a per-column model and
> writes the Anvil region files and level.dat itself. The world is in the
> 1.18.2 format, which every later version upgrades on load.
>
> Things that were harder than expected: the sea (OSM has coastlines, not sea
> polygons, so it is a flood fill with a vote on which side is water), broken
> elevation tiles around Manhattan, and bridges that are split into several
> ways.
>
> Limits: houses are generic shells on real footprints; every pitched roof is
> a gable along the longer grid axis; bridges ramp straight from bank to bank.
> 2048 blocks per side at most.
>
> Source (TypeScript, MIT): https://github.com/lukas-k/world-cloner. Most of
> the code was written by an AI coding agent (Claude) that I directed and
> checked; the commits are marked.

---

## Mastodon

> I made a free web tool that turns any place on the map into a Minecraft:
> Java Edition world: real terrain, buildings, roads and water from
> #OpenStreetMap data, built entirely in your browser.
>
> This is Hallstatt, Austria.
>
> https://worldcloner.app
>
> #Minecraft #OSM #gischat #mapping

**Media:** `hallstatt-map-and-world.jpg`, with the description "Left: a
top-down map of a lakeside village made of blocks. Right: the same village in
3D, block houses with pitched roofs on a lake shore under a forested mountain."

## weeklyOSM

Send through their submission form, section "Software" or "Did you know":

> World Cloner (https://worldcloner.app) is a free browser tool that turns a
> bounding box of OpenStreetMap data and elevation tiles into a Minecraft: Java
> Edition world, without a server or an account.

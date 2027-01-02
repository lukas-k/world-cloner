# World Cloner: feature spec

Draw an area on a map, get it back as a Minecraft: Java Edition world.

The user is someone who plays Minecraft on a computer and wants to walk around
their own town, a holiday spot or a famous place. Success is: they recognise the
place in the game, and getting there took a few minutes and no technical
knowledge.

## How features were rated

Value is what it adds for that user (1 to 5). Cost is build and upkeep effort
(1 to 5). A feature is in when value clearly beats cost, or when the product
does not work without it.

## In

| Feature                                                      | Value | Cost | Why                                                                                                                                                  |
| ------------------------------------------------------------ | ----- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Map with place search                                        | 5     | 1    | Nobody finds their street by panning from a world view.                                                                                              |
| Rectangle area: draw, move, resize                           | 5     | 2    | The core input. A rectangle is what a Minecraft world is anyway.                                                                                     |
| Example area on first load                                   | 4     | 1    | One click to a first result; shows what a selection looks like.                                                                                      |
| Live size readout in blocks, chunk grid                      | 4     | 1    | Tells the user how big the world will be before they wait for it.                                                                                    |
| Real terrain from elevation data                             | 5     | 3    | Without it every place is a flat plate.                                                                                                              |
| Buildings with height, walls, windows, flat or gabled roofs  | 5     | 3    | Buildings are how people recognise a place.                                                                                                          |
| Roads, paths, rails, bridges                                 | 5     | 3    | The skeleton of any town; bridges keep rivers from being dammed.                                                                                     |
| Rivers, lakes, sea                                           | 5     | 4    | Water defines most places people pick (coasts, river towns, lakes).                                                                                  |
| Forests, parks, fields, single trees                         | 4     | 2    | Cheap, and turns grey-green plates into landscape.                                                                                                   |
| Rock and snow from slope and altitude                        | 3     | 1    | Makes mountains read as mountains where the map has no land cover.                                                                                   |
| Detail choice: 1, 2, 5 or 10 m per block                     | 4     | 2    | 1 m shows houses but caps at 2 km; coarser scales fit a valley or island.                                                                            |
| Automatic height fit                                         | 4     | 1    | Mountains taller than the world are squeezed instead of cut off, and the user is told.                                                               |
| Cleanup of broken elevation data                             | 4     | 2    | Source tiles have trenches and spikes that would otherwise ruin coastal cities.                                                                      |
| Creative or survival                                         | 3     | 1    | One switch; cheats are on either way.                                                                                                                |
| World name, suggested from the place                         | 3     | 1    | It is what shows in the game's world list.                                                                                                           |
| Top-down preview, laid over the map                          | 4     | 2    | Proof it worked before installing anything. Doubles as the world icon.                                                                               |
| Zip download of a ready saves folder                         | 5     | 1    | The deliverable.                                                                                                                                     |
| Install steps after download, per operating system           | 5     | 1    | Asked for; the saves folder is the one step people get stuck on.                                                                                     |
| Second map source (vector tiles) when the detailed one fails | 5     | 3    | The public OpenStreetMap query servers are often busy and turn some websites away altogether. Without a fallback, worlds come out without buildings. |
| Buildings mapped in parts, real roof shapes, mapped colours  | 5     | 4    | Landmarks are what people look for first. Built as one block, a cathedral is a glass tower.                                                          |
| Buildings and heights from Overture Maps                     | 5     | 3    | Outside well-mapped regions most buildings are missing from OpenStreetMap, and most heights everywhere. Jaipur: 73 buildings mapped, 1,053 traced.   |
| Land cover from satellite images (ESA WorldCover)            | 5     | 3    | The map says where houses and roads are, not what is between them. Without it every town stands on a lawn and gardens have no trees.                 |
| Hedges, fences, garden walls and town walls                  | 3     | 2    | Mapped in many towns; they are what divides a street of houses into plots.                                                                           |
| Regional looks for unmapped houses                           | 4     | 2    | Most houses carry no word on colour or roof. One palette for the whole world made Zermatt's chalets orange brick.                                    |
| Streets: surfaces, pavements, markings, crossings, lamps     | 4     | 3    | Roads were one dark band. At walking height the street is most of what a player sees.                                                                |
| Bridges as structures: one deck, parapets, piers, arches     | 4     | 3    | A river bridge was a row of slabs on posts. Mapped arch, truss, suspension and cable-stayed bridges are built as such.                               |
| Names to read: streets, house numbers, shops, stops          | 5     | 3    | A town without a word in it is a model. Names come from the map only; none is made up.                                                               |
| Street furniture, parked cars, people and animals            | 4     | 3    | Hydrants, bins, post boxes, bus stops, traffic lights, power lines where mapped. Cars, villagers and cattle are typical, not a record.               |
| Furnished interiors, stairs, light; survival-ready           | 4     | 3    | Through every window was an empty shell with no way upstairs. Now houses are places, and loot, beds and trades make survival play possible.          |
| Doors, paired windows, floors inside                         | 3     | 2    | Houses were shells without a way in. A door towards the street and a floor per storey make them places.                                              |
| Fields with different crops                                  | 3     | 1    | Mapped farmland is one shape for many fields; as one crop, or as bare soil, it looked like nothing on earth.                                         |
| Laser-survey elevation where it exists (Mapterhorn)          | 4     | 2    | 1 to 2 m instead of 10 to 30 m: road cuttings, banks and dikes are in the data. Much of Europe and North America has it.                             |
| Terrain-only fallback when every map server fails            | 3     | 1    | Last resort; a clear notice beats an error.                                                                                                          |
| Opens in Minecraft 1.21.1 and everything newer               | 5     | 2    | One format, upgraded by the game itself. Checked against real servers.                                                                               |
| Bedrock Edition worlds (.mcworld)                            | 4     | 4    | Phones, tablets and Minecraft for Windows are where most players are. The same blocks under Bedrock's names, checked in the official Bedrock server. |

## Out, and why

| Feature                                        | Value | Cost | Why not                                                                          |
| ---------------------------------------------- | ----- | ---- | -------------------------------------------------------------------------------- |
| Freehand or polygon areas                      | 2     | 3    | The world is rectangular; the leftover corners would be empty.                   |
| Accounts, saved worlds, share links            | 1     | 4    | Needs a backend and storage. A world rebuilds in seconds.                        |
| Server-side generation                         | 1     | 4    | Hosting limits and cost for no gain: the browser does it in seconds.             |
| Caves, ores, generated terrain around the area | 2     | 3    | The point is the real place. Outside the area the world is empty.                |
| Biomes and weather matched to climate          | 2     | 3    | Mostly invisible; one temperate biome keeps grass and water colours predictable. |
| 3D preview in the browser                      | 3     | 4    | The game is the 3D preview. The top-down picture answers "did it work".          |
| Satellite imagery colours                      | 2     | 4    | Licensing, and photo colours make poor block choices.                            |
| Areas above 20 km                              | 2     | 3    | World size and download grow fast; at 10 m per block detail is already gone.     |
| Street names, signs, map markers               | 2     | 3    | Needs block entities and placement rules; little gain while walking.             |
| Search suggestions while typing                | 2     | 2    | The free search service forbids it. Type, press Enter, pick.                     |
| Own proxy or mirror for the detailed map data  | 3     | 4    | A server to run and pay for. The tile fallback covers the gap.                   |

## Limits worth knowing

- Longest side: 2048 blocks (2 km at 1 m per block, 20 km at 10 m).
- Round the chosen area the world goes on for another 96 to 256 blocks, so that a
  player at the edge of the area looks at land and not into nothing. That land has its
  true heights, ground cover, trees, roads, water and buildings, but from the coarser
  sources only: no street names, shops, street furniture, fences or mapped roof shapes
  there. The size shown is that of the area without it.
- Buildings are drawn at 1 m and 2 m per block. At 5 m and 10 m towns become a texture.
- Elevation comes from laser surveys of 1 to 2 m where a country has published one
  (much of Europe and North America); elsewhere it is 10 to 30 m, and in downtowns with
  very tall buildings the ground can then be bumpy, because the survey saw roofs.
- Fronts get their depth from what the region usually has (eaves, shutters, balconies,
  chimneys, dormers, stone footings), by chance per building. None of it is mapped for a
  single house, so it is typical, not a likeness.
- Inside, each building has a staircase, light in its ceilings and furniture that
  fits what it is (a home, a shop of some kind, a cafe, an office, a church). No room
  is a record of a real one, and there are no partition walls. Chests hold what the
  game's village chests hold, beds work, and villagers take up the trades whose
  benches they find, so a world can be played in survival. Each building has one door
  (more where entrances are mapped), in the wall nearest a street.
- A path runs from every door to the nearest street, four in ten of them wide enough
  for a car; beds of flowers and bushes line the walls of some houses; reeds, tall grass
  and water lilies grow at the edge of water outside towns. These are made up: they are
  what a garden or a bank has, not what this one has.
- Where the player starts stands a guide: a board of maps of the whole area, a book on
  a lectern, and a chest with the book and a map to carry. The book says where on
  Earth this is, how large a block is, whose data the world is made of, and lists up
  to eight places to see, by the names the map gives them: churches, castles, museums,
  town halls, stations, parks, peaks. Which ones is a rule of thumb (what kind of thing
  it is, whether it has an encyclopedia article, how large it is), not a judgement.
  A click on a name takes the player there; reaching a place on foot ticks it off under
  Advancements. The board, the book and the chest are the only things in a world that
  are not a picture of the place.
- The game changed how goals are written three times between 1.21.1 and 26.4. A world
  carries them in each form, for the versions known to read it (checked in 1.21.1,
  1.21.5, 1.21.11, 26.1.2, 26.2 and 26.4.1). A newer game that reads none of them
  opens the world without goals rather than refusing it.
- Railway tracks can be ridden by minecart: rails bend and climb with the track, a
  driven piece every 26 blocks keeps a cart going, and a cart waits at each station.
  Points are not built, so at a junction a cart takes the track its rail happens to
  join.
- Which crop grows in which field is chance; that there are fields of about that size
  is not.
- In the Netherlands roofs are not guessed: every building takes the roof faces of the
  national 3D register (3DBAG, from the laser survey), so ridges, lean-tos, dormers and
  the steps of a block of several heights are where they are. Areas of more than 2,500
  buildings keep guessed roofs (the download would be too large), as does the land round
  the area. In the parts of Switzerland covered by swissBUILDINGS3D 3.0 (Bern, Zurich,
  Lucerne, the Bernese Oberland; not yet Geneva, Valais) buildings take their measured
  height and roof height; the shape of the roof is still the mapped or the usual one.
- Where nobody mapped what a building's walls are, street photographs (Panoramax) are
  asked: from small copies of up to 240 of them, the strip of wall above the shop fronts
  is read for each building two photographs agree on, and sorted into brick, dark brick,
  ochre, sandstone or white. On a street in Amsterdam about four in five came out right
  by eye, and only a few dozen buildings of a thousand were seen well enough to say; the
  rest keep the wall usual for the region. Grey is never read from a photograph: glass,
  shade and concrete all look it.
- In Berlin, Hamburg, Vienna, Paris, Amsterdam and New York every tree the city has on
  its books stands in the world, of its kind (as near as thirteen kinds of tree come to
  some two hundred) and, where the register says, its height. Other cities keep such
  registers too; these six are the ones that can be asked by area from a web page.
  Elsewhere about one mapped tree in twenty says what it is.
- Mapillary's detections (benches, street lamps, hydrants, bins, post boxes, bicycle
  stands, traffic lights, utility poles, zebra crossings) are added where nobody mapped
  the thing, for visitors who paste their own Mapillary access token; Mapillary gives
  its data to token holders only. The token is kept in the visitor's browser and sent to
  Mapillary alone. This path follows Mapillary's documentation and is tested against
  made-up tiles; it has not been run against the live service, for want of a token.
- A Bedrock Edition world has the land, the streets, the buildings and their insides,
  chests (empty), beds, and the guide's book on its lectern. It has not what Java
  Edition shows with entities: names and numbers to read, cars, overhead wires, the
  maps on the board (which stands empty), villagers and animals, and the goals. It
  needs Bedrock 1.26.70 or newer, whose names for blocks it uses. Consoles cannot
  import world files at all; that is the consoles' rule, not this project's.
- Roofs follow the mapped shape (gabled, hipped, pyramidal, dome, lean-to and more)
  and height. Where no shape is mapped, houses get a gabled roof with the ridge along
  their length. Walls at an angle to the grid are stepped; that is what blocks do.
- Where colour, material and roof are not mapped, houses take the look of their part of
  the world (fourteen rough regions: chalets in the high Alps, brick and slate round the
  North Sea, flat roofs in South Asia). Within a region the choice is by chance, so a
  street is plausible, not a likeness.
- Buildings mapped in parts (towers, naves, setbacks) are built part by part. An
  ornament floating above another part (a finial, a cross) is left out: a column of
  the world holds one body.
- Sealed ground rises in half blocks (slabs), so a sloping street is walked up, not
  jumped up; pavements lie half a block above their road. Grass has no half block, so a
  lawn still steps by whole blocks.
- Text, cars and wires are display entities (free-standing shapes and text), which is
  why worlds need 1.21. Cars are solid but cannot be driven. Street names stand where
  two named streets meet; house numbers are over the door of the house they belong to.
- Shops get a glass front, a way in and their name. Where the map has fewer than a
  dozen shops to the square kilometre, names also come from Overture's list of places
  (business listings), which can be out of date.
- Pavements are laid where mapped, and otherwise along streets with houses on them.
  Street lamps stand where mapped; where none are mapped in the whole area, one every
  26 m on the pavements. Bridge piers stand at even distances, not where the real ones
  are, and a bridge's structure is built only if it is mapped.
- Trees stand where a map of tree heights measured from above has its peaks, and are
  as tall as it says (to a metre or two; it can take a tall hedge for a row of trees).
  Their kind follows the region and the mapped leaf type; the species of one tree is
  known only where it is mapped. Without that data, trees are spread over ground that
  satellite land cover shows under trees. A copy of the site served as plain files has
  no relay for either and builds without them.
- Each column has a biome chosen from latitude, height and ground: it sets the green of
  grass and leaves, rain or snow, sounds and wild animals. It is the climate in broad
  strokes, not the weather of the place.
- Map data is OpenStreetMap: a place is as detailed as its mappers made it. Where few
  buildings are mapped, Overture Maps adds footprints traced from aerial imagery;
  those have a shape and sometimes a height, nothing more.
- When the detailed map server does not answer in 12 seconds, roads, water and land
  cover come from vector tiles instead, and the result says so. Such a world has no
  single trees or tree rows; buildings then come from Overture Maps (from the vector
  tiles if that fails too, where houses that touch become one building). Building it
  again later usually gets the full detail.
- Bridges ramp in a straight line between the ground at their two ends. A bridge that
  really arches high over the water is lower in the game.

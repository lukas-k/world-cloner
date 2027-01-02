// Block registry. Every block state the generator can place gets a small
// integer id; chunks store ids and translate to palette entries on write.
// Names are the Java Edition 1.21.1 ones (newer versions rename on load).

export interface BlockDef {
  name: string;
  props?: Record<string, string>;
  /** Top-down map colour for the preview, 0xRRGGBB. */
  color: number;
}

const defs: BlockDef[] = [];
const BLOCKS_SO_FAR = defs;

function def(name: string, color: number, props?: Record<string, string>): number {
  defs.push({ name: `minecraft:${name}`, props, color });
  return defs.length - 1;
}

export const AIR = def('air', 0x000000);
export const BEDROCK = def('bedrock', 0x555555);
export const DEEPSLATE = def('deepslate', 0x505053);
export const STONE = def('stone', 0x8a8a8a);
export const DIRT = def('dirt', 0x86603f);
export const GRASS_BLOCK = def('grass_block', 0x6fa54a);
export const PODZOL = def('podzol', 0x6a5330);
export const COARSE_DIRT = def('coarse_dirt', 0x775638);
export const SAND = def('sand', 0xdccfa0);
export const SANDSTONE = def('sandstone', 0xd5c797);
export const GRAVEL = def('gravel', 0x8b8683);
export const SNOW_BLOCK = def('snow_block', 0xf4f8f8);
export const PACKED_ICE = def('packed_ice', 0xa6c4ee);
export const WATER = def('water', 0x3f76c9);
export const FARMLAND = def('farmland', 0x70492a, { moisture: '7' });
export const DIRT_PATH = def('dirt_path', 0x9a7e4d);
export const MOSS_BLOCK = def('moss_block', 0x5b7a2d);
export const GRAY_CONCRETE = def('gray_concrete', 0x4f5357);
export const LIGHT_GRAY_CONCRETE = def('light_gray_concrete', 0x8c8c86);
export const WHITE_CONCRETE = def('white_concrete', 0xd6dadb);
export const POLISHED_ANDESITE = def('polished_andesite', 0x9da09c);
export const ANDESITE = def('andesite', 0x8f8f8e);
export const SMOOTH_STONE = def('smooth_stone', 0xa3a3a3);
export const STONE_BRICKS = def('stone_bricks', 0x7d7d7d);
export const BRICKS = def('bricks', 0x9a5f4d);
export const WHITE_TERRACOTTA = def('white_terracotta', 0xd3b4a2);
export const TERRACOTTA = def('terracotta', 0x9b5f45);
export const LIGHT_GRAY_TERRACOTTA = def('light_gray_terracotta', 0x886b62);
export const YELLOW_TERRACOTTA = def('yellow_terracotta', 0xbb8624);
export const BROWN_TERRACOTTA = def('brown_terracotta', 0x4e3424);
export const RED_TERRACOTTA = def('red_terracotta', 0x8f3e2f);
export const GRAY_TERRACOTTA = def('gray_terracotta', 0x3b2b25);
export const SMOOTH_SANDSTONE = def('smooth_sandstone', 0xdfd4a8);
export const DEEPSLATE_TILES = def('deepslate_tiles', 0x38383a);
export const RED_NETHER_BRICKS = def('red_nether_bricks', 0x47080a);
export const SPRUCE_PLANKS = def('spruce_planks', 0x745533);
export const OAK_PLANKS = def('oak_planks', 0xa5864f);
export const GLASS = def('glass', 0xc5e3ea);
export const LIGHT_BLUE_STAINED_GLASS = def('light_blue_stained_glass', 0x6f9fd8);
export const GRAY_STAINED_GLASS = def('gray_stained_glass', 0x55585c);
export const CYAN_STAINED_GLASS = def('cyan_stained_glass', 0x4f8296);
export const OAK_LOG = def('oak_log', 0x6b5231, { axis: 'y' });
export const BIRCH_LOG = def('birch_log', 0xd8d6cd, { axis: 'y' });
export const SPRUCE_LOG = def('spruce_log', 0x3b2912, { axis: 'y' });
export const OAK_LEAVES = def('oak_leaves', 0x3f7a26, { persistent: 'true' });
export const BIRCH_LEAVES = def('birch_leaves', 0x5f8f3c, { persistent: 'true' });
export const SPRUCE_LEAVES = def('spruce_leaves', 0x2f5a37, { persistent: 'true' });
export const SHORT_GRASS = def('short_grass', 0x79ad52);
export const FERN = def('fern', 0x5f8f42);
export const DANDELION = def('dandelion', 0xe9d53a);
export const POPPY = def('poppy', 0xc9352b);
export const OXEYE_DAISY = def('oxeye_daisy', 0xe4e7e0);
export const CORNFLOWER = def('cornflower', 0x4a6fd6);
export const WHEAT_RIPE = def('wheat', 0xc9a94a, { age: '7' });
export const WHEAT_YOUNG = def('wheat', 0x6f9a2e, { age: '3' });
export const POTATOES = def('potatoes', 0x4f9a3a, { age: '7' });
export const CARROTS = def('carrots', 0x3f8f2f, { age: '7' });
export const BEETROOTS = def('beetroots', 0x57873a, { age: '3' });
export const RAIL_NS = def('rail', 0x6f6a60, { shape: 'north_south' });
export const RAIL_EW = def('rail', 0x6f6a60, { shape: 'east_west' });
export const COBBLESTONE = def('cobblestone', 0x7b7b7b);

export const GRANITE = def('granite', 0x956755);
export const ACACIA_PLANKS = def('acacia_planks', 0xa85a32);
export const DARK_OAK_PLANKS = def('dark_oak_planks', 0x432b14);
export const NETHER_BRICKS = def('nether_bricks', 0x2d1719);

/** A roofing material: the full block, its stairs rising towards north, east, south and west, and its lower slab. */
export interface RoofSet {
  block: number;
  stairs: [number, number, number, number];
  slab: number;
}

function roofSet(block: number, base: string): RoofSet {
  const color = defs[block].color;
  const stairs = ['north', 'east', 'south', 'west'].map((facing) => def(`${base}_stairs`, color, { facing, half: 'bottom', shape: 'straight', waterlogged: 'false' }));
  return { block, stairs: stairs as RoofSet['stairs'], slab: def(`${base}_slab`, color, { type: 'bottom', waterlogged: 'false' }) };
}

// Walls and roofs of particular kinds of building.
export const POLISHED_DIORITE = def('polished_diorite', 0xc1c1c3);
export const DIORITE = def('diorite', 0xbdbcbd);
export const CUT_SANDSTONE = def('cut_sandstone', 0xd9cc9e);
export const RED_SANDSTONE = def('red_sandstone', 0xba631d);
export const QUARTZ_BLOCK = def('quartz_block', 0xece6df);
export const SMOOTH_QUARTZ = def('smooth_quartz', 0xece6df);
export const BLACKSTONE = def('blackstone', 0x2a2329);
export const POLISHED_BLACKSTONE_BRICKS = def('polished_blackstone_bricks', 0x302a31);
export const DEEPSLATE_BRICKS = def('deepslate_bricks', 0x464646);
export const COBBLED_DEEPSLATE = def('cobbled_deepslate', 0x4d4d50);
export const POLISHED_DEEPSLATE = def('polished_deepslate', 0x484849);
export const MOSSY_COBBLESTONE = def('mossy_cobblestone', 0x6e765f);
export const MOSSY_STONE_BRICKS = def('mossy_stone_bricks', 0x737969);
export const END_STONE_BRICKS = def('end_stone_bricks', 0xdbe0a2);
export const PURPUR_BLOCK = def('purpur_block', 0xaa7eaa);
export const PRISMARINE_BRICKS = def('prismarine_bricks', 0x63ac9e);
export const DARK_PRISMARINE = def('dark_prismarine', 0x335b4b);
export const CUT_COPPER = def('cut_copper', 0xbf6a50);
export const WEATHERED_CUT_COPPER = def('weathered_cut_copper', 0x6d9a6e);
export const OXIDIZED_CUT_COPPER = def('oxidized_cut_copper', 0x4f9a7e);
export const BIRCH_PLANKS = def('birch_planks', 0xc0af79);
export const JUNGLE_PLANKS = def('jungle_planks', 0xa07351);
export const CRIMSON_PLANKS = def('crimson_planks', 0x653147);
export const WARPED_PLANKS = def('warped_planks', 0x2b6963);
export const TUFF = def('tuff', 0x6c6d66);
export const POLISHED_GRANITE = def('polished_granite', 0x9a6b59);
export const CALCITE = def('calcite', 0xdfe0dc);
export const DRIPSTONE_BLOCK = def('dripstone_block', 0x866b5c);
export const BLACK_CONCRETE = def('black_concrete', 0x080a0f);
export const BROWN_CONCRETE = def('brown_concrete', 0x603b1f);
export const RED_CONCRETE = def('red_concrete', 0x8e2020);
export const ORANGE_CONCRETE = def('orange_concrete', 0xe06100);
export const YELLOW_CONCRETE = def('yellow_concrete', 0xf0af15);
export const LIME_CONCRETE = def('lime_concrete', 0x5ea818);
export const GREEN_CONCRETE = def('green_concrete', 0x495b24);
export const CYAN_CONCRETE = def('cyan_concrete', 0x157788);
export const LIGHT_BLUE_CONCRETE = def('light_blue_concrete', 0x2389c6);
export const BLUE_CONCRETE = def('blue_concrete', 0x2c2e8f);
export const PURPLE_CONCRETE = def('purple_concrete', 0x641f9c);
export const MAGENTA_CONCRETE = def('magenta_concrete', 0xa9309f);
export const PINK_CONCRETE = def('pink_concrete', 0xd5658e);
export const BLACK_TERRACOTTA = def('black_terracotta', 0x251610);
export const ORANGE_TERRACOTTA = def('orange_terracotta', 0xa15325);
export const LIME_TERRACOTTA = def('lime_terracotta', 0x677534);
export const GREEN_TERRACOTTA = def('green_terracotta', 0x4c532a);
export const CYAN_TERRACOTTA = def('cyan_terracotta', 0x565b5b);
export const LIGHT_BLUE_TERRACOTTA = def('light_blue_terracotta', 0x716c89);
export const BLUE_TERRACOTTA = def('blue_terracotta', 0x4a3b5b);
export const PURPLE_TERRACOTTA = def('purple_terracotta', 0x764656);
export const MAGENTA_TERRACOTTA = def('magenta_terracotta', 0x95586c);
export const PINK_TERRACOTTA = def('pink_terracotta', 0xa14e4e);
export const GOLD_BLOCK = def('gold_block', 0xf6d03d);
export const IRON_BLOCK = def('iron_block', 0xdcdcdc);
export const WHITE_STAINED_GLASS = def('white_stained_glass', 0xe6ecef);
export const LIGHT_GRAY_STAINED_GLASS = def('light_gray_stained_glass', 0xa0a4a8);
export const BLUE_STAINED_GLASS = def('blue_stained_glass', 0x3b4fa8);
export const PURPLE_STAINED_GLASS = def('purple_stained_glass', 0x7a43a8);
export const YELLOW_STAINED_GLASS = def('yellow_stained_glass', 0xd8c84a);
export const BROWN_STAINED_GLASS = def('brown_stained_glass', 0x6a4c35);
export const BLACK_STAINED_GLASS = def('black_stained_glass', 0x222226);
export const GREEN_STAINED_GLASS = def('green_stained_glass', 0x5a7a34);

/**
 * Everything that can cover a pitched roof. Most of it comes with stairs and
 * a slab, so slopes of one block per block and of half a block can be laid.
 */
export const ROOF_SETS: readonly RoofSet[] = [
  roofSet(BRICKS, 'brick'),
  roofSet(RED_NETHER_BRICKS, 'red_nether_brick'),
  roofSet(ACACIA_PLANKS, 'acacia'),
  roofSet(GRANITE, 'granite'),
  roofSet(DARK_OAK_PLANKS, 'dark_oak'),
  roofSet(NETHER_BRICKS, 'nether_brick'),
  roofSet(DEEPSLATE_TILES, 'deepslate_tile'),
  roofSet(STONE, 'stone'),
  roofSet(STONE_BRICKS, 'stone_brick'),
  roofSet(COBBLESTONE, 'cobblestone'),
  roofSet(MOSSY_COBBLESTONE, 'mossy_cobblestone'),
  roofSet(MOSSY_STONE_BRICKS, 'mossy_stone_brick'),
  roofSet(ANDESITE, 'andesite'),
  roofSet(POLISHED_ANDESITE, 'polished_andesite'),
  roofSet(DIORITE, 'diorite'),
  roofSet(POLISHED_DIORITE, 'polished_diorite'),
  roofSet(SANDSTONE, 'sandstone'),
  roofSet(SMOOTH_SANDSTONE, 'smooth_sandstone'),
  roofSet(RED_SANDSTONE, 'red_sandstone'),
  roofSet(QUARTZ_BLOCK, 'quartz'),
  roofSet(SMOOTH_QUARTZ, 'smooth_quartz'),
  roofSet(BLACKSTONE, 'blackstone'),
  roofSet(POLISHED_BLACKSTONE_BRICKS, 'polished_blackstone_brick'),
  roofSet(DEEPSLATE_BRICKS, 'deepslate_brick'),
  roofSet(COBBLED_DEEPSLATE, 'cobbled_deepslate'),
  roofSet(POLISHED_DEEPSLATE, 'polished_deepslate'),
  roofSet(END_STONE_BRICKS, 'end_stone_brick'),
  roofSet(PURPUR_BLOCK, 'purpur'),
  roofSet(PRISMARINE_BRICKS, 'prismarine_brick'),
  roofSet(DARK_PRISMARINE, 'dark_prismarine'),
  roofSet(CUT_COPPER, 'cut_copper'),
  roofSet(WEATHERED_CUT_COPPER, 'weathered_cut_copper'),
  roofSet(OXIDIZED_CUT_COPPER, 'oxidized_cut_copper'),
  roofSet(TUFF, 'tuff'),
  roofSet(POLISHED_GRANITE, 'polished_granite'),
  roofSet(OAK_PLANKS, 'oak'),
  roofSet(SPRUCE_PLANKS, 'spruce'),
  roofSet(BIRCH_PLANKS, 'birch'),
  roofSet(JUNGLE_PLANKS, 'jungle'),
  roofSet(CRIMSON_PLANKS, 'crimson'),
  roofSet(WARPED_PLANKS, 'warped'),
];

/**
 * A fence, a garden wall or a row of bars in each of the sixteen ways it can
 * join its neighbours. The game works these joints out when a block is placed
 * by hand; in a written world they have to be right from the start. Index:
 * north 1 + east 2 + south 4 + west 8.
 */
function joined(name: string, color: number, wall: boolean): number[] {
  const ids: number[] = [];
  for (let mask = 0; mask < 16; mask++) {
    const side = (bit: number) => (wall ? (mask & bit ? 'low' : 'none') : mask & bit ? 'true' : 'false');
    const props: Record<string, string> = { east: side(2), north: side(1), south: side(4), west: side(8), waterlogged: 'false' };
    // A wall running straight through has no post; every other piece of wall does.
    if (wall) props.up = mask === 5 || mask === 10 ? 'false' : 'true';
    ids.push(def(name, color, props));
  }
  return ids;
}

export const OAK_FENCE = joined('oak_fence', 0xa5864f, false);
export const SPRUCE_FENCE = joined('spruce_fence', 0x745533, false);
export const IRON_BARS = joined('iron_bars', 0x8c8c8c, false);
export const COBBLESTONE_WALL = joined('cobblestone_wall', 0x7b7b7b, true);
export const STONE_BRICK_WALL = joined('stone_brick_wall', 0x7d7d7d, true);
export const BRICK_WALL = joined('brick_wall', 0x9a5f4d, true);
export const ANDESITE_WALL = joined('andesite_wall', 0x8f8f8e, true);

/** A door as its lower and upper half, each for the four ways it can face (north, east, south, west). */
function door(name: string, color: number): { lower: number[]; upper: number[]; lowerRight: number[]; upperRight: number[] } {
  const half = (which: string, hinge: string) =>
    ['north', 'east', 'south', 'west'].map((facing) => def(name, color, { facing, half: which, hinge, open: 'false', powered: 'false' }));
  return { lower: half('lower', 'left'), upper: half('upper', 'left'), lowerRight: half('lower', 'right'), upperRight: half('upper', 'right') };
}
export const DOORS = [door('oak_door', 0x8f7748), door('spruce_door', 0x6a5030), door('dark_oak_door', 0x4a3520)];

export const SMOOTH_STONE_SLAB = def('smooth_stone_slab', 0xa3a3a3, { type: 'bottom', waterlogged: 'false' });

/** The lower slab of every block that has one: half a step on ground of that block. */
export const SLAB_OF = new Map<number, number>([...ROOF_SETS.map((set): [number, number] => [set.block, set.slab]), [SMOOTH_STONE, SMOOTH_STONE_SLAB]]);

/** Panes of each kind of glass, in the sixteen ways a pane joins its neighbours (see `joined`). A pane sits in the middle of its block, so a window of panes is set back in the wall. */
export const PANE_OF = new Map<number, number[]>([
  [GLASS, joined('glass_pane', 0xc5e3ea, false)],
  ...(
    [
      [WHITE_STAINED_GLASS, 'white'],
      [LIGHT_GRAY_STAINED_GLASS, 'light_gray'],
      [GRAY_STAINED_GLASS, 'gray'],
      [BLACK_STAINED_GLASS, 'black'],
      [LIGHT_BLUE_STAINED_GLASS, 'light_blue'],
      [CYAN_STAINED_GLASS, 'cyan'],
      [BLUE_STAINED_GLASS, 'blue'],
      [GREEN_STAINED_GLASS, 'green'],
      [BROWN_STAINED_GLASS, 'brown'],
      [YELLOW_STAINED_GLASS, 'yellow'],
      [PURPLE_STAINED_GLASS, 'purple'],
    ] as [number, string][]
  ).map(([block, colour]): [number, number[]] => [block, joined(`${colour}_stained_glass_pane`, BLOCKS_SO_FAR[block].color, false)]),
]);

/** Shutters: a trapdoor standing open against the wall behind it. Index: the side of the wall it hangs on (north, east, south, west). */
function shutter(name: string, color: number): number[] {
  return ['north', 'east', 'south', 'west'].map((facing) => def(name, color, { facing, half: 'bottom', open: 'true', powered: 'false', waterlogged: 'false' }));
}
export const SHUTTERS = [shutter('spruce_trapdoor', 0x6a5030), shutter('dark_oak_trapdoor', 0x4a3520), shutter('oak_trapdoor', 0x8f7748)];
/** The upper half of a slab: a ledge with air under it, for balconies. */
export const SMOOTH_STONE_LEDGE = def('smooth_stone_slab', 0xa3a3a3, { type: 'top', waterlogged: 'false' });
export const OAK_LEDGE = def('oak_slab', 0xa5864f, { type: 'top', waterlogged: 'false' });

/** The stairs and slab of every roofing block that has them. */
export const ROOF_SET_OF = new Map(ROOF_SETS.map((set) => [set.block, set]));

export const JUNGLE_LOG = def('jungle_log', 0x554419, { axis: 'y' });
export const ACACIA_LOG = def('acacia_log', 0x676157, { axis: 'y' });
export const DARK_OAK_LOG = def('dark_oak_log', 0x3c2e1a, { axis: 'y' });
export const CHERRY_LOG = def('cherry_log', 0x36212c, { axis: 'y' });
const leaf = { distance: '7', persistent: 'true', waterlogged: 'false' };
export const JUNGLE_LEAVES = def('jungle_leaves', 0x3a8a1c, leaf);
export const ACACIA_LEAVES = def('acacia_leaves', 0x6a8a2c, leaf);
export const DARK_OAK_LEAVES = def('dark_oak_leaves', 0x2f6a1e, leaf);
export const CHERRY_LEAVES = def('cherry_leaves', 0xf0b4d2, leaf);
/** Every block that is foliage: trees grow into free space and into each other's leaves, nothing else. */
export const LEAVES = new Set([OAK_LEAVES, BIRCH_LEAVES, SPRUCE_LEAVES, JUNGLE_LEAVES, ACACIA_LEAVES, DARK_OAK_LEAVES, CHERRY_LEAVES]);

// Street furniture.
export const BARRIER = def('barrier', 0x000000, { waterlogged: 'false' });
export const CAULDRON = def('cauldron', 0x4a4a4a);
export const WATER_CAULDRON = def('water_cauldron', 0x3f76c9, { level: '3' });
export const COMPOSTER = def('composter', 0x7a5a32, { level: '0' });
export const CHAIN = def('chain', 0x3a3f4a, { axis: 'y', waterlogged: 'false' });
export const WHITE_CARPET = def('white_carpet', 0xe9ecec);
export const MANGROVE_POST = joined('mangrove_fence', 0x75362f, false)[0];
export const SPRUCE_POST = SPRUCE_FENCE[0];
export const CHISELED_STONE_BRICKS = def('chiseled_stone_bricks', 0x777777);
export const OAK_PRESSURE_PLATE = def('oak_pressure_plate', 0xa5864f, { powered: 'false' });
export const BLACK_CONCRETE_BLOCK = BLACK_CONCRETE;
/** Awnings: the upper half of a slab in a strong colour, out over the pavement. */
export const AWNINGS = (
  [
    ['mangrove', 0x75362f],
    ['cherry', 0xe2b3aa],
    ['bamboo', 0xc2ad50],
    ['warped', 0x2b6963],
    ['crimson', 0x653147],
    ['dark_prismarine', 0x335b4b],
    ['acacia', 0xa85a32],
  ] as [string, number][]
).map(([name, color]) => def(`${name}_slab`, color, { type: 'top', waterlogged: 'false' }));

// Gardens, banks and the floor of woods.
export const GARDEN_FLOWERS = ['red_tulip', 'orange_tulip', 'white_tulip', 'pink_tulip', 'allium', 'azure_bluet', 'lily_of_the_valley'].map((name) => def(name, 0xd08080));
export const SUGAR_CANE = def('sugar_cane', 0x82a859, { age: '0' });
export const LILY_PAD = def('lily_pad', 0x208030);
export const SEAGRASS = def('seagrass', 0x3f8f4f);
export const BROWN_MUSHROOM = def('brown_mushroom', 0x916d55);
export const RED_MUSHROOM = def('red_mushroom', 0xd82b2b);
export const SWEET_BERRY_BUSH = def('sweet_berry_bush', 0x2f6a3e, { age: '2' });
export const LARGE_FERN = [def('large_fern', 0x5f8f42, { half: 'lower' }), def('large_fern', 0x5f8f42, { half: 'upper' })];
export const TALL_GRASS = [def('tall_grass', 0x79ad52, { half: 'lower' }), def('tall_grass', 0x79ad52, { half: 'upper' })];
export const DEAD_BUSH = def('dead_bush', 0x6b4f2a);

// Indoors.
/** A block in its four turnings: facing north, east, south, west. */
function faced(name: string, color: number, extra: Record<string, string> = {}): number[] {
  return ['north', 'east', 'south', 'west'].map((facing) => def(name, color, { facing, ...extra }));
}
/** A lamp let into the ceiling, and light with no lamp to it for rooms under a roof that should not show one from above. */
export const CEILING_LAMP = def('ochre_froglight', 0xf5e9b5, { axis: 'y' });
export const LIGHT = def('light', 0x000000, { level: '15', waterlogged: 'false' });
export const CRAFTING_TABLE = def('crafting_table', 0x7a5a32);
export const BOOKSHELF = def('bookshelf', 0x6b5231);
export const CHEST = faced('chest', 0x8f6b2a, { type: 'single', waterlogged: 'false' });
export const FURNACE = faced('furnace', 0x6e6e6e, { lit: 'false' });
export const SMOKER = faced('smoker', 0x5a5248, { lit: 'false' });
export const BLAST_FURNACE = faced('blast_furnace', 0x505054, { lit: 'false' });
export const BARREL = def('barrel', 0x7a5a32, { facing: 'up', open: 'false' });
export const LECTERN = faced('lectern', 0xa5864f, { has_book: 'false', powered: 'false' });
/** A lectern with a book lying on it. */
export const LECTERN_BOOK = faced('lectern', 0xa5864f, { has_book: 'true', powered: 'false' });
export const LOOM = faced('loom', 0x8f7748);
export const GRINDSTONE = faced('grindstone', 0x8a8a8a, { face: 'floor' });
export const STONECUTTER = faced('stonecutter', 0x7d7d7d);
export const ANVIL = faced('anvil', 0x444444);
export const BREWING_STAND = def('brewing_stand', 0x7a6a4a, { has_bottle_0: 'true', has_bottle_1: 'false', has_bottle_2: 'true' });
export const CARTOGRAPHY_TABLE = def('cartography_table', 0x6b5231);
export const FLETCHING_TABLE = def('fletching_table', 0xc0af79);
export const SMITHING_TABLE = def('smithing_table', 0x3a3a44);
export const JUKEBOX = def('jukebox', 0x6b4a32, { has_record: 'false' });
export const HAY_BLOCK = def('hay_block', 0xb5970c, { axis: 'y' });
export const MELON = def('melon', 0x6f9124);
export const PUMPKIN = def('pumpkin', 0xc67617);
export const CAKE = def('cake', 0xf0e0d0, { bites: '0' });
export const BELL = def('bell', 0xd9b23b, { attachment: 'floor', facing: 'north', powered: 'false' });
export const POTTED_PLANTS = ['potted_fern', 'potted_poppy', 'potted_dandelion', 'potted_azure_bluet', 'potted_cactus', 'potted_bamboo'].map((name) => def(name, 0x5f8f42));
export const CARPETS = ['red', 'light_gray', 'blue', 'green', 'brown', 'cyan'].map((colour) => def(`${colour}_carpet`, 0x888888));
/** A bed as [head, foot] for each way it can lie; the way is from its foot to its head. */
export const BEDS = ['white', 'red', 'light_blue', 'yellow', 'green'].map((colour) => ({
  head: faced(`${colour}_bed`, 0xcccccc, { part: 'head', occupied: 'false' }),
  foot: faced(`${colour}_bed`, 0xcccccc, { part: 'foot', occupied: 'false' }),
}));
export const GOLD = GOLD_BLOCK;
/** Blocks that need data of their own in the world file to work or even to show. */
export const BLOCK_ENTITY_OF = new Map<number, string>([
  ...CHEST.map((id): [number, string] => [id, 'minecraft:chest']),
  ...FURNACE.map((id): [number, string] => [id, 'minecraft:furnace']),
  ...SMOKER.map((id): [number, string] => [id, 'minecraft:smoker']),
  ...BLAST_FURNACE.map((id): [number, string] => [id, 'minecraft:blast_furnace']),
  [BARREL, 'minecraft:barrel'],
  ...LECTERN.map((id): [number, string] => [id, 'minecraft:lectern']),
  ...LECTERN_BOOK.map((id): [number, string] => [id, 'minecraft:lectern']),
  [BREWING_STAND, 'minecraft:brewing_stand'],
  [JUKEBOX, 'minecraft:jukebox'],
  [BELL, 'minecraft:bell'],
  ...BEDS.flatMap((bed) => [...bed.head, ...bed.foot].map((id): [number, string] => [id, 'minecraft:bed'])),
]);
// Rails a cart can ride: straight, turning, climbing, and driven.
export const RAILS: Record<string, number> = Object.fromEntries(
  ['north_south', 'east_west', 'ascending_east', 'ascending_west', 'ascending_north', 'ascending_south', 'south_east', 'south_west', 'north_west', 'north_east'].map((shape) => [
    shape,
    shape === 'north_south' ? RAIL_NS : shape === 'east_west' ? RAIL_EW : def('rail', 0x6f6a60, { shape, waterlogged: 'false' }),
  ]),
);
export const POWERED_RAILS: Record<string, number> = Object.fromEntries(
  ['north_south', 'east_west'].map((shape) => [shape, def('powered_rail', 0x9a7a2a, { shape, powered: 'true', waterlogged: 'false' })]),
);
export const REDSTONE_BLOCK = def('redstone_block', 0xa81a0a);

export const LANTERN = def('lantern', 0xf2c15a, { hanging: 'false', waterlogged: 'false' });

export const BLOCKS: readonly BlockDef[] = defs;
export const BLOCK_COUNT = defs.length;

/** Lowest and highest block y of a 1.18+ overworld, and its section range. */
export const MIN_Y = -64;
export const MAX_Y = 319;
export const WORLD_HEIGHT = MAX_Y - MIN_Y + 1; // 384
export const MIN_SECTION = MIN_Y >> 4; // -4
export const SECTION_COUNT = WORLD_HEIGHT >> 4; // 24

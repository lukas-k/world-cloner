// Block registry. Every block state the generator can place gets a small
// integer id; chunks store ids and translate to palette entries on write.
// Names are the Java Edition 1.18.2 ones (newer versions rename on load).

export interface BlockDef {
  name: string;
  props?: Record<string, string>;
  /** Top-down map colour for the preview, 0xRRGGBB. */
  color: number;
}

const defs: BlockDef[] = [];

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
export const SHORT_GRASS = def('grass', 0x79ad52);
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

/** Clay tile reds and oranges, weathered browns and slate. */
export const ROOF_SETS: readonly RoofSet[] = [
  roofSet(BRICKS, 'brick'),
  roofSet(RED_NETHER_BRICKS, 'red_nether_brick'),
  roofSet(ACACIA_PLANKS, 'acacia'),
  roofSet(GRANITE, 'granite'),
  roofSet(DARK_OAK_PLANKS, 'dark_oak'),
  roofSet(NETHER_BRICKS, 'nether_brick'),
  roofSet(DEEPSLATE_TILES, 'deepslate_tile'),
];

export const BLOCKS: readonly BlockDef[] = defs;
export const BLOCK_COUNT = defs.length;

/** Lowest and highest block y of a 1.18+ overworld, and its section range. */
export const MIN_Y = -64;
export const MAX_Y = 319;
export const WORLD_HEIGHT = MAX_Y - MIN_Y + 1; // 384
export const MIN_SECTION = MIN_Y >> 4; // -4
export const SECTION_COUNT = WORLD_HEIGHT >> 4; // 24

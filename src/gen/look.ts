// How houses look in different parts of the world, for the many that carry no
// word on colour, material or roof: Alpine chalets of dark wood under stone
// slabs, brick under slate around the North Sea, flat roofs and washed walls
// in South Asia. Rough boxes on the globe and a short list of blocks each;
// whatever is mapped for a single building still wins over this.
import * as B from './blocks';

export interface Look {
  name: string;
  /** Walls of houses, and of blocks of flats and offices. Entries repeat to make them more likely. */
  houseWalls: number[];
  blockWalls: number[];
  /** Roofing of pitched roofs. */
  roofs: number[];
  /** Houses have flat roofs unless mapped otherwise. */
  flat: boolean;
  /** Pitched roofs are shallow (half a block up per block in) however narrow the house. */
  shallow: boolean;
  /** Out of 100 unmapped house roofs, how many are hipped rather than gabled. */
  hipped: number;
  /** A ground floor of another material under wooden walls, as chalets have. */
  plinth: number[];
  /** Large buildings and blocks of flats have pitched roofs too, as in mountain villages. */
  bigRoofs?: boolean;
  /** Open ground in towns is earth and dust rather than paving. */
  dusty?: boolean;
  /** Out of 100 houses: how many have shutters, how many blocks of flats balconies, how many pitched roofs a chimney or dormers. */
  shutters?: number;
  balconies?: number;
  chimneys?: number;
  dormers?: number;
  /** Flat-roofed town buildings end in a ledge. */
  cornice?: boolean;
  /** Footings under house walls; 0 in the list for none. */
  foot?: number[];
}

const STONE_FOOT = [B.STONE_BRICKS, B.ANDESITE, B.COBBLESTONE, 0];
/** Traits by name of the look; what a look does not say is taken from `temperate`. */
const TRAITS: Record<string, Partial<Look>> = {
  temperate: { shutters: 20, balconies: 25, chimneys: 60, dormers: 20, cornice: true, foot: [B.STONE_BRICKS, B.ANDESITE, 0, 0] },
  alpine: { shutters: 70, balconies: 60, chimneys: 70, dormers: 0, cornice: false, foot: [0] },
  'central europe': { shutters: 40, balconies: 35, chimneys: 70, dormers: 35, foot: STONE_FOOT },
  'north sea': { shutters: 5, balconies: 15, chimneys: 90, dormers: 30, foot: [0, 0, B.STONE_BRICKS] },
  nordic: { shutters: 0, balconies: 20, chimneys: 80, dormers: 15, foot: [B.COBBLESTONE, B.STONE_BRICKS, B.ANDESITE] },
  mediterranean: { shutters: 75, balconies: 60, chimneys: 30, dormers: 0, foot: [0, 0, B.CUT_SANDSTONE] },
  arid: { shutters: 10, balconies: 40, chimneys: 0, dormers: 0, cornice: false, foot: [0] },
  'south asia': { shutters: 10, balconies: 45, chimneys: 0, dormers: 0, cornice: false, foot: [0] },
  'east asia': { shutters: 0, balconies: 50, chimneys: 5, dormers: 5, cornice: false, foot: [0, B.STONE_BRICKS] },
  tropics: { shutters: 20, balconies: 30, chimneys: 0, dormers: 0, cornice: false, foot: [0] },
  africa: { shutters: 15, balconies: 20, chimneys: 0, dormers: 0, cornice: false, foot: [0] },
  'latin america': { shutters: 20, balconies: 35, chimneys: 5, dormers: 0, cornice: false, foot: [0] },
  'north america': { shutters: 35, balconies: 10, chimneys: 50, dormers: 25, foot: [B.STONE_BRICKS, B.BRICKS, 0, 0] },
  oceania: { shutters: 5, balconies: 20, chimneys: 30, dormers: 5, cornice: false, foot: [B.BRICKS, 0] },
  'eastern europe and northern asia': { shutters: 15, balconies: 35, chimneys: 70, dormers: 10, foot: STONE_FOOT },
};

/** One trait of a look, with the temperate value where the look does not say. */
export function trait<K extends 'shutters' | 'balconies' | 'chimneys' | 'dormers'>(look: Look, key: K): number {
  return look[key] ?? TRAITS[look.name]?.[key] ?? TRAITS.temperate[key] ?? 0;
}
export function hasCornice(look: Look): boolean {
  return look.cornice ?? TRAITS[look.name]?.cornice ?? true;
}
export function footings(look: Look): number[] {
  return look.foot ?? TRAITS[look.name]?.foot ?? TRAITS.temperate.foot!;
}

const CLAY = [B.BRICKS, B.BRICKS, B.ACACIA_PLANKS, B.ACACIA_PLANKS, B.GRANITE, B.RED_NETHER_BRICKS, B.DARK_OAK_PLANKS, B.NETHER_BRICKS, B.DEEPSLATE_TILES];
const SLATE = [B.DEEPSLATE_TILES, B.DEEPSLATE_TILES, B.COBBLED_DEEPSLATE, B.COBBLED_DEEPSLATE, B.BRICKS, B.ACACIA_PLANKS, B.GRANITE, B.DARK_OAK_PLANKS];
const SHINGLE = [B.COBBLED_DEEPSLATE, B.COBBLED_DEEPSLATE, B.DEEPSLATE_TILES, B.STONE, B.ANDESITE, B.DARK_OAK_PLANKS, B.GRANITE, B.SPRUCE_PLANKS];
const TIN = [B.STONE, B.ANDESITE, B.POLISHED_ANDESITE, B.CUT_COPPER, B.GRANITE, B.DIORITE, B.DARK_PRISMARINE, B.BRICKS];
const PANTILE = [B.ACACIA_PLANKS, B.ACACIA_PLANKS, B.BRICKS, B.GRANITE, B.RED_SANDSTONE, B.CUT_COPPER];
const CITY_BLOCKS = [B.WHITE_CONCRETE, B.LIGHT_GRAY_CONCRETE, B.SMOOTH_SANDSTONE, B.BRICKS, B.WHITE_TERRACOTTA, B.STONE_BRICKS];

const DEFAULT: Look = {
  name: 'temperate',
  houseWalls: [B.BRICKS, B.WHITE_TERRACOTTA, B.SMOOTH_SANDSTONE, B.WHITE_CONCRETE, B.TERRACOTTA, B.LIGHT_GRAY_TERRACOTTA, B.YELLOW_TERRACOTTA],
  blockWalls: CITY_BLOCKS,
  roofs: CLAY,
  flat: false,
  shallow: false,
  hipped: 15,
  plinth: [],
};

const LOOKS: Record<string, Look> = {
  alpine: {
    name: 'alpine',
    houseWalls: [B.SPRUCE_PLANKS, B.SPRUCE_PLANKS, B.DARK_OAK_PLANKS, B.DARK_OAK_PLANKS, B.OAK_PLANKS, B.WHITE_TERRACOTTA],
    blockWalls: [B.WHITE_TERRACOTTA, B.SPRUCE_PLANKS, B.SMOOTH_SANDSTONE, B.WHITE_CONCRETE, B.DARK_OAK_PLANKS],
    roofs: [B.COBBLED_DEEPSLATE, B.COBBLED_DEEPSLATE, B.STONE, B.DEEPSLATE_TILES, B.ANDESITE, B.DARK_OAK_PLANKS, B.SPRUCE_PLANKS],
    flat: false,
    shallow: true,
    hipped: 5,
    plinth: [B.WHITE_TERRACOTTA, B.WHITE_TERRACOTTA, B.STONE_BRICKS, B.COBBLESTONE, B.WHITE_CONCRETE],
    bigRoofs: true,
  },
  central: {
    ...DEFAULT,
    name: 'central europe',
    houseWalls: [B.WHITE_TERRACOTTA, B.WHITE_TERRACOTTA, B.WHITE_CONCRETE, B.SMOOTH_SANDSTONE, B.YELLOW_TERRACOTTA, B.LIGHT_GRAY_TERRACOTTA, B.BRICKS, B.TERRACOTTA],
  },
  northSea: {
    name: 'north sea',
    houseWalls: [B.BRICKS, B.BRICKS, B.BRICKS, B.TERRACOTTA, B.BROWN_TERRACOTTA, B.YELLOW_TERRACOTTA, B.WHITE_TERRACOTTA, B.LIGHT_GRAY_TERRACOTTA],
    blockWalls: [B.BRICKS, B.BRICKS, B.LIGHT_GRAY_CONCRETE, B.WHITE_CONCRETE, B.BROWN_TERRACOTTA, B.STONE_BRICKS],
    roofs: SLATE,
    flat: false,
    shallow: false,
    hipped: 30,
    plinth: [],
  },
  nordic: {
    name: 'nordic',
    houseWalls: [B.RED_TERRACOTTA, B.RED_TERRACOTTA, B.YELLOW_TERRACOTTA, B.WHITE_CONCRETE, B.WHITE_CONCRETE, B.BIRCH_PLANKS, B.LIGHT_GRAY_TERRACOTTA, B.SPRUCE_PLANKS],
    blockWalls: [B.WHITE_CONCRETE, B.YELLOW_TERRACOTTA, B.LIGHT_GRAY_CONCRETE, B.BRICKS, B.RED_TERRACOTTA],
    roofs: [B.DEEPSLATE_TILES, B.COBBLED_DEEPSLATE, B.COBBLED_DEEPSLATE, B.BRICKS, B.BLACKSTONE, B.GRANITE],
    flat: false,
    shallow: false,
    hipped: 10,
    plinth: [],
  },
  mediterranean: {
    name: 'mediterranean',
    houseWalls: [B.WHITE_CONCRETE, B.QUARTZ_BLOCK, B.SMOOTH_SANDSTONE, B.WHITE_TERRACOTTA, B.WHITE_TERRACOTTA, B.YELLOW_TERRACOTTA, B.ORANGE_TERRACOTTA, B.CUT_SANDSTONE],
    blockWalls: [B.WHITE_CONCRETE, B.SMOOTH_SANDSTONE, B.WHITE_TERRACOTTA, B.YELLOW_TERRACOTTA, B.LIGHT_GRAY_CONCRETE],
    roofs: PANTILE,
    flat: false,
    shallow: true,
    hipped: 40,
    plinth: [],
  },
  arid: {
    name: 'arid',
    dusty: true,
    houseWalls: [B.SMOOTH_SANDSTONE, B.SMOOTH_SANDSTONE, B.CUT_SANDSTONE, B.WHITE_TERRACOTTA, B.YELLOW_TERRACOTTA, B.WHITE_CONCRETE, B.TERRACOTTA],
    blockWalls: [B.SMOOTH_SANDSTONE, B.WHITE_CONCRETE, B.WHITE_TERRACOTTA, B.LIGHT_GRAY_CONCRETE, B.CUT_SANDSTONE],
    roofs: PANTILE,
    flat: true,
    shallow: true,
    hipped: 0,
    plinth: [],
  },
  southAsia: {
    name: 'south asia',
    dusty: true,
    houseWalls: [
      B.WHITE_TERRACOTTA,
      B.WHITE_TERRACOTTA,
      B.PINK_TERRACOTTA,
      B.YELLOW_TERRACOTTA,
      B.WHITE_CONCRETE,
      B.LIGHT_GRAY_CONCRETE,
      B.SMOOTH_SANDSTONE,
      B.LIGHT_BLUE_TERRACOTTA,
      B.ORANGE_TERRACOTTA,
    ],
    blockWalls: [B.WHITE_CONCRETE, B.WHITE_TERRACOTTA, B.LIGHT_GRAY_CONCRETE, B.PINK_TERRACOTTA, B.SMOOTH_SANDSTONE, B.YELLOW_TERRACOTTA],
    roofs: TIN,
    flat: true,
    shallow: true,
    hipped: 0,
    plinth: [],
  },
  eastAsia: {
    name: 'east asia',
    houseWalls: [B.WHITE_CONCRETE, B.WHITE_CONCRETE, B.LIGHT_GRAY_CONCRETE, B.WHITE_TERRACOTTA, B.LIGHT_GRAY_TERRACOTTA, B.SMOOTH_SANDSTONE, B.BIRCH_PLANKS],
    blockWalls: [B.WHITE_CONCRETE, B.LIGHT_GRAY_CONCRETE, B.WHITE_TERRACOTTA, B.GRAY_CONCRETE, B.SMOOTH_STONE],
    roofs: [B.DEEPSLATE_TILES, B.COBBLED_DEEPSLATE, B.COBBLED_DEEPSLATE, B.STONE_BRICKS, B.DARK_PRISMARINE, B.POLISHED_DEEPSLATE, B.GRANITE],
    flat: false,
    shallow: false,
    hipped: 45,
    plinth: [],
  },
  tropics: {
    name: 'tropics',
    dusty: true,
    houseWalls: [B.WHITE_CONCRETE, B.WHITE_TERRACOTTA, B.LIGHT_GRAY_CONCRETE, B.YELLOW_TERRACOTTA, B.TERRACOTTA, B.CYAN_TERRACOTTA, B.BRICKS, B.LIGHT_BLUE_TERRACOTTA],
    blockWalls: [B.WHITE_CONCRETE, B.LIGHT_GRAY_CONCRETE, B.WHITE_TERRACOTTA, B.YELLOW_TERRACOTTA],
    roofs: TIN,
    flat: false,
    shallow: true,
    hipped: 35,
    plinth: [],
  },
  northAmerica: {
    name: 'north america',
    houseWalls: [
      B.WHITE_CONCRETE,
      B.WHITE_CONCRETE,
      B.LIGHT_GRAY_CONCRETE,
      B.BIRCH_PLANKS,
      B.WHITE_TERRACOTTA,
      B.LIGHT_GRAY_TERRACOTTA,
      B.BRICKS,
      B.CYAN_TERRACOTTA,
      B.LIGHT_BLUE_TERRACOTTA,
    ],
    blockWalls: [B.BRICKS, B.BRICKS, B.BROWN_TERRACOTTA, B.LIGHT_GRAY_CONCRETE, B.WHITE_CONCRETE, B.SMOOTH_SANDSTONE, B.STONE_BRICKS, B.TERRACOTTA],
    roofs: SHINGLE,
    flat: false,
    shallow: false,
    hipped: 30,
    plinth: [],
  },
  latinAmerica: {
    name: 'latin america',
    dusty: true,
    houseWalls: [B.WHITE_CONCRETE, B.YELLOW_TERRACOTTA, B.ORANGE_TERRACOTTA, B.TERRACOTTA, B.BRICKS, B.PINK_TERRACOTTA, B.LIGHT_BLUE_TERRACOTTA, B.WHITE_TERRACOTTA],
    blockWalls: [B.WHITE_CONCRETE, B.LIGHT_GRAY_CONCRETE, B.TERRACOTTA, B.YELLOW_TERRACOTTA, B.WHITE_TERRACOTTA],
    roofs: [...PANTILE, B.STONE, B.ANDESITE],
    flat: true,
    shallow: true,
    hipped: 0,
    plinth: [],
  },
  oceania: {
    name: 'oceania',
    houseWalls: [B.BRICKS, B.BRICKS, B.WHITE_CONCRETE, B.WHITE_TERRACOTTA, B.LIGHT_GRAY_TERRACOTTA, B.BIRCH_PLANKS, B.YELLOW_TERRACOTTA],
    blockWalls: CITY_BLOCKS,
    roofs: [B.ACACIA_PLANKS, B.BRICKS, B.STONE, B.COBBLED_DEEPSLATE, B.GRANITE, B.ANDESITE, B.DEEPSLATE_TILES],
    flat: false,
    shallow: true,
    hipped: 70,
    plinth: [],
  },
  africa: {
    name: 'africa',
    dusty: true,
    houseWalls: [B.TERRACOTTA, B.WHITE_TERRACOTTA, B.YELLOW_TERRACOTTA, B.LIGHT_GRAY_CONCRETE, B.WHITE_CONCRETE, B.BRICKS, B.SMOOTH_SANDSTONE],
    blockWalls: [B.WHITE_CONCRETE, B.LIGHT_GRAY_CONCRETE, B.WHITE_TERRACOTTA, B.YELLOW_TERRACOTTA],
    roofs: TIN,
    flat: false,
    shallow: true,
    hipped: 35,
    plinth: [],
  },
  east: {
    name: 'eastern europe and northern asia',
    houseWalls: [B.WHITE_TERRACOTTA, B.LIGHT_GRAY_CONCRETE, B.YELLOW_TERRACOTTA, B.BRICKS, B.SPRUCE_PLANKS, B.LIGHT_BLUE_TERRACOTTA, B.WHITE_CONCRETE, B.OAK_PLANKS],
    blockWalls: [B.LIGHT_GRAY_CONCRETE, B.WHITE_CONCRETE, B.WHITE_TERRACOTTA, B.YELLOW_TERRACOTTA, B.BRICKS],
    roofs: [B.STONE, B.ANDESITE, B.GRANITE, B.BRICKS, B.DARK_PRISMARINE, B.CUT_COPPER, B.COBBLED_DEEPSLATE],
    flat: false,
    shallow: false,
    hipped: 35,
    plinth: [],
  },
};

const within = (lat: number, lon: number, south: number, north: number, west: number, east: number) => lat >= south && lat <= north && lon >= west && lon <= east;

/** The look of ordinary houses at a place. `elevation` is the height of the land there in metres. */
export function lookAt(lat: number, lon: number, elevation: number): Look {
  // Chalet country: the high valleys of the Alps, Pyrenees and Carpathians.
  if (elevation >= 650 && (within(lat, lon, 43.5, 48.5, 5, 16.5) || within(lat, lon, 42, 43.4, -2, 3) || within(lat, lon, 45, 49.7, 19, 26.5))) return LOOKS.alpine;
  if (within(lat, lon, 55.5, 72, 4, 32) || within(lat, lon, 62, 67.5, -25, -13)) return LOOKS.nordic;
  // Britain, Ireland, the Low Countries, the north German plain, Denmark.
  if (within(lat, lon, 49.9, 61, -11, 2) || within(lat, lon, 50.7, 54, 2, 7.2) || within(lat, lon, 52.3, 57.8, 7.2, 15)) return LOOKS.northSea;
  if (within(lat, lon, 44.5, 55.5, -5.5, 25)) return LOOKS.central;
  if (within(lat, lon, 34, 44.5, -10, 30) || within(lat, lon, 34.5, 42.5, 26, 37)) return LOOKS.mediterranean;
  // North Africa, Arabia, Iran, the dry north of Mexico and the south-west of the United States.
  if (within(lat, lon, 12, 34, -18, 37) || within(lat, lon, 12, 40, 34, 63) || within(lat, lon, 22, 37, -118, -103)) return LOOKS.arid;
  if (within(lat, lon, 5, 37, 60, 98)) return LOOKS.southAsia;
  if (within(lat, lon, 20, 54, 98, 146)) return LOOKS.eastAsia;
  if (within(lat, lon, -12, 23, 92, 160)) return LOOKS.tropics;
  if (within(lat, lon, 24, 72, -170, -52)) return LOOKS.northAmerica;
  if (within(lat, lon, -56, 24, -118, -34)) return LOOKS.latinAmerica;
  if (within(lat, lon, -48, -10, 110, 180)) return LOOKS.oceania;
  if (within(lat, lon, -35, 15, -18, 52)) return LOOKS.africa;
  if (within(lat, lon, 36, 75, 25, 180)) return LOOKS.east;
  return DEFAULT;
}

export const DEFAULT_LOOK = DEFAULT;

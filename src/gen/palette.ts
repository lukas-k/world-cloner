// From the colours and materials a map gives for walls and roofs to the blocks that come closest.
import * as B from './blocks';

const NAMED: Record<string, number> = {
  white: 0xffffff,
  black: 0x000000,
  grey: 0x808080,
  gray: 0x808080,
  lightgrey: 0xd3d3d3,
  lightgray: 0xd3d3d3,
  darkgrey: 0xa9a9a9,
  darkgray: 0xa9a9a9,
  dimgrey: 0x696969,
  dimgray: 0x696969,
  silver: 0xc0c0c0,
  gainsboro: 0xdcdcdc,
  whitesmoke: 0xf5f5f5,
  slategrey: 0x708090,
  slategray: 0x708090,
  lightslategrey: 0x778899,
  lightslategray: 0x778899,
  darkslategrey: 0x2f4f4f,
  darkslategray: 0x2f4f4f,
  red: 0xff0000,
  darkred: 0x8b0000,
  firebrick: 0xb22222,
  maroon: 0x800000,
  brown: 0xa52a2a,
  saddlebrown: 0x8b4513,
  sienna: 0xa0522d,
  chocolate: 0xd2691e,
  peru: 0xcd853f,
  indianred: 0xcd5c5c,
  crimson: 0xdc143c,
  tomato: 0xff6347,
  coral: 0xff7f50,
  salmon: 0xfa8072,
  lightsalmon: 0xffa07a,
  darksalmon: 0xe9967a,
  orange: 0xffa500,
  darkorange: 0xff8c00,
  orangered: 0xff4500,
  gold: 0xffd700,
  yellow: 0xffff00,
  lightyellow: 0xffffe0,
  lemonchiffon: 0xfffacd,
  khaki: 0xf0e68c,
  darkkhaki: 0xbdb76b,
  beige: 0xf5f5dc,
  ivory: 0xfffff0,
  cornsilk: 0xfff8dc,
  wheat: 0xf5deb3,
  tan: 0xd2b48c,
  burlywood: 0xdeb887,
  sandybrown: 0xf4a460,
  goldenrod: 0xdaa520,
  bisque: 0xffe4c4,
  blanchedalmond: 0xffebcd,
  antiquewhite: 0xfaebd7,
  linen: 0xfaf0e6,
  oldlace: 0xfdf5e6,
  seashell: 0xfff5ee,
  snow: 0xfffafa,
  floralwhite: 0xfffaf0,
  ghostwhite: 0xf8f8ff,
  mistyrose: 0xffe4e1,
  peachpuff: 0xffdab9,
  navajowhite: 0xffdead,
  moccasin: 0xffe4b5,
  papayawhip: 0xffefd5,
  rosybrown: 0xbc8f8f,
  pink: 0xffc0cb,
  lightpink: 0xffb6c1,
  hotpink: 0xff69b4,
  magenta: 0xff00ff,
  purple: 0x800080,
  violet: 0xee82ee,
  lavender: 0xe6e6fa,
  blue: 0x0000ff,
  navy: 0x000080,
  darkblue: 0x00008b,
  mediumblue: 0x0000cd,
  royalblue: 0x4169e1,
  steelblue: 0x4682b4,
  lightsteelblue: 0xb0c4de,
  lightblue: 0xadd8e6,
  skyblue: 0x87ceeb,
  cornflowerblue: 0x6495ed,
  dodgerblue: 0x1e90ff,
  cadetblue: 0x5f9ea0,
  aliceblue: 0xf0f8ff,
  azure: 0xf0ffff,
  cyan: 0x00ffff,
  aqua: 0x00ffff,
  teal: 0x008080,
  turquoise: 0x40e0d0,
  green: 0x008000,
  darkgreen: 0x006400,
  forestgreen: 0x228b22,
  seagreen: 0x2e8b57,
  olive: 0x808000,
  olivedrab: 0x6b8e23,
  darkolivegreen: 0x556b2f,
  lightgreen: 0x90ee90,
  palegreen: 0x98fb98,
  lime: 0x00ff00,
  limegreen: 0x32cd32,
  yellowgreen: 0x9acd32,
  mintcream: 0xf5fffa,
  honeydew: 0xf0fff0,
};

/** A colour tag as 0xRRGGBB, or -1 when it cannot be read. */
export function parseColour(value: string | undefined): number {
  if (!value) return -1;
  const v = value
    .trim()
    .toLowerCase()
    .replace(/[\s_-]/g, '');
  const named = NAMED[v];
  if (named !== undefined) return named;
  const hex = /^#?([0-9a-f]{6})$/.exec(v);
  if (hex) return parseInt(hex[1], 16);
  const short = /^#([0-9a-f]{3})$/.exec(v);
  if (short) return parseInt(short[1].replace(/./g, '$&$&'), 16);
  return -1;
}

/** Colour difference weighted the way the eye does (the "redmean" formula). */
function distance(a: number, b: number): number {
  const ar = (a >> 16) & 0xff;
  const br = (b >> 16) & 0xff;
  const mean = (ar + br) / 2;
  const dr = ar - br;
  const dg = ((a >> 8) & 0xff) - ((b >> 8) & 0xff);
  const db = (a & 0xff) - (b & 0xff);
  return (2 + mean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - mean) / 256) * db * db;
}

function nearest(colour: number, blocks: readonly number[]): number {
  let best = blocks[0];
  let bestDistance = Infinity;
  for (const block of blocks) {
    const d = distance(colour, B.BLOCKS[block].color);
    if (d < bestDistance) {
      bestDistance = d;
      best = block;
    }
  }
  return best;
}

const CONCRETES = [
  B.WHITE_CONCRETE,
  B.LIGHT_GRAY_CONCRETE,
  B.GRAY_CONCRETE,
  B.BLACK_CONCRETE,
  B.BROWN_CONCRETE,
  B.RED_CONCRETE,
  B.ORANGE_CONCRETE,
  B.YELLOW_CONCRETE,
  B.LIME_CONCRETE,
  B.GREEN_CONCRETE,
  B.CYAN_CONCRETE,
  B.LIGHT_BLUE_CONCRETE,
  B.BLUE_CONCRETE,
  B.PURPLE_CONCRETE,
  B.MAGENTA_CONCRETE,
  B.PINK_CONCRETE,
];
const TERRACOTTAS = [
  B.TERRACOTTA,
  B.WHITE_TERRACOTTA,
  B.LIGHT_GRAY_TERRACOTTA,
  B.GRAY_TERRACOTTA,
  B.BLACK_TERRACOTTA,
  B.BROWN_TERRACOTTA,
  B.RED_TERRACOTTA,
  B.ORANGE_TERRACOTTA,
  B.YELLOW_TERRACOTTA,
  B.LIME_TERRACOTTA,
  B.GREEN_TERRACOTTA,
  B.CYAN_TERRACOTTA,
  B.LIGHT_BLUE_TERRACOTTA,
  B.BLUE_TERRACOTTA,
  B.PURPLE_TERRACOTTA,
  B.MAGENTA_TERRACOTTA,
  B.PINK_TERRACOTTA,
];
const STONES = [
  B.STONE_BRICKS,
  B.ANDESITE,
  B.POLISHED_ANDESITE,
  B.TUFF,
  B.COBBLESTONE,
  B.CUT_SANDSTONE,
  B.SMOOTH_SANDSTONE,
  B.RED_SANDSTONE,
  B.DIORITE,
  B.POLISHED_DIORITE,
  B.CALCITE,
  B.GRANITE,
  B.DRIPSTONE_BLOCK,
  B.DEEPSLATE_BRICKS,
  B.POLISHED_DEEPSLATE,
  B.BLACKSTONE,
  B.QUARTZ_BLOCK,
];
const BRICKWORK = [B.BRICKS, B.TERRACOTTA, B.RED_TERRACOTTA, B.BROWN_TERRACOTTA, B.YELLOW_TERRACOTTA, B.WHITE_TERRACOTTA, B.LIGHT_GRAY_TERRACOTTA, B.GRANITE, B.ORANGE_TERRACOTTA];
const TIMBER = [B.OAK_PLANKS, B.SPRUCE_PLANKS, B.BIRCH_PLANKS, B.DARK_OAK_PLANKS, B.ACACIA_PLANKS, B.JUNGLE_PLANKS];
const METALS = [B.IRON_BLOCK, B.LIGHT_GRAY_CONCRETE, B.GRAY_CONCRETE, B.WHITE_CONCRETE, B.CYAN_TERRACOTTA, B.POLISHED_ANDESITE];
const PLASTER = [...CONCRETES, ...TERRACOTTAS, B.SMOOTH_SANDSTONE, B.QUARTZ_BLOCK];
const ANY_WALL = [...PLASTER, ...STONES, B.BRICKS, ...TIMBER];
const GLASSES = [
  B.GLASS,
  B.WHITE_STAINED_GLASS,
  B.LIGHT_GRAY_STAINED_GLASS,
  B.GRAY_STAINED_GLASS,
  B.BLACK_STAINED_GLASS,
  B.LIGHT_BLUE_STAINED_GLASS,
  B.CYAN_STAINED_GLASS,
  B.BLUE_STAINED_GLASS,
  B.GREEN_STAINED_GLASS,
  B.BROWN_STAINED_GLASS,
  B.YELLOW_STAINED_GLASS,
  B.PURPLE_STAINED_GLASS,
];

const WALL_MATERIALS: Record<string, readonly number[]> = {
  brick: BRICKWORK,
  bricks: BRICKWORK,
  clinker: BRICKWORK,
  stone: STONES,
  sandstone: [B.CUT_SANDSTONE, B.SMOOTH_SANDSTONE, B.RED_SANDSTONE, B.DRIPSTONE_BLOCK, B.TUFF],
  limestone: [B.CALCITE, B.DIORITE, B.SMOOTH_SANDSTONE, B.CUT_SANDSTONE, B.QUARTZ_BLOCK],
  marble: [B.QUARTZ_BLOCK, B.CALCITE, B.POLISHED_DIORITE],
  granite: [B.GRANITE, B.POLISHED_ANDESITE, B.ANDESITE, B.STONE_BRICKS],
  masonry: STONES,
  concrete: [B.LIGHT_GRAY_CONCRETE, B.WHITE_CONCRETE, B.GRAY_CONCRETE, B.STONE, B.ANDESITE, B.SMOOTH_STONE],
  cement_block: [B.LIGHT_GRAY_CONCRETE, B.GRAY_CONCRETE, B.STONE, B.ANDESITE],
  plaster: PLASTER,
  stucco: PLASTER,
  render: PLASTER,
  wood: TIMBER,
  timber: TIMBER,
  timber_framing: [B.WHITE_TERRACOTTA, B.WHITE_CONCRETE, B.SMOOTH_SANDSTONE, B.YELLOW_TERRACOTTA],
  metal: METALS,
  steel: METALS,
  aluminium: METALS,
  metal_plates: METALS,
  copper: [B.OXIDIZED_CUT_COPPER, B.WEATHERED_CUT_COPPER, B.CUT_COPPER],
  bronze: [B.CUT_COPPER, B.BROWN_TERRACOTTA],
  adobe: [B.TERRACOTTA, B.YELLOW_TERRACOTTA, B.WHITE_TERRACOTTA, B.SMOOTH_SANDSTONE],
  mud: [B.TERRACOTTA, B.BROWN_TERRACOTTA, B.YELLOW_TERRACOTTA],
};

const ROOFING = B.ROOF_SETS.map((set) => set.block);
const TILES = [B.BRICKS, B.ACACIA_PLANKS, B.GRANITE, B.RED_NETHER_BRICKS, B.NETHER_BRICKS, B.DARK_OAK_PLANKS, B.CUT_COPPER, B.RED_SANDSTONE, B.DEEPSLATE_TILES, B.STONE_BRICKS];
const SLATES = [B.DEEPSLATE_TILES, B.COBBLED_DEEPSLATE, B.POLISHED_DEEPSLATE, B.BLACKSTONE, B.DEEPSLATE_BRICKS, B.STONE_BRICKS, B.ANDESITE];
const SHEET_METAL = [B.STONE, B.ANDESITE, B.POLISHED_ANDESITE, B.DIORITE, B.POLISHED_DIORITE, B.SMOOTH_QUARTZ, B.COBBLED_DEEPSLATE, B.DEEPSLATE_TILES, B.STONE_BRICKS];
const VERDIGRIS = [B.OXIDIZED_CUT_COPPER, B.WEATHERED_CUT_COPPER, B.PRISMARINE_BRICKS, B.DARK_PRISMARINE, B.CUT_COPPER];
const FELT = [B.SMOOTH_STONE, B.LIGHT_GRAY_CONCRETE, B.GRAY_CONCRETE, B.ANDESITE, B.STONE, B.COBBLED_DEEPSLATE];
const ROOF_MATERIALS: Record<string, readonly number[]> = {
  roof_tiles: TILES,
  tile: TILES,
  tiles: TILES,
  clay: TILES,
  slate: SLATES,
  metal: SHEET_METAL,
  metal_sheet: SHEET_METAL,
  zinc: SHEET_METAL,
  tin: SHEET_METAL,
  lead: [B.ANDESITE, B.STONE, B.COBBLED_DEEPSLATE, B.POLISHED_ANDESITE],
  aluminium: SHEET_METAL,
  steel: SHEET_METAL,
  copper: VERDIGRIS,
  stone: [B.STONE_BRICKS, B.COBBLESTONE, B.ANDESITE, B.DEEPSLATE_BRICKS, B.SANDSTONE, B.STONE, B.COBBLED_DEEPSLATE, B.DIORITE],
  concrete: FELT,
  tar_paper: FELT,
  bitumen: FELT,
  asphalt: FELT,
  asphalt_shingle: [B.COBBLED_DEEPSLATE, B.DEEPSLATE_TILES, B.STONE, B.ANDESITE, B.DARK_OAK_PLANKS, B.GRANITE],
  gravel: [B.GRAVEL, B.SMOOTH_STONE, B.ANDESITE],
  eternit: [B.STONE, B.ANDESITE, B.COBBLED_DEEPSLATE, B.GRANITE],
  wood: [B.SPRUCE_PLANKS, B.DARK_OAK_PLANKS, B.OAK_PLANKS],
  shingle: [B.SPRUCE_PLANKS, B.DARK_OAK_PLANKS, B.COBBLED_DEEPSLATE],
  thatch: [B.END_STONE_BRICKS, B.BIRCH_PLANKS, B.OAK_PLANKS],
  reed: [B.END_STONE_BRICKS, B.BIRCH_PLANKS, B.OAK_PLANKS],
  grass: [B.MOSS_BLOCK, B.MOSSY_COBBLESTONE],
  plants: [B.MOSS_BLOCK, B.MOSSY_COBBLESTONE],
  glass: [B.GLASS],
  acrylic_glass: [B.GLASS],
};

/**
 * Colour names are said loosely: a "red" roof is red tile, not signal red, and
 * a "yellow" house is ochre render. Hex values are meant as written.
 */
const NAMED_ROOFS: Record<string, number> = {
  red: B.BRICKS,
  darkred: B.RED_NETHER_BRICKS,
  maroon: B.RED_NETHER_BRICKS,
  firebrick: B.BRICKS,
  brown: B.GRANITE,
  saddlebrown: B.SPRUCE_PLANKS,
  orange: B.ACACIA_PLANKS,
  black: B.DEEPSLATE_TILES,
  grey: B.STONE,
  gray: B.STONE,
  darkgrey: B.COBBLED_DEEPSLATE,
  darkgray: B.COBBLED_DEEPSLATE,
  dimgrey: B.COBBLED_DEEPSLATE,
  dimgray: B.COBBLED_DEEPSLATE,
  lightgrey: B.ANDESITE,
  lightgray: B.ANDESITE,
  silver: B.POLISHED_DIORITE,
  white: B.SMOOTH_QUARTZ,
  green: B.DARK_PRISMARINE,
  yellow: B.END_STONE_BRICKS,
};
const MUTED_WALLS = [
  ...TERRACOTTAS,
  B.WHITE_CONCRETE,
  B.LIGHT_GRAY_CONCRETE,
  B.GRAY_CONCRETE,
  B.BLACK_CONCRETE,
  B.SMOOTH_SANDSTONE,
  B.QUARTZ_BLOCK,
  ...STONES,
  B.BRICKS,
  ...TIMBER,
];
const isName = (tag: string | undefined) => !!tag && !tag.trim().startsWith('#') && !/^[0-9a-f]{6}$/i.test(tag.trim());

/** The same choice among a material's blocks for every part of one building. */
const first = (list: readonly number[]) => list[0];

/** The wall block for a colour and a material tag, or undefined when neither says anything usable. */
export function wallBlock(colourTag: string | undefined, materialTag: string | undefined): number | undefined {
  const colour = parseColour(colourTag);
  if (materialTag === 'glass' || materialTag === 'mirror') return colour >= 0 ? nearest(colour, GLASSES) : B.LIGHT_BLUE_STAINED_GLASS;
  const family = WALL_MATERIALS[materialTag ?? ''];
  if (colour >= 0) return nearest(colour, family ?? (isName(colourTag) ? MUTED_WALLS : ANY_WALL));
  return family ? first(family) : undefined;
}

/** The roofing for a colour and a material tag. Blocks that come with stairs and slabs are preferred. */
export function roofBlock(colourTag: string | undefined, materialTag: string | undefined): number | undefined {
  const colour = parseColour(colourTag);
  const family = ROOF_MATERIALS[materialTag ?? ''];
  if (colour < 0) return family ? first(family) : undefined;
  if (family) return nearest(colour, family);
  const named =
    NAMED_ROOFS[
      colourTag!
        .trim()
        .toLowerCase()
        .replace(/[\s_-]/g, '')
    ];
  if (named !== undefined) return named;
  const roofing = nearest(colour, ROOFING);
  // Strong colours no roofing comes in (a blue dome, a green tin roof) are laid in plain blocks.
  const plain = nearest(colour, CONCRETES);
  return distance(colour, B.BLOCKS[plain].color) * 1.4 < distance(colour, B.BLOCKS[roofing].color) ? plain : roofing;
}

export function isGlass(block: number): boolean {
  return GLASSES.includes(block);
}

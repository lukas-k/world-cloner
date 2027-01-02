import * as B from './blocks';
import { LEAF, PAVED, S } from './features';
import { hash2, noise2 } from './raster';

const EARTH = [B.COARSE_DIRT, B.DIRT_PATH, B.COARSE_DIRT, B.DIRT_PATH, B.GRAVEL, B.DIRT_PATH, B.SAND];
const YARDS = [B.ANDESITE, B.COBBLESTONE, B.GRAVEL, B.POLISHED_ANDESITE, B.STONE_BRICKS, B.ANDESITE, B.SMOOTH_STONE];

export const CROP = { PASTURE: 0, RIPE: 1, GREEN: 2, ROOTS: 3, FALLOW: 4, RAPE: 5 } as const;

/**
 * Which field a cell of farmland lies in, as a number from 0 to 99 that is the
 * same all over one field. A mapped piece of farmland is usually many fields;
 * they are cut as strips some 90 m by 160 m, turned differently in each piece.
 */
export function fieldRoll(variant: number, x: number, z: number, scale: number): number {
  const angle = (variant % 16) * (Math.PI / 16);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const u = (x * cos + z * sin) * scale;
  const v = (z * cos - x * sin) * scale;
  return hash2(Math.floor(u / 90) + variant * 7, Math.floor(v / 160), 81) % 100;
}

/** What grows in a field: mostly grass and grain, some roots, the odd fallow strip and field of rape in flower. */
export function cropOf(roll: number): number {
  return roll < 30 ? CROP.PASTURE : roll < 55 ? CROP.RIPE : roll < 75 ? CROP.GREEN : roll < 87 ? CROP.ROOTS : roll < 94 ? CROP.FALLOW : CROP.RAPE;
}

/** What a road, a street or a path is surfaced with. */
export function roadBlock(paved: number, x: number, z: number): number {
  switch (paved) {
    case PAVED.CONCRETE:
      return B.POLISHED_ANDESITE;
    case PAVED.CYCLE:
      return B.POLISHED_GRANITE;
    case PAVED.SETT:
      return hash2(x, z, 60) % 100 < 20 ? B.ANDESITE : B.STONE_BRICKS;
    case PAVED.COBBLE:
      return hash2(x, z, 60) % 100 < 15 ? B.MOSSY_COBBLESTONE : B.COBBLESTONE;
    case PAVED.GRAVEL:
      return hash2(x, z, 60) % 100 < 25 ? B.COARSE_DIRT : B.GRAVEL;
    case PAVED.SIDEWALK:
      return B.SMOOTH_STONE;
    default:
      // Asphalt, as grey as a road is in daylight. Plain stone also comes as a slab, and half
      // steps are what let a player walk up a sloping street without jumping.
      return B.STONE;
  }
}

/** The block on top of a column. */
export function topBlock(cls: number, variant: number, x: number, z: number, scale = 1): number {
  switch (cls) {
    case S.FOREST:
      return variant === LEAF.NEEDLE && hash2(x, z, 51) % 100 < 35 ? B.PODZOL : B.GRASS_BLOCK;
    case S.FARMLAND: {
      const crop = cropOf(fieldRoll(variant, x, z, scale));
      return crop === CROP.PASTURE || crop === CROP.RAPE ? B.GRASS_BLOCK : crop === CROP.FALLOW ? B.COARSE_DIRT : B.FARMLAND;
    }
    case S.SAND:
      return B.SAND;
    case S.ROCK: {
      const r = hash2(x, z, 52) % 100;
      return r < 12 ? B.GRAVEL : r < 28 ? B.ANDESITE : B.STONE;
    }
    case S.GRAVEL:
      return B.GRAVEL;
    case S.SNOW:
      return B.SNOW_BLOCK;
    case S.WATER:
      return hash2(x, z, 53) % 100 < 25 ? B.GRAVEL : B.DIRT;
    case S.SEA:
      return hash2(x, z, 53) % 100 < 15 ? B.GRAVEL : B.SAND;
    case S.URBAN: {
      const r = hash2(x, z, 54) % 100;
      return r < 45 ? B.GRASS_BLOCK : r < 80 ? B.LIGHT_GRAY_CONCRETE : B.GRAVEL;
    }
    case S.ROAD:
      if (variant & PAVED.MARKING) return B.SMOOTH_QUARTZ;
      return roadBlock(variant, x, z);
    case S.PAVING:
      return variant === PAVED.ASPHALT ? B.POLISHED_ANDESITE : roadBlock(variant, x, z);
    case S.PATH:
      return B.DIRT_PATH;
    case S.TRACK:
      return hash2(x, z, 55) % 100 < 20 ? B.GRAVEL : B.COARSE_DIRT;
    case S.RAIL:
      return B.GRAVEL;
    case S.PITCH:
      return B.MOSS_BLOCK;
    case S.PIER:
      return B.OAK_PLANKS;
    case S.BUILDING:
      return B.SMOOTH_STONE;
    case S.YARD: {
      // Trodden earth where yards are not paved.
      if (variant === 1) return EARTH[Math.min(EARTH.length - 1, Math.max(0, Math.floor(noise2(x, z, 18, 59) * EARTH.length + (hash2(x, z, 57) % 100) / 200 - 0.25)))];
      // Each yard its own paving, with the odd stone of another kind in it.
      const kind = Math.floor(noise2(x, z, 14, 56) * YARDS.length * 0.999);
      return hash2(x, z, 57) % 100 < 14 ? YARDS[(kind + 1) % YARDS.length] : YARDS[kind];
    }
    case S.BARE:
      if (variant === 1) return hash2(x, z, 58) % 100 < 12 ? B.SANDSTONE : B.SAND;
      return [B.COARSE_DIRT, B.COARSE_DIRT, B.GRAVEL, B.DIRT][hash2(x, z, 58) % 4];
    default:
      return B.GRASS_BLOCK;
  }
}

/** The three blocks under the top one. */
export function fillBlock(cls: number): number {
  switch (cls) {
    case S.SAND:
    case S.SEA:
      return B.SAND;
    case S.ROCK:
    case S.GRAVEL:
    case S.ROAD:
    case S.PAVING:
    case S.RAIL:
    case S.BUILDING:
    case S.YARD:
      return B.STONE;
    case S.SNOW:
      return B.SNOW_BLOCK;
    case S.PIER:
      return B.OAK_PLANKS;
    default:
      return B.DIRT;
  }
}

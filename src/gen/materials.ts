import * as B from './blocks';
import { LEAF, S } from './features';
import { hash2 } from './raster';

/** The block on top of a column. */
export function topBlock(cls: number, variant: number, x: number, z: number): number {
  switch (cls) {
    case S.FOREST:
      return variant === LEAF.NEEDLE && hash2(x, z, 51) % 100 < 35 ? B.PODZOL : B.GRASS_BLOCK;
    case S.FARMLAND:
      return variant % 5 === 4 ? B.COARSE_DIRT : B.FARMLAND;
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
      return B.GRAY_CONCRETE;
    case S.PAVING:
      return B.POLISHED_ANDESITE;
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
      return B.STONE;
    case S.SNOW:
      return B.SNOW_BLOCK;
    case S.PIER:
      return B.OAK_PLANKS;
    default:
      return B.DIRT;
  }
}

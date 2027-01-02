// Biomes. Blocks say what the world is built of; the biome of a column says
// how it feels: the green of its grass and leaves, the colour of its water,
// whether it rains or snows, which sounds and animals it has. One biome for a
// whole world made the Alps and the tropics the same shade of green.
import { S, WATER_FLOWING } from './features';
import type { WorldModel } from './model';
import { treeLine } from './terrain';

export const BIOMES = [
  'minecraft:plains',
  'minecraft:forest',
  'minecraft:birch_forest',
  'minecraft:taiga',
  'minecraft:snowy_taiga',
  'minecraft:snowy_plains',
  'minecraft:snowy_slopes',
  'minecraft:frozen_peaks',
  'minecraft:stony_peaks',
  'minecraft:meadow',
  'minecraft:savanna',
  'minecraft:desert',
  'minecraft:jungle',
  'minecraft:sparse_jungle',
  'minecraft:swamp',
  'minecraft:mangrove_swamp',
  'minecraft:river',
  'minecraft:beach',
  'minecraft:ocean',
  'minecraft:warm_ocean',
  'minecraft:lukewarm_ocean',
  'minecraft:cold_ocean',
  'minecraft:windswept_hills',
] as const;

const id = (name: string) => BIOMES.indexOf(`minecraft:${name}` as (typeof BIOMES)[number]);
const PLAINS = id('plains');
const FOREST = id('forest');
const TAIGA = id('taiga');
const SNOWY_TAIGA = id('snowy_taiga');
const SNOWY_PLAINS = id('snowy_plains');
const SNOWY_SLOPES = id('snowy_slopes');
const FROZEN_PEAKS = id('frozen_peaks');
const STONY_PEAKS = id('stony_peaks');
const MEADOW = id('meadow');
const SAVANNA = id('savanna');
const DESERT = id('desert');
const JUNGLE = id('jungle');
const SPARSE_JUNGLE = id('sparse_jungle');
const SWAMP = id('swamp');
const MANGROVE = id('mangrove_swamp');
const RIVER = id('river');
const BEACH = id('beach');
const WINDSWEPT = id('windswept_hills');

/** Open land, woodland and whether it is a hot, dry or wet place, by the look of the region (see look.ts). */
function climate(look: string, latitude: number): { open: number; wood: number; wet: number } {
  switch (look) {
    case 'arid':
      return { open: DESERT, wood: SAVANNA, wet: SWAMP };
    case 'mediterranean':
    case 'south asia':
    case 'africa':
    case 'oceania':
      return { open: SAVANNA, wood: look === 'south asia' ? SPARSE_JUNGLE : SAVANNA, wet: SWAMP };
    case 'tropics':
      return { open: SPARSE_JUNGLE, wood: JUNGLE, wet: MANGROVE };
    case 'latin america':
      return Math.abs(latitude) < 14 ? { open: SPARSE_JUNGLE, wood: JUNGLE, wet: MANGROVE } : { open: SAVANNA, wood: SAVANNA, wet: SWAMP };
    default:
      return { open: PLAINS, wood: FOREST, wet: SWAMP };
  }
}

/** Give every column its biome. `latitude` and the real heights in `m.elev` stand for the climate. */
export function assignBiomes(m: WorldModel, latitude: number) {
  const { n, surf, variant, elev, biome } = m;
  const here = climate(m.look.name, latitude);
  const trees = treeLine(latitude);
  const far = Math.abs(latitude);
  // Where winters are long, the ground is snowy plains and taiga however it is used.
  const arctic = far > 64;
  const boreal = far > 56;
  const sea = id(far < 25 ? 'warm_ocean' : far < 38 ? 'lukewarm_ocean' : far > 55 ? 'cold_ocean' : 'ocean');
  for (let i = 0; i < n; i++) {
    const cls = surf[i];
    const e = elev[i];
    let b: number;
    if (cls === S.SEA) b = sea;
    else if (cls === S.WATER) b = variant[i] & WATER_FLOWING || here.open === PLAINS ? RIVER : here.wet === MANGROVE ? MANGROVE : RIVER;
    else if (cls === S.SNOW) b = e > trees + 1200 ? FROZEN_PEAKS : SNOWY_SLOPES;
    else if (arctic) b = cls === S.FOREST ? SNOWY_TAIGA : SNOWY_PLAINS;
    else if (e > trees + 800) b = SNOWY_SLOPES;
    else if (e > trees) b = cls === S.ROCK ? STONY_PEAKS : MEADOW;
    else if (cls === S.WETLAND) b = here.wet;
    else if (cls === S.FOREST) b = boreal || e > trees - 700 || variant[i] === 1 ? TAIGA : here.wood;
    else if (cls === S.SAND && here.open === PLAINS) b = BEACH;
    else if (cls === S.ROCK && e > trees - 500) b = WINDSWEPT;
    else if (e > trees - 600 && here.open === PLAINS) b = MEADOW;
    else b = boreal && here.open === PLAINS ? TAIGA : here.open;
    biome[i] = b;
  }
}

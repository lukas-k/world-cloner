// Trees. A tree is kept as a record and drawn into chunks when they are
// written. Each kind is a rule that grows a tree of a given height: round
// crowns for oak and lime, slender birch, columns of poplar and cypress, cones
// of spruce, pines with a bare trunk, palms, flat-topped acacias. Tall trees
// carry their crown well above head height, so streets lined with them can be
// walked along.
import * as B from './blocks';
import type { Tree } from './model';
import { hash2 } from './raster';

export const TREE = { OAK: 0, BIRCH: 1, SPRUCE: 2, FRUIT: 3, ROUND: 4, POPLAR: 5, PINE: 6, PALM: 7, ACACIA: 8, CYPRESS: 9, CHERRY: 10, JUNGLE: 11, BUSH: 12 } as const;

/** Height in blocks when none is known: [least, spread]. */
const HEIGHT: Record<number, [number, number]> = {
  [TREE.OAK]: [8, 5],
  [TREE.BIRCH]: [8, 5],
  [TREE.SPRUCE]: [10, 8],
  [TREE.FRUIT]: [4, 1],
  [TREE.ROUND]: [11, 7],
  [TREE.POPLAR]: [12, 7],
  [TREE.PINE]: [10, 7],
  [TREE.PALM]: [7, 5],
  [TREE.ACACIA]: [6, 3],
  [TREE.CYPRESS]: [9, 7],
  [TREE.CHERRY]: [6, 3],
  [TREE.JUNGLE]: [14, 10],
  [TREE.BUSH]: [2, 1],
};

/** The height a tree will be drawn at, in blocks. */
export function treeHeight(t: Tree, small: boolean): number {
  const [least, spread] = HEIGHT[t.kind] ?? HEIGHT[TREE.OAK];
  const own = t.height && t.height > 0 ? t.height : least + (t.seed % (spread + 1));
  const height = small ? Math.max(3, Math.round(own / 2)) : own;
  return Math.max(t.kind === TREE.BUSH ? 1 : 3, Math.min(34, height));
}

/** How far from its trunk a tree of that height reaches, in cells. */
export function treeReach(kind: number, height: number): number {
  switch (kind) {
    case TREE.POPLAR:
    case TREE.CYPRESS:
      return 2;
    case TREE.BIRCH:
    case TREE.FRUIT:
    case TREE.BUSH:
      return 3;
    case TREE.SPRUCE:
      return Math.min(5, 2 + Math.ceil(height * 0.17));
    default:
      return Math.min(7, 2 + Math.ceil(height * 0.3));
  }
}

type Put = (x: number, y: number, z: number, id: number) => void;

/** A ball of leaves, a little ragged at its surface. */
function crown(put: Put, x: number, y: number, z: number, radius: number, rise: number, leaves: number, seed: number) {
  const r = Math.ceil(radius);
  const up = Math.ceil(rise);
  for (let dy = -up; dy <= up; dy++) {
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        const d = (dx * dx + dz * dz) / (radius * radius) + (dy * dy) / (rise * rise);
        if (d > 1) continue;
        if (d > 0.7 && hash2(x + dx, z + dz, seed + dy) % 3 === 0) continue;
        put(x + dx, y + dy, z + dz, leaves);
      }
    }
  }
}

/** Write a tree's blocks through `put`, in grid coordinates. Leaves first, so the trunk wins. */
export function stampTree(t: Tree, small: boolean, put: Put) {
  const { x, z, y, seed } = t;
  const height = treeHeight(t, small);
  switch (t.kind) {
    case TREE.BUSH:
      put(x, y + 1, z, B.OAK_LEAVES);
      if (height > 1) {
        put(x, y + 2, z, B.OAK_LEAVES);
        for (const [dx, dz] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          if (hash2(x + dx, z + dz, seed) % 2 === 0) put(x + dx, y + 1, z + dz, B.OAK_LEAVES);
        }
      }
      return;
    case TREE.SPRUCE: {
      // A cone in tiers, widest near the ground.
      const skirt = Math.max(2, Math.round(height * 0.2));
      put(x, y + height + 1, z, B.SPRUCE_LEAVES);
      for (let dy = height; dy >= skirt; dy--) {
        const wide = Math.min(4, 0.6 + (height - dy) * 0.24);
        const r = (height - dy) % 2 === 0 ? Math.max(1, Math.floor(wide)) : Math.ceil(wide);
        for (let dz = -r; dz <= r; dz++) {
          for (let dx = -r; dx <= r; dx++) {
            if (Math.abs(dx) + Math.abs(dz) > r + (r > 1 ? 1 : 0)) continue;
            put(x + dx, y + dy, z + dz, B.SPRUCE_LEAVES);
          }
        }
      }
      for (let dy = 1; dy <= height; dy++) put(x, y + dy, z, B.SPRUCE_LOG);
      return;
    }
    case TREE.PINE: {
      // A long bare trunk under a flat crown.
      const r = Math.min(4, 2 + height * 0.12);
      crown(put, x, y + height, z, r, 1.6, B.SPRUCE_LEAVES, seed);
      for (let dy = 1; dy <= height; dy++) put(x, y + dy, z, B.SPRUCE_LOG);
      return;
    }
    case TREE.POPLAR:
    case TREE.CYPRESS: {
      const leaves = t.kind === TREE.CYPRESS ? B.SPRUCE_LEAVES : B.BIRCH_LEAVES;
      const log = t.kind === TREE.CYPRESS ? B.SPRUCE_LOG : B.OAK_LOG;
      const from = t.kind === TREE.CYPRESS ? 1 : 3;
      crown(put, x, y + (height + from) / 2 + 0.5, z, 1.5, (height - from) / 2 + 1, leaves, seed);
      for (let dy = 1; dy <= height - 1; dy++) put(x, y + dy, z, log);
      return;
    }
    case TREE.PALM: {
      const top = y + height;
      // Fronds arch out from the top and droop at their tips.
      for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
        [1, 1],
        [-1, -1],
        [1, -1],
        [-1, 1],
      ]) {
        const reach = dx !== 0 && dz !== 0 ? 2 : 3 + (height > 8 ? 1 : 0);
        for (let k = 1; k <= reach; k++) put(x + dx * k, top + (k === 1 ? 1 : k === reach ? -1 : 0), z + dz * k, B.JUNGLE_LEAVES);
      }
      put(x, top + 1, z, B.JUNGLE_LEAVES);
      for (let dy = 1; dy <= height; dy++) put(x, y + dy, z, B.JUNGLE_LOG);
      return;
    }
    case TREE.ACACIA: {
      const r = Math.min(4, 2.5 + height * 0.15);
      crown(put, x, y + height, z, r, 1.1, B.ACACIA_LEAVES, seed);
      for (let dy = 1; dy <= height; dy++) put(x, y + dy, z, B.ACACIA_LOG);
      return;
    }
    case TREE.FRUIT: {
      crown(put, x, y + height, z, 1.8, 1.4, B.OAK_LEAVES, seed);
      for (let dy = 1; dy < height; dy++) put(x, y + dy, z, B.OAK_LOG);
      return;
    }
    default: {
      // Round crowns: oak, lime and maple, birch, cherry, the big trees of the tropics.
      const birch = t.kind === TREE.BIRCH;
      const leaves = birch
        ? B.BIRCH_LEAVES
        : t.kind === TREE.CHERRY
          ? B.CHERRY_LEAVES
          : t.kind === TREE.JUNGLE
            ? B.JUNGLE_LEAVES
            : t.kind === TREE.ROUND && seed % 5 === 0
              ? B.DARK_OAK_LEAVES
              : B.OAK_LEAVES;
      const log = birch
        ? B.BIRCH_LOG
        : t.kind === TREE.CHERRY
          ? B.CHERRY_LOG
          : t.kind === TREE.JUNGLE
            ? B.JUNGLE_LOG
            : t.kind === TREE.ROUND && seed % 5 === 0
              ? B.DARK_OAK_LOG
              : B.OAK_LOG;
      const radius = birch ? Math.min(3, 1.6 + height * 0.08) : Math.min(6, Math.max(2, height * (t.kind === TREE.CHERRY ? 0.42 : 0.32)));
      const rise = birch ? Math.max(2, height * 0.3) : Math.min(5, Math.max(1.8, height * 0.3));
      const middle = Math.max(2 + rise, height - rise + 0.5);
      crown(put, x, y + middle, z, radius, rise, leaves, seed);
      // A second, smaller ball off to one side keeps big crowns from being spheres.
      if (radius >= 3.5) crown(put, x + ((seed >> 3) % 3) - 1, y + middle + 1, z + ((seed >> 5) % 3) - 1, radius * 0.7, rise * 0.8, leaves, seed + 7);
      const trunk = Math.round(middle);
      for (let dy = 1; dy <= trunk; dy++) put(x, y + dy, z, log);
      // The largest stand on a foot of four.
      if (height >= 20)
        for (let dy = 1; dy <= 3; dy++)
          for (const [dx, dz] of [
            [1, 0],
            [0, 1],
            [1, 1],
          ])
            put(x + dx, y + dy, z + dz, log);
    }
  }
}

/** Which trees grow where: kinds and how often, for leafy trees and for the place as a whole. */
const MIX: Record<string, [number, number][]> = {
  temperate: [
    [TREE.OAK, 32],
    [TREE.ROUND, 34],
    [TREE.BIRCH, 16],
    [TREE.POPLAR, 6],
    [TREE.CHERRY, 2],
    [TREE.SPRUCE, 10],
  ],
  boreal: [
    [TREE.SPRUCE, 50],
    [TREE.PINE, 22],
    [TREE.BIRCH, 28],
  ],
  mediterranean: [
    [TREE.PINE, 28],
    [TREE.CYPRESS, 18],
    [TREE.OAK, 26],
    [TREE.FRUIT, 20],
    [TREE.PALM, 8],
  ],
  arid: [
    [TREE.PALM, 50],
    [TREE.ACACIA, 38],
    [TREE.BUSH, 12],
  ],
  monsoon: [
    [TREE.ROUND, 38],
    [TREE.ACACIA, 20],
    [TREE.PALM, 18],
    [TREE.OAK, 24],
  ],
  tropics: [
    [TREE.JUNGLE, 44],
    [TREE.PALM, 28],
    [TREE.ROUND, 28],
  ],
  savanna: [
    [TREE.ACACIA, 58],
    [TREE.ROUND, 22],
    [TREE.PALM, 12],
    [TREE.BUSH, 8],
  ],
};

/** The mix of trees for a look (see look.ts) and a latitude. */
export function treeZone(look: string, latitude: number, cold: boolean): string {
  if (cold || look === 'nordic' || Math.abs(latitude) > 58) return 'boreal';
  switch (look) {
    case 'mediterranean':
      return 'mediterranean';
    case 'arid':
      return 'arid';
    case 'south asia':
      return 'monsoon';
    case 'tropics':
      return 'tropics';
    case 'africa':
    case 'oceania':
      return 'savanna';
    case 'latin america':
      return Math.abs(latitude) < 14 ? 'tropics' : 'savanna';
    default:
      return 'temperate';
  }
}

/** Pick a kind of tree for a zone. `leaf` narrows it where the map says needle-leaved or broad-leaved (1 or 2; 0 for unknown). */
export function pickTree(zone: string, leaf: number, roll: number): number {
  let mix = MIX[zone] ?? MIX.temperate;
  const needle = (kind: number) => kind === TREE.SPRUCE || kind === TREE.PINE || kind === TREE.CYPRESS;
  if (leaf === 1) mix = mix.filter(([kind]) => needle(kind));
  else if (leaf === 2) mix = mix.filter(([kind]) => !needle(kind));
  if (mix.length === 0) return leaf === 1 ? TREE.SPRUCE : TREE.OAK;
  let total = 0;
  for (const [, weight] of mix) total += weight;
  let at = roll % total;
  for (const [kind, weight] of mix) {
    if (at < weight) return kind;
    at -= weight;
  }
  return mix[0][0];
}

const GENUS: Record<string, number> = {
  quercus: TREE.OAK,
  betula: TREE.BIRCH,
  tilia: TREE.ROUND,
  acer: TREE.ROUND,
  fagus: TREE.ROUND,
  platanus: TREE.ROUND,
  fraxinus: TREE.ROUND,
  aesculus: TREE.ROUND,
  ulmus: TREE.ROUND,
  carpinus: TREE.OAK,
  robinia: TREE.OAK,
  salix: TREE.OAK,
  alnus: TREE.BIRCH,
  sorbus: TREE.FRUIT,
  populus: TREE.POPLAR,
  picea: TREE.SPRUCE,
  abies: TREE.SPRUCE,
  larix: TREE.SPRUCE,
  pseudotsuga: TREE.SPRUCE,
  pinus: TREE.PINE,
  cedrus: TREE.PINE,
  cupressus: TREE.CYPRESS,
  thuja: TREE.CYPRESS,
  taxus: TREE.CYPRESS,
  juniperus: TREE.CYPRESS,
  malus: TREE.FRUIT,
  pyrus: TREE.FRUIT,
  olea: TREE.FRUIT,
  citrus: TREE.FRUIT,
  prunus: TREE.CHERRY,
  phoenix: TREE.PALM,
  washingtonia: TREE.PALM,
  cocos: TREE.PALM,
  trachycarpus: TREE.PALM,
  acacia: TREE.ACACIA,
  eucalyptus: TREE.ROUND,
  ficus: TREE.JUNGLE,
  // What cities plant along their streets, by the tree we build that it most looks like.
  celtis: TREE.ROUND,
  zelkova: TREE.ROUND,
  liquidambar: TREE.ROUND,
  liriodendron: TREE.ROUND,
  catalpa: TREE.ROUND,
  paulownia: TREE.ROUND,
  juglans: TREE.ROUND,
  castanea: TREE.ROUND,
  corylus: TREE.ROUND,
  morus: TREE.ROUND,
  gleditsia: TREE.OAK,
  styphnolobium: TREE.OAK,
  sophora: TREE.OAK,
  gymnocladus: TREE.OAK,
  ailanthus: TREE.OAK,
  koelreuteria: TREE.OAK,
  ginkgo: TREE.BIRCH,
  magnolia: TREE.CHERRY,
  cercis: TREE.CHERRY,
  lagerstroemia: TREE.CHERRY,
  crataegus: TREE.FRUIT,
  amelanchier: TREE.FRUIT,
  ligustrum: TREE.FRUIT,
  elaeagnus: TREE.FRUIT,
  metasequoia: TREE.SPRUCE,
  taxodium: TREE.SPRUCE,
  sequoiadendron: TREE.SPRUCE,
  chamaecyparis: TREE.CYPRESS,
};

/** The kind of a mapped tree from its genus or species tag, or -1 when that says nothing. */
export function treeOfGenus(genus: string | undefined, species: string | undefined): number {
  const name = (genus ?? species ?? '').trim().toLowerCase().split(/[\s_]/)[0];
  return GENUS[name] ?? -1;
}

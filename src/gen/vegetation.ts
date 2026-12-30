import * as B from './blocks';
import { type Features, LEAF, S } from './features';
import { CROP, cropOf, fieldRoll } from './materials';
import { NO_WATER, type Tree, type WorldModel } from './model';
import { hash2 } from './raster';
import { isBarrier } from './structures';
import { treeLine } from './terrain';

export const TREE = { OAK: 0, BIRCH: 1, SPRUCE: 2, FRUIT: 3 } as const;
/** No tree reaches further than this from its trunk. */
export const TREE_RADIUS = 2;

const FLOWERS = [B.DANDELION, B.POPPY, B.OXEYE_DAISY, B.CORNFLOWER];
const ROOTS = [B.POTATOES, B.CARROTS, B.BEETROOTS];
const TOWN_BLOCKS = [B.BRICKS, B.WHITE_TERRACOTTA, B.RED_TERRACOTTA, B.STONE_BRICKS, B.LIGHT_GRAY_CONCRETE, B.BROWN_TERRACOTTA];

/** Write a tree's blocks through `put`, in grid coordinates. Leaves first, so the trunk wins. */
export function stampTree(t: Tree, small: boolean, put: (x: number, y: number, z: number, id: number) => void) {
  const { x, z, y, seed } = t;
  if (t.kind === TREE.SPRUCE) {
    const th = small ? 4 + (seed % 2) : 6 + (seed % 4);
    put(x, y + th + 1, z, B.SPRUCE_LEAVES);
    for (let dy = th; dy >= 2; dy--) {
      const r = (th - dy) % 2 === 0 ? 1 : 2;
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) + Math.abs(dz) > (r === 1 ? 1 : 3)) continue;
          put(x + dx, y + dy, z + dz, B.SPRUCE_LEAVES);
        }
      }
    }
    for (let dy = 1; dy <= th; dy++) put(x, y + dy, z, B.SPRUCE_LOG);
    return;
  }
  if (t.kind === TREE.FRUIT) {
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        put(x + dx, y + 3, z + dz, B.OAK_LEAVES);
        if (dx === 0 || dz === 0) put(x + dx, y + 4, z + dz, B.OAK_LEAVES);
      }
    }
    put(x, y + 1, z, B.OAK_LOG);
    put(x, y + 2, z, B.OAK_LOG);
    return;
  }
  const birch = t.kind === TREE.BIRCH;
  const leaves = birch ? B.BIRCH_LEAVES : B.OAK_LEAVES;
  const th = small ? 3 + (seed % 2) : (birch ? 5 : 4) + (seed % 3);
  for (let dy = th - 2; dy <= th + 1; dy++) {
    const r = dy >= th ? 1 : 2;
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        const corner = Math.abs(dx) === r && Math.abs(dz) === r;
        if (corner && (r === 1 ? dy === th + 1 : (hash2(x + dx, z + dz, seed + dy) & 1) === 0)) continue;
        put(x + dx, y + dy, z + dz, leaves);
      }
    }
  }
  for (let dy = 1; dy <= th; dy++) put(x, y + dy, z, birch ? B.BIRCH_LOG : B.OAK_LOG);
}

/** Forests, park trees, orchards and individually mapped trees. Returns how many were planted. */
export function plantTrees(m: WorldModel, f: Features, latitude: number): number {
  const { w, h, surf, variant, bld, ground, elev, scale } = m;
  if (scale > 2) return 0;
  const coldLine = treeLine(latitude) - 600;
  const far = Math.abs(latitude) > 58;
  const cool = Math.abs(latitude) > 45;

  const kindFor = (leaf: number, x: number, z: number): number => {
    const roll = hash2(x, z, 17) % 100;
    const broad = roll % 4 === 0 ? TREE.BIRCH : TREE.OAK;
    if (leaf === LEAF.NEEDLE) return TREE.SPRUCE;
    if (leaf === LEAF.BROAD) return broad;
    if (leaf === LEAF.MIXED) return roll < 45 ? TREE.SPRUCE : broad;
    const e = elev[z * w + x];
    if (far || e > coldLine) return roll < 80 ? TREE.SPRUCE : TREE.BIRCH;
    if (cool || e > 900) return roll < 30 ? TREE.SPRUCE : broad;
    return broad;
  };

  let planted = 0;
  const plant = (x: number, z: number, kind: number) => {
    // Keep the crown clear of buildings.
    for (let dz = -TREE_RADIUS; dz <= TREE_RADIUS; dz++) {
      for (let dx = -TREE_RADIUS; dx <= TREE_RADIUS; dx++) {
        const nx = x + dx;
        const nz = z + dz;
        if (nx >= 0 && nz >= 0 && nx < w && nz < h && bld[nz * w + nx] !== 0) return;
      }
    }
    const i = z * w + x;
    if (isBarrier(m.decor[i]) || m.decor[i] === B.STONE_BRICKS) return;
    m.decor[i] = 0;
    m.addTree({ x, z, y: ground[i], kind, seed: hash2(x, z, 23) & 0xffff }, TREE_RADIUS);
    planted++;
  };

  const scatter = (cls: number, spacing: number, skipPercent: number, seed: number) => {
    for (let gz = 0; gz * spacing < h; gz++) {
      for (let gx = 0; gx * spacing < w; gx++) {
        const r = hash2(gx, gz, seed);
        if (r % 100 < skipPercent) continue;
        const x = gx * spacing + ((r >>> 8) % spacing);
        const z = gz * spacing + ((r >>> 16) % spacing);
        if (x >= w || z >= h) continue;
        const i = z * w + x;
        if (surf[i] !== cls) continue;
        plant(x, z, cls === S.ORCHARD ? TREE.FRUIT : kindFor(cls === S.FOREST ? variant[i] : LEAF.BROAD, x, z));
      }
    }
  };
  scatter(S.FOREST, scale === 1 ? 5 : 4, 12, 21);
  const canopy = m.canopy;
  if (canopy) {
    // Satellite data shows where crowns are: trees in gardens, parks and
    // fields stand where they really do, a little wider apart than in a wood.
    const spacing = scale === 1 ? 6 : 4;
    for (let gz = 0; gz * spacing < h; gz++) {
      for (let gx = 0; gx * spacing < w; gx++) {
        const r = hash2(gx, gz, 24);
        if (r % 100 < 20) continue;
        const x = gx * spacing + ((r >>> 8) % spacing);
        const z = gz * spacing + ((r >>> 16) % spacing);
        if (x >= w || z >= h) continue;
        const i = z * w + x;
        if (!canopy[i]) continue;
        const cls = surf[i];
        if (
          cls === S.GRASS ||
          cls === S.MEADOW ||
          cls === S.PARK ||
          cls === S.SCRUB ||
          cls === S.FARMLAND ||
          cls === S.WETLAND ||
          cls === S.BARE ||
          cls === S.PAVING ||
          cls === S.YARD
        ) {
          plant(x, z, kindFor(LEAF.BROAD, x, z));
        }
      }
    }
  } else {
    scatter(S.PARK, scale === 1 ? 11 : 7, 45, 22);
  }

  // Orchards stand in rows.
  const row = scale === 1 ? 5 : 4;
  for (let z = 2; z < h; z += row) {
    for (let x = 2; x < w; x += row) {
      if (surf[z * w + x] === S.ORCHARD) plant(x, z, TREE.FRUIT);
    }
  }

  const free = (x: number, z: number) => {
    if (x < 0 || z < 0 || x >= w || z >= h) return false;
    const cls = surf[z * w + x];
    return cls !== S.WATER && cls !== S.SEA && cls !== S.BUILDING && cls !== S.ROAD && cls !== S.RAIL && cls !== S.FOREST;
  };
  for (const t of f.trees) {
    const x = Math.floor(t.x);
    const z = Math.floor(t.z);
    if (free(x, z)) plant(x, z, kindFor(t.leaf === LEAF.ANY ? LEAF.BROAD : t.leaf, x, z));
  }
  const step = Math.max(4, Math.round(8 / scale));
  for (const pts of f.treeRows) {
    let carry = 0;
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const dx = pts[i + 2] - pts[i];
      const dz = pts[i + 3] - pts[i + 1];
      const len = Math.hypot(dx, dz);
      for (let d = carry; d < len; d += step) {
        const x = Math.floor(pts[i] + (dx * d) / len);
        const z = Math.floor(pts[i + 1] + (dz * d) / len);
        if (free(x, z)) plant(x, z, kindFor(LEAF.BROAD, x, z));
      }
      carry = (carry - len) % step;
      if (carry < 0) carry += step;
    }
  }
  return planted;
}

/** Plants, crops and, at landscape scales, tree canopy and town texture. */
export function scatterDecor(m: WorldModel) {
  const { w, h, surf, variant, decor, ground, waterTop, scale } = m;
  const coarse = scale > 2;
  for (let z = 0; z < h; z++) {
    for (let x = 0; x < w; x++) {
      const i = z * w + x;
      if (waterTop[i] !== NO_WATER) continue;
      const roll = hash2(x, z, 31) % 1000;
      const flower = FLOWERS[(roll >>> 2) % FLOWERS.length];
      let d = 0;
      switch (surf[i]) {
        case S.GRASS:
          if (!coarse) d = roll < 90 ? B.SHORT_GRASS : roll < 95 ? flower : 0;
          break;
        case S.MEADOW:
          if (!coarse) d = roll < 330 ? B.SHORT_GRASS : roll < 360 ? flower : 0;
          break;
        case S.PARK:
          if (coarse) d = roll < 220 ? B.OAK_LEAVES : 0;
          else d = roll < 70 ? B.SHORT_GRASS : roll < 85 ? flower : 0;
          break;
        case S.FOREST:
          if (coarse) {
            if (roll < 880) {
              d = variant[i] === LEAF.NEEDLE || (variant[i] === LEAF.MIXED && roll % 2 === 0) ? B.SPRUCE_LEAVES : B.OAK_LEAVES;
              if (roll < 300 && scale === 5) m.setVoxel(x, ground[i] + 2, z, d);
            }
          } else {
            d = roll < 60 ? B.FERN : roll < 110 ? B.SHORT_GRASS : 0;
          }
          break;
        case S.SCRUB:
          d = roll < (coarse ? 300 : 200) ? B.OAK_LEAVES : !coarse && roll < 480 ? B.SHORT_GRASS : 0;
          break;
        case S.ORCHARD:
          if (coarse) d = x % 3 === 0 ? B.OAK_LEAVES : 0;
          else d = roll < 80 ? B.SHORT_GRASS : 0;
          break;
        case S.WETLAND:
          if (roll < 150 && ground[i] > B.MIN_Y + 8) {
            // A puddle: one block of water set into the ground.
            waterTop[i] = ground[i];
            ground[i] -= 1;
          } else if (!coarse) {
            d = roll < 420 ? B.SHORT_GRASS : roll < 520 ? B.FERN : 0;
          }
          break;
        case S.FARMLAND: {
          const field = fieldRoll(variant[i], x, z, scale);
          const crop = cropOf(field);
          if (crop === CROP.PASTURE) d = roll < 550 ? B.SHORT_GRASS : roll < 565 ? flower : 0;
          else if (crop === CROP.RIPE) d = B.WHEAT_RIPE;
          else if (crop === CROP.GREEN) d = B.WHEAT_YOUNG;
          else if (crop === CROP.ROOTS) d = ROOTS[field % ROOTS.length];
          else if (crop === CROP.RAPE) d = roll < 850 ? B.DANDELION : B.SHORT_GRASS;
          break;
        }
        case S.URBAN: {
          // Houses as one- or two-block lumps; 2x2 clusters at 5 m per block.
          const cell = scale === 5 ? hash2(x >> 1, z >> 1, 41) : hash2(x, z, 41);
          if (cell % 100 < 38) d = TOWN_BLOCKS[(cell >>> 8) % TOWN_BLOCKS.length];
          break;
        }
      }
      if (d !== 0) decor[i] = d;
    }
  }
}

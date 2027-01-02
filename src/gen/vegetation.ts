import * as B from './blocks';
import { type Features, LEAF, S } from './features';
import { CROP, cropOf, fieldRoll } from './materials';
import { NO_WATER, type WorldModel } from './model';
import { hash2 } from './raster';
import { treeLine } from './terrain';
import { pickTree, TREE, treeReach, treeZone } from './trees';

const FLOWERS = [B.DANDELION, B.POPPY, B.OXEYE_DAISY, B.CORNFLOWER];
const ROOTS = [B.POTATOES, B.CARROTS, B.BEETROOTS];
/** What grows on the ground of itself and gives way to a tree. */
const SOFT = new Set([
  0,
  B.SHORT_GRASS,
  B.FERN,
  ...FLOWERS,
  ...B.GARDEN_FLOWERS,
  B.WHEAT_RIPE,
  B.WHEAT_YOUNG,
  ...ROOTS,
  B.OAK_LEAVES,
  B.BROWN_MUSHROOM,
  B.RED_MUSHROOM,
  B.SWEET_BERRY_BUSH,
  B.SUGAR_CANE,
  B.TALL_GRASS[0],
  B.DEAD_BUSH,
]);
const TOWN_BLOCKS = [B.BRICKS, B.WHITE_TERRACOTTA, B.RED_TERRACOTTA, B.STONE_BRICKS, B.LIGHT_GRAY_CONCRETE, B.BROWN_TERRACOTTA];

/**
 * Trees: the mapped ones where they are mapped; the rest where they really
 * stand, if tree heights measured from above are at hand (every peak in them
 * is a tree top); otherwise scattered over woods and over ground that
 * satellite land cover shows under trees. Returns how many were planted.
 */
export function plantTrees(m: WorldModel, f: Features, latitude: number): number {
  const { w, h, surf, variant, bld, ground, elev, scale } = m;
  if (scale > 2) return 0;
  const coldLine = treeLine(latitude) - 600;
  const zoneAt = (i: number) => treeZone(m.look.name, latitude, elev[i] > coldLine);
  const leafOf = (leaf: number) => (leaf === LEAF.NEEDLE ? 1 : leaf === LEAF.BROAD ? 2 : 0);

  let planted = 0;
  const plant = (x: number, z: number, kind: number, heightM = 0) => {
    if (x < 1 || z < 1 || x >= w - 1 || z >= h - 1) return;
    // The trunk keeps a step away from walls; the crown may reach over a roof.
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if (bld[(z + dz) * w + x + dx] !== 0) return;
    const i = z * w + x;
    // Not in place of anything that was put there on purpose: a fence, a lamp, a letter box.
    if (!SOFT.has(m.decor[i]) && !B.BLOCKS[m.decor[i]].name.endsWith('_slab')) return;
    m.decor[i] = 0;
    const height = heightM > 0 ? Math.max(3, Math.round(heightM / scale)) : 0;
    m.addTree({ x, z, y: ground[i], kind, seed: hash2(x, z, 23) & 0xffff, height: height || undefined }, treeReach(kind, height || 16));
    planted++;
  };
  const grows = (cls: number) => cls !== S.WATER && cls !== S.SEA && cls !== S.BUILDING && cls !== S.ROAD && cls !== S.RAIL && cls !== S.PIER && cls !== S.PITCH;

  // Mapped trees and rows of trees.
  const taken = new Uint8Array(m.n);
  const claim = (x: number, z: number, reach: number) => {
    for (let dz = -reach; dz <= reach; dz++) for (let dx = -reach; dx <= reach; dx++) if (x + dx >= 0 && z + dz >= 0 && x + dx < w && z + dz < h) taken[(z + dz) * w + x + dx] = 1;
  };
  for (const t of f.trees) {
    const x = Math.floor(t.x);
    const z = Math.floor(t.z);
    if (x < 0 || z < 0 || x >= w || z >= h || !grows(surf[z * w + x])) continue;
    const i = z * w + x;
    const measured = m.treeHeight ? m.treeHeight[i] : 0;
    plant(x, z, t.kind ?? pickTree(zoneAt(i), leafOf(t.leaf) || 2, hash2(x, z, 17)), t.heightM ?? (measured >= 4 ? measured : 0));
    claim(x, z, 3);
  }
  const step = Math.max(4, Math.round(9 / scale));
  for (const pts of f.treeRows) {
    let carry = 0;
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const dx = pts[i + 2] - pts[i];
      const dz = pts[i + 3] - pts[i + 1];
      const len = Math.hypot(dx, dz);
      for (let d = carry; d < len; d += step) {
        const x = Math.floor(pts[i] + (dx * d) / len);
        const z = Math.floor(pts[i + 1] + (dz * d) / len);
        if (x < 0 || z < 0 || x >= w || z >= h || !grows(surf[z * w + x])) continue;
        plant(x, z, pickTree(zoneAt(z * w + x), 2, hash2(Math.floor(pts[0]), Math.floor(pts[1]), 18)));
        claim(x, z, 3);
      }
      carry = (carry - len) % step;
      if (carry < 0) carry += step;
    }
  }

  // Orchards stand in rows.
  const row = scale === 1 ? 5 : 4;
  for (let z = 2; z < h; z += row) for (let x = 2; x < w; x += row) if (surf[z * w + x] === S.ORCHARD) plant(x, z, TREE.FRUIT);

  const heights = m.treeHeight;
  if (heights) {
    // Every peak in the measured heights is the top of a tree.
    const reach = scale === 1 ? 3 : 2;
    for (let z = reach; z < h - reach; z++) {
      for (let x = reach; x < w - reach; x++) {
        const i = z * w + x;
        const top = heights[i];
        if (top < 4 || taken[i] || !grows(surf[i]) || surf[i] === S.ORCHARD) continue;
        let peak = true;
        for (let dz = -reach; dz <= reach && peak; dz++) {
          for (let dx = -reach; dx <= reach; dx++) {
            const other = heights[i + dz * w + dx];
            // Where several cells share the height, the first in reading order is the tree.
            if (other > top || (other === top && (dz < 0 || (dz === 0 && dx < 0)))) {
              peak = false;
              break;
            }
          }
        }
        if (!peak) continue;
        const leaf = surf[i] === S.FOREST ? leafOf(variant[i]) : 0;
        plant(x, z, pickTree(zoneAt(i), leaf, hash2(x, z, 17)), top);
      }
    }
    return planted;
  }

  const scatter = (spacing: number, skipPercent: number, seed: number, wanted: (i: number) => boolean) => {
    for (let gz = 0; gz * spacing < h; gz++) {
      for (let gx = 0; gx * spacing < w; gx++) {
        const r = hash2(gx, gz, seed);
        if (r % 100 < skipPercent) continue;
        const x = gx * spacing + ((r >>> 8) % spacing);
        const z = gz * spacing + ((r >>> 16) % spacing);
        if (x >= w || z >= h) continue;
        const i = z * w + x;
        if (taken[i] || !wanted(i)) continue;
        plant(x, z, pickTree(zoneAt(i), surf[i] === S.FOREST ? leafOf(variant[i]) : 2, hash2(x, z, 17)));
      }
    }
  };
  // Larger trees stand further apart than the saplings of old.
  scatter(scale === 1 ? 7 : 5, 10, 21, (i) => surf[i] === S.FOREST);
  const canopy = m.canopy;
  if (canopy) {
    scatter(scale === 1 ? 8 : 5, 20, 24, (i) => {
      const cls = surf[i];
      return (
        canopy[i] === 1 &&
        (cls === S.GRASS || cls === S.MEADOW || cls === S.PARK || cls === S.SCRUB || cls === S.FARMLAND || cls === S.WETLAND || cls === S.BARE || cls === S.PAVING)
      );
    });
  } else {
    scatter(scale === 1 ? 13 : 8, 45, 22, (i) => surf[i] === S.PARK);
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
          if (!coarse) d = roll < 330 ? B.SHORT_GRASS : roll < 360 ? flower : roll < 372 ? B.FERN : 0;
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
            // The floor of a wood: ferns, grass, a bush here, a mushroom there.
            d =
              roll < 60
                ? B.FERN
                : roll < 110
                  ? B.SHORT_GRASS
                  : roll < 125
                    ? B.OAK_LEAVES
                    : roll < 131
                      ? B.BROWN_MUSHROOM
                      : roll < 134
                        ? B.RED_MUSHROOM
                        : roll < 142
                          ? B.SWEET_BERRY_BUSH
                          : 0;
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

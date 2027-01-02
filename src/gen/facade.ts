// What stands out from a wall. A building in the model is a hollow shell one
// block thick; seen from the street that is a flat sheet. Here it gets what
// gives a front its depth: eaves that overhang the wall, a ledge round a flat
// roof, shutters, balconies, chimneys and dormers. All of it is set into the
// cells just outside the wall, or onto the roof.
import * as B from './blocks';
import { MEASURED_FLAG, PITCHED_FLAG, ROOF_SHAPE, roofAt, STYLE } from './buildings';
import { hasCornice, trait } from './look';
import { NO_WINDOW, SHOP_FRONT, WALL, type WorldModel } from './model';
import { hash2 } from './raster';

/** north, east, south, west: the step to the cell on that side, and the index of that side in block lists. */
const SIDES: [number, number][] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

export function decorateFacades(m: WorldModel) {
  if (m.scale !== 1 || m.bBase.length === 0) return;
  const { w, h, bld, ground, look } = m;
  const free = (x: number, z: number) => x >= 0 && z >= 0 && x < w && z < h && bld[z * w + x] === 0;
  const roll = (b: number, salt: number) => hash2(m.bGroup[b], salt, 91) % 100;
  /** Per building: the highest roof level, and the cell picked for the chimney. */
  const crest = new Int16Array(m.bBase.length);
  const flue = new Int32Array(m.bBase.length).fill(-1);
  const flueRank = new Uint32Array(m.bBase.length).fill(0xffffffff);

  for (let z = 0; z < h; z++) {
    for (let x = 0; x < w; x++) {
      const i = z * w + x;
      if (bld[i] === 0) continue;
      const b = bld[i] - 1;
      if ((m.bStyle[b] & PITCHED_FLAG) !== 0) {
        const level = roofAt(m, i).level;
        if (level > crest[b]) crest[b] = level;
      }
    }
  }

  for (let z = 0; z < h; z++) {
    for (let x = 0; x < w; x++) {
      const i = z * w + x;
      const tag = bld[i];
      if (tag === 0) continue;
      const b = tag - 1;
      const style = m.bStyle[b] & 15;
      const pitched = (m.bStyle[b] & PITCHED_FLAG) !== 0;
      const base = m.bBase[b];
      const top = m.bTop[b];
      const kind = m.bKind[b];
      const isWall = (m.wallJoin[i] & WALL) !== 0;
      const { level, shape } = roofAt(m, i);
      const roofY = top + 1 + level;
      const set = B.ROOF_SET_OF.get(m.bRoof[b]);

      if (!isWall) {
        if (!pitched) continue;
        // A chimney comes out of the roof near the ridge.
        if (level >= Math.max(1, crest[b] - 1) && (kind === 'house' || kind === 'generic' || kind === 'apartments')) {
          const rank = hash2(x, z, b);
          if (rank < flueRank[b]) {
            flueRank[b] = rank;
            flue[b] = i;
          }
        }
        // Dormers: a window standing up out of the second course of a steep roof, every few cells along it.
        if (
          (m.bStyle[b] & MEASURED_FLAG) === 0 &&
          set &&
          level === 1 &&
          shape >= ROOF_SHAPE.NORTH &&
          shape <= ROOF_SHAPE.WEST &&
          top - base >= 6 &&
          roll(b, 4) < trait(look, 'dormers')
        ) {
          const [dx, dz] = SIDES[shape - 1];
          const along = dx === 0 ? x : z;
          const same = (cx: number, cz: number) => cx >= 0 && cz >= 0 && cx < w && cz < h && bld[cz * w + cx] === tag && roofAt(m, cz * w + cx).level === 1;
          if (along % 4 === 1 && same(x + dz, z + dx) && same(x - dz, z - dx) && bld[(z + dz) * w + x + dx] === tag && roofAt(m, (z + dz) * w + x + dx).level === 2) {
            m.setVoxel(x, roofY, z, B.GLASS);
            m.setVoxel(x, roofY + 1, z, set.slab);
          }
        }
        continue;
      }

      const open: number[] = [];
      for (let side = 0; side < 4; side++) if (free(x + SIDES[side][0], z + SIDES[side][1])) open.push(side);
      if (open.length === 0) continue;

      if (pitched && set) {
        // Eaves: the roof carries on one cell past the wall, on the low side a step further down.
        const put = (ox: number, oz: number, y: number, id: number) => {
          if (y > ground[oz * w + ox] + 2) m.setVoxel(ox, y, oz, id);
        };
        for (const side of open) {
          const ox = x + SIDES[side][0];
          const oz = z + SIDES[side][1];
          if (shape >= ROOF_SHAPE.NORTH && shape <= ROOF_SHAPE.WEST) {
            const uphill = shape - 1;
            if (side === (uphill + 2) % 4) put(ox, oz, roofY - 1, set.stairs[uphill]);
            else if (side !== uphill) put(ox, oz, roofY, set.stairs[uphill]);
          } else {
            put(ox, oz, roofY, set.slab);
          }
        }
        if (open.length === 2 && (open[0] + 2) % 4 !== open[1]) {
          // The corner of the roof, where two overhangs meet.
          const ox = x + SIDES[open[0]][0] + SIDES[open[1]][0];
          const oz = z + SIDES[open[0]][1] + SIDES[open[1]][1];
          if (free(ox, oz)) put(ox, oz, shape === ROOF_SHAPE.SLAB || shape === ROOF_SHAPE.BLOCK ? roofY : roofY - 1, set.slab);
        }
      } else if (!pitched && style !== STYLE.CANOPY && style !== STYLE.GLASS && top - base >= 6 && hasCornice(look) && kind !== 'industrial' && kind !== 'small') {
        // A ledge round the top of a flat-roofed building.
        const ledge = B.SLAB_OF.get(m.bWall[b]) ?? B.SMOOTH_STONE_SLAB;
        for (const side of open) m.setVoxel(x + SIDES[side][0], top + 1, z + SIDES[side][1], ledge);
      }

      // The rest hangs on straight stretches of wall only.
      const u = m.wallU[i];
      if (open.length !== 1 || u === NO_WINDOW || m.bldFloor.has(i)) continue;
      const side = open[0];
      const ox = x + SIDES[side][0];
      const oz = z + SIDES[side][1];
      const storeys = top - base;
      if (style === STYLE.HOUSE && u % 3 === 0 && !m.doors.has(i) && roll(b, 1) < trait(look, 'shutters')) {
        // Shutters stand open on the pier between each pair of windows.
        const wood = B.SHUTTERS[hash2(m.bGroup[b], 2, 92) % B.SHUTTERS.length];
        // Not across the glass of a shop front.
        for (let k = (m.wallJoin[i] & SHOP_FRONT) !== 0 ? 5 : 2; k < storeys; k += 3) m.setVoxel(ox, base + k, oz, wood[side]);
      }
      const flats = (style === STYLE.OFFICE && kind === 'apartments') || (style === STYLE.HOUSE && storeys >= 9);
      if (flats && roll(b, 3) < trait(look, 'balconies')) {
        // Balconies in front of every other pair of windows, from the first floor up.
        const bay = (value: number) => value !== NO_WINDOW && value % 3 !== 0 && (Math.floor(value / 3) & 1) === 0;
        if (!bay(u)) continue;
        const wooden = B.BLOCKS[m.bWall[b]].name.endsWith('_planks');
        // The railing joins the balcony cells beside it along the wall.
        const alongX = side === 0 || side === 2;
        const joins = (step: number) => {
          const j = alongX ? i + step : i + step * w;
          return bld[j] === tag && bay(m.wallU[j]);
        };
        const mask = alongX ? (joins(1) ? 2 : 0) | (joins(-1) ? 8 : 0) : (joins(1) ? 4 : 0) | (joins(-1) ? 1 : 0);
        for (let k = 3; k + 3 <= storeys; k += 3) {
          m.setVoxel(ox, base + k, oz, wooden ? B.OAK_LEDGE : B.SMOOTH_STONE_LEDGE);
          m.setVoxel(ox, base + k + 1, oz, (wooden ? B.OAK_FENCE : B.IRON_BARS)[mask]);
        }
      }
    }
  }

  for (let b = 0; b < flue.length; b++) {
    const i = flue[b];
    if (i < 0 || crest[b] < 2 || roll(b, 5) >= trait(look, 'chimneys')) continue;
    const x = i % w;
    const z = (i / w) | 0;
    const stone = /brick|terracotta|concrete|planks/.test(B.BLOCKS[m.bWall[b]].name) ? B.BRICKS : B.STONE_BRICKS;
    for (let y = m.bTop[b] + 2 + roofAt(m, i).level; y <= m.bTop[b] + 3 + crest[b]; y++) m.setVoxel(x, y, z, stone);
  }
}

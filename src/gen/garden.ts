// The ground between the house and the street, and the edges of water. A door
// that opens onto a lawn with no way to the road, a wall that rises straight
// out of mown grass, a river with banks as bare as a drain: at eye height
// those are what gives a generated world away.
import * as B from './blocks';
import { PAVED, S } from './features';
import { NO_WATER, WALL, type WorldModel } from './model';
import { hash2 } from './raster';

const SIDES: [number, number][] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

/**
 * Lay a path from every door to the nearest street, and plant the foot of
 * house walls. Returns the number of paths laid.
 */
export function layGardens(m: WorldModel): number {
  if (m.scale !== 1 || m.doors.size === 0) return 0;
  const { w, h, n, surf, variant, decor, bld, waterTop } = m;
  const soft = (cls: number) => cls === S.DEFAULT || cls === S.GRASS || cls === S.MEADOW || cls === S.PARK || cls === S.SCRUB || cls === S.FOREST || cls === S.BARE;

  // From every open cell, the next cell on the shortest walk to a street.
  const FAR = 40;
  const steps = new Uint8Array(n).fill(255);
  const next = new Int32Array(n).fill(-1);
  const queue = new Int32Array(n);
  let tail = 0;
  for (let i = 0; i < n; i++) {
    const cls = surf[i];
    if (bld[i] === 0 && (cls === S.ROAD || cls === S.PAVING || cls === S.PATH || cls === S.TRACK || cls === S.YARD)) {
      steps[i] = 0;
      queue[tail++] = i;
    }
  }
  for (let head = 0; head < tail; head++) {
    const i = queue[head];
    const d = steps[i] + 1;
    if (d > FAR) continue;
    const x = i % w;
    const walk = (j: number) => {
      if (steps[j] <= d || bld[j] !== 0 || waterTop[j] !== NO_WATER) return;
      steps[j] = d;
      next[j] = i;
      queue[tail++] = j;
    };
    if (x > 0) walk(i - 1);
    if (x < w - 1) walk(i + 1);
    if (i >= w) walk(i - w);
    if (i < n - w) walk(i + w);
  }

  let paths = 0;
  const pave = (i: number, kind: number) => {
    if (!soft(surf[i]) || bld[i] !== 0) return;
    surf[i] = S.PAVING;
    variant[i] = kind;
    decor[i] = 0;
  };
  for (const [cell, facing] of m.doors) {
    const out = SIDES[(facing + 2) % 4];
    const x = (cell % w) + out[0];
    const z = ((cell / w) | 0) + out[1];
    if (x < 0 || z < 0 || x >= w || z >= h) continue;
    let i = z * w + x;
    if (steps[i] === 255 || steps[i] === 0) continue;
    const seed = hash2(cell % w, (cell / w) | 0, 96);
    // Gravel, setts or cobbles, as the owner chose; four in ten wide enough for a car.
    const kind = [PAVED.GRAVEL, PAVED.SETT, PAVED.COBBLE, PAVED.SETT][seed % 4];
    const drive = (seed >>> 4) % 10 < 4 && steps[i] >= 4;
    for (let guard = 0; guard < FAR && i >= 0 && steps[i] > 0; guard++) {
      pave(i, kind);
      if (drive) {
        // Widened across the way it runs.
        const to = next[i];
        const along = to >= 0 && Math.abs(to - i) === 1;
        for (const side of along ? [-w, w] : [-1, 1]) if (i + side >= 0 && i + side < n) pave(i + side, kind);
      }
      i = next[i];
    }
    paths++;
  }

  // Beds along the foot of house walls: flowers and low bushes where there was lawn.
  for (let i = 0; i < n; i++) {
    if (bld[i] === 0 || (m.wallJoin[i] & WALL) === 0) continue;
    const b = bld[i] - 1;
    if (m.bKind[b] !== 'house' && m.bKind[b] !== 'generic' && m.bKind[b] !== 'apartments') continue;
    if (hash2(m.bGroup[b], 3, 97) % 100 >= 55) continue;
    const x = i % w;
    const z = (i / w) | 0;
    for (const [dx, dz] of SIDES) {
      const ox = x + dx;
      const oz = z + dz;
      if (ox < 0 || oz < 0 || ox >= w || oz >= h) continue;
      const o = oz * w + ox;
      if (bld[o] !== 0 || !soft(surf[o]) || surf[o] === S.FOREST || (decor[o] !== 0 && decor[o] !== B.SHORT_GRASS)) continue;
      const roll = hash2(ox, oz, 98) % 100;
      if (roll < 30) decor[o] = B.GARDEN_FLOWERS[hash2(m.bGroup[b], ox + oz, 99) % B.GARDEN_FLOWERS.length];
      else if (roll < 42) decor[o] = B.OAK_LEAVES;
    }
  }
  return paths;
}

/** Reeds on the banks, water lilies by them, grass on the bed: the edge of water as it is outside towns. */
export function growBanks(m: WorldModel) {
  if (m.scale > 2) return;
  const { w, h, surf, decor, bld, waterTop, ground } = m;
  const wild = (cls: number) => cls === S.DEFAULT || cls === S.GRASS || cls === S.MEADOW || cls === S.WETLAND || cls === S.FARMLAND || cls === S.SCRUB || cls === S.FOREST;
  for (let z = 1; z < h - 1; z++) {
    for (let x = 1; x < w - 1; x++) {
      const i = z * w + x;
      const roll = hash2(x, z, 100) % 100;
      if (waterTop[i] === NO_WATER) {
        // A bank: dry ground with water beside it.
        if (bld[i] !== 0 || !wild(surf[i]) || (decor[i] > 0 && roll >= 40)) continue;
        let wet = false;
        for (const [dx, dz] of SIDES) if (waterTop[i + dz * w + dx] !== NO_WATER && waterTop[i + dz * w + dx] >= ground[i] - 1) wet = true;
        if (!wet) continue;
        if (roll < 22) {
          decor[i] = B.SUGAR_CANE;
          if (roll < 12) m.setVoxel(x, ground[i] + 2, z, B.SUGAR_CANE);
        } else if (roll < 40) {
          decor[i] = B.TALL_GRASS[0];
          m.setVoxel(x, ground[i] + 2, z, B.TALL_GRASS[1]);
        }
        continue;
      }
      if (surf[i] !== S.WATER && surf[i] !== S.SEA) continue;
      const depth = waterTop[i] - ground[i];
      let shore = false;
      for (const [dx, dz] of SIDES) if (waterTop[i + dz * w + dx] === NO_WATER && wild(surf[i + dz * w + dx])) shore = true;
      // Lilies float by a green bank of still water; grass grows on the bed where it is shallow.
      if (shore && surf[i] === S.WATER && (m.variant[i] & 1) === 0 && roll < 14) m.setVoxel(x, waterTop[i] + 1, z, B.LILY_PAD);
      else if (depth >= 2 && depth <= 6 && roll < 12) m.setVoxel(x, ground[i] + 1, z, B.SEAGRASS);
    }
  }
}

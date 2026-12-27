// Things built on top of the terrain other than buildings: bridges, rails, piers.
import * as B from './blocks';
import { type LineFeature, S } from './features';
import { NO_WATER, type WorldModel } from './model';
import { drawLine, polylineLength } from './raster';

function deckBlock(cls: number): number {
  if (cls === S.ROAD) return B.GRAY_CONCRETE;
  if (cls === S.RAIL) return B.STONE_BRICKS;
  if (cls === S.PATH || cls === S.TRACK) return B.OAK_PLANKS;
  return B.SMOOTH_STONE;
}

/** Walk a polyline cell by cell along its centre. */
function walk(pts: Float32Array, w: number, h: number, visit: (x: number, z: number, along: number, eastWest: boolean) => void) {
  let travelled = 0;
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const dx = pts[i + 2] - pts[i];
    const dz = pts[i + 3] - pts[i + 1];
    const len = Math.hypot(dx, dz);
    const steps = Math.max(1, Math.ceil(len * 2));
    let lastX = NaN;
    let lastZ = NaN;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const x = Math.floor(pts[i] + dx * t);
      const z = Math.floor(pts[i + 1] + dz * t);
      if (x === lastX && z === lastZ) continue;
      lastX = x;
      lastZ = z;
      if (x >= 0 && z >= 0 && x < w && z < h) visit(x, z, travelled + len * t, Math.abs(dx) >= Math.abs(dz));
    }
    travelled += len;
  }
}

/**
 * A bridge runs straight from the ground at one end to the ground at the
 * other. Where that line stays on the ground it is simply road; where the
 * ground or water falls away below it, it becomes a deck in the air.
 */
export function buildBridges(m: WorldModel, bridges: LineFeature[]) {
  const { w, h, surf, ground, waterTop, bld } = m;
  const endY = (px: number, pz: number) => {
    const x = Math.min(w - 1, Math.max(0, Math.floor(px)));
    const z = Math.min(h - 1, Math.max(0, Math.floor(pz)));
    const i = z * w + x;
    return waterTop[i] !== NO_WATER ? waterTop[i] + 2 : ground[i];
  };
  for (const b of bridges) {
    const total = polylineLength(b.pts);
    if (total === 0) continue;
    const y0 = endY(b.pts[0], b.pts[1]);
    const y1 = endY(b.pts[b.pts.length - 2], b.pts[b.pts.length - 1]);
    const deck = new Map<number, number>();
    drawLine(b.pts, b.width, w, h, (x, z, along) => {
      const i = z * w + x;
      if (bld[i] !== 0 || deck.has(i)) return;
      let y = Math.round(y0 + ((y1 - y0) * along) / total);
      if (waterTop[i] !== NO_WATER) {
        y = Math.max(y, waterTop[i] + 2);
      } else if (ground[i] >= y - 1) {
        surf[i] = b.cls;
        m.variant[i] = 0;
        m.decor[i] = 0;
        return;
      }
      deck.set(i, y);
    });
    const block = deckBlock(b.cls);
    for (const [i, y] of deck) m.setVoxel(i % w, y, (i / w) | 0, block);

    let nextPillar = 6;
    walk(b.pts, w, h, (x, z, along, eastWest) => {
      const i = z * w + x;
      const y = deck.get(i);
      if (y === undefined) return;
      if (b.cls === S.RAIL && m.scale <= 2) m.setVoxel(x, y + 1, z, eastWest ? B.RAIL_EW : B.RAIL_NS);
      if (along >= nextPillar) {
        nextPillar = along + 12;
        if (y - ground[i] >= 3) for (let py = ground[i] + 1; py < y; py++) m.setVoxel(x, py, z, B.STONE_BRICKS);
      }
    });
  }
}

/** Rails down the middle of every stretch of track bed. */
export function layRails(m: WorldModel, lines: LineFeature[]) {
  if (m.scale > 2) return;
  for (const l of lines) {
    if (l.cls !== S.RAIL) continue;
    walk(l.pts, m.w, m.h, (x, z, _along, eastWest) => {
      const i = z * m.w + x;
      if (m.surf[i] === S.RAIL) m.decor[i] = eastWest ? B.RAIL_EW : B.RAIL_NS;
    });
  }
}

/** Piers are flat decks one block above the water they stand in. */
export function levelPiers(m: WorldModel) {
  const { w, h, n, surf, ground, waterTop } = m;
  const queue: number[] = [];
  const done = new Uint8Array(n);
  for (let z = 0; z < h; z++) {
    for (let x = 0; x < w; x++) {
      const i = z * w + x;
      if (surf[i] !== S.PIER) continue;
      let level = NO_WATER;
      if (x > 0 && waterTop[i - 1] > level) level = waterTop[i - 1];
      if (x < w - 1 && waterTop[i + 1] > level) level = waterTop[i + 1];
      if (z > 0 && waterTop[i - w] > level) level = waterTop[i - w];
      if (z < h - 1 && waterTop[i + w] > level) level = waterTop[i + w];
      if (level === NO_WATER) continue;
      ground[i] = level + 1;
      done[i] = 1;
      queue.push(i);
    }
  }
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head];
    const x = i % w;
    const spread = (j: number) => {
      if (surf[j] !== S.PIER || done[j]) return;
      done[j] = 1;
      ground[j] = ground[i];
      queue.push(j);
    };
    if (x > 0) spread(i - 1);
    if (x < w - 1) spread(i + 1);
    if (i >= w) spread(i - w);
    if (i < n - w) spread(i + w);
  }
}

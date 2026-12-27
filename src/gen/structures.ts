// Things built on top of the terrain other than buildings: bridges, rails, piers.
import * as B from './blocks';
import { type LineFeature, S } from './features';
import { NO_WATER, type WorldModel } from './model';
import { drawLine } from './raster';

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
 * Bridges arrive in pieces: a long bridge is several ways in OpenStreetMap and
 * is cut at every tile edge in map tiles. So heights are not worked out per
 * piece. All pieces are drawn into one footprint; the places where a bridge
 * really ends (no other piece carries on past it) are its anchors, at ground
 * height; every cell of the footprint then takes its height from the anchors
 * it can reach, weighted by how near they are. Between two anchors that is a
 * straight ramp. Where the result stays on the ground it is simply road;
 * where the ground or water falls away below it, it becomes a deck in the air.
 */
export function buildBridges(m: WorldModel, bridges: LineFeature[]) {
  if (bridges.length === 0) return;
  const { w, h, surf, ground, waterTop, bld } = m;

  // Footprint: grid cell -> slot in the lists below.
  const slot = new Map<number, number>();
  const cellOf: number[] = [];
  const clsOf: number[] = [];
  /** The piece covering a cell, or -1 when several do. */
  const pieceOf: number[] = [];
  // Widest first, so a road keeps its surface where a footway shares the bridge.
  const order = bridges.map((_, j) => j).sort((a, b) => bridges[b].width - bridges[a].width);
  for (const j of order) {
    const b = bridges[j];
    drawLine(b.pts, b.width, w, h, (x, z) => {
      const i = z * w + x;
      const k = slot.get(i);
      if (k === undefined) {
        slot.set(i, cellOf.length);
        cellOf.push(i);
        clsOf.push(b.cls);
        pieceOf.push(j);
      } else if (pieceOf[k] !== j) {
        pieceOf[k] = -1;
      }
    });
  }
  const count = cellOf.length;
  if (count === 0) return;

  const surfaceY = (i: number) => (waterTop[i] !== NO_WATER ? waterTop[i] + 2 : ground[i]);
  const otherPieceAt = (px: number, pz: number, j: number) => {
    const x = Math.floor(px);
    const z = Math.floor(pz);
    if (x < 0 || z < 0 || x >= w || z >= h) return false;
    const k = slot.get(z * w + x);
    return k !== undefined && pieceOf[k] !== j;
  };

  // Anchors: slot -> height.
  const anchors = new Map<number, number>();
  bridges.forEach((b, j) => {
    const pts = b.pts;
    const last = pts.length - 2;
    if (last < 2) return;
    let first = -1;
    let final = -1;
    walk(pts, w, h, (x, z) => {
      const i = z * w + x;
      if (first < 0) first = i;
      final = i;
    });
    if (first < 0) return;
    const consider = (cell: number, at: number, step: number) => {
      const ex = pts[at];
      const ez = pts[at + 1];
      if (ex >= 0 && ez >= 0 && ex < w && ez < h) {
        // Look a little past the end, the way the bridge was heading.
        let from = at + step;
        while (from >= 0 && from <= last && pts[from] === ex && pts[from + 1] === ez) from += step;
        if (from >= 0 && from <= last) {
          const dx = ex - pts[from];
          const dz = ez - pts[from + 1];
          const len = Math.hypot(dx, dz);
          for (const reach of [b.width / 2 + 1.5, b.width + 1.5]) {
            if (otherPieceAt(ex + (dx / len) * reach, ez + (dz / len) * reach, j)) return;
          }
        }
      }
      // An end beyond the edge of the map anchors where the bridge enters it.
      const k = slot.get(cell);
      if (k !== undefined) anchors.set(k, surfaceY(cell));
    };
    consider(first, 0, 2);
    consider(final, last, -2);
  });

  // Spread each anchor's height over the cells it reaches.
  const exact = new Int16Array(count).fill(NO_WATER);
  const weight = new Float64Array(count);
  const weighted = new Float64Array(count);
  const seen = new Int32Array(count).fill(-1);
  const dist = new Int32Array(count);
  const queue = new Int32Array(count);
  let round = 0;
  for (const [start, y] of anchors) {
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    seen[start] = round;
    dist[start] = 0;
    while (head < tail) {
      const k = queue[head++];
      const d = dist[k];
      if (d === 0) {
        exact[k] = y;
      } else {
        weight[k] += 1 / d;
        weighted[k] += y / d;
      }
      const i = cellOf[k];
      const x = i % w;
      const z = (i / w) | 0;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const nz = z + dz;
          if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
          const nk = slot.get(nz * w + nx);
          if (nk === undefined || seen[nk] === round) continue;
          seen[nk] = round;
          dist[nk] = d + 1;
          queue[tail++] = nk;
        }
      }
    }
    round++;
  }

  const deck = new Int16Array(count).fill(NO_WATER);
  for (let k = 0; k < count; k++) {
    const i = cellOf[k];
    if (bld[i] !== 0) continue;
    let y = exact[k] !== NO_WATER ? exact[k] : weight[k] > 0 ? Math.round(weighted[k] / weight[k]) : surfaceY(i);
    if (waterTop[i] !== NO_WATER) {
      y = Math.max(y, waterTop[i] + 2);
    } else if (ground[i] >= y - 1) {
      surf[i] = clsOf[k];
      m.variant[i] = 0;
      m.decor[i] = 0;
      continue;
    }
    deck[k] = y;
    m.setVoxel(i % w, y, (i / w) | 0, deckBlock(clsOf[k]));
  }

  const railed = new Uint8Array(count);
  const pillared = new Uint8Array(count);
  for (const b of bridges) {
    let nextPillar = 6;
    walk(b.pts, w, h, (x, z, along, eastWest) => {
      const i = z * w + x;
      const k = slot.get(i);
      if (k === undefined || deck[k] === NO_WATER) return;
      const y = deck[k];
      if (b.cls === S.RAIL && clsOf[k] === S.RAIL && m.scale <= 2 && !railed[k]) {
        railed[k] = 1;
        m.setVoxel(x, y + 1, z, eastWest ? B.RAIL_EW : B.RAIL_NS);
      }
      if (along >= nextPillar) {
        nextPillar = along + 12;
        if (y - ground[i] >= 3 && !pillared[k]) {
          pillared[k] = 1;
          for (let py = ground[i] + 1; py < y; py++) m.setVoxel(x, py, z, B.STONE_BRICKS);
        }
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

// The mapped outline of a building as a list of straight edges, for measuring
// against: the grid of cells knows where a building is, the outline knows
// which way its walls run.

export interface Outline {
  /** x0, z0, x1, z1 for every edge. */
  seg: Float32Array;
  count: number;
  /** Direction the walls mostly run, as an angle from the x axis within ±45°; 0 for a building square to the grid. */
  axis: number;
  /** Per edge: how far along its straight stretch of wall the edge starts, and how long that stretch is. */
  runStart: Float32Array;
  runLength: Float32Array;
}

/** A wall that turns less than this at a corner counts as carrying straight on (curved fronts, mapping wobble). */
const STRAIGHT = (30 * Math.PI) / 180;
/** Closer than this to the grid, a building is treated as square to it. */
const SQUARE = (4 * Math.PI) / 180;

export function outlineOf(rings: Float32Array[]): Outline | null {
  let count = 0;
  for (const r of rings) count += Math.max(0, r.length / 2 - 1);
  if (count < 3) return null;
  const seg = new Float32Array(count * 4);
  const runStart = new Float32Array(count);
  const runLength = new Float32Array(count);
  let n = 0;
  let sumCos = 0;
  let sumSin = 0;

  for (const r of rings) {
    const start = n;
    const turn: number[] = [];
    const length: number[] = [];
    let last = NaN;
    for (let i = 0; i + 3 < r.length; i += 2) {
      const dx = r[i + 2] - r[i];
      const dz = r[i + 3] - r[i + 1];
      const len = Math.hypot(dx, dz);
      if (len < 1e-4) continue;
      seg[n * 4] = r[i];
      seg[n * 4 + 1] = r[i + 1];
      seg[n * 4 + 2] = r[i + 2];
      seg[n * 4 + 3] = r[i + 3];
      const angle = Math.atan2(dz, dx);
      // Walls at right angles to each other pull the same way: fold the circle four times.
      sumCos += Math.cos(4 * angle) * len;
      sumSin += Math.sin(4 * angle) * len;
      let bend = Number.isNaN(last) ? Math.PI : Math.abs(angle - last);
      if (bend > Math.PI) bend = 2 * Math.PI - bend;
      turn.push(bend);
      length.push(len);
      last = angle;
      n++;
    }
    const edges = n - start;
    if (edges === 0) continue;
    const closed = r.length >= 8 && r[0] === r[r.length - 2] && r[1] === r[r.length - 1];
    if (closed) {
      const first = Math.atan2(seg[start * 4 + 3] - seg[start * 4 + 1], seg[start * 4 + 2] - seg[start * 4]);
      let bend = Math.abs(first - last);
      if (bend > Math.PI) bend = 2 * Math.PI - bend;
      turn[0] = bend;
    }
    // Start walking at a real corner, so a stretch of wall is not split where the ring happens to begin.
    let origin = 0;
    for (let k = 0; k < edges; k++) {
      if (turn[k] > STRAIGHT) {
        origin = k;
        break;
      }
    }
    let runBegin = 0;
    let travelled = 0;
    const order: number[] = [];
    const close = () => {
      for (let j = runBegin; j < order.length; j++) runLength[start + order[j]] = travelled;
      runBegin = order.length;
      travelled = 0;
    };
    for (let j = 0; j < edges; j++) {
      const k = (origin + j) % edges;
      if (j > 0 && (turn[k] > STRAIGHT || (!closed && k === 0))) close();
      runStart[start + k] = travelled;
      travelled += length[k];
      order.push(k);
    }
    close();
  }
  if (n < 3) return null;
  let axis = Math.atan2(sumSin, sumCos) / 4;
  if (Math.abs(axis) < SQUARE) axis = 0;
  return { seg, count: n, axis, runStart, runLength };
}

/** Distance from a point to the nearest edge. */
export function edgeDistance(o: Outline, px: number, pz: number): number {
  const { seg, count } = o;
  let best = Infinity;
  for (let e = 0; e < count; e++) {
    const ax = seg[e * 4];
    const az = seg[e * 4 + 1];
    const ex = seg[e * 4 + 2] - ax;
    const ez = seg[e * 4 + 3] - az;
    let t = ((px - ax) * ex + (pz - az) * ez) / (ex * ex + ez * ez);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = px - ax - ex * t;
    const dz = pz - az - ez * t;
    const d = dx * dx + dz * dz;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

/** Distance from a point to the first edge met going in direction (dx, dz), a unit vector; Infinity if none. */
export function rayDistance(o: Outline, px: number, pz: number, dx: number, dz: number): number {
  const { seg, count } = o;
  let best = Infinity;
  for (let e = 0; e < count; e++) {
    const ax = seg[e * 4] - px;
    const az = seg[e * 4 + 1] - pz;
    const ex = seg[e * 4 + 2] - seg[e * 4];
    const ez = seg[e * 4 + 3] - seg[e * 4 + 1];
    const cross = dx * ez - dz * ex;
    if (cross > -1e-9 && cross < 1e-9) continue;
    const t = (ax * ez - az * ex) / cross;
    if (t <= 0 || t >= best) continue;
    const s = (ax * dz - az * dx) / cross;
    if (s >= 0 && s <= 1) best = t;
  }
  return best;
}

// Rasterisers working in grid space: x grows east, z grows south, a cell
// (x, z) covers [x, x+1) x [z, z+1) and is "inside" when its centre is.

/**
 * Even-odd scanline fill. `rings` are polylines of interleaved x,z pairs; the
 * edges of all rings together must form closed loops, but a loop may be split
 * over several rings in any order (as OSM multipolygon members are), and
 * holes need no special treatment.
 */
export function fillPolygon(rings: Float32Array[], w: number, h: number, span: (x0: number, x1: number, z: number) => void) {
  let zMin = Infinity;
  let zMax = -Infinity;
  let edgeCount = 0;
  for (const r of rings) {
    edgeCount += Math.max(0, r.length / 2 - 1);
    for (let i = 1; i < r.length; i += 2) {
      if (r[i] < zMin) zMin = r[i];
      if (r[i] > zMax) zMax = r[i];
    }
  }
  if (edgeCount < 3) return;
  const rowStart = Math.max(0, Math.ceil(zMin - 0.5));
  const rowEnd = Math.min(h - 1, Math.floor(zMax - 0.5));
  if (rowStart > rowEnd) return;

  // Flat edge list with z0 < z1; horizontal edges never cross a scanline.
  const ex0 = new Float32Array(edgeCount);
  const ez0 = new Float32Array(edgeCount);
  const ex1 = new Float32Array(edgeCount);
  const ez1 = new Float32Array(edgeCount);
  let n = 0;
  for (const r of rings) {
    for (let i = 0; i + 3 < r.length; i += 2) {
      let x0 = r[i];
      let z0 = r[i + 1];
      let x1 = r[i + 2];
      let z1 = r[i + 3];
      if (z0 === z1) continue;
      if (z0 > z1) {
        [x0, x1] = [x1, x0];
        [z0, z1] = [z1, z0];
      }
      ex0[n] = x0;
      ez0[n] = z0;
      ex1[n] = x1;
      ez1[n] = z1;
      n++;
    }
  }

  const xs: number[] = [];
  for (let z = rowStart; z <= rowEnd; z++) {
    const zc = z + 0.5;
    xs.length = 0;
    for (let e = 0; e < n; e++) {
      if (ez0[e] <= zc && zc < ez1[e]) {
        xs.push(ex0[e] + ((zc - ez0[e]) * (ex1[e] - ex0[e])) / (ez1[e] - ez0[e]));
      }
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = Math.max(0, Math.ceil(xs[k] - 0.5));
      const x1 = Math.min(w - 1, Math.ceil(xs[k + 1] - 0.5) - 1);
      if (x0 <= x1) span(x0, x1, z);
    }
  }
}

/**
 * Visit every cell whose centre lies within width/2 of the polyline (or, for
 * thin lines, every cell the line passes through). `along` is the distance
 * from the start of the polyline, in cells. A cell can be visited more than
 * once.
 */
export function drawLine(pts: Float32Array, width: number, w: number, h: number, visit: (x: number, z: number, along: number) => void) {
  let travelled = 0;
  const r = width / 2;
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const x0 = pts[i];
    const z0 = pts[i + 1];
    const x1 = pts[i + 2];
    const z1 = pts[i + 3];
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (width <= 1.5) {
      // Walk the segment in half-cell steps.
      const steps = Math.max(1, Math.ceil(len * 2));
      let lastX = NaN;
      let lastZ = NaN;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const cx = Math.floor(x0 + dx * t);
        const cz = Math.floor(z0 + dz * t);
        if (cx === lastX && cz === lastZ) continue;
        lastX = cx;
        lastZ = cz;
        if (cx >= 0 && cz >= 0 && cx < w && cz < h) visit(cx, cz, travelled + len * t);
      }
    } else {
      const minX = Math.max(0, Math.floor(Math.min(x0, x1) - r));
      const maxX = Math.min(w - 1, Math.ceil(Math.max(x0, x1) + r));
      const minZ = Math.max(0, Math.floor(Math.min(z0, z1) - r));
      const maxZ = Math.min(h - 1, Math.ceil(Math.max(z0, z1) + r));
      const len2 = len * len;
      const r2 = r * r;
      for (let cz = minZ; cz <= maxZ; cz++) {
        for (let cx = minX; cx <= maxX; cx++) {
          const px = cx + 0.5 - x0;
          const pz = cz + 0.5 - z0;
          let t = len2 > 0 ? (px * dx + pz * dz) / len2 : 0;
          if (t < 0) t = 0;
          else if (t > 1) t = 1;
          const ox = px - dx * t;
          const oz = pz - dz * t;
          if (ox * ox + oz * oz <= r2) visit(cx, cz, travelled + len * t);
        }
      }
    }
    travelled += len;
  }
}

export function polylineLength(pts: Float32Array): number {
  let total = 0;
  for (let i = 0; i + 3 < pts.length; i += 2) total += Math.hypot(pts[i + 2] - pts[i], pts[i + 3] - pts[i + 1]);
  return total;
}

/** Deterministic 32-bit hash of a cell, for scattering decoration. */
export function hash2(x: number, z: number, seed = 0): number {
  let h = (Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(seed + 1, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Smooth noise between 0 and 1 that changes over about `size` cells, for
 * making edges and patches look grown rather than ruled.
 */
export function noise2(x: number, z: number, size: number, seed = 0): number {
  const fx = x / size;
  const fz = z / size;
  const x0 = Math.floor(fx);
  const z0 = Math.floor(fz);
  const tx = fx - x0;
  const tz = fz - z0;
  const sx = tx * tx * (3 - 2 * tx);
  const sz = tz * tz * (3 - 2 * tz);
  const corner = (cx: number, cz: number) => (hash2(cx, cz, seed) & 0xffff) / 0xffff;
  const top = corner(x0, z0) * (1 - sx) + corner(x0 + 1, z0) * sx;
  const bottom = corner(x0, z0 + 1) * (1 - sx) + corner(x0 + 1, z0 + 1) * sx;
  return top * (1 - sz) + bottom * sz;
}

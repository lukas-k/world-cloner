// Ground shape: heights, water, sea and what covers each column.
import { MAX_Y, MIN_Y, SLAB_OF } from './blocks';
import { type BuildingFeature, type Features, type Grid, LEAF, type LineFeature, PAVED, S, WATER_FLOWING } from './features';
import { COVER, type GeoGrid, type Landcover } from './landcover';
import { topBlock } from './materials';
import { outlineOf } from './outline';
import { NO_WATER, type WorldModel } from './model';
import { drawLine, fillPolygon, hash2, noise2 } from './raster';

export interface VerticalFit {
  /** Metres of real height per block of world height. */
  metersPerBlock: number;
  /** World y of the lowest land. */
  baseY: number;
  minElevation: number;
  maxElevation: number;
  /** World y of real-world sea level (elevation 0). */
  seaY: number;
}

/**
 * The elevation tiles are stitched from many surveys and carry their scars:
 * missing-data trenches along the seams, and the odd tower or pit left in by
 * a lidar pass. Compare every cell with the typical height of its
 * neighbourhood and pull back the ones that stand out far more than the
 * surrounding relief can explain.
 */
export function despike(data: Float32Array, w: number, h: number, scale: number) {
  // Values outside any real elevation on Earth are holes in the data. Push
  // them far out so the pass below replaces them with their surroundings.
  const HOLE = -1e6;
  let holes = 0;
  for (let i = 0; i < data.length; i++) {
    const e = data[i];
    if (!(e > -500 && e < 9000)) {
      data[i] = HOLE;
      holes++;
    }
  }
  const block = Math.max(4, Math.round(64 / scale));
  const gw = Math.ceil(w / block);
  const gh = Math.ceil(h / block);
  if (gw < 2 || gh < 2) {
    if (holes) for (let i = 0; i < data.length; i++) if (data[i] === HOLE) data[i] = 0;
    return;
  }
  const median = new Float32Array(gw * gh);
  const stride = Math.max(1, block >> 3);
  const sample: number[] = [];
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      sample.length = 0;
      const zEnd = Math.min(h, (gy + 1) * block);
      const xEnd = Math.min(w, (gx + 1) * block);
      for (let z = gy * block; z < zEnd; z += stride) for (let x = gx * block; x < xEnd; x += stride) sample.push(data[z * w + x]);
      sample.sort((p, q) => p - q);
      median[gy * gw + gx] = sample[sample.length >> 1];
    }
  }
  // How much the neighbourhood itself goes up and down.
  const relief = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const v = median[Math.min(gh - 1, Math.max(0, gy + dy)) * gw + Math.min(gw - 1, Math.max(0, gx + dx))];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
      relief[gy * gw + gx] = hi - lo;
    }
  }
  for (let z = 0; z < h; z++) {
    const fy = Math.min(gh - 1, Math.max(0, (z + 0.5) / block - 0.5));
    const y0 = Math.min(gh - 2, Math.floor(fy));
    const wy = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(gw - 1, Math.max(0, (x + 0.5) / block - 0.5));
      const x0 = Math.min(gw - 2, Math.floor(fx));
      const wx = fx - x0;
      const a = y0 * gw + x0;
      const typical = (median[a] * (1 - wx) + median[a + 1] * wx) * (1 - wy) + (median[a + gw] * (1 - wx) + median[a + gw + 1] * wx) * wy;
      const allowed = 25 + 2 * relief[Math.min(gh - 1, (z / block) | 0) * gw + Math.min(gw - 1, (x / block) | 0)];
      if (Math.abs(data[z * w + x] - typical) > allowed) data[z * w + x] = typical;
    }
  }
  // Where a whole neighbourhood was missing there is nothing to borrow from: call it sea level.
  if (holes) for (let i = 0; i < data.length; i++) if (data[i] < -500) data[i] = 0;
}

/** Separable box blur, repeated: takes the noise out of the elevation data. */
export function smooth(data: Float32Array, w: number, h: number, radius: number, passes: number) {
  if (radius < 1) return;
  const tmp = new Float32Array(data.length);
  for (let p = 0; p < passes; p++) {
    for (let z = 0; z < h; z++) {
      const row = z * w;
      let sum = 0;
      let count = 0;
      for (let x = 0; x <= Math.min(radius, w - 1); x++) {
        sum += data[row + x];
        count++;
      }
      for (let x = 0; x < w; x++) {
        tmp[row + x] = sum / count;
        const add = x + radius + 1;
        const drop = x - radius;
        if (add < w) {
          sum += data[row + add];
          count++;
        }
        if (drop >= 0) {
          sum -= data[row + drop];
          count--;
        }
      }
    }
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let count = 0;
      for (let z = 0; z <= Math.min(radius, h - 1); z++) {
        sum += tmp[z * w + x];
        count++;
      }
      for (let z = 0; z < h; z++) {
        data[z * w + x] = sum / count;
        const add = z + radius + 1;
        const drop = z - radius;
        if (add < h) {
          sum += tmp[add * w + x];
          count++;
        }
        if (drop >= 0) {
          sum -= tmp[drop * w + x];
          count--;
        }
      }
    }
  }
}

/** Width of the pavement beside a road, in cells. */
function sidewalkWidth(l: LineFeature, scale: number): number {
  if (!l.sidewalk || l.cls !== S.ROAD) return 0;
  // Never a single file of cells: on a street at an angle to the grid that falls apart into loose tiles.
  return scale === 1 ? (l.width >= 9 ? 3 : 2) : l.width >= 5 ? 1 : 0;
}

/**
 * Paint land cover, water and roads into the surface grid. `buildings` says
 * where houses stand, which is where streets have pavements.
 */
export function paintSurface(m: WorldModel, f: Features, buildings: BuildingFeature[] = f.buildings) {
  const { w, h, surf, variant, scale } = m;
  for (const a of f.areas) {
    fillPolygon(a.rings, w, h, (x0, x1, z) => {
      const row = z * w;
      surf.fill(a.cls, row + x0, row + x1 + 1);
      variant.fill(a.variant, row + x0, row + x1 + 1);
    });
  }
  if (scale === 1) {
    // Car parks: rows of bays five deep either side of an aisle, a line every three cells.
    for (const a of f.areas) {
      if (!a.parking) continue;
      const angle = outlineOf(a.rings)?.axis ?? 0;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      fillPolygon(a.rings, w, h, (x0, x1, z) => {
        for (let x = x0; x <= x1; x++) {
          const u = Math.floor(x * cos + z * sin);
          const v = ((Math.floor(z * cos - x * sin) % 16) + 16) % 16;
          const bay = v < 5 || v >= 11;
          if (bay && ((u % 3) + 3) % 3 === 0) variant[z * w + x] = PAVED.MARKING;
        }
      });
    }
  }
  for (const l of f.waterLines) {
    drawLine(l.pts, l.width, w, h, (x, z) => {
      const i = z * w + x;
      if (surf[i] !== S.WATER) {
        surf[i] = S.WATER;
        variant[i] = WATER_FLOWING;
      }
    });
  }
  markSea(m, f.coast);

  // Pavements go down first, so that every carriageway is painted over them.
  if (scale <= 2 && f.lines.some((l) => l.sidewalk === 1 || l.sidewalk === 2)) {
    // A coarse count of houses: a street has pavements where some stand nearby.
    const BLOCK = Math.max(8, Math.round(32 / scale));
    const gw = Math.ceil(w / BLOCK);
    const gh = Math.ceil(h / BLOCK);
    const houses = new Uint16Array(gw * gh);
    for (const b of buildings) {
      const r = b.rings[0];
      if (!r || r.length < 2) continue;
      const gx = Math.floor(r[0] / BLOCK);
      const gz = Math.floor(r[1] / BLOCK);
      if (gx >= 0 && gz >= 0 && gx < gw && gz < gh) houses[gz * gw + gx]++;
    }
    const lined = (x: number, z: number) => {
      const gx = Math.floor(x / BLOCK);
      const gz = Math.floor(z / BLOCK);
      let count = 0;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if (gx + dx >= 0 && gz + dz >= 0 && gx + dx < gw && gz + dz < gh) count += houses[(gz + dz) * gw + gx + dx];
      return count >= 4;
    };
    for (const l of f.lines) {
      const extra = sidewalkWidth(l, scale);
      if (extra === 0) continue;
      drawLine(l.pts, l.width + 2 * extra, w, h, (x, z) => {
        const i = z * w + x;
        const cls = surf[i];
        if (cls === S.ROAD || cls === S.PAVING || cls === S.RAIL || cls === S.WATER || cls === S.SEA || cls === S.PIER || cls === S.PITCH) return;
        if (l.sidewalk === 1 && !lined(x, z)) return;
        surf[i] = S.PAVING;
        variant[i] = PAVED.SIDEWALK;
      });
    }
  }

  /** How many roads of different names or kinds cover a cell, up to 2: more than one means a junction. */
  const shared = new Uint8Array(scale === 1 ? m.n : 0);
  const owner = new Uint16Array(scale === 1 ? m.n : 0);
  for (const l of f.lines) {
    if (scale !== 1 || l.cls !== S.ROAD) continue;
    // Ways that carry one street on are one road: they share a name, or where unnamed their width.
    const id = 1 + ((l.name ? hashName(l.name) : 7919 * l.width) % 65535);
    drawLine(l.pts, l.width, w, h, (x, z) => {
      const i = z * w + x;
      if (owner[i] === 0) {
        owner[i] = id;
        shared[i] = 1;
      } else if (owner[i] !== id) {
        shared[i] = 2;
      }
    });
  }
  for (const l of f.lines) {
    drawLine(l.pts, l.width, w, h, (x, z) => {
      const i = z * w + x;
      // Piers stand in water; nothing else is drawn onto open sea.
      if (surf[i] === S.SEA && l.cls !== S.PIER) return;
      surf[i] = l.cls;
      variant[i] = l.variant;
    });
  }

  if (scale === 1) {
    // A broken white line down the middle of the wider roads.
    for (const l of f.lines) {
      if (!l.marked) continue;
      drawLine(l.pts, 1, w, h, (x, z, along) => {
        const i = z * w + x;
        // Not across a junction, where another road has the ground too.
        if (shared[i] > 1) return;
        if (surf[i] === S.ROAD && variant[i] === PAVED.ASPHALT && Math.floor(along / 3) % 2 === 0) variant[i] |= PAVED.MARKING;
      });
    }
    // Zebra crossings: stripes along the road, side by side across it.
    for (const c of f.crossings ?? []) {
      let best: LineFeature | null = null;
      let bestDistance = 4 * 4;
      let dirX = 0;
      let dirZ = 0;
      for (const l of f.lines) {
        if (l.cls !== S.ROAD || l.width < 3) continue;
        const p = l.pts;
        for (let k = 0; k + 3 < p.length; k += 2) {
          const ex = p[k + 2] - p[k];
          const ez = p[k + 3] - p[k + 1];
          const len2 = ex * ex + ez * ez;
          if (len2 === 0) continue;
          let t = ((c.x - p[k]) * ex + (c.z - p[k + 1]) * ez) / len2;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const d = (c.x - p[k] - ex * t) ** 2 + (c.z - p[k + 1] - ez * t) ** 2;
          if (d < bestDistance) {
            bestDistance = d;
            best = l;
            const len = Math.sqrt(len2);
            dirX = ex / len;
            dirZ = ez / len;
          }
        }
      }
      if (!best) continue;
      const half = best.width / 2;
      const reach = Math.ceil(half) + 2;
      const cx = Math.floor(c.x);
      const cz = Math.floor(c.z);
      for (let dz = -reach; dz <= reach; dz++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const x = cx + dx;
          const z = cz + dz;
          if (x < 0 || z < 0 || x >= w || z >= h) continue;
          // Where this cell lies along the road and across it.
          const along = (x + 0.5 - c.x) * dirX + (z + 0.5 - c.z) * dirZ;
          const across = (z + 0.5 - c.z) * dirX - (x + 0.5 - c.x) * dirZ;
          if (Math.abs(along) > 1.5 || Math.abs(across) > half || Math.floor(across + 64.25) % 2 !== 0) continue;
          const i = z * w + x;
          if (surf[i] === S.ROAD) variant[i] |= PAVED.MARKING;
        }
      }
    }
  }
}

function hashName(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (Math.imul(hash, 31) + name.charCodeAt(i)) >>> 0;
  return hash;
}

/**
 * Give hard ground (roads, pavements, yards, squares) its height in half
 * blocks. A step of a whole block has to be jumped; half a block is walked
 * up. So where the land rises, sealed ground rises by slabs.
 *
 * Roads are also made level from side to side: the land a road crosses slopes
 * any way it likes, the road only along its length, its bed cut into the slope
 * on one side and banked up on the other. Pavements lie half a block above
 * their road, which is the kerb.
 */
export function levelRoads(m: WorldModel, lines: LineFeature[], fit: VerticalFit) {
  const { w, h, n, surf, variant, ground, elev, decor, scale } = m;
  if (scale > 2) return;
  const real = (i: number) => fit.baseY + (elev[i] - fit.minElevation) / fit.metersPerBlock;
  /** Height in half blocks + 1; 0 where the ground is left as it is. */
  const halves = new Int16Array(n);
  const heights: number[] = [];
  for (const l of lines) {
    const rail = l.cls === S.RAIL;
    if ((l.cls !== S.ROAD && l.cls !== S.PAVING && !rail) || (l.width < 3 && !rail)) continue;
    // Heights along the middle of the road, evened out over a few cells.
    heights.length = 0;
    drawLine(l.pts, 1, w, h, (x, z, along) => {
      const k = Math.round(along);
      if (heights[k] === undefined) heights[k] = real(z * w + x);
    });
    if (heights.length < 2) continue;
    let last = NaN;
    for (let k = 0; k < heights.length; k++) {
      if (heights[k] === undefined) heights[k] = last;
      else last = heights[k];
    }
    const first = heights.find((v) => !Number.isNaN(v));
    if (first === undefined) continue;
    for (let k = 0; k < heights.length && Number.isNaN(heights[k]); k++) heights[k] = first;
    const even = heights.map((_, k) => {
      let sum = 0;
      let count = 0;
      for (let j = Math.max(0, k - 3); j <= Math.min(heights.length - 1, k + 3); j++) {
        sum += heights[j];
        count++;
      }
      // A track bed climbs by whole blocks, which is what rails can follow.
      return rail ? Math.round(sum / count) * 2 : Math.round((sum / count) * 2);
    });
    const band = l.width + 2 * sidewalkWidth(l, scale);
    drawLine(l.pts, band, w, h, (x, z, along) => {
      const i = z * w + x;
      const cls = surf[i];
      if (rail ? cls !== S.RAIL : cls !== S.ROAD && cls !== S.PAVING) return;
      const target = even[Math.min(even.length - 1, Math.max(0, Math.round(along)))];
      // Not across a cliff: where the land falls away faster than that, the road keeps to it.
      if (Math.abs(target / 2 - real(i)) > 3) return;
      const kerb = cls === S.PAVING && variant[i] === PAVED.SIDEWALK ? 1 : 0;
      // Where two roads meet, the lower one wins, so nobody drives into a step.
      if (halves[i] === 0 || target + kerb + 1 < halves[i]) halves[i] = target + kerb + 1;
    });
  }
  // Other sealed ground follows the land, a little evened out so that a square is not freckled with single slabs.
  for (let z = 0; z < h; z++) {
    for (let x = 0; x < w; x++) {
      const i = z * w + x;
      if (halves[i] !== 0) continue;
      const cls = surf[i];
      if (cls !== S.YARD && cls !== S.PAVING && cls !== S.ROAD) continue;
      let sum = 0;
      let count = 0;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const nz = z + dz;
          if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
          sum += real(nz * w + nx);
          count++;
        }
      }
      halves[i] = Math.round((sum / count) * 2) + 1;
    }
  }
  const lowest = MIN_Y + 3;
  for (let z = 0; z < h; z++) {
    for (let x = 0; x < w; x++) {
      const i = z * w + x;
      if (halves[i] === 0) continue;
      const half = halves[i] - 1;
      const slab = half % 2 !== 0 ? SLAB_OF.get(topBlock(surf[i], variant[i], x, z, scale)) : undefined;
      // The top of the ground is at `half` half blocks: a whole block, or a block less with a slab on it.
      const y = slab !== undefined ? (half - 1) / 2 : Math.ceil(half / 2);
      ground[i] = y < lowest ? lowest : y > MAX_Y - 8 ? MAX_Y - 8 : y;
      decor[i] = slab ?? 0;
    }
  }
}

/**
 * Let satellite land cover say what the map leaves open. Mapped land use
 * always wins; the land cover fills the columns nothing claimed, and marks
 * where tree crowns are, whatever the ground below them is mapped as.
 */
export function applyLandcover(m: WorldModel, cover: Landcover, grid: Grid, latitude: number) {
  const { w, h, surf, variant, scale } = m;
  const { bbox } = grid;
  const canopy = (m.canopy = new Uint8Array(m.n));
  const lonPerCell = (bbox.east - bbox.west) / w;
  const latPerCell = (bbox.north - bbox.south) / h;
  // The data comes in squares of 10 m. Reading it a little off, by an amount
  // that wanders, turns the squares into shapes.
  const wobble = (cover.step / lonPerCell) * 0.45;
  const sandy = Math.abs(latitude) > 12 && Math.abs(latitude) < 38 ? 1 : 0;
  for (let z = 0; z < h; z++) {
    for (let x = 0; x < w; x++) {
      const sx = x + 0.5 + (noise2(x, z, 9, 71) - 0.5) * 2 * wobble;
      const sz = z + 0.5 + (noise2(x, z, 9, 72) - 0.5) * 2 * wobble;
      const col = Math.floor((bbox.west + sx * lonPerCell - cover.west) / cover.step);
      const row = Math.floor((cover.north - (bbox.north - sz * latPerCell)) / cover.step);
      if (col < 0 || row < 0 || col >= cover.width || row >= cover.height) continue;
      const cls = cover.data[row * cover.width + col];
      const i = z * w + x;
      if (cls === COVER.TREES || cls === COVER.MANGROVE) canopy[i] = 1;
      if (surf[i] !== S.DEFAULT) continue;
      switch (cls) {
        case COVER.TREES:
        case COVER.MANGROVE:
          surf[i] = S.FOREST;
          variant[i] = LEAF.ANY;
          break;
        case COVER.SHRUB:
          surf[i] = S.SCRUB;
          break;
        case COVER.CROPS:
          surf[i] = S.FARMLAND;
          // Fields a few dozen metres across, each with its own crop.
          variant[i] = hash2(Math.floor((x + noise2(x, z, 40, 73) * 60) / (70 / scale)), Math.floor((z + noise2(x, z, 40, 74) * 60) / (110 / scale)), 75) & 0xff;
          break;
        case COVER.BUILT:
          surf[i] = scale >= 5 ? S.URBAN : S.YARD;
          variant[i] = scale >= 5 ? hash2(x, z, 76) & 0xff : m.look.dusty ? 1 : 0;
          break;
        case COVER.BARE:
          surf[i] = S.BARE;
          variant[i] = sandy;
          break;
        case COVER.SNOW:
          surf[i] = S.SNOW;
          break;
        case COVER.WATER:
          surf[i] = S.WATER;
          variant[i] = 0;
          break;
        case COVER.WETLAND:
          surf[i] = S.WETLAND;
          break;
        // Grass and moss stay open: altitude and slope decide below what grows there.
      }
    }
  }
}

/** Take the measured tree heights onto the grid: metres per cell, 0 where nothing grows. */
export function applyCanopy(m: WorldModel, heights: GeoGrid, grid: Grid) {
  const { w, h } = m;
  const { bbox } = grid;
  const out = (m.treeHeight = new Uint8Array(m.n));
  const lonPerCell = (bbox.east - bbox.west) / w;
  const latPerCell = (bbox.north - bbox.south) / h;
  const stepLat = heights.stepLat ?? heights.step;
  for (let z = 0; z < h; z++) {
    const row = Math.floor((heights.north - (bbox.north - (z + 0.5) * latPerCell)) / stepLat);
    if (row < 0 || row >= heights.height) continue;
    for (let x = 0; x < w; x++) {
      const col = Math.floor((bbox.west + (x + 0.5) * lonPerCell - heights.west) / heights.step);
      if (col >= 0 && col < heights.width) out[z * w + x] = heights.data[row * heights.width + col];
    }
  }
}

/**
 * OSM has no sea polygons, only coastlines with land on their left. Draw the
 * coastlines as walls, split what is left into connected regions, and let the
 * points just left and right of each coastline vote on what a region is.
 */
export function markSea(m: WorldModel, coast: Float32Array[]) {
  if (coast.length === 0) return;
  const { w, h, n, surf } = m;
  const WALL = 0xffffffff;
  const region = new Uint32Array(n);
  for (const line of coast) {
    drawLine(line, 1, w, h, (x, z) => {
      region[z * w + x] = WALL;
    });
  }
  // Label regions (4-connected, which an 8-connected wall cannot leak through).
  let regions = 0;
  const queue = new Int32Array(n);
  for (let start = 0; start < n; start++) {
    if (region[start] !== 0) continue;
    const id = ++regions;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    region[start] = id;
    while (head < tail) {
      const i = queue[head++];
      const x = i % w;
      if (x > 0 && region[i - 1] === 0) {
        region[i - 1] = id;
        queue[tail++] = i - 1;
      }
      if (x < w - 1 && region[i + 1] === 0) {
        region[i + 1] = id;
        queue[tail++] = i + 1;
      }
      if (i >= w && region[i - w] === 0) {
        region[i - w] = id;
        queue[tail++] = i - w;
      }
      if (i < n - w && region[i + w] === 0) {
        region[i + w] = id;
        queue[tail++] = i + w;
      }
    }
  }
  const seaVotes = new Int32Array(regions + 1);
  const landVotes = new Int32Array(regions + 1);
  const vote = (x: number, z: number, votes: Int32Array) => {
    const cx = Math.floor(x);
    const cz = Math.floor(z);
    if (cx < 0 || cz < 0 || cx >= w || cz >= h) return;
    const r = region[cz * w + cx];
    if (r !== WALL) votes[r]++;
  };
  for (const line of coast) {
    for (let i = 0; i + 3 < line.length; i += 2) {
      const dx = line[i + 2] - line[i];
      const dz = line[i + 3] - line[i + 1];
      const len = Math.hypot(dx, dz);
      if (len === 0) continue;
      // In grid space (z points south) the sea side, right of travel, is (-dz, dx).
      const nx = (-dz / len) * 1.6;
      const nz = (dx / len) * 1.6;
      const steps = Math.max(1, Math.ceil(len));
      for (let s = 0; s <= steps; s++) {
        const px = line[i] + (dx * s) / steps;
        const pz = line[i + 1] + (dz * s) / steps;
        vote(px + nx, pz + nz, seaVotes);
        vote(px - nx, pz - nz, landVotes);
      }
    }
  }
  for (let i = 0; i < n; i++) {
    const r = region[i];
    if (r !== WALL && seaVotes[r] > landVotes[r] && surf[i] !== S.PIER) surf[i] = S.SEA;
  }
}

const LOWEST_COASTAL_LAND = -8;

/** Decide how real heights map onto the 384 blocks a world has. */
export function fitVertical(m: WorldModel, tallestBuildingBlocks: number): VerticalFit {
  const { n, elev, surf, scale } = m;
  let min = Infinity;
  let max = -Infinity;
  let hasSea = false;
  for (let i = 0; i < n; i++) {
    if (surf[i] === S.SEA) {
      hasSea = true;
      continue;
    }
    const e = elev[i];
    if (e < min) min = e;
    if (e > max) max = e;
  }
  if (hasSea) {
    // Land beside the sea is at most a polder below it; anything deeper is a flaw in the data.
    for (let i = 0; i < n; i++) if (elev[i] < LOWEST_COASTAL_LAND) elev[i] = LOWEST_COASTAL_LAND;
    if (min < LOWEST_COASTAL_LAND) min = LOWEST_COASTAL_LAND;
  }
  if (!Number.isFinite(min)) {
    min = 0;
    max = 0;
  }
  if (hasSea && min > 0) min = 0;

  // Room kept free below the lowest land for sea floor or lake beds.
  const below = hasSea ? 18 : 10;
  const lowestBase = MIN_Y + 4 + below;
  const topForTerrain = MAX_Y - 16;
  const topForBuildings = MAX_Y - 3;
  const range = (max - min) / scale;
  let metersPerBlock = scale;
  let baseY = 64;
  const want = range + Math.min(tallestBuildingBlocks, 260);
  if (baseY + want > topForBuildings) baseY = Math.max(lowestBase, Math.floor(topForBuildings - want));
  if (baseY + range > topForTerrain) {
    baseY = lowestBase;
    metersPerBlock = Math.max(scale, (max - min) / (topForTerrain - lowestBase));
  }
  const seaY = baseY + Math.round((0 - min) / metersPerBlock);
  return { metersPerBlock, baseY, minElevation: min, maxElevation: max, seaY };
}

export function applyHeights(m: WorldModel, fit: VerticalFit) {
  const { n, elev, ground } = m;
  const lowest = MIN_Y + 3;
  for (let i = 0; i < n; i++) {
    const y = fit.baseY + Math.round((elev[i] - fit.minElevation) / fit.metersPerBlock);
    ground[i] = y < lowest ? lowest : y > MAX_Y - 8 ? MAX_Y - 8 : y;
  }
}

/**
 * Give water a surface and a bed. Lakes get one level; rivers follow the
 * terrain downhill; the sea sits at real-world zero.
 */
export function shapeWater(m: WorldModel, fit: VerticalFit) {
  const { w, h, n, surf, variant, ground, waterTop } = m;

  // Distance to the nearest non-water cell, capped, for bed depth.
  const CAP = 24;
  const dist = new Uint8Array(n);
  for (let i = 0; i < n; i++) dist[i] = surf[i] === S.WATER || surf[i] === S.SEA ? CAP : 0;
  for (let z = 0; z < h; z++) {
    for (let x = 0; x < w; x++) {
      const i = z * w + x;
      if (dist[i] === 0) continue;
      let d = dist[i];
      if (x > 0 && dist[i - 1] + 1 < d) d = dist[i - 1] + 1;
      if (z > 0 && dist[i - w] + 1 < d) d = dist[i - w] + 1;
      dist[i] = d;
    }
  }
  for (let z = h - 1; z >= 0; z--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = z * w + x;
      if (dist[i] === 0) continue;
      let d = dist[i];
      if (x < w - 1 && dist[i + 1] + 1 < d) d = dist[i + 1] + 1;
      if (z < h - 1 && dist[i + w] + 1 < d) d = dist[i + w] + 1;
      dist[i] = d;
    }
  }

  const minWater = MIN_Y + 6;
  const seen = new Uint8Array(n);
  const queue = new Int32Array(n);
  const level = new Int16Array(n);
  const scratch = new Int16Array(n);
  for (let start = 0; start < n; start++) {
    if (surf[start] !== S.WATER || seen[start]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    seen[start] = 1;
    let flowingCells = 0;
    while (head < tail) {
      const i = queue[head++];
      if (variant[i] & WATER_FLOWING) flowingCells++;
      const x = i % w;
      if (x > 0 && !seen[i - 1] && surf[i - 1] === S.WATER) {
        seen[i - 1] = 1;
        queue[tail++] = i - 1;
      }
      if (x < w - 1 && !seen[i + 1] && surf[i + 1] === S.WATER) {
        seen[i + 1] = 1;
        queue[tail++] = i + 1;
      }
      if (i >= w && !seen[i - w] && surf[i - w] === S.WATER) {
        seen[i - w] = 1;
        queue[tail++] = i - w;
      }
      if (i < n - w && !seen[i + w] && surf[i + w] === S.WATER) {
        seen[i + w] = 1;
        queue[tail++] = i + w;
      }
    }
    const cells = queue.subarray(0, tail);
    const heights = new Int16Array(tail);
    for (let k = 0; k < tail; k++) heights[k] = ground[cells[k]];
    heights.sort();
    const p10 = heights[Math.floor(tail * 0.1)];
    const p25 = heights[Math.floor(tail * 0.25)];
    const p90 = heights[Math.floor(tail * 0.9)];
    const flat = p90 - p10 <= 2 || flowingCells * 2 < tail;
    const maxDepth = flat ? 5 : 3;

    if (flat) {
      for (let k = 0; k < tail; k++) level[cells[k]] = p25;
    } else {
      // Let each cell sink to the lowest terrain a few cells around it, so the
      // surface steps down along the river instead of following every bump.
      for (let k = 0; k < tail; k++) level[cells[k]] = ground[cells[k]];
      const rounds = Math.max(2, Math.round(6 / m.scale));
      for (let r = 0; r < rounds; r++) {
        for (let k = 0; k < tail; k++) {
          const i = cells[k];
          const x = i % w;
          let v = level[i];
          if (x > 0 && surf[i - 1] === S.WATER && level[i - 1] < v) v = level[i - 1];
          if (x < w - 1 && surf[i + 1] === S.WATER && level[i + 1] < v) v = level[i + 1];
          if (i >= w && surf[i - w] === S.WATER && level[i - w] < v) v = level[i - w];
          if (i < n - w && surf[i + w] === S.WATER && level[i + w] < v) v = level[i + w];
          scratch[i] = v;
        }
        for (let k = 0; k < tail; k++) level[cells[k]] = scratch[cells[k]];
      }
    }
    for (let k = 0; k < tail; k++) {
      const i = cells[k];
      const top = Math.max(minWater, level[i] - 1);
      waterTop[i] = top;
      ground[i] = top - Math.min(maxDepth, Math.max(1, dist[i]));
    }
  }

  const seaTop = Math.max(minWater, fit.seaY - 1);
  for (let i = 0; i < n; i++) {
    if (surf[i] !== S.SEA) continue;
    waterTop[i] = seaTop;
    // The sea bed shelves away from the shore; charted depths near coasts are too patchy to use.
    ground[i] = Math.max(MIN_Y + 3, seaTop - Math.min(12, 1 + (dist[i] >> 1)));
  }

  // Banks never sit below the water they hold.
  for (let z = 0; z < h; z++) {
    for (let x = 0; x < w; x++) {
      const i = z * w + x;
      const top = waterTop[i];
      if (top === NO_WATER) continue;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const nz = z + dz;
          if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
          const j = nz * w + nx;
          if (waterTop[j] === NO_WATER && ground[j] < top) ground[j] = top;
        }
      }
    }
  }
}

/** Above this elevation (metres) trees give way to rock and thin grass. */
export function treeLine(latitude: number): number {
  const a = Math.abs(latitude);
  return a <= 30 ? 3800 : Math.max(0, 3800 - (a - 30) * 95);
}

/** Columns nothing claimed become grass, rock or snow depending on slope and altitude. */
export function fillDefaultSurface(m: WorldModel, latitude: number) {
  const { w, h, surf, ground, elev } = m;
  const trees = treeLine(latitude);
  const snow = trees + 800;
  for (let z = 0; z < h; z++) {
    for (let x = 0; x < w; x++) {
      const i = z * w + x;
      const cls = surf[i];
      if (cls !== S.DEFAULT && cls !== S.GRASS && cls !== S.MEADOW && cls !== S.SCRUB && cls !== S.BARE) continue;
      const gx = (ground[z * w + Math.min(w - 1, x + 1)] - ground[z * w + Math.max(0, x - 1)]) / 2;
      const gz = (ground[Math.min(h - 1, z + 1) * w + x] - ground[Math.max(0, z - 1) * w + x]) / 2;
      const steep = gx * gx + gz * gz;
      const e = elev[i];
      const roll = hash2(x, z, 11) % 100;
      if (steep > 1.7 || (steep > 1.0 && roll < 50)) {
        surf[i] = S.ROCK;
      } else if (cls === S.DEFAULT) {
        if (e > snow) surf[i] = steep > 0.7 ? S.ROCK : S.SNOW;
        else if (e > trees) surf[i] = steep > 0.5 || roll < 35 ? S.ROCK : S.MEADOW;
        else surf[i] = S.GRASS;
      }
    }
  }
}

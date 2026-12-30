// Ground shape: heights, water, sea and what covers each column.
import { MAX_Y, MIN_Y } from './blocks';
import { type Features, type Grid, LEAF, S, WATER_FLOWING } from './features';
import { COVER, type Landcover } from './landcover';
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

/** Paint land cover, water and roads into the surface grid. */
export function paintSurface(m: WorldModel, f: Features) {
  const { w, h, surf, variant } = m;
  for (const a of f.areas) {
    fillPolygon(a.rings, w, h, (x0, x1, z) => {
      const row = z * w;
      surf.fill(a.cls, row + x0, row + x1 + 1);
      variant.fill(a.variant, row + x0, row + x1 + 1);
    });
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
  for (const l of f.lines) {
    drawLine(l.pts, l.width, w, h, (x, z) => {
      const i = z * w + x;
      // Piers stand in water; nothing else is drawn onto open sea.
      if (surf[i] === S.SEA && l.cls !== S.PIER) return;
      surf[i] = l.cls;
      variant[i] = 0;
    });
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

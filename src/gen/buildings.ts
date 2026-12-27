import * as B from './blocks';
import { type BuildingFeature, S } from './features';
import type { WorldModel } from './model';
import { fillPolygon, hash2 } from './raster';

/** How a building's walls are drawn. */
export const STYLE = { SOLID: 0, HOUSE: 1, OFFICE: 2, COMPACT: 3, CURTAIN: 4, CANOPY: 5 } as const;

const HOUSE_WALLS = [B.BRICKS, B.WHITE_TERRACOTTA, B.SMOOTH_SANDSTONE, B.WHITE_CONCRETE, B.TERRACOTTA, B.LIGHT_GRAY_TERRACOTTA, B.YELLOW_TERRACOTTA];
const BLOCK_WALLS = [B.WHITE_CONCRETE, B.LIGHT_GRAY_CONCRETE, B.SMOOTH_SANDSTONE, B.BRICKS, B.WHITE_TERRACOTTA, B.STONE_BRICKS];
const INDUSTRIAL_WALLS = [B.LIGHT_GRAY_CONCRETE, B.STONE, B.WHITE_CONCRETE, B.BRICKS, B.ANDESITE];
const CIVIC_WALLS = [B.STONE_BRICKS, B.SMOOTH_SANDSTONE, B.BRICKS, B.WHITE_CONCRETE];
const PITCHED_ROOFS = [B.RED_TERRACOTTA, B.BROWN_TERRACOTTA, B.DEEPSLATE_TILES, B.TERRACOTTA, B.GRAY_TERRACOTTA, B.RED_NETHER_BRICKS];
const FLAT_ROOFS = [B.SMOOTH_STONE, B.LIGHT_GRAY_CONCRETE, B.ANDESITE, B.STONE];
const TOWER_GLASS = [B.LIGHT_BLUE_STAINED_GLASS, B.CYAN_STAINED_GLASS, B.GRAY_STAINED_GLASS];

/** The most a building of unknown height is given, in metres. */
const UNKNOWN_HEIGHT_MAX_M = 12;

/** Tallest building in blocks, to reserve headroom before heights are fixed. */
export function tallestBuilding(buildings: BuildingFeature[], scale: number): number {
  let max = 0;
  for (const b of buildings) max = Math.max(max, (b.heightM || UNKNOWN_HEIGHT_MAX_M) / scale);
  return Math.ceil(max);
}

/** What is known about one building once its cells are claimed. */
interface Plot {
  id: number;
  kind: BuildingFeature['kind'];
  heightM: number;
  flatRoof: boolean | undefined;
  cells: number;
  heightSum: number;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/**
 * Rasterise footprints, level the ground under each building and record how
 * its walls and roof are to be drawn. Returns the number of buildings placed.
 */
export function placeBuildings(m: WorldModel, buildings: BuildingFeature[]): number {
  const { w, h, n, bld, surf, ground, scale } = m;
  let placed = 0;
  // Keep out of water and off whatever is already built.
  const free = (i: number) => bld[i] === 0 && surf[i] !== S.WATER && surf[i] !== S.SEA;

  for (const f of buildings) {
    if (f.merge) continue;
    const tag = m.bBase.length + 1;
    const plot: Plot = { id: f.id, kind: f.kind, heightM: f.heightM, flatRoof: f.flatRoof, cells: 0, heightSum: 0, x0: w, x1: -1, z0: h, z1: -1 };
    fillPolygon(f.rings, w, h, (sx0, sx1, z) => {
      for (let x = sx0; x <= sx1; x++) {
        const i = z * w + x;
        if (!free(i)) continue;
        bld[i] = tag;
        plot.cells++;
        plot.heightSum += ground[i];
      }
      if (sx0 < plot.x0) plot.x0 = sx0;
      if (sx1 > plot.x1) plot.x1 = sx1;
      if (z < plot.z0) plot.z0 = z;
      if (z > plot.z1) plot.z1 = z;
    });
    if (plot.cells === 0) continue;
    raise(m, tag, plot);
    placed++;
  }

  // Map tiles give all buildings of one height as a single shape, cut at the
  // tile edge. Draw them all, then take each patch of touching cells of the
  // same height as one building; that also mends buildings cut by a tile edge.
  const merged = buildings.filter((f) => f.merge);
  if (merged.length > 0) {
    /** Height in half metres + 1; 0 where no building is. */
    const key = new Uint16Array(n);
    for (const f of merged) {
      const k = Math.min(65535, Math.round(f.heightM * 2) + 1);
      fillPolygon(f.rings, w, h, (sx0, sx1, z) => {
        for (let x = sx0; x <= sx1; x++) {
          const i = z * w + x;
          if (key[i] === 0 && free(i)) key[i] = k;
        }
      });
    }
    const patch: number[] = [];
    const minCells = Math.max(2, Math.ceil(6 / (scale * scale)));
    for (let start = 0; start < n; start++) {
      const k = key[start];
      if (k === 0) continue;
      const tag = m.bBase.length + 1;
      const plot: Plot = { id: start, kind: 'auto', heightM: (k - 1) / 2, flatRoof: undefined, cells: 0, heightSum: 0, x0: w, x1: -1, z0: h, z1: -1 };
      patch.length = 0;
      patch.push(start);
      key[start] = 0;
      for (let head = 0; head < patch.length; head++) {
        const i = patch[head];
        const x = i % w;
        const z = (i / w) | 0;
        bld[i] = tag;
        plot.cells++;
        plot.heightSum += ground[i];
        if (x < plot.x0) plot.x0 = x;
        if (x > plot.x1) plot.x1 = x;
        if (z < plot.z0) plot.z0 = z;
        if (z > plot.z1) plot.z1 = z;
        if (x > 0 && key[i - 1] === k) {
          key[i - 1] = 0;
          patch.push(i - 1);
        }
        if (x < w - 1 && key[i + 1] === k) {
          key[i + 1] = 0;
          patch.push(i + 1);
        }
        if (z > 0 && key[i - w] === k) {
          key[i - w] = 0;
          patch.push(i - w);
        }
        if (z < h - 1 && key[i + w] === k) {
          key[i + w] = 0;
          patch.push(i + w);
        }
      }
      if (plot.cells < minCells) {
        // Slivers left by the cutting are not buildings.
        for (const i of patch) bld[i] = 0;
        continue;
      }
      raise(m, tag, plot);
      placed++;
    }
  }
  return placed;
}

/** Decide how one building looks and prepare its plot. Its cells already carry `tag`. */
function raise(m: WorldModel, tag: number, plot: Plot) {
  const { w, h, bld, surf, ground, roofH, scale } = m;
  const { cells, x0, x1, z0, z1 } = plot;
  const index = m.bBase.length;
  const seed = hash2(plot.id & 0xffff, (plot.id / 65536) | 0, 5);
  const pick = (list: number[]) => list[seed % list.length];
  const areaM2 = cells * scale * scale;
  let kind = plot.kind;
  let heightM = plot.heightM;
  // Rows of houses arrive joined into one shape, so a roof may span more when the kind is a guess.
  let pitchLimitM2 = 700;
  if (kind === 'auto') {
    // No word on what the building is: go by its footprint and height.
    if (areaM2 < 25 && heightM <= 4) kind = 'small';
    else if (areaM2 > 2500 && heightM <= 12) kind = 'industrial';
    else if (heightM > 13) kind = 'apartments';
    else kind = 'house';
    if (heightM <= 0) heightM = kind === 'small' ? 3 : kind === 'industrial' ? 9 : 6 + (seed % 3);
    pitchLimitM2 = 2500;
  }

  const base = Math.round(plot.heightSum / cells);
  const minBlocks = scale === 1 ? 3 : 2;
  const blocks = Math.max(minBlocks, Math.round(heightM / scale));
  const top = Math.min(B.MAX_Y - 6, base + blocks);

  let pitched = false;
  if (kind !== 'roof' && kind !== 'small' && kind !== 'industrial' && kind !== 'commercial') {
    if (plot.flatRoof !== undefined) pitched = !plot.flatRoof;
    else pitched = (kind === 'house' || kind === 'generic' || kind === 'civic') && heightM <= 20 && areaM2 <= pitchLimitM2;
  }

  let wall: number;
  let style: number;
  let glass: number = B.GLASS;
  if (kind === 'roof') {
    wall = B.STONE_BRICKS;
    style = STYLE.CANOPY;
  } else if (heightM >= 45) {
    wall = pick([B.LIGHT_GRAY_CONCRETE, B.WHITE_CONCRETE, B.GRAY_CONCRETE]);
    glass = pick(TOWER_GLASS);
    style = STYLE.CURTAIN;
  } else if (kind === 'small') {
    wall = pick(INDUSTRIAL_WALLS);
    style = STYLE.SOLID;
  } else if (kind === 'industrial') {
    wall = pick(INDUSTRIAL_WALLS);
    style = STYLE.SOLID;
  } else if (kind === 'commercial' || kind === 'apartments') {
    wall = pick(BLOCK_WALLS);
    style = scale === 1 ? STYLE.OFFICE : STYLE.COMPACT;
  } else if (kind === 'civic') {
    wall = pick(CIVIC_WALLS);
    style = scale === 1 ? STYLE.HOUSE : STYLE.COMPACT;
  } else {
    wall = pick(HOUSE_WALLS);
    style = scale === 1 ? STYLE.HOUSE : STYLE.COMPACT;
  }
  const roof = pitched ? PITCHED_ROOFS[(seed >>> 8) % PITCHED_ROOFS.length] : FLAT_ROOFS[(seed >>> 8) % FLAT_ROOFS.length];

  m.bBase.push(base);
  m.bTop.push(top);
  m.bWall.push(wall);
  m.bRoof.push(roof);
  m.bGlass.push(glass);
  m.bStyle.push(style);

  // Level the plot; for pitched roofs, measure how far each cell is from the eaves.
  const queue: number[] = [];
  for (let z = z0; z <= z1; z++) {
    for (let x = x0; x <= x1; x++) {
      const i = z * w + x;
      if (bld[i] !== tag) continue;
      ground[i] = base;
      surf[i] = S.BUILDING;
      m.decor[i] = 0;
      if (pitched) {
        const edge = x === 0 || z === 0 || x === w - 1 || z === h - 1 || bld[i - 1] !== tag || bld[i + 1] !== tag || bld[i - w] !== tag || bld[i + w] !== tag;
        roofH[i] = edge ? 0 : 255;
        if (edge) queue.push(i);
      }
    }
  }
  if (pitched) {
    const maxRise = Math.max(1, Math.min(scale === 1 ? 5 : 3, Math.round(Math.sqrt(cells) / 3)));
    for (let head = 0; head < queue.length; head++) {
      const i = queue[head];
      const d = roofH[i] + 1;
      const x = i % w;
      if (x > 0 && bld[i - 1] === tag && roofH[i - 1] > d) {
        roofH[i - 1] = d;
        queue.push(i - 1);
      }
      if (x < w - 1 && bld[i + 1] === tag && roofH[i + 1] > d) {
        roofH[i + 1] = d;
        queue.push(i + 1);
      }
      if (i >= w && bld[i - w] === tag && roofH[i - w] > d) {
        roofH[i - w] = d;
        queue.push(i - w);
      }
      if (i + w < m.n && bld[i + w] === tag && roofH[i + w] > d) {
        roofH[i + w] = d;
        queue.push(i + w);
      }
    }
    for (const i of queue) if (roofH[i] > maxRise) roofH[i] = maxRise;
    // Mark pitched buildings so the writer knows the roof sits above the walls.
    m.bStyle[index] |= PITCHED_FLAG;
  }
}

export const PITCHED_FLAG = 16;

/**
 * Fill one building column into a chunk. `put(y, id)` writes a block at world
 * height y. Returns the y of the roof block (for the preview).
 */
export function writeBuildingColumn(m: WorldModel, x: number, z: number, put: (y: number, id: number) => void): number {
  const { w, h, bld } = m;
  const i = z * w + x;
  const tag = bld[i];
  const b = tag - 1;
  const base = m.bBase[b];
  const top = m.bTop[b];
  const styleBits = m.bStyle[b];
  const pitched = (styleBits & PITCHED_FLAG) !== 0;
  const style = styleBits & 15;
  const wall = m.bWall[b];
  const roof = m.bRoof[b];

  const west = x === 0 || bld[i - 1] !== tag;
  const east = x === w - 1 || bld[i + 1] !== tag;
  const north = z === 0 || bld[i - w] !== tag;
  const south = z === h - 1 || bld[i + w] !== tag;
  const isWall = west || east || north || south;
  const corner = (west || east) && (north || south);

  if (style === STYLE.CANOPY) {
    if (corner || (isWall && (x + z) % 5 === 0)) for (let y = base + 1; y < top; y++) put(y, wall);
    put(top, roof);
    return top;
  }

  if (isWall) {
    const glass = m.bGlass[b];
    const storeys = top - base;
    for (let y = base + 1; y <= top; y++) {
      const k = y - base;
      let window = false;
      if (!corner && k < storeys) {
        switch (style) {
          case STYLE.HOUSE:
            window = k % 3 === 2 && (x + z) % 2 === 0;
            break;
          case STYLE.OFFICE:
            window = k % 3 !== 1 && (x + z) % 4 !== 0;
            break;
          case STYLE.COMPACT:
            window = k % 2 === 0 && (x + z) % 2 === 0;
            break;
          case STYLE.CURTAIN:
            window = k % 4 !== 1 && (x + z) % 5 !== 0;
            break;
        }
      }
      put(y, window ? glass : wall);
    }
  }

  if (pitched) {
    const y = top + 1 + m.roofH[i];
    put(y, roof);
    return y;
  }
  if (isWall) {
    // A one-block parapet around flat roofs, where the building is tall enough to carry it.
    if (top - base >= 3) {
      put(top + 1, wall);
      return top + 1;
    }
    return top;
  }
  put(top, roof);
  return top;
}

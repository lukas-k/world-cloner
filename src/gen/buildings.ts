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

/** Tallest building in blocks, to reserve headroom before heights are fixed. */
export function tallestBuilding(buildings: BuildingFeature[], scale: number): number {
  let max = 0;
  for (const b of buildings) max = Math.max(max, b.heightM / scale);
  return Math.ceil(max);
}

/**
 * Rasterise footprints, level the ground under each building and record how
 * its walls and roof are to be drawn. Returns the number of buildings placed.
 */
export function placeBuildings(m: WorldModel, buildings: BuildingFeature[]): number {
  const { w, h, bld, surf, ground, roofH, scale } = m;
  const queue: number[] = [];
  let placed = 0;

  for (const f of buildings) {
    const index = m.bBase.length;
    const tag = index + 1;
    let x0 = w;
    let x1 = -1;
    let z0 = h;
    let z1 = -1;
    let cells = 0;
    let heightSum = 0;
    fillPolygon(f.rings, w, h, (sx0, sx1, z) => {
      for (let x = sx0; x <= sx1; x++) {
        const i = z * w + x;
        // Keep out of water and off whatever is already built.
        if (bld[i] !== 0 || surf[i] === S.WATER || surf[i] === S.SEA) continue;
        bld[i] = tag;
        cells++;
        heightSum += ground[i];
      }
      if (sx0 < x0) x0 = sx0;
      if (sx1 > x1) x1 = sx1;
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    });
    if (cells === 0) continue;

    const base = Math.round(heightSum / cells);
    const minBlocks = scale === 1 ? 3 : 2;
    const blocks = Math.max(minBlocks, Math.round(f.heightM / scale));
    const top = Math.min(B.MAX_Y - 6, base + blocks);
    const seed = hash2(f.id & 0xffff, (f.id / 65536) | 0, 5);
    const pick = (list: number[]) => list[seed % list.length];

    let pitched = false;
    if (f.kind !== 'roof' && f.kind !== 'small' && f.kind !== 'industrial' && f.kind !== 'commercial') {
      if (f.flatRoof !== undefined) pitched = !f.flatRoof;
      else pitched = (f.kind === 'house' || f.kind === 'generic' || f.kind === 'civic') && f.heightM <= 20 && cells * scale * scale <= 700;
    }

    let wall: number;
    let style: number;
    let glass: number = B.GLASS;
    if (f.kind === 'roof') {
      wall = B.STONE_BRICKS;
      style = STYLE.CANOPY;
    } else if (f.heightM >= 45) {
      wall = pick([B.LIGHT_GRAY_CONCRETE, B.WHITE_CONCRETE, B.GRAY_CONCRETE]);
      glass = pick(TOWER_GLASS);
      style = STYLE.CURTAIN;
    } else if (f.kind === 'small') {
      wall = pick(INDUSTRIAL_WALLS);
      style = STYLE.SOLID;
    } else if (f.kind === 'industrial') {
      wall = pick(INDUSTRIAL_WALLS);
      style = STYLE.SOLID;
    } else if (f.kind === 'commercial' || f.kind === 'apartments') {
      wall = pick(BLOCK_WALLS);
      style = scale === 1 ? STYLE.OFFICE : STYLE.COMPACT;
    } else if (f.kind === 'civic') {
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
    placed++;

    // Level the plot; for pitched roofs, measure how far each cell is from the eaves.
    queue.length = 0;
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
  return placed;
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

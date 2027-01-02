import * as B from './blocks';
import { type BuildingFeature, type BuildingKind, ROOF, S } from './features';
import { footings } from './look';
import { NO_WATER, NO_WINDOW, SHOP_FRONT, STAIR_OPEN, WALL, type WorldModel } from './model';
import { edgeDistance, type Outline, outlineOf, rayDistance } from './outline';
import { isGlass } from './palette';
import { fillPolygon, hash2 } from './raster';

/** How a building's walls are drawn. */
export const STYLE = { SOLID: 0, HOUSE: 1, OFFICE: 2, COMPACT: 3, CURTAIN: 4, CANOPY: 5, GOTHIC: 6, HALL: 7, GLASS: 8 } as const;
/** The roof rises above the top of the walls. */
export const PITCHED_FLAG = 16;
/** Under a pitched roof the end walls carry on up to it (gables); without, the roofing itself closes the gap. */
const GABLE_FLAG = 32;
/** The roof is the measured one: nothing is to be added to it by guesswork. */
export const MEASURED_FLAG = 64;

const INDUSTRIAL_WALLS = [B.LIGHT_GRAY_CONCRETE, B.STONE, B.WHITE_CONCRETE, B.BRICKS, B.ANDESITE];
const CIVIC_WALLS = [B.STONE_BRICKS, B.SMOOTH_SANDSTONE, B.BRICKS, B.WHITE_CONCRETE];
/** Churches, castles, town gates: dressed stone. */
const STONE_WALLS = [B.STONE_BRICKS, B.STONE_BRICKS, B.CUT_SANDSTONE, B.ANDESITE, B.SMOOTH_SANDSTONE, B.POLISHED_ANDESITE];
const BARN_WALLS = [B.BRICKS, B.SPRUCE_PLANKS, B.WHITE_TERRACOTTA, B.OAK_PLANKS, B.DARK_OAK_PLANKS, B.STONE_BRICKS];
const TOWER_WALLS = [B.LIGHT_GRAY_CONCRETE, B.WHITE_CONCRETE, B.GRAY_CONCRETE];
const WOODEN = new Set([B.OAK_PLANKS, B.SPRUCE_PLANKS, B.DARK_OAK_PLANKS, B.BIRCH_PLANKS]);
const ROOF_BY_BLOCK = B.ROOF_SET_OF;
/** Slate, lead, tile and weathered copper. */
const CHURCH_ROOFS = [B.DEEPSLATE_TILES, B.DEEPSLATE_TILES, B.COBBLED_DEEPSLATE, B.BRICKS, B.OXIDIZED_CUT_COPPER];
const DOME_ROOFS = [B.OXIDIZED_CUT_COPPER, B.WEATHERED_CUT_COPPER, B.DEEPSLATE_TILES, B.STONE_BRICKS];
const FLAT_ROOFS = [B.SMOOTH_STONE, B.LIGHT_GRAY_CONCRETE, B.ANDESITE, B.STONE];
const TOWER_GLASS = [B.LIGHT_BLUE_STAINED_GLASS, B.CYAN_STAINED_GLASS, B.GRAY_STAINED_GLASS];
const STAINED_GLASS = [B.LIGHT_BLUE_STAINED_GLASS, B.BLUE_STAINED_GLASS, B.PURPLE_STAINED_GLASS, B.YELLOW_STAINED_GLASS];

/** How the roof block over one cell is shaped: a full block, stairs rising towards a side, or a lower slab. */
export const ROOF_SHAPE = { BLOCK: 0, NORTH: 1, EAST: 2, SOUTH: 3, WEST: 4, SLAB: 5 } as const;
/** `roofH` holds the level above the eaves in its low bits and the shape above them. */
const ROOF_LEVEL_MASK = 1023;
const ROOF_SHAPE_SHIFT = 10;

/** Wall height in metres where neither a height nor a number of storeys is known. */
const DEFAULT_HEIGHT_M: Record<BuildingKind, number> = {
  house: 7,
  apartments: 14,
  commercial: 12,
  industrial: 9,
  civic: 12,
  religious: 13,
  monument: 12,
  station: 12,
  barn: 6,
  greenhouse: 4,
  small: 3,
  roof: 4,
  generic: 8,
  auto: 6,
};
/** A building this tall is a tower, and towers of offices and flats are glass and concrete. */
const TOWER_M = 45;

function topM(f: BuildingFeature): number {
  if (f.heightM > 0) return f.heightM;
  if (f.levels) return f.levels * 3 + 4;
  return (f.minHeightM ?? 0) + 12;
}

/** Tallest building in blocks, to reserve headroom before heights are fixed. */
export function tallestBuilding(buildings: BuildingFeature[], scale: number): number {
  let max = 0;
  for (const b of buildings) max = Math.max(max, topM(b) / scale);
  return Math.ceil(max);
}

/** What is known about one building, or one part of one, once its cells are claimed. */
interface Plot {
  /** The mapped shape; null for a patch of cells joined out of map tiles. */
  f: BuildingFeature | null;
  id: number;
  kind: BuildingKind;
  heightM: number;
  levels: number;
  part: boolean;
  /** Cells it covered before taller parts were cut out of it. */
  claimed: number;
  cells: number;
  heightSum: number;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  /** Union-find link: plots that belong to one building. */
  parent: number;
}

/** What the plots of one building have in common. */
interface Shared {
  cells: number;
  heightSum: number;
  /** Size of the largest outline in the group, to take the kind from. */
  lead: number;
  kind: BuildingKind;
  seed: number;
  parts: number;
  lowestPartM: number;
  tallestM: number;
  /** Wall and roof blocks tagged on the outline, for the parts that do not say. */
  wall: number | undefined;
  roof: number | undefined;
}

/**
 * Rasterise footprints, level the ground under each building and record how
 * its walls and roof are to be drawn. Returns the number of buildings placed.
 *
 * `known` is a second opinion on the same ground (Overture's buildings beside
 * OpenStreetMap's): where one of them is a building already placed, it only
 * lends its height if that one has none; where nothing is placed and it was
 * traced from imagery, it is built.
 */
export function placeBuildings(m: WorldModel, buildings: BuildingFeature[], known: BuildingFeature[] = []): number {
  const { w, h, n, bld, surf, ground, scale } = m;
  const first = m.bBase.length;
  const plots: Plot[] = [];
  const dry = (i: number) => surf[i] !== S.WATER && surf[i] !== S.SEA;
  const open = (f: BuildingFeature | null, id: number, kind: BuildingKind, heightM: number): Plot => {
    const plot: Plot = { f, id, kind, heightM, levels: f?.levels ?? 0, part: !!f?.part, claimed: 0, cells: 0, heightSum: 0, x0: w, x1: -1, z0: h, z1: -1, parent: plots.length };
    plots.push(plot);
    return plot;
  };
  const root = (k: number): number => {
    while (plots[k].parent !== k) k = plots[k].parent = plots[plots[k].parent].parent;
    return k;
  };

  /** Every cell of a footprint, which may come in pieces. */
  const cellsOf = (f: BuildingFeature, visit: (i: number) => void) => {
    for (const rings of f.pieces ? [f.rings, ...f.pieces] : [f.rings]) {
      fillPolygon(rings, w, h, (sx0, sx1, z) => {
        for (let x = sx0; x <= sx1; x++) visit(z * w + x);
      });
    }
  };

  // Outlines first: keep out of water and off whatever is already built.
  for (const f of buildings) {
    if (f.merge || f.part) continue;
    const plot = open(f, f.id, f.kind, f.heightM);
    const tag = first + plots.length;
    cellsOf(f, (i) => {
      if (bld[i] !== 0 || !dry(i)) return;
      bld[i] = tag;
      plot.claimed++;
    });
  }

  // The second opinion.
  const minTraced = Math.max(2, Math.ceil(12 / (scale * scale)));
  const footprint: number[] = [];
  for (const f of known) {
    if (f.merge || f.part) continue;
    footprint.length = 0;
    let taken = 0;
    let bestTag = 0;
    let bestCount = 0;
    const counts = new Map<number, number>();
    cellsOf(f, (i) => {
      footprint.push(i);
      const tag = bld[i];
      if (tag === 0) return;
      taken++;
      const count = (counts.get(tag) ?? 0) + 1;
      counts.set(tag, count);
      if (count > bestCount) {
        bestCount = count;
        bestTag = tag;
      }
    });
    if (footprint.length === 0) continue;
    if (bestTag > first && (bestCount * 2 >= footprint.length || bestCount * 2 >= plots[bestTag - 1 - first].claimed)) {
      // The same building, seen twice.
      const same = plots[bestTag - 1 - first];
      if (same.heightM <= 0 && same.levels <= 0) {
        same.heightM = f.heightM;
        same.levels = f.levels ?? 0;
      }
      continue;
    }
    // Within the area only what was traced from imagery is new; beyond it the detailed map was never asked, so everything is.
    const at = footprint[0];
    const outside = at % w < m.core.x0 || at % w >= m.core.x1 || at < m.core.z0 * w || at >= m.core.z1 * w;
    if ((!f.traced && !outside) || taken * 5 > footprint.length) continue;
    const plot = open(f, f.id, f.kind, f.heightM);
    const tag = first + plots.length;
    for (const i of footprint) {
      if (bld[i] !== 0 || !dry(i)) continue;
      bld[i] = tag;
      plot.claimed++;
    }
    if (plot.claimed < minTraced) {
      for (const i of footprint) if (bld[i] === tag) bld[i] = 0;
      plot.claimed = 0;
    }
  }

  // Then the parts a building is modelled in, lowest first, so that where two
  // overlap the taller one shows. They replace the outline they stand in.
  const parts = buildings.filter((f) => f.part && !f.merge).sort((a, b) => topM(a) - topM(b));
  /** Cells with nothing under a raised part: cell -> metres above the ground. */
  const hanging = new Map<number, number>();
  for (const f of parts) {
    const plot = open(f, f.id, f.kind, f.heightM);
    const index = plots.length - 1;
    const tag = first + plots.length;
    const lift = f.minHeightM ?? 0;
    const cells: number[] = [];
    cellsOf(f, (i) => cells.push(i));
    // Finials, crosses and the like sit on top of other parts, whose roofs
    // may be far below them at that spot. A column holds one body only, so
    // rather than filling the gap with a pole they are left out.
    const trinket = lift > 0 && cells.length <= 40;
    for (const i of cells) {
      const below = bld[i];
      if (below === 0) {
        if (!dry(i)) continue;
        if (lift > 0) hanging.set(i, lift);
      } else {
        const under = below - 1 - first;
        if (trinket && plots[under].part && !hanging.has(i)) continue;
        plots[root(under)].parent = root(index);
        if (lift <= 0) hanging.delete(i);
        else if (!plots[under].part) hanging.set(i, lift);
        else if (hanging.has(i)) hanging.set(i, Math.min(hanging.get(i)!, lift));
        // Otherwise it rests on the part below.
      }
      bld[i] = tag;
      plot.claimed++;
    }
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
          if (key[i] === 0 && bld[i] === 0 && dry(i)) key[i] = k;
        }
      });
    }
    const patch: number[] = [];
    const minCells = Math.max(2, Math.ceil(6 / (scale * scale)));
    for (let start = 0; start < n; start++) {
      const k = key[start];
      if (k === 0) continue;
      patch.length = 0;
      patch.push(start);
      key[start] = 0;
      for (let head = 0; head < patch.length; head++) {
        const i = patch[head];
        const x = i % w;
        if (x > 0 && key[i - 1] === k) {
          key[i - 1] = 0;
          patch.push(i - 1);
        }
        if (x < w - 1 && key[i + 1] === k) {
          key[i + 1] = 0;
          patch.push(i + 1);
        }
        if (i >= w && key[i - w] === k) {
          key[i - w] = 0;
          patch.push(i - w);
        }
        if (i < n - w && key[i + w] === k) {
          key[i + w] = 0;
          patch.push(i + w);
        }
      }
      // Slivers left by the cutting are not buildings.
      if (patch.length < minCells) continue;
      const plot = open(null, start, 'auto', (k - 1) / 2);
      const tag = first + plots.length;
      for (const i of patch) bld[i] = tag;
      plot.claimed = patch.length;
    }
  }
  if (plots.length === 0) return 0;

  const count = () => {
    for (const p of plots) {
      p.cells = 0;
      p.heightSum = 0;
      p.x0 = w;
      p.x1 = -1;
      p.z0 = h;
      p.z1 = -1;
    }
    for (let i = 0; i < n; i++) {
      const tag = bld[i];
      if (tag <= first) continue;
      const p = plots[tag - 1 - first];
      const x = i % w;
      const z = (i / w) | 0;
      p.cells++;
      p.heightSum += ground[i];
      if (x < p.x0) p.x0 = x;
      if (x > p.x1) p.x1 = x;
      if (z < p.z0) p.z0 = z;
      if (z > p.z1) p.z1 = z;
    }
  };
  count();

  // What is left of an outline once its parts are cut out is a rim of stray
  // cells, unless the parts model only some of the building.
  if (parts.length > 0) {
    const modelled = new Uint8Array(plots.length);
    for (let k = 0; k < plots.length; k++) if (plots[k].part) modelled[root(k)] = 1;
    let cleared = false;
    plots.forEach((p, k) => {
      if (p.part || !modelled[root(k)] || p.cells === 0) return;
      if (p.cells >= 6 && p.cells >= p.claimed * 0.08) return;
      const tag = first + k + 1;
      for (let z = p.z0; z <= p.z1; z++) for (let x = p.x0; x <= p.x1; x++) if (bld[z * w + x] === tag) bld[z * w + x] = 0;
      cleared = true;
    });
    if (cleared) count();
  }

  const groups = new Map<number, Shared>();
  plots.forEach((p, k) => {
    // An outline that its parts cover completely still says what the building is and what it is made of.
    if (p.claimed === 0) return;
    const r = root(k);
    let g = groups.get(r);
    if (!g) groups.set(r, (g = { cells: 0, heightSum: 0, lead: -1, kind: 'auto', seed: 0, parts: 0, lowestPartM: Infinity, tallestM: 0, wall: undefined, roof: undefined }));
    g.cells += p.cells;
    g.heightSum += p.heightSum;
    const top = p.f ? topM(p.f) : p.heightM;
    if (p.part) {
      if (p.cells === 0) return;
      g.parts++;
      if (top > g.tallestM) g.tallestM = top;
      if (top < g.lowestPartM) g.lowestPartM = top;
      // A group of parts without an outline takes after its first named part.
      if (g.lead < 0 && g.kind === 'auto') {
        g.kind = p.kind;
        g.seed = hash2(p.id & 0xffff, (p.id / 65536) | 0, 5);
      }
    } else {
      if (p.cells > 0 && top > g.tallestM) g.tallestM = top;
      if (p.claimed > g.lead) {
        g.lead = p.claimed;
        g.kind = p.kind;
        g.seed = hash2(p.id & 0xffff, (p.id / 65536) | 0, 5);
        g.wall = p.f?.wall;
        g.roof = p.f?.roof;
      }
    }
  });
  let placed = 0;
  for (const g of groups.values()) if (g.cells > 0) placed++;

  plots.forEach((p, k) => {
    if (p.cells === 0) {
      // Keep the lists in step with the tags.
      m.bBase.push(0);
      m.bTop.push(0);
      m.bWall.push(B.STONE);
      m.bRoof.push(B.STONE);
      m.bGlass.push(B.GLASS);
      m.bStyle.push(STYLE.SOLID);
      m.bPlinth.push(0);
      m.bFoot.push(0);
      m.bKind.push('generic');
      m.bUse.push('');
      m.bName.push('');
      m.bNumber.push('');
      m.bGroup.push(first + k);
      return;
    }
    const g = groups.get(root(k))!;
    m.bGroup.push(first + root(k));
    raise(m, first + k + 1, p, Math.round(g.heightSum / g.cells), g, hanging, (tag) => tag > first && root(tag - 1 - first) === root(k));
  });
  // Which cells are walls, and which walls stand side by side: what glass panes join.
  const isWall = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const tag = bld[i];
    if (tag === 0) continue;
    const x = i % w;
    if (x === 0 || x === w - 1 || i < w || i >= n - w || bld[i - 1] !== tag || bld[i + 1] !== tag || bld[i - w] !== tag || bld[i + w] !== tag) isWall[i] = 1;
  }
  for (let i = 0; i < n; i++) {
    if (!isWall[i]) continue;
    const x = i % w;
    m.wallJoin[i] = WALL | (i >= w && isWall[i - w] ? 1 : 0) | (x < w - 1 && isWall[i + 1] ? 2 : 0) | (i < n - w && isWall[i + w] ? 4 : 0) | (x > 0 && isWall[i - 1] ? 8 : 0);
  }
  return placed;
}

/** Decide how one building, or one part of one, looks and prepare its plot. Its cells already carry `tag`. */
function raise(m: WorldModel, tag: number, plot: Plot, base: number, shared: Shared, hanging: Map<number, number>, sameBuilding: (tag: number) => boolean) {
  const { w, bld, surf, ground, roofH, scale } = m;
  const { f, cells, x0, x1, z0, z1 } = plot;
  const seed = shared.seed;
  const own = hash2(plot.id & 0xffff, (plot.id / 65536) | 0, 3);
  const pick = (list: number[]) => list[seed % list.length];
  const areaM2 = cells * scale * scale;
  let kind = plot.kind === 'auto' && plot.part ? shared.kind : plot.kind;
  const levels = plot.levels;
  const lift = f?.minHeightM ?? 0;
  let heightM = plot.heightM;
  // An outline that still shows beside its parts is their unmodelled remainder, never the tallest of them.
  if (!plot.part && shared.parts > 0 && heightM > shared.lowestPartM && levels === 0) heightM = shared.lowestPartM;
  // Rows of houses arrive joined into one shape, so a roof may span more when the kind is a guess.
  let pitchLimitM2 = 700;
  if (kind === 'auto') {
    if (plot.part) {
      kind = 'generic';
    } else {
      // No word on what the building is: go by its footprint and height.
      if (areaM2 < 25 && heightM <= 4) kind = 'small';
      else if (areaM2 > 2500 && heightM <= 12) kind = 'industrial';
      else if (heightM > 13) kind = 'apartments';
      else kind = 'house';
      if (heightM <= 0) heightM = kind === 'small' ? 3 : kind === 'industrial' ? 9 : 6 + (seed % 3);
      pitchLimitM2 = 2500;
    }
  }

  // Measured from the air, where a country publishes that: the height and the roof as they are.
  const measured = m.roofM ? measuredRoof(m, tag, plot) : null;
  if (measured) heightM = measured.topM;

  // From the ground to the top, in blocks; a tagged height counts the roof, the rest are walls only.
  const minBlocks = scale === 1 ? 3 : 2;
  const liftBlocks = Math.round(lift / scale);
  let totalBlocks: number;
  let roofIncluded = false;
  if (heightM > 0) {
    totalBlocks = Math.round(heightM / scale);
    roofIncluded = (plot.heightM > 0 && f !== null) || measured !== null;
  } else if (levels > 0) {
    totalBlocks = Math.round((levels * 3 + (kind === 'house' || plot.part ? 0 : 1)) / scale);
  } else {
    // A little variety so untagged streets are not one flat slab.
    const jitter = kind === 'small' || kind === 'roof' || kind === 'greenhouse' || plot.part ? 0 : (own % 3) - 1;
    totalBlocks = liftBlocks + Math.round((DEFAULT_HEIGHT_M[kind] + jitter * 1.5) / scale);
  }
  const wallM = totalBlocks * scale;

  const look = m.look;
  const tower = shared.tallestM >= TOWER_M && areaM2 >= 150;
  let shape: number | undefined = measured ? (measured.surface ? ROOF.GABLED : ROOF.FLAT) : f?.roofShape;
  const mapped = shape !== undefined;
  if (shape === undefined) {
    const block = kind === 'commercial' || kind === 'apartments';
    if (look.bigRoofs) pitchLimitM2 = 3000;
    if (plot.part || kind === 'roof' || kind === 'small' || kind === 'industrial' || kind === 'station' || (block && !(look.bigRoofs && !tower))) shape = ROOF.FLAT;
    else if (kind === 'religious') shape = areaM2 <= 8000 ? ROOF.GABLED : ROOF.FLAT;
    else if (kind === 'barn' || kind === 'greenhouse') shape = areaM2 <= 2500 ? ROOF.GABLED : ROOF.FLAT;
    else if (look.flat && kind !== 'monument') shape = ROOF.FLAT;
    else if (wallM <= 20 && areaM2 <= pitchLimitM2) shape = kind === 'house' && (own >>> 4) % 100 < look.hipped ? ROOF.HIPPED : ROOF.GABLED;
    else shape = ROOF.FLAT;
  }

  let rise = 0;
  let gable = false;
  let outline: Outline | null = null;
  // A footprint delivered in pieces has cuts where it has no walls.
  if (f && !f.merge && !f.pieces) outline = outlineOf(f.rings);
  // Too large to measure cell by cell against every edge: fall back on the cells alone.
  if (outline && cells * outline.count > 4e7) outline = null;
  if (shape !== ROOF.FLAT) {
    const roof = shapeRoof(m, tag, plot, outline, shape, {
      heightBlocks: Math.round((f?.roofHeightM ?? 0) / scale),
      surface: measured?.surface ?? undefined,
      steep: kind === 'religious' || kind === 'monument',
      shallow: look.shallow && !mapped && kind !== 'religious' && kind !== 'monument',
      across: !!f?.roofAcross,
      direction: f?.roofDirection,
      limit: roofIncluded ? Math.max(1, totalBlocks - liftBlocks - (plot.part ? 0 : minBlocks)) : 200,
    });
    rise = roof.rise;
    gable = roof.gable;
  }

  let top = base + totalBlocks - (roofIncluded ? rise : 0);
  const lowest = base + liftBlocks + (plot.part ? 0 : minBlocks);
  if (top < lowest) top = lowest;
  if (top > B.MAX_Y - 6) top = B.MAX_Y - 6;

  let wall: number;
  let style: number;
  let glass: number = B.GLASS;
  let plinth = 0;
  if (kind === 'roof') {
    wall = B.STONE_BRICKS;
    style = STYLE.CANOPY;
  } else if (kind === 'greenhouse') {
    wall = B.WHITE_CONCRETE;
    style = STYLE.GLASS;
  } else if (kind === 'religious') {
    wall = pick(STONE_WALLS);
    glass = STAINED_GLASS[(seed >>> 4) % STAINED_GLASS.length];
    style = scale === 1 ? STYLE.GOTHIC : STYLE.SOLID;
  } else if (kind === 'monument') {
    wall = pick(STONE_WALLS);
    style = STYLE.SOLID;
  } else if (kind === 'station') {
    wall = pick(CIVIC_WALLS);
    style = scale === 1 ? STYLE.HALL : STYLE.COMPACT;
  } else if (tower && (kind === 'commercial' || kind === 'generic')) {
    wall = pick(TOWER_WALLS);
    glass = pick(TOWER_GLASS);
    style = STYLE.CURTAIN;
  } else if (kind === 'small' || kind === 'industrial') {
    wall = pick(INDUSTRIAL_WALLS);
    style = STYLE.SOLID;
  } else if (kind === 'barn') {
    wall = pick(BARN_WALLS);
    style = STYLE.SOLID;
  } else if (kind === 'commercial' || kind === 'apartments') {
    wall = pick(tower ? TOWER_WALLS : look.blockWalls);
    style = scale === 1 ? STYLE.OFFICE : STYLE.COMPACT;
  } else if (kind === 'civic') {
    wall = pick(CIVIC_WALLS);
    style = scale === 1 ? STYLE.HOUSE : STYLE.COMPACT;
  } else {
    wall = pick(look.houseWalls);
    style = scale === 1 ? STYLE.HOUSE : STYLE.COMPACT;
  }
  const roofs =
    kind === 'greenhouse'
      ? [B.GLASS]
      : shape === ROOF.FLAT || measured?.level
        ? FLAT_ROOFS
        : shape === ROOF.DOME || shape === ROOF.ONION
          ? DOME_ROOFS
          : kind === 'religious' || kind === 'monument'
            ? CHURCH_ROOFS
            : look.roofs;
  // Wooden walls stand on a ground floor of stone or render where that is the custom.
  if (look.plinth.length > 0 && WOODEN.has(wall) && (style === STYLE.HOUSE || style === STYLE.OFFICE)) plinth = look.plinth[(seed >>> 12) % look.plinth.length];
  let roof = roofs[(seed >>> 8) % roofs.length];
  // What the map says about colour and material beats any guess; parts take after their building.
  const taggedWall = f?.wall ?? (plot.part ? shared.wall : undefined);
  if (taggedWall !== undefined && style !== STYLE.CANOPY) {
    if (isGlass(taggedWall)) {
      glass = taggedWall;
      wall = pick(TOWER_WALLS);
      style = scale === 1 ? STYLE.CURTAIN : STYLE.COMPACT;
    } else {
      wall = taggedWall;
      plinth = 0;
    }
  }
  const taggedRoof = f?.roof ?? (plot.part && shape !== ROOF.FLAT ? shared.roof : undefined);
  if (taggedRoof !== undefined) roof = taggedRoof;

  m.bBase.push(base);
  m.bTop.push(top);
  m.bWall.push(wall);
  m.bRoof.push(roof);
  m.bGlass.push(glass);
  m.bStyle.push(style | (rise > 0 ? PITCHED_FLAG : 0) | (gable ? GABLE_FLAG : 0) | (measured ? MEASURED_FLAG : 0));
  m.bPlinth.push(plinth === wall ? 0 : plinth);
  // A course of stone under the walls of a house, where that is how they are built.
  const feet = footings(look);
  const foot = style === STYLE.HOUSE && taggedWall === undefined ? feet[(seed >>> 16) % feet.length] : 0;
  m.bFoot.push(foot === wall ? 0 : foot);
  m.bKind.push(kind);
  m.bUse.push(f?.use ?? '');
  m.bName.push(f?.name ?? '');
  m.bNumber.push(f?.houseNumber ?? '');

  // Level the plot.
  for (let z = z0; z <= z1; z++) {
    for (let x = x0; x <= x1; x++) {
      const i = z * w + x;
      if (bld[i] !== tag) continue;
      ground[i] = base;
      surf[i] = S.BUILDING;
      m.decor[i] = 0;
      if (rise === 0) roofH[i] = 0;
      const air = hanging.get(i);
      if (air !== undefined) m.bldFloor.set(i, Math.min(top, base + Math.max(1, Math.round(air / scale))));
    }
  }
  markFacades(m, tag, plot, outline, sameBuilding);
}

interface RoofOptions {
  /** Height of the roof in blocks when the source gives one, else 0. */
  heightBlocks: number;
  /** Churches and the like: steep however wide. */
  steep: boolean;
  /** Half a block up per block in, however narrow: the low roofs of the south and of the mountains. */
  shallow: boolean;
  across: boolean;
  direction: number | undefined;
  /** The most the roof may rise, where the height of the whole building is fixed. */
  limit: number;
  /** The roof as measured, in blocks above the eaves for every cell of the plot's box: taken as it is. */
  surface?: Float32Array;
}

/**
 * What the measured roofs say about one building: how tall it is, and, unless
 * the roof is flat, its surface. Null where too little of it was measured.
 */
function measuredRoof(m: WorldModel, tag: number, plot: Plot): { topM: number; surface: Float32Array | null; level: boolean } | null {
  const field = m.roofM!;
  const { w, bld, scale } = m;
  const { x0, x1, z0, z1 } = plot;
  const bw = x1 - x0 + 1;
  const bh = z1 - z0 + 1;
  const values: number[] = [];
  let cells = 0;
  for (let z = z0; z <= z1; z++) {
    for (let x = x0; x <= x1; x++) {
      const i = z * w + x;
      if (bld[i] !== tag) continue;
      cells++;
      if (field[i] > 0) values.push(field[i]);
    }
  }
  if (values.length < 4 || values.length < cells * 0.6) return null;
  values.sort((a, b) => a - b);
  const at = (share: number) => values[Math.min(values.length - 1, Math.floor(values.length * share))];
  // A flat roof, give or take its gravel and its lift housing: one height, the usual one.
  if (at(0.9) - at(0.1) < Math.max(1.5, scale)) return { topM: at(0.5), surface: null, level: true };
  const eaves = at(0.06);
  const surface = new Float32Array(bw * bh).fill(-1);
  for (let z = z0; z <= z1; z++) {
    for (let x = x0; x <= x1; x++) {
      const i = z * w + x;
      if (bld[i] === tag && field[i] > 0) surface[(z - z0) * bw + x - x0] = Math.max(0, field[i] - eaves) / scale + 0.5;
    }
  }
  // Cells the survey missed take after their neighbours.
  for (let pass = 0; pass < 6; pass++) {
    let open = 0;
    const next = surface.slice();
    for (let z = 0; z < bh; z++) {
      for (let x = 0; x < bw; x++) {
        const c = z * bw + x;
        if (surface[c] >= 0 || bld[(z + z0) * w + x + x0] !== tag) continue;
        let sum = 0;
        let count = 0;
        if (x > 0 && surface[c - 1] >= 0) ((sum += surface[c - 1]), count++);
        if (x < bw - 1 && surface[c + 1] >= 0) ((sum += surface[c + 1]), count++);
        if (z > 0 && surface[c - bw] >= 0) ((sum += surface[c - bw]), count++);
        if (z < bh - 1 && surface[c + bw] >= 0) ((sum += surface[c + bw]), count++);
        if (count > 0) next[c] = sum / count;
        else open++;
      }
    }
    surface.set(next);
    if (open === 0) break;
  }
  // Flat roofs at several heights are still flat roofs, and are covered like them, not tiled.
  let flat = 0;
  let sloping = 0;
  for (let z = 0; z < bh; z++) {
    for (let x = 0; x < bw - 1; x++) {
      const c = z * bw + x;
      if (surface[c] < 0 || surface[c + 1] < 0) continue;
      const step = Math.abs(surface[c + 1] - surface[c]);
      const stepZ = z < bh - 1 && surface[c + bw] >= 0 ? Math.abs(surface[c + bw] - surface[c]) : 0;
      // A step of storeys is a wall between two roofs, and says nothing about either.
      if (step > 2.5 || stepZ > 2.5) continue;
      if (Math.max(step, stepZ) < 0.12) flat++;
      else sloping++;
    }
  }
  for (let c = 0; c < surface.length; c++) if (surface[c] < 0) surface[c] = 0.5;
  return { topM: values[values.length - 1], surface, level: flat > sloping * 1.5 };
}

/**
 * Work out the roof over one footprint as a height above the eaves for every
 * cell, then cut that surface into blocks: full blocks and lower slabs half a
 * block apart, and stairs wherever it climbs one block per cell along a grid
 * axis. Distances are measured to the mapped outline, not to the cells, so a
 * house standing at an angle gets flat roof faces and a straight ridge along
 * its own length.
 *
 * A gabled roof looks across both of the building's axes from each cell and
 * slopes across the shorter way, so each wing of an L or T gets its own ridge.
 * Narrow houses get a steep roof (one block up per block in), wide ones a
 * shallow one (half a block), and only halls wider still are cut off flat.
 */
function shapeRoof(m: WorldModel, tag: number, plot: Plot, outline: Outline | null, shape: number, o: RoofOptions): { rise: number; gable: boolean } {
  const { w, bld, roofH, scale } = m;
  const { x0, x1, z0, z1 } = plot;
  const bw = x1 - x0 + 1;
  const bh = z1 - z0 + 1;
  const size = bw * bh;
  const inside = new Uint8Array(size);
  for (let z = 0; z < bh; z++) for (let x = 0; x < bw; x++) inside[z * bw + x] = bld[(z + z0) * w + x + x0] === tag ? 1 : 0;

  /** Distance from the middle of each cell to the nearest edge of the building. */
  const edge = new Float32Array(size);
  if (outline) {
    for (let z = 0; z < bh; z++) for (let x = 0; x < bw; x++) if (inside[z * bw + x]) edge[z * bw + x] = edgeDistance(outline, x0 + x + 0.5, z0 + z + 0.5);
  } else {
    cellDistance(inside, bw, bh, edge);
  }
  let deepest = 0;
  for (let c = 0; c < size; c++) if (inside[c] && edge[c] > deepest) deepest = edge[c];
  if (deepest <= 0) deepest = 0.5;

  const steepLimit = scale === 1 ? 6 : 3;
  const surface = o.surface ?? new Float32Array(size);
  const gabled = shape === ROOF.GABLED || shape === ROOF.GAMBREL || shape === ROOF.HALF_HIPPED;
  const sloped = gabled || shape === ROOF.ROUND || shape === ROOF.SKILLION;

  if (o.surface) {
    // Measured: nothing to work out.
  } else if (sloped) {
    // Looking along the building's two axes: u along its length, v across.
    const ux = outline ? Math.cos(outline.axis) : 1;
    const uz = outline ? Math.sin(outline.axis) : 0;
    const back = new Float32Array(size);
    const front = new Float32Array(size);
    const left = new Float32Array(size);
    const right = new Float32Array(size);
    if (outline) {
      const FAR = 96;
      for (let z = 0; z < bh; z++) {
        for (let x = 0; x < bw; x++) {
          const c = z * bw + x;
          if (!inside[c]) continue;
          const px = x0 + x + 0.5;
          const pz = z0 + z + 0.5;
          left[c] = Math.min(FAR, rayDistance(outline, px, pz, -ux, -uz));
          right[c] = Math.min(FAR, rayDistance(outline, px, pz, ux, uz));
          back[c] = Math.min(FAR, rayDistance(outline, px, pz, uz, -ux));
          front[c] = Math.min(FAR, rayDistance(outline, px, pz, -uz, ux));
        }
      }
    } else {
      cellRuns(inside, bw, bh, left, right, back, front);
    }
    let alongU = 0;
    let alongV = 0;
    for (let c = 0; c < size; c++) {
      if (!inside[c]) continue;
      alongU += left[c] + right[c];
      alongV += back[c] + front[c];
    }
    // Which way the house as a whole is narrower settles the cases a single cell cannot.
    let lean = alongV <= alongU;
    if (o.across) lean = !lean;

    /** Distance to the nearer eave, the width of the roof there, and where between the eaves the cell lies (-1..1). */
    const eave = new Float32Array(size);
    const span = new Float32Array(size);
    const where = new Float32Array(size);
    let ridge = 0;
    let widest = 0;
    for (let c = 0; c < size; c++) {
      if (!inside[c]) continue;
      const spanU = left[c] + right[c];
      const spanV = back[c] + front[c];
      const acrossV = gabled ? (lean ? spanV <= spanU * 1.3 : spanV * 1.3 < spanU) : lean;
      const a = acrossV ? back[c] : left[c];
      const b = acrossV ? front[c] : right[c];
      // Where wings join, a cell sees far both ways and would rise much too
      // high: no part of a roof is higher than its innermost cell is from a wall.
      eave[c] = o.across ? Math.min(a, b) : Math.min(a, b, deepest + 0.5);
      span[c] = a + b;
      where[c] = (a - b) / (a + b);
      if (eave[c] > ridge) ridge = eave[c];
      if (span[c] > widest) widest = span[c];
    }

    if (shape === ROOF.ROUND) {
      for (let c = 0; c < size; c++) {
        if (!inside[c]) continue;
        const height = o.heightBlocks > 0 ? o.heightBlocks : Math.min(span[c] / 2, 10);
        surface[c] = Math.max(0.5, height * Math.sqrt(Math.max(0, 1 - where[c] * where[c])));
      }
    } else if (shape === ROOF.SKILLION) {
      const height = o.heightBlocks > 0 ? o.heightBlocks : Math.min(4, Math.max(1, widest * 0.3));
      if (o.direction === undefined) {
        for (let c = 0; c < size; c++) if (inside[c]) surface[c] = 0.5 + (height * (1 + where[c])) / 2;
      } else {
        // The bearing is the way the roof drains, so it rises the other way.
        const rad = (o.direction * Math.PI) / 180;
        const dx = -Math.sin(rad);
        const dz = Math.cos(rad);
        let lo = Infinity;
        let hi = -Infinity;
        for (let z = 0; z < bh; z++) {
          for (let x = 0; x < bw; x++) {
            const c = z * bw + x;
            if (!inside[c]) continue;
            const t = x * dx + z * dz;
            surface[c] = t;
            if (t < lo) lo = t;
            if (t > hi) hi = t;
          }
        }
        for (let c = 0; c < size; c++) if (inside[c]) surface[c] = 0.5 + (height * (surface[c] - lo)) / Math.max(1, hi - lo);
      }
    } else {
      let pitch = 1;
      let cap = Infinity;
      if (shape === ROOF.GAMBREL) {
        pitch = 2;
      } else if (o.heightBlocks > 0) {
        pitch = o.heightBlocks / Math.max(1, ridge);
      } else if (o.shallow || ridge > (o.steep ? 14.5 : steepLimit + 0.5)) {
        // A shallow roof is cut off flat at the height a steep one may reach.
        pitch = 0.5;
        cap = o.steep ? 15 : steepLimit + 1;
      }
      const lift = Math.max(0, 0.5 * (1 - pitch));
      for (let c = 0; c < size; c++) {
        if (!inside[c]) continue;
        let s = pitch * eave[c] + lift;
        // A gambrel is steep at the eaves and shallow above.
        if (shape === ROOF.GAMBREL && eave[c] > 1.5) s = 3 + (eave[c] - 1.5) * 0.5;
        surface[c] = Math.min(cap, s);
      }
      if (shape === ROOF.HALF_HIPPED) {
        // Gable ends cut back to a small hip near the top.
        const crown = Math.min(cap, pitch * ridge + lift);
        for (let c = 0; c < size; c++) if (inside[c]) surface[c] = Math.min(surface[c], pitch * edge[c] + lift + crown * 0.5);
      }
      // Where wings meet, neighbouring cells can disagree by more than a
      // step; lower the higher one until the roof is one surface.
      const step = Math.max(1, pitch);
      for (let changed = true, pass = 0; changed && pass < 16; pass++) {
        changed = false;
        for (let z = 0; z < bh; z++) {
          for (let x = 0; x < bw; x++) {
            const c = z * bw + x;
            if (!inside[c]) continue;
            let limit = surface[c];
            if (x > 0 && inside[c - 1] && surface[c - 1] + step < limit) limit = surface[c - 1] + step;
            if (z > 0 && inside[c - bw] && surface[c - bw] + step < limit) limit = surface[c - bw] + step;
            if (limit < surface[c]) {
              surface[c] = limit;
              changed = true;
            }
          }
        }
        for (let z = bh - 1; z >= 0; z--) {
          for (let x = bw - 1; x >= 0; x--) {
            const c = z * bw + x;
            if (!inside[c]) continue;
            let limit = surface[c];
            if (x < bw - 1 && inside[c + 1] && surface[c + 1] + step < limit) limit = surface[c + 1] + step;
            if (z < bh - 1 && inside[c + bw] && surface[c + bw] + step < limit) limit = surface[c + bw] + step;
            if (limit < surface[c]) {
              surface[c] = limit;
              changed = true;
            }
          }
        }
      }
    }
  } else {
    // Roofs that fall away to every side: their height follows the distance to the nearest wall.
    let height = o.heightBlocks;
    let cap = Infinity;
    for (let c = 0; c < size; c++) {
      if (!inside[c]) continue;
      const d = edge[c];
      const t = Math.min(1, d / deepest);
      let s: number;
      switch (shape) {
        case ROOF.PYRAMIDAL: {
          // Spires are far taller than they are wide.
          if (height <= 0) height = o.steep ? deepest * 2.5 : deepest <= steepLimit + 0.5 ? deepest : Math.max(steepLimit, deepest * 0.5);
          const pitch = height / deepest;
          s = pitch * d + Math.max(0, 0.5 * (1 - pitch));
          break;
        }
        case ROOF.DOME:
          if (height <= 0) height = deepest;
          s = height * Math.sqrt(1 - (1 - t) * (1 - t));
          break;
        case ROOF.ONION:
          if (height <= 0) height = deepest * 2.4;
          s = height * (0.55 * Math.sqrt(1 - (1 - t) * (1 - t)) + 0.45 * t * t * t);
          break;
        case ROOF.MANSARD:
          if (height <= 0) height = Math.min(4, Math.max(2, deepest * 0.6));
          s = Math.min(2 * d, height);
          break;
        default: {
          // Hipped.
          let pitch = 1;
          if (height > 0) {
            pitch = height / deepest;
          } else if (o.shallow || deepest > steepLimit + 0.5) {
            pitch = 0.5;
            cap = steepLimit + 1;
          }
          s = Math.min(cap, pitch * d + Math.max(0, 0.5 * (1 - pitch)));
        }
      }
      surface[c] = Math.max(0.5, s);
    }
  }

  let highest = 0;
  for (let c = 0; c < size; c++) if (inside[c] && surface[c] > highest) highest = surface[c];
  if (highest > o.limit) {
    const squeeze = o.limit / highest;
    for (let c = 0; c < size; c++) if (inside[c]) surface[c] = Math.max(0.5, surface[c] * squeeze);
  }

  // Into blocks. Where the roof is shallow: full blocks and lower slabs, half a
  // block apart. Where it climbs about a block a cell: stairs. Steeper, or
  // sloping across the grid rather than along it: full blocks.
  const level = new Int16Array(size).fill(-1);
  const block = new Uint8Array(size);
  let rise = 0;
  const has = (x: number, z: number) => x >= 0 && z >= 0 && x < bw && z < bh && inside[z * bw + x] === 1;
  for (let z = 0; z < bh; z++) {
    for (let x = 0; x < bw; x++) {
      const c = z * bw + x;
      if (!inside[c]) continue;
      const s = surface[c];
      const e = has(x + 1, z);
      const wst = has(x - 1, z);
      const so = has(x, z + 1);
      const no = has(x, z - 1);
      const gx = e && wst ? (surface[c + 1] - surface[c - 1]) / 2 : e ? surface[c + 1] - s : wst ? s - surface[c - 1] : 0;
      const gz = so && no ? (surface[c + bw] - surface[c - bw]) / 2 : so ? surface[c + bw] - s : no ? s - surface[c - bw] : 0;
      const slope = Math.hypot(gx, gz);
      const ax = Math.abs(gx);
      const az = Math.abs(gz);
      // Within thirty degrees of a grid axis (tan 30° = 0.577), or all but level.
      const square = slope < 0.15 || Math.min(ax, az) <= Math.max(ax, az) * 0.577;
      if (slope < 0.8 && square) {
        const halves = Math.max(1, Math.round(s * 2));
        level[c] = (halves - 1) >> 1;
        block[c] = halves & 1 ? ROOF_SHAPE.SLAB : ROOF_SHAPE.BLOCK;
      } else {
        // Across the grid, slabs, blocks and stairs would mix into a jumble: one kind of block steps cleanly.
        level[c] = Math.max(0, Math.floor(s));
        block[c] = ROOF_SHAPE.BLOCK;
        if (slope >= 0.8 && slope <= 1.25 && square) {
          block[c] = ax > az ? (gx > 0 ? ROOF_SHAPE.EAST : ROOF_SHAPE.WEST) : gz > 0 ? ROOF_SHAPE.SOUTH : ROOF_SHAPE.NORTH;
        }
      }
      if (level[c] > ROOF_LEVEL_MASK) level[c] = ROOF_LEVEL_MASK;
      if (level[c] + 1 > rise) rise = level[c] + 1;
    }
  }
  const at = (x: number, z: number) => (x < 0 || z < 0 || x >= bw || z >= bh ? -1 : level[z * bw + x]);
  const slabAt = (x: number, z: number) => has(x, z) && block[z * bw + x] === ROOF_SHAPE.SLAB;
  const STEP: [number, number, number][] = [
    [0, -1, ROOF_SHAPE.NORTH],
    [1, 0, ROOF_SHAPE.EAST],
    [0, 1, ROOF_SHAPE.SOUTH],
    [-1, 0, ROOF_SHAPE.WEST],
  ];
  for (let z = 0; z < bh; z++) {
    for (let x = 0; x < bw; x++) {
      const c = z * bw + x;
      if (!inside[c]) continue;
      const l = level[c];
      let shaped = block[c];
      if (shaped === ROOF_SHAPE.SLAB) {
        // Two slopes meeting in a ridge two cells wide: stairs facing each other make the peak.
        let meets = 0;
        let meeting = 0;
        for (const [dx, dz, facing] of STEP) {
          if (at(x + dx, z + dz) === l && slabAt(x + dx, z + dz) && at(x - dx, z - dz) < l && at(x + 2 * dx, z + 2 * dz) < l) {
            meets++;
            meeting = facing;
          }
        }
        if (meets === 1) shaped = meeting;
      }
      roofH[(z + z0) * w + x + x0] = l | (shaped << ROOF_SHAPE_SHIFT);
    }
  }
  return { rise, gable: sloped || !!o.surface };
}

/** Distance from each cell's middle to the edge of the footprint, going by the cells alone. */
function cellDistance(inside: Uint8Array, bw: number, bh: number, out: Float32Array) {
  const FAR = 1e6;
  const D = Math.SQRT2;
  for (let c = 0; c < inside.length; c++) out[c] = inside[c] ? FAR : 0;
  const at = (x: number, z: number) => (x < 0 || z < 0 || x >= bw || z >= bh ? 0 : out[z * bw + x]);
  for (let z = 0; z < bh; z++) {
    for (let x = 0; x < bw; x++) {
      const c = z * bw + x;
      if (!inside[c]) continue;
      out[c] = Math.min(out[c], at(x - 1, z) + 1, at(x, z - 1) + 1, at(x - 1, z - 1) + D, at(x + 1, z - 1) + D);
    }
  }
  for (let z = bh - 1; z >= 0; z--) {
    for (let x = bw - 1; x >= 0; x--) {
      const c = z * bw + x;
      if (!inside[c]) continue;
      out[c] = Math.min(out[c], at(x + 1, z) + 1, at(x, z + 1) + 1, at(x + 1, z + 1) + D, at(x - 1, z + 1) + D);
    }
  }
  // From the middle of the nearest cell outside to the wall between is half a cell.
  for (let c = 0; c < inside.length; c++) if (inside[c]) out[c] -= 0.5;
}

/** How far each cell is from the edge of the footprint towards west, east, north and south, going by the cells alone. */
function cellRuns(inside: Uint8Array, bw: number, bh: number, west: Float32Array, east: Float32Array, north: Float32Array, south: Float32Array) {
  for (let z = 0; z < bh; z++) {
    for (let x = 0; x < bw; x++) {
      const c = z * bw + x;
      if (inside[c]) west[c] = x > 0 && inside[c - 1] ? west[c - 1] + 1 : 0.5;
    }
    for (let x = bw - 1; x >= 0; x--) {
      const c = z * bw + x;
      if (inside[c]) east[c] = x < bw - 1 && inside[c + 1] ? east[c + 1] + 1 : 0.5;
    }
  }
  for (let x = 0; x < bw; x++) {
    for (let z = 0; z < bh; z++) {
      const c = z * bw + x;
      if (inside[c]) north[c] = z > 0 && inside[c - bw] ? north[c - bw] + 1 : 0.5;
    }
    for (let z = bh - 1; z >= 0; z--) {
      const c = z * bw + x;
      if (inside[c]) south[c] = z < bh - 1 && inside[c + bw] ? south[c + bw] + 1 : 0.5;
    }
  }
}

/**
 * Tell every wall cell where along its facade it stands, so that windows keep
 * an even rhythm on walls at any angle instead of following the grid, and
 * leave corners and walls that face the building next door without windows.
 */
function markFacades(m: WorldModel, tag: number, plot: Plot, outline: Outline | null, sameBuilding: (tag: number) => boolean) {
  const { w, h, bld, wallU } = m;
  const { x0, x1, z0, z1 } = plot;
  // A wall towards another building is blank; one that rises above a lower part of the same building has windows.
  const other = (x: number, z: number) => x >= 0 && z >= 0 && x < w && z < h && bld[z * w + x] !== 0 && !sameBuilding(bld[z * w + x]);
  for (let z = z0; z <= z1; z++) {
    for (let x = x0; x <= x1; x++) {
      const i = z * w + x;
      if (bld[i] !== tag) continue;
      const west = x === 0 || bld[i - 1] !== tag;
      const east = x === w - 1 || bld[i + 1] !== tag;
      const north = z === 0 || bld[i - w] !== tag;
      const south = z === h - 1 || bld[i + w] !== tag;
      if (!west && !east && !north && !south) {
        wallU[i] = 0;
        continue;
      }
      if (!outline) {
        const corner = (west || east) && (north || south);
        const shut = (west && other(x - 1, z)) || (east && other(x + 1, z)) || (north && other(x, z - 1)) || (south && other(x, z + 1));
        wallU[i] = corner || shut ? NO_WINDOW : north || south ? x : z;
        continue;
      }
      const px = x + 0.5;
      const pz = z + 0.5;
      let best = -1;
      let nearest = Infinity;
      const seg = outline.seg;
      for (let e = 0; e < outline.count; e++) {
        const ax = seg[e * 4];
        const az = seg[e * 4 + 1];
        const ex = seg[e * 4 + 2] - ax;
        const ez = seg[e * 4 + 3] - az;
        let t = ((px - ax) * ex + (pz - az) * ez) / (ex * ex + ez * ez);
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const d = Math.hypot(px - ax - ex * t, pz - az - ez * t);
        if (d < nearest) {
          nearest = d;
          best = e;
        }
      }
      if (best < 0) {
        wallU[i] = NO_WINDOW;
        continue;
      }
      const ax = seg[best * 4];
      const az = seg[best * 4 + 1];
      const ex = seg[best * 4 + 2] - ax;
      const ez = seg[best * 4 + 3] - az;
      const len = Math.hypot(ex, ez);
      const along = ((px - ax) * ex + (pz - az) * ez) / len;
      const run = outline.runLength[best];
      // Position within the whole straight stretch of wall, from its middle.
      const u = outline.runStart[best] + along - run / 2;
      // The cell just outside the wall here.
      let nx = -ez / len;
      let nz = ex / len;
      const ox = Math.floor(px + nx);
      const oz = Math.floor(pz + nz);
      if (ox >= 0 && oz >= 0 && ox < w && oz < h && bld[oz * w + ox] === tag) {
        nx = -nx;
        nz = -nz;
      }
      const shut = other(Math.floor(px + nx), Math.floor(pz + nz));
      wallU[i] = shut || run < 2.5 || Math.abs(u) > run / 2 - 0.75 ? NO_WINDOW : Math.round(u);
    }
  }
}

/** Level above the eaves and shape of the roof block over a cell of a pitched building. */
export function roofAt(m: WorldModel, i: number): { level: number; shape: number } {
  return { level: m.roofH[i] & ROOF_LEVEL_MASK, shape: m.roofH[i] >> ROOF_SHAPE_SHIFT };
}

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

  // A part that hangs in the air starts at its own floor.
  let from = base + 1;
  if (m.bldFloor.size > 0) {
    const floor = m.bldFloor.get(i);
    if (floor !== undefined) {
      from = Math.max(from, floor);
      if (!isWall && from <= top) put(from, wall);
    }
  }

  const level = pitched ? m.roofH[i] & ROOF_LEVEL_MASK : 0;
  const roofY = top + 1 + level;
  // Under a measured roof the walls and floors go as high as the roof is over each cell: a tower on a low hall keeps its windows.
  const wallTop = (styleBits & MEASURED_FLAG) !== 0 ? top + level : top;
  const roofBlock = () => {
    const shape = m.roofH[i] >> ROOF_SHAPE_SHIFT;
    const set = ROOF_BY_BLOCK.get(roof);
    return !set || shape === ROOF_SHAPE.BLOCK ? roof : shape === ROOF_SHAPE.SLAB ? set.slab : set.stairs[shape - 1];
  };

  if (style === STYLE.CANOPY) {
    if (corner || (isWall && (x + z) % 5 === 0)) for (let y = from; y < top; y++) put(y, wall);
    if (!pitched) {
      put(top, roof);
      return top;
    }
  } else if (isWall) {
    const glass = m.bGlass[b];
    const plinth = m.bPlinth[b];
    const foot = m.bFoot[b];
    const storeys = wallTop - base;
    const u = m.wallU[i];
    const blank = u === NO_WINDOW;
    const join = m.wallJoin[i];
    const shop = (join & SHOP_FRONT) !== 0;
    // Panes rather than blocks of glass: they sit back in the wall, which gives a front its depth.
    const paned = style === STYLE.CURTAIN || style === STYLE.GLASS ? glass : (B.PANE_OF.get(glass)?.[join & 15] ?? glass);
    for (let y = from; y <= wallTop; y++) {
      const k = y - base;
      let window = false;
      if (style === STYLE.GLASS) {
        window = !blank && k > 1 && u % 4 !== 0;
      } else if (!blank && k < storeys) {
        switch (style) {
          case STYLE.HOUSE:
            // In pairs, with a pier between: the middle of the front stays free for the door.
            window = k % 3 === 2 && u % 3 !== 0;
            break;
          case STYLE.OFFICE:
            // Two rows of glass to a storey, the band between them where the floor is.
            window = k % 3 !== 0 && k > 1 && u % 3 !== 0;
            break;
          case STYLE.COMPACT:
            window = k % 2 === 0 && u % 2 === 0;
            break;
          case STYLE.CURTAIN:
            window = k % 4 !== 0 && u % 5 !== 0;
            break;
          case STYLE.GOTHIC:
            // Tall narrow lights, one above the other, with piers between.
            window = u % 3 === 0 && k >= 3 && k <= storeys - 2 && (k - 3) % 9 < 7;
            break;
          case STYLE.HALL:
            window = u % 4 !== 0 && k >= 2 && k <= Math.min(storeys - 2, 9);
            break;
        }
      }
      // A shop front is glass from the pavement up, under a band for its name.
      if (shop && k <= 2 && storeys >= 3) put(y, B.PANE_OF.get(B.GLASS)![join & 15]);
      else put(y, window ? paned : k === 1 && foot !== 0 ? foot : k <= 3 && plinth !== 0 ? plinth : wall);
    }
  }

  if (!isWall && m.scale === 1 && (style === STYLE.HOUSE || style === STYLE.OFFICE || style === STYLE.CURTAIN)) {
    // Floors inside, level with the bands of wall between the rows of windows.
    const floor = style === STYLE.HOUSE ? B.OAK_PLANKS : B.SMOOTH_STONE;
    const storeys = wallTop - base;
    for (let y = from + 1; y <= wallTop; y++) {
      const k = y - base;
      const slab = style === STYLE.CURTAIN ? k % 4 === 0 : k % 3 === 0;
      // Where the stairs come up, the floor is open; the attic has no stairs and is closed.
      if (slab && (k < storeys || (pitched && k === storeys)) && !(k < storeys && (m.wallJoin[i] & STAIR_OPEN) !== 0)) put(y, floor);
    }
  }

  if (pitched) {
    if (isWall && style !== STYLE.CANOPY) {
      // Gable ends: the wall carries on up to the underside of the roof.
      const filling = (styleBits & GABLE_FLAG) !== 0 ? wall : roof;
      for (let fill = wallTop + 1; fill < roofY; fill++) put(fill, filling);
    } else if (level > 0) {
      // Where the roof drops by more than its own thickness to the next cell, close the gap.
      // A slab only reaches half way up its level, so the filling starts beside it, not above it.
      let from = level;
      for (const j of [i - 1, i + 1, i - w, i + w]) {
        if (bld[j] !== tag) continue;
        const lower = m.roofH[j] & ROOF_LEVEL_MASK;
        if (lower >= level) continue;
        const start = m.roofH[j] >> ROOF_SHAPE_SHIFT === ROOF_SHAPE.SLAB ? lower : lower + 1;
        if (start < from) from = start;
      }
      if (isWall && level > 2) from = Math.min(from, level - 2);
      // A measured roof that drops by storeys is two buildings' worth of walls, not one tall roof.
      const stepped = (styleBits & MEASURED_FLAG) !== 0 && level - from > 3;
      for (let fill = top + 1 + from; fill < roofY; fill++) put(fill, stepped ? wall : roof);
    }
    put(roofY, roofBlock());
    return roofY;
  }
  if (isWall) {
    // A one-block parapet around flat roofs, where the building is tall enough to carry it.
    if (top - base >= 3 && style !== STYLE.GLASS) {
      put(top + 1, wall);
      return top + 1;
    }
    return top;
  }
  put(top, roof);
  return top;
}

/**
 * A door for every building: where an entrance is mapped, there; otherwise in
 * the wall nearest a street, as near the middle of that wall as the street
 * allows. Doors stand at ground level, so a wall that meets the ground a step
 * or more off is passed over.
 */
export function placeDoors(m: WorldModel, entrances: { x: number; z: number }[] = []) {
  if (m.scale !== 1 || m.bBase.length === 0) return;
  const { w, h, n, bld, surf, ground, waterTop } = m;

  // How far every open cell is from a street or path, walking round houses and water.
  const FAR = 200;
  const reach = new Uint8Array(n).fill(FAR);
  const queue = new Int32Array(n);
  let tail = 0;
  for (let i = 0; i < n; i++) {
    const cls = surf[i];
    if (bld[i] === 0 && (cls === S.ROAD || cls === S.PAVING || cls === S.PATH || cls === S.TRACK)) {
      reach[i] = 0;
      queue[tail++] = i;
    }
  }
  for (let head = 0; head < tail; head++) {
    const i = queue[head];
    const d = reach[i] + 1;
    if (d >= FAR) continue;
    const x = i % w;
    const step = (j: number) => {
      if (reach[j] <= d || bld[j] !== 0 || waterTop[j] !== NO_WATER) return;
      reach[j] = d;
      queue[tail++] = j;
    };
    if (x > 0) step(i - 1);
    if (x < w - 1) step(i + 1);
    if (i >= w) step(i - w);
    if (i < n - w) step(i + w);
  }

  const SIDES: [number, number, number][] = [
    [0, -1, 2],
    [1, 0, 3],
    [0, 1, 0],
    [-1, 0, 1],
  ];
  /** The way out of a wall cell with the shortest walk to a street: [score, facing of the door], or null if it has none. */
  const wayOut = (i: number): [number, number] | null => {
    const tag = bld[i];
    if (tag === 0 || m.bldFloor.has(i)) return null;
    const b = tag - 1;
    const style = m.bStyle[b] & 15;
    if (style === STYLE.CANOPY || m.bTop[b] - m.bBase[b] < 3) return null;
    const x = i % w;
    const z = (i / w) | 0;
    let best: [number, number] | null = null;
    for (const [dx, dz, facing] of SIDES) {
      const ox = x + dx;
      const oz = z + dz;
      if (ox < 0 || oz < 0 || ox >= w || oz >= h) continue;
      const o = oz * w + ox;
      if (bld[o] !== 0 || waterTop[o] !== NO_WATER || Math.abs(ground[o] - m.bBase[b]) > 1) continue;
      const u = m.wallU[i];
      const score = reach[o] + (u === NO_WINDOW ? 25 : Math.abs(u) * 0.7);
      if (!best || score < best[0]) best = [score, facing];
    }
    return best;
  };
  /** Left of the way a door faces, as a step in cells: where its hinge is. */
  const LEFT: [number, number][] = [
    [-1, 0],
    [0, -1],
    [1, 0],
    [0, 1],
  ];
  const hang = (i: number, facing: number) => {
    const b = bld[i] - 1;
    const kind = B.DOORS[hash2(b, m.bGroup[b], 9) % B.DOORS.length];
    const x = i % w;
    const z = (i / w) | 0;
    const base = m.bBase[b];
    m.doors.set(i, facing);
    // Large buildings have double doors: a second leaf in the wall cell beside the first.
    const grand = ['religious', 'civic', 'station', 'monument', 'commercial'].includes(m.bKind[b]) || m.bTop[b] - base >= 12;
    let pair = -1;
    let pairSide = 0;
    if (grand) {
      for (const step of [1, -1]) {
        const nx = x + LEFT[facing][0] * step;
        const nz = z + LEFT[facing][1] * step;
        if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
        const j = nz * w + nx;
        const out = bld[j] === bld[i] ? wayOut(j) : null;
        if (out && out[1] === facing) {
          pair = j;
          pairSide = step;
          break;
        }
      }
    }
    // Seen from outside, the hinges of a pair are on the outer edges.
    const single = pair < 0;
    m.setVoxel(x, base + 1, z, (single || pairSide < 0 ? kind.lower : kind.lowerRight)[facing]);
    m.setVoxel(x, base + 2, z, (single || pairSide < 0 ? kind.upper : kind.upperRight)[facing]);
    if (pair >= 0) {
      m.doors.set(pair, facing);
      m.setVoxel(pair % w, base + 1, (pair / w) | 0, (pairSide < 0 ? kind.lowerRight : kind.lower)[facing]);
      m.setVoxel(pair % w, base + 2, (pair / w) | 0, (pairSide < 0 ? kind.upperRight : kind.upper)[facing]);
    }
    if (m.bKind[b] === 'religious' && m.bTop[b] - base >= 13) {
      // Over a church door: a light above the leaves, and higher up a round window.
      const glass = m.bGlass[b];
      const cx = pair >= 0 ? (x + (pair % w)) / 2 : x;
      const cz = pair >= 0 ? (z + ((pair / w) | 0)) / 2 : z;
      for (let along = -3; along <= 3; along++) {
        for (let up = 3; up <= 11; up++) {
          const px = Math.round(cx + LEFT[facing][0] * along - (pair >= 0 ? 0.01 : 0));
          const pz = Math.round(cz + LEFT[facing][1] * along - (pair >= 0 ? 0.01 : 0));
          if (px < 0 || pz < 0 || px >= w || pz >= h || bld[pz * w + px] !== bld[i] || (m.wallJoin[pz * w + px] & WALL) === 0) continue;
          const offset = LEFT[facing][0] !== 0 ? px - cx : pz - cz;
          const rose = offset * offset + (up - 8.5) * (up - 8.5) <= 6.5;
          const fan = up === 3 && Math.abs(offset) <= 0.6;
          if (rose || fan) m.setVoxel(px, base + up, pz, glass);
        }
      }
    }
  };

  const served = new Set<number>();
  for (const e of entrances) {
    // The nearest wall cell with a way out, within two cells of the mapped spot.
    let at = -1;
    let facing = 0;
    let nearest = Infinity;
    const ex = Math.floor(e.x);
    const ez = Math.floor(e.z);
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const x = ex + dx;
        const z = ez + dz;
        if (x < 0 || z < 0 || x >= w || z >= h) continue;
        const out = wayOut(z * w + x);
        if (!out) continue;
        const d = (x + 0.5 - e.x) ** 2 + (z + 0.5 - e.z) ** 2;
        if (d < nearest) {
          nearest = d;
          at = z * w + x;
          facing = out[1];
        }
      }
    }
    if (at < 0) continue;
    hang(at, facing);
    served.add(m.bGroup[bld[at] - 1]);
  }

  const front = new Map<number, [number, number, number]>();
  for (let i = 0; i < n; i++) {
    if (bld[i] === 0) continue;
    const group = m.bGroup[bld[i] - 1];
    if (served.has(group)) continue;
    const out = wayOut(i);
    if (!out) continue;
    const known = front.get(group);
    if (!known || out[0] < known[0]) front.set(group, [out[0], i, out[1]]);
  }
  for (const [, i, facing] of front.values()) hang(i, facing);
}

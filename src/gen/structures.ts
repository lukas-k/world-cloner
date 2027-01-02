// Things built on top of the terrain other than buildings: bridges, rails, piers.
import * as B from './blocks';
import { type BarrierFeature, type BridgeStructure, type LineFeature, PAVED, S } from './features';
import { roadBlock } from './materials';
import { NO_WATER, type WorldModel } from './model';
import { drawLine, fillPolygon, hash2 } from './raster';

function deckBlock(cls: number, paved: number, x: number, z: number): number {
  if (cls === S.ROAD || cls === S.PAVING) return roadBlock(paved, x, z);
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
 *
 * The deck gets parapets along its edges and, if it is long, piers below. A
 * bridge mapped as an arch, a truss, a suspension or a cable-stayed bridge is
 * built as one. `outlines` are the mapped outlines of whole bridges: what
 * they enclose between the carriageways and tracks is deck too.
 */
export function buildBridges(m: WorldModel, bridges: LineFeature[], outlines: { rings: Float32Array[]; structure?: BridgeStructure }[] = []) {
  if (bridges.length === 0) return;
  const { w, h, surf, ground, waterTop, bld } = m;

  // Footprint: grid cell -> slot in the lists below.
  const slot = new Map<number, number>();
  const cellOf: number[] = [];
  const clsOf: number[] = [];
  const pavedOf: number[] = [];
  const builtOf: (BridgeStructure | undefined)[] = [];
  /** The piece covering a cell, -1 when several do, FILL for deck between the pieces. */
  const pieceOf: number[] = [];
  const FILL = -2;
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
        pavedOf.push(b.variant);
        builtOf.push(b.structure);
        pieceOf.push(j);
      } else if (pieceOf[k] !== j) {
        pieceOf[k] = -1;
      }
    });
  }
  for (const outline of outlines) {
    const between: number[] = [];
    const carrying: number[] = [];
    fillPolygon(outline.rings, w, h, (x0, x1, z) => {
      for (let x = x0; x <= x1; x++) {
        const k = slot.get(z * w + x);
        if (k === undefined) between.push(z * w + x);
        else carrying.push(k);
      }
    });
    // An outline with no way on it is a bridge this map does not otherwise know: leave it.
    if (carrying.length === 0) continue;
    // How the bridge is built is often said on its outline rather than on each way across it.
    if (outline.structure) for (const k of carrying) builtOf[k] ??= outline.structure;
    for (const i of between) {
      slot.set(i, cellOf.length);
      cellOf.push(i);
      clsOf.push(S.YARD);
      pavedOf.push(0);
      builtOf.push(outline.structure);
      pieceOf.push(FILL);
    }
  }
  const count = cellOf.length;
  if (count === 0) return;

  const surfaceY = (i: number) => (waterTop[i] !== NO_WATER ? waterTop[i] + 2 : ground[i]);
  const otherPieceAt = (px: number, pz: number, j: number) => {
    const x = Math.floor(px);
    const z = Math.floor(pz);
    if (x < 0 || z < 0 || x >= w || z >= h) return false;
    const k = slot.get(z * w + x);
    return k !== undefined && pieceOf[k] !== j && pieceOf[k] !== FILL;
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

  // Spread each anchor's height over the cells it reaches. The first anchor to
  // reach a cell also names the bridge the cell belongs to, and measures how
  // far along that bridge the cell lies.
  const exact = new Int16Array(count).fill(NO_WATER);
  const weight = new Float64Array(count);
  const weighted = new Float64Array(count);
  const seen = new Int32Array(count).fill(-1);
  const dist = new Int32Array(count);
  const queue = new Int32Array(count);
  const bridgeOf = new Int32Array(count).fill(-1);
  const along = new Float32Array(count);
  const lengths: number[] = [];
  let round = 0;
  for (const [start, y] of anchors) {
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    seen[start] = round;
    dist[start] = 0;
    const ax = cellOf[start] % w;
    const az = (cellOf[start] / w) | 0;
    let longest = 0;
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
      if (bridgeOf[k] === -1) {
        bridgeOf[k] = round;
        along[k] = Math.hypot(x - ax, z - az);
        if (along[k] > longest) longest = along[k];
      }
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
    lengths.push(longest);
    round++;
  }

  const deck = new Int16Array(count).fill(NO_WATER);
  /** Per bridge: how it is built (by vote of its cells) and the most air under its deck. */
  const votes: Map<BridgeStructure, number>[] = lengths.map(() => new Map());
  const clearance: number[] = lengths.map(() => 0);
  for (let k = 0; k < count; k++) {
    const i = cellOf[k];
    if (bld[i] !== 0) continue;
    let y = exact[k] !== NO_WATER ? exact[k] : weight[k] > 0 ? Math.round(weighted[k] / weight[k]) : surfaceY(i);
    if (waterTop[i] !== NO_WATER) {
      y = Math.max(y, waterTop[i] + 2);
    } else if (ground[i] >= y - 1) {
      if (pieceOf[k] !== FILL) {
        surf[i] = clsOf[k];
        m.variant[i] = pavedOf[k];
        m.decor[i] = 0;
      }
      continue;
    }
    deck[k] = y;
    const c = bridgeOf[k];
    if (c >= 0) {
      const built = builtOf[k];
      if (built) votes[c].set(built, (votes[c].get(built) ?? 0) + 1);
      const below = y - (waterTop[i] !== NO_WATER ? waterTop[i] : ground[i]);
      if (below > clearance[c]) clearance[c] = below;
    }
  }
  const built: (BridgeStructure | undefined)[] = votes.map((v) => [...v.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]);

  const deckAt = (x: number, z: number): number => {
    if (x < 0 || z < 0 || x >= w || z >= h) return NO_WATER;
    const k = slot.get(z * w + x);
    return k === undefined ? NO_WATER : deck[k];
  };
  // Off the map the bridge carries on, so the edge of the map is not an edge of the deck.
  const open = (x: number, z: number) => x >= 0 && z >= 0 && x < w && z < h && !slot.has(z * w + x);
  const STEEL = B.LIGHT_GRAY_CONCRETE;

  for (let k = 0; k < count; k++) {
    const y = deck[k];
    if (y === NO_WATER) continue;
    const i = cellOf[k];
    const x = i % w;
    const z = (i / w) | 0;
    const c = bridgeOf[k];
    const length = c >= 0 ? lengths[c] : 0;
    const kind = c >= 0 ? built[c] : undefined;
    const floor = ground[i];
    m.setVoxel(x, y, z, deckBlock(clsOf[k], pavedOf[k], x, z));
    // A long deck is two blocks deep.
    const wooden = clsOf[k] === S.PATH || clsOf[k] === S.TRACK;
    const thick = !wooden && length >= 24 && y - 1 > floor && (waterTop[i] === NO_WATER || y - 1 > waterTop[i]);
    if (thick) m.setVoxel(x, y - 1, z, B.STONE_BRICKS);
    const edge = open(x - 1, z) || open(x + 1, z) || open(x, z - 1) || open(x, z + 1);

    if (edge) {
      // Parapets and railings, joined along the edge.
      const rail = wooden ? B.OAK_FENCE : kind || length >= 80 ? B.IRON_BARS : B.STONE_BRICK_WALL;
      const joins = (dx: number, dz: number) => {
        const other = deckAt(x + dx, z + dz);
        if (other === NO_WATER || Math.abs(other - y) > 1) return false;
        const nx = x + dx;
        const nz = z + dz;
        return open(nx - 1, nz) || open(nx + 1, nz) || open(nx, nz - 1) || open(nx, nz + 1);
      };
      m.setVoxel(x, y + 1, z, rail[(joins(0, -1) ? 1 : 0) | (joins(1, 0) ? 2 : 0) | (joins(0, 1) ? 4 : 0) | (joins(-1, 0) ? 8 : 0)]);
    }
    if (c < 0 || length < 30) continue;
    const a = along[k];
    const pier = (from: number) => {
      for (let py = floor + 1; py < from; py++) m.setVoxel(x, py, z, wooden ? B.OAK_LOG : B.STONE_BRICKS);
    };

    if ((kind === 'suspension' || kind === 'cable-stayed') && length >= 60) {
      // Towers that carry the deck on cables.
      const towers = kind === 'suspension' ? (length >= 150 ? [0.27, 0.73] : [0.2, 0.8]) : length >= 200 ? [0.3, 0.7] : [0.5];
      const span = towers.length === 2 ? (towers[1] - towers[0]) * length : length / 2;
      const height = Math.max(10, Math.round(span * 0.11));
      const stone = kind === 'suspension' ? B.STONE_BRICKS : STEEL;
      let atTower = false;
      for (const t of towers) {
        if (Math.abs(a - t * length) >= 1.5) continue;
        atTower = true;
        pier(y - (thick ? 1 : 0));
        if (edge) {
          for (let py = y + 1; py <= y + height; py++) m.setVoxel(x, py, z, stone);
        } else {
          // Beams from leg to leg, above the traffic.
          const mid = y + Math.max(6, Math.round(height * 0.55));
          m.setVoxel(x, mid, z, stone);
          m.setVoxel(x, y + height, z, stone);
          m.setVoxel(x, y + height - 1, z, stone);
        }
      }
      if (edge && !atTower) {
        let cable: number;
        const first = towers[0] * length;
        const last = towers[towers.length - 1] * length;
        if (a < first) cable = (height * a) / first;
        else if (a > last) cable = (height * (length - a)) / Math.max(1, length - last);
        else if (kind === 'suspension') cable = 2 + (height - 2) * ((2 * (a - first)) / Math.max(1, last - first) - 1) ** 2;
        else cable = height * Math.abs((2 * (a - first)) / Math.max(1, last - first) - 1);
        const top = y + 1 + Math.round(cable);
        if (top > y + 2) {
          m.setVoxel(x, top, z, STEEL);
          if (Math.floor(a) % 5 === 0) for (let py = y + 2; py < top; py++) m.setVoxel(x, py, z, B.IRON_BARS[0]);
        }
      }
      continue;
    }

    // Piers at even distances, as wide as the deck. An arch over a low deck
    // spans far more than a row of beams does, or than arches under a high one.
    const through = kind === 'arch' && clearance[c] < 14;
    const spans = through ? Math.max(1, Math.round(length / 110)) : Math.max(2, Math.round(length / 32));
    const span = length / spans;
    const nearest = Math.round(a / span);
    const atPier = nearest >= 1 && nearest <= spans - 1 && Math.abs(a - nearest * span) < (through ? 2 : 1) && y - floor >= 3;
    if (atPier) pier(y - (thick ? 1 : 0));
    const phase = a / span - Math.floor(a / span);
    const bow = 1 - (2 * phase - 1) ** 2; // 0 at the piers, 1 in the middle of a span

    if (through) {
      // Low over the water: the arches stand above the deck, which hangs from them.
      if (edge) {
        const rise = Math.max(4, Math.round(span * 0.18));
        const top = y + 2 + Math.round(rise * bow);
        const under = y + 2 + Math.floor(rise * (1 - (2 * Math.min(1, Math.max(0, phase + (phase < 0.5 ? -1 : 1) / span)) - 1) ** 2));
        for (let py = Math.min(top, under + 1); py <= top; py++) m.setVoxel(x, py, z, STEEL);
        if (Math.floor(a) % 6 === 0) for (let py = y + 2; py < Math.min(top, under + 1); py++) m.setVoxel(x, py, z, B.IRON_BARS[0]);
      }
    } else if (kind === 'arch') {
      // Arches of stone under the deck: thick over the piers, thin at the crown.
      if (!atPier) {
        const depth = Math.min(y - 1 - floor, Math.round(span * 0.35));
        const from = y - (thick ? 2 : 1);
        for (let py = from; py > from - Math.round(depth * (1 - bow)); py--) m.setVoxel(x, py, z, B.STONE_BRICKS);
      }
    } else if (kind === 'truss' && edge) {
      // A box of girders along both sides.
      m.setVoxel(x, y + 6, z, STEEL);
      if (Math.floor(a) % 4 === 0) for (let py = y + 2; py < y + 6; py++) m.setVoxel(x, py, z, B.IRON_BARS[0]);
    }
  }

  const railed = new Uint8Array(count);
  for (const b of bridges) {
    if (b.cls !== S.RAIL || m.scale > 2) continue;
    walk(b.pts, w, h, (x, z, _along, eastWest) => {
      const k = slot.get(z * w + x);
      if (k === undefined || deck[k] === NO_WATER || clsOf[k] !== S.RAIL || railed[k]) return;
      railed[k] = 1;
      m.setVoxel(x, deck[k] + 1, z, eastWest ? B.RAIL_EW : B.RAIL_NS);
    });
  }
}

/** Street lamps and benches where they are mapped; lamps along built-up streets where none are. */
export function placeStreetFurniture(m: WorldModel, lines: LineFeature[], lamps: { x: number; z: number }[], benches: { x: number; z: number; facing?: number }[]) {
  if (m.scale !== 1) return;
  const { w, h, surf, ground, decor, bld, waterTop, variant } = m;
  const usable = (x: number, z: number) => {
    if (x < 0 || z < 0 || x >= w || z >= h) return false;
    const i = z * w + x;
    const cls = surf[i];
    return bld[i] === 0 && waterTop[i] === NO_WATER && cls !== S.ROAD && cls !== S.RAIL && cls !== S.SEA && cls !== S.WATER && !isBarrier(decor[i]) && decor[i] !== B.STONE_BRICKS;
  };
  const lamp = (px: number, pz: number) => {
    let x = Math.floor(px);
    let z = Math.floor(pz);
    if (!usable(x, z)) {
      // Mapped in the road, as many are: stand it beside it.
      let found = false;
      for (let r = 1; r <= 7 && !found; r++) {
        for (let dz = -r; dz <= r && !found; dz++) {
          for (let dx = -r; dx <= r && !found; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dz)) === r && usable(x + dx, z + dz)) {
              x += dx;
              z += dz;
              found = true;
            }
          }
        }
      }
      if (!found) return;
    }
    const i = z * w + x;
    decor[i] = B.IRON_BARS[0];
    m.setVoxel(x, ground[i] + 2, z, B.IRON_BARS[0]);
    m.setVoxel(x, ground[i] + 3, z, B.IRON_BARS[0]);
    m.setVoxel(x, ground[i] + 4, z, B.LANTERN);
  };

  if (lamps.length >= 3) {
    for (const l of lamps) lamp(l.x, l.z);
  } else {
    // Nobody mapped the lamps here: one every 26 m on the pavement, on alternating sides.
    for (const l of lines) {
      if (l.cls !== S.ROAD || !l.sidewalk || l.width < 4) continue;
      let next = 13;
      let travelled = 0;
      let side = 1;
      const p = l.pts;
      for (let k = 0; k + 3 < p.length; k += 2) {
        const dx = p[k + 2] - p[k];
        const dz = p[k + 3] - p[k + 1];
        const len = Math.hypot(dx, dz);
        for (; next <= travelled + len; next += 26) {
          const t = (next - travelled) / len;
          const x = Math.floor(p[k] + dx * t - (dz / len) * side * (l.width / 2 + 1));
          const z = Math.floor(p[k + 1] + dz * t + (dx / len) * side * (l.width / 2 + 1));
          side = -side;
          if (x < 0 || z < 0 || x >= w || z >= h) continue;
          const i = z * w + x;
          if (surf[i] === S.PAVING && variant[i] === PAVED.SIDEWALK && usable(x, z)) lamp(x + 0.5, z + 0.5);
        }
        travelled += len;
      }
    }
  }

  const seat = B.ROOF_SETS.find((set) => set.block === B.OAK_PLANKS)!.stairs;
  for (const b of benches) {
    const x = Math.floor(b.x);
    const z = Math.floor(b.z);
    if (!usable(x, z)) continue;
    // The back of the seat is behind whoever sits on it.
    const turn = b.facing === undefined ? hash2(x, z, 61) % 4 : Math.round(((b.facing + 180) % 360) / 90) % 4;
    decor[z * w + x] = seat[turn];
  }
}

/**
 * Rails down the middle of every stretch of track bed, laid so that a cart can
 * ride them: each piece shaped to its neighbours round bends and up slopes,
 * and a driven piece every so often to keep the cart going.
 */
export function layRails(m: WorldModel, lines: LineFeature[]) {
  if (m.scale > 2) return;
  const { w, h, surf, ground, decor, bld } = m;
  const NAME = ['north', 'east', 'south', 'west'];
  const STEP: [number, number][] = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ];
  for (const l of lines) {
    if (l.cls !== S.RAIL) continue;
    const path: number[] = [];
    walkJoined(l.pts, w, h, (x, z) => {
      const i = z * w + x;
      if (path[path.length - 1] !== i && surf[i] === S.RAIL && bld[i] === 0) path.push(i);
    });
    for (let k = 0; k < path.length; k++) {
      const i = path[k];
      /** The side on which the piece before or after lies, or -1 if the track breaks there. */
      const towards = (j: number | undefined) => (j === undefined ? -1 : STEP.findIndex(([dx, dz]) => j === i + dz * w + dx));
      const back = towards(path[k - 1]);
      const on = towards(path[k + 1]);
      let shape: string;
      if (on >= 0 && ground[path[k + 1]] === ground[i] + 1) shape = `ascending_${NAME[on]}`;
      else if (back >= 0 && ground[path[k - 1]] === ground[i] + 1) shape = `ascending_${NAME[back]}`;
      else if (back >= 0 && on >= 0 && (back + 2) % 4 !== on) {
        // A bend joins two sides that are not opposite; it is named south or north first, then east or west.
        const sides = [back, on];
        shape = `${sides.includes(0) ? 'north' : 'south'}_${sides.includes(1) ? 'east' : 'west'}`;
      } else {
        const side = on >= 0 ? on : back;
        shape = side === 1 || side === 3 ? 'east_west' : 'north_south';
      }
      const driven = k % 26 === 13 && (shape === 'east_west' || shape === 'north_south');
      decor[i] = driven ? B.POWERED_RAILS[shape] : (B.RAILS[shape] ?? B.RAIL_NS);
      // A driven piece needs power: a block of redstone in the bed under it.
      if (driven) m.setVoxel(i % w, ground[i], (i / w) | 0, B.REDSTONE_BLOCK);
    }
  }
}

/** A cart or two on the track at each station, ready to ride. */
export function parkCarts(m: WorldModel, stations: { x: number; z: number }[]) {
  const { w, h, ground, decor } = m;
  for (const s of stations) {
    let best = -1;
    let nearest = 18 * 18;
    for (let dz = -18; dz <= 18; dz++) {
      for (let dx = -18; dx <= 18; dx++) {
        const x = Math.floor(s.x) + dx;
        const z = Math.floor(s.z) + dz;
        if (x < 0 || z < 0 || x >= w || z >= h || dx * dx + dz * dz >= nearest) continue;
        const name = B.BLOCKS[decor[z * w + x]].name;
        if (name !== 'minecraft:rail') continue;
        nearest = dx * dx + dz * dz;
        best = z * w + x;
      }
    }
    if (best >= 0) m.addEntity('minecraft:minecart', (best % w) + 0.5, ground[best] + 1.1, ((best / w) | 0) + 0.5);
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

const HEDGE = 1;
const JOINED: Record<Exclude<BarrierFeature['kind'], 'hedge' | 'town'>, number[]> = {
  stone: B.COBBLESTONE_WALL,
  brick: B.BRICK_WALL,
  fence: B.OAK_FENCE,
  bars: B.IRON_BARS,
};
const BARRIER_BLOCKS = new Set<number>([
  B.OAK_LEAVES,
  ...B.COBBLESTONE_WALL,
  ...B.BRICK_WALL,
  ...B.OAK_FENCE,
  ...B.IRON_BARS,
  ...B.ROOF_SETS.find((set) => set.block === B.OAK_PLANKS)!.stairs,
]);

/** Whether the block standing on a column is part of a hedge, wall or fence (so nothing is planted in its place). */
export function isBarrier(block: number): boolean {
  return BARRIER_BLOCKS.has(block);
}

/**
 * Hedges, garden walls, fences and town walls, where they are mapped. They
 * stop for roads and paths, which is where the gates are.
 */
export function raiseBarriers(m: WorldModel, barriers: BarrierFeature[]) {
  if (barriers.length === 0 || m.scale > 2) return;
  const { w, h, surf, ground, decor, bld, waterTop, scale } = m;
  const clear = (i: number) => {
    const cls = surf[i];
    return bld[i] === 0 && waterTop[i] === NO_WATER && cls !== S.ROAD && cls !== S.PAVING && cls !== S.PATH && cls !== S.TRACK && cls !== S.RAIL && cls !== S.SEA && cls !== S.PIER;
  };
  /** Kind of barrier per cell, as an index into `kinds` + 2; HEDGE for hedges. */
  const kinds = Object.keys(JOINED) as (keyof typeof JOINED)[];
  const mark = new Uint8Array(m.n);

  for (const b of barriers) {
    if (b.kind === 'town') {
      // Stone, two blocks thick and several high, with battlements.
      const height = Math.max(2, Math.round((b.heightM || 6) / scale));
      drawLine(b.pts, 2, w, h, (x, z, along) => {
        const i = z * w + x;
        if (bld[i] !== 0 || waterTop[i] !== NO_WATER || surf[i] === S.ROAD || surf[i] === S.RAIL) return;
        surf[i] = S.YARD;
        decor[i] = B.STONE_BRICKS;
        mark[i] = 0;
        const top = ground[i] + height + (Math.floor(along) % 2 === 0 ? 1 : 0);
        for (let y = ground[i] + 2; y <= top; y++) m.setVoxel(x, y, z, B.STONE_BRICKS);
      });
      continue;
    }
    const code = b.kind === 'hedge' ? HEDGE : kinds.indexOf(b.kind) + 2;
    const tall = b.kind === 'hedge' ? b.heightM >= 1.8 * scale : b.heightM >= 2.2 * scale;
    walkJoined(b.pts, w, h, (x, z) => {
      const i = z * w + x;
      if (!clear(i) || decor[i] === B.STONE_BRICKS) return;
      mark[i] = code;
      if (b.kind === 'hedge') {
        decor[i] = B.OAK_LEAVES;
        if (tall) m.setVoxel(x, ground[i] + 2, z, B.OAK_LEAVES);
      }
    });
  }

  // Fences and walls join whatever stands beside them: more of the same, or the wall of a house.
  for (let z = 0; z < h; z++) {
    for (let x = 0; x < w; x++) {
      const i = z * w + x;
      const code = mark[i];
      if (code < 2) continue;
      const joins = (dx: number, dz: number) => {
        const nx = x + dx;
        const nz = z + dz;
        if (nx < 0 || nz < 0 || nx >= w || nz >= h) return false;
        const j = nz * w + nx;
        return (mark[j] === code && Math.abs(ground[j] - ground[i]) <= 1) || (bld[j] !== 0 && m.bBase[bld[j] - 1] <= ground[i] + 1);
      };
      const mask = (joins(0, -1) ? 1 : 0) | (joins(1, 0) ? 2 : 0) | (joins(0, 1) ? 4 : 0) | (joins(-1, 0) ? 8 : 0);
      decor[i] = JOINED[kinds[code - 2]][mask];
    }
  }
}

/** Walk a line cell by cell so that each cell shares a side with the next: fences cannot join across a corner. */
function walkJoined(pts: Float32Array, w: number, h: number, visit: (x: number, z: number) => void) {
  let lastX = NaN;
  let lastZ = NaN;
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const dx = pts[i + 2] - pts[i];
    const dz = pts[i + 3] - pts[i + 1];
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) * 2));
    for (let s = 0; s <= steps; s++) {
      const x = Math.floor(pts[i] + (dx * s) / steps);
      const z = Math.floor(pts[i + 1] + (dz * s) / steps);
      if (x === lastX && z === lastZ) continue;
      const inGrid = (cx: number, cz: number) => cx >= 0 && cz >= 0 && cx < w && cz < h;
      // Stepped diagonally: fill the corner in.
      if (!Number.isNaN(lastX) && x !== lastX && z !== lastZ && Math.abs(x - lastX) === 1 && Math.abs(z - lastZ) === 1 && inGrid(x, lastZ)) visit(x, lastZ);
      if (inGrid(x, z)) visit(x, z);
      lastX = x;
      lastZ = z;
    }
  }
}

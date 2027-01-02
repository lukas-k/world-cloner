// What makes a street a place rather than a model of one: names to read,
// things standing about, cars at the kerb, people and animals. Everything
// here is set on top of the finished ground and buildings.
//
// Text hangs in the air as display entities, which can be any size and face
// any way; so do cars and wires, which would be far too coarse in blocks.
// Names, numbers and kinds of shop come from the map and are never made up.
// Cars, people and animals are: they are what such a place has, not a record
// of it.
import * as B from './blocks';
import { STYLE } from './buildings';
import { type Features, type LineFeature, PAVED, type PoiFeature, S } from './features';
import { CROP, cropOf, fieldRoll } from './materials';
import { NO_WATER, NO_WINDOW, SHOP_FRONT, WALL, type WorldModel } from './model';
import { byte, float, int, type Nbt } from './nbt';
import { outlineOf } from './outline';
import { drawLine, fillPolygon, hash2 } from './raster';
import { isBarrier } from './structures';

/** north, east, south, west as steps in cells. */
const SIDES: [number, number][] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];
/** The way a player looks to face along (dx, dz), in the game's degrees: 0 is south, 90 west. */
const yawOf = (dx: number, dz: number) => (Math.atan2(-dx, dz) * 180) / Math.PI;

interface TextStyle {
  scale?: number;
  colour?: string;
  /** Background as 0xAARRGGBB. */
  plate?: number;
  /** Also readable from behind. */
  both?: boolean;
}

/** Hang a line of text in the world at grid position (x, z), facing along (dx, dz). */
export function label(m: WorldModel, x: number, y: number, z: number, dx: number, dz: number, text: string, style: TextStyle = {}) {
  const scale = style.scale ?? 1;
  const clean = text.replace(/[\u0000-\u001f]/g, ' ').slice(0, 60);
  const data: { [key: string]: Nbt } = {
    text: JSON.stringify({ text: clean, color: style.colour ?? 'white' }),
    billboard: 'fixed',
    alignment: 'center',
    line_width: int(400),
    background: int((style.plate ?? 0xff22262b) | 0),
    shadow: byte(0),
    see_through: byte(0),
    view_range: float(1.5),
    brightness: { sky: int(15), block: int(15) },
    transformation: {
      translation: [float(0), float(0), float(0)],
      left_rotation: [float(0), float(0), float(0), float(1)],
      scale: [float(scale), float(scale), float(scale)],
      right_rotation: [float(0), float(0), float(0), float(1)],
    },
  };
  m.addEntity('minecraft:text_display', x, y, z, data, yawOf(dx, dz));
  if (style.both) m.addEntity('minecraft:text_display', x, y, z, data, yawOf(-dx, -dz));
}

/** A block drawn at any size and angle: `size` is its width, height and length, its length running along (dx, dz). */
export function shape(
  m: WorldModel,
  x: number,
  y: number,
  z: number,
  dx: number,
  dz: number,
  block: string,
  size: [number, number, number],
  offset: [number, number, number] = [0, 0, 0],
  pitch = 0,
  reach = 1,
) {
  m.addEntity(
    'minecraft:block_display',
    x,
    y,
    z,
    {
      block_state: { Name: `minecraft:${block}` },
      view_range: float(reach),
      transformation: {
        // A block is drawn from its corner: shift it to stand centred on the spot.
        translation: [float(offset[0] - size[0] / 2), float(offset[1]), float(offset[2] - size[2] / 2)],
        left_rotation: [float(0), float(0), float(0), float(1)],
        scale: [float(size[0]), float(size[1]), float(size[2])],
        right_rotation: [float(0), float(0), float(0), float(1)],
      },
    },
    yawOf(dx, dz),
    pitch,
  );
}

const CAR_PAINT = [
  'white_concrete',
  'light_gray_concrete',
  'gray_concrete',
  'black_concrete',
  'white_concrete',
  'light_gray_concrete',
  'red_concrete',
  'blue_concrete',
  'cyan_terracotta',
  'green_terracotta',
];

/** A parked car, pointing along (dx, dz). It is drawn, not built: a player could walk through it, so unseen blocks stand in for its body. */
function car(m: WorldModel, x: number, z: number, dx: number, dz: number, seed: number): boolean {
  const { w, h, surf, ground, decor, bld } = m;
  const cells: number[] = [];
  for (const along of [-1.2, 0, 1.2]) {
    const cx = Math.floor(x + dx * along);
    const cz = Math.floor(z + dz * along);
    if (cx < 0 || cz < 0 || cx >= w || cz >= h) return false;
    const i = cz * w + cx;
    if (bld[i] !== 0 || surf[i] !== S.ROAD || (decor[i] !== 0 && !B.BLOCKS[decor[i]].name.endsWith('_slab'))) return false;
    cells.push(i);
  }
  const level = Math.max(...cells.map((i) => ground[i] + (decor[i] !== 0 ? 0.5 : 0))) + 1;
  for (const i of cells) if (decor[i] === 0) decor[i] = B.BARRIER;
  const long = 3.9 + (seed % 5) * 0.15;
  const paint = CAR_PAINT[seed % CAR_PAINT.length];
  shape(m, x, level + 0.3, z, dx, dz, paint, [1.8, 0.7, long]);
  shape(m, x, level + 1.0, z, dx, dz, 'gray_stained_glass', [1.6, 0.55, long * 0.5], [0, 0, -0.2]);
  for (const side of [-0.85, 0.85]) for (const axle of [-long * 0.3, long * 0.3]) shape(m, x, level, z, dx, dz, 'black_concrete', [0.25, 0.62, 0.62], [side, 0, axle]);
  return true;
}

export interface StreetCounts {
  signs: number;
  cars: number;
  shops: number;
  people: number;
  animals: number;
}

/**
 * Furnish the world: street furniture, names, shop fronts, cars and life.
 * `places` are shops and the like from a second source, used where the map
 * has none nearby.
 */
export function furnishStreets(m: WorldModel, f: Features, places: PoiFeature[] = []): StreetCounts {
  const counts: StreetCounts = { signs: 0, cars: 0, shops: 0, people: 0, animals: 0 };
  if (m.scale !== 1) return counts;
  const { w, h, n, surf, variant, ground, decor, bld, waterTop, look } = m;
  const inGrid = (x: number, z: number) => x >= 0 && z >= 0 && x < w && z < h;
  /** Ground a thing can stand on: not a road, a track, water or a building, and nothing there yet. */
  const clear = (x: number, z: number) => {
    if (!inGrid(x, z)) return false;
    const i = z * w + x;
    const cls = surf[i];
    const on = decor[i];
    return (
      bld[i] === 0 &&
      waterTop[i] === NO_WATER &&
      cls !== S.ROAD &&
      cls !== S.RAIL &&
      cls !== S.SEA &&
      cls !== S.WATER &&
      (on === 0 || B.BLOCKS[on].name.endsWith('_slab') || !isBarrier(on))
    );
  };
  /** The free cell nearest to a spot, within a few cells, or -1. */
  const spot = (px: number, pz: number, reach = 5): number => {
    const x0 = Math.floor(px);
    const z0 = Math.floor(pz);
    for (let r = 0; r <= reach; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) === r && clear(x0 + dx, z0 + dz)) return (z0 + dz) * w + x0 + dx;
        }
      }
    }
    return -1;
  };
  /** Stand a column of blocks on a cell; returns the height of its top. */
  const stack = (i: number, blocks: number[]): number => {
    decor[i] = blocks[0];
    for (let k = 1; k < blocks.length; k++) m.setVoxel(i % w, ground[i] + 1 + k, (i / w) | 0, blocks[k]);
    return ground[i] + blocks.length;
  };
  /** The road nearest a point: its direction, how far it is and how wide. */
  const roads = f.lines.filter((l) => l.cls === S.ROAD && l.width >= 3);
  const roadNear = (px: number, pz: number, reach: number): { dx: number; dz: number; distance: number; line: LineFeature } | null => {
    let best: { dx: number; dz: number; distance: number; line: LineFeature } | null = null;
    for (const line of roads) {
      const p = line.pts;
      for (let k = 0; k + 3 < p.length; k += 2) {
        const ex = p[k + 2] - p[k];
        const ez = p[k + 3] - p[k + 1];
        const len2 = ex * ex + ez * ez;
        if (len2 === 0) continue;
        let t = ((px - p[k]) * ex + (pz - p[k + 1]) * ez) / len2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const distance = Math.hypot(px - p[k] - ex * t, pz - p[k + 1] - ez * t);
        if (distance < (best ? best.distance : reach)) {
          const len = Math.sqrt(len2);
          best = { dx: ex / len, dz: ez / len, distance, line };
        }
      }
    }
    return best;
  };
  const bars = B.IRON_BARS[0];

  // --- Things mapped one by one ------------------------------------------------
  const postBox =
    look.name === 'central europe' || look.name === 'alpine' || look.name === 'mediterranean'
      ? B.YELLOW_CONCRETE
      : look.name === 'north america'
        ? B.BLUE_CONCRETE
        : B.RED_CONCRETE;
  const supports = new Map<string, number>();
  for (const p of f.props ?? []) {
    const i = spot(p.x, p.z, p.kind === 'pole' || p.kind === 'pylon' ? 2 : 5);
    if (i < 0) continue;
    const x = i % w;
    const z = (i / w) | 0;
    const road = roadNear(p.x, p.z, 14);
    switch (p.kind) {
      case 'hydrant':
        stack(i, [B.MANGROVE_POST]);
        break;
      case 'bin':
        stack(i, [B.CAULDRON]);
        break;
      case 'bollard':
        stack(i, [B.STONE_BRICK_WALL[0]]);
        break;
      case 'post_box':
        stack(i, [postBox]);
        break;
      case 'bike_rack': {
        const beside = clear(x + 1, z) ? i + 1 : -1;
        stack(i, [B.IRON_BARS[beside >= 0 ? 2 : 0]]);
        if (beside >= 0) stack(beside, [B.IRON_BARS[8]]);
        break;
      }
      case 'fountain': {
        stack(i, [B.STONE_BRICKS, B.WATER_CAULDRON]);
        for (const [dx, dz] of SIDES) if (clear(x + dx, z + dz)) decor[(z + dz) * w + x + dx] = B.SLAB_OF.get(B.STONE_BRICKS)!;
        break;
      }
      case 'flagpole': {
        const top = stack(i, [bars, bars, bars, bars, bars, bars, bars]);
        const cloth = ['white_wool', 'red_wool', 'blue_wool', 'yellow_wool'][hash2(x, z, 70) % 4];
        shape(m, x + 0.5, top - 1.1, z + 0.5, 1, 0, cloth, [0.06, 1, 1.6], [0, 0, 0.85]);
        break;
      }
      case 'bus_stop': {
        const top = stack(i, [bars, bars, bars]);
        const along = road ?? { dx: 1, dz: 0 };
        label(m, x + 0.5, top + 0.1, z + 0.5, -along.dz, along.dx, p.name ? `H  ${p.name}` : 'H', { plate: 0xfff2c200, colour: 'black', both: true, scale: 1.2 });
        counts.signs++;
        // A seat beside the post, facing the road.
        const bx = x + Math.round(along.dx * 2);
        const bz = z + Math.round(along.dz * 2);
        if (clear(bx, bz) && road) {
          const toRoad = Math.abs(along.dz) > Math.abs(along.dx) ? (road.line.pts[0] > bx ? 1 : 3) : road.line.pts[1] > bz ? 2 : 0;
          decor[bz * w + bx] = B.ROOF_SET_OF.get(B.OAK_PLANKS)!.stairs[(toRoad + 2) % 4];
        }
        break;
      }
      case 'signal': {
        const top = stack(i, [bars, bars, bars, B.BLACK_CONCRETE]);
        const along = road ?? { dx: 1, dz: 0 };
        // Three lamps on the faces that look up and down the road.
        for (const way of [1, -1]) {
          [
            ['red', 0.62],
            ['yellow', 0.34],
            ['green', 0.06],
          ].forEach(([colour, up]) =>
            label(m, x + 0.5 + along.dx * 0.51 * way, top + (up as number), z + 0.5 + along.dz * 0.51 * way, along.dx * way, along.dz * way, '\u25cf', {
              colour: colour as string,
              plate: 0,
              scale: 1.1,
            }),
          );
        }
        break;
      }
      case 'pole':
      case 'pylon': {
        const tall = p.kind === 'pylon' ? 22 : 8;
        const post = p.kind === 'pylon' ? bars : B.SPRUCE_POST;
        const top = stack(i, new Array<number>(tall).fill(post));
        if (p.kind === 'pylon') {
          // Cross-arms at three heights, along whatever line the wires do not run.
          for (const up of [0, -4, -8]) for (const reach of [-2, -1, 1, 2]) if (Math.abs(reach) <= 2 + up / 8) m.setVoxel(x + reach, top + up, z, B.IRON_BARS[10]);
        }
        supports.set(`${Math.round(p.x * 2)},${Math.round(p.z * 2)}`, top);
        break;
      }
      case 'station':
        if (p.name) {
          const top = stack(i, [bars, bars, bars]);
          label(m, x + 0.5, top + 0.15, z + 0.5, 0, 1, p.name, { plate: 0xff10306b, both: true, scale: 2 });
          counts.signs++;
        }
        break;
      case 'memorial': {
        const top = stack(i, [B.STONE_BRICKS, B.CHISELED_STONE_BRICKS]);
        if (p.name) {
          label(m, x + 0.5, top + 0.2, z + 0.5, 0, 1, p.name, { both: true, scale: 0.8 });
          counts.signs++;
        }
        break;
      }
      case 'picnic':
        stack(i, [B.OAK_FENCE[0], B.OAK_PRESSURE_PLATE]);
        break;
      case 'board':
        if (p.name) {
          const top = stack(i, [B.OAK_FENCE[0], B.OAK_FENCE[0]]);
          label(m, x + 0.5, top + 0.1, z + 0.5, 0, 1, p.name, { plate: 0xff2f5d32, both: true, scale: 0.8 });
          counts.signs++;
        }
        break;
      case 'swing':
      case 'slide':
        playThing(p.kind, x, z);
        break;
    }
  }

  function playThing(kind: 'swing' | 'slide', x: number, z: number) {
    if (kind === 'swing') {
      if (!clear(x, z) || !clear(x + 3, z)) return;
      const y = Math.max(ground[z * w + x], ground[z * w + x + 3]);
      for (const px of [x, x + 3]) {
        decor[z * w + px] = B.OAK_FENCE[0];
        m.setVoxel(px, y + 2, z, B.OAK_FENCE[0]);
        m.setVoxel(px, y + 3, z, B.OAK_FENCE[px === x ? 2 : 8]);
      }
      for (const px of [x + 1, x + 2]) {
        m.setVoxel(px, y + 3, z, B.OAK_FENCE[10]);
        m.setVoxel(px, y + 2, z, B.CHAIN);
        if (inGrid(px, z) && clear(px, z)) decor[z * w + px] = 0;
      }
    } else {
      const steps = B.ROOF_SET_OF.get(B.SMOOTH_QUARTZ)!.stairs;
      if (!clear(x, z) || !clear(x + 1, z) || !clear(x + 2, z)) return;
      const y = ground[z * w + x];
      decor[z * w + x] = B.OAK_FENCE[0];
      m.setVoxel(x, y + 2, z, steps[3]);
      decor[z * w + x + 1] = steps[3];
    }
  }

  // --- Wires from support to support -------------------------------------------
  for (const wire of f.wires ?? []) {
    const p = wire.pts;
    const height = (k: number) => {
      const known = supports.get(`${Math.round(p[k] * 2)},${Math.round(p[k + 1] * 2)}`);
      if (known !== undefined) return known;
      const x = Math.floor(p[k]);
      const z = Math.floor(p[k + 1]);
      return inGrid(x, z) ? ground[z * w + x] + (wire.high ? 22 : 8) : NaN;
    };
    for (let k = 0; k + 3 < p.length; k += 2) {
      const a = height(k);
      const b = height(k + 2);
      if (Number.isNaN(a) || Number.isNaN(b)) continue;
      const dx = p[k + 2] - p[k];
      const dz = p[k + 3] - p[k + 1];
      const run = Math.hypot(dx, dz);
      if (run < 2 || run > 500) continue;
      const long = Math.hypot(run, b - a);
      // One wire for a line on poles, three side by side for one on pylons.
      for (const side of wire.high ? [-1.6, 0, 1.6] : [0]) {
        shape(
          m,
          p[k] - (dz / run) * side,
          a - 0.2,
          p[k + 1] + (dx / run) * side,
          dx / run,
          dz / run,
          'black_concrete',
          [0.07, 0.07, long],
          [0, 0, long / 2],
          (-Math.atan2(b - a, run) * 180) / Math.PI,
          6,
        );
      }
    }
  }

  // --- Street names at the corners ---------------------------------------------
  const plate = look.name === 'north america' ? 0xff0b6b3a : look.name === 'north sea' ? 0xfff4f4f0 : 0xff163a8a;
  const ink = look.name === 'north sea' ? 'black' : 'white';
  const meets = new Map<string, { x: number; z: number; streets: Map<string, [number, number]> }>();
  for (const line of roads) {
    if (!line.name) continue;
    const p = line.pts;
    for (let k = 0; k + 1 < p.length; k += 2) {
      if (!inGrid(Math.floor(p[k]), Math.floor(p[k + 1]))) continue;
      const key = `${Math.round(p[k] * 4)},${Math.round(p[k + 1] * 4)}`;
      let corner = meets.get(key);
      if (!corner) meets.set(key, (corner = { x: p[k], z: p[k + 1], streets: new Map() }));
      const next = k + 3 < p.length ? k + 2 : k - 2;
      const len = Math.hypot(p[next] - p[k], p[next + 1] - p[k + 1]) || 1;
      corner.streets.set(line.name, [(p[next] - p[k]) / len, (p[next + 1] - p[k + 1]) / len]);
    }
  }
  for (const corner of meets.values()) {
    if (corner.streets.size < 2) continue;
    // On the pavement at the corner, not in the carriageway.
    const i = spot(corner.x, corner.z, 8);
    if (i < 0) continue;
    const top = stack(i, [bars, bars, bars]);
    let row = 0;
    for (const [name, [dx, dz]] of [...corner.streets].slice(0, 2)) {
      // A blade along its street, readable from both sides.
      label(m, (i % w) + 0.5, top + 0.12 + row * 0.42, ((i / w) | 0) + 0.5, -dz, dx, name, { plate, colour: ink, both: true, scale: 1.3 });
      counts.signs++;
      row++;
    }
  }

  // --- Names and numbers on buildings ------------------------------------------
  const numbered = new Set<number>();
  const doorOf = new Map<number, number>();
  for (const [cell] of m.doors) {
    const group = m.bGroup[bld[cell] - 1];
    if (!doorOf.has(group)) doorOf.set(group, cell);
  }
  const plaque = (cell: number, up: number, text: string, style: TextStyle) => {
    const facing = m.doors.get(cell)!;
    const out = SIDES[(facing + 2) % 4];
    const b = bld[cell] - 1;
    label(m, (cell % w) + 0.5 + out[0] * 0.56, m.bBase[b] + up, ((cell / w) | 0) + 0.5 + out[1] * 0.56, out[0], out[1], text, style);
    counts.signs++;
  };
  for (const [group, cell] of doorOf) {
    // The building's own number beside... over its door, and its name if it has one.
    let number = '';
    let name = '';
    for (let b = 0; b < m.bGroup.length; b++) {
      if (m.bGroup[b] !== group) continue;
      number ||= m.bNumber[b];
      name ||= m.bName[b];
    }
    if (number) {
      plaque(cell, 3.15, number, { scale: 0.9, plate: 0xff1d3f8f });
      numbered.add(group);
    }
    if (name && !m.bUse[bld[cell] - 1]) plaque(cell, number ? 3.5 : 3.2, name, { scale: 0.9, plate: 0xc0000000 });
  }
  for (const address of f.addresses ?? []) {
    const x = Math.floor(address.x);
    const z = Math.floor(address.z);
    // The house the number lies in or right beside.
    let tag = 0;
    for (let r = 0; r <= 2 && tag === 0; r++)
      for (let dz = -r; dz <= r && tag === 0; dz++) for (let dx = -r; dx <= r && tag === 0; dx++) if (inGrid(x + dx, z + dz)) tag = bld[(z + dz) * w + x + dx];
    if (tag === 0) continue;
    const group = m.bGroup[tag - 1];
    const cell = doorOf.get(group);
    if (cell === undefined || numbered.has(group)) continue;
    numbered.add(group);
    plaque(cell, 3.15, address.number, { scale: 0.9, plate: 0xff1d3f8f });
  }

  // --- Shop fronts ---------------------------------------------------------------
  const fronted = new Set<number>();
  /** The wall cell where a shop at (px, pz) shows its front, and the side of it that is outdoors. */
  const frontOf = (px: number, pz: number): [number, number] | null => {
    const x0 = Math.floor(px);
    const z0 = Math.floor(pz);
    if (!inGrid(x0, z0)) return null;
    const home = bld[z0 * w + x0];
    const reach = home !== 0 ? 14 : 4;
    let best: [number, number] | null = null;
    let bestScore = Infinity;
    for (let dz = -reach; dz <= reach; dz++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const x = x0 + dx;
        const z = z0 + dz;
        if (!inGrid(x, z)) continue;
        const i = z * w + x;
        if ((m.wallJoin[i] & WALL) === 0 || (home !== 0 && bld[i] !== home) || m.wallU[i] === NO_WINDOW || fronted.has(i)) continue;
        const b = bld[i] - 1;
        if ((m.bStyle[b] & 15) === STYLE.CANOPY || m.bTop[b] - m.bBase[b] < 4 || m.bldFloor.has(i)) continue;
        for (let side = 0; side < 4; side++) {
          const ox = x + SIDES[side][0];
          const oz = z + SIDES[side][1];
          if (!inGrid(ox, oz) || bld[oz * w + ox] !== 0 || Math.abs(ground[oz * w + ox] - m.bBase[b]) > 1) continue;
          const street = surf[oz * w + ox];
          // A shop shows its front to the street, not to the yard.
          const score = Math.hypot(dx, dz) + (street === S.PAVING || street === S.ROAD ? 0 : street === S.YARD ? 3 : 7);
          if (score < bestScore) {
            bestScore = score;
            best = [i, side];
          }
        }
      }
    }
    return best;
  };
  const PLATES = [0xff7a1f1f, 0xff1f4f7a, 0xff2f5d32, 0xff5a3a1a, 0xff33363d, 0xff6b2a5a, 0xffb25a10];
  const shop = (poi: PoiFeature) => {
    const found = frontOf(poi.x, poi.z);
    if (!found) return;
    const [centre, side] = found;
    const tag = bld[centre];
    const b = tag - 1;
    const base = m.bBase[b];
    const out = SIDES[side];
    // Glass from the pavement up, two cells to either side while the wall runs straight.
    const row = [centre];
    const step = side === 0 || side === 2 ? 1 : w;
    for (const way of [1, -1]) {
      for (let k = 1; k <= 2; k++) {
        const i = centre + way * k * step;
        const ox = (i % w) + out[0];
        const oz = ((i / w) | 0) + out[1];
        if (i < 0 || i >= n || bld[i] !== tag || (m.wallJoin[i] & WALL) === 0 || fronted.has(i) || !inGrid(ox, oz) || bld[oz * w + ox] !== 0) break;
        row.push(i);
      }
    }
    if (row.length < 2) return;
    for (const i of row) {
      m.wallJoin[i] |= SHOP_FRONT;
      fronted.add(i);
    }
    if (!m.bUse[b]) m.bUse[b] = poi.use;
    // The way in: the building's own door if it is in this front, else an open doorway in the middle.
    if (!row.some((i) => m.doors.has(i))) {
      m.setVoxel(centre % w, base + 1, (centre / w) | 0, B.AIR);
      m.setVoxel(centre % w, base + 2, (centre / w) | 0, B.AIR);
      m.doors.set(centre, (side + 2) % 4);
    }
    const seed = hash2(centre % w, (centre / w) | 0, 77);
    const awning = seed % 100 < 45 && m.bTop[b] - base >= 5;
    if (awning) {
      const cloth = B.AWNINGS[(seed >>> 8) % B.AWNINGS.length];
      for (const i of row) m.setVoxel((i % w) + out[0], base + 3, ((i / w) | 0) + out[1], cloth);
    }
    if (poi.name) {
      const cx = row.reduce((sum, i) => sum + (i % w), 0) / row.length + 0.5;
      const cz = row.reduce((sum, i) => sum + ((i / w) | 0), 0) / row.length + 0.5;
      label(m, cx + out[0] * (awning ? 1.52 : 0.56), base + (awning ? 3.55 : 3.1), cz + out[1] * (awning ? 1.52 : 0.56), out[0], out[1], poi.name, {
        scale: 1.4,
        plate: PLATES[(seed >>> 12) % PLATES.length],
      });
      counts.signs++;
    }
    counts.shops++;
  };
  const pois: PoiFeature[] = [...(f.pois ?? [])];
  // Buildings that are a shop as a whole.
  const seen = new Set<number>();
  for (let i = 0; i < n; i++) {
    const tag = bld[i];
    if (tag === 0 || seen.has(tag)) continue;
    seen.add(tag);
    if (!m.bUse[tag - 1]) continue;
    // Its front is where its door is.
    const door = doorOf.get(m.bGroup[tag - 1]) ?? i;
    pois.push({ x: (door % w) + 0.5, z: ((door / w) | 0) + 0.5, use: m.bUse[tag - 1], name: m.bName[tag - 1] || undefined });
  }
  // From the second source: only where the map has nothing within a dozen metres, and nothing of that name.
  const names = new Set(pois.map((p) => p.name?.toLowerCase()));
  for (const place of places) {
    if (names.has(place.name?.toLowerCase())) continue;
    if (pois.some((p) => Math.hypot(p.x - place.x, p.z - place.z) < 12)) continue;
    pois.push(place);
    names.add(place.name?.toLowerCase());
  }
  for (const poi of pois) shop(poi);

  // --- Platforms, with the name of the station along them -----------------------
  for (const platform of f.platforms ?? []) {
    const raise = (x: number, z: number) => {
      const i = z * w + x;
      if (bld[i] !== 0 || waterTop[i] !== NO_WATER || surf[i] === S.RAIL || surf[i] === S.ROAD) return;
      surf[i] = S.PAVING;
      variant[i] = PAVED.SIDEWALK;
      if (decor[i] === 0) decor[i] = B.SMOOTH_STONE_SLAB;
    };
    if (platform.closed)
      fillPolygon(platform.rings, w, h, (x0, x1, z) => {
        for (let x = x0; x <= x1; x++) raise(x, z);
      });
    else drawLine(platform.rings[0], 3, w, h, raise);
    if (platform.name) {
      const p = platform.rings[0];
      const i = spot(p[0], p[1], 3);
      if (i >= 0) {
        const top = stack(i, [bars, bars, bars]);
        label(m, (i % w) + 0.5, top + 0.1, ((i / w) | 0) + 0.5, 0, 1, platform.name, { plate: 0xff10306b, both: true, scale: 1.4 });
        counts.signs++;
      }
    }
  }

  // --- Playgrounds, pitches, graveyards -------------------------------------------
  for (const a of f.areas) {
    if (!a.sport) continue;
    const outline = outlineOf(a.rings);
    const angle = outline?.axis ?? 0;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    // The area in its own frame: u along its walls, v across.
    let u0 = Infinity;
    let u1 = -Infinity;
    let v0 = Infinity;
    let v1 = -Infinity;
    const cells: number[] = [];
    fillPolygon(a.rings, w, h, (x0, x1, z) => {
      for (let x = x0; x <= x1; x++) {
        cells.push(z * w + x);
        const u = x * cos + z * sin;
        const v = z * cos - x * sin;
        if (u < u0) u0 = u;
        if (u > u1) u1 = u;
        if (v < v0) v0 = v;
        if (v > v1) v1 = v;
      }
    });
    if (cells.length < 12) continue;
    const frame = (i: number): [number, number] => {
      const x = i % w;
      const z = (i / w) | 0;
      return [x * cos + z * sin - u0, z * cos - x * sin - v0];
    };
    const long = u1 - u0 >= v1 - v0;
    const length = long ? u1 - u0 : v1 - v0;
    const breadth = long ? v1 - v0 : u1 - u0;
    if (a.sport === 'playground') {
      const middle = cells[cells.length >> 1];
      playThing('swing', middle % w, (middle / w) | 0);
      const other = cells[cells.length >> 2];
      playThing('slide', other % w, (other / w) | 0);
    } else if (a.sport === 'graves') {
      // Headstones in rows, with a flower before some.
      const STONES = [B.COBBLESTONE_WALL[0], B.STONE_BRICK_WALL[0], B.ANDESITE_WALL[0], B.COBBLESTONE_WALL[0]];
      for (const i of cells) {
        const [u, v] = frame(i);
        if (Math.floor(u) % 3 !== 1 || Math.floor(v) % 5 !== 2 || surf[i] !== S.GRASS || bld[i] !== 0 || (decor[i] !== 0 && isBarrier(decor[i]))) continue;
        const pick = hash2(i % w, (i / w) | 0, 78);
        if (pick % 100 < 25) continue;
        decor[i] = STONES[pick % STONES.length];
      }
    } else {
      // A pitch: lines round it and across the middle, and what the game needs at its ends.
      const net = a.sport === 'tennis' || a.sport === 'volleyball' || a.sport === 'badminton';
      for (const i of cells) {
        if (surf[i] !== S.PITCH) continue;
        const [u, v] = frame(i);
        const along = long ? u : v;
        const across = long ? v : u;
        const edge = along < 1 || along > length - 1 || across < 1 || across > breadth - 1;
        const half = Math.abs(along - length / 2) < 0.5;
        if (half && net) decor[i] = B.IRON_BARS[long ? 5 : 10];
        else if (edge || half) decor[i] = B.WHITE_CARPET;
        else if ((a.sport === 'soccer' || a.sport === 'pitch') && (along < 2 || along > length - 2) && Math.abs(across - breadth / 2) < 3.5 && length > 30) {
          // Goal posts three either side of the middle of each end line.
          if (Math.abs(Math.abs(across - breadth / 2) - 3) < 0.5) stack(i, [bars, bars]);
        }
      }
    }
  }

  // --- Cars ---------------------------------------------------------------------------
  for (const a of f.areas) {
    if (!a.parking) continue;
    const angle = outlineOf(a.rings)?.axis ?? 0;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    fillPolygon(a.rings, w, h, (x0, x1, z) => {
      for (let x = x0; x <= x1; x++) {
        // The middle of a bay (see the lines painted in terrain.ts): between two lines, half way down its depth.
        const u = Math.floor(x * cos + z * sin);
        const v = ((Math.floor(z * cos - x * sin) % 16) + 16) % 16;
        if (((u % 3) + 3) % 3 !== 1 || (v !== 2 && v !== 13)) continue;
        const seed = hash2(x, z, 79);
        if (seed % 100 >= 40 || counts.cars >= 400) continue;
        if (car(m, x + 0.5, z + 0.5, -sin, cos, seed >>> 8)) counts.cars++;
      }
    });
  }
  // At the kerb of streets with houses on them, here and there.
  for (const line of roads) {
    if (!line.sidewalk || line.width < 5 || line.width > 7 || counts.cars >= 400) continue;
    const p = line.pts;
    const side = (line.name ? hash2(line.name.length, line.name.charCodeAt(0), 80) : hash2(Math.floor(p[0]), Math.floor(p[1]), 80)) % 2 === 0 ? 1 : -1;
    let next = 9;
    let travelled = 0;
    const total = (() => {
      let sum = 0;
      for (let k = 0; k + 3 < p.length; k += 2) sum += Math.hypot(p[k + 2] - p[k], p[k + 3] - p[k + 1]);
      return sum;
    })();
    for (let k = 0; k + 3 < p.length; k += 2) {
      const dx = p[k + 2] - p[k];
      const dz = p[k + 3] - p[k + 1];
      const len = Math.hypot(dx, dz);
      for (; next <= travelled + len; next += 7) {
        // Not at the ends, where the junctions are.
        if (next < 10 || next > total - 10) continue;
        const t = (next - travelled) / len;
        const x = p[k] + dx * t - (dz / len) * side * (line.width / 2 - 1);
        const z = p[k + 1] + dz * t + (dx / len) * side * (line.width / 2 - 1);
        const seed = hash2(Math.floor(x), Math.floor(z), 81);
        if (seed % 100 >= 30) continue;
        if (car(m, x, z, dx / len, dz / len, seed >>> 8)) counts.cars++;
      }
      travelled += len;
    }
  }

  // --- People and animals -----------------------------------------------------------
  const folk =
    look.name === 'arid'
      ? 'desert'
      : look.name === 'nordic'
        ? 'snow'
        : look.name === 'tropics'
          ? 'jungle'
          : look.name === 'africa' || look.name === 'south asia' || look.name === 'oceania'
            ? 'savanna'
            : look.name === 'alpine'
              ? 'taiga'
              : 'plains';
  for (const [group, cell] of doorOf) {
    if (counts.people >= 120 || hash2(group, cell, 82) % 100 >= 18) continue;
    const kind = m.bKind[bld[cell] - 1];
    if (kind !== 'house' && kind !== 'apartments' && kind !== 'generic') continue;
    // In front of their own door.
    const out = SIDES[(m.doors.get(cell)! + 2) % 4];
    const x = (cell % w) + out[0];
    const z = ((cell / w) | 0) + out[1];
    if (!inGrid(x, z) || bld[z * w + x] !== 0 || waterTop[z * w + x] !== NO_WATER) continue;
    m.addEntity(
      'minecraft:villager',
      x + 0.5,
      ground[z * w + x] + 1.5,
      z + 0.5,
      { VillagerData: { profession: 'minecraft:none', level: int(1), type: `minecraft:${folk}` }, PersistenceRequired: byte(1) },
      hash2(x, z, 83) % 360,
    );
    counts.people++;
  }
  // Cattle, sheep and horses on pasture; a group to a field.
  const herds = new Set<number>();
  for (let z = 4; z < h - 4; z += 7) {
    for (let x = 4; x < w - 4; x += 7) {
      const i = z * w + x;
      if (counts.animals >= 140) break;
      const pasture = (surf[i] === S.FARMLAND && cropOf(fieldRoll(variant[i], x, z, 1)) === CROP.PASTURE) || surf[i] === S.MEADOW;
      if (!pasture || bld[i] !== 0 || waterTop[i] !== NO_WATER) continue;
      const field = surf[i] === S.FARMLAND ? fieldRoll(variant[i], x, z, 1) * 131 + variant[i] : hash2(x >> 6, z >> 6, 84);
      if (herds.has(field) && hash2(x, z, 85) % 100 >= 12) continue;
      if (!herds.has(field) && hash2(x, z, 85) % 100 >= 30) continue;
      herds.add(field);
      const animal = ['cow', 'sheep', 'cow', 'horse', 'sheep'][hash2(field & 0xffff, 1, 86) % 5];
      m.addEntity(`minecraft:${animal}`, x + 0.5, ground[i] + 1.1, z + 0.5, { PersistenceRequired: byte(1) }, hash2(x, z, 87) % 360);
      counts.animals++;
    }
  }
  // A boat at some of the jetties.
  let boats = 0;
  for (let i = 0; i < n && boats < 12; i++) {
    if (surf[i] !== S.PIER) continue;
    const x = i % w;
    const z = (i / w) | 0;
    for (const [dx, dz] of SIDES) {
      const j = (z + dz) * w + x + dx;
      if (!inGrid(x + dx, z + dz) || waterTop[j] === NO_WATER || surf[j] === S.PIER || hash2(x, z, 88) % 100 >= 6) continue;
      m.addEntity('minecraft:boat', x + dx + 0.5, waterTop[j] + 0.6, z + dz + 0.5, { Type: 'oak' }, hash2(x, z, 89) % 360);
      boats++;
      break;
    }
  }
  return counts;
}

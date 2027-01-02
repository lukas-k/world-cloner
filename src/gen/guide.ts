// A guide to the world, where the player starts: a board of maps of the area,
// a book that says what this place is and what there is to see, a chest with a
// map to carry, and goals for visiting the places the map names.
//
// Every name in it is one the map has. What the board, the book and the chest
// are is plain: they are the guide, not part of the place.
import { gzipSync, strToU8, type Zippable } from 'fflate';
import type { Bbox } from '../lib/geo';
import * as B from './blocks';
import { DATA_VERSION } from './chunk';
import { type Grid, type OsmElement, S } from './features';
import { NO_WATER, type WorldModel } from './model';
import { byte, float, int, type Nbt, NbtWriter, TAG } from './nbt';
import { label } from './street';

export type LandmarkKind = 'worship' | 'castle' | 'museum' | 'monument' | 'civic' | 'station' | 'park' | 'peak' | 'tower' | 'sight';

/** A place worth walking to, by the name the map gives it. Positions in grid cells. */
export interface Landmark {
  name: string;
  kind: LandmarkKind;
  x: number;
  z: number;
  /** Half its extent: a player within this of the middle has been there. */
  rx: number;
  rz: number;
  score: number;
}

const WORSHIP = new Set(['cathedral', 'church', 'chapel', 'mosque', 'temple', 'synagogue', 'shrine', 'monastery', 'basilica']);
const GRAND = new Set(['castle', 'palace', 'fort', 'fortress', 'manor', 'city_gate', 'citywalls', 'ruins', 'archaeological_site']);
const CIVIC: Record<string, number> = { townhall: 5, theatre: 4, marketplace: 4, university: 3, library: 3, courthouse: 3, arts_centre: 3, cinema: 2 };
const SIGHTS: Record<string, number> = { attraction: 6, museum: 6, gallery: 4, viewpoint: 5, zoo: 6, theme_park: 6, aquarium: 5 };

/** What kind of place the tags describe and how much it matters, or null when it is no landmark. */
function rate(tags: Record<string, string>): { kind: LandmarkKind; score: number } | null {
  let kind: LandmarkKind | null = null;
  let score = 0;
  const take = (k: LandmarkKind, s: number) => {
    if (s > score) {
      kind = k;
      score = s;
    }
  };
  const building = tags.building ?? '';
  if (tags.amenity === 'place_of_worship' || WORSHIP.has(building)) take('worship', building === 'cathedral' ? 7 : building === 'chapel' ? 3 : 5);
  if (GRAND.has(tags.historic ?? '') || GRAND.has(building)) take('castle', 7);
  if (tags.tourism && SIGHTS[tags.tourism]) take(tags.tourism === 'museum' || tags.tourism === 'gallery' ? 'museum' : 'sight', SIGHTS[tags.tourism]);
  if (tags.historic === 'monument') take('monument', 5);
  else if (tags.historic === 'memorial') take('monument', 2);
  else if (tags.historic && tags.historic !== 'yes' && !GRAND.has(tags.historic)) take('monument', 3);
  if (tags.amenity && CIVIC[tags.amenity]) take('civic', CIVIC[tags.amenity]);
  if (tags.railway === 'station' || building === 'train_station') take('station', 4);
  if (tags.leisure === 'stadium' || building === 'stadium') take('sight', 4);
  if (tags.leisure === 'park') take('park', 3);
  if (tags.natural === 'peak') take('peak', 5);
  if (tags.man_made === 'tower' || tags.man_made === 'lighthouse' || tags.man_made === 'windmill') take('tower', 4);
  if (!kind) return null;
  // Somebody wrote an article about it: the best sign there is that it is worth the walk.
  // (On a plaque such a link is to the person remembered, and says nothing about the plaque.)
  if (tags.historic === 'memorial') score += tags.tourism === 'attraction' ? 2 : 0;
  else if (tags.wikipedia) score += 4;
  else if (tags.wikidata) score += 3;
  if (tags.heritage) score += 1;
  return { kind, score };
}

/** The places in the map data that a visitor would be sent to, the most notable first. */
export function findLandmarks(elements: OsmElement[], grid: Grid, within: { x0: number; z0: number; x1: number; z1: number }, most = 8): Landmark[] {
  const { bbox, w, h } = grid;
  const kx = w / (bbox.east - bbox.west);
  const kz = h / (bbox.north - bbox.south);
  const found: Landmark[] = [];
  for (const el of elements) {
    const tags = el.tags;
    const name = tags?.name?.trim();
    if (!tags || !name || name.length > 60) continue;
    const rated = rate(tags);
    if (!rated) continue;
    let x0 = Infinity;
    let x1 = -Infinity;
    let z0 = Infinity;
    let z1 = -Infinity;
    const add = (p: { lat: number; lon: number } | null | undefined) => {
      if (!p) return;
      const x = (p.lon - bbox.west) * kx;
      const z = (bbox.north - p.lat) * kz;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      z0 = Math.min(z0, z);
      z1 = Math.max(z1, z);
    };
    if (el.type === 'node') add(el.lat === undefined || el.lon === undefined ? null : { lat: el.lat, lon: el.lon });
    else if (el.type === 'way') for (const p of el.geometry ?? []) add(p);
    else for (const member of el.members ?? []) for (const p of member.geometry ?? []) add(p);
    if (x0 === Infinity) continue;
    const x = (x0 + x1) / 2;
    const z = (z0 + z1) / 2;
    if (x < within.x0 + 2 || x >= within.x1 - 2 || z < within.z0 + 2 || z >= within.z1 - 2) continue;
    found.push({
      name,
      kind: rated.kind,
      x,
      z,
      rx: Math.max(8, (x1 - x0) / 2 + 4),
      rz: Math.max(8, (z1 - z0) / 2 + 4),
      score: rated.score + Math.min(0.9, ((x1 - x0) * (z1 - z0)) / 40000),
    });
  }
  found.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const chosen: Landmark[] = [];
  for (const place of found) {
    // Where few places are notable, the lesser make up the list to five; a mere plaque never does.
    if (place.score < 4 && chosen.length >= 5) break;
    if (place.score < 3) break;
    if (chosen.some((c) => c.name.toLowerCase() === place.name.toLowerCase() || Math.hypot(c.x - place.x, c.z - place.z) < 20)) continue;
    chosen.push(place);
    if (chosen.length >= most) break;
  }
  return chosen;
}

/** The way a player looks from (x, z) to see the tallest building around, in degrees from south through west. */
export function lookAngle(m: WorldModel, x: number, z: number): number {
  let angle = 0;
  let pull = 0;
  for (let dz = -200; dz <= 200; dz += 2) {
    for (let dx = -200; dx <= 200; dx += 2) {
      if (!m.inGrid(x + dx, z + dz)) continue;
      const tag = m.bld[(z + dz) * m.w + x + dx];
      if (tag === 0) continue;
      const height = m.bTop[tag - 1] - m.bBase[tag - 1];
      const distance = Math.hypot(dx, dz);
      if (distance < 12) continue;
      const score = height * height - distance * 0.5;
      if (score > pull) {
        pull = score;
        angle = (Math.atan2(-dx, dz) * 180) / Math.PI;
      }
    }
  }
  return angle;
}

export interface GuideInfo {
  /** The name the player gave the world. */
  name: string;
  /** The chosen area, without the land round it. */
  bbox: Bbox;
  scale: number;
  ring: number;
  /** Metres of height per block; more than the scale where mountains were squeezed to fit. */
  vertical: number;
  landmarks: Landmark[];
  /** Whose data the world is made of, a line each. */
  sources: string[];
}

export interface Guide {
  /** The cell the player starts on. */
  site: number;
  angle: number;
  /** The board: `n` by `n` maps, each pixel 2^bits blocks, around the middle (centreX, centreZ) in world coordinates. */
  wall: { n: number; bits: number; centreX: number; centreZ: number };
  /** The map to carry, of everything. */
  overview: { bits: number; centreX: number; centreZ: number };
  /** Number of maps written, ids 0 to maps - 1. */
  maps: number;
  /** Where the book lies, in world coordinates. */
  lectern: { x: number; y: number; z: number };
}

// North, east, south, west: the way the player faces the board.
const DIRS = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
] as const;
/** The game's number and turn for something hung facing each of those ways. */
const FRAME_FACING = [2, 5, 3, 4];
const FRAME_YAW = [180, -90, 0, 90];

/** How many maps across, and how coarse, a board needs to be to show `extent` blocks. */
function wallFor(extent: number): { n: number; bits: number } {
  let best = { n: 4, bits: 4 };
  let bestCover = Infinity;
  for (let bits = 0; bits <= 4; bits++) {
    for (let n = 2; n <= 4; n++) {
      const cover = n * (128 << bits);
      // The smallest that holds it; of two as small, the one with more maps, which shows more.
      if (cover >= extent && (cover < bestCover || (cover === bestCover && n > best.n))) {
        best = { n, bits };
        bestCover = cover;
      }
    }
  }
  return best;
}

/**
 * Choose where the player starts, near the middle of the area on open ground,
 * and stand the guide there. Must run before trees are planted (they keep
 * clear of it) and after everything else has taken its place.
 */
export function placeGuide(m: WorldModel, info: GuideInfo): Guide | null {
  const { w, h } = m;
  const busy = new Uint8Array(m.n);
  for (const [key, list] of m.voxels) {
    const cx = (key % m.chunksX) << 4;
    const cz = ((key / m.chunksX) | 0) << 4;
    for (const v of list) {
      const x = cx + ((v >> 12) & 15);
      const z = cz + ((v >> 16) & 15);
      if (x < w && z < h) busy[z * w + x] = 1;
    }
  }
  const open = (x: number, z: number) => {
    if (!m.inGrid(x, z)) return false;
    const i = z * w + x;
    const cls = m.surf[i];
    return m.bld[i] === 0 && busy[i] === 0 && m.waterTop[i] === NO_WATER && cls !== S.BUILDING && cls !== S.ROAD && cls !== S.RAIL && cls !== S.WATER && cls !== S.SEA;
  };

  const midX = (m.core.x0 + m.core.x1) >> 1;
  const midZ = (m.core.z0 + m.core.z1) >> 1;
  const reach = Math.min(96, Math.max(w, h));
  const candidates: { i: number; score: number }[] = [];
  for (let dz = -reach; dz <= reach; dz++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const x = midX + dx;
      const z = midZ + dz;
      if (!open(x, z)) continue;
      const cls = m.surf[z * w + x];
      candidates.push({ i: z * w + x, score: dx * dx + dz * dz + (cls === S.PAVING || cls === S.YARD ? 0 : 700) });
    }
  }
  candidates.sort((a, b) => a.score - b.score);

  const extent = Math.max(m.core.x1 - m.core.x0, m.core.z1 - m.core.z0);
  const wall = wallFor(extent);
  const n = wall.n;
  const apart = n >= 4 ? 4 : 3;
  const left = n >> 1;
  for (const { i } of candidates.slice(0, 3000)) {
    const sx = i % w;
    const sz = (i / w) | 0;
    const g = m.ground[i];
    const angle = lookAngle(m, sx, sz);
    // The board stands to one side of the view, not across it: try the sides first.
    const view = [-Math.sin((angle * Math.PI) / 180), Math.cos((angle * Math.PI) / 180)];
    const order = [0, 1, 2, 3].sort((a, b) => Math.abs(DIRS[a][0] * view[0] + DIRS[a][1] * view[1] - 0.45) - Math.abs(DIRS[b][0] * view[0] + DIRS[b][1] * view[1] - 0.45));
    for (const d of order) {
      const [cx, cz] = DIRS[d];
      // To the left of somebody looking at the board.
      const lx = cz;
      const lz = -cx;
      let fits = true;
      for (let back = 0; back <= apart && fits; back++) {
        for (let k = left + 1; k >= left - n; k--) {
          const x = sx + cx * back + lx * k;
          const z = sz + cz * back + lz * k;
          if (!open(x, z) || Math.abs(m.ground[z * w + x] - g) > 1) {
            fits = false;
            break;
          }
        }
      }
      if (!fits) continue;
      const lectern = build(m, info, { sx, sz, d, n, apart, wall });
      m.clear = { x: sx + cx * 2, z: sz + cz * 2, r: 6 };
      // The map to carry shows the area whole, and as much of the land round it as fits beside it.
      const overviewBits = Math.min(4, Math.max(0, Math.ceil(Math.log2(extent / 128))));
      return {
        site: i,
        angle,
        wall: { ...wall, centreX: m.originX + midX, centreZ: m.originZ + midZ },
        overview: { bits: overviewBits, centreX: m.originX + midX, centreZ: m.originZ + midZ },
        maps: 1 + n * n,
        lectern,
      };
    }
  }
  return null;
}

function build(m: WorldModel, info: GuideInfo, at: { sx: number; sz: number; d: number; n: number; apart: number; wall: { n: number; bits: number } }) {
  const { sx, sz, d, n, apart } = at;
  const { w } = m;
  const [cx, cz] = DIRS[d];
  const lx = cz;
  const lz = -cx;
  const left = n >> 1;
  const cellAt = (k: number) => ({ x: sx + cx * apart + lx * k, z: sz + cz * apart + lz * k });
  let base = -Infinity;
  for (let k = left + 1; k >= left - n; k--) {
    const c = cellAt(k);
    base = Math.max(base, m.ground[c.z * w + c.x] + 1);
  }
  // Nothing grows between the player and the board.
  for (let back = 0; back < apart; back++) {
    for (let k = left + 1; k >= left - n; k--) {
      const i = (sz + cz * back + lz * k) * w + sx + cx * back + lx * k;
      if (B.BLOCKS[m.decor[i]]?.name.endsWith('_slab') !== true) m.decor[i] = 0;
    }
  }
  // What hangs on the board or stands beside it faces the player: the other way.
  const facing = (d + 2) % 4;
  for (let j = 0; j < n; j++) {
    const c = cellAt(left - j);
    const i = c.z * w + c.x;
    m.decor[i] = 0;
    for (let y = m.ground[i] + 1; y <= base; y++) m.setVoxel(c.x, y, c.z, B.STONE_BRICKS);
    for (let row = 0; row < n; row++) {
      const y = base + n - row;
      m.setVoxel(c.x, y, c.z, B.DARK_OAK_PLANKS);
      m.addEntity(
        'minecraft:glow_item_frame',
        c.x - cx + 0.5 + cx * 0.46875,
        y + 0.5,
        c.z - cz + 0.5 + cz * 0.46875,
        {
          TileX: int(m.originX + c.x - cx),
          TileY: int(y),
          TileZ: int(m.originZ + c.z - cz),
          Facing: byte(FRAME_FACING[facing]),
          Item: { id: 'minecraft:filled_map', count: int(1), components: { 'minecraft:map_id': int(1 + row * n + j) } },
          ItemRotation: byte(0),
          ItemDropChance: float(1),
          Fixed: byte(1),
          Invisible: byte(0),
          Invulnerable: byte(1),
        },
        FRAME_YAW[facing],
      );
    }
  }
  const middle = cellAt(left - (n - 1) / 2);
  label(m, middle.x + 0.5 - cx * 0.6, base + n + 1.35, middle.z + 0.5 - cz * 0.6, -cx, -cz, info.name, { scale: 1.6 });

  const book = guideBook(m, info, sx, sz);
  const chest = cellAt(left + 1);
  const chestAt = chest.z * w + chest.x;
  m.decor[chestAt] = 0;
  m.setVoxel(chest.x, m.ground[chestAt] + 1, chest.z, B.CHEST[facing]);
  m.addBlockEntity('minecraft:chest', chest.x, m.ground[chestAt] + 1, chest.z, {
    Items: [
      { Slot: byte(12), id: 'minecraft:filled_map', count: int(1), components: { 'minecraft:map_id': int(0) } },
      { Slot: byte(14), ...book },
    ],
  });
  const lectern = cellAt(left - n);
  const lecternAt = lectern.z * w + lectern.x;
  m.decor[lecternAt] = 0;
  m.setVoxel(lectern.x, m.ground[lecternAt] + 1, lectern.z, B.LECTERN_BOOK[facing]);
  m.addBlockEntity('minecraft:lectern', lectern.x, m.ground[lecternAt] + 1, lectern.z, { Book: book, Page: int(0) });
  return { x: m.originX + lectern.x, y: m.ground[lecternAt] + 1, z: m.originZ + lectern.z };
}

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

/** The nearest cell to (x, z) a player can stand on: not in a wall, not in water. */
function standNear(m: WorldModel, x: number, z: number): number {
  const fx = Math.min(m.w - 1, Math.max(0, Math.floor(x)));
  const fz = Math.min(m.h - 1, Math.max(0, Math.floor(z)));
  for (let r = 0; r <= 80; r++) {
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r || !m.inGrid(fx + dx, fz + dz)) continue;
        const i = (fz + dz) * m.w + fx + dx;
        if (m.bld[i] === 0 && m.waterTop[i] === NO_WATER) return i;
      }
    }
  }
  return fz * m.w + fx;
}

type Text = string | { text: string; bold?: boolean; color?: string; clickEvent?: { action: string; value: string }; hoverEvent?: { action: string; contents: string } };

/** The book on the lectern and in the chest, as an item. */
export function guideBook(m: WorldModel, info: GuideInfo, fromX: number, fromZ: number): { [key: string]: Nbt } {
  const b = info.bbox;
  const lat = (b.south + b.north) / 2;
  const lon = (b.west + b.east) / 2;
  const where = `${Math.abs(lat).toFixed(4)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(4)}° ${lon >= 0 ? 'E' : 'W'}`;
  const across = m.core.x1 - m.core.x0;
  const down = m.core.z1 - m.core.z0;
  const metres = (v: number) => (v >= 10 ? String(Math.round(v)) : String(Math.round(v * 10) / 10));
  const pages: Text[][] = [
    [
      { text: info.name, bold: true },
      `\n\nA copy of the real place at ${where}.\n\n`,
      `One block is ${metres(info.scale)} m across${info.vertical > info.scale * 1.05 ? ` and ${metres(info.vertical)} m high` : ''}.\n\n`,
      `The area is ${across} by ${down} blocks${info.ring > 0 ? `, and the land goes on for ${info.ring} more on every side` : ''}.`,
    ],
    [
      { text: 'Finding your way', bold: true },
      '\n\nThe maps on the board show the whole area, north at the top.\n\nThe map in the chest is yours to carry.\n\nF3 shows where you stand: x runs east, z runs south.',
    ],
  ];
  if (info.landmarks.length > 0) {
    let page: Text[] = [{ text: 'Places to see', bold: true }, '\n'];
    let lines = 2;
    for (const place of info.landmarks) {
      const i = standNear(m, place.x, place.z);
      const x = m.originX + (i % m.w);
      const z = m.originZ + ((i / m.w) | 0);
      const dx = place.x - fromX;
      const dz = place.z - fromZ;
      const far = Math.round(Math.hypot(dx, dz));
      const bearing = COMPASS[Math.round(((Math.atan2(dx, -dz) * 180) / Math.PI + 360) / 45) % 8];
      const need = Math.ceil(place.name.length / 18) + 3;
      if (lines + need > 14) {
        pages.push(page);
        page = [];
        lines = 0;
      }
      page.push(
        '\n',
        {
          text: place.name,
          color: 'dark_blue',
          clickEvent: { action: 'run_command', value: `/tp @s ${x} ${m.ground[i] + 2} ${z}` },
          hoverEvent: { action: 'show_text', contents: 'Go there' },
        },
        `\n${x}, ${z}\n${far} blocks ${bearing}\n`,
      );
      lines += need;
    }
    pages.push(page);
    pages.push([{ text: 'Going there', bold: true }, '\n\nClick a name in the list to be taken to the place, or walk: each one you reach is ticked off under Advancements.']);
  }
  pages.push([{ text: 'Made from', bold: true }, `\n\n${info.sources.join('\n')}\n\nworldcloner.app`]);
  return {
    id: 'minecraft:written_book',
    count: int(1),
    components: {
      'minecraft:written_book_content': {
        title: { raw: info.name.slice(0, 32) || 'Guide' },
        author: 'World Cloner',
        generation: int(0),
        resolved: byte(1),
        pages: pages.map((page) => ({ raw: JSON.stringify(['', ...page]) })),
      },
    },
  };
}

// The colours a map can show: the game's base colours, each in four shades.
const BASE_COLOURS = [
  0x000000, 0x7fb238, 0xf7e9a3, 0xc7c7c7, 0xff0000, 0xa0a0ff, 0xa7a7a7, 0x007c00, 0xffffff, 0xa4a8b8, 0x976d4d, 0x707070, 0x4040ff, 0x8f7748, 0xfffcf5, 0xd87f33, 0xb24cd8,
  0x6699d8, 0xe5e533, 0x7fcc19, 0xf27fa5, 0x4c4c4c, 0x999999, 0x4c7f99, 0x7f3fb2, 0x334cb2, 0x664c33, 0x667f33, 0x993333, 0x191919, 0xfaee4d, 0x5cdbd5, 0x4a80ff, 0x00d93a,
  0x815631, 0x700200, 0xd1b1a1, 0x9f5224, 0x95576c, 0x706c8a, 0xba8524, 0x677535, 0xa04d4e, 0x392923, 0x876b62, 0x575c5c, 0x7a4958, 0x4c3e5c, 0x4c3223, 0x4c522a, 0x8e3c2e,
  0x251610, 0xbd3031, 0x943f61, 0x5c191d, 0x167e86, 0x3a8e8c, 0x562c3e, 0x14b485, 0x646464, 0xd8af93, 0x7fa796,
];
const SHADES = [180, 220, 255, 135];

/** The colour a byte of a map file shows as, 0xRRGGBB. */
export function mapRgb(value: number): number {
  const c = BASE_COLOURS[value >> 2] ?? 0;
  const k = SHADES[value & 3];
  return (((((c >> 16) & 255) * k) / 255) << 16) | (((((c >> 8) & 255) * k) / 255) << 8) | (((c & 255) * k) / 255);
}

let nearest: Uint8Array | null = null;

/** The map colour nearest to a colour, as the byte a map file holds. */
export function mapColour(rgb: number): number {
  if (!nearest) {
    // Worked out once for every colour to five bits a channel.
    nearest = new Uint8Array(32768);
    const palette: number[][] = [];
    for (let base = 1; base < BASE_COLOURS.length; base++) {
      for (let shade = 0; shade < 4; shade++) {
        const c = BASE_COLOURS[base];
        palette.push([base * 4 + shade, (((c >> 16) & 255) * SHADES[shade]) / 255, (((c >> 8) & 255) * SHADES[shade]) / 255, ((c & 255) * SHADES[shade]) / 255]);
      }
    }
    for (let key = 0; key < 32768; key++) {
      const r = ((key >> 10) << 3) + 4;
      const g = (((key >> 5) & 31) << 3) + 4;
      const bl = ((key & 31) << 3) + 4;
      let best = 0;
      let bestD = Infinity;
      for (const [id, pr, pg, pb] of palette) {
        const dist = (pr - r) * (pr - r) * 2 + (pg - g) * (pg - g) * 4 + (pb - bl) * (pb - bl) * 3;
        if (dist < bestD) {
          bestD = dist;
          best = id;
        }
      }
      nearest[key] = best;
    }
  }
  return nearest[((((rgb >> 16) & 255) >> 3) << 10) | ((((rgb >> 8) & 255) >> 3) << 5) | ((rgb & 255) >> 3)];
}

/** One map of the game: 128 by 128 pixels of 2^bits blocks each around a middle, drawn already and not to be redrawn. */
function mapFile(centreX: number, centreZ: number, bits: number, colours: Uint8Array): Uint8Array {
  const nbt = new NbtWriter(20000);
  nbt.beginCompound('');
  nbt.int('DataVersion', DATA_VERSION);
  nbt.beginCompound('data');
  nbt.byte('scale', bits);
  nbt.string('dimension', 'minecraft:overworld');
  nbt.byte('trackingPosition', 1);
  nbt.byte('unlimitedTracking', 0);
  nbt.byte('locked', 1);
  nbt.int('xCenter', centreX);
  nbt.int('zCenter', centreZ);
  nbt.beginList('banners', TAG.Compound, 0);
  nbt.beginList('frames', TAG.Compound, 0);
  nbt.byteArray('colors', colours);
  nbt.endCompound();
  nbt.endCompound();
  return gzipSync(nbt.bytes(), { level: 6 });
}

/**
 * The map files of the guide, for the world's `data` folder. `colourAt` gives
 * the colour of the world seen from above at a grid cell.
 */
export function guideMaps(m: WorldModel, guide: Guide, colourAt: (x: number, z: number) => number): Zippable {
  const draw = (centreX: number, centreZ: number, bits: number) => {
    const colours = new Uint8Array(128 * 128);
    const size = 1 << bits;
    const west = centreX - 64 * size - m.originX;
    const north = centreZ - 64 * size - m.originZ;
    for (let pz = 0; pz < 128; pz++) {
      for (let px = 0; px < 128; px++) {
        // A pixel of many blocks shows their mean, from up to sixteen of them. Beyond the world the map stays blank paper.
        const step = Math.max(1, size >> 2);
        let r = 0;
        let g = 0;
        let b = 0;
        let count = 0;
        for (let z = north + pz * size + (step >> 1); z < north + (pz + 1) * size; z += step) {
          for (let x = west + px * size + (step >> 1); x < west + (px + 1) * size; x += step) {
            if (!m.inGrid(x, z)) continue;
            const c = colourAt(x, z);
            r += c >> 16;
            g += (c >> 8) & 255;
            b += c & 255;
            count++;
          }
        }
        if (count * 2 >= Math.min(16, size * size)) colours[pz * 128 + px] = mapColour(((r / count) << 16) | ((g / count) << 8) | (b / count));
      }
    }
    return mapFile(centreX, centreZ, bits, colours);
  };
  const files: Zippable = { 'map_0.dat': draw(guide.overview.centreX, guide.overview.centreZ, guide.overview.bits) };
  const { n, bits, centreX, centreZ } = guide.wall;
  const span = 128 << bits;
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      files[`map_${1 + row * n + col}.dat`] = draw(centreX - (n * span) / 2 + col * span + span / 2, centreZ - (n * span) / 2 + row * span + span / 2, bits);
    }
  }
  const count = new NbtWriter(256);
  count.beginCompound('');
  count.int('DataVersion', DATA_VERSION);
  count.beginCompound('data');
  count.int('map', guide.maps - 1);
  count.endCompound();
  count.endCompound();
  files['idcounts.dat'] = gzipSync(count.bytes());
  return files;
}

const ICON: Record<LandmarkKind, string> = {
  worship: 'minecraft:bell',
  castle: 'minecraft:stone_bricks',
  museum: 'minecraft:painting',
  monument: 'minecraft:chiseled_stone_bricks',
  civic: 'minecraft:writable_book',
  station: 'minecraft:rail',
  park: 'minecraft:oak_sapling',
  peak: 'minecraft:stone',
  tower: 'minecraft:lightning_rod',
  sight: 'minecraft:spyglass',
};

/** The folder and id of the goals, as the game lists them. */
export const GUIDE_PACK = 'worldcloner';

/**
 * The game changed how these files are written three times after 1.21.1, and
 * a file it cannot read stops the whole world from opening. So the goals are
 * kept once for each way of writing, each offered only to the versions known
 * to read it. A game newer than any of them finds no goals and opens the
 * world as it is.
 */
const ERAS: { dir: string; from: number; to: number; background: string; wrap: (location: object) => object; count: boolean }[] = [
  // 1.21.1 to 1.21.4
  {
    dir: 'v48',
    from: 48,
    to: 61,
    background: 'minecraft:textures/gui/advancements/backgrounds/stone.png',
    wrap: (location) => [{ condition: 'minecraft:entity_properties', entity: 'this', predicate: { location } }],
    count: true,
  },
  // 1.21.5 to 26.1
  {
    dir: 'v71',
    from: 71,
    to: 101,
    background: 'minecraft:gui/advancements/backgrounds/stone',
    wrap: (location) => [{ condition: 'minecraft:entity_properties', entity: 'this', predicate: { location } }],
    count: false,
  },
  // 26.2
  {
    dir: 'v107',
    from: 107,
    to: 107,
    background: 'minecraft:gui/advancements/backgrounds/stone',
    wrap: (location) => [{ condition: 'minecraft:entity_properties', entity: 'this', predicate: { 'minecraft:location': location } }],
    count: false,
  },
  // 26.3 and 26.4
  {
    dir: 'v121',
    from: 121,
    to: 129,
    background: 'minecraft:gui/advancements/backgrounds/stone',
    wrap: (location) => ({ type: 'minecraft:entity_properties', entity: 'this', predicate: { 'minecraft:location': location } }),
    count: false,
  },
];

/** The goals as a data pack for the world's `datapacks` folder: one for each place, and one for having seen them all. */
export function guidePack(m: WorldModel, info: GuideInfo): Zippable {
  const json = (value: unknown) => strToU8(JSON.stringify(value));
  const pack: Zippable = {
    'pack.mcmeta': json({
      pack: {
        description: `Places to see in ${info.name}`,
        pack_format: ERAS[0].from,
        supported_formats: { min_inclusive: ERAS[0].from, max_inclusive: ERAS[ERAS.length - 1].to },
        min_format: ERAS[0].from,
        max_format: ERAS[ERAS.length - 1].to,
      },
      overlays: { entries: ERAS.map((era) => ({ formats: { min_inclusive: era.from, max_inclusive: era.to }, min_format: era.from, max_format: era.to, directory: era.dir })) },
    }),
  };
  for (const era of ERAS) {
    const icon = (id: string) => (era.count ? { id, count: 1 } : { id });
    const near = (place: Landmark) => ({
      trigger: 'minecraft:location',
      conditions: {
        player: era.wrap({
          position: {
            x: { min: Math.floor(m.originX + place.x - place.rx), max: Math.ceil(m.originX + place.x + place.rx) },
            z: { min: Math.floor(m.originZ + place.z - place.rz), max: Math.ceil(m.originZ + place.z + place.rz) },
          },
        }),
      },
    });
    const files: Zippable = {
      'root.json': json({
        display: {
          icon: icon('minecraft:filled_map'),
          title: info.name,
          description: 'A copy of the real place, with places to see',
          background: era.background,
          show_toast: false,
          announce_to_chat: false,
        },
        criteria: { arrived: { trigger: 'minecraft:tick' } },
      }),
    };
    info.landmarks.forEach((place, k) => {
      const i = standNear(m, place.x, place.z);
      files[`place_${k + 1}.json`] = json({
        parent: `${GUIDE_PACK}:root`,
        display: { icon: icon(ICON[place.kind]), title: place.name, description: `${m.originX + (i % m.w)}, ${m.originZ + ((i / m.w) | 0)}`, frame: 'goal' },
        criteria: { there: near(place) },
      });
    });
    if (info.landmarks.length > 1) {
      files['all.json'] = json({
        parent: `${GUIDE_PACK}:root`,
        display: { icon: icon('minecraft:compass'), title: 'Seen it all', description: `Every place in the book: ${info.landmarks.length} of them`, frame: 'challenge' },
        criteria: Object.fromEntries(info.landmarks.map((place, k) => [`place_${k + 1}`, near(place)])),
      });
    }
    pack[era.dir] = { data: { [GUIDE_PACK]: { advancement: files } } };
  }
  return pack;
}

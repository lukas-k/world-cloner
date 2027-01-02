// What is inside. A building used to be walls round bare floors, with no way
// from one floor to the next. Now each has a staircase, light, and furniture
// that fits what the building is: beds and a kitchen in a house, shelves in a
// shop, tables in a cafe, pews in a church. Chests hold what the game's own
// village chests hold, so a world can be played in survival.
//
// None of this is a record of any real room. It is what such a building has.
import * as B from './blocks';
import { PITCHED_FLAG, STYLE } from './buildings';
import { SHOP_FRONT, STAIR_OPEN, WALL, type WorldModel } from './model';
import { hash2 } from './raster';

/** north, east, south, west as steps in cells. */
const SIDES: [number, number][] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

type Room = 'living' | 'bedroom' | 'shop' | 'food' | 'bakery' | 'cafe' | 'books' | 'bank' | 'pharmacy' | 'office' | 'school' | 'church' | 'store' | 'barn' | 'smithy';

/** What stands along the walls of each kind of room, most likely first. F marks things that face into the room. */
const ALONG: Record<Room, (number | number[])[]> = {
  living: [B.BOOKSHELF, B.CRAFTING_TABLE, B.FURNACE, B.CHEST, B.BARREL, B.WATER_CAULDRON, B.SMOKER, B.JUKEBOX, B.LOOM],
  bedroom: [B.CHEST, B.BOOKSHELF, B.BARREL, B.LOOM, B.CARTOGRAPHY_TABLE],
  shop: [B.BARREL, B.BOOKSHELF, B.BARREL, B.COMPOSTER, B.CHEST, B.HAY_BLOCK, B.MELON, B.PUMPKIN],
  food: [B.BARREL, B.MELON, B.PUMPKIN, B.HAY_BLOCK, B.COMPOSTER, B.SMOKER, B.BARREL],
  bakery: [B.FURNACE, B.SMOKER, B.BARREL, B.HAY_BLOCK, B.FURNACE, B.CHEST],
  cafe: [B.BARREL, B.FURNACE, B.BARREL, B.JUKEBOX, B.WATER_CAULDRON],
  books: [B.BOOKSHELF, B.BOOKSHELF, B.BOOKSHELF, B.LECTERN, B.CARTOGRAPHY_TABLE],
  bank: [B.LECTERN, B.CHEST, B.BOOKSHELF, B.GOLD, B.LECTERN],
  pharmacy: [B.BREWING_STAND, B.WATER_CAULDRON, B.BOOKSHELF, B.BARREL, B.BREWING_STAND],
  office: [B.LECTERN, B.BOOKSHELF, B.CARTOGRAPHY_TABLE, B.LECTERN, B.BARREL],
  school: [B.BOOKSHELF, B.LECTERN, B.BOOKSHELF, B.CARTOGRAPHY_TABLE],
  church: [B.LECTERN, B.BOOKSHELF],
  store: [B.BARREL, B.BARREL, B.CHEST, B.COMPOSTER, B.HAY_BLOCK],
  barn: [B.HAY_BLOCK, B.HAY_BLOCK, B.BARREL, B.CAULDRON, B.COMPOSTER],
  smithy: [B.ANVIL, B.GRINDSTONE, B.BLAST_FURNACE, B.SMITHING_TABLE, B.STONECUTTER, B.CHEST],
};

/** The room a ground floor is, by the map's word for what the building is used as. */
function roomOf(use: string, kind: string): Room {
  if (/bakery|pastry|confectionery/.test(use)) return 'bakery';
  if (/restaurant|cafe|bar|pub|fast_food|ice_cream|biergarten|coffee/.test(use)) return 'cafe';
  if (/supermarket|convenience|greengrocer|butcher|grocery|deli|farm|beverages|alcohol|food/.test(use)) return 'food';
  if (/book|library|stationery|newsagent/.test(use)) return 'books';
  if (/bank|jewel/.test(use)) return 'bank';
  if (/pharmacy|chemist|doctor|dentist|optician|medical/.test(use)) return 'pharmacy';
  if (/hardware|doityourself|bicycle|car_repair|locksmith|tool/.test(use)) return 'smithy';
  if (use) return 'shop';
  switch (kind) {
    case 'religious':
      return 'church';
    case 'commercial':
      return 'office';
    case 'civic':
      return 'school';
    case 'industrial':
    case 'small':
      return 'store';
    case 'barn':
      return 'barn';
    default:
      return 'living';
  }
}

/** The chest of a room holds what a village chest of that trade holds. */
function lootOf(room: Room, folk: string): string {
  const table =
    room === 'bakery' || room === 'food' || room === 'cafe'
      ? 'village_butcher'
      : room === 'books' || room === 'school' || room === 'office'
        ? 'village_cartographer'
        : room === 'church'
          ? 'village_temple'
          : room === 'smithy'
            ? 'village_toolsmith'
            : room === 'store' || room === 'barn'
              ? 'village_shepherd'
              : room === 'bank'
                ? 'village_armorer'
                : `village_${folk}_house`;
  return `minecraft:chests/village/${table}`;
}

export interface InteriorCounts {
  furnished: number;
  stairs: number;
  chests: number;
  beds: number;
}

export function furnishInteriors(m: WorldModel): InteriorCounts {
  const counts: InteriorCounts = { furnished: 0, stairs: 0, chests: 0, beds: 0 };
  if (m.scale !== 1 || m.bBase.length === 0) return counts;
  const { w, n, bld, look } = m;
  const folk =
    look.name === 'arid'
      ? 'desert'
      : look.name === 'nordic'
        ? 'snowy'
        : look.name === 'alpine'
          ? 'taiga'
          : look.name === 'africa' || look.name === 'south asia' || look.name === 'oceania'
            ? 'savanna'
            : 'plains';

  // The cells inside each building.
  const rooms = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const tag = bld[i];
    if (tag === 0 || (m.wallJoin[i] & WALL) !== 0 || m.bldFloor.has(i)) continue;
    let list = rooms.get(tag);
    if (!list) rooms.set(tag, (list = []));
    list.push(i);
  }
  const place = (x: number, y: number, z: number, id: number, loot?: string) => {
    m.setVoxel(x, y, z, id);
    const entity = B.BLOCK_ENTITY_OF.get(id);
    if (entity) m.addBlockEntity(entity, x, y, z, loot ? { LootTable: loot } : {});
  };

  for (const [tag, cells] of rooms) {
    const b = tag - 1;
    const style = m.bStyle[b] & 15;
    const base = m.bBase[b];
    const top = m.bTop[b];
    const height = top - base;
    if (style === STYLE.CANOPY || style === STYLE.GLASS || style === STYLE.COMPACT || cells.length < 4 || height < 3) continue;
    const storeyed = style === STYLE.HOUSE || style === STYLE.OFFICE || style === STYLE.CURTAIN;
    const storey = style === STYLE.CURTAIN ? 4 : 3;
    const floors = storeyed ? Math.max(1, Math.floor(height / storey)) : 1;
    const inside = new Set(cells);
    const seed = hash2(m.bGroup[b], b, 95);
    const kind = m.bKind[b];
    const ground = roomOf(m.bUse[b], kind);

    // Keep clear: in front of doors and behind shop windows.
    const keep = new Set<number>();
    for (const i of cells) {
      for (const [dx, dz] of SIDES) {
        const j = i + dz * w + dx;
        if (bld[j] === tag && (m.doors.has(j) || (m.wallJoin[j] & SHOP_FRONT) !== 0)) keep.add(i);
      }
    }

    // --- Stairs: a square of four cells, a step in each, turning as it climbs ---
    if (storeyed && floors > 1) {
      let well = -1;
      let wellRank = Infinity;
      for (const i of cells) {
        if (!inside.has(i + 1) || !inside.has(i + w) || !inside.has(i + w + 1) || keep.has(i) || keep.has(i + 1) || keep.has(i + w) || keep.has(i + w + 1)) continue;
        // In a corner if there is one: the more of its own walls a well touches, the less room it costs.
        let walls = 0;
        for (const c of [i, i + 1, i + w, i + w + 1]) for (const [dx, dz] of SIDES) if ((m.wallJoin[c + dz * w + dx] & WALL) !== 0) walls++;
        const rank = -walls * 1000 + (hash2(i % w, (i / w) | 0, seed) % 1000);
        if (rank < wellRank) {
          wellRank = rank;
          well = i;
        }
      }
      if (well >= 0) {
        const wood = style === STYLE.HOUSE;
        const steps = B.ROOF_SET_OF.get(wood ? B.OAK_PLANKS : B.STONE_BRICKS)!.stairs;
        // Round the square: east, south, west, north. Each step rises towards the next cell.
        const round: [number, number][] = [
          [well, 1],
          [well + 1, 2],
          [well + w + 1, 3],
          [well + w, 0],
        ];
        for (let f = 0; f + 1 < floors; f++) {
          for (let s = 0; s < storey; s++) {
            const [cell, facing] = round[s];
            place(cell % w, base + f * storey + 1 + s, (cell / w) | 0, steps[facing]);
          }
          counts.stairs++;
        }
        // Headroom: the floors above are open over all but the landing.
        for (let s = 0; s < storey - 1; s++) m.wallJoin[round[s][0]] |= STAIR_OPEN;
        for (const [cell] of round) keep.add(cell);
        for (const [cell] of round) for (const [dx, dz] of SIDES) keep.add(cell + dz * w + dx);
      }
    }

    // --- Light in every ceiling ---
    // Rooms are two blocks high, so a lamp cannot hang: it is let into the floor above. Under
    // the roof itself there is only light, with no lamp to show through from above.
    const pitched = (m.bStyle[b] & PITCHED_FLAG) !== 0;
    const lamp = (i: number) => {
      const x = i % w;
      const z = (i / w) | 0;
      if ((m.wallJoin[i] & STAIR_OPEN) !== 0) return;
      if (!storeyed) {
        m.setVoxel(x, top - 1, z, B.LIGHT);
        return;
      }
      for (let f = 0; f < floors; f++) {
        const ceiling = base + (f + 1) * storey;
        if (ceiling < top || (ceiling === top && pitched)) m.setVoxel(x, ceiling, z, B.CEILING_LAMP);
        else m.setVoxel(x, Math.min(top, ceiling) - 1, z, B.LIGHT);
      }
    };
    let lit = false;
    for (const i of cells) {
      if ((i % w) % 5 !== 2 || ((i / w) | 0) % 5 !== 2) continue;
      lamp(i);
      lit = true;
    }
    // A small room may have no cell on that grid: it gets one lamp all the same.
    if (!lit) lamp(cells[cells.length >> 1]);

    // --- Furniture, the lowest storeys of tall buildings only ---
    const furnishedFloors = Math.min(floors, 5);
    for (let f = 0; f < furnishedFloors; f++) {
      const y = base + f * storey + 1;
      // A shop has a flat or an office over it; a house its bedrooms.
      const room: Room = f === 0 ? ground : ground === 'living' || style === STYLE.HOUSE ? 'bedroom' : kind === 'apartments' ? (f % 2 === 0 ? 'living' : 'bedroom') : 'office';
      const things = ALONG[room];
      let chest = false;
      const used = new Set<number>();
      for (const i of cells) {
        if (keep.has(i) || used.has(i)) continue;
        const x = i % w;
        const z = (i / w) | 0;
        // Against which wall, if any.
        let wall = -1;
        for (let side = 0; side < 4; side++)
          if ((m.wallJoin[i + SIDES[side][1] * w + SIDES[side][0]] & WALL) !== 0 && bld[i + SIDES[side][1] * w + SIDES[side][0]] === tag) wall = side;
        const roll = hash2(x, z, seed + f * 7);
        if (wall < 0) {
          // Out in the room: tables and chairs where people eat, desks where they learn, pews where they pray, a rug at home.
          if (room === 'cafe' && x % 3 === 1 && z % 3 === 1) {
            place(x, y, z, B.OAK_FENCE[0]);
            place(x, y + 1, z, B.OAK_PRESSURE_PLATE);
          } else if ((room === 'school' || room === 'church') && z % 2 === 0 && x % 4 !== 0) {
            place(x, y, z, B.ROOF_SET_OF.get(B.OAK_PLANKS)!.stairs[2]);
          } else if (room === 'living' && roll % 100 < 55) {
            place(x, y, z, B.CARPETS[seed % B.CARPETS.length]);
          } else if ((room === 'shop' || room === 'food' || room === 'books') && x % 4 === 1 && z % 2 === 0) {
            place(x, y, z, room === 'books' ? B.BOOKSHELF : B.BARREL);
          }
          continue;
        }
        if (roll % 100 >= 42) continue;
        const into = (wall + 2) % 4;
        used.add(i);
        if (room === 'bedroom' && roll % 7 < 3) {
          // A bed with its head to the wall, if there is room for its foot.
          const foot = i + SIDES[into][1] * w + SIDES[into][0];
          if (inside.has(foot) && !keep.has(foot) && !used.has(foot)) {
            const bed = B.BEDS[(roll >>> 8) % B.BEDS.length];
            place(x, y, z, bed.head[wall]);
            place(foot % w, y, (foot / w) | 0, bed.foot[wall]);
            used.add(foot);
            counts.beds++;
            continue;
          }
        }
        const thing = things[(roll >>> 8) % things.length];
        const id = Array.isArray(thing) ? thing[into] : thing;
        if (Array.isArray(thing) && thing === B.CHEST) {
          if (chest) continue;
          chest = true;
          counts.chests++;
          place(x, y, z, id, lootOf(room, folk));
        } else {
          place(x, y, z, id);
          // Something small on top of what is flat-topped.
          if ((thing === B.BARREL || thing === B.BOOKSHELF || thing === B.CRAFTING_TABLE) && roll % 5 === 0)
            place(x, y + 1, z, room === 'bakery' || room === 'cafe' ? B.CAKE : B.POTTED_PLANTS[(roll >>> 12) % B.POTTED_PLANTS.length]);
        }
      }
    }
    // A church has its bell; the tallest part of it, that is.
    if (kind === 'religious' && (m.bStyle[b] & PITCHED_FLAG) === 0 && height >= 12 && cells.length <= 80) {
      const i = cells[cells.length >> 1];
      place(i % w, top - 1, (i / w) | 0, B.BELL);
    }
    counts.furnished++;
  }
  return counts;
}

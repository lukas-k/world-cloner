// The world as Minecraft: Bedrock Edition keeps it (phones, tablets, consoles,
// Windows): the same blocks under Bedrock's names, sixteen by sixteen by
// sixteen at a time, in a LevelDB, with a level.dat beside it.
//
// What a Bedrock world of this project has not: the things that exist only
// as entities in Java Edition. Names and numbers to read, cars, wires, the
// maps on the board, villagers and animals, and the goals. Blocks, biomes,
// the insides of buildings, chests, beds and the guide's book are there.
import { strToU8, type Zippable } from 'fflate';
import { BEDROCK_BIOMES, BEDROCK_BLOCKS } from './bedrockBlocks';
import { blockKey } from './bedrockKey';
import * as B from './blocks';
import { DbWriter, type DbRecord } from './leveldb';
import { byte, float, int, long, type Nbt, NbtWriter, short, writeNbt } from './nbt';

/** The Bedrock version the block names are those of, as the game counts it: 1.26.70. */
const GAME_VERSION = [1, 26, 70, 0, 0];
const BLOCK_VERSION = (1 << 24) | (26 << 16) | (70 << 8) | 1;
/** How chunks are laid down since 1.18.30. */
const CHUNK_VERSION = 40;

const TAG_DATA_3D = 43;
const TAG_VERSION = 44;
const TAG_SUBCHUNK = 47;
const TAG_BLOCK_ENTITIES = 49;
const TAG_FINALIZED = 54;

/** How many bits a block of a subchunk may take; Bedrock knows no others. */
const BIT_SIZES = [1, 2, 3, 4, 5, 6, 8, 16];

const BED_COLOURS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
/** What Bedrock calls the data that goes with a block, by Java's name for it. */
const BLOCK_ENTITY: Record<string, string> = {
  'minecraft:chest': 'Chest',
  'minecraft:bed': 'Bed',
  'minecraft:lectern': 'Lectern',
  'minecraft:furnace': 'Furnace',
  'minecraft:smoker': 'Smoker',
  'minecraft:blast_furnace': 'BlastFurnace',
  'minecraft:barrel': 'Barrel',
  'minecraft:brewing_stand': 'BrewingStand',
  'minecraft:jukebox': 'Jukebox',
  'minecraft:bell': 'Bell',
};

/** A block of a palette, as Bedrock writes it: its name, its states, and the version whose names these are. */
function paletteEntry(name: string, states: Readonly<Record<string, string | number | boolean>> = {}): Uint8Array {
  const nbt = new NbtWriter(256, true);
  const typed: { [key: string]: Nbt } = {};
  for (const [key, value] of Object.entries(states)) typed[key] = typeof value === 'boolean' ? byte(value) : typeof value === 'number' ? int(value) : value;
  writeNbt(nbt, '', { name, states: typed, version: int(BLOCK_VERSION) });
  return nbt.bytes().slice();
}

/** A page of a Java book as plain text, bold kept, links dropped: Bedrock's books have no links. */
function plain(page: unknown): string {
  if (typeof page === 'string') return page;
  if (Array.isArray(page)) return page.map(plain).join('');
  if (page && typeof page === 'object') {
    const part = page as { text?: string; bold?: boolean; extra?: unknown[] };
    const text = (part.text ?? '') + (part.extra ? part.extra.map(plain).join('') : '');
    return part.bold ? `§l${text}§r` : text;
  }
  return '';
}

/** A Java written book as the item Bedrock knows, or null when it is none. */
function bedrockBook(item: Nbt | undefined): { [key: string]: Nbt } | null {
  const content = (item as { components?: { [key: string]: Nbt } } | undefined)?.components?.['minecraft:written_book_content'] as
    { title?: { raw?: string }; author?: string; pages?: { raw?: string }[] } | undefined;
  if (!content?.pages) return null;
  const pages = content.pages.map((page) => {
    let text = '';
    try {
      text = plain(JSON.parse(page.raw ?? '""'));
    } catch {
      text = page.raw ?? '';
    }
    return { text, photoname: '' };
  });
  return {
    Name: 'minecraft:written_book',
    Count: byte(1),
    Damage: short(0),
    WasPickedUp: byte(0),
    tag: { author: content.author ?? '', title: content.title?.raw ?? '', generation: int(0), xuid: '', pages },
  };
}

export interface BedrockLevel {
  name: string;
  /** 0 = survival, 1 = creative */
  gameType: 0 | 1;
  spawn: { x: number; y: number; z: number };
  lastPlayedMs: number;
}

export class BedrockWriter {
  private db = new DbWriter();
  /** Palette entries by the number of the block in src/gen/blocks.ts, made when first needed. */
  private entries: (Uint8Array | undefined)[] = [];
  private water = paletteEntry('minecraft:water', { liquid_depth: 0 });
  private air = paletteEntry('minecraft:air');
  /** Blocks that stand in water without saying so: Bedrock wants the water written beside them. */
  private wet: Uint8Array;
  private isAir: Uint8Array;

  constructor() {
    this.wet = new Uint8Array(B.BLOCK_COUNT);
    this.isAir = new Uint8Array(B.BLOCK_COUNT);
    B.BLOCKS.forEach((block, id) => {
      if (/^minecraft:(seagrass|tall_seagrass|kelp|kelp_plant)$/.test(block.name) || block.props?.waterlogged === 'true') this.wet[id] = 1;
      if (BEDROCK_BLOCKS[blockKey(block.name, block.props)]?.[0] === 'minecraft:air') this.isAir[id] = 1;
    });
  }

  private entry(id: number): Uint8Array {
    let bytes = this.entries[id];
    if (!bytes) {
      const block = B.BLOCKS[id];
      const mapped = BEDROCK_BLOCKS[blockKey(block.name, block.props)];
      // A block without a Bedrock name would be a hole in the table; the tests keep it whole.
      bytes = mapped ? paletteEntry(mapped[0], mapped[1]) : this.air;
      this.entries[id] = bytes;
    }
    return bytes;
  }

  /** One layer of a subchunk: every block as a number into a list of the blocks that occur. */
  private layer(indices: Uint16Array, palette: Uint8Array[]): Uint8Array {
    const bits = BIT_SIZES.find((size) => 1 << size >= palette.length) ?? 16;
    const perWord = Math.floor(32 / bits);
    const words = Math.ceil(4096 / perWord);
    let size = 1 + words * 4 + 4;
    for (const entry of palette) size += entry.length;
    const out = new Uint8Array(size);
    const view = new DataView(out.buffer);
    out[0] = bits << 1;
    for (let word = 0; word < words; word++) {
      let packed = 0;
      const start = word * perWord;
      for (let k = 0; k < perWord && start + k < 4096; k++) packed |= indices[start + k] << (k * bits);
      view.setUint32(1 + word * 4, packed >>> 0, true);
    }
    let at = 1 + words * 4;
    view.setInt32(at, palette.length, true);
    at += 4;
    for (const entry of palette) {
      out.set(entry, at);
      at += entry.length;
    }
    return out;
  }

  /**
   * Take one chunk. `blocks` is the chunk as Java Edition orders it (height,
   * then north to south, then west to east, from the bottom of the world);
   * `heights` the top block of each column; `biomes` one for each four by four
   * columns; `blockEntities` what Java would keep beside its blocks.
   */
  chunk(cx: number, cz: number, blocks: Uint16Array, heights: Int16Array, biomes: Uint8Array, blockEntities: { [key: string]: Nbt }[] = []) {
    const key = (tag: number, sub?: number) => {
      const out = new Uint8Array(sub === undefined ? 9 : 10);
      const view = new DataView(out.buffer);
      view.setInt32(0, cx, true);
      view.setInt32(4, cz, true);
      out[8] = tag;
      if (sub !== undefined) out[9] = sub & 0xff;
      return out;
    };
    const records: DbRecord[] = [
      { key: key(TAG_VERSION), value: new Uint8Array([CHUNK_VERSION]) },
      { key: key(TAG_FINALIZED), value: new Uint8Array([2, 0, 0, 0]) },
    ];

    const indices = new Uint16Array(4096);
    const wetIndices = new Uint16Array(4096);
    const local = new Int16Array(B.BLOCK_COUNT);
    for (let section = 0; section < B.SECTION_COUNT; section++) {
      const base = section * 16;
      local.fill(-1);
      const palette: Uint8Array[] = [];
      let solid = false;
      let wet = false;
      for (let y = 0; y < 16; y++) {
        const row = (base + y) << 8;
        for (let z = 0; z < 16; z++) {
          for (let x = 0; x < 16; x++) {
            const id = blocks[row | (z << 4) | x];
            let index = local[id];
            if (index < 0) {
              index = palette.length;
              local[id] = index;
              palette.push(this.entry(id));
            }
            // Bedrock counts east, then south, then up.
            const at = (x << 8) | (z << 4) | y;
            indices[at] = index;
            if (!this.isAir[id]) solid = true;
            if (this.wet[id]) {
              wetIndices[at] = 1;
              wet = true;
            } else wetIndices[at] = 0;
          }
        }
      }
      if (!solid) continue;
      const first = this.layer(indices, palette);
      const second = wet ? this.layer(wetIndices, [this.air, this.water]) : null;
      const value = new Uint8Array(3 + first.length + (second?.length ?? 0));
      value[0] = 9;
      value[1] = second ? 2 : 1;
      value[2] = (section + B.MIN_SECTION) & 0xff;
      value.set(first, 3);
      if (second) value.set(second, 3 + first.length);
      records.push({ key: key(TAG_SUBCHUNK, section + B.MIN_SECTION), value });
    }

    // Heights of the columns from the bottom of the world, then the biomes of every subchunk from the bottom up.
    const same = biomes.every((b) => b === biomes[0]);
    let biomeLayer: Uint8Array;
    if (same) {
      biomeLayer = new Uint8Array(5);
      biomeLayer[0] = 1;
      new DataView(biomeLayer.buffer).setInt32(1, BEDROCK_BIOMES[biomes[0]] ?? 1, true);
    } else {
      const ids = [...new Set(biomes)];
      const bits = BIT_SIZES.find((size) => 1 << size >= ids.length) ?? 16;
      const perWord = Math.floor(32 / bits);
      const words = Math.ceil(4096 / perWord);
      biomeLayer = new Uint8Array(1 + words * 4 + 4 + ids.length * 4);
      const view = new DataView(biomeLayer.buffer);
      biomeLayer[0] = (bits << 1) | 1;
      for (let word = 0; word < words; word++) {
        let packed = 0;
        for (let k = 0; k < perWord && word * perWord + k < 4096; k++) {
          const at = word * perWord + k;
          const x = at >> 8;
          const z = (at >> 4) & 15;
          packed |= ids.indexOf(biomes[(z >> 2) * 4 + (x >> 2)]) << (k * bits);
        }
        view.setUint32(1 + word * 4, packed >>> 0, true);
      }
      view.setInt32(1 + words * 4, ids.length, true);
      ids.forEach((id, k) => view.setInt32(1 + words * 4 + 4 + k * 4, BEDROCK_BIOMES[id] ?? 1, true));
    }
    const data3d = new Uint8Array(512 + biomeLayer.length * B.SECTION_COUNT + 1);
    const view3d = new DataView(data3d.buffer);
    for (let col = 0; col < 256; col++) view3d.setInt16(col * 2, Math.max(0, heights[col] - B.MIN_Y + 1), true);
    for (let section = 0; section < B.SECTION_COUNT; section++) data3d.set(biomeLayer, 512 + section * biomeLayer.length);
    // One more than there are subchunks, as the game writes: "as below".
    data3d[data3d.length - 1] = 0xff;
    records.push({ key: key(TAG_DATA_3D), value: data3d });

    if (blockEntities.length > 0) {
      const nbt = new NbtWriter(1024, true);
      for (const entity of blockEntities) {
        const id = BLOCK_ENTITY[entity.id as string];
        if (!id) continue;
        const x = (entity.x as { value: number }).value;
        const y = (entity.y as { value: number }).value;
        const z = (entity.z as { value: number }).value;
        const data: { [key: string]: Nbt } = { id, x: int(x), y: int(y), z: int(z), isMovable: byte(1) };
        if (id === 'Bed') {
          const name = B.BLOCKS[blocks[((y - B.MIN_Y) << 8) | ((z & 15) << 4) | (x & 15)]]?.name ?? '';
          data.color = byte(Math.max(0, BED_COLOURS.indexOf(name.replace('minecraft:', '').replace('_bed', ''))));
        } else if (id === 'Lectern') {
          const book = bedrockBook(entity.Book);
          if (book) {
            data.book = book;
            data.hasBook = byte(1);
            data.page = int(0);
            data.totalPages = int((book.tag as { pages: Nbt[] }).pages.length);
          }
        } else if (id === 'Chest' || id === 'Barrel') {
          // What Java would fill from a list of loot stays empty; the guide's book is carried over.
          const items: { [key: string]: Nbt }[] = [];
          for (const item of (entity.Items as { [key: string]: Nbt }[] | undefined) ?? []) {
            const book = bedrockBook(item);
            if (book) items.push({ ...book, Slot: byte((item.Slot as { value: number }).value) });
          }
          data.Items = items;
          data.Findable = byte(0);
        }
        writeNbt(nbt, '', data);
      }
      if (nbt.bytes().length > 0) records.push({ key: key(TAG_BLOCK_ENTITIES), value: nbt.bytes().slice() });
    }
    this.db.addGroup(records);
  }

  /** The files of the world, as they lie in a .mcworld archive. */
  files(level: BedrockLevel): Zippable {
    const nbt = new NbtWriter(4096, true);
    const version = GAME_VERSION.map((n) => int(n));
    writeNbt(nbt, '', {
      StorageVersion: int(10),
      lastOpenedWithVersion: version,
      MinimumCompatibleClientVersion: version,
      InventoryVersion: GAME_VERSION.slice(0, 3).join('.'),
      baseGameVersion: '*',
      LevelName: level.name,
      GameType: int(level.gameType),
      Difficulty: int(1),
      // A flat world of nothing: outside the chunks written there is only air.
      Generator: int(2),
      FlatWorldLayers: JSON.stringify({
        biome_id: 1,
        block_layers: [{ block_name: 'minecraft:air', count: 1 }],
        encoding_version: 6,
        structure_options: null,
        world_version: 'version.post_1_18',
      }),
      RandomSeed: long(0),
      SpawnX: int(level.spawn.x),
      SpawnY: int(level.spawn.y),
      SpawnZ: int(level.spawn.z),
      // Early morning, as in the Java world.
      Time: long(500),
      currentTick: long(0),
      LastPlayed: long(Math.floor(level.lastPlayedMs / 1000)),
      commandsEnabled: byte(1),
      hasBeenLoadedInCreative: byte(level.gameType),
      // With its coordinates shown, the book's list of places can be walked to.
      showcoordinates: byte(1),
      dodaylightcycle: byte(1),
      doweathercycle: byte(1),
      domobspawning: byte(1),
      spawnradius: int(0),
      spawnMobs: byte(1),
      rainLevel: float(0),
      lightningLevel: float(0),
      IsCreatedInEditor: byte(0),
      isFromLockedTemplate: byte(0),
      isFromWorldTemplate: byte(0),
    });
    const body = nbt.bytes();
    const file = new Uint8Array(8 + body.length);
    const view = new DataView(file.buffer);
    view.setInt32(0, 10, true);
    view.setInt32(4, body.length, true);
    file.set(body, 8);
    return { 'level.dat': file, 'levelname.txt': strToU8(level.name), db: this.db.files() };
  }
}

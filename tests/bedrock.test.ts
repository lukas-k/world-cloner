import { inflateSync, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { BedrockWriter } from '../src/gen/bedrock';
import { BEDROCK_BIOMES, BEDROCK_BLOCKS } from '../src/gen/bedrockBlocks';
import { blockKey } from '../src/gen/bedrockKey';
import { BIOMES } from '../src/gen/biome';
import * as B from '../src/gen/blocks';
import { CHUNK_VOLUME } from '../src/gen/chunk';
import { generateWorld } from '../src/gen/generate';
import { crc32c, DbWriter } from '../src/gen/leveldb';
import { byte, int, type NbtValue, readNbt } from '../src/gen/nbt';
import { gridSize } from '../src/lib/geo';

type Compound = { [key: string]: NbtValue };

/** Read a table file back: every block checked against its checksum, unsqueezed, its entries listed. */
function readTable(table: Uint8Array): { key: Uint8Array; value: Uint8Array }[] {
  const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
  const end = table.length;
  expect([...table.subarray(end - 8)]).toEqual([0x57, 0xfb, 0x80, 0x8b, 0x24, 0x75, 0x47, 0xdb]);
  let pos = end - 48;
  const varint = (bytes: Uint8Array, at: { p: number }) => {
    let value = 0;
    let scale = 1;
    for (;;) {
      const b = bytes[at.p++];
      value += (b & 0x7f) * scale;
      if (b < 0x80) return value;
      scale *= 128;
    }
  };
  const at = { p: pos };
  varint(table, at);
  varint(table, at);
  const indexOffset = varint(table, at);
  const indexSize = varint(table, at);
  const masked = (crc: number) => ((((crc >>> 15) | (crc << 17)) >>> 0) + 0xa282ead8) >>> 0;
  const block = (offset: number, size: number) => {
    const body = table.subarray(offset, offset + size);
    const kind = table[offset + size];
    expect(view.getUint32(offset + size + 1, true)).toBe(masked(crc32c(body, table.subarray(offset + size, offset + size + 1))));
    const contents = kind === 4 ? inflateSync(body) : body;
    const inner = new DataView(contents.buffer, contents.byteOffset, contents.byteLength);
    const restarts = inner.getUint32(contents.length - 4, true);
    const entries: { key: Uint8Array; value: Uint8Array }[] = [];
    const p = { p: 0 };
    const stop = contents.length - 4 - restarts * 4;
    while (p.p < stop) {
      expect(varint(contents, p)).toBe(0);
      const keyLength = varint(contents, p);
      const valueLength = varint(contents, p);
      entries.push({ key: contents.subarray(p.p, p.p + keyLength), value: contents.subarray(p.p + keyLength, p.p + keyLength + valueLength) });
      p.p += keyLength + valueLength;
    }
    return entries;
  };
  pos = 0;
  const out: { key: Uint8Array; value: Uint8Array }[] = [];
  for (const handle of block(indexOffset, indexSize)) {
    const h = { p: 0 };
    const offset = varint(handle.value, h);
    const size = varint(handle.value, h);
    for (const entry of block(offset, size)) out.push({ key: entry.key.subarray(0, entry.key.length - 8), value: entry.value });
  }
  return out;
}

const chunkKey = (x: number, z: number, tag: number, sub?: number) => {
  const out = new Uint8Array(sub === undefined ? 9 : 10);
  const view = new DataView(out.buffer);
  view.setInt32(0, x, true);
  view.setInt32(4, z, true);
  out[8] = tag;
  if (sub !== undefined) out[9] = sub & 0xff;
  return out;
};
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

/** The blocks of one layer of a subchunk, by name, in Bedrock's order (east, south, up). */
function readLayer(data: Uint8Array, from: number): { names: string[]; states: Compound[]; indices: Uint16Array; end: number } {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const bits = data[from] >> 1;
  const perWord = Math.floor(32 / bits);
  const words = Math.ceil(4096 / perWord);
  const indices = new Uint16Array(4096);
  for (let i = 0; i < 4096; i++) indices[i] = (view.getUint32(from + 1 + Math.floor(i / perWord) * 4, true) >>> ((i % perWord) * bits)) & ((1 << bits) - 1);
  let pos = from + 1 + words * 4;
  const count = view.getInt32(pos, true);
  pos += 4;
  const names: string[] = [];
  const states: Compound[] = [];
  for (let k = 0; k < count; k++) {
    const entry = readNbt(data, true, pos);
    names.push(entry.value.name as string);
    states.push(entry.value.states as Compound);
    expect(entry.value.version).toBe((1 << 24) | (26 << 16) | (70 << 8) | 1);
    pos = entry.end;
  }
  return { names, states, indices, end: pos };
}

describe('the table of Bedrock names', () => {
  it('has every block that is built, and every biome', () => {
    const missing = B.BLOCKS.filter((block) => !BEDROCK_BLOCKS[blockKey(block.name, block.props)]).map((block) => blockKey(block.name, block.props));
    // A block added to blocks.ts needs scripts/bedrock-blocks.ts run again.
    expect(missing).toEqual([]);
    expect(BEDROCK_BIOMES).toHaveLength(BIOMES.length);
    expect(BEDROCK_BLOCKS[blockKey('minecraft:oak_stairs', { facing: 'north', half: 'bottom', shape: 'straight', waterlogged: 'false' })]?.[0] ?? 'minecraft:oak_stairs').toBe(
      'minecraft:oak_stairs',
    );
    // Names that differ between the editions come out as Bedrock's.
    expect(BEDROCK_BLOCKS['minecraft:sugar_cane[age=0]']?.[0] ?? BEDROCK_BLOCKS['minecraft:sugar_cane']?.[0]).toBe('minecraft:reeds');
    const barrier = B.BLOCKS[B.BARRIER];
    expect(BEDROCK_BLOCKS[blockKey(barrier.name, barrier.props)][0]).toBe('minecraft:air');
  });
});

describe('the database', () => {
  it('writes one sorted table that reads back whole, with its manifest', () => {
    const db = new DbWriter();
    const value = (x: number, z: number, sub: number) => new Uint8Array(500).fill((x * 31 + z * 7 + sub) & 0xff);
    // Given out of order, and with coordinates below zero, which sort after those above as bytes.
    for (const x of [3, -2, 0, -1, 2, 1]) {
      for (const z of [1, -1, 0]) {
        db.addGroup([
          { key: chunkKey(x, z, 47, 1), value: value(x, z, 1) },
          { key: chunkKey(x, z, 44), value: new Uint8Array([40]) },
          { key: chunkKey(x, z, 47, -1), value: value(x, z, -1) },
        ]);
      }
    }
    const files = db.files();
    expect(Object.keys(files).sort()).toEqual(['000005.ldb', 'CURRENT', 'MANIFEST-000002']);
    expect(new TextDecoder().decode(files.CURRENT)).toBe('MANIFEST-000002\n');
    expect(new TextDecoder().decode(files['MANIFEST-000002'])).toContain('leveldb.BytewiseComparator');
    const entries = readTable(files['000005.ldb']);
    expect(entries).toHaveLength(54);
    for (let k = 1; k < entries.length; k++) {
      const a = entries[k - 1].key;
      const b = entries[k].key;
      let order = 0;
      for (let i = 0; i < Math.min(a.length, b.length) && order === 0; i++) order = a[i] - b[i];
      expect(order || a.length - b.length).toBeLessThan(0);
    }
    const found = entries.find((e) => same(e.key, chunkKey(-2, -1, 47, -1)))!;
    expect(same(found.value, value(-2, -1, -1))).toBe(true);
    // An empty world is a database too.
    expect(Object.keys(new DbWriter().files()).sort()).toEqual(['CURRENT', 'MANIFEST-000002']);
  });

  it('computes the checksum LevelDB checks', () => {
    // The standard test value of CRC-32C.
    expect(crc32c(new TextEncoder().encode('123456789'))).toBe(0xe3069283);
  });
});

describe('a chunk in Bedrock', () => {
  const blocks = new Uint16Array(CHUNK_VOLUME).fill(B.AIR);
  const at = (x: number, y: number, z: number) => ((y - B.MIN_Y) << 8) | (z << 4) | x;
  for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) blocks[at(x, 70, z)] = B.GRASS_BLOCK;
  const stair = B.BLOCKS.findIndex((b) => b.name === 'minecraft:oak_stairs' && b.props?.facing === 'east');
  const bed = B.BEDS.find((b) => B.BLOCKS[b.head[0]].name === 'minecraft:red_bed')!;
  blocks[at(3, 71, 5)] = stair;
  blocks[at(9, 71, 2)] = bed.head[0];
  blocks[at(1, 71, 1)] = B.SEAGRASS;
  blocks[at(12, 71, 12)] = B.LECTERN_BOOK[0];
  const heights = new Int16Array(256).fill(70);
  const biomes = new Uint8Array(16).fill(BIOMES.indexOf('minecraft:forest'));
  const book = {
    id: 'minecraft:written_book',
    count: int(1),
    components: {
      'minecraft:written_book_content': { title: { raw: 'Town' }, author: 'World Cloner', pages: [{ raw: JSON.stringify(['', { text: 'Town', bold: true }, '\nA place.']) }] },
    },
  };
  const writer = new BedrockWriter();
  writer.chunk(-3, 2, blocks, heights, biomes, [
    { id: 'minecraft:bed', x: int(-48 + 9), y: int(71), z: int(32 + 2), keepPacked: byte(0) },
    { id: 'minecraft:lectern', x: int(-48 + 12), y: int(71), z: int(32 + 12), keepPacked: byte(0), Book: book, Page: int(0) },
    { id: 'minecraft:chest', x: int(-48), y: int(71), z: int(32), keepPacked: byte(0), LootTable: 'minecraft:chests/village/village_plains_house' },
  ]);
  const files = writer.files({ name: 'Town', gameType: 1, spawn: { x: 1, y: 72, z: 2 }, lastPlayedMs: 1_700_000_000_000 });
  const entries = readTable((files.db as Record<string, Uint8Array>)['000005.ldb']);
  const record = (tag: number, sub?: number) => entries.find((e) => same(e.key, chunkKey(-3, 2, tag, sub)))?.value;

  it('writes only the subchunks that hold something, in Bedrock’s order and under Bedrock’s names', () => {
    expect(record(44)).toEqual(new Uint8Array([40]));
    expect(entries.filter((e) => e.key[8] === 47)).toHaveLength(1);
    // Height 64 to 79 is the ninth subchunk from the bottom, number 4.
    const sub = record(47, 4)!;
    expect([sub[0], sub[1], sub[2]]).toEqual([9, 2, 4]);
    const first = readLayer(sub, 3);
    const block = (x: number, y: number, z: number) => first.names[first.indices[(x << 8) | (z << 4) | (y - 64)]];
    expect(block(0, 70, 0)).toBe('minecraft:grass_block');
    expect(block(3, 71, 5)).toBe('minecraft:oak_stairs');
    expect(block(5, 71, 3)).toBe('minecraft:air');
    expect(block(9, 71, 2)).toBe('minecraft:bed');
    expect(first.states[first.names.indexOf('minecraft:oak_stairs')]).toMatchObject({ weirdo_direction: 0, upside_down_bit: 0 });
    // Seagrass stands in water, which Bedrock keeps in a layer of its own.
    const second = readLayer(sub, first.end);
    expect(second.names).toEqual(['minecraft:air', 'minecraft:water']);
    expect(second.indices[(1 << 8) | (1 << 4) | 7]).toBe(1);
    expect(second.indices.reduce((sum, v) => sum + v, 0)).toBe(1);
    expect(second.end).toBe(sub.length);
  });

  it('gives heights from the bottom of the world and the biome by Bedrock’s number', () => {
    const data = record(43)!;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    expect(view.getInt16(0, true)).toBe(70 + 64 + 1);
    // One biome throughout: a byte saying so and its number, for each of the 24 subchunks, then "as below".
    expect(data.length).toBe(512 + 24 * 5 + 1);
    expect(data[512]).toBe(1);
    expect(view.getInt32(513, true)).toBe(4);
    expect(data[data.length - 1]).toBe(0xff);
  });

  it('carries over what goes with blocks: the colour of a bed, the book on the lectern', () => {
    const data = record(49)!;
    const list: Compound[] = [];
    for (let pos = 0; pos < data.length;) {
      const entry = readNbt(data, true, pos);
      list.push(entry.value);
      pos = entry.end;
    }
    expect(list.map((e) => e.id)).toEqual(['Bed', 'Lectern', 'Chest']);
    expect(list[0]).toMatchObject({ x: -39, y: 71, z: 34, color: 14 });
    expect(list[1]).toMatchObject({ hasBook: 1, totalPages: 1 });
    const pages = ((list[1].book as Compound).tag as Compound).pages as Compound[];
    expect(pages[0].text).toBe('§lTown§r\nA place.');
    // What Java would fill from a list of loot is an empty chest here.
    expect(list[2].Items).toEqual([]);
  });

  it('describes the world to the game', () => {
    const level = files['level.dat'] as Uint8Array;
    const view = new DataView(level.buffer, level.byteOffset, level.byteLength);
    expect(view.getInt32(0, true)).toBe(10);
    expect(view.getInt32(4, true)).toBe(level.length - 8);
    const data = readNbt(level, true, 8).value;
    expect(data).toMatchObject({ LevelName: 'Town', GameType: 1, Generator: 2, SpawnX: 1, SpawnY: 72, SpawnZ: 2, StorageVersion: 10 });
    expect(data.lastOpenedWithVersion).toEqual([1, 26, 70, 0, 0]);
    expect(JSON.parse(data.FlatWorldLayers as string).block_layers).toEqual([{ block_name: 'minecraft:air', count: 1 }]);
  });
});

describe('a world for Bedrock Edition', () => {
  it('comes as a .mcworld with its files at the top', () => {
    const bbox = { west: 0, south: 0, east: 0.001, north: 0.001 };
    const size = gridSize(bbox, 1);
    const world = generateWorld({ bbox, scale: 1, name: 'Pocket', gameMode: 'creative', edition: 'bedrock' }, { elevation: new Float32Array(size.w * size.h).fill(50), osm: [] });
    expect(world.fileName).toBe('Pocket.mcworld');
    const names = Object.keys(unzipSync(world.zip))
      .filter((name) => !name.endsWith('/'))
      .sort();
    expect(names).toEqual(['db/000005.ldb', 'db/CURRENT', 'db/MANIFEST-000002', 'level.dat', 'levelname.txt']);
    const java = generateWorld({ bbox, scale: 1, name: 'Pocket', gameMode: 'creative' }, { elevation: new Float32Array(size.w * size.h).fill(50), osm: [] });
    expect(java.fileName).toBe('Pocket.zip');
    // The same world either way.
    expect(world.stats.chunks).toBe(java.stats.chunks);
    expect(world.stats.spawn).toEqual(java.stats.spawn);
  });
});

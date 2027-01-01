import { gunzipSync, unzlibSync } from 'fflate';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AIR, BLOCKS, GLASS, GRASS_BLOCK, STONE, WATER } from '../src/gen/blocks';
import { CHUNK_VOLUME, DATA_VERSION, writeChunkNbt } from '../src/gen/chunk';
import { buildLevelDat } from '../src/gen/level';
import { NbtWriter, type NbtValue, readNbt, TAG } from '../src/gen/nbt';
import { readRegionChunk, RegionWriter } from '../src/gen/region';

type Compound = { [key: string]: NbtValue };

/** Decode a section's block ids the way the game does, independent of the writer. */
export function decodeSection(section: Compound): string[] {
  const states = section.block_states as Compound;
  const palette = (states.palette as Compound[]).map((p) => p.Name as string);
  if (palette.length === 1) return new Array(4096).fill(palette[0]);
  const data = states.data as BigInt64Array;
  let bits = 4;
  while (1 << bits < palette.length) bits++;
  const perLong = Math.floor(64 / bits);
  const mask = (1n << BigInt(bits)) - 1n;
  const out: string[] = [];
  for (let i = 0; i < 4096; i++) {
    const long = BigInt.asUintN(64, data[Math.floor(i / perLong)]);
    out.push(palette[Number((long >> BigInt((i % perLong) * bits)) & mask)]);
  }
  return out;
}

describe('NBT', () => {
  it('round-trips every tag type we write', () => {
    const w = new NbtWriter(16);
    w.beginCompound('');
    w.byte('b', -3);
    w.short('s', 1234);
    w.int('i', -70000);
    w.long('l', 1798395977906);
    w.float('f', 0.5);
    w.double('d', 59999968);
    w.string('str', 'Zürich ⛏');
    w.intArray('ia', [1, -2, 3]);
    w.longArrayHalves('la', new Uint32Array([0xffffffff, 0x1, 0x2, 0x80000000]), 2);
    w.beginList('list', TAG.Compound, 2);
    w.int('n', 1);
    w.endCompound();
    w.int('n', 2);
    w.endCompound();
    w.beginList('empty', TAG.Compound, 0);
    w.endCompound();
    const { value } = readNbt(w.bytes());
    expect(value.b).toBe(-3);
    expect(value.s).toBe(1234);
    expect(value.i).toBe(-70000);
    expect(value.l).toBe(1798395977906n);
    expect(value.f).toBe(0.5);
    expect(value.d).toBe(59999968);
    expect(value.str).toBe('Zürich ⛏');
    expect(Array.from(value.ia as Int32Array)).toEqual([1, -2, 3]);
    expect(Array.from(value.la as BigInt64Array)).toEqual([0x1ffffffffn, BigInt.asIntN(64, 0x8000000000000002n)]);
    expect(value.list).toEqual([{ n: 1 }, { n: 2 }]);
    expect(value.empty).toEqual([]);
  });
});

describe('chunk', () => {
  it('stores blocks so that the game reads back what was put in', () => {
    const blocks = new Uint16Array(CHUNK_VOLUME).fill(AIR);
    // Section 0 uniform, section 1 with few block types, section 2 with every type (wide palette).
    blocks.fill(STONE, 0, 4096);
    for (let i = 0; i < 4096; i++) blocks[4096 + i] = [STONE, GRASS_BLOCK, WATER, GLASS][(i * 7) % 4];
    for (let i = 0; i < 4096; i++) blocks[8192 + i] = (i * 13) % BLOCKS.length;
    const nbt = readNbt(writeChunkNbt(new NbtWriter(), -3, 7, blocks)).value;
    expect(nbt.DataVersion).toBe(DATA_VERSION);
    expect(nbt.xPos).toBe(-3);
    expect(nbt.zPos).toBe(7);
    expect(nbt.yPos).toBe(-4);
    expect(nbt.Status).toBe('minecraft:full');
    const sections = nbt.sections as Compound[];
    expect(sections).toHaveLength(24);
    expect(sections.map((s) => s.Y)).toEqual(Array.from({ length: 24 }, (_, i) => i - 4));
    for (const s of [0, 1, 2, 3]) {
      const decoded = decodeSection(sections[s]);
      for (let i = 0; i < 4096; i++) expect(decoded[i]).toBe(BLOCKS[blocks[s * 4096 + i]].name);
    }
    // A few hundred block types need 9 bits: 7 entries per long (none spans two), 586 longs.
    const bits = Math.max(4, Math.ceil(Math.log2(BLOCKS.length)));
    expect(bits).toBeGreaterThanOrEqual(8);
    expect(((sections[2].block_states as Compound).data as BigInt64Array).length).toBe(Math.ceil(4096 / Math.floor(64 / bits)));
    expect((sections[2].biomes as Compound).palette).toEqual(['minecraft:plains']);
  });

  it('writes block properties into the palette', () => {
    const blocks = new Uint16Array(CHUNK_VOLUME).fill(AIR);
    const leaves = BLOCKS.findIndex((b) => b.name === 'minecraft:oak_leaves');
    blocks[5] = leaves;
    const sections = readNbt(writeChunkNbt(new NbtWriter(), 0, 0, blocks)).value.sections as Compound[];
    const palette = (sections[0].block_states as Compound).palette as Compound[];
    expect(palette).toContainEqual({ Name: 'minecraft:oak_leaves', Properties: { persistent: 'true' } });
  });
});

describe('block list', () => {
  it('only names blocks and block states that Java Edition 1.21.1 has', () => {
    const known = JSON.parse(readFileSync(new URL('./fixtures/blocks-1.21.1.json', import.meta.url), 'utf8')) as Record<string, Record<string, string[]>>;
    for (const block of BLOCKS) {
      const states = known[block.name.replace('minecraft:', '')];
      expect(states, block.name).toBeDefined();
      for (const [key, value] of Object.entries(block.props ?? {})) expect(states[key], `${block.name} ${key}`).toContain(value);
    }
  });
});

describe('region file', () => {
  it('finds each chunk again at its slot', () => {
    const region = new RegionWriter(-1, 0);
    const a = new Uint8Array(5000).fill(7);
    const b = new Uint8Array(10).fill(9);
    region.setChunk(-1, 0, a); // local (31, 0)
    region.setChunk(-32, 31, b); // local (0, 31)
    const file = region.build(1234);
    expect(region.fileName).toBe('r.-1.0.mca');
    expect(file.length % 4096).toBe(0);
    expect(file.length).toBe(4096 * (2 + 2 + 1));
    expect(Array.from(readRegionChunk(file, -1, 0)!)).toEqual(Array.from(a));
    expect(Array.from(readRegionChunk(file, -32, 31)!)).toEqual(Array.from(b));
    expect(readRegionChunk(file, -5, 5)).toBeNull();
  });
});

describe('level.dat', () => {
  it('describes an empty-outside creative world at the right spawn', () => {
    const raw = buildLevelDat({ name: 'Göttingen', gameType: 1, spawn: { x: 4, y: 70, z: -9 }, lastPlayedMs: 1700000000000 });
    const data = readNbt(gunzipSync(raw)).value.Data as Compound;
    expect(data.LevelName).toBe('Göttingen');
    expect(data.GameType).toBe(1);
    expect(data.allowCommands).toBe(1);
    expect([data.SpawnX, data.SpawnY, data.SpawnZ]).toEqual([4, 70, -9]);
    expect((data.Version as Compound).Name).toBe('1.21.1');
    const dims = (data.WorldGenSettings as Compound).dimensions as Compound;
    const overworld = ((dims['minecraft:overworld'] as Compound).generator as Compound).settings as Compound;
    expect(overworld.layers).toEqual([{ block: 'minecraft:air', height: 1 }]);
    expect(Object.keys(dims)).toEqual(['minecraft:overworld', 'minecraft:the_nether', 'minecraft:the_end']);
  });
});

export { unzlibSync };

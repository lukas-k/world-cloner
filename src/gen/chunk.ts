import { int, ints, type Nbt, NbtWriter, TAG, writeNbt } from './nbt';
import { AIR, BLOCKS, BLOCK_COUNT, MIN_SECTION, SECTION_COUNT, WORLD_HEIGHT } from './blocks';

/**
 * World format we write: Java Edition 1.21.1. Newer versions upgrade it. Older
 * ones cannot open it: 1.21 is what gives free-standing text, hanging signs and
 * a good hundred more blocks to build with.
 */
export const DATA_VERSION = 3955;
export const VERSION_NAME = '1.21.1';

/** Blocks of one chunk, index = ((y - MIN_Y) * 16 + z) * 16 + x. */
export const CHUNK_VOLUME = 16 * 16 * WORLD_HEIGHT;

export function chunkIndex(x: number, yFromBottom: number, z: number): number {
  return (((yFromBottom << 4) | z) << 4) | x;
}

// Scratch state reused across chunks to avoid per-section allocation.
const paletteSlot = new Int16Array(BLOCK_COUNT).fill(-1);
const paletteIds = new Uint16Array(BLOCK_COUNT);
const packed = new Uint32Array(2 * 1024); // worst case: 4096 entries at 12 bits is well below this

/**
 * Serialise one chunk to uncompressed NBT. `blocks` holds block ids for the
 * whole chunk column. Light is left for the game to compute (isLightOn = 0).
 */
export function writeChunkNbt(
  w: NbtWriter,
  cx: number,
  cz: number,
  blocks: Uint16Array,
  biomes?: { names: readonly string[]; cells: Uint8Array },
  blockEntities: { [key: string]: Nbt }[] = [],
): Uint8Array {
  // Biomes come in cells of 4 x 4 x 4; a column has one biome from top to bottom, so every section carries the same sixteen.
  let biomePalette: number[] = [0];
  let biomeData: Uint32Array | null = null;
  let biomeLongs = 0;
  if (biomes) {
    biomePalette = [...new Set(biomes.cells)];
    if (biomePalette.length > 1) {
      let bits = 1;
      while (1 << bits < biomePalette.length) bits++;
      const perLong = Math.floor(64 / bits);
      biomeLongs = Math.ceil(64 / perLong);
      biomeData = new Uint32Array(biomeLongs * 2);
      for (let index = 0; index < 64; index++) {
        const v = biomePalette.indexOf(biomes.cells[index & 15]);
        const long = Math.floor(index / perLong);
        const offset = (index % perLong) * bits;
        if (offset >= 32) biomeData[long * 2 + 1] |= v << (offset - 32);
        else {
          biomeData[long * 2] |= v << offset;
          if (offset + bits > 32) biomeData[long * 2 + 1] |= v >>> (32 - offset);
        }
      }
    }
  }
  w.reset();
  w.beginCompound('');
  w.int('DataVersion', DATA_VERSION);
  w.int('xPos', cx);
  w.int('yPos', MIN_SECTION);
  w.int('zPos', cz);
  w.string('Status', 'minecraft:full');
  w.long('LastUpdate', 0);
  w.long('InhabitedTime', 0);
  w.byte('isLightOn', 0);

  w.beginList('sections', TAG.Compound, SECTION_COUNT);
  for (let s = 0; s < SECTION_COUNT; s++) {
    const base = s * 4096;
    // Build the palette for this section.
    let count = 0;
    for (let i = 0; i < 4096; i++) {
      const id = blocks[base + i];
      if (paletteSlot[id] === -1) {
        paletteSlot[id] = count;
        paletteIds[count++] = id;
      }
    }

    w.byte('Y', MIN_SECTION + s);
    w.beginCompound('block_states');
    w.beginList('palette', TAG.Compound, count);
    for (let p = 0; p < count; p++) {
      const block = BLOCKS[paletteIds[p]];
      w.string('Name', block.name);
      if (block.props) {
        w.beginCompound('Properties');
        for (const key in block.props) w.string(key, block.props[key]);
        w.endCompound();
      }
      w.endCompound();
    }
    if (count > 1) {
      // Entries are packed LSB-first and never span two longs.
      let bits = 4;
      while (1 << bits < count) bits++;
      const perLong = Math.floor(64 / bits);
      const longCount = Math.ceil(4096 / perLong);
      packed.fill(0, 0, longCount * 2);
      let longIndex = 0;
      let slot = 0;
      for (let i = 0; i < 4096; i++) {
        const v = paletteSlot[blocks[base + i]];
        const offset = slot * bits;
        if (offset >= 32) {
          packed[longIndex * 2 + 1] |= v << (offset - 32);
        } else {
          packed[longIndex * 2] |= v << offset;
          if (offset + bits > 32) packed[longIndex * 2 + 1] |= v >>> (32 - offset);
        }
        if (++slot === perLong) {
          slot = 0;
          longIndex++;
        }
      }
      w.longArrayHalves('data', packed, longCount);
    }
    w.endCompound(); // block_states

    w.beginCompound('biomes');
    w.beginList('palette', TAG.String, biomePalette.length);
    for (const entry of biomePalette) w.string(null, biomes ? biomes.names[entry] : 'minecraft:plains');
    if (biomeData) w.longArrayHalves('data', biomeData, biomeLongs);
    w.endCompound();

    w.endCompound(); // section

    for (let p = 0; p < count; p++) paletteSlot[paletteIds[p]] = -1;
  }

  w.beginList('block_entities', TAG.Compound, blockEntities.length);
  for (const entity of blockEntities) writeNbt(w, null, entity);
  w.beginCompound('Heightmaps');
  w.endCompound();
  w.beginCompound('structures');
  w.beginCompound('References');
  w.endCompound();
  w.beginCompound('starts');
  w.endCompound();
  w.endCompound();
  w.beginList('block_ticks', TAG.Compound, 0);
  w.beginList('fluid_ticks', TAG.Compound, 0);
  w.beginList('PostProcessing', TAG.List, SECTION_COUNT);
  for (let s = 0; s < SECTION_COUNT; s++) w.beginList(null, TAG.Short, 0);
  w.endCompound();
  return w.bytes();
}

/** The entities of one chunk, as the game keeps them in its `entities` folder. */
export function writeEntityChunkNbt(w: NbtWriter, cx: number, cz: number, entities: { [key: string]: Nbt }[]): Uint8Array {
  w.reset();
  writeNbt(w, '', { DataVersion: int(DATA_VERSION), Position: ints(cx, cz), Entities: entities });
  return w.bytes();
}

export { AIR };

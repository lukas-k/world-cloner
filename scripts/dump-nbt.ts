// Dump a gzip-compressed NBT file (e.g. level.dat) or one chunk of a region
// file as JSON. Usage:
//   tsx scripts/dump-nbt.ts <level.dat>
//   tsx scripts/dump-nbt.ts <r.x.z.mca> <chunkX> <chunkZ>
import { readFileSync } from 'node:fs';
import { gunzipSync, unzlibSync } from 'fflate';
import { readNbt } from '../src/gen/nbt';
import { readRegionChunk } from '../src/gen/region';

const [file, cx, cz] = process.argv.slice(2);
const raw = new Uint8Array(readFileSync(file));
let nbt: Uint8Array;
if (cx !== undefined) {
  const chunk = readRegionChunk(raw, Number(cx), Number(cz));
  if (!chunk) throw new Error('Chunk not present in region file');
  nbt = unzlibSync(chunk);
} else {
  nbt = gunzipSync(raw);
}
const replacer = (_: string, v: unknown) => {
  if (typeof v === 'bigint') return `${v}L`;
  if (ArrayBuffer.isView(v)) {
    const arr = Array.from(v as unknown as ArrayLike<number | bigint>, (x) => (typeof x === 'bigint' ? `${x}L` : x));
    return arr.length > 12 ? [...arr.slice(0, 12), `... ${arr.length} items`] : arr;
  }
  return v;
};
console.log(JSON.stringify(readNbt(nbt).value, replacer, 1));

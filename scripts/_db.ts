import { mkdirSync, writeFileSync } from 'node:fs';
import { DbWriter } from '../src/gen/leveldb';
const out = process.argv[2];
mkdirSync(out, { recursive: true });
const db = new DbWriter();
const key = (x: number, z: number, tag: number, sub?: number) => {
  const b = new Uint8Array(sub === undefined ? 9 : 10);
  const v = new DataView(b.buffer);
  v.setInt32(0, x, true);
  v.setInt32(4, z, true);
  b[8] = tag;
  if (sub !== undefined) b[9] = sub & 255;
  return b;
};
let n = 0;
for (let x = -20; x < 20; x++)
  for (let z = -20; z < 20; z++) {
    const records = [
      { key: key(x, z, 44), value: new Uint8Array([40]) },
      { key: key(x, z, 54), value: new Uint8Array([2, 0, 0, 0]) },
    ];
    for (let s = -4; s < 6; s++) records.push({ key: key(x, z, 47, s), value: new Uint8Array(3000).fill((x * 31 + z * 7 + s) & 255) });
    n += records.length;
    db.addGroup(records);
  }
for (const [name, bytes] of Object.entries(db.files())) writeFileSync(`${out}/${name}`, bytes);
console.log('records', n);

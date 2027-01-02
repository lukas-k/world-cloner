// Just enough of LevelDB to hand a finished database to Minecraft: Bedrock
// Edition, which keeps its worlds in one: a single sorted table file, the
// manifest that lists it, and the file that names the manifest.
//
// The layout is Google's (https://github.com/google/leveldb/tree/main/doc),
// with the one difference Mojang's build makes: blocks are squeezed with raw
// deflate (compression type 4) instead of Snappy.
import { deflateSync } from 'fflate';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0x82f63b78 : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** The checksum LevelDB uses (CRC-32C), over several pieces in a row. */
export function crc32c(...pieces: Uint8Array[]): number {
  let crc = 0xffffffff;
  for (const bytes of pieces) for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
/** LevelDB stores checksums scrambled, so that a checksum of data holding checksums is not a fixed point. */
const masked = (crc: number) => ((((crc >>> 15) | (crc << 17)) >>> 0) + 0xa282ead8) >>> 0;

class Bytes {
  private buf = new Uint8Array(1024);
  length = 0;
  private room(extra: number) {
    if (this.length + extra <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.length + extra) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
  }
  byte(v: number) {
    this.room(1);
    this.buf[this.length++] = v;
  }
  varint(v: number) {
    // Numbers here stay far below 2^53.
    while (v >= 0x80) {
      this.byte((v % 0x80) | 0x80);
      v = Math.floor(v / 0x80);
    }
    this.byte(v);
  }
  uint32(v: number) {
    this.room(4);
    new DataView(this.buf.buffer).setUint32(this.length, v >>> 0, true);
    this.length += 4;
  }
  add(bytes: Uint8Array) {
    this.room(bytes.length);
    this.buf.set(bytes, this.length);
    this.length += bytes.length;
  }
  /** A length, then the bytes. */
  slice(bytes: Uint8Array) {
    this.varint(bytes.length);
    this.add(bytes);
  }
  done(): Uint8Array {
    return this.buf.slice(0, this.length);
  }
}

export interface DbRecord {
  key: Uint8Array;
  value: Uint8Array;
}

const compare = (a: Uint8Array, b: Uint8Array) => {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
};

/** A block of the table: entries, each found by its own restart point, so that none leans on the one before. */
function block(entries: { key: Uint8Array; value: Uint8Array }[]): Uint8Array {
  const out = new Bytes();
  const starts: number[] = [];
  for (const entry of entries) {
    starts.push(out.length);
    out.varint(0);
    out.varint(entry.key.length);
    out.varint(entry.value.length);
    out.add(entry.key);
    out.add(entry.value);
  }
  if (starts.length === 0) starts.push(0);
  for (const start of starts) out.uint32(start);
  out.uint32(starts.length);
  return out.done();
}

/** A block as it lies in the file: squeezed or not, its kind, its checksum. */
function sealed(contents: Uint8Array, squeeze: boolean): Uint8Array {
  const body = squeeze ? deflateSync(contents, { level: 4 }) : contents;
  const out = new Uint8Array(body.length + 5);
  out.set(body);
  out[body.length] = squeeze ? 4 : 0;
  new DataView(out.buffer).setUint32(body.length + 1, masked(crc32c(body, out.subarray(body.length, body.length + 1))), true);
  return out;
}

/**
 * Collects records and writes them as a LevelDB of one table. Records come
 * in groups whose keys share a beginning no other group has (a chunk's),
 * and each group becomes one block, squeezed as soon as it arrives: what is
 * held in memory is the squeezed world, not the world.
 */
export class DbWriter {
  private groups: { first: Uint8Array; last: Uint8Array; sealed: Uint8Array }[] = [];
  private sequence = 0;

  /** The key as the table holds it: with when it was written, and that it is a value and not a deletion. */
  private internal(key: Uint8Array): Uint8Array {
    const out = new Uint8Array(key.length + 8);
    out.set(key);
    const n = ++this.sequence;
    // sequence << 8 | 1, as eight bytes, lowest first.
    out[key.length] = 1;
    out[key.length + 1] = n & 0xff;
    out[key.length + 2] = (n >>> 8) & 0xff;
    out[key.length + 3] = (n >>> 16) & 0xff;
    out[key.length + 4] = (n >>> 24) & 0xff;
    return out;
  }

  addGroup(records: DbRecord[]) {
    if (records.length === 0) return;
    const entries = [...records].sort((a, b) => compare(a.key, b.key)).map((r) => ({ key: this.internal(r.key), value: r.value }));
    this.groups.push({ first: entries[0].key, last: entries[entries.length - 1].key, sealed: sealed(block(entries), true) });
  }

  /** The files of the database, by name. */
  files(): Record<string, Uint8Array> {
    // Keys in a table are in order; the time of writing at their end never decides, as no key comes twice.
    const groups = [...this.groups].sort((a, b) => compare(a.first, b.first));
    const index: { key: Uint8Array; value: Uint8Array }[] = [];
    let size = 0;
    for (const group of groups) {
      const handle = new Bytes();
      handle.varint(size);
      handle.varint(group.sealed.length - 5);
      index.push({ key: group.last, value: handle.done() });
      size += group.sealed.length;
    }
    const meta = sealed(block([]), false);
    const indexBlock = sealed(block(index), false);
    const footer = new Bytes();
    footer.varint(size);
    footer.varint(meta.length - 5);
    footer.varint(size + meta.length);
    footer.varint(indexBlock.length - 5);
    const table = new Uint8Array(size + meta.length + indexBlock.length + 48);
    let at = 0;
    for (const group of groups) {
      table.set(group.sealed, at);
      at += group.sealed.length;
    }
    table.set(meta, at);
    table.set(indexBlock, at + meta.length);
    const end = at + meta.length + indexBlock.length;
    table.set(footer.done(), end);
    table.set([0x57, 0xfb, 0x80, 0x8b, 0x24, 0x75, 0x47, 0xdb], end + 40);

    // The manifest: one entry saying how keys are ordered, which numbers are taken, and that the table exists.
    const edit = new Bytes();
    edit.varint(1);
    edit.slice(new TextEncoder().encode('leveldb.BytewiseComparator'));
    edit.varint(2);
    edit.varint(6);
    edit.varint(3);
    edit.varint(7);
    edit.varint(4);
    edit.varint(this.sequence);
    if (groups.length > 0) {
      edit.varint(7);
      edit.varint(0);
      edit.varint(5);
      edit.varint(table.length);
      edit.slice(groups[0].first);
      edit.slice(groups[groups.length - 1].last);
    }
    const payload = edit.done();
    const manifest = new Uint8Array(7 + payload.length);
    const view = new DataView(manifest.buffer);
    const whole = new Uint8Array([1]);
    view.setUint32(0, masked(crc32c(whole, payload)), true);
    view.setUint16(4, payload.length, true);
    manifest[6] = 1;
    manifest.set(payload, 7);

    return { CURRENT: new TextEncoder().encode('MANIFEST-000002\n'), 'MANIFEST-000002': manifest, ...(groups.length > 0 ? { '000005.ldb': table } : {}) };
  }
}

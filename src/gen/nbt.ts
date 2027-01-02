// Minimal big-endian NBT writer and reader (Minecraft Java Edition).
// The writer streams straight into a growing byte buffer, because a world is
// thousands of chunks and an object tree per chunk would be wasteful.

export const TAG = {
  End: 0,
  Byte: 1,
  Short: 2,
  Int: 3,
  Long: 4,
  Float: 5,
  Double: 6,
  ByteArray: 7,
  String: 8,
  List: 9,
  Compound: 10,
  IntArray: 11,
  LongArray: 12,
} as const;

const encoder = new TextEncoder();

export class NbtWriter {
  private buf: Uint8Array;
  private view: DataView;
  private pos = 0;

  /** `littleEndian` is how Bedrock Edition writes its numbers; Java Edition writes them the other way round. */
  constructor(
    initialSize = 1 << 16,
    private readonly le = false,
  ) {
    this.buf = new Uint8Array(initialSize);
    this.view = new DataView(this.buf.buffer);
  }

  private ensure(extra: number) {
    const need = this.pos + extra;
    if (need <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < need) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.pos));
    this.buf = next;
    this.view = new DataView(next.buffer);
  }

  reset() {
    this.pos = 0;
  }

  /** Bytes written so far. The view is only valid until the next write. */
  bytes(): Uint8Array {
    return this.buf.subarray(0, this.pos);
  }

  private rawString(s: string) {
    const bytes = encoder.encode(s);
    this.ensure(2 + bytes.length);
    this.view.setUint16(this.pos, bytes.length, this.le);
    this.pos += 2;
    this.buf.set(bytes, this.pos);
    this.pos += bytes.length;
  }

  /** Tag header. Pass null for the name inside lists, where tags are unnamed. */
  private header(type: number, name: string | null) {
    if (name === null) return;
    this.ensure(1);
    this.buf[this.pos++] = type;
    this.rawString(name);
  }

  byte(name: string | null, v: number) {
    this.header(TAG.Byte, name);
    this.ensure(1);
    this.view.setInt8(this.pos, v);
    this.pos += 1;
  }

  short(name: string | null, v: number) {
    this.header(TAG.Short, name);
    this.ensure(2);
    this.view.setInt16(this.pos, v, this.le);
    this.pos += 2;
  }

  int(name: string | null, v: number) {
    this.header(TAG.Int, name);
    this.ensure(4);
    this.view.setInt32(this.pos, v, this.le);
    this.pos += 4;
  }

  /** A long from a JS number (exact for |v| < 2^53). */
  long(name: string | null, v: number) {
    this.header(TAG.Long, name);
    this.ensure(8);
    this.view.setBigInt64(this.pos, BigInt(Math.trunc(v)), this.le);
    this.pos += 8;
  }

  float(name: string | null, v: number) {
    this.header(TAG.Float, name);
    this.ensure(4);
    this.view.setFloat32(this.pos, v, this.le);
    this.pos += 4;
  }

  double(name: string | null, v: number) {
    this.header(TAG.Double, name);
    this.ensure(8);
    this.view.setFloat64(this.pos, v, this.le);
    this.pos += 8;
  }

  string(name: string | null, v: string) {
    this.header(TAG.String, name);
    this.rawString(v);
  }

  byteArray(name: string | null, values: Uint8Array) {
    this.header(TAG.ByteArray, name);
    this.ensure(4 + values.length);
    this.view.setInt32(this.pos, values.length, this.le);
    this.pos += 4;
    this.buf.set(values, this.pos);
    this.pos += values.length;
  }

  intArray(name: string | null, values: ArrayLike<number>) {
    this.header(TAG.IntArray, name);
    this.ensure(4 + values.length * 4);
    this.view.setInt32(this.pos, values.length, this.le);
    this.pos += 4;
    for (let i = 0; i < values.length; i++) {
      this.view.setInt32(this.pos, values[i], this.le);
      this.pos += 4;
    }
  }

  /**
   * A long array given as 32-bit halves: [lo0, hi0, lo1, hi1, ...].
   * Avoids BigInt in the hot block-state packing path.
   */
  longArrayHalves(name: string | null, halves: Uint32Array, longCount: number) {
    this.header(TAG.LongArray, name);
    this.ensure(4 + longCount * 8);
    this.view.setInt32(this.pos, longCount, this.le);
    this.pos += 4;
    for (let i = 0; i < longCount; i++) {
      this.view.setUint32(this.pos, halves[i * 2 + 1], this.le);
      this.view.setUint32(this.pos + 4, halves[i * 2], this.le);
      this.pos += 8;
    }
  }

  beginCompound(name: string | null) {
    this.header(TAG.Compound, name);
  }

  endCompound() {
    this.ensure(1);
    this.buf[this.pos++] = TAG.End;
  }

  /** List header; follow with exactly `length` unnamed payloads of `type`. */
  beginList(name: string | null, type: number, length: number) {
    this.header(TAG.List, name);
    this.ensure(5);
    this.buf[this.pos++] = length === 0 ? TAG.End : type;
    this.view.setInt32(this.pos, length, this.le);
    this.pos += 4;
  }
}

// ---------------------------------------------------------------------------
// Data for entities and block entities, which are too varied to spell out
// call by call: written as plain objects, with numbers wrapped to say which
// kind of number they are.

export class Num {
  constructor(
    readonly tag: number,
    readonly value: number,
  ) {}
}
export const byte = (v: number | boolean) => new Num(TAG.Byte, v === true ? 1 : v === false ? 0 : v);
export const short = (v: number) => new Num(TAG.Short, v);
export const int = (v: number) => new Num(TAG.Int, v);
export const long = (v: number) => new Num(TAG.Long, v);
export const float = (v: number) => new Num(TAG.Float, v);
export const double = (v: number) => new Num(TAG.Double, v);
export class Ints {
  constructor(readonly values: number[]) {}
}
export const ints = (...values: number[]) => new Ints(values);
/** A string, a wrapped number, an array of ints, a list (all of one kind) or a compound. */
export type Nbt = string | Num | Ints | Nbt[] | { [key: string]: Nbt | undefined };

function tagOf(value: Nbt): number {
  if (typeof value === 'string') return TAG.String;
  if (value instanceof Num) return value.tag;
  if (value instanceof Ints) return TAG.IntArray;
  return Array.isArray(value) ? TAG.List : TAG.Compound;
}

export function writeNbt(w: NbtWriter, name: string | null, value: Nbt) {
  if (typeof value === 'string') w.string(name, value);
  else if (value instanceof Num) {
    if (value.tag === TAG.Byte) w.byte(name, value.value);
    else if (value.tag === TAG.Short) w.short(name, value.value);
    else if (value.tag === TAG.Int) w.int(name, value.value);
    else if (value.tag === TAG.Long) w.long(name, value.value);
    else if (value.tag === TAG.Float) w.float(name, value.value);
    else w.double(name, value.value);
  } else if (value instanceof Ints) w.intArray(name, value.values);
  else if (Array.isArray(value)) {
    w.beginList(name, value.length ? tagOf(value[0]) : TAG.End, value.length);
    for (const item of value) writeNbt(w, null, item);
  } else {
    w.beginCompound(name);
    for (const key in value) {
      const item = value[key];
      if (item !== undefined) writeNbt(w, key, item);
    }
    w.endCompound();
  }
}

// ---------------------------------------------------------------------------
// Reader: used by tests and tooling to check what we wrote.

export type NbtValue = number | bigint | string | Uint8Array | Int32Array | BigInt64Array | NbtValue[] | { [key: string]: NbtValue };

const decoder = new TextDecoder();

/**
 * Read one compound. `le` for Bedrock's byte order, `from` to start within
 * the data; `end` is where it stopped, for reading the next one after it.
 */
export function readNbt(data: Uint8Array, le = false, from = 0): { name: string; value: { [key: string]: NbtValue }; end: number } {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let pos = from;

  const readString = () => {
    const len = view.getUint16(pos, le);
    pos += 2;
    const s = decoder.decode(data.subarray(pos, pos + len));
    pos += len;
    return s;
  };

  const readPayload = (type: number): NbtValue => {
    switch (type) {
      case TAG.Byte: {
        const v = view.getInt8(pos);
        pos += 1;
        return v;
      }
      case TAG.Short: {
        const v = view.getInt16(pos, le);
        pos += 2;
        return v;
      }
      case TAG.Int: {
        const v = view.getInt32(pos, le);
        pos += 4;
        return v;
      }
      case TAG.Long: {
        const v = view.getBigInt64(pos, le);
        pos += 8;
        return v;
      }
      case TAG.Float: {
        const v = view.getFloat32(pos, le);
        pos += 4;
        return v;
      }
      case TAG.Double: {
        const v = view.getFloat64(pos, le);
        pos += 8;
        return v;
      }
      case TAG.ByteArray: {
        const len = view.getInt32(pos, le);
        pos += 4;
        const v = data.slice(pos, pos + len);
        pos += len;
        return v;
      }
      case TAG.String:
        return readString();
      case TAG.List: {
        const itemType = view.getUint8(pos);
        const len = view.getInt32(pos + 1, le);
        pos += 5;
        const out: NbtValue[] = [];
        for (let i = 0; i < len; i++) out.push(readPayload(itemType));
        return out;
      }
      case TAG.Compound: {
        const out: { [key: string]: NbtValue } = {};
        for (;;) {
          const t = view.getUint8(pos);
          pos += 1;
          if (t === TAG.End) break;
          const key = readString();
          out[key] = readPayload(t);
        }
        return out;
      }
      case TAG.IntArray: {
        const len = view.getInt32(pos, le);
        pos += 4;
        const v = new Int32Array(len);
        for (let i = 0; i < len; i++) v[i] = view.getInt32(pos + i * 4, le);
        pos += len * 4;
        return v;
      }
      case TAG.LongArray: {
        const len = view.getInt32(pos, le);
        pos += 4;
        const v = new BigInt64Array(len);
        for (let i = 0; i < len; i++) v[i] = view.getBigInt64(pos + i * 8, le);
        pos += len * 8;
        return v;
      }
      default:
        throw new Error(`Unknown NBT tag type ${type} at ${pos}`);
    }
  };

  const rootType = view.getUint8(pos);
  pos += 1;
  if (rootType !== TAG.Compound) throw new Error('NBT root must be a compound');
  const name = readString();
  const value = readPayload(TAG.Compound) as { [key: string]: NbtValue };
  return { name, value, end: pos };
}

// Anvil region files: 32x32 chunks per file, 4 KiB sectors, zlib chunks.

const SECTOR = 4096;

export class RegionWriter {
  private chunks = new Map<number, Uint8Array>();

  constructor(
    readonly rx: number,
    readonly rz: number,
  ) {}

  /** `compressed` is the zlib stream of the chunk's NBT. */
  setChunk(cx: number, cz: number, compressed: Uint8Array) {
    const sectors = Math.ceil((compressed.length + 5) / SECTOR);
    if (sectors > 255) throw new Error(`Chunk ${cx},${cz} is too large for a region file`);
    this.chunks.set((cx & 31) | ((cz & 31) << 5), compressed);
  }

  get fileName(): string {
    return `r.${this.rx}.${this.rz}.mca`;
  }

  get isEmpty(): boolean {
    return this.chunks.size === 0;
  }

  build(timestampSeconds: number): Uint8Array {
    let sectorCount = 2;
    for (const data of this.chunks.values()) sectorCount += Math.ceil((data.length + 5) / SECTOR);
    const out = new Uint8Array(sectorCount * SECTOR);
    const view = new DataView(out.buffer);
    let sector = 2;
    const keys = [...this.chunks.keys()].sort((a, b) => a - b);
    for (const key of keys) {
      const data = this.chunks.get(key)!;
      const sectors = Math.ceil((data.length + 5) / SECTOR);
      view.setUint32(key * 4, (sector << 8) | sectors);
      view.setUint32(SECTOR + key * 4, timestampSeconds);
      const offset = sector * SECTOR;
      view.setUint32(offset, data.length + 1);
      out[offset + 4] = 2; // zlib
      out.set(data, offset + 5);
      sector += sectors;
    }
    return out;
  }
}

/** Read one chunk's compressed payload back out of a region file (tests, tooling). */
export function readRegionChunk(file: Uint8Array, cx: number, cz: number): Uint8Array | null {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const key = (cx & 31) | ((cz & 31) << 5);
  const loc = view.getUint32(key * 4);
  if (loc === 0) return null;
  const offset = (loc >>> 8) * SECTOR;
  const length = view.getUint32(offset);
  if (file[offset + 4] !== 2) throw new Error('Unexpected chunk compression type');
  return file.subarray(offset + 5, offset + 4 + length);
}

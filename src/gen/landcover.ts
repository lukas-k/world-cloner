// What covers the ground, from ESA WorldCover: the whole land surface in
// eleven classes at 10 m, made from Sentinel satellite images of 2021. It says
// what the map leaves open: where the trees in a garden stand, which ground in
// a town is sealed, what grows where nobody has mapped any land use at all.
//
// The data is cloud-optimised GeoTIFF, 3 x 3 degrees a file, on a server that
// browsers are not allowed to read directly. So the website asks its own
// address (/api/landcover), which reads the few kilobytes it needs and passes
// them on; the command line tool reads the files itself.
import { unzlibSync } from 'fflate';
import type { Bbox } from '../lib/geo';

const FILES = 'https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map';
/** Cells per degree, and the side of a file in degrees and cells. */
const PER_DEGREE = 12000;
const FILE_DEGREES = 3;
const FILE_CELLS = PER_DEGREE * FILE_DEGREES;
/** The most cells a side that are handed out; larger areas are thinned. */
const MAX_SIDE = 1024;
/** The largest area served, in degrees a side: a little more than the largest world. */
export const MAX_SPAN = 0.4;

export const COVER = { NONE: 0, TREES: 10, SHRUB: 20, GRASS: 30, CROPS: 40, BUILT: 50, BARE: 60, SNOW: 70, WATER: 80, WETLAND: 90, MANGROVE: 95, MOSS: 100 } as const;

/** A grid of one byte per cell over a piece of the earth; row 0 is the northern edge. */
export interface GeoGrid {
  width: number;
  height: number;
  west: number;
  north: number;
  /** Degrees of longitude per cell. */
  step: number;
  /** Degrees of latitude per cell, where that differs. */
  stepLat?: number;
  data: Uint8Array;
}

/** A grid of WorldCover classes. */
export type Landcover = GeoGrid;

export type FetchRange = (url: string, from: number, to: number) => Promise<Uint8Array | null>;

export const defaultFetch: FetchRange = async (url, from, to) => {
  const res = await fetch(url, { headers: { Range: `bytes=${from}-${to}` } });
  // Open sea has no file.
  if (res.status === 404 || res.status === 403) return null;
  if (!res.ok) throw new Error(`Land cover server answered ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
};

function fileName(lat: number, lon: number): string {
  const ns = lat < 0 ? 'S' : 'N';
  const ew = lon < 0 ? 'W' : 'E';
  return `ESA_WorldCover_10m_2021_v200_${ns}${String(Math.abs(lat)).padStart(2, '0')}${ew}${String(Math.abs(lon)).padStart(3, '0')}_Map.tif`;
}

export interface Directory {
  tile: number;
  across: number;
  offsets: Uint32Array;
  counts: Uint32Array;
}

/**
 * One image of a tiled, deflate-packed, one-byte-a-cell TIFF: just what these
 * files are. `which` counts the full-resolution image and its ever smaller
 * copies, leaving out the one-bit masks some files carry between them.
 */
export function readDirectory(head: Uint8Array, which = 0): Directory {
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const little = head[0] === 0x49;
  if (view.getUint16(2, little) !== 42) throw new Error('Land cover file has an unexpected format');
  let at = view.getUint32(4, little);
  for (let seen = 0; ;) {
    if (at === 0 || at + 2 > head.length) throw new Error('Land cover file has an unexpected format');
    const count = view.getUint16(at, little);
    let bits = 8;
    for (let i = 0; i < count; i++) if (view.getUint16(at + 2 + i * 12, little) === 258) bits = view.getUint16(at + 2 + i * 12 + 8, little);
    if (bits === 8 && seen++ === which) break;
    at = view.getUint32(at + 2 + count * 12, little);
  }
  const entries = view.getUint16(at, little);
  const tags = new Map<number, { type: number; count: number; value: number }>();
  for (let i = 0; i < entries; i++) {
    const e = at + 2 + i * 12;
    const type = view.getUint16(e + 2, little);
    const count = view.getUint32(e + 4, little);
    tags.set(view.getUint16(e, little), { type, count, value: type === 3 && count === 1 ? view.getUint16(e + 8, little) : view.getUint32(e + 8, little) });
  }
  const need = (tag: number) => {
    const entry = tags.get(tag);
    if (!entry) throw new Error('Land cover file has an unexpected format');
    return entry;
  };
  if (need(259).value !== 8 || need(258).value !== 8 || (tags.get(317)?.value ?? 1) !== 1) throw new Error('Land cover file has an unexpected format');
  const list = (tag: number) => {
    const entry = need(tag);
    const out = new Uint32Array(entry.count);
    for (let i = 0; i < entry.count; i++) out[i] = view.getUint32(entry.value + i * 4, little);
    return out;
  };
  const tile = need(322).value;
  return { tile, across: Math.ceil(need(256).value / tile), offsets: list(324), counts: list(325) };
}

/**
 * Read the land cover of an area straight from the files. Returns null where
 * there is none (open sea).
 */
export async function readLandcover(bbox: Bbox, fetchRange: FetchRange = defaultFetch): Promise<Landcover | null> {
  if (!(bbox.east > bbox.west && bbox.north > bbox.south) || bbox.east - bbox.west > MAX_SPAN || bbox.north - bbox.south > MAX_SPAN)
    throw new Error('Area too large for land cover');
  // In whole cells of the world-wide grid, counted east from 180° W and south from 90° N.
  // (A hair of tolerance: an edge that lies on a cell boundary must not spill into the next cell by rounding.)
  const x0 = Math.floor((bbox.west + 180) * PER_DEGREE + 1e-6);
  const x1 = Math.ceil((bbox.east + 180) * PER_DEGREE - 1e-6);
  const y0 = Math.floor((90 - bbox.north) * PER_DEGREE + 1e-6);
  const y1 = Math.ceil((90 - bbox.south) * PER_DEGREE - 1e-6);
  const thin = Math.max(1, Math.ceil(Math.max(x1 - x0, y1 - y0) / MAX_SIDE));
  const width = Math.ceil((x1 - x0) / thin);
  const height = Math.ceil((y1 - y0) / thin);
  const data = new Uint8Array(width * height);
  let any = false;

  for (let fy = Math.floor(y0 / FILE_CELLS); fy <= Math.floor((y1 - 1) / FILE_CELLS); fy++) {
    for (let fx = Math.floor(x0 / FILE_CELLS); fx <= Math.floor((x1 - 1) / FILE_CELLS); fx++) {
      const url = `${FILES}/${fileName(90 - (fy + 1) * FILE_DEGREES, fx * FILE_DEGREES - 180)}`;
      const head = await fetchRange(url, 0, 32767);
      if (!head) continue;
      const dir = readDirectory(head);
      // The part of the wanted window that lies in this file, in the file's own cells.
      const left = Math.max(x0, fx * FILE_CELLS) - fx * FILE_CELLS;
      const right = Math.min(x1, (fx + 1) * FILE_CELLS) - fx * FILE_CELLS;
      const top = Math.max(y0, fy * FILE_CELLS) - fy * FILE_CELLS;
      const bottom = Math.min(y1, (fy + 1) * FILE_CELLS) - fy * FILE_CELLS;
      const jobs: { tx: number; ty: number }[] = [];
      for (let ty = Math.floor(top / dir.tile); ty <= Math.floor((bottom - 1) / dir.tile); ty++) {
        for (let tx = Math.floor(left / dir.tile); tx <= Math.floor((right - 1) / dir.tile); tx++) jobs.push({ tx, ty });
      }
      await Promise.all(
        jobs.map(async ({ tx, ty }) => {
          const index = ty * dir.across + tx;
          if (!dir.counts[index]) return;
          const packed = await fetchRange(url, dir.offsets[index], dir.offsets[index] + dir.counts[index] - 1);
          if (!packed) return;
          const cells = unzlibSync(packed);
          any = true;
          for (let row = 0; row < height; row++) {
            const y = y0 + row * thin - fy * FILE_CELLS - ty * dir.tile;
            if (y < 0 || y >= dir.tile) continue;
            for (let col = 0; col < width; col++) {
              const x = x0 + col * thin - fx * FILE_CELLS - tx * dir.tile;
              if (x >= 0 && x < dir.tile) data[row * width + col] = cells[y * dir.tile + x];
            }
          }
        }),
      );
    }
  }
  if (!any) return null;
  return { width, height, west: x0 / PER_DEGREE - 180, north: 90 - y0 / PER_DEGREE, step: thin / PER_DEGREE, data };
}

const MAGIC = 0x32304357; // "WC02"

/** The grid as bytes, for sending from the relay to the page. */
export function packLandcover(cover: Landcover): Uint8Array {
  const out = new Uint8Array(40 + cover.data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint16(4, cover.width, true);
  view.setUint16(6, cover.height, true);
  view.setFloat64(8, cover.west, true);
  view.setFloat64(16, cover.north, true);
  view.setFloat64(24, cover.step, true);
  view.setFloat64(32, cover.stepLat ?? cover.step, true);
  out.set(cover.data, 40);
  return out;
}

export function unpackLandcover(bytes: Uint8Array): Landcover {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 40 || view.getUint32(0, true) !== MAGIC) throw new Error('Unexpected land cover answer');
  const width = view.getUint16(4, true);
  const height = view.getUint16(6, true);
  if (bytes.length !== 40 + width * height) throw new Error('Unexpected land cover answer');
  const step = view.getFloat64(24, true);
  const stepLat = view.getFloat64(32, true);
  return { width, height, west: view.getFloat64(8, true), north: view.getFloat64(16, true), step, ...(stepLat !== step ? { stepLat } : {}), data: bytes.slice(40) };
}

/** The address the relay answers at for an area. Rounded outwards to a coarse grid, so that neighbours share cached answers. */
export function landcoverQuery(bbox: Bbox): string {
  const grid = 200;
  const lo = (v: number) => (Math.floor(v * grid) / grid).toFixed(3);
  const hi = (v: number) => (Math.ceil(v * grid) / grid).toFixed(3);
  return `bbox=${lo(bbox.west)},${lo(bbox.south)},${hi(bbox.east)},${hi(bbox.north)}`;
}

/** Ask the website's own relay. Null when there is no land cover (sea) or no relay (a copy of the site served as plain files). */
export async function fetchLandcover(bbox: Bbox, signal?: AbortSignal, base = '', what: 'landcover' | 'canopy' = 'landcover'): Promise<GeoGrid | null> {
  const res = await fetch(`${base}/api/${what}?${landcoverQuery(bbox)}`, { signal });
  if (res.status === 204 || res.status === 404) return null;
  if (!res.ok) throw new Error(`Land cover relay answered ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  return bytes.length === 0 ? null : unpackLandcover(bytes);
}

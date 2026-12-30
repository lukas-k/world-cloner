// Elevation as "Terrarium" terrain tiles, from two places. Mapterhorn joins the
// open laser surveys of many countries (1 to 2 m in much of Europe and North
// America) and is tried first for worlds at house scale; where it has nothing
// that fine, and for landscapes, the Mapzen tiles on AWS (10 to 30 m, the
// whole world) are used.
import { decode } from 'fast-png';
import type { Bbox } from '../lib/geo';

const TILE_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
const FINE_URL = 'https://tiles.mapterhorn.com';
const TILE = 256;
const FINE_TILE = 512;
const MAX_TILES = 36;

function lonToTileX(lon: number, zoom: number): number {
  return ((lon + 180) / 360) * 2 ** zoom;
}

function latToTileY(lat: number, zoom: number): number {
  const rad = (lat * Math.PI) / 180;
  return ((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * 2 ** zoom;
}

function tileRange(bbox: Bbox, zoom: number) {
  return {
    x0: Math.floor(lonToTileX(bbox.west, zoom)),
    x1: Math.floor(lonToTileX(bbox.east, zoom)),
    y0: Math.floor(latToTileY(bbox.north, zoom)),
    y1: Math.floor(latToTileY(bbox.south, zoom)),
  };
}

function tileCount(bbox: Bbox, zoom: number): number {
  const r = tileRange(bbox, zoom);
  return (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1);
}

/** Sharpest zoom that is worth it for the scale and keeps the download small. */
export function pickZoom(bbox: Bbox, scale: number): number {
  let zoom = scale <= 1 ? 15 : scale <= 2 ? 14 : scale <= 5 ? 13 : 12;
  for (; zoom > 0; zoom--) {
    const r = tileRange(bbox, zoom);
    if ((r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1) <= MAX_TILES) break;
  }
  return zoom;
}

/** Thrown when the fine source has no tile at the wanted zoom: there is no survey that sharp there. */
class NoFineData extends Error {}

/** Pixels of a WebP image as RGBA. Browsers decode it themselves; Node needs a library for it. */
async function decodeWebp(bytes: Uint8Array): Promise<{ data: Uint8Array | Uint8ClampedArray; width: number; height: number }> {
  if (typeof createImageBitmap === 'function' && typeof OffscreenCanvas === 'function') {
    // Heights are packed into the colour values, so the picture must come through untouched.
    const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: 'image/webp' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('No canvas to decode elevation tiles with');
    context.drawImage(bitmap, 0, 0);
    const image = context.getImageData(0, 0, bitmap.width, bitmap.height);
    bitmap.close();
    return { data: image.data, width: image.width, height: image.height };
  }
  const library = 'sharp';
  const sharp = ((await import(/* @vite-ignore */ library)) as typeof import('sharp')).default;
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

async function fetchTile(z: number, x: number, y: number, fine: boolean, signal?: AbortSignal): Promise<Float32Array> {
  const side = fine ? FINE_TILE : TILE;
  const out = new Float32Array(side * side);
  const size = 2 ** z;
  const wrapped = ((x % size) + size) % size;
  const url = fine ? `${FINE_URL}/${z}/${wrapped}/${y}.webp` : `${TILE_URL}/${z}/${wrapped}/${y}.png`;
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { signal });
      if (res.status === 404 || res.status === 403) {
        if (fine) throw new NoFineData();
        return out; // no data: treat as sea level
      }
      if (!res.ok) throw new Error(`Elevation server answered ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      let data: Uint8Array | Uint8ClampedArray | Uint16Array;
      let channels: number;
      if (fine) {
        const image = await decodeWebp(bytes);
        if (image.width !== side || image.height !== side) throw new Error('Unexpected elevation tile');
        data = image.data;
        channels = 4;
      } else {
        const png = decode(bytes);
        data = png.data;
        channels = png.channels;
      }
      for (let i = 0; i < side * side; i++) {
        const o = i * channels;
        out[i] = data[o] * 256 + data[o + 1] + data[o + 2] / 256 - 32768;
      }
      return out;
    } catch (err) {
      if (signal?.aborted || err instanceof NoFineData) throw err;
      lastError = err;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  throw new Error(`Could not load elevation data (${lastError instanceof Error ? lastError.message : 'network error'})`);
}

export interface Elevation {
  /** Metres per grid cell, row by row from the north-west corner. */
  heights: Float32Array;
  /** From laser surveys of a metre or two, rather than the 10 to 30 m of the world-wide tiles. */
  fine: boolean;
}

/**
 * Elevation in metres for every cell of a w x h grid over the bbox, from the
 * finest source that has the area.
 */
export async function fetchElevationBest(
  bbox: Bbox,
  w: number,
  h: number,
  scale: number,
  onProgress: (fraction: number) => void = () => {},
  signal?: AbortSignal,
): Promise<Elevation> {
  if (scale <= 2) {
    try {
      return { heights: await fetchElevation(bbox, w, h, scale, onProgress, signal, true), fine: true };
    } catch (err) {
      if (signal?.aborted) throw err;
      // No fine survey here, the server is down, or this browser cannot decode its tiles: the coarse tiles are always there.
      onProgress(0);
    }
  }
  return { heights: await fetchElevation(bbox, w, h, scale, onProgress, signal), fine: false };
}

/** Elevation in metres for every cell of a w x h grid over the bbox. */
export async function fetchElevation(
  bbox: Bbox,
  w: number,
  h: number,
  scale: number,
  onProgress: (fraction: number) => void = () => {},
  signal?: AbortSignal,
  fine = false,
): Promise<Float32Array> {
  // Fine tiles are twice the width, so one zoom level less shows the same detail.
  const side = fine ? FINE_TILE : TILE;
  let zoom = fine ? (scale <= 1 ? 15 : 14) : pickZoom(bbox, scale);
  if (fine) for (; zoom > 12; zoom--) if (tileCount(bbox, zoom) <= 16) break;
  const r = tileRange(bbox, zoom);
  const tilesX = r.x1 - r.x0 + 1;
  const tilesY = r.y1 - r.y0 + 1;
  const mosaicW = tilesX * side;
  const mosaicH = tilesY * side;
  const mosaic = new Float32Array(mosaicW * mosaicH);

  const jobs: { tx: number; ty: number }[] = [];
  for (let ty = 0; ty < tilesY; ty++) for (let tx = 0; tx < tilesX; tx++) jobs.push({ tx, ty });
  let finished = 0;
  const worker = async () => {
    for (let job = jobs.pop(); job; job = jobs.pop()) {
      const tile = await fetchTile(zoom, r.x0 + job.tx, r.y0 + job.ty, fine, signal);
      for (let row = 0; row < side; row++) {
        mosaic.set(tile.subarray(row * side, (row + 1) * side), (job.ty * side + row) * mosaicW + job.tx * side);
      }
      onProgress(++finished / (tilesX * tilesY));
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, jobs.length) }, worker));

  // Bilinear sampling at each cell centre. Pixel centres sit at +0.5.
  const out = new Float32Array(w * h);
  const xs = new Float64Array(w);
  for (let x = 0; x < w; x++) {
    const lon = bbox.west + ((x + 0.5) / w) * (bbox.east - bbox.west);
    xs[x] = (lonToTileX(lon, zoom) - r.x0) * side - 0.5;
  }
  for (let z = 0; z < h; z++) {
    const lat = bbox.north - ((z + 0.5) / h) * (bbox.north - bbox.south);
    const fy = Math.min(mosaicH - 1, Math.max(0, (latToTileY(lat, zoom) - r.y0) * side - 0.5));
    const y0 = Math.min(mosaicH - 2, Math.floor(fy));
    const wy = mosaicH > 1 ? fy - y0 : 0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(mosaicW - 1, Math.max(0, xs[x]));
      const x0 = Math.min(mosaicW - 2, Math.floor(fx));
      const wx = fx - x0;
      const a = y0 * mosaicW + x0;
      const top = mosaic[a] * (1 - wx) + mosaic[a + 1] * wx;
      const bottom = mosaic[a + mosaicW] * (1 - wx) + mosaic[a + mosaicW + 1] * wx;
      out[z * w + x] = top * (1 - wy) + bottom * wy;
    }
  }
  return out;
}

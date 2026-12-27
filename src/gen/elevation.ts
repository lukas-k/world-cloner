// Elevation from the public "Terrarium" terrain tiles (Mapzen data on AWS).
import { decode } from 'fast-png';
import type { Bbox } from '../lib/geo';

const TILE_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
const TILE = 256;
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

/** Sharpest zoom that is worth it for the scale and keeps the download small. */
export function pickZoom(bbox: Bbox, scale: number): number {
  let zoom = scale <= 1 ? 15 : scale <= 2 ? 14 : scale <= 5 ? 13 : 12;
  for (; zoom > 0; zoom--) {
    const r = tileRange(bbox, zoom);
    if ((r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1) <= MAX_TILES) break;
  }
  return zoom;
}

async function fetchTile(z: number, x: number, y: number, signal?: AbortSignal): Promise<Float32Array> {
  const out = new Float32Array(TILE * TILE);
  const size = 2 ** z;
  const url = `${TILE_URL}/${z}/${((x % size) + size) % size}/${y}.png`;
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { signal });
      if (res.status === 404 || res.status === 403) return out; // no data: treat as sea level
      if (!res.ok) throw new Error(`Elevation server answered ${res.status}`);
      const png = decode(new Uint8Array(await res.arrayBuffer()));
      const { data, channels } = png;
      for (let i = 0; i < TILE * TILE; i++) {
        const o = i * channels;
        out[i] = data[o] * 256 + data[o + 1] + data[o + 2] / 256 - 32768;
      }
      return out;
    } catch (err) {
      if (signal?.aborted) throw err;
      lastError = err;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  throw new Error(`Could not load elevation data (${lastError instanceof Error ? lastError.message : 'network error'})`);
}

/** Elevation in metres for every cell of a w x h grid over the bbox. */
export async function fetchElevation(
  bbox: Bbox,
  w: number,
  h: number,
  scale: number,
  onProgress: (fraction: number) => void = () => {},
  signal?: AbortSignal,
): Promise<Float32Array> {
  const zoom = pickZoom(bbox, scale);
  const r = tileRange(bbox, zoom);
  const tilesX = r.x1 - r.x0 + 1;
  const tilesY = r.y1 - r.y0 + 1;
  const mosaicW = tilesX * TILE;
  const mosaicH = tilesY * TILE;
  const mosaic = new Float32Array(mosaicW * mosaicH);

  const jobs: { tx: number; ty: number }[] = [];
  for (let ty = 0; ty < tilesY; ty++) for (let tx = 0; tx < tilesX; tx++) jobs.push({ tx, ty });
  let finished = 0;
  const worker = async () => {
    for (let job = jobs.pop(); job; job = jobs.pop()) {
      const tile = await fetchTile(zoom, r.x0 + job.tx, r.y0 + job.ty, signal);
      for (let row = 0; row < TILE; row++) {
        mosaic.set(tile.subarray(row * TILE, (row + 1) * TILE), (job.ty * TILE + row) * mosaicW + job.tx * TILE);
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
    xs[x] = (lonToTileX(lon, zoom) - r.x0) * TILE - 0.5;
  }
  for (let z = 0; z < h; z++) {
    const lat = bbox.north - ((z + 0.5) / h) * (bbox.north - bbox.south);
    const fy = Math.min(mosaicH - 1, Math.max(0, (latToTileY(lat, zoom) - r.y0) * TILE - 0.5));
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

// How tall the trees are, from the global canopy height map of Meta and the
// World Resources Institute: tree height in metres for every square metre of
// land, worked out from satellite images. A peak in it is the top of a tree,
// so it says where each tree stands and how tall it is.
//
// Like the land cover, it is cloud-optimised GeoTIFF on a server browsers may
// not read, so the website asks its own /api/canopy.
import { unzlibSync } from 'fflate';
import type { Bbox } from '../lib/geo';
import { defaultFetch, type FetchRange, type GeoGrid, readDirectory } from './landcover';

const FILES = 'https://dataforgood-fb-data.s3.amazonaws.com/forests/v2/global/dinov3_global_chm_v2_ml3/chm';
/** The files are map tiles of zoom 10, 32768 cells a side; the first smaller copy (16384) is read, about 1.5 m a cell in Europe. */
const ZOOM = 10;
const COPY = 1;
const SIDE = 16384;
/** Metres between the cells handed out. */
const SPACING = 2;
/** The largest area served, in degrees a side. */
export const CANOPY_SPAN = 0.06;

export type Canopy = GeoGrid;

function quadkey(x: number, y: number): string {
  let key = '';
  for (let i = ZOOM; i > 0; i--) {
    const mask = 1 << (i - 1);
    key += ((x & mask) !== 0 ? 1 : 0) + ((y & mask) !== 0 ? 2 : 0);
  }
  return key;
}

/** Tree heights in metres over an area, on a grid of about two metres. Null where there is no data. */
export async function readCanopy(bbox: Bbox, fetchRange: FetchRange = defaultFetch): Promise<Canopy | null> {
  if (!(bbox.east > bbox.west && bbox.north > bbox.south) || bbox.east - bbox.west > CANOPY_SPAN || bbox.north - bbox.south > CANOPY_SPAN)
    throw new Error('Area too large for tree heights');
  const middle = (bbox.south + bbox.north) / 2;
  const step = SPACING / (111320 * Math.cos((middle * Math.PI) / 180));
  const stepLat = SPACING / 110574;
  const width = Math.ceil((bbox.east - bbox.west) / step);
  const height = Math.ceil((bbox.north - bbox.south) / stepLat);
  const data = new Uint8Array(width * height);
  // Every cell's place in the world-wide picture of this copy, in its cells.
  const world = SIDE * 2 ** ZOOM;
  const px = new Float64Array(width);
  const py = new Float64Array(height);
  for (let col = 0; col < width; col++) px[col] = ((bbox.west + (col + 0.5) * step + 180) / 360) * world;
  for (let row = 0; row < height; row++) {
    const lat = bbox.north - (row + 0.5) * stepLat;
    py[row] = ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * world;
  }
  let any = false;
  for (let fy = Math.floor(py[0] / SIDE); fy <= Math.floor(py[height - 1] / SIDE); fy++) {
    for (let fx = Math.floor(px[0] / SIDE); fx <= Math.floor(px[width - 1] / SIDE); fx++) {
      const url = `${FILES}/${quadkey(fx, fy)}.tif`;
      const head = await fetchRange(url, 0, 131071);
      if (!head) continue;
      const dir = readDirectory(head, COPY);
      const wanted = new Set<number>();
      for (let row = 0; row < height; row++) {
        const y = Math.floor(py[row]) - fy * SIDE;
        if (y < 0 || y >= SIDE) continue;
        for (let col = 0; col < width; col++) {
          const x = Math.floor(px[col]) - fx * SIDE;
          if (x >= 0 && x < SIDE) wanted.add(Math.floor(y / dir.tile) * dir.across + Math.floor(x / dir.tile));
        }
      }
      const tiles = new Map<number, Uint8Array>();
      await Promise.all(
        [...wanted].map(async (index) => {
          if (!dir.counts[index]) return;
          const packed = await fetchRange(url, dir.offsets[index], dir.offsets[index] + dir.counts[index] - 1);
          if (packed) tiles.set(index, unzlibSync(packed));
        }),
      );
      if (tiles.size === 0) continue;
      any = true;
      for (let row = 0; row < height; row++) {
        const y = Math.floor(py[row]) - fy * SIDE;
        if (y < 0 || y >= SIDE) continue;
        for (let col = 0; col < width; col++) {
          const x = Math.floor(px[col]) - fx * SIDE;
          if (x < 0 || x >= SIDE) continue;
          const cells = tiles.get(Math.floor(y / dir.tile) * dir.across + Math.floor(x / dir.tile));
          // 255 means no data.
          if (cells) data[row * width + col] = cells[(y % dir.tile) * dir.tile + (x % dir.tile)] % 255;
        }
      }
    }
  }
  return any ? { width, height, west: bbox.west, north: bbox.north, step, stepLat, data } : null;
}

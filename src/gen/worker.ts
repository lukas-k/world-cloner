/// <reference lib="webworker" />
// Builds a world off the main thread: download the data, generate, hand back the zip.
import { fetchDetections } from './mapillary';
import { type DecodeImage, fetchPhotos } from './photos';
import { fetchRegisterTrees } from './registers';
import { fetchRoofs } from './roofs3d';
import { fetchSwissHeights } from './swiss';
import { expandBbox, gridSize, ringBlocks } from '../lib/geo';
import { fetchElevationBest } from './elevation';
import { generateWorld, type GenerateOptions, type GenerateResult } from './generate';
import { fetchLandcover } from './landcover';
import { fetchOsm } from './osm';
import { fetchOverture, wantsPlaces } from './overture';
import { fetchTiles } from './tiles';

export type WorkerRequest = {
  type: 'build';
  opts: GenerateOptions;
  skipServers?: string[];
  /** The builder's own Mapillary access token, when they gave one. */ mapillaryToken?: string;
};
export type WorkerMessage =
  | { type: 'progress'; stage: string; fraction: number }
  | { type: 'refused'; server: string }
  | { type: 'done'; result: GenerateResult; /** Mapillary was asked with the token given and gave nothing: most likely the token is wrong. */ tokenRefused?: boolean }
  | { type: 'error'; message: string };

const post = (message: WorkerMessage, transfer: Transferable[] = []) => (self as DedicatedWorkerGlobalScope).postMessage(message, transfer);

/** Share of the progress bar given to downloading. */
const LOADING = 0.3;
/**
 * How long the detailed map data may take. The public OpenStreetMap query
 * servers are shared and sometimes busy; map tiles are always there, so after
 * this long the world is built from those instead.
 */
const DETAIL_PATIENCE_MS = 12_000;

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { opts, skipServers, mapillaryToken } = event.data;
  try {
    // The world reaches a little beyond the chosen area, so that its edge is land and not a cliff.
    const ring = ringBlocks(opts.bbox, opts.scale);
    const area = expandBbox(opts.bbox, ring * opts.scale);
    const { w, h } = gridSize(area, opts.scale);
    const started = Date.now();
    let terrain = 0;
    let tileShare = 0;
    let detail = 0;
    const report = (stage = 'Loading terrain and map data') => post({ type: 'progress', stage, fraction: LOADING * (terrain * 0.5 + tileShare * 0.3 + detail * 0.2) });
    report();
    const giveUp = new AbortController();
    const osmLoading = fetchOsm(opts.bbox, opts.scale, giveUp.signal, { skip: skipServers, onRefused: (server) => post({ type: 'refused', server }) })
      .catch(() => null)
      .then((elements) => {
        detail = 1;
        return elements;
      });
    // Overture's buildings and the land cover are a bonus: they get as long as everything else takes plus a little, no more.
    const bonus = new AbortController();
    const overtureLoading = opts.scale <= 2 ? fetchOverture(area, undefined, bonus.signal).catch(() => null) : Promise.resolve(null);
    const landcoverLoading = fetchLandcover(area, bonus.signal).catch(() => null);
    // Measured roofs, where a country publishes them; for the area itself, not the land round it.
    const roofsLoading = opts.scale <= 2 ? fetchRoofs(opts.bbox, bonus.signal).catch(() => null) : Promise.resolve(null);
    // Photographs of the streets, for the colour of the walls. Read small, in this worker.
    const decode: DecodeImage = async (bytes) => {
      const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: 'image/jpeg' }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      return { width: canvas.width, height: canvas.height, rgba: context.getImageData(0, 0, canvas.width, canvas.height).data };
    };
    const photosLoading = opts.scale <= 2 && typeof OffscreenCanvas !== 'undefined' ? fetchPhotos(opts.bbox, decode, bonus.signal).catch(() => null) : Promise.resolve(null);
    let tokenRefused = false;
    // Detected street furniture, with the builder's own token; a refused token is told, not hidden.
    const detectionsLoading =
      opts.scale <= 2 && mapillaryToken
        ? fetchDetections(opts.bbox, mapillaryToken, bonus.signal).catch((error: Error) => {
            // A refused token comes back without leave to read the answer, so in a browser it looks like any failed request.
            tokenRefused = error.name !== 'AbortError';
            return null;
          })
        : Promise.resolve(null);
    const registerLoading = opts.scale <= 2 ? fetchRegisterTrees(opts.bbox, bonus.signal).catch(() => null) : Promise.resolve(null);
    const heightsLoading = opts.scale <= 2 ? fetchSwissHeights(opts.bbox, bonus.signal).catch(() => null) : Promise.resolve(null);
    const canopyLoading = opts.scale <= 2 ? fetchLandcover(area, bonus.signal, '', 'canopy').catch(() => null) : Promise.resolve(null);
    const [elevation, tiles] = await Promise.all([
      fetchElevationBest(area, w, h, opts.scale, (f) => {
        terrain = f;
        report();
      }),
      fetchTiles(area, opts.scale, (f) => {
        tileShare = f;
        report();
      }).catch(() => null),
    ]);
    tileShare = 1;
    if (!detail) report('Loading map details');
    // With tiles in hand the details get a deadline; without, they are all there is.
    const patience = new Promise<null>((resolve) => setTimeout(resolve, tiles ? Math.max(0, started + DETAIL_PATIENCE_MS - Date.now()) : 240_000, null));
    const osm = await Promise.race([osmLoading, patience]);
    giveUp.abort();
    // Where the map has hardly any shops for its many buildings, Overture's places fill in. They are a large download, so only then.
    let shops = 0;
    for (const el of osm ?? []) {
      if (el.tags?.shop || el.tags?.amenity === 'restaurant' || el.tags?.amenity === 'cafe') shops++;
    }
    const placesLoading =
      opts.scale === 1 && wantsPlaces(shops, (w * h * opts.scale * opts.scale) / 1e6)
        ? fetchOverture(opts.bbox, undefined, bonus.signal, 'places').catch(() => null)
        : Promise.resolve(null);
    const soon = new Promise<null>((resolve) => setTimeout(resolve, 6_000, null));
    const [overture, landcover, canopy, roofs, heights, photos, detections, registerTrees, places] = await Promise.all([
      Promise.race([overtureLoading, soon]),
      Promise.race([landcoverLoading, soon]),
      Promise.race([canopyLoading, soon]),
      Promise.race([roofsLoading, new Promise<null>((resolve) => setTimeout(resolve, 12_000, null))]),
      Promise.race([heightsLoading, new Promise<null>((resolve) => setTimeout(resolve, 12_000, null))]),
      Promise.race([photosLoading, new Promise<null>((resolve) => setTimeout(resolve, 12_000, null))]),
      Promise.race([detectionsLoading, new Promise<null>((resolve) => setTimeout(resolve, 12_000, null))]),
      Promise.race([registerLoading, new Promise<null>((resolve) => setTimeout(resolve, 12_000, null))]),
      Promise.race([placesLoading, new Promise<null>((resolve) => setTimeout(resolve, 9_000, null))]),
    ]);
    bonus.abort();
    // A world without any map data is still worth having; the result says so.
    const result = generateWorld(
      { ...opts, ring },
      { elevation: elevation.heights, fineElevation: elevation.fine, osm, tiles, overture, landcover, canopy, roofs, heights, photos, detections, registerTrees, places },
      (stage, fraction) => {
        post({ type: 'progress', stage, fraction: LOADING + (1 - LOADING) * fraction });
      },
    );
    post({ type: 'done', result, tokenRefused }, [result.zip.buffer as ArrayBuffer, result.preview.rgba.buffer as ArrayBuffer]);
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : 'Something went wrong while building the world.' });
  }
};

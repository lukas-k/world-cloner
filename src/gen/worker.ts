/// <reference lib="webworker" />
// Builds a world off the main thread: download the data, generate, hand back the zip.
import { gridSize } from '../lib/geo';
import { fetchElevation } from './elevation';
import { generateWorld, type GenerateOptions, type GenerateResult } from './generate';
import { fetchOsm } from './osm';

export type WorkerRequest = { type: 'build'; opts: GenerateOptions };
export type WorkerMessage = { type: 'progress'; stage: string; fraction: number } | { type: 'done'; result: GenerateResult } | { type: 'error'; message: string };

const post = (message: WorkerMessage, transfer: Transferable[] = []) => (self as DedicatedWorkerGlobalScope).postMessage(message, transfer);

/** Share of the progress bar given to downloading. */
const LOADING = 0.3;

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { opts } = event.data;
  try {
    const { w, h } = gridSize(opts.bbox, opts.scale);
    let terrain = 0;
    let mapData = 0;
    const report = () => post({ type: 'progress', stage: 'Loading terrain and map data', fraction: LOADING * (terrain * 0.5 + mapData * 0.5) });
    report();
    const [elevation, osm] = await Promise.all([
      fetchElevation(opts.bbox, w, h, opts.scale, (f) => {
        terrain = f;
        report();
      }),
      // A world without map data is still worth having; the result says so.
      fetchOsm(opts.bbox, opts.scale)
        .catch(() => null)
        .then((elements) => {
          mapData = 1;
          report();
          return elements;
        }),
    ]);
    const result = generateWorld(opts, { elevation, osm }, (stage, fraction) => {
      post({ type: 'progress', stage, fraction: LOADING + (1 - LOADING) * fraction });
    });
    post({ type: 'done', result }, [result.zip.buffer as ArrayBuffer, result.preview.rgba.buffer as ArrayBuffer]);
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : 'Something went wrong while building the world.' });
  }
};

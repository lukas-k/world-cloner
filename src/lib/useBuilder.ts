import { useCallback, useEffect, useRef, useState } from 'react';
import type { GenerateOptions, GenerateResult } from '../gen/generate';
import type { WorkerMessage, WorkerRequest } from '../gen/worker';

export type BuildState =
  | { phase: 'idle' }
  | { phase: 'building'; stage: string; fraction: number }
  | { phase: 'done'; result: GenerateResult; opts: GenerateOptions; tokenRefused: boolean }
  | { phase: 'error'; message: string };

/**
 * Detailed-map servers that turned this site away. They are left alone for the
 * rest of the visit instead of being asked again for every world.
 */
const SKIP_KEY = 'world-cloner.skip-servers';
function skipServers(): string[] {
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(SKIP_KEY) ?? '[]');
    return Array.isArray(stored) ? stored.filter((s): s is string => typeof s === 'string') : [];
  } catch {
    return [];
  }
}
function rememberRefusal(server: string) {
  try {
    sessionStorage.setItem(SKIP_KEY, JSON.stringify([...new Set([...skipServers(), server])]));
  } catch {
    // Without storage the server is simply asked again next time.
  }
}

/** Runs world generation in a web worker; one build at a time. */
export function useBuilder() {
  const [state, setState] = useState<BuildState>({ phase: 'idle' });
  const worker = useRef<Worker | null>(null);

  const stop = useCallback(() => {
    worker.current?.terminate();
    worker.current = null;
  }, []);

  useEffect(() => stop, [stop]);

  const build = useCallback(
    (opts: GenerateOptions, mapillaryToken?: string) => {
      stop();
      const w = new Worker(new URL('../gen/worker.ts', import.meta.url), { type: 'module' });
      worker.current = w;
      setState({ phase: 'building', stage: 'Loading terrain and map data', fraction: 0 });
      w.onmessage = (event: MessageEvent<WorkerMessage>) => {
        const msg = event.data;
        if (msg.type === 'refused') {
          rememberRefusal(msg.server);
        } else if (msg.type === 'progress') {
          setState({ phase: 'building', stage: msg.stage, fraction: msg.fraction });
        } else if (msg.type === 'done') {
          setState({ phase: 'done', result: msg.result, opts, tokenRefused: !!msg.tokenRefused });
          stop();
        } else {
          setState({ phase: 'error', message: msg.message });
          stop();
        }
      };
      w.onerror = () => {
        setState({ phase: 'error', message: 'The world builder stopped unexpectedly. The area may be too much for this device; try a smaller one.' });
        stop();
      };
      w.postMessage({ type: 'build', opts, skipServers: skipServers(), mapillaryToken: mapillaryToken || undefined } satisfies WorkerRequest);
    },
    [stop],
  );

  const reset = useCallback(() => {
    stop();
    setState({ phase: 'idle' });
  }, [stop]);

  return { state, build, reset };
}

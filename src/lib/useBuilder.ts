import { useCallback, useEffect, useRef, useState } from 'react';
import type { GenerateOptions, GenerateResult } from '../gen/generate';
import type { WorkerMessage, WorkerRequest } from '../gen/worker';

export type BuildState =
  | { phase: 'idle' }
  | { phase: 'building'; stage: string; fraction: number }
  | { phase: 'done'; result: GenerateResult; opts: GenerateOptions }
  | { phase: 'error'; message: string };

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
    (opts: GenerateOptions) => {
      stop();
      const w = new Worker(new URL('../gen/worker.ts', import.meta.url), { type: 'module' });
      worker.current = w;
      setState({ phase: 'building', stage: 'Loading terrain and map data', fraction: 0 });
      w.onmessage = (event: MessageEvent<WorkerMessage>) => {
        const msg = event.data;
        if (msg.type === 'progress') {
          setState({ phase: 'building', stage: msg.stage, fraction: msg.fraction });
        } else if (msg.type === 'done') {
          setState({ phase: 'done', result: msg.result, opts });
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
      w.postMessage({ type: 'build', opts } satisfies WorkerRequest);
    },
    [stop],
  );

  const reset = useCallback(() => {
    stop();
    setState({ phase: 'idle' });
  }, [stop]);

  return { state, build, reset };
}

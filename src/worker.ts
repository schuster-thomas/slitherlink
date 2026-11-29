import { generatePuzzle, type Puzzle, type PuzzleParams } from './core/generator';

export type WorkerRequest = PuzzleParams;
export type WorkerResponse =
  | { type: 'progress'; value: number }
  | { type: 'done'; puzzle: Puzzle };

const ctx = self as unknown as Worker;

ctx.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  let last = 0;
  const puzzle = generatePuzzle(ev.data, (value) => {
    const now = performance.now();
    if (now - last > 50) {
      last = now;
      ctx.postMessage({ type: 'progress', value } satisfies WorkerResponse);
    }
  });
  ctx.postMessage({ type: 'done', puzzle } satisfies WorkerResponse);
};

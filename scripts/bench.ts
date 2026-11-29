// Rough generation benchmark: npx vite-node scripts/bench.ts  (or via vitest)
import { generatePuzzle, type Difficulty } from '../src/core/generator';

const sizes = [5, 10, 15, 20];
const diffs: Difficulty[] = ['easy', 'medium', 'hard'];
for (const n of sizes) {
  for (const d of diffs) {
    const times: number[] = [];
    let clues = 0;
    for (let i = 0; i < 3; i++) {
      const t = performance.now();
      const p = generatePuzzle({ w: n, h: n, difficulty: d, seed: `bench${i}` });
      times.push(performance.now() - t);
      clues += p.clues.filter((c) => c >= 0).length / (n * n);
    }
    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    console.log(
      `${n}x${n} ${d.padEnd(6)} avg ${avg.toFixed(0).padStart(6)} ms  max ${Math.max(...times).toFixed(0).padStart(6)} ms  clue density ${(clues / 3 * 100).toFixed(0)}%`,
    );
  }
}

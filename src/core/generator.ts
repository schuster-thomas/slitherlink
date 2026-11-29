import { Grid } from './grid';
import { createRng, randomInt, shuffle, type Rng } from './rng';
import { LINE, Solver, type LogicLevel } from './solver';

export type Difficulty = 'easy' | 'medium' | 'hard';
export const DIFFICULTIES: Difficulty[] = ['easy', 'medium', 'hard'];

export const MIN_SIZE = 3;
export const MAX_SIZE = 20;

export interface PuzzleParams {
  w: number;
  h: number;
  difficulty: Difficulty;
  seed: string;
}

export interface Puzzle extends PuzzleParams {
  /** Clue per cell, -1 = no clue. */
  clues: number[];
  /** 1 if the edge is part of the loop, else 0. */
  solution: number[];
}

/** Logic levels a puzzle of the given difficulty must be solvable with. */
export const LOGIC: Record<Difficulty, LogicLevel> = {
  easy: { trials: true, common: false, trialLimit: 4 },
  medium: { trials: true, common: true, trialLimit: 16 },
  hard: { trials: true, common: true, trialLimit: Infinity },
};

const MAX_ATTEMPTS = 6;

export type ProgressFn = (fraction: number) => void;

export function generatePuzzle(params: PuzzleParams, onProgress?: ProgressFn): Puzzle {
  const w = clampSize(params.w);
  const h = clampSize(params.h);
  const { difficulty, seed } = params;
  const rng = createRng(`${w}x${h}:${difficulty}:${seed}`);
  const grid = new Grid(w, h);

  let fallback: Puzzle | null = null;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const inside = generateLoop(grid, rng);
    const solution = solutionFromRegion(grid, inside);
    const full = cluesFromRegion(grid, inside);
    const clues = reduceClues(grid, full, difficulty, rng, (f) =>
      onProgress?.((attempt + f) / MAX_ATTEMPTS),
    );
    const puzzle: Puzzle = { w, h, difficulty, seed, clues, solution };
    if (isHardEnough(grid, clues, difficulty)) {
      onProgress?.(1);
      return puzzle;
    }
    fallback ??= puzzle;
  }
  onProgress?.(1);
  return fallback!;
}

function clampSize(n: number): number {
  return Math.max(MIN_SIZE, Math.min(MAX_SIZE, Math.round(n)));
}

// ------------------------------------------------------------------ loop

/**
 * Grow a random region of "inside" cells. Its border is a single closed loop
 * as long as the region is connected, has no holes, and never touches itself
 * only diagonally.
 */
export function generateLoop(grid: Grid, rng: Rng): Uint8Array {
  const { w, h, numCells: n } = grid;
  const inside = new Uint8Array(n);
  const target = Math.max(2, Math.floor(n * (0.45 + rng() * 0.15)));

  const r0 = Math.floor(h / 4) + randomInt(rng, Math.max(1, Math.ceil(h / 2)));
  const c0 = Math.floor(w / 4) + randomInt(rng, Math.max(1, Math.ceil(w / 2)));
  inside[r0 * w + c0] = 1;
  let count = 1;

  const neighbours = (cell: number): number[] => {
    const r = Math.floor(cell / w);
    const c = cell % w;
    const out: number[] = [];
    if (r > 0) out.push(cell - w);
    if (c < w - 1) out.push(cell + 1);
    if (r < h - 1) out.push(cell + w);
    if (c > 0) out.push(cell - 1);
    return out;
  };

  while (count < target) {
    const candidates: number[] = [];
    const weights: number[] = [];
    for (let cell = 0; cell < n; cell++) {
      if (inside[cell]) continue;
      let k = 0;
      for (const nb of neighbours(cell)) k += inside[nb];
      if (k === 0) continue;
      candidates.push(cell);
      // Prefer cells touching the region on one side only: snaky loops.
      weights.push(k === 1 ? 4 : k === 2 ? 1.2 : 0.25);
    }
    let added = false;
    while (candidates.length > 0) {
      const i = weightedPick(rng, weights);
      const cell = candidates[i];
      candidates.splice(i, 1);
      weights.splice(i, 1);
      if (canAdd(grid, inside, cell)) {
        inside[cell] = 1;
        count++;
        added = true;
        break;
      }
    }
    if (!added) break;
  }
  return inside;
}

function weightedPick(rng: Rng, weights: number[]): number {
  let total = 0;
  for (const x of weights) total += x;
  let r = rng() * total;
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i];
    if (r < 0) return i;
  }
  return weights.length - 1;
}

function isIn(grid: Grid, inside: Uint8Array, r: number, c: number): number {
  if (r < 0 || c < 0 || r >= grid.h || c >= grid.w) return 0;
  return inside[r * grid.w + c];
}

function canAdd(grid: Grid, inside: Uint8Array, cell: number): boolean {
  const { w, h } = grid;
  const r = Math.floor(cell / w);
  const c = cell % w;
  inside[cell] = 1;
  try {
    // No diagonal-only contact (checkerboard 2x2) at any corner of the cell.
    for (const [vr, vc] of [
      [r, c],
      [r, c + 1],
      [r + 1, c],
      [r + 1, c + 1],
    ]) {
      const a = isIn(grid, inside, vr - 1, vc - 1);
      const b = isIn(grid, inside, vr - 1, vc);
      const d = isIn(grid, inside, vr, vc - 1);
      const e = isIn(grid, inside, vr, vc);
      if (a === e && b === d && a !== b) return false;
    }
    // Outside cells must all connect to the grid border (no holes).
    const seen = new Uint8Array(grid.numCells);
    const stack: number[] = [];
    let outside = 0;
    for (let i = 0; i < grid.numCells; i++) {
      if (inside[i]) continue;
      outside++;
      const ir = Math.floor(i / w);
      const ic = i % w;
      if (ir === 0 || ic === 0 || ir === h - 1 || ic === w - 1) {
        seen[i] = 1;
        stack.push(i);
      }
    }
    let reached = stack.length;
    while (stack.length > 0) {
      const cur = stack.pop()!;
      const cr = Math.floor(cur / w);
      const cc = cur % w;
      const nbs = [
        cr > 0 ? cur - w : -1,
        cc < w - 1 ? cur + 1 : -1,
        cr < h - 1 ? cur + w : -1,
        cc > 0 ? cur - 1 : -1,
      ];
      for (const nb of nbs) {
        if (nb >= 0 && !inside[nb] && !seen[nb]) {
          seen[nb] = 1;
          reached++;
          stack.push(nb);
        }
      }
    }
    return reached === outside;
  } finally {
    inside[cell] = 0;
  }
}

export function solutionFromRegion(grid: Grid, inside: Uint8Array): number[] {
  const sol = new Array<number>(grid.numEdges);
  for (let e = 0; e < grid.numEdges; e++) {
    const a = grid.edgeCells[e * 2];
    const b = grid.edgeCells[e * 2 + 1];
    const ia = a >= 0 ? inside[a] : 0;
    const ib = b >= 0 ? inside[b] : 0;
    sol[e] = ia !== ib ? 1 : 0;
  }
  return sol;
}

export function cluesFromRegion(grid: Grid, inside: Uint8Array): number[] {
  const sol = solutionFromRegion(grid, inside);
  const clues = new Array<number>(grid.numCells);
  for (let c = 0; c < grid.numCells; c++) {
    let k = 0;
    for (let i = 0; i < 4; i++) k += sol[grid.cellEdges[c * 4 + i]];
    clues[c] = k;
  }
  return clues;
}

// ------------------------------------------------------------------ clues

/**
 * Remove clues one by one while the puzzle stays solvable. Works in stages
 * (easy logic, then medium, then hard) so the expensive checks only run on
 * the clues left over by the cheap ones. Logic deductions are sound, so a
 * full logical solve also proves the solution is unique.
 */
function reduceClues(
  grid: Grid,
  full: number[],
  difficulty: Difficulty,
  rng: Rng,
  onProgress?: ProgressFn,
): number[] {
  const clues = full.slice();
  const stages = DIFFICULTIES.slice(0, DIFFICULTIES.indexOf(difficulty) + 1);
  stages.forEach((stage, s) => {
    const order = shuffle(
      rng,
      clues.flatMap((k, i) => (k >= 0 ? [i] : [])),
    );
    for (let i = 0; i < order.length; i++) {
      const cell = order[i];
      const old = clues[cell];
      clues[cell] = -1;
      if (!isSolvable(grid, clues, stage)) clues[cell] = old;
      if (onProgress && (i & 7) === 0) onProgress((s + i / order.length) / stages.length);
    }
  });
  return clues;
}

/** Can the clues be solved with the logic of the given difficulty? */
export function isSolvable(grid: Grid, clues: number[], difficulty: Difficulty): boolean {
  return new Solver(grid, clues).logicSolve(LOGIC[difficulty]);
}

/** A medium puzzle should need more than easy logic, a hard one more than medium. */
function isHardEnough(grid: Grid, clues: number[], difficulty: Difficulty): boolean {
  if (difficulty === 'easy') return true;
  const weaker = difficulty === 'medium' ? LOGIC.easy : LOGIC.medium;
  return !new Solver(grid, clues).logicSolve(weaker);
}

/** Check a player's edge state against the solution (crosses count as empty). */
export function isSolution(puzzle: Puzzle, edges: ArrayLike<number>): boolean {
  for (let e = 0; e < puzzle.solution.length; e++) {
    if ((edges[e] === LINE ? 1 : 0) !== puzzle.solution[e]) return false;
  }
  return true;
}

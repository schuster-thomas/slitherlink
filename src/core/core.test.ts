import { describe, expect, it } from 'vitest';
import { Grid, type Sides } from './grid';
import { createRng } from './rng';
import { CROSS, LINE, Solver, UNKNOWN } from './solver';
import {
  cluesFromRegion,
  generateLoop,
  generatePuzzle,
  isSolution,
  LOGIC,
  solutionFromRegion,
  type Difficulty,
} from './generator';

/** Check that the line edges form exactly one closed loop. */
function isSingleLoop(grid: Grid, sol: ArrayLike<number>): boolean {
  const deg = new Int32Array(grid.numVertices);
  let lines = 0;
  for (let e = 0; e < grid.numEdges; e++) {
    if (!sol[e]) continue;
    lines++;
    deg[grid.edgeVerts[e * 2]]++;
    deg[grid.edgeVerts[e * 2 + 1]]++;
  }
  if (lines === 0) return false;
  for (let v = 0; v < grid.numVertices; v++) if (deg[v] !== 0 && deg[v] !== 2) return false;
  // Walk the loop from any line.
  const start = Array.from(sol).findIndex((x) => x === 1);
  let prevEdge = start;
  let v = grid.edgeVerts[start * 2 + 1];
  let walked = 1;
  while (v !== grid.edgeVerts[start * 2]) {
    let next = -1;
    for (const e of grid.vertEdges(v)) {
      if (e !== prevEdge && sol[e]) next = e;
    }
    v = grid.otherVertex(next, v);
    prevEdge = next;
    walked++;
  }
  return walked === lines;
}

/** Every cell edge knows the cell, every edge is listed at both its vertices. */
function checkTopology(g: Grid): void {
  for (let c = 0; c < g.numCells; c++) {
    for (const e of g.cellEdges(c)) {
      expect([g.edgeCells[e * 2], g.edgeCells[e * 2 + 1]]).toContain(c);
    }
  }
  for (let e = 0; e < g.numEdges; e++) {
    expect(Math.max(g.edgeCells[e * 2], g.edgeCells[e * 2 + 1])).toBeGreaterThanOrEqual(0);
    for (const v of [g.edgeVerts[e * 2], g.edgeVerts[e * 2 + 1]]) {
      expect(Array.from(g.vertEdges(v))).toContain(e);
    }
  }
}

describe('Grid', () => {
  it('has consistent counts and adjacency', () => {
    const g = new Grid(3, 2);
    expect(g.numEdges).toBe(3 * 3 + 2 * 4);
    expect(g.numVertices).toBe(12);
    checkTopology(g);
  });

  it('keeps the square edge numbering (saved games depend on it)', () => {
    const g = new Grid(3, 2);
    expect(Array.from(g.cellEdges(4))).toEqual([g.hEdge(1, 1), g.vEdge(1, 2), g.hEdge(2, 1), g.vEdge(1, 1)]);
    expect(Array.from(g.vertEdges(g.vertex(1, 1)))).toEqual([
      g.vEdge(0, 1),
      g.hEdge(1, 1),
      g.vEdge(1, 1),
      g.hEdge(1, 0),
    ]);
  });

  it('builds triangle grids', () => {
    const g = new Grid(5, 3, 3);
    expect(g.numCells).toBe(15);
    for (let c = 0; c < g.numCells; c++) expect(g.cellSize(c)).toBe(3);
    checkTopology(g);
    // Inner vertices of a triangle grid have six edges.
    expect(Math.max(...Array.from({ length: g.numVertices }, (_, v) => g.vertEdges(v).length))).toBe(6);
  });

  it('builds Cairo pentagon grids with equal sides', () => {
    const g = new Grid(10, 10, 5);
    for (let c = 0; c < g.numCells; c++) expect(g.cellSize(c)).toBe(5);
    checkTopology(g);
    const lengths = Array.from({ length: g.numEdges }, (_, e) => {
      const a = g.edgeVerts[e * 2];
      const b = g.edgeVerts[e * 2 + 1];
      return Math.hypot(g.vx[a] - g.vx[b], g.vy[a] - g.vy[b]);
    });
    expect(Math.max(...lengths) - Math.min(...lengths)).toBeLessThan(1e-9);
    for (let v = 0; v < g.numVertices; v++) expect([2, 3, 4]).toContain(g.vertEdges(v).length);
  });
});

describe('Solver', () => {
  it('solves a 1x1 puzzle', () => {
    const g = new Grid(1, 1);
    const s = new Solver(g, [4]);
    expect(s.logicSolve(LOGIC.easy)).toBe(true);
    expect(Array.from(s.edges).every((x) => x === LINE)).toBe(true);
  });

  it('finds a contradiction for an impossible clue', () => {
    const g = new Grid(2, 2);
    // A 3 next to a 0 in a 2x2 grid with all-zero rest: impossible.
    const s = new Solver(g, [3, 0, 0, 0]);
    expect(s.countSolutions(2).count).toBe(0);
  });

  it('detects multiple solutions', () => {
    const g = new Grid(2, 2);
    const s = new Solver(g, [-1, -1, -1, -1]);
    expect(s.countSolutions(2).count).toBe(2);
  });

  it('rejects a premature loop', () => {
    const g = new Grid(3, 1);
    // Clues force a single 1x1 loop around the left cell, but the right cell needs lines too.
    const s = new Solver(g, [4, 0, 1]);
    expect(s.countSolutions(2).count).toBe(0);
  });

  it('restores state after counting', () => {
    const g = new Grid(3, 3);
    const s = new Solver(g, [3, -1, -1, -1, -1, -1, -1, -1, 3]);
    s.countSolutions(2);
    expect(Array.from(s.edges).every((x) => x === UNKNOWN)).toBe(true);
    expect(s.totalLines).toBe(0);
    expect(s.closed).toBe(false);
  });

  it('has no solution for an all-3 2x2 grid', () => {
    expect(new Solver(new Grid(2, 2), [3, 3, 3, 3]).countSolutions(2).count).toBe(0);
  });

  it('returns a fully decided unique solution', () => {
    const g = new Grid(2, 2);
    // Loop around the top row.
    const s = new Solver(g, [3, 3, 1, 1]);
    const { count, firstSolution } = s.countSolutions(2);
    expect(count).toBe(1);
    for (const x of firstSolution!) expect([LINE, CROSS]).toContain(x);
    expect(firstSolution!.filter((x) => x === LINE).length).toBe(6);
  });
});

describe('Loop generator', () => {
  it('always produces a single closed loop', () => {
    for (let i = 0; i < 50; i++) {
      const rng = createRng(`loop-${i}`);
      const w = 3 + (i % 10);
      const h = 3 + ((i * 7) % 10);
      const g = new Grid(w, h);
      const inside = generateLoop(g, rng);
      expect(isSingleLoop(g, solutionFromRegion(g, inside))).toBe(true);
      const clues = cluesFromRegion(g, inside);
      expect(clues.every((k) => k >= 0 && k <= 4)).toBe(true);
    }
  });

  for (const sides of [3, 5] as const) {
    it(`produces single loops on ${sides}-sided grids`, () => {
      for (let i = 0; i < 30; i++) {
        const rng = createRng(`loop${sides}-${i}`);
        const g = new Grid(4 + (i % 9), 4 + ((i * 5) % 9), sides);
        const inside = generateLoop(g, rng);
        expect(isSingleLoop(g, solutionFromRegion(g, inside))).toBe(true);
      }
    });
  }
});

describe('Puzzle generator', () => {
  const cases: [number, number, Difficulty, Sides][] = [
    [5, 5, 'easy', 4],
    [7, 7, 'medium', 4],
    [7, 7, 'hard', 4],
    [10, 6, 'easy', 4],
    [8, 6, 'easy', 3],
    [8, 8, 'hard', 3],
    [7, 7, 'easy', 5],
    [8, 8, 'hard', 5],
  ];
  for (const [w, h, d, sides] of cases) {
    it(`generates a unique ${w}x${h} ${d} puzzle with ${sides}-sided cells`, () => {
      const p = generatePuzzle({ w, h, difficulty: d, seed: 'test', sides });
      const g = new Grid(w, h, sides);
      expect(isSingleLoop(g, p.solution)).toBe(true);
      const { count, firstSolution } = new Solver(g, p.clues).countSolutions(2);
      expect(count).toBe(1);
      expect(isSolution(p, firstSolution!)).toBe(true);
      // Clues agree with the solution.
      for (let c = 0; c < g.numCells; c++) {
        if (p.clues[c] < 0) continue;
        let k = 0;
        for (const e of g.cellEdges(c)) k += p.solution[e];
        expect(k).toBe(p.clues[c]);
      }
    });
  }

  it('is deterministic for the same seed', () => {
    const a = generatePuzzle({ w: 6, h: 6, difficulty: 'medium', seed: 'abc' });
    const b = generatePuzzle({ w: 6, h: 6, difficulty: 'medium', seed: 'abc' });
    expect(a.clues).toEqual(b.clues);
  });
});

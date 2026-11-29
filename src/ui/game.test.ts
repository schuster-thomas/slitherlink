import { describe, expect, it } from 'vitest';
import { generatePuzzle } from '../core/generator';
import { CROSS, LINE } from '../core/solver';
import { Game } from './game';

describe('Game', () => {
  const puzzle = generatePuzzle({ w: 5, h: 5, difficulty: 'easy', seed: 'game' });

  it('detects a win when all loop edges are drawn (crosses optional)', () => {
    const game = new Game(puzzle);
    expect(game.solved).toBe(false);
    game.beginStroke();
    puzzle.solution.forEach((s, e) => {
      if (s) game.strokeSet(e, LINE);
    });
    game.endStroke();
    expect(game.solved).toBe(true);
    expect(game.mistakes()).toEqual([]);
  });

  it('undoes and redoes a whole stroke', () => {
    const game = new Game(puzzle);
    game.beginStroke();
    game.strokeSet(0, LINE);
    game.strokeSet(1, CROSS);
    game.endStroke();
    game.undo();
    expect(game.edges[0]).toBe(0);
    expect(game.edges[1]).toBe(0);
    game.redo();
    expect(game.edges[0]).toBe(LINE);
    expect(game.edges[1]).toBe(CROSS);
  });

  it('restores saved progress', () => {
    const game = new Game(puzzle);
    game.beginStroke();
    game.strokeSet(3, LINE);
    game.endStroke();
    const copy = new Game(puzzle, game.serialize());
    expect(copy.edges[3]).toBe(LINE);
  });

  describe('impossibleEdges', () => {
    // 3x3 grid; centre cell has a 0, top-left a 1.
    const p3 = {
      w: 3,
      h: 3,
      difficulty: 'easy' as const,
      seed: 't',
      clues: [1, -1, -1, -1, 0, -1, -1, -1, -1],
      solution: [1, 1, 1, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1],
    };

    it('hides the edges of a 0 clue', () => {
      const game = new Game(p3);
      const out = game.impossibleEdges();
      for (let i = 0; i < 4; i++) expect(out[game.grid.cellEdges[4 * 4 + i]]).toBe(1);
      expect(out[game.grid.hEdge(0, 2)]).toBe(0);
    });

    it('hides the rest of a satisfied clue and of a full vertex', () => {
      const game = new Game(p3);
      const g = game.grid;
      game.beginStroke();
      game.strokeSet(g.hEdge(0, 0), LINE);
      game.strokeSet(g.hEdge(0, 1), LINE);
      game.endStroke();
      const out = game.impossibleEdges();
      expect(out[g.vEdge(0, 0)]).toBe(1); // clue 1 is full
      expect(out[g.vEdge(0, 1)]).toBe(1); // vertex (0,1) has two lines
      expect(out[g.hEdge(0, 2)]).toBe(0);
    });

    it('propagates dead ends from crosses', () => {
      const game = new Game(p3);
      const g = game.grid;
      game.beginStroke();
      game.strokeSet(g.hEdge(0, 2), CROSS);
      game.endStroke();
      // Corner vertex (0,3) is left with a single edge.
      expect(game.impossibleEdges()[g.vEdge(0, 3)]).toBe(1);
    });

    it('hides an edge that would close a loop too early', () => {
      const p = { ...p3, clues: Array(9).fill(-1) };
      const game = new Game(p);
      const g = game.grid;
      game.beginStroke();
      game.strokeSet(g.hEdge(0, 0), LINE);
      game.strokeSet(g.vEdge(0, 1), LINE);
      game.strokeSet(g.hEdge(1, 0), LINE);
      game.strokeSet(g.hEdge(3, 2), LINE); // a separate line elsewhere
      game.endStroke();
      expect(game.impossibleEdges()[g.vEdge(0, 0)]).toBe(1);
    });

    it('allows the edge that completes the solution', () => {
      const game = new Game(puzzle);
      const last = puzzle.solution.indexOf(1);
      game.beginStroke();
      puzzle.solution.forEach((s, e) => {
        if (s && e !== last) game.strokeSet(e, LINE);
      });
      game.endStroke();
      expect(game.impossibleEdges()[last]).toBe(0);
    });
  });
});

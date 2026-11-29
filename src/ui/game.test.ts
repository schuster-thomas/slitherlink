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
});

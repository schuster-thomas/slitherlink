# Slitherlink

Slitherlink puzzles generated on the fly in the browser: pick a cell shape (triangles, squares or Cairo pentagons), a size (3×3 to 20×20) and a difficulty, and a new puzzle with a unique solution is created in a Web Worker.

**Play:** https://schuster-thomas.github.io/slitherlink/

## Offline / install

The page is an installable web app. After the first visit everything is cached by a service worker, so it works without internet, including generating new puzzles. On a phone use **"Add to Home screen"** / **"Install app"** in the browser menu to get an app icon. A new version is picked up the next time the app is opened online (reload once to use it).

## How it works

1. **Loop:** a random region of cells is grown so that it stays connected, has no holes and never touches itself only at a corner. Its border is a single closed loop.
2. **Clues:** every cell gets the number of its sides on the loop.
3. **Reduction:** clues are removed one by one as long as the puzzle stays solvable by the logic of the chosen difficulty. Logic deductions are sound, so a fully solved puzzle is guaranteed to be unique.

| Difficulty | Logic allowed |
|---|---|
| Easy | Local rules + short "what if" trials (≤ 4 steps until a contradiction) |
| Medium | Longer trials (≤ 16 steps) + facts that follow from both cases of an edge |
| Hard | Trials of any length |

A puzzle is identified by its size, difficulty, seed and cell shape, so `?w=10&h=10&d=medium&s=abc123` always produces the same puzzle. `g=3` (triangles) or `g=5` (pentagons) selects another shape; squares are the default.

## Development

```sh
npm install
npm run dev     # http://localhost:5173/slitherlink/
npm test
npm run build
```

Pushing to `main` builds and deploys to GitHub Pages via `.github/workflows/deploy.yml`.

## Structure

- `src/core/grid.ts` – grid topology (cells, edges, vertices) for triangles, squares and Cairo pentagons
- `src/core/solver.ts` – propagation solver with undo trail, trial logic and solution counting
- `src/core/generator.ts` – loop generator, clue reduction, difficulty grading
- `src/worker.ts` – runs the generator off the main thread
- `src/ui/` – game state, SVG board, styles
- `src/sw.js` – service worker for offline use; `vite.config.ts` writes it to `dist/sw.js` with the list of built files
- `public/` – web app manifest and icons

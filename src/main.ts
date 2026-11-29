import './ui/style.css';
import {
  DIFFICULTIES,
  MAX_SIZE,
  MIN_SIZE,
  type Difficulty,
  SIDES,
  type Puzzle,
  type PuzzleParams,
  type Sides,
} from './core/generator';
import { newSeed } from './core/rng';
import { Board } from './ui/board';
import { Game } from './ui/game';
import type { WorkerResponse } from './worker';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const form = $<HTMLFormElement>('settings');
const newDialog = $<HTMLDialogElement>('new-dialog');
const inputW = $<HTMLInputElement>('w');
const inputH = $<HTMLInputElement>('h');
const boardEl = $<HTMLDivElement>('board');
const loadingEl = $<HTMLDivElement>('loading');
const progressEl = $<HTMLProgressElement>('progress');
const statusEl = $<HTMLParagraphElement>('status');
const timerEl = $<HTMLSpanElement>('timer');
const idEl = $<HTMLSpanElement>('puzzle-id');
const hideImpossibleEl = $<HTMLInputElement>('hide-impossible');
const themeBtn = $<HTMLButtonElement>('theme');
const btn = {
  undo: $<HTMLButtonElement>('undo'),
  redo: $<HTMLButtonElement>('redo'),
  check: $<HTMLButtonElement>('check'),
  clear: $<HTMLButtonElement>('clear'),
  newGame: $<HTMLButtonElement>('new'),
  cancelNew: $<HTMLButtonElement>('new-cancel'),
  share: $<HTMLButtonElement>('share'),
};

const SETTINGS_KEY = 'slitherlink:settings';
const SAVE_PREFIX = 'slitherlink:save:';
const HIDE_KEY = 'slitherlink:hideImpossible';

let game: Game | null = null;
let board: Board | null = null;
let worker: Worker | null = null;
let elapsed = 0;
let timerStart = 0;
let timerHandle = 0;

// ------------------------------------------------------------ params & URL

function clamp(n: number): number {
  return Math.max(MIN_SIZE, Math.min(MAX_SIZE, Math.round(n) || 10));
}

type Settings = Pick<PuzzleParams, 'w' | 'h' | 'difficulty'> & { sides: Sides };

function toSides(x: unknown): Sides {
  const n = Number(x);
  return SIDES.includes(n as Sides) ? (n as Sides) : 4;
}

function paramsFromUrl(): (PuzzleParams & { sides: Sides }) | null {
  const q = new URLSearchParams(location.search);
  const seed = q.get('s');
  const d = q.get('d') as Difficulty;
  if (!seed || !DIFFICULTIES.includes(d)) return null;
  return {
    w: clamp(Number(q.get('w'))),
    h: clamp(Number(q.get('h'))),
    difficulty: d,
    seed,
    sides: toSides(q.get('g') ?? 4),
  };
}

function writeUrl(p: PuzzleParams): void {
  const q = new URLSearchParams({ w: String(p.w), h: String(p.h), d: p.difficulty, s: p.seed });
  // Squares are the default; their links stay as before.
  if (p.sides && p.sides !== 4) q.set('g', String(p.sides));
  history.replaceState(null, '', `${location.pathname}?${q}`);
}

function readForm(): PuzzleParams {
  const data = new FormData(form);
  const d = (data.get('d') as Difficulty) ?? 'medium';
  return {
    w: clamp(Number(inputW.value)),
    h: clamp(Number(inputH.value)),
    difficulty: d,
    seed: newSeed(),
    sides: toSides(data.get('g')),
  };
}

function fillForm(p: Pick<PuzzleParams, 'w' | 'h' | 'difficulty' | 'sides'>): void {
  inputW.value = String(p.w);
  inputH.value = String(p.h);
  const radio = form.querySelector<HTMLInputElement>(`input[name="d"][value="${p.difficulty}"]`);
  if (radio) radio.checked = true;
  const shape = form.querySelector<HTMLInputElement>(`input[name="g"][value="${p.sides ?? 4}"]`);
  if (shape) shape.checked = true;
}

function loadSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '');
    if (DIFFICULTIES.includes(s.difficulty)) {
      return { w: clamp(s.w), h: clamp(s.h), difficulty: s.difficulty, sides: toSides(s.sides) };
    }
  } catch {
    /* use defaults */
  }
  return { w: 10, h: 10, difficulty: 'medium', sides: 4 };
}

const saveKey = (p: PuzzleParams) =>
  `${SAVE_PREFIX}${p.sides && p.sides !== 4 ? `${p.sides}:` : ''}${p.w}x${p.h}:${p.difficulty}:${p.seed}`;

const SHAPE_NAME: Record<Sides, string> = { 3: 'triangles', 4: 'squares', 5: 'pentagons' };

// ------------------------------------------------------------ timer

function formatTime(ms: number): string {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m % 60)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

function currentElapsed(): number {
  return elapsed + (timerStart ? performance.now() - timerStart : 0);
}

function startTimer(): void {
  if (timerStart || !game || game.solved) return;
  timerStart = performance.now();
  timerHandle = window.setInterval(() => (timerEl.textContent = formatTime(currentElapsed())), 500);
}

function stopTimer(): void {
  elapsed = currentElapsed();
  timerStart = 0;
  clearInterval(timerHandle);
  timerEl.textContent = formatTime(elapsed);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopTimer();
    persist();
  } else startTimer();
});

// ------------------------------------------------------------ game

function persist(): void {
  if (!game) return;
  localStorage.setItem(
    saveKey(game.puzzle),
    JSON.stringify({ edges: game.serialize(), elapsed: currentElapsed() }),
  );
}

function updateUi(): void {
  if (!game) return;
  btn.undo.disabled = !game.canUndo();
  btn.redo.disabled = !game.canRedo();
  if (game.solved) {
    stopTimer();
    statusEl.textContent = `Solved in ${formatTime(elapsed)}!`;
    statusEl.className = 'status success';
  }
}

function startGame(puzzle: Puzzle): void {
  let saved: { edges?: string; elapsed?: number } = {};
  try {
    saved = JSON.parse(localStorage.getItem(saveKey(puzzle)) ?? '{}');
  } catch {
    /* ignore corrupt saves */
  }
  stopTimer();
  elapsed = saved.elapsed ?? 0;
  timerEl.textContent = formatTime(elapsed);
  statusEl.textContent = '';
  statusEl.className = 'status';

  game = new Game(puzzle, saved.edges);
  board = new Board(boardEl, game, hideImpossibleEl.checked);
  let saveTimer = 0;
  game.onChange(() => {
    // Messages like "No mistakes so far." only refer to the board they were shown for.
    statusEl.textContent = '';
    statusEl.className = 'status';
    updateUi();
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(persist, 300);
  });
  idEl.textContent = `${puzzle.w}×${puzzle.h} ${SHAPE_NAME[puzzle.sides ?? 4]} ${puzzle.difficulty} · #${puzzle.seed}`;
  updateUi();
  startTimer();
}

function requestPuzzle(params: PuzzleParams): void {
  persist();
  worker?.terminate();
  fillForm(params);
  writeUrl(params);
  localStorage.setItem(
    SETTINGS_KEY,
    JSON.stringify({ w: params.w, h: params.h, difficulty: params.difficulty, sides: params.sides ?? 4 }),
  );
  loadingEl.hidden = false;
  progressEl.value = 0;
  boardEl.classList.add('busy');

  const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  worker = w;
  w.onmessage = (ev: MessageEvent<WorkerResponse>) => {
    const msg = ev.data;
    if (msg.type === 'progress') {
      progressEl.value = msg.value;
      return;
    }
    w.terminate();
    if (worker !== w) return;
    worker = null;
    loadingEl.hidden = true;
    boardEl.classList.remove('busy');
    startGame(msg.puzzle);
  };
  w.onerror = () => {
    loadingEl.hidden = true;
    statusEl.textContent = 'Could not generate a puzzle. Please try again.';
  };
  w.postMessage(params);
}

// ------------------------------------------------------------ controls

btn.newGame.onclick = () => {
  if (game) fillForm(game.puzzle);
  newDialog.showModal();
};
btn.cancelNew.onclick = () => newDialog.close();
// Close when tapping the backdrop.
newDialog.addEventListener('click', (ev) => {
  if (ev.target === newDialog) newDialog.close();
});

form.addEventListener('submit', (ev) => {
  ev.preventDefault();
  newDialog.close();
  requestPuzzle(readForm());
});

btn.undo.onclick = () => game?.undo();
btn.redo.onclick = () => game?.redo();
btn.clear.onclick = () => {
  if (game && confirm('Clear the whole board?')) game.clear();
};
btn.check.onclick = () => {
  if (!game || !board) return;
  const wrong = game.mistakes();
  board.flash(wrong);
  statusEl.className = wrong.length ? 'status error' : 'status';
  statusEl.textContent = wrong.length
    ? `${wrong.length} mistake${wrong.length > 1 ? 's' : ''} highlighted.`
    : 'No mistakes so far.';
};
btn.share.onclick = async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    statusEl.className = 'status';
    statusEl.textContent = 'Link copied to clipboard.';
  } catch {
    prompt('Copy this link:', location.href);
  }
};

try {
  hideImpossibleEl.checked = localStorage.getItem(HIDE_KEY) !== '0';
} catch {
  /* default: on */
}
hideImpossibleEl.addEventListener('change', () => {
  board?.setHideImpossible(hideImpossibleEl.checked);
  try {
    localStorage.setItem(HIDE_KEY, hideImpossibleEl.checked ? '1' : '0');
  } catch {
    /* not persisted */
  }
});

// ------------------------------------------------------------ light / dark

const THEME_KEY = 'slitherlink:theme';
const THEME_BG = { light: '#f7f5f0', dark: '#15171a' };
const systemDark = matchMedia('(prefers-color-scheme: dark)');

function currentTheme(): 'light' | 'dark' {
  const t = document.documentElement.dataset.theme;
  if (t === 'light' || t === 'dark') return t;
  return systemDark.matches ? 'dark' : 'light';
}

function showTheme(): void {
  const theme = currentTheme();
  // The button shows the mode it switches to.
  themeBtn.querySelector<SVGElement>('.icon-sun')!.style.display = theme === 'dark' ? '' : 'none';
  themeBtn.querySelector<SVGElement>('.icon-moon')!.style.display = theme === 'light' ? '' : 'none';
  const label = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
  themeBtn.title = label;
  themeBtn.setAttribute('aria-label', label);
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    meta.content = THEME_BG[theme];
  }
}

themeBtn.onclick = () => {
  const next = currentTheme() === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    /* not persisted */
  }
  showTheme();
};
systemDark.addEventListener('change', showTheme);
showTheme();

document.addEventListener('keydown', (ev) => {
  if (!(ev.ctrlKey || ev.metaKey) || !game) return;
  const key = ev.key.toLowerCase();
  if (key === 'z' && !ev.shiftKey) game.undo();
  else if (key === 'y' || (key === 'z' && ev.shiftKey)) game.redo();
  else return;
  ev.preventDefault();
});

window.addEventListener('pagehide', persist);

// ------------------------------------------------------------ start

const fromUrl = paramsFromUrl();
fillForm(fromUrl ?? loadSettings());
requestPuzzle(fromUrl ?? { ...loadSettings(), seed: newSeed() });

// Offline support (see src/sw.js); only in the built app.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {
    /* offline mode unavailable */
  });
}

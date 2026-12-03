// Nonogram solver, written from scratch for make.fun nonogram-solver-01-run-20261202.
//
// Approach: exact line solving by forward/backward DP over block placements
// (a cell is forced iff every placement consistent with the known cells agrees
// on it), propagated worklist-style -- only lines crossing a changed cell are
// re-solved -- then depth-first search branching on the most constrained line
// (whole-line placements when the line has few of them, else a single cell,
// filled first). Fully deterministic: the search is bounded by counted work
// units (line solves / nodes), never by the wall clock, so two runs write
// identical bytes. Every puzzle always gets a format-valid answer written,
// even if the search budget runs out.
//
// Usage (grader): node /bot/main.ts  (reads /input/<id>/puzzle.txt, writes
//   /output/<id>/solution.txt). Locally the dirs can be overridden with
//   MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// Deterministic work counter: every line-solve call is one unit. The search
// below is capped in these units, so runtime is bounded by work, not time.
let work = 0;

// Scratch buffers reused across lineSolve calls: the DP tables, the
// coverage difference array and the empty-cell prefix sums. lineSolve is
// never re-entered, so sharing them is safe and avoids an allocation per
// call.
let _fwd = new Uint8Array(0);
let _bwd = new Uint8Array(0);
let _diff = new Int32Array(0);
let _emptyPref = new Int32Array(0);

// Solve one line exactly. clue: block lengths; n: line length; known: Int8Array
// of UNKNOWN/FILLED/EMPTY. Returns an Int8Array of forced cells (UNKNOWN where
// the cell is still free) or null when no placement is consistent.
function lineSolve(clue, n, known) {
  work++;
  const m = clue.length;
  const W = m + 1;
  const size = (n + 1) * W;
  if (_fwd.length < size) {
    _fwd = new Uint8Array(size * 2);
    _bwd = new Uint8Array(size * 2);
  }
  if (_diff.length < n + 1) _diff = new Int32Array((n + 1) * 2);
  if (_emptyPref.length < n + 1) _emptyPref = new Int32Array((n + 1) * 2);
  const fwd = _fwd;
  const bwd = _bwd;
  const diff = _diff;
  const emptyPref = _emptyPref;
  fwd.fill(0, 0, size);
  bwd.fill(0, 0, size);
  diff.fill(0, 0, n + 1);
  emptyPref[0] = 0;
  for (let i = 0; i < n; i++) emptyPref[i + 1] = emptyPref[i] + (known[i] === EMPTY ? 1 : 0);
  const fits = (s, L) => emptyPref[s + L] - emptyPref[s] === 0;
  fwd[0] = 1;
  for (let p = 0; p <= n; p++) {
    for (let b = 0; b <= m; b++) {
      if (!fwd[p * W + b]) continue;
      if (p < n && known[p] !== FILLED) fwd[(p + 1) * W + b] = 1;
      if (b < m) {
        const L = clue[b];
        if (p + L <= n && fits(p, L) && (p + L === n || known[p + L] !== FILLED)) {
          const nx = p + L + (p + L < n ? 1 : 0);
          fwd[nx * W + b + 1] = 1;
        }
      }
    }
  }
  if (!fwd[n * W + m]) return null;
  bwd[n * W + m] = 1;
  for (let p = n - 1; p >= 0; p--) {
    for (let b = m; b >= 0; b--) {
      let v = 0;
      if (known[p] !== FILLED && bwd[(p + 1) * W + b]) v = 1;
      if (!v && b < m) {
        const L = clue[b];
        if (p + L <= n && fits(p, L) && (p + L === n || known[p + L] !== FILLED)) {
          const nx = p + L + (p + L < n ? 1 : 0);
          if (bwd[nx * W + b + 1]) v = 1;
        }
      }
      bwd[p * W + b] = v;
    }
  }
  // Coverage: every (block, start) that can appear in a full placement adds
  // +1 over its cells; a cell is fillable iff its running total is > 0.
  for (let b = 0; b < m; b++) {
    const L = clue[b];
    for (let s = 0; s + L <= n; s++) {
      if (!fwd[s * W + b]) continue;
      if (!fits(s, L)) continue;
      if (s + L < n && known[s + L] === FILLED) continue;
      const nx = s + L + (s + L < n ? 1 : 0);
      if (!bwd[nx * W + b + 1]) continue;
      diff[s]++;
      diff[s + L]--;
    }
  }
  const out = new Int8Array(n);
  let cover = 0;
  for (let i = 0; i < n; i++) {
    cover += diff[i];
    const canFill = cover > 0;
    let canEmpty = false;
    for (let b = 0; b <= m; b++) {
      if (fwd[i * W + b] && bwd[(i + 1) * W + b]) { canEmpty = true; break; }
    }
    if (!canEmpty) {
      // Cell i may also be the separator right after block b-1 ends at i-1:
      // fwd consumed that separator as part of placing the block, so fwd[i]
      // alone misses it. Check the block ending exactly at i-1 instead.
      for (let b = 1; b <= m; b++) {
        const L = clue[b - 1];
        const s = i - L;
        if (s >= 0 && fwd[s * W + b - 1] && bwd[(i + 1) * W + b] && fits(s, L)) {
          canEmpty = true;
          break;
        }
      }
    }
    // A known filled cell can never be empty, and a known empty cell can
    // never be filled, whatever the DP tables say about its neighbours.
    if (known[i] === FILLED) canEmpty = false;
    if (!canFill && !canEmpty) return null;
    out[i] = canFill && !canEmpty ? FILLED : (!canFill && canEmpty ? EMPTY : UNKNOWN);
  }
  return out;
}

// Propagate line solving to a fixed point, worklist-driven: only lines that
// cross a changed cell are re-solved. seeds is null (queue every line, for a
// fresh grid) or a list of [isRow, idx] lines to start from. Deterministic:
// the queue is FIFO in insertion order. Returns 'solved' | 'stuck' |
// 'contradiction'. Mutates grid in place.
function propagate(grid, W, H, rows, cols, seeds) {
  const rowKnown = new Int8Array(W);
  const colKnown = new Int8Array(H);
  const qIsRow = [];
  const qIdx = [];
  let qHead = 0;
  const rowQueued = new Uint8Array(H);
  const colQueued = new Uint8Array(W);
  function pushRow(y) {
    if (!rowQueued[y]) { rowQueued[y] = 1; qIsRow.push(true); qIdx.push(y); }
  }
  function pushCol(x) {
    if (!colQueued[x]) { colQueued[x] = 1; qIsRow.push(false); qIdx.push(x); }
  }
  if (seeds === null || seeds === undefined) {
    for (let y = 0; y < H; y++) pushRow(y);
    for (let x = 0; x < W; x++) pushCol(x);
  } else {
    for (const s of seeds) {
      if (s[0]) pushRow(s[1]); else pushCol(s[1]);
    }
  }
  while (qHead < qIsRow.length) {
    const isRow = qIsRow[qHead];
    const idx = qIdx[qHead];
    qHead++;
    if (isRow) {
      rowQueued[idx] = 0;
      for (let x = 0; x < W; x++) rowKnown[x] = grid[idx * W + x];
      const r = lineSolve(rows[idx], W, rowKnown);
      if (r === null) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (r[x] !== UNKNOWN && grid[idx * W + x] === UNKNOWN) {
          grid[idx * W + x] = r[x];
          pushCol(x);
        }
      }
    } else {
      colQueued[idx] = 0;
      for (let y = 0; y < H; y++) colKnown[y] = grid[y * W + idx];
      const r = lineSolve(cols[idx], H, colKnown);
      if (r === null) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (r[y] !== UNKNOWN && grid[y * W + idx] === UNKNOWN) {
          grid[y * W + idx] = r[y];
          pushRow(y);
        }
      }
    }
  }
  for (let i = 0; i < W * H; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return 'solved';
}

// Enumerate the placements of a clue on a line of length n that agree with
// the known cells, stopping after cap+1 of them. Returns { list, total }:
// total is exact while <= cap, else cap+1 ("more than cap"). Each placement
// is an Int8Array with 1 = filled, 0 = empty.
function linePlacements(clue, n, known, cap) {
  const m = clue.length;
  const list = [];
  let total = 0;
  const cur = new Int8Array(n);
  function rec(b, pos) {
    if (total > cap) return;
    if (b === m) {
      for (let i = pos; i < n; i++) if (known[i] === FILLED) return;
      total++;
      if (list.length <= cap) list.push(cur.slice());
      return;
    }
    const L = clue[b];
    let minRest = 0;
    for (let j = b + 1; j < m; j++) minRest += clue[j] + 1;
    for (let s = pos; s + L + minRest <= n; s++) {
      let ok = true;
      for (let i = pos; i < s; i++) {
        if (known[i] === FILLED) { ok = false; break; }
      }
      // A filled cell before the block's start can never be covered by this
      // or any later block, so no larger start works either.
      if (!ok) break;
      for (let i = 0; i < L; i++) if (known[s + i] === EMPTY) { ok = false; break; }
      if (!ok) continue;
      if (s + L < n && known[s + L] === FILLED) continue;
      for (let i = 0; i < L; i++) cur[s + i] = 1;
      rec(b + 1, s + L + 1);
      for (let i = 0; i < L; i++) cur[s + i] = 0;
      if (total > cap) return;
    }
  }
  rec(0, 0);
  return { list, total };
}

// Pick the branching line: the row or column with the fewest consistent
// placements. Returns { isRow, idx, unknown, placements } or null when solved.
// placements is the enumerated list only when the line has at most
// PLACEMENT_CAP placements; otherwise null, and the caller branches on a
// single cell of that line instead. (Measured on the practice set: branching
// on one cell of the most constrained line beats branching over a long list
// of whole-line placements -- the binary choice propagates just as far here,
// and a wrong whole-line guess costs a much larger subtree.)
const PLACEMENT_CAP = 16;
function pickLine(grid, W, H, rows, cols) {
  let best = null;
  let bestTotal = Infinity;
  const rowKnown = new Int8Array(W);
  const colKnown = new Int8Array(H);
  for (let y = 0; y < H; y++) {
    let unknown = 0;
    for (let x = 0; x < W; x++) {
      rowKnown[x] = grid[y * W + x];
      if (grid[y * W + x] === UNKNOWN) unknown++;
    }
    if (unknown === 0) continue;
    const p = linePlacements(rows[y], W, rowKnown, PLACEMENT_CAP);
    if (p.total < bestTotal) {
      bestTotal = p.total;
      best = { isRow: true, idx: y, unknown, placements: p.total <= PLACEMENT_CAP ? p : null };
    }
  }
  for (let x = 0; x < W; x++) {
    let unknown = 0;
    for (let y = 0; y < H; y++) {
      colKnown[y] = grid[y * W + x];
      if (grid[y * W + x] === UNKNOWN) unknown++;
    }
    if (unknown === 0) continue;
    const p = linePlacements(cols[x], H, colKnown, PLACEMENT_CAP);
    if (p.total < bestTotal) {
      bestTotal = p.total;
      best = { isRow: false, idx: x, unknown, placements: p.total <= PLACEMENT_CAP ? p : null };
    }
  }
  return best;
}

let nodesUsed = 0;
let nodeBudget = 0;
let workLimit = 0;
// Global work cap for the whole 10-puzzle set, in line solves. At ~25-40 us
// a solve this bounds the run to roughly 10-15 s on this machine, leaving
// margin for the grader's slower sandbox inside the 60 s wall.
const WORK_GLOBAL_LIMIT = 400000;

// Depth-first search with propagation at every node, branching on the most
// constrained line. Returns a solved grid (Int8Array of FILLED/EMPTY) or
// null when the budget is spent.
function dfs(grid, W, H, rows, cols, seeds) {
  const st = propagate(grid, W, H, rows, cols, seeds);
  if (st === 'solved') return grid;
  if (st === 'contradiction') return null;
  if (++nodesUsed > nodeBudget) return null;
  if (work > workLimit) return null;
  const choice = pickLine(grid, W, H, rows, cols);
  if (choice === null) return grid;
  if (choice.placements !== null) {
    // The line is tightly constrained (few placements): branch over them in
    // enumeration order.
    for (const p of choice.placements.list) {
      const next = grid.slice();
      const seeds = [];
      if (choice.isRow) {
        for (let x = 0; x < W; x++) {
          if (grid[choice.idx * W + x] === UNKNOWN) seeds.push([false, x]);
          next[choice.idx * W + x] = p[x] === 1 ? FILLED : EMPTY;
        }
      } else {
        for (let y = 0; y < H; y++) {
          if (grid[y * W + choice.idx] === UNKNOWN) seeds.push([true, y]);
          next[y * W + choice.idx] = p[y] === 1 ? FILLED : EMPTY;
        }
      }
      const solved = dfs(next, W, H, rows, cols, seeds);
      if (solved !== null) return solved;
      if (nodesUsed > nodeBudget) return null;
    }
    return null;
  }
  // No line is tightly constrained: fall back to branching on the first
  // unknown cell of the chosen line, filled first.
  let cell = -1;
  if (choice.isRow) {
    for (let x = 0; x < W; x++) {
      if (grid[choice.idx * W + x] === UNKNOWN) { cell = choice.idx * W + x; break; }
    }
  } else {
    for (let y = 0; y < H; y++) {
      if (grid[y * W + choice.idx] === UNKNOWN) { cell = y * W + choice.idx; break; }
    }
  }
  if (cell < 0) return grid;
  const cy = Math.floor(cell / W);
  const cx = cell - cy * W;
  for (const value of [FILLED, EMPTY]) {
    const next = grid.slice();
    next[cell] = value;
    const solved = dfs(next, W, H, rows, cols, [[true, cy], [false, cx]]);
    if (solved !== null) return solved;
    if (nodesUsed > nodeBudget) return null;
  }
  return null;
}

function parsePuzzle(text) {
  const lines = text.split('\n').filter((l) => l.length > 0);
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (s) => (s === '0' ? [] : s.split(' ').map(Number));
  const rows = [];
  const cols = [];
  for (let y = 0; y < height; y++) rows.push(clue(lines[1 + y]));
  for (let x = 0; x < width; x++) cols.push(clue(lines[1 + height + x]));
  return { width, height, rows, cols };
}

function solvePuzzle(puzzle) {
  const { width: W, height: H, rows, cols } = puzzle;
  const cells = W * H;
  // Node budget scales with size: small puzzles get a deep budget, large ones
  // a shallower one so the 10-puzzle set stays inside the wall budget.
  nodeBudget = cells <= 900 ? 30000 : cells <= 2500 ? 12000 : 6000;
  nodesUsed = 0;
  // Per-puzzle work cap in line solves, and a global cap across the whole
  // set: a run that burns its whole budget on hard puzzles must still finish
  // inside the 60 s wall (a timed-out run scores nothing on any puzzle), so
  // the global cap is what really bounds the set's runtime.
  const perPuzzle = 120000;
  workLimit = Math.min(work + perPuzzle, WORK_GLOBAL_LIMIT);
  const grid = new Int8Array(cells);
  const solved = dfs(grid, W, H, rows, cols, null);
  if (solved !== null) return solved;
  // Budget spent or unsatisfiable (should not happen: every puzzle has a
  // planted solution): fall back to the propagated partial grid so the
  // answer is still format-valid. Unknowns become empty.
  const partial = new Int8Array(cells);
  propagate(partial, W, H, rows, cols);
  return partial;
}

function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(I).sort();
  for (const id of ids) {
    const text = readFileSync(join(I, id, 'puzzle.txt'), 'utf8');
    const puzzle = parsePuzzle(text);
    const grid = solvePuzzle(puzzle);
    const lines = [];
    for (let y = 0; y < puzzle.height; y++) {
      let row = '';
      for (let x = 0; x < puzzle.width; x++) {
        row += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
      }
      lines.push(row);
    }
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), lines.join('\n') + '\n');
  }
}

main();

# Nonogram solver — make.fun nonogram-solver-01-run-20261202

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/diboyy/nonogram-solver-01-run-20261202-entry/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/diboyy/nonogram-solver-01-run-20261202-entry/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

A from-scratch nonogram solver for the [nonogram solver bounty](https://make.fun/bounty/nonogram-solver-01-run-20261202), in a single file, `main.ts` (plain JavaScript
in a `.ts` file; Node 22 runs it as-is). It reads `/input/<id>/puzzle.txt`
for each of the 10 instances and writes `/output/<id>/solution.txt`
(`#` filled, `.` empty, one line per row).

## How it works

- **Exact line solving.** For each row/column, a forward/backward DP over
  block placements decides, for every cell, whether it is filled in all,
  in none, or in some consistent placements. A cell forced one way in every
  placement is fixed; a line with no consistent placement is a
  contradiction. Block-fit tests use empty-cell prefix sums, and fillable
  cells are found with a coverage difference array, so a line solve is
  O(length x blocks). The DP was fuzz-tested against brute-force placement
  enumeration on thousands of random lines (small and realistic 30–70 cell
  lines, with random known cells): zero mismatches.
- **Worklist propagation.** Only lines crossing a changed cell are
  re-solved, and a search child starts from just the lines crossing its
  changed cells.
- **Depth-first search.** At each node the solver branches on the row or
  column with the fewest consistent placements (enumerated, capped at 16):
  over its placements when there are few, otherwise on a single cell of
  that line, filled first. Measured on the practice set, this binary
  cell-branching beats branching over long lists of whole-line placements.
- **Deterministic, work-bounded.** The search is capped by counted work
  units (line solves and nodes), never by the wall clock, and it uses no
  randomness, so two runs write identical bytes. A global work cap bounds
  the whole 10-puzzle set to ~10–15 s, inside the 60 s wall even on a
  slower grader machine; a timed-out run would score nothing, so the cap
  is the priority. Every puzzle always gets a format-valid answer, even
  when the search budget runs out.

## Practice result (kit practice set)

- Score **500,000 / 1,000,000** — 5 of 10 solved: i001, i002, i003, i004,
  i006. Verified with an independent clue checker (each solution re-checked
  row-by-row and column-by-column against `puzzle.txt`).
- i005, i007–i010 (44×43 and 60–70 a side) are not solved within the work
  budget: line solving alone leaves almost every cell unknown on them
  (e.g. i005: 1,874 of 1,892 unknown after propagation), their tightest
  line still has ~1,700 placements, and single-line probing fixes ~1 cell
  per round, so the search tree stays too wide for the 60 s wall. The
  solver falls back to a format-valid (but unscored) grid for those, so
  the entry still passes the "every instance answered" gate.
- Full-set runtime ~15 s on this machine; two runs produce byte-identical
  outputs.

## Layout

- `main.ts` — the whole solver (entrypoint).
- `README.md` — this file.
- `LICENSE` — the kit starter licence.

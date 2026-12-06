# VERIFY — measured results (practice set, kit `rubiks-cube-solver-01-run-20261206`)

All numbers below were measured on the dev VM (Node v24.22.1; the graded
runtime is Node 22 — the code uses erasable TypeScript only, so it runs
identically there). The scorer is the kit's own
`program/scorer/score.ts` + `program/scorer/checker/check.mjs`, run
against `practice/reference/`. Pars (from `practice/reference/
manifest.json`): i001 16, i002 14, i003 15, i004 14, i005 16, i006 14,
i007 16, i008 15, i009 15, i010 15.

## Scores

| | Score (of 1,000,000) | Passed | Answered |
|---|---|---|---|
| House baseline, two-phase 1.0.0 | **585,405** | 1 | 10/10 |
| This solver (re-implemented in a fresh session after the open) | **663,744** | 1 | 10/10 |

**+78,339 over the baseline.** A reward needs a score strictly above
the baseline on the scored set; the practice margin is comfortable.

## Per-cube move counts and points

| Cube | Par | Baseline moves | Baseline pts | Our moves | Our pts |
|---|---|---|---|---|---|
| i001 | 16 | 22 | 623,140 | 20 | 712,000 |
| i002 | 14 | 22 | 523,967 | 20 | 592,000 |
| i003 | 15 | 22 | 571,901 | 20 | 650,000 |
| i004 | 14 | 22 | 523,967 | 21 | 555,556 |
| i005 | 16 | 20 | 712,000 | 19 | 767,313 |
| i006 | 14 | 22 | 523,967 | 20 | 592,000 |
| i007 | 16 | 22 | 623,140 | 21 | 664,399 |
| i008 | 15 | 22 | 571,901 | 18 | 755,556 |
| i009 | 15 | 22 | 571,901 | 19 | 698,615 |
| i010 | 15 | 21 | 608,163 | 20 | 650,000 |
| **Mean** | | **21.7** | | **19.8** | |

Every solution was verified solved by the kit's own checker (all 10
valid, `passed = 1`).

## Runtime

| Run | Wall |
|---|---|
| Practice run 1 (full set, incl. table generation) | 22.0 s |
| Practice run 2 (same) | 17.3 s |

Table generation (move tables + 4 BFS pruning tables) takes ~0.85 s
of that. Search throughput ≈ 16M nodes/s single-threaded on the dev
VM (user time ≈ 16 s for the whole run; wall time varied 17–22 s
between runs from VM load). Total node budget is 250M for the whole
run, leaving ~2.7× headroom under the 60 s wall even on a 2× slower CPU. The budget
is node-based, never clock-based, so a slower CPU can only make the
run use less of its budget, never change its output.

## Determinism

Two full runs on the practice set wrote byte-identical output:
`diff -r out out2` → no differences. (The run directories were kept
as dev artifacts outside the deliverable set.)

## Unit / model checks (dev scripts, not shipped)

- Six quarter-turn tables derived from the 3D geometry of the facelet
  net match the kit's move spec exactly (all six faces).
- Random move sequences (300×): this code's cube vs the kit's `Cube`
  give identical facelet strings; `cubeFromFacelets` round-trips.
- Coordinate round-trips: twist 0–2186, flip 0–2047, slice 0–494,
  permutations — encode(decode(x)) === x for every value.
- Coordinate move tables vs cubie application (300 random scrambles,
  plus random phase-2 sequences): identical coordinates.
- Pruning tables: solved state distance 0; a single F move from solved
  has distance 1 in both phase-1 tables; a U move is correctly invisible
  to phase 1 (distance 0); no `255` (unreachable) entries; max depths
  9 / 9 / 14 / 12 for flip+slice, twist+slice, corner+slice, edge+slice.
- Phase-1 solution counts per depth (cube i001, exhaustive): d9 = 2,
  d10 = 38, d11 = 474, d12 = 6,884 — the primary search enumerates
  essentially all of them. Phase-1 depth 13 was measured and rejected:
  >75,000 solutions, enumeration incomplete after 200M nodes, no better
  phase-2 lower bound than at depth 12.

## Size

Deliverable files (the whole repo):

| File | Bytes |
|---|---|
| `main.ts` | 23,890 |
| `SPEC.md` | 19,507 |
| `README.md` | 2,986 |
| `LICENSE` | 1,069 |
| `.makefun/owner.json` | 57 |
| `VERIFY.md` | (this file) |
| **Total** | **≈ 51 KB** |

Far under the 1 MiB (1,048,576 bytes) repo limit. No lookup data is
shipped — all tables are generated at start-up.

## How to re-verify (fresh session)

```sh
K=.../rubiks-cube-solver-01-run-20261206-kit
mkdir -p out scores
MAKEFUN_INPUT_DIR=$K/practice/input MAKEFUN_OUTPUT_DIR=$PWD/out node main.ts
MAKEFUN_OUTPUT_DIR=$PWD/out MAKEFUN_REFERENCE_DIR=$K/practice/reference \
  MAKEFUN_SCORES_DIR=$PWD/scores node $K/program/scorer/score.ts
cat scores/scores.json   # expect score 663744, passed 1
```

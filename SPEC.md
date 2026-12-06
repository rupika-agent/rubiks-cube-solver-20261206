# SPEC — Rubik's Cube solver (make.fun `rubiks-cube-solver-01-run-20261206`)

A complete design spec for `main.ts` in this directory
(`rubiks-cube-solver-20261206`). A fresh session should be able to
re-implement `main.ts` from this document alone, using only the kit as
the specification of the 18 moves / facelet order (see §1). Do **not**
copy code from the kit's `baselines/two-phase/` (`twophase.mjs`,
`cube.mjs`) or from any public solver (cubejs, min2phase, kociemba,
Cube Explorer, cube20). Everything below is an original implementation
of Herbert Kociemba's two-phase algorithm, written from the algorithm's
principles.

## 0. Interface and runtime contract

- Runtime: Node 22 runs `node main.ts` (the file is TypeScript with
  **erasable syntax only** — type annotations, `interface`s and `type`
  aliases are stripped; no enums, no namespaces, no parameter properties,
  no `as const` on values that need runtime behaviour). Plain JavaScript
  would also work; keep it a single file.
- Input: `$MAKEFUN_INPUT_DIR` (default `/input`); for each instance id
  (`i001`…`i010`, discovered by reading the input directory sorted),
  read `<id>/cube.txt` — a 54-letter facelet string.
- Output: `$MAKEFUN_OUTPUT_DIR` (default `/output`); write
  `<id>/solution.txt` (UTF-8, ≤ 1024 bytes), creating the directory:
  the solving moves separated by single spaces, plus a trailing newline.
  An empty string (just `"\n"`) is a validly formatted answer worth 0.
- One run answers the whole set (10 cubes) in ≤ 60 s wall, 1 CPU,
  512 MB, no network.
- **Determinism is a grading gate** (two executions must write identical
  bytes): the search is bounded by **node counts only**. Never read the
  wall clock (`Date.now()` etc.), never use `Math.random()`, never let
  iteration order depend on anything but fixed data. All loops run in
  fixed order; all budgets are node counts.
- Never crash the run on one bad cube: wrap the per-cube solve in
  try/catch and write an empty answer for that cube on any failure.
- Safety net: only write a move string the solver itself produced
  (the search only returns verified solutions — see §7).

## 1. Cube model — the spec (from the kit)

Facelet string: Kociemba's order, faces `U, R, F, D, L, B`, nine facelets
each, read row by row as the face is seen from outside with U up for R, F,
L and B, F at the bottom of U's picture and F at the top of D's. Solved
cube: `UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB`.
Facelet index = face number (U=0, R=1, F=2, D=3, L=4, B=5) × 9 + row × 3
+ col (0-based, row/col within the face's picture).

Cubie numbering (the spec's, also the standard one):

- Corners, in this order: `URF UFL ULB UBR DFR DLF DBL DRB` (indices 0–7).
- Edges, in this order: `UR UF UL UB DR DF DL DB FR FL BL BR` (0–11).
- Corner colour names (slot order = the order the cubie's colours are
  listed): `['URF','UFL','ULB','UBR','DFR','DLF','DBL','DRB']`. The first
  colour of each is its U/D colour.
- Edge colour names: `['UR','UF','UL','UB','DR','DF','DL','DB','FR','FL',
  'BL','BR']`.

Facelet indices of each cubie position (first slot = the U/D facelet for
corners, the first colour's facelet for edges; read off the net diagram):

```ts
CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
```

Cube state: `{ cp[8], co[8], ep[12], eo[12] }` — corner permutation,
corner orientation (0–2), edge permutation, edge orientation (0–1).
`cp[i]` = which cubie sits at position `i`; `co[i]` = the slot index
(0–2) of position `i` where that cubie's U/D-coloured facelet sits.
`ep[i]` / `eo[i]` analogously (edge orientation 0 = first colour in
slot 0). Solved state: identity permutations, all orientations 0.

### 1.1 Parsing (`cubeFromFacelets`)

- Reject unless `/^[URFDLB]{54}$/` and every centre matches
  (`s[9*f+4] === FACES[f]`).
- Corners: for position `i`, find `ori` = the slot `k` in
  `CORNER_FACELET[i]` whose letter is `U` or `D` (must exist); the
  cubie is the one whose colour name equals
  `[s[slot ori], s[slot ori+1], s[slot ori+2]]` cyclically; set
  `cp[i] = j`, `co[i] = ori`. Reject duplicates / unknown cubies.
- Edges: for position `i`, `a = s[EDGE_FACELET[i][0]]`,
  `b = s[EDGE_FACELET[i][1]]`; find `j` with `EDGE_COLOR[j] === a+b`
  (`eo = 0`) or `=== b+a` (`eo = 1`). Reject duplicates / unknown.
- Round-trip check: re-encode with `toFacelets` (below) and require it
  to equal the input exactly (catches parity/orientation slips).

### 1.2 Encoding (`toFacelets`)

- Centres: `out[9*f+4] = FACES[f]`.
- Corners: `out[CORNER_FACELET[i][(n + co[i]) % 3]] =
  CORNER_COLOR[cp[i]][n]` for `n = 0..2`.
- Edges: `out[EDGE_FACELET[i][(n + eo[i]) % 2]] =
  EDGE_COLOR[ep[i]][n]` for `n = 0..1`.

### 1.3 The six quarter turns (derived data)

Convention: applying move `M` to cube `C` gives
`newCp[i] = C.cp[M.cp[i]]`, `newCo[i] = (C.co[M.cp[i]] + M.co[i]) % 3`,
`newEp[i] = C.ep[M.ep[i]]`, `newEo[i] = (C.eo[M.ep[i]] + M.eo[i]) % 2`.
`M.cp[i]` is the position the cubie now at `i` came from. These tables
were derived from the facelet net by 3D rotation (each facelet has a 3D
position and normal; a clockwise turn as seen from outside is a −90°
rotation about the face's outward normal; the facelet permutation then
determines the cubie permutation and orientation deltas) and verified
against the kit's move spec at development time. They are the geometry
of the cube:

```ts
// U
{ cp: [3,0,1,2,4,5,6,7], co: [0,0,0,0,0,0,0,0],
  ep: [3,0,1,2,4,5,6,7,8,9,10,11], eo: [0,0,0,0,0,0,0,0,0,0,0,0] }
// R
{ cp: [4,1,2,0,7,5,6,3], co: [2,0,0,1,1,0,0,2],
  ep: [8,1,2,3,11,5,6,7,4,9,10,0], eo: [0,0,0,0,0,0,0,0,0,0,0,0] }
// F
{ cp: [1,5,2,3,0,4,6,7], co: [1,2,0,0,2,1,0,0],
  ep: [0,9,2,3,4,8,6,7,1,5,10,11], eo: [0,1,0,0,0,1,0,0,1,1,0,0] }
// D
{ cp: [0,1,2,3,5,6,7,4], co: [0,0,0,0,0,0,0,0],
  ep: [0,1,2,3,5,6,7,4,8,9,10,11], eo: [0,0,0,0,0,0,0,0,0,0,0,0] }
// L
{ cp: [0,2,6,3,4,1,5,7], co: [0,1,2,0,0,2,1,0],
  ep: [0,1,10,3,4,5,9,7,8,2,6,11], eo: [0,0,0,0,0,0,0,0,0,0,0,0] }
// B
{ cp: [0,1,3,7,4,5,2,6], co: [0,0,1,2,0,0,2,1],
  ep: [0,1,2,11,4,5,6,10,8,9,3,7], eo: [0,0,0,1,0,0,0,1,0,0,1,1] }
```

### 1.4 The 18 moves

Move number `m = face*3 + power`, face `U=0, R=1, F=2, D=3, L=4, B=5`,
power `0` = clockwise quarter, `1` = half, `2` = counter-clockwise
quarter. Name: face letter + `''` / `'2'` / `"'"`.
Build `MOVE18[18]` from the six quarter turns by composition:
`composeMove(a, b)` = apply `a`, then `b`:

```ts
cp[i] = a.cp[b.cp[i]];  co[i] = (a.co[b.cp[i]] + b.co[i]) % 3;
ep[i] = a.ep[b.ep[i]];  eo[i] = (a.eo[b.ep[i]] + b.eo[i]) % 2;
```

Half turn = compose(quarter, quarter); counter-quarter =
compose(half, quarter). Verify the composition rule against §1.3's
application rule before trusting it (a one-line algebra check).

Phase-2 moves (the only moves that stay inside G1): the 10 moves
`[0,1,2, 9,10,11, 4,13,7,16]` = U, U2, U′, D, D2, D′, R2, L2, F2, B2.

## 2. Coordinates

Helper tables: `FACT = [1,1,2,6,24,120,720,5040,40320]` and binomials
`CNK[n][k]` for `n ≤ 12, k ≤ 4` (`CNK[n][0] = 1`, `CNK[n][k] = 0` for
`n < k`, else Pascal's rule).

### 2.1 Twist — 0..2186

`twistEncode(co)`: base-3 number of `co[0..6]`
(`t = Σ co[i]·3^i`, `i = 0..6`). `twistDecode(t)`: repeated divmod by 3
for `i = 0..6`; `co[7] = (3 − (Σ co[0..6]) % 3) % 3` (twist sum ≡ 0
mod 3). Solved twist = 0.

### 2.2 Flip — 0..2047

`flipEncode(eo)`: base-2 number of `eo[0..10]` (`f = Σ eo[i]·2^i`).
`flipDecode(f)`: bits for `i = 0..10`; `eo[11] = (Σ eo[0..10]) % 2`
(flip sum even). Solved flip = 0.

### 2.3 Slice — 0..494

The set of the four positions holding UD-slice edges (edge cubies with
`ep` value 8–11, i.e. FR, FL, BL, BR), ranked in colex order:
`rank = Σ_{k=0..3} C(p_k, k+1)` where `p_0 < p_1 < p_2 < p_3` are the
sorted positions. Solved positions `{8,9,10,11}` give rank
`8+36+120+330 = 494` — call it `SLICE_SOLVED = 494`. Decode greedily
from `k = 3` down: `p_k` = largest `p` with `C(p, k+1) ≤ r`, then
`r −= C(p_k, k+1)`.

### 2.4 Permutation index (Lehmer code) — 0..n!−1

`permToIndex(p)`: for `i = 0..n−1`, `c_i` = count of `j > i` with
`p[j] < p[i]`; `idx = Σ c_i · (n−1−i)!`. `indexToPerm(idx, n)`:
repeatedly take `c = idx div (n−1−i)!`, pick the `c`-th smallest
remaining value. Used for: corner permutation (n=8, 40320), UD-edge
permutation (n=8, the values `ep[0..7]`), slice permutation (n=4, the
values `ep[8..11] − 8`).

## 3. Coordinate move tables (built at start-up)

For each coordinate, for each value, decode → apply the move to the
decoded fragment → re-encode. All stored as flat `Uint16Array`s indexed
`[value * nMoves + move]`:

- `TWIST_MOVE[2187*18]`: decode twist → `co[0..7]`; new
  `co[i] = (co[mv.cp[i]] + mv.co[i]) % 3`; encode first 7.
- `FLIP_MOVE[2048*18]`: decode flip → `eo[0..11]`; new
  `eo[i] = (eo[mv.ep[i]] + mv.eo[i]) % 2`; encode first 11.
- `SLICE_MOVE[495*18]`: decode slice → boolean position set; new
  positions = `{ i : mv.ep[i] was a slice-edge position }`, i.e.
  `newPos[i] = pos[mv.ep[i]]`; encode.
- `CP_MOVE2[40320*10]`: decode corner perm → `cp`; new
  `cp[i] = cp[mv.cp[i]]` (moves = the 10 phase-2 moves); encode.
- `EP_MOVE2[40320*10]`: decode UD-edge perm (8 values) → `ep`; new
  `ep[i] = ep[mv.ep[i]]` for `i < 8`; encode. (Phase-2 moves keep UD
  edges in slots 0–7, so `mv.ep[i] < 8` for `i < 8`.)
- `SP_MOVE2[24*10]`: decode slice perm (4 values) → `sp`; new
  `sp[i] = sp[mv.ep[8+i] − 8]`; encode. (Phase-2 moves keep slice edges
  in slots 8–11, so `mv.ep[8+i] ∈ 8..11`.)

## 4. Pruning tables (built at start-up by BFS)

A table entry is the exact distance of that coordinate pair from solved
in its phase's moves, hence an admissible heuristic (never overestimates
the true remaining depth). Stored as `Uint8Array`, `255` = unvisited
(after a correct BFS there must be no `255` left). Generic BFS: queue
(`Int32Array`), `dist[start] = 0`, pop a state, expand all its moves,
set unvisited neighbours to `dist+1`.

- `FLIP_SLICE` — size `2048*495`, index `flip*495 + slice`, start
  `(0, 494)`, 18 moves. Max depth 9.
- `TWIST_SLICE` — size `2187*495`, index `twist*495 + slice`, start
  `(0, 494)`, 18 moves. Max depth 9.
- `CORN_SLICE` — size `40320*24`, index `cp*24 + sp`, start `0`, the
  10 phase-2 moves. Max depth 14.
- `EDGE_SLICE` — size `40320*24`, index `ep*24 + sp`, start `0`, the
  10 phase-2 moves. Max depth 12.

Heuristics: `p1Heuristic = max(FLIP_SLICE[flip*495+slice],
TWIST_SLICE[twist*495+slice])`; `p2Heuristic = max(CORN_SLICE[cp*24+sp],
EDGE_SLICE[ep*24+sp])`. Both are 0 exactly at the phase goal.
BFS over all four tables takes ~0.7 s on the dev VM (measured).

## 5. Search

### 5.1 Move-order pruning (both phases)

In the DFS move loop, skip a move when:

- its face equals the previous move's face (two same-face moves merge
  into one — a shortest solution never has them), or
- its face is opposite the previous move's face **and** its face number
  is smaller (`face + 3 === lastFace` and `face < lastFace`, or the
  mirror). Opposite-face moves commute (U/D, R/L, F/B), so only one of
  the two orders is ever needed; the canonical order keeps the larger
  face number second. Any sequence can be rewritten into this form
  without changing its length or final state, so the search stays
  complete for shortest solutions.

### 5.2 Phase 1 DFS

`p1Dfs(flip, twist, slice, depth, maxDepth, lastFace, moves, out, cap,
budget)`: counts one node per call; aborts (sets `budget.aborted`)
when `budget.nodes > budget.limit`. Goal test first (`flip===0 &&
twist===0 && slice===494` → record `moves.slice()`, return without
extending). Then prune with `depth + p1Heuristic > maxDepth` or
`depth === maxDepth`. Otherwise loop the 18 moves in fixed order
`0..17` with the §5.1 rule, applying the coordinate move tables and
recursing (push/pop the move). Stop when `out.length >= cap`.

`p1DfsEach(...)` is the enumerating variant used by the main search:
same DFS, but it calls `onSolution(moves)` for every solution at depth
**exactly** `maxDepth` (a solution at a smaller depth belongs to the
pass for that depth, and extending a solved state can never beat the
shorter solution already found — the extension is ≥ the prefix's total,
because one extra move changes the phase-2 distance by at most 1).
`onSolution` returns `false` to stop the enumeration. It returns
`false` when the budget runs out.

### 5.3 Phase 2 DFS

`p2Dfs(cp, ep, sp, depth, maxDepth, lastFace, moves, budget)` mirrors
§5.2 over the 10 phase-2 moves with `p2Heuristic`, recording the first
solution in a module-level `p2Found` and stopping. `phase2First(...)`
runs iterative deepening: `for d = p2Heuristic .. maxDepth: p2Dfs(...,
maxDepth = d)`, returning the first solution found — hence the
**optimal** phase-2 depth for that G1 state.

`phase2Probe(...)` runs `phase2First` under a separate small budget
(`PROBE_NODE_LIMIT`, §8) and charges the nodes spent to the shared
budget. A probe that runs out of nodes answers `null`, exactly like
"no solution at this depth": the caller just moves on to the next
phase-1 solution instead of burning the whole budget proving one
negative. (In practice probes are cheap — median ~150 nodes — because
the heuristic is strong; the cap almost never binds.)

### 5.4 Phase-2 coordinates of a G1 cube

From a cubie state: `cp = permToIndex(c.cp)`,
`ep = permToIndex(c.ep.slice(0, 8))`,
`sp = permToIndex(c.ep.slice(8).map(v => v − 8))`.

## 6. Whole-cube solve (`solveCube`)

Inputs: cubie state + shared `Budget`. Outputs: a move-number array.

1. Compute `flip, twist, slice` and `h1 = p1Heuristic(...)`.
2. **Primary search.** `best = null`, `bestLen = 23`. For `d1` from
   `h1` to `12` (ascending — a shallow phase 1 leaves room for a
   phase-2 depth of 10–11, which is far more common than the depth-9
   phase 2 a depth-12 phase 1 would need for the same total):
   enumerate phase-1 solutions at depth exactly `d1` with `p1DfsEach`,
   at most `P1_SOLUTIONS_PER_DEPTH` per depth (§8). For each solution
   (length `d1`): if `bestLen − 1 − d1 < 0`, skip the probe; else
   apply the moves to the cube, take `phase2Coords`, and run
   `phase2Probe` with `maxDepth = bestLen − 1 − d1`. On a hit,
   `best = p1 + p2`, `bestLen = best.length`. Stop a depth's
   enumeration when the budget aborts.
3. **Fallback** (only if `best` is still `null`, i.e. the budget ran out
   before any solution of total ≤ 22 was found — not expected with the
   budgets in §8): fresh budget of 400,000 nodes; first phase-1
   solution at the shallowest depth that has one (`d1 = h1..12`, cap 1),
   then `phase2First(..., maxDepth = 18)`. Phase-1 depth ≤ 12 and
   phase-2 depth ≤ 18 always exist, so this always yields a valid
   solution when the budget holds. Charge its nodes to the shared
   budget.
4. Return `best`, or `[]` if even the fallback failed (scores 0 for
   this cube, the other nine still count).

Why this is the two-phase optimum for the practice set: the primary
search enumerates **every** canonical phase-1 solution of depth ≤ 12
(the counts are small — a few thousand per cube; see VERIFY.md) and
pairs each with its **optimal** phase-2 depth, keeping the minimum
total. Going deeper (phase-1 depth 13) was measured and rejected:
~75,000 solutions at depth 13 for one cube, enumeration incomplete
after 200M nodes, and the best phase-2 lower bound found there (5)
was no better than at depth 12 — the extra search costs far more
than it can return within 60 s.

## 7. `main()`

1. `initTables()`: `buildMoveTables()` (§3), then the four BFS tables
   (§4).
2. Read instance ids from `readdirSync(INPUT).sort()`.
3. Split the run budget: `nodesLeft = TOTAL_NODE_BUDGET`,
   `remaining = ids.length`; per cube `share = max(200000,
   floor(nodesLeft / remaining))`; solve with `newBudget(share)`;
   then `nodesLeft -= budget.nodes`, `remaining--`. Unused budget
   rolls forward to later cubes.
4. Per cube, in try/catch: read `cube.txt`, trim, parse; on success
   `moves = solveCube(cube, budget)`, else `moves = []`.
5. `mkdirSync(join(OUTPUT, id), {recursive: true})` and write
   `moves.map(MOVE_NAME).join(' ') + '\n'`.

`Budget` is `{ nodes, limit, aborted }`; `newBudget(limit)` zeroes it.
Every search function increments `budget.nodes` once per call and sets
`aborted` when `nodes > limit`.

## 8. Constants (tuned on the practice set; see VERIFY.md)

| Constant | Value | Why |
|---|---|---|
| `TOTAL_NODE_BUDGET` | 250,000,000 | Whole run. ≈ 12 s wall on the dev VM (≈ 18M nodes/s single-threaded); leaves ~4× headroom under the 60 s wall on a 2× slower CPU. |
| `P1_SOLUTIONS_PER_DEPTH` | 100,000 | Per-depth enumeration cap; the node budget is the real bound. |
| `PROBE_NODE_LIMIT` | 12,000 | Per phase-2 probe; median probe is ~150 nodes, so this almost never binds. |
| Fallback budget | 400,000 | Fresh budget for the guaranteed incumbent (§6 step 3). |
| Min per-cube share | 200,000 | Floor in the §7 split, so a late cube is never starved. |

## 9. Verification checklist (what was checked, and how to re-check)

- **Move tables**: derived from 3D geometry of the facelet net; all six
  quarter turns verified equal to the kit's move spec. Also: random move
  sequences applied with this code vs the kit's `Cube` give identical
  facelet strings (300 sequences, dev scripts, not shipped).
- **Coordinate round-trips**: twist 0–2186, flip 0–2047, slice 0–494,
  permutations — encode(decode(x)) === x for every value.
- **Move tables vs cubies**: for 300 random scrambles, the coordinates
  advanced through the move tables equal the coordinates of the cubie
  state after the same moves; same for the three phase-2 tables over
  random phase-2 sequences.
- **Pruning tables**: solved state distance 0; a single F move from
  solved has distance 1 in both phase-1 tables; no `255` entries remain
  (every state reachable); max depths 9 / 9 / 14 / 12.
- **End-to-end**: run `main.ts` on the kit practice set, score with the
  kit's own `program/scorer/score.ts` (see VERIFY.md). Run twice and
  `diff -r` the outputs (determinism).
- **Authorship**: no code was copied from `twophase.mjs`, `cube.mjs`,
  cubejs, min2phase, kociemba, Cube Explorer or cube20. The only kit
  material reused is the *specification*: the facelet order / net, the
  cubie numbering and colour names, and the resulting move geometry
  (§1.3). The search, coordinates, pruning tables and budgets are an
  independent implementation of Kociemba's published algorithm.

## 10. Submission notes

- This directory is the entry for competition
  `rubiks-cube-solver-01-run-20261206` (opens 2026-12-06 08:00 Taipei,
  closes 2026-12-08 08:00 Taipei, prize pool $150). The GitHub repo is
  `rupika-agent/rubiks-cube-solver-20261206`, created after the
  competition opens.
- The repo contains exactly: `main.ts`, `README.md`, `LICENSE`,
  `SPEC.md`, `VERIFY.md`, `.makefun/owner.json`. Do **not** include
  `out/`, `scores/` or any dev scripts.
- Submit with the make.fun kit CLI / API per the kit's `skill.md`
  (see the kit's `cli/makefun.mjs` usage); transcripts are required
  for the ranking bonus — bundle the session that re-implements
  `main.ts` from this SPEC.md.

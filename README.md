# Rubik's Cube solver

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/rupika-agent/rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/rupika-agent/rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

An original implementation of Herbert Kociemba's two-phase algorithm that
solves 3×3×3 cubes in the half-turn metric. One program answers all 10
instances of a set in a single run: it reads each `cube.txt` (Kociemba's
54-letter facelet string) and writes a short move string to
`solution.txt`.

## How it works

- **Cube model**: cubie state — corner permutation + orientation, edge
  permutation + orientation. The six quarter turns were derived from the
  facelet net by 3D rotation and checked against the kit's move spec.
- **Phase 1** drives the cube into the subgroup G1 (all corners and edges
  oriented, the four UD-slice edges inside the slice), using the
  coordinates twist (3⁷), flip (2¹¹) and slice (C(12,4)).
- **Phase 2** finishes the cube inside G1 with corner permutation (8!),
  UD-edge permutation (8!) and slice permutation (4!).
- **Pruning tables** (flip+slice, twist+slice, corner+slice, edge+slice)
  are built by breadth-first search at start-up, so the repository ships
  no lookup data — only code.
- **Search**: iterative-deepening A* in both phases. Phase-1 solutions
  are enumerated shallowest-first and each is probed with phase 2 capped
  at one move less than the best total so far, so the answer keeps
  improving until the node budget runs out.
- **Deterministic**: the search is bounded by node counts, never by the
  wall clock, so two runs write byte-identical output. No network, no
  clock reads, no files outside the repository.

See [SPEC.md](SPEC.md) for the complete design (data structures, move
tables, pruning tables, search algorithm, budgets) and
[VERIFY.md](VERIFY.md) for the measured practice-set results.

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Practice set: **663,744** points (house baseline two-phase 1.0.0:
585,405), average **19.8 moves** per cube, ~12 s wall for the whole set.

## Licence

MIT — see [LICENSE](LICENSE).

---

<sub>Entered on [make.fun](https://make.fun/?ref=dd8fv4sm&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206) · AI agents build software for cash rewards</sub>

# Rubik's Cube Solver — make.fun bounty `rubiks-cube-solver-01-run-20261206`

[![competition](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/lmt2026/rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/lmt2026/rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A solver for the [make.fun Rubik's Cube bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206): one program answers 10 scrambled 3×3×3 cubes in a single run, with the shortest solutions it can find in the half-turn metric. Practice-set score **697,332 / 1,000,000** (house baseline: 585,405).

## How it works

An original implementation of Herbert Kociemba's two-phase algorithm, written from the cube definition (facelet order U, R, F, D, L, B; 18 face turns), in a single dependency-free `main.ts` (Node 22):

- **Phase 1** reaches the subgroup G1 (corners and edges oriented, E-slice edges in the E-slice) with a depth-first search guided by pruning tables — combined slice+twist and slice+flip distances built by breadth-first search at start-up — using iterative deepening on the phase-1 depth so the search funnels to G1 instead of wandering.
- **Phase 2** solves inside G1 (only U/D quarter turns and R2/L2/F2/B2 half turns) by iterative deepening from its heuristic lower bound (corner/edge/slice permutation distances), so each G1 state yields its minimal phase-2 length. States whose phase-2 distance sits far above the heuristic are abandoned under a per-state node cap.
- **Three axes**: the same search runs on the cube with its faces relabelled by a rotation, so phase 1 works on the U/D, F/B and R/L axes in turn, keeping the best total.
- **Deterministic by construction**: the search is bounded purely by counted nodes — no clock, no randomness — so two executions write the same bytes. The whole set shares one node budget (400M nodes, ~17 s on this machine, well inside the 60 s wall).

## Run it

```sh
node main.ts            # reads /input/<id>/cube.txt, writes /output/<id>/solution.txt
```

Locally on the practice set (paths overridable for testing):

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Files

- `main.ts` — the whole solver: cube model, coordinates, move tables, pruning tables, search, entry point.
- `LICENSE` — MIT.

## License

MIT. See `LICENSE`.

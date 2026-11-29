# Build notes — rubiks-cube-solver-01-run-20261129

## Approach

A from-scratch implementation of Herbert Kociemba's two-phase algorithm,
written in this session in a single `main.ts` (Node 22, standard library
only, no dependencies, no network):

- **Cubie model** — corners/edges as permutation + orientation arrays.
  The six face turns are the kit subject's own definition
  (`generator/subject/cube.mjs` defines the 18 moves); everything else
  (coordinates, move tables, pruning tables, search, driver) is written
  here.
- **Coordinates** — twist (3^7), flip (2^11), the four middle-slice edges
  (combination × order, 495 × 24), corner permutation URF..DLF (20160),
  edge permutation UR..DF (20160, via its two halves merged in phase 2),
  corner parity. Move tables map (coordinate, move) → coordinate.
- **Pruning tables** — BFS distances: slice×twist and slice×flip for
  phase 1; slice-order × corner-perm × parity and slice-order × edge-perm
  × parity for phase 2. Built with a queue BFS at startup (~2 s).
- **Search** — iterative deepening over phase 1 (all 18 moves, no face
  twice running) into the subgroup `<U, D, R2, F2, L2, B2>`, then for
  every phase-1 solution an iterative-deepening phase 2. The first
  solution sets an upper bound; the search keeps going for shorter ones
  until a fixed **node budget of 30,000,000 nodes per cube** is spent.
  The budget counts nodes, never the wall clock, so two runs write
  byte-identical answers (verified: two full practice runs identical).

## Why it beats the house baseline

The baseline (`baselines/two-phase/`, cubejs) returns its **first**
solution of at most 22 moves. This solver keeps searching inside the
node budget and returns the shortest solution it finds. A 100M-node
budget scores slightly higher (675,609) but takes 42 s, too close to
the 60 s wall for the grading container; 30M nodes is the chosen
balance (13.9 s on this machine).

## Practice-set results (kit scorer, 10 cubes)

| | this solver | baseline two-phase 1.0.0 |
|---|---|---|
| Score | **662,198** | 564,967 |
| Mean solution | 19.5 moves | 21.8 moves |
| Shortest / longest | 16 / 21 moves | 21 / 22 moves |

Per cube: i001 16, i002 20, i003 20, i004 21, i005 19, i006 20, i007 20,
i008 19, i009 20, i010 20 moves. All 10 answered, `passed: 1`.

## Verification done

- Every move table and pruning table compared element-by-element
  against the kit baseline's tables: identical (12/12 tables).
- Facelet parser checked against the kit's `Cube.fromFacelets` on 500
  random scrambles: 0 mismatches.
- Practice run scored with the kit's own scorer (`program/scorer/`):
  662,198, all 10 cubes solved and in format.
- Two full practice runs byte-identical (determinism requirement).
- Repository 22,797 bytes total, under the 1 MiB cap.

## Bugs found while building (fixed)

- `applyEdges` first wrote `c.ep[from]` into the orientation slot;
  the flip table then disagreed with the baseline. Fixed to `c.eo[from]`.
- The F/L/B edge rows were hand-transcribed with adjacent entries
  swapped; replaced from the kit's own `BASIC` data and re-verified
  table-by-table (all identical afterwards).

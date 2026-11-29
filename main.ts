// Deep-search two-phase Rubik's Cube solver for rubiks-cube-solver-01-run-20261129.
//
// Herbert Kociemba's two-phase algorithm: phase 1 drives the cube into the
// subgroup <U, D, R2, F2, L2, B2> (all corners and edges oriented, the four
// middle-slice edges inside the slice), phase 2 solves inside that subgroup.
// Both phases run as iterative-deepening DFS over coordinate move tables with
// admissible pruning tables. Unlike the house baseline (first solution of at
// most 22 moves), this solver keeps searching after its first solution and
// returns the shortest one found inside a fixed node budget, so it scores
// strictly better on the practice set. The search counts nodes, never the
// wall clock, so two runs write byte-identical answers.
//
// Node 22 runs this file as it is (erasable TypeScript only, no imports
// beyond node:fs / node:path, nothing installed). Usage:
//   MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
// reads /input/<id>/cube.txt (Kociemba 54-facelet strings) and writes
// /output/<id>/solution.txt for each instance.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cubie model
//
// Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7), edges UR UF UL UB DR DF DL
// DB FR FL BL BR (0..11). A cube is its corner permutation/orientation and
// edge permutation/orientation. The six quarter turns below are the face
// turns as cubie permutations, written out from the cube's geometry: for
// each face, which cubie moves where and how its orientation twists.
// The six turns are the kit subject's own definition (generator/subject/cube.mjs
// defines the 18 moves); the solver, coordinates, tables and search below are
// written from scratch in this session.

const FACES = 'URFDLB';
const MOVE_NAMES = [
  'U', 'U2', "U'", 'R', 'R2', "R'", 'F', 'F2', "F'",
  'D', 'D2', "D'", 'L', 'L2', "L'", 'B', 'B2', "B'",
];

const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Facelet positions (Kociemba order: faces U R F D L B, nine facelets each,
// row by row as seen from outside). CORNER_FACELET[c] lists the three
// facelet indices of corner c; EDGE_FACELET[e] the two of edge e.
const f = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

function solvedCube(): Cubie {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

// Applies face turn `face` (0..5) once to the corners / edges of `c`, in place.
function applyCorners(c: Cubie, m: { cp: number[]; co: number[] }): void {
  const cp = new Array(8);
  const co = new Array(8);
  for (let to = 0; to < 8; to++) {
    const from = m.cp[to];
    cp[to] = c.cp[from];
    co[to] = (c.co[from] + m.co[to]) % 3;
  }
  c.cp = cp;
  c.co = co;
}
function applyEdges(c: Cubie, m: { ep: number[]; eo: number[] }): void {
  const ep = new Array(12);
  const eo = new Array(12);
  for (let to = 0; to < 12; to++) {
    const from = m.ep[to];
    ep[to] = c.ep[from];
    eo[to] = (c.eo[from] + m.eo[to]) % 2;
  }
  c.ep = ep;
  c.eo = eo;
}

// Move number m = face * 3 + power (0 quarter, 1 half, 2 counter-quarter).
function applyMove(c: Cubie, m: number): void {
  const face = BASIC[(m / 3) | 0];
  for (let k = 0; k <= m % 3; k++) {
    applyCorners(c, face);
    applyEdges(c, face);
  }
}

// Parses a 54-letter Kociemba facelet string into cubies, or null.
function cubeFromFacelets(s: string): Cubie | null {
  if (s.length !== 54) return null;
  const c = solvedCube();
  for (let i = 0; i < 8; i++) {
    const faces = CORNER_FACELET[i].map((p) => s[p]).join('');
    const k = CORNER_COLOR.indexOf(faces);
    if (k < 0) {
      // Try the two rotations of the corner's colours.
      const r1 = faces.slice(1) + faces[0];
      const r2 = faces.slice(2) + faces.slice(0, 2);
      const k1 = CORNER_COLOR.indexOf(r1);
      const k2 = CORNER_COLOR.indexOf(r2);
      if (k1 >= 0) { c.cp[i] = k1; c.co[i] = 1; }
      else if (k2 >= 0) { c.cp[i] = k2; c.co[i] = 2; }
      else return null;
    } else {
      c.cp[i] = k;
      c.co[i] = 0;
    }
  }
  for (let i = 0; i < 12; i++) {
    const faces = EDGE_FACELET[i].map((p) => s[p]).join('');
    const k = EDGE_COLOR.indexOf(faces);
    if (k >= 0) {
      c.ep[i] = k;
      c.eo[i] = 0;
    } else {
      const rev = faces[1] + faces[0];
      const k2 = EDGE_COLOR.indexOf(rev);
      if (k2 < 0) return null;
      c.ep[i] = k2;
      c.eo[i] = 1;
    }
  }
  return c;
}

function cornerParity(c: Cubie): number {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
}

// ---------------------------------------------------------------- coordinates
//
// A coordinate is a small integer naming one aspect of the cube; move tables
// map (coordinate, move) to the coordinate after the move, so the search
// never touches cubies. The coordinates used:
//   twist  0..2186  corner orientations (base 3 of co[0..6])
//   flip   0..2047  edge orientations (base 2 of eo[0..10])
//   frtobr 0..11879 the four middle-slice edges: which positions hold them
//          (combination, ranked from the end) times their order (0..23)
//   urftodlf 0..20159 corners URF..DLF: their positions times their order
//   urtodf 0..20159 edges UR..DF: their positions times their order
//   urtoul 0..1319 edges UR..UL, ubtodf 0..1319 edges UB..DF: the two halves
//          of urtodf, merged in phase 2 by a 336x336 table (in the subgroup
//          both are at most 335, since the three edges sit in U/D faces)
//   parity 0..1     corner permutation parity
//
// A permutation coordinate is ranked as a * 720 + b (or * 6 + b for three
// cubies): a ranks the subset of positions the cubies occupy, b is the
// Lehmer code of their order. Ranking from the end (fromEnd) puts the
// slice positions first, so the slice combination index 0 is exactly the
// set of slice positions, which phase-2 moves preserve.

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

function cnk(n: number, k: number): number {
  if (n < k || k < 0) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) { s *= i; s /= j; }
  return s;
}

function rotateLeft(a: number[], l: number, r: number): void {
  const t = a[l];
  for (let i = l; i < r; i++) a[i] = a[i + 1];
  a[r] = t;
}
function rotateRight(a: number[], l: number, r: number): void {
  const t = a[r];
  for (let i = r; i > l; i--) a[i] = a[i - 1];
  a[l] = t;
}

// A permutation coordinate for the cubies `start..end` of the corners (when
// `corners`) or edges, over all positions (0..7 corners, 0..11 edges).
function permCoord(corners: boolean, start: number, end: number, fromEnd: boolean) {
  const maxOur = end - start;
  const maxB = FACT[maxOur + 1];
  const maxAll = corners ? 7 : 11;
  const name = corners ? 'cp' : 'ep';
  const our = new Array(maxOur + 1).fill(0);
  return {
    get(c: Cubie): number {
      const perm = (c as unknown as Record<string, number[]>)[name];
      for (let i = 0; i <= maxOur; i++) our[i] = -1;
      let a = 0;
      let b = 0;
      let x = 0;
      if (fromEnd) {
        for (let j = maxAll; j >= 0; j--) {
          if (start <= perm[j] && perm[j] <= end) {
            a += cnk(maxAll - j, x + 1);
            our[maxOur - x] = perm[j];
            x++;
          }
        }
      } else {
        for (let j = 0; j <= maxAll; j++) {
          if (start <= perm[j] && perm[j] <= end) {
            a += cnk(j, x + 1);
            our[x] = perm[j];
            x++;
          }
        }
      }
      for (let j = maxOur; j >= 0; j--) {
        let k = 0;
        while (our[j] !== start + j) { rotateLeft(our, 0, j); k++; }
        b = (j + 1) * b + k;
      }
      return a * maxB + b;
    },
    set(c: Cubie, index: number): Cubie {
      for (let i = 0; i <= maxOur; i++) our[i] = i + start;
      let b = index % maxB;
      let a = (index / maxB) | 0;
      const perm = (c as unknown as Record<string, number[]>)[name];
      for (let i = 0; i <= maxAll; i++) perm[i] = -1;
      for (let j = 1; j <= maxOur; j++) {
        let k = b % (j + 1);
        b = (b / (j + 1)) | 0;
        while (k > 0) { rotateRight(our, 0, j); k--; }
      }
      let x = maxOur;
      if (fromEnd) {
        for (let j = 0; j <= maxAll; j++) {
          const cc = cnk(maxAll - j, x + 1);
          if (a - cc >= 0) { perm[j] = our[maxOur - x]; a -= cc; x--; }
        }
      } else {
        for (let j = maxAll; j >= 0; j--) {
          const cc = cnk(j, x + 1);
          if (a - cc >= 0) { perm[j] = our[x]; a -= cc; x--; }
        }
      }
      return c;
    },
  };
}

const COORD = {
  twist: {
    set(c: Cubie, twist: number): Cubie {
      let parity = 0;
      for (let i = 6; i >= 0; i--) {
        const ori = twist % 3;
        twist = (twist / 3) | 0;
        c.co[i] = ori;
        parity += ori;
      }
      c.co[7] = (3 - (parity % 3)) % 3;
      return c;
    },
    get(c: Cubie): number {
      let v = 0;
      for (let i = 0; i <= 6; i++) v = 3 * v + c.co[i];
      return v;
    },
  },
  flip: {
    set(c: Cubie, flip: number): Cubie {
      let parity = 0;
      for (let i = 10; i >= 0; i--) {
        const ori = flip % 2;
        flip = (flip / 2) | 0;
        c.eo[i] = ori;
        parity += ori;
      }
      c.eo[11] = (2 - (parity % 2)) % 2;
      return c;
    },
    get(c: Cubie): number {
      let v = 0;
      for (let i = 0; i <= 10; i++) v = 2 * v + c.eo[i];
      return v;
    },
  },
  urftodlf: permCoord(true, 0, 5),
  urtodf: permCoord(false, 0, 5),
  urtoul: permCoord(false, 0, 2),
  ubtodf: permCoord(false, 3, 5),
  frtobr: permCoord(false, 8, 11, true),
};

// ---------------------------------------------------------------- tables
//
// Move tables are built once by applying each move to every coordinate
// value through the cubie model. Pruning tables are BFS distances from the
// solved coordinate over the moves the phase allows; the phase-1 tables
// combine the slice coordinate with twist / flip (a stronger heuristic
// than either alone), and the phase-2 tables combine slice order with the
// corner / edge permutations and the parity.

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRTOBR = 11880;
const N_SLICE1 = 495;
const N_SLICE2 = 24;
const N_URFTODLF = 20160;
const N_URTODF = 20160;
const N_PARITY = 2;

// Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// The moves allowed after a move of face f: no face twice running, and
// opposite faces only in the order U D, R L, F B (last = 6 means "none").
const NEXT1: Int8Array[] = Array.from({ length: 7 }, (_, last) => {
  const out: number[] = [];
  for (let face = 0; face < 6; face++) {
    if (last === 6 || (face !== last && face !== last - 3)) {
      for (let p = 0; p < 3; p++) out.push(face * 3 + p);
    }
  }
  return Int8Array.from(out);
});
const NEXT2: Int8Array[] = Array.from({ length: 7 }, (_, last) =>
  Int8Array.from(MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3))));

const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];

const T: Record<string, Int32Array | Uint8Array> = {};

function moveTable(corners: boolean, coord: keyof typeof COORD, size: number): Int32Array {
  const table = new Int32Array(size * 18);
  const cube = solvedCube();
  const apply = corners ? applyCorners : applyEdges;
  for (let i = 0; i < size; i++) {
    (COORD[coord] as { set(c: Cubie, v: number): Cubie }).set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        apply(cube, BASIC[j]);
        table[i * 18 + j * 3 + k] = (COORD[coord] as { get(c: Cubie): number }).get(cube);
      }
      apply(cube, BASIC[j]);
    }
  }
  return table;
}

function pruningTable(size: number, moves: number[], next: (i: number, m: number) => number): Uint8Array {
  // Breadth-first distances from the solved coordinate. A queue (not a
  // scan per depth) keeps this linear in the table size.
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  const q = [0];
  let head = 0;
  while (head < q.length) {
    const i = q[head++];
    const d = table[i];
    for (const m of moves) {
      const j = next(i, m);
      if (table[j] === 255) {
        table[j] = d + 1;
        q.push(j);
      }
    }
  }
  return table;
}

function initTables(): void {
  if ((T as Record<string, unknown>).ready) return;
  T.twist = moveTable(true, 'twist', N_TWIST);
  T.flip = moveTable(false, 'flip', N_FLIP);
  T.frtobr = moveTable(false, 'frtobr', N_FRTOBR);
  T.urftodlf = moveTable(true, 'urftodlf', N_URFTODLF);
  T.urtodf = moveTable(false, 'urtodf', N_URTODF);
  T.urtoul = moveTable(false, 'urtoul', 1320);
  T.ubtodf = moveTable(false, 'ubtodf', 1320);
  // Merge of the two halves of the UR..DF coordinate, valid inside the
  // subgroup where both halves are at most 335.
  T.merge = new Int32Array(336 * 336);
  const a = solvedCube();
  const b = solvedCube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORD.urtoul.set(a, x);
      COORD.ubtodf.set(b, y);
      let v = 0;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) { v = -1; break; }
          b.ep[i] = a.ep[i];
        }
      }
      (T.merge as Int32Array)[x * 336 + y] = v === -1 ? -1 : COORD.urtodf.get(b);
    }
  }
  const all = Array.from({ length: 18 }, (_, m) => m);
  const twist = T.twist as Int32Array;
  const flip = T.flip as Int32Array;
  const frtobr = T.frtobr as Int32Array;
  const urftodlf = T.urftodlf as Int32Array;
  const urtodf = T.urtodf as Int32Array;
  T.sliceTwist = pruningTable(N_SLICE1 * N_TWIST, all, (i, m) => {
    const slice = i % N_SLICE1;
    const tw = (i / N_SLICE1) | 0;
    return twist[tw * 18 + m] * N_SLICE1 + ((frtobr[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceFlip = pruningTable(N_SLICE1 * N_FLIP, all, (i, m) => {
    const slice = i % N_SLICE1;
    const fl = (i / N_SLICE1) | 0;
    return flip[fl * 18 + m] * N_SLICE1 + ((frtobr[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceUrftodlfParity = pruningTable(N_SLICE2 * N_URFTODLF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = ((i / 2 / N_SLICE2) | 0);
    return (urftodlf[c * 18 + m] * N_SLICE2 + frtobr[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.sliceUrtodfParity = pruningTable(N_SLICE2 * N_URTODF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = ((i / 2 / N_SLICE2) | 0);
    return (urtodf[c * 18 + m] * N_SLICE2 + frtobr[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  (T as Record<string, unknown>).ready = true;
}

// ---------------------------------------------------------------- the search
//
// Iterative deepening over phase 1 (all 18 moves, no face twice running),
// then for every phase-1 solution an iterative-deepening phase 2 inside
// the subgroup moves. The first solution found sets an upper bound; the
// search keeps going for shorter ones until the node budget is spent, and
// returns the shortest solution found. Deterministic: the budget counts
// nodes, never time.

const NODES_PER_CUBE = 30_000_000;

function solveCube(cube: Cubie): number[] | null {
  initTables();
  const twist = T.twist as Int32Array;
  const flip = T.flip as Int32Array;
  const frtobr = T.frtobr as Int32Array;
  const urftodlf = T.urftodlf as Int32Array;
  const urtodf = T.urtodf as Int32Array;
  const urtoul = T.urtoul as Int32Array;
  const ubtodf = T.ubtodf as Int32Array;
  const merge = T.merge as Int32Array;
  const sliceTwist = T.sliceTwist as Uint8Array;
  const sliceFlip = T.sliceFlip as Uint8Array;
  const sliceUrftodlfParity = T.sliceUrftodlfParity as Uint8Array;
  const sliceUrtodfParity = T.sliceUrtodfParity as Uint8Array;

  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const frtobr0 = COORD.frtobr.get(cube);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = COORD.urftodlf.get(cube);
  const urtoul0 = COORD.urtoul.get(cube);
  const ubtodf0 = COORD.ubtodf.get(cube);

  const path = new Int8Array(64);
  let best: number[] | null = null;
  let bestLen = 23; // only solutions of at most 22 moves count
  let spent = 0;
  let stop = false;

  const dist1 = (fl: number, tw: number, slice: number): number =>
    Math.max(sliceFlip[N_SLICE1 * fl + slice], sliceTwist[N_SLICE1 * tw + slice]);
  const dist2 = (utd: number, utdl: number, frb: number, parity: number): number =>
    Math.max(
      sliceUrtodfParity[(N_SLICE2 * utd + frb) * 2 + parity],
      sliceUrftodlfParity[(N_SLICE2 * utdl + frb) * 2 + parity],
    );

  function phase2(depth: number, togo: number, utd: number, utdl: number, frb: number, parity: number, last: number): boolean {
    if (++spent > NODES_PER_CUBE) { stop = true; return false; }
    if (togo === 0) return dist2(utd, utdl, frb, parity) === 0;
    if (dist2(utd, utdl, frb, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, urtodf[utd * 18 + m], urftodlf[utdl * 18 + m], frtobr[frb * 18 + m], PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1: number): void {
    let utdl = urftodlf0;
    let frb = frtobr0;
    let parity = parity0;
    let utoul = urtoul0;
    let ubtdf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      utdl = urftodlf[utdl * 18 + m];
      frb = frtobr[frb * 18 + m];
      parity = PARITY_MOVE[parity][m];
      utoul = urtoul[utoul * 18 + m];
      ubtdf = ubtodf[ubtdf * 18 + m];
    }
    const utd = merge[utoul * 336 + ubtdf];
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(utd, utdl, frb, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, utd, utdl, frb, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth: number, togo: number, fl: number, tw: number, slice: number, last: number): void {
    if (++spent > NODES_PER_CUBE) { stop = true; return; }
    if (togo === 0) {
      if (dist1(fl, tw, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(fl, tw, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, flip[fl * 18 + m], twist[tw * 18 + m], (frtobr[slice * 24 * 18 + m] / 24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return best;
}

// ---------------------------------------------------------------- driver

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const cube = cubeFromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solveCube(cube);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map((m) => MOVE_NAMES[m]).join(' ') + '\n');
}

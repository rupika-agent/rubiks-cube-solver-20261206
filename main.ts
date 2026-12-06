// Rubik's Cube solver — make.fun `rubiks-cube-solver-01-run-20261206`.
//
// An original implementation of Herbert Kociemba's two-phase algorithm.
// It reads one 54-letter facelet string per instance from
// $MAKEFUN_INPUT_DIR/<id>/cube.txt and writes the solving moves to
// $MAKEFUN_OUTPUT_DIR/<id>/solution.txt (moves separated by single
// spaces, plus a trailing newline).
//
// Determinism contract: the search is bounded by node counts only. This
// file never reads the wall clock, never uses Math.random(), and every
// loop runs in a fixed order, so two runs write byte-identical output.
// All lookup tables are generated at start-up; the repository ships no
// lookup data. Single file, erasable TypeScript only (runs as
// `node main.ts` on Node 22).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// 0. Constants and budgets (tuned on the practice set; see VERIFY.md)
// ---------------------------------------------------------------------------
const TOTAL_NODE_BUDGET = 250_000_000; // whole run, all 10 cubes
const P1_SOLUTIONS_PER_DEPTH = 100_000; // phase-1 enumeration cap per depth
const PROBE_NODE_LIMIT = 12_000; // per phase-2 probe
const FALLBACK_BUDGET = 400_000; // fresh budget for the guaranteed incumbent
const MIN_CUBE_SHARE = 200_000; // floor when the run budget is split
const SLICE_SOLVED = 494; // colex rank of the slice positions {8,9,10,11}
const MAX_TOTAL_LEN = 23; // primary search only keeps totals <= 22
const MAX_P1_DEPTH = 12;
const MAX_P2_FALLBACK = 18;

// ---------------------------------------------------------------------------
// 1. Cube model
// ---------------------------------------------------------------------------
const FACES = 'URFDLB';

// Facelet indices of each cubie position (Kociemba order; read off the net).
const CORNER_FACELET: number[][] = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET: number[][] = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

interface Move {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
}

interface CubeState {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
}

// The six quarter turns, derived from the facelet net by 3D rotation
// (a clockwise turn seen from outside is a -90 degree rotation about the
// face's outward normal). Applying move M to cube C gives
// newCp[i] = C.cp[M.cp[i]], newCo[i] = (C.co[M.cp[i]] + M.co[i]) % 3,
// newEp[i] = C.ep[M.ep[i]], newEo[i] = (C.eo[M.ep[i]] + M.eo[i]) % 2.
const ZERO8 = [0, 0, 0, 0, 0, 0, 0, 0];
const ZERO12 = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const QUARTER: Move[] = [
  // U
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: ZERO8.slice(),
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: ZERO12.slice() },
  // R
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: ZERO12.slice() },
  // F
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: ZERO8.slice(),
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: ZERO12.slice() },
  // L
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: ZERO12.slice() },
  // B
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// composeMove(a, b) = apply a, then b.
function composeMove(a: Move, b: Move): Move {
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let i = 0; i < 8; i++) {
    cp[i] = a.cp[b.cp[i]];
    co[i] = (a.co[b.cp[i]] + b.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    ep[i] = a.ep[b.ep[i]];
    eo[i] = (a.eo[b.ep[i]] + b.eo[i]) % 2;
  }
  return { cp, co, ep, eo };
}

// The 18 moves: m = face * 3 + power, power 0 = quarter, 1 = half,
// 2 = counter-quarter. Name: face letter + '' / '2' / "'".
const MOVE18: Move[] = [];
const MOVE_NAME: string[] = [];
for (let f = 0; f < 6; f++) {
  const q = QUARTER[f];
  const half = composeMove(q, q);
  const ccw = composeMove(half, q);
  MOVE18.push(q, half, ccw);
  MOVE_NAME.push(FACES[f], FACES[f] + '2', FACES[f] + "'");
}

// The 10 moves that stay inside G1 (phase 2): U, U2, U', D, D2, D', R2, L2, F2, B2.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// Apply one move to a cubie state, returning a fresh state.
function applyMove(c: CubeState, mv: Move): CubeState {
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let i = 0; i < 8; i++) {
    cp[i] = c.cp[mv.cp[i]];
    co[i] = (c.co[mv.cp[i]] + mv.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    ep[i] = c.ep[mv.ep[i]];
    eo[i] = (c.eo[mv.ep[i]] + mv.eo[i]) % 2;
  }
  return { cp, co, ep, eo };
}

function applyMoves(c: CubeState, moves: number[]): CubeState {
  let s = c;
  for (const m of moves) s = applyMove(s, MOVE18[m]);
  return s;
}

function solvedCube(): CubeState {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

// Parse a 54-letter facelet string into a cubie state. Throws on any
// invalid input (bad characters, wrong centres, unknown or duplicate
// cubies, failed round-trip).
function cubeFromFacelets(s: string): CubeState {
  if (!/^[URFDLB]{54}$/.test(s)) throw new Error('facelet string must be 54 letters');
  for (let f = 0; f < 6; f++) {
    if (s[9 * f + 4] !== FACES[f]) throw new Error('centre mismatch on face ' + FACES[f]);
  }
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  const seenCorner = new Array<boolean>(8).fill(false);
  const seenEdge = new Array<boolean>(12).fill(false);
  for (let i = 0; i < 8; i++) {
    const slots = CORNER_FACELET[i];
    let ori = -1;
    for (let k = 0; k < 3; k++) {
      const ch = s[slots[k]];
      if (ch === 'U' || ch === 'D') { ori = k; break; }
    }
    if (ori < 0) throw new Error('corner ' + i + ' has no U/D facelet');
    const name = s[slots[ori]] + s[slots[(ori + 1) % 3]] + s[slots[(ori + 2) % 3]];
    const j = CORNER_COLOR.indexOf(name);
    if (j < 0) throw new Error('unknown corner cubie ' + name);
    if (seenCorner[j]) throw new Error('duplicate corner cubie ' + name);
    seenCorner[j] = true;
    cp[i] = j;
    co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.indexOf(a + b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.indexOf(b + a);
      o = 1;
    }
    if (j < 0) throw new Error('unknown edge cubie ' + a + b);
    if (seenEdge[j]) throw new Error('duplicate edge cubie ' + a + b);
    seenEdge[j] = true;
    ep[i] = j;
    eo[i] = o;
  }
  const cube: CubeState = { cp, co, ep, eo };
  if (toFacelets(cube) !== s) throw new Error('round-trip mismatch');
  return cube;
}

function toFacelets(c: CubeState): string {
  const out = new Array<string>(54);
  for (let f = 0; f < 6; f++) out[9 * f + 4] = FACES[f];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) {
      out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
    }
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) {
      out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
    }
  }
  return out.join('');
}

// ---------------------------------------------------------------------------
// 2. Coordinates
// ---------------------------------------------------------------------------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
// Binomials CNK[n][k] for n <= 12, k <= 4.
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([1, 0, 0, 0, 0]);
  for (let k = 1; k <= 4; k++) {
    CNK[n][k] = n < k ? 0 : CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}

// Twist: base-3 number of co[0..6]; co[7] is forced by the sum mod 3.
function twistEncode(co: number[]): number {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + co[i];
  return t;
}
function twistDecode(t: number): number[] {
  const co = new Array<number>(8);
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    co[i] = t % 3;
    sum += co[i];
    t = Math.floor(t / 3);
  }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}

// Flip: base-2 number of eo[0..10]; eo[11] is forced by the even sum.
function flipEncode(eo: number[]): number {
  let f = 0;
  for (let i = 10; i >= 0; i--) f = f * 2 + eo[i];
  return f;
}
function flipDecode(f: number): number[] {
  const eo = new Array<number>(12);
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    eo[i] = f % 2;
    sum += eo[i];
    f = Math.floor(f / 2);
  }
  eo[11] = sum % 2;
  return eo;
}

// Slice: colex rank of the four positions holding UD-slice edges
// (edge cubies 8..11, i.e. FR, FL, BL, BR).
function sliceEncode(ep: number[]): number {
  const p: number[] = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) p.push(i);
  return CNK[p[0]][1] + CNK[p[1]][2] + CNK[p[2]][3] + CNK[p[3]][4];
}
function sliceDecode(r: number): number[] {
  const p = new Array<number>(4);
  for (let k = 3; k >= 0; k--) {
    let pos = 11;
    while (CNK[pos][k + 1] > r) pos--;
    p[k] = pos;
    r -= CNK[pos][k + 1];
  }
  return p;
}

// Permutation index (Lehmer code), 0..n!-1.
function permToIndex(p: number[]): number {
  const n = p.length;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
function indexToPerm(idx: number, n: number): number[] {
  const rest: number[] = [];
  for (let i = 0; i < n; i++) rest.push(i);
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const c = Math.floor(idx / f);
    idx -= c * f;
    out[i] = rest.splice(c, 1)[0];
  }
  return out;
}

// ---------------------------------------------------------------------------
// 3. Coordinate move tables (built at start-up)
// ---------------------------------------------------------------------------
let TWIST_MOVE: Uint16Array;
let FLIP_MOVE: Uint16Array;
let SLICE_MOVE: Uint16Array;
let CP_MOVE2: Uint16Array;
let EP_MOVE2: Uint16Array;
let SP_MOVE2: Uint16Array;

function buildMoveTables(): void {
  TWIST_MOVE = new Uint16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const co = twistDecode(t);
    for (let m = 0; m < 18; m++) {
      const mv = MOVE18[m];
      const nc = new Array<number>(8);
      for (let i = 0; i < 8; i++) nc[i] = (co[mv.cp[i]] + mv.co[i]) % 3;
      TWIST_MOVE[t * 18 + m] = twistEncode(nc);
    }
  }
  FLIP_MOVE = new Uint16Array(2048 * 18);
  for (let f = 0; f < 2048; f++) {
    const eo = flipDecode(f);
    for (let m = 0; m < 18; m++) {
      const mv = MOVE18[m];
      const ne = new Array<number>(12);
      for (let i = 0; i < 12; i++) ne[i] = (eo[mv.ep[i]] + mv.eo[i]) % 2;
      FLIP_MOVE[f * 18 + m] = flipEncode(ne);
    }
  }
  SLICE_MOVE = new Uint16Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    const pos = sliceDecode(s);
    const inSlice = new Array<boolean>(12).fill(false);
    for (const p of pos) inSlice[p] = true;
    for (let m = 0; m < 18; m++) {
      const mv = MOVE18[m];
      const np: number[] = [];
      for (let i = 0; i < 12; i++) if (inSlice[mv.ep[i]]) np.push(i);
      SLICE_MOVE[s * 18 + m] =
        CNK[np[0]][1] + CNK[np[1]][2] + CNK[np[2]][3] + CNK[np[3]][4];
    }
  }
  CP_MOVE2 = new Uint16Array(40320 * 10);
  EP_MOVE2 = new Uint16Array(40320 * 10);
  SP_MOVE2 = new Uint16Array(24 * 10);
  for (let c = 0; c < 40320; c++) {
    const cp = indexToPerm(c, 8);
    const ep = indexToPerm(c, 8);
    for (let j = 0; j < 10; j++) {
      const mv = MOVE18[P2_MOVES[j]];
      const ncp = new Array<number>(8);
      const nep = new Array<number>(8);
      for (let i = 0; i < 8; i++) {
        ncp[i] = cp[mv.cp[i]];
        nep[i] = ep[mv.ep[i]];
      }
      CP_MOVE2[c * 10 + j] = permToIndex(ncp);
      EP_MOVE2[c * 10 + j] = permToIndex(nep);
    }
  }
  for (let s = 0; s < 24; s++) {
    const sp = indexToPerm(s, 4);
    for (let j = 0; j < 10; j++) {
      const mv = MOVE18[P2_MOVES[j]];
      const nsp = new Array<number>(4);
      for (let i = 0; i < 4; i++) nsp[i] = sp[mv.ep[8 + i] - 8];
      SP_MOVE2[s * 10 + j] = permToIndex(nsp);
    }
  }
}

// ---------------------------------------------------------------------------
// 4. Pruning tables (built at start-up by BFS)
// ---------------------------------------------------------------------------
let FLIP_SLICE: Uint8Array;
let TWIST_SLICE: Uint8Array;
let CORN_SLICE: Uint8Array;
let EDGE_SLICE: Uint8Array;

// Generic BFS over a coordinate pair. `step(state, move)` gives the next
// state; every entry ends up holding the exact distance from `start`.
function buildPrune(
  size: number,
  start: number,
  nMoves: number,
  step: (state: number, move: number) => number,
): Uint8Array {
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  dist[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const s = queue[head++];
    const d = dist[s];
    for (let m = 0; m < nMoves; m++) {
      const ns = step(s, m);
      if (dist[ns] === 255) {
        dist[ns] = d + 1;
        queue[tail++] = ns;
      }
    }
  }
  return dist;
}

function buildPruneTables(): void {
  FLIP_SLICE = buildPrune(2048 * 495, SLICE_SOLVED, 18, (s, m) => {
    const flip = Math.floor(s / 495);
    const slice = s % 495;
    return FLIP_MOVE[flip * 18 + m] * 495 + SLICE_MOVE[slice * 18 + m];
  });
  TWIST_SLICE = buildPrune(2187 * 495, SLICE_SOLVED, 18, (s, m) => {
    const twist = Math.floor(s / 495);
    const slice = s % 495;
    return TWIST_MOVE[twist * 18 + m] * 495 + SLICE_MOVE[slice * 18 + m];
  });
  CORN_SLICE = buildPrune(40320 * 24, 0, 10, (s, j) => {
    const cp = Math.floor(s / 24);
    const sp = s % 24;
    return CP_MOVE2[cp * 10 + j] * 24 + SP_MOVE2[sp * 10 + j];
  });
  EDGE_SLICE = buildPrune(40320 * 24, 0, 10, (s, j) => {
    const ep = Math.floor(s / 24);
    const sp = s % 24;
    return EP_MOVE2[ep * 10 + j] * 24 + SP_MOVE2[sp * 10 + j];
  });
}

function p1Heuristic(flip: number, twist: number, slice: number): number {
  const a = FLIP_SLICE[flip * 495 + slice];
  const b = TWIST_SLICE[twist * 495 + slice];
  return a > b ? a : b;
}
function p2Heuristic(cp: number, ep: number, sp: number): number {
  const a = CORN_SLICE[cp * 24 + sp];
  const b = EDGE_SLICE[ep * 24 + sp];
  return a > b ? a : b;
}

// ---------------------------------------------------------------------------
// 5. Search
// ---------------------------------------------------------------------------
interface Budget {
  nodes: number;
  limit: number;
  aborted: boolean;
}
function newBudget(limit: number): Budget {
  return { nodes: 0, limit, aborted: false };
}
// Charge one node; returns false when the budget is exhausted.
function charge(b: Budget): boolean {
  b.nodes++;
  if (b.nodes > b.limit) {
    b.aborted = true;
    return false;
  }
  return true;
}

// Move-order pruning (SPEC §5.1): skip a move whose face equals the
// previous move's face, or whose face is opposite the previous move's
// face with the smaller face number. Opposite-face moves commute, so
// only one of the two orders is ever needed; the canonical order keeps
// the larger face number second.
function skipMove(face: number, lastFace: number): boolean {
  if (lastFace < 0) return false;
  if (face === lastFace) return true;
  return lastFace - face === 3;
}

// Phase 1 DFS, first-solution variant: records the first solution found
// (any depth <= maxDepth) into `found` and stops when it holds `cap`
// entries. Returns false to stop the whole search (found enough, or the
// budget ran out).
function p1First(
  flip: number, twist: number, slice: number,
  depth: number, maxDepth: number, lastFace: number,
  moves: number[], found: number[][], cap: number, budget: Budget,
): boolean {
  if (!charge(budget)) return false;
  if (flip === 0 && twist === 0 && slice === SLICE_SOLVED) {
    found.push(moves.slice());
    return found.length < cap;
  }
  if (depth + p1Heuristic(flip, twist, slice) > maxDepth) return true;
  if (depth === maxDepth) return true;
  for (let m = 0; m < 18; m++) {
    const face = Math.floor(m / 3);
    if (skipMove(face, lastFace)) continue;
    moves.push(m);
    const ok = p1First(
      FLIP_MOVE[flip * 18 + m], TWIST_MOVE[twist * 18 + m], SLICE_MOVE[slice * 18 + m],
      depth + 1, maxDepth, face, moves, found, cap, budget,
    );
    moves.pop();
    if (!ok) return false;
  }
  return true;
}

// Phase 1 DFS, enumerating variant: calls onSolution for every solution
// at depth exactly maxDepth. A solution at a smaller depth belongs to
// that depth's pass, so it is not extended here. Returns false to stop
// the enumeration (budget out, cap reached, or onSolution said stop).
function p1Each(
  flip: number, twist: number, slice: number,
  depth: number, maxDepth: number, lastFace: number,
  moves: number[], onSolution: (moves: number[]) => boolean,
  counter: { count: number }, cap: number, budget: Budget,
): boolean {
  if (!charge(budget)) return false;
  if (flip === 0 && twist === 0 && slice === SLICE_SOLVED) {
    if (depth === maxDepth) {
      counter.count++;
      if (!onSolution(moves)) return false;
      if (counter.count >= cap) return false;
    }
    return true;
  }
  if (depth + p1Heuristic(flip, twist, slice) > maxDepth) return true;
  if (depth === maxDepth) return true;
  for (let m = 0; m < 18; m++) {
    const face = Math.floor(m / 3);
    if (skipMove(face, lastFace)) continue;
    moves.push(m);
    const ok = p1Each(
      FLIP_MOVE[flip * 18 + m], TWIST_MOVE[twist * 18 + m], SLICE_MOVE[slice * 18 + m],
      depth + 1, maxDepth, face, moves, onSolution, counter, cap, budget,
    );
    moves.pop();
    if (!ok) return false;
  }
  return true;
}

// Phase 2 DFS: records the first solution in `found` and stops.
// Returns false when the search should stop (found, or budget out).
function p2Dfs(
  cp: number, ep: number, sp: number,
  depth: number, maxDepth: number, lastFace: number,
  moves: number[], budget: Budget, found: { moves: number[] | null },
): boolean {
  if (!charge(budget)) return false;
  if (cp === 0 && ep === 0 && sp === 0) {
    found.moves = moves.slice();
    return false;
  }
  if (depth + p2Heuristic(cp, ep, sp) > maxDepth) return true;
  if (depth === maxDepth) return true;
  for (let j = 0; j < 10; j++) {
    const m = P2_MOVES[j];
    const face = Math.floor(m / 3);
    if (skipMove(face, lastFace)) continue;
    moves.push(m);
    const ok = p2Dfs(
      CP_MOVE2[cp * 10 + j], EP_MOVE2[ep * 10 + j], SP_MOVE2[sp * 10 + j],
      depth + 1, maxDepth, face, moves, budget, found,
    );
    moves.pop();
    if (!ok) return false;
  }
  return true;
}

// Optimal phase-2 depth for a G1 state, by iterative deepening.
function phase2First(cp: number, ep: number, sp: number, maxDepth: number, budget: Budget): number[] | null {
  const h = p2Heuristic(cp, ep, sp);
  for (let d = h; d <= maxDepth; d++) {
    const found: { moves: number[] | null } = { moves: null };
    p2Dfs(cp, ep, sp, 0, d, -1, [], budget, found);
    if (found.moves !== null) return found.moves;
    if (budget.aborted) return null;
  }
  return null;
}

// A phase-2 probe under its own small budget; the nodes spent are charged
// to the shared budget. A probe that runs out of nodes answers null,
// exactly like "no solution at this depth".
function phase2Probe(cp: number, ep: number, sp: number, maxDepth: number, shared: Budget): number[] | null {
  const probe = newBudget(PROBE_NODE_LIMIT);
  const res = phase2First(cp, ep, sp, maxDepth, probe);
  shared.nodes += probe.nodes;
  return res;
}

// Phase-2 coordinates of a G1 cubie state.
function phase2Coords(c: CubeState): [number, number, number] {
  const cp = permToIndex(c.cp);
  const ep = permToIndex(c.ep.slice(0, 8));
  const sp = permToIndex(c.ep.slice(8).map((v) => v - 8));
  return [cp, ep, sp];
}

// ---------------------------------------------------------------------------
// 6. Whole-cube solve
// ---------------------------------------------------------------------------
function solveCube(cube: CubeState, budget: Budget): number[] {
  const flip = flipEncode(cube.eo);
  const twist = twistEncode(cube.co);
  const slice = sliceEncode(cube.ep);
  const h1 = p1Heuristic(flip, twist, slice);

  let best: number[] | null = null;
  let bestLen = MAX_TOTAL_LEN;

  // Primary search: enumerate every canonical phase-1 solution of depth
  // <= 12, shallowest first, and pair each with its optimal phase 2.
  for (let d1 = h1; d1 <= MAX_P1_DEPTH; d1++) {
    if (budget.aborted) break;
    const counter = { count: 0 };
    p1Each(flip, twist, slice, 0, d1, -1, [], (p1moves) => {
      if (bestLen - 1 - d1 < 0) return true;
      const g1 = applyMoves(cube, p1moves);
      const [cp, ep, sp] = phase2Coords(g1);
      const p2 = phase2Probe(cp, ep, sp, bestLen - 1 - d1, budget);
      if (p2 !== null) {
        best = p1moves.slice().concat(p2);
        bestLen = best.length;
      }
      return true;
    }, counter, P1_SOLUTIONS_PER_DEPTH, budget);
  }

  // Fallback: only when no solution of total <= 22 was found (not
  // expected with these budgets). First phase-1 solution at the
  // shallowest depth that has one, then phase 2 up to depth 18.
  if (best === null) {
    const fb = newBudget(FALLBACK_BUDGET);
    for (let d1 = h1; d1 <= MAX_P1_DEPTH; d1++) {
      const found: number[][] = [];
      p1First(flip, twist, slice, 0, d1, -1, [], found, 1, fb);
      if (found.length > 0) {
        const g1 = applyMoves(cube, found[0]);
        const [cp, ep, sp] = phase2Coords(g1);
        const p2 = phase2First(cp, ep, sp, MAX_P2_FALLBACK, fb);
        if (p2 !== null) best = found[0].concat(p2);
        break;
      }
      if (fb.aborted) break;
    }
    budget.nodes += fb.nodes;
  }

  return best ?? [];
}

// ---------------------------------------------------------------------------
// 7. main()
// ---------------------------------------------------------------------------
function main(): void {
  buildMoveTables();
  buildPruneTables();
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(inputDir).sort();
  let nodesLeft = TOTAL_NODE_BUDGET;
  let remaining = ids.length;
  for (const id of ids) {
    const share = Math.max(MIN_CUBE_SHARE, Math.floor(nodesLeft / remaining));
    const budget = newBudget(share);
    let moves: number[] = [];
    try {
      const text = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim();
      const cube = cubeFromFacelets(text);
      moves = solveCube(cube, budget);
    } catch {
      moves = [];
    }
    nodesLeft -= budget.nodes;
    remaining--;
    mkdirSync(join(outputDir, id), { recursive: true });
    writeFileSync(join(outputDir, id, 'solution.txt'), moves.map((m) => MOVE_NAME[m]).join(' ') + '\n');
  }
}

main();

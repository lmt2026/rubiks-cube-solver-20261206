// main.ts — Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261206.
//
// Own implementation of Herbert Kociemba's two-phase algorithm, written from
// the cube definition (facelet order U,R,F,D,L,B; 18 face turns). No
// dependencies, no network, no clock, no randomness: the search is bounded
// purely by counted nodes, so two executions write the same bytes.
//
// How it works:
//   Phase 1 reaches the subgroup G1 (corners and edges oriented, E-slice
//   edges in the E-slice) with an IDA*-style depth-first search guided by
//   pruning tables (combined slice+twist and slice+flip distances, built by
//   breadth-first search at start-up). Every G1 state reached is then solved
//   in phase 2 (only U/D quarter turns and R2/L2/F2/B2 half turns) by
//   iterative-deepening search guided by corner/edge/slice permutation
//   distances. The best total found within the node budget wins.
//   A second and third axis (the same search on the cube with its faces
//   relabelled by a rotation, so phase 1 works on the F/B resp. R/L axis)
//   are tried for cubes whose first-axis answer is still long, while node
//   budget remains.
//
// Scoring reminder (from the competition): a solution of `m` moves against
// par `p` scores 200 + 800*min(1, p/m)^2 per cube, so every move saved
// below ~22 is worth a lot; par is 14..16 here.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube ---
// Faces 0..5 = U R F D L B. A clockwise quarter turn of face f sends the
// cubie at position CP[f][to] to position `to`, twisting it by CO[f][to]
// (corners, mod 3) / EO[f][to] (edges, mod 2). These are the face turns
// themselves, the same numbers any Kociemba implementation uses.
const CP = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];
// Facelet indices (0-based) of each corner / edge position, slot 0 being the
// U/D facelet. Corner colours in the same cyclic order as the facelets.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
const FACES = 'URFDLB';
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face of each face

// A cube in cubie form: cp/co (8 corners), ep/eo (12 edges).
function parseCube(s) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) throw new Error('bad cube string');
    const a = s[CORNER_FACELET[i][ori]];
    const b = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const c = s[CORNER_FACELET[i][(ori + 2) % 3]];
    let j = -1;
    for (let k = 0; k < 8; k++) {
      if (CORNER_COLOR[k][0] === a && CORNER_COLOR[k][1] === b && CORNER_COLOR[k][2] === c) { j = k; break; }
    }
    if (j < 0) throw new Error('bad cube string');
    cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = -1, o = 0;
    for (let k = 0; k < 12; k++) {
      if (EDGE_COLOR[k][0] === a && EDGE_COLOR[k][1] === b) { j = k; o = 0; break; }
      if (EDGE_COLOR[k][0] === b && EDGE_COLOR[k][1] === a) { j = k; o = 1; break; }
    }
    if (j < 0) throw new Error('bad cube string');
    ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// Apply one quarter turn of face f to a cubie state (in place, on copies).
function turnFace(c, f) {
  const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
  for (let i = 0; i < 8; i++) { ncp[i] = c.cp[CP[f][i]]; nco[i] = (c.co[CP[f][i]] + CO[f][i]) % 3; }
  for (let i = 0; i < 12; i++) { nep[i] = c.ep[EP[f][i]]; neo[i] = (c.eo[EP[f][i]] + EO[f][i]) % 2; }
  c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
}
function applyMove(c, m) { // m = face*3 + power (0 quarter, 1 half, 2 counter)
  const f = (m / 3) | 0;
  const n = (m % 3) + 1;
  for (let k = 0; k < n; k++) turnFace(c, f);
}
function moveName(m) { return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3]; }

// ---------------------------------------------------------- combinatorics --
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const POW3 = [1, 3, 9, 27, 81, 243, 729, 2187];
const POW2 = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Array(13).fill(0));
  for (let k = 0; k <= 12; k++) CNK[n][k] = k > n ? 0 : k === 0 || k === n ? 1 : CNK[n - 1][k - 1] + CNK[n - 1][k];
}
// Permutation -> Lehmer index (n elements, values a permutation of 0..n-1).
function permIndex(p, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
function indexPerm(idx, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (idx / f) | 0;
    idx -= q * f;
    p[i] = avail.splice(q, 1)[0];
  }
  return p;
}
// Twist: co[0..6] as a base-3 number (co[7] is implied). Flip: eo[0..10]
// as a base-2 number (eo[11] implied). Slice: the 4 positions holding
// E-slice edges (ep value >= 8), colex rank 0..494.
function twistOf(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t += co[i] * POW3[6 - i];
  return t;
}
function untwist(t) {
  const co = new Array(8).fill(0);
  let s = 0;
  for (let i = 0; i < 7; i++) { co[i] = ((t / POW3[6 - i]) | 0) % 3; s += co[i]; }
  co[7] = (3 - (s % 3)) % 3;
  return co;
}
function flipOf(eo) {
  let t = 0;
  for (let i = 0; i < 11; i++) t += eo[i] * POW2[10 - i];
  return t;
}
function unflip(t) {
  const eo = new Array(12).fill(0);
  let s = 0;
  for (let i = 0; i < 11; i++) { eo[i] = ((t / POW2[10 - i]) | 0) % 2; s += eo[i]; }
  eo[11] = s % 2;
  return eo;
}
function sliceOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  // Colex rank of the E-edge positions, flipped so the solved cube
  // (E edges in positions 8..11) has slice 0: G1 is slice 0.
  return 494 - (CNK[pos[0]][1] + CNK[pos[1]][2] + CNK[pos[2]][3] + CNK[pos[3]][4]);
}
function unslice(r) {
  return unsliceRank(494 - r);
}
function unsliceRank(r) {
  const pos = new Array(4);
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (CNK[p + 1][k] <= r) p++;
    pos[k - 1] = p;
    r -= CNK[p][k];
  }
  return pos;
}

// ------------------------------------------------------------ move tables --
// Phase-1 move tables: TW[twist*18+m], FL[flip*18+m], SL[slice*18+m].
// Phase-2 move tables (10 moves only): CPM[cp*10+k], EPM[ep*10+k], SPM[sp*10+k].
// Phase-2 moves, as move numbers: U U2 U' D D2 D' R2 L2 F2 B2.
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const P2FACE = [0, 0, 0, 3, 3, 3, 1, 4, 2, 5];

let TW, FL, SL, CPM, EPM, SPM;
let SLTW_D, SLFL_D, CP_D, EP_D, SP_D; // pruning tables (distances)

function applyCo(co, f, times) {
  let cur = co;
  for (let t = 0; t < times; t++) {
    const nxt = new Array(8);
    for (let i = 0; i < 8; i++) nxt[i] = (cur[CP[f][i]] + CO[f][i]) % 3;
    cur = nxt;
  }
  return cur;
}
function applyEo(eo, f, times) {
  let cur = eo;
  for (let t = 0; t < times; t++) {
    const nxt = new Array(12);
    for (let i = 0; i < 12; i++) nxt[i] = (cur[EP[f][i]] + EO[f][i]) % 2;
    cur = nxt;
  }
  return cur;
}
function applyEpSet(posSet, f, times) { // posSet: boolean[12], positions of E edges
  let cur = posSet;
  for (let t = 0; t < times; t++) {
    const nxt = new Array(12).fill(false);
    for (let to = 0; to < 12; to++) if (cur[EP[f][to]]) nxt[to] = true;
    cur = nxt;
  }
  return cur;
}
function applyCp(cp, f, times) {
  let cur = cp;
  for (let t = 0; t < times; t++) {
    const nxt = new Array(8);
    for (let i = 0; i < 8; i++) nxt[i] = cur[CP[f][i]];
    cur = nxt;
  }
  return cur;
}
function applyEp(ep, f, times) {
  let cur = ep;
  for (let t = 0; t < times; t++) {
    const nxt = new Array(12);
    for (let i = 0; i < 12; i++) nxt[i] = cur[EP[f][i]];
    cur = nxt;
  }
  return cur;
}

function buildMoveTables() {
  TW = new Uint16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const co = untwist(t);
    for (let m = 0; m < 18; m++) TW[t * 18 + m] = twistOf(applyCo(co, (m / 3) | 0, (m % 3) + 1));
  }
  FL = new Uint16Array(2048 * 18);
  for (let t = 0; t < 2048; t++) {
    const eo = unflip(t);
    for (let m = 0; m < 18; m++) FL[t * 18 + m] = flipOf(applyEo(eo, (m / 3) | 0, (m % 3) + 1));
  }
  SL = new Uint16Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    const pos = unslice(s);
    const set = new Array(12).fill(false);
    for (const p of pos) set[p] = true;
    for (let m = 0; m < 18; m++) {
      const ns = applyEpSet(set, (m / 3) | 0, (m % 3) + 1);
      const ep = new Array(12).fill(0);
      let e = 8;
      for (let i = 0; i < 12; i++) if (ns[i]) ep[i] = e++;
      SL[s * 18 + m] = sliceOf(ep);
    }
  }
  CPM = new Uint16Array(40320 * 10);
  for (let c = 0; c < 40320; c++) {
    const cp = indexPerm(c, 8);
    for (let k = 0; k < 10; k++) {
      const m = P2[k];
      CPM[c * 10 + k] = permIndex(applyCp(cp, (m / 3) | 0, (m % 3) + 1), 8);
    }
  }
  EPM = new Uint16Array(40320 * 10);
  for (let e = 0; e < 40320; e++) {
    const ep8 = indexPerm(e, 8);
    const ep = ep8.concat([8, 9, 10, 11]);
    for (let k = 0; k < 10; k++) {
      const m = P2[k];
      const ne = applyEp(ep, (m / 3) | 0, (m % 3) + 1);
      EPM[e * 10 + k] = permIndex(ne.slice(0, 8), 8);
    }
  }
  SPM = new Uint16Array(24 * 10);
  for (let s = 0; s < 24; s++) {
    const sp = indexPerm(s, 4);
    const ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(sp.map((v) => v + 8));
    for (let k = 0; k < 10; k++) {
      const m = P2[k];
      const ne = applyEp(ep, (m / 3) | 0, (m % 3) + 1);
      SPM[s * 10 + k] = permIndex(ne.slice(8).map((v) => v - 8), 4);
    }
  }
}

// Breadth-first distances from 0 over `nMoves` moves of `moveTable`
// (flat, state*nMoves+m). Returns Int8Array; unreachable states stay -1
// (the search treats -1 as 0, an admissible underestimate).
function bfsPrune(size, moveTable, nMoves) {
  const d = new Int8Array(size).fill(-1);
  d[0] = 0;
  const q = new Int32Array(size);
  let head = 0, tail = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++];
    const nd = d[s] + 1;
    const base = s * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveTable[base + m];
      if (d[ns] < 0) { d[ns] = nd; q[tail++] = ns; }
    }
  }
  return d;
}
// Combined phase-1 table: index slice*2187+twist (or slice*2048+flip).
function bfsCombined(nSliceCoord, coordMove, coordSize) {
  const size = 495 * coordSize;
  const d = new Int8Array(size).fill(-1);
  d[0] = 0;
  const q = new Int32Array(size);
  let head = 0, tail = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++];
    const nd = d[s] + 1;
    const sl = (s / coordSize) | 0;
    const co = s - sl * coordSize;
    const slB = sl * 18, coB = co * 18;
    for (let m = 0; m < 18; m++) {
      const ns = SL[slB + m] * coordSize + coordMove[coB + m];
      if (d[ns] < 0) { d[ns] = nd; q[tail++] = ns; }
    }
  }
  return d;
}

function buildPruneTables() {
  // The combined distances dominate the single ones, so max(combined) is
  // already the strongest phase-1 heuristic we build.
  SLTW_D = bfsCombined(2187, TW, 2187);
  SLFL_D = bfsCombined(2048, FL, 2048);
  CP_D = bfsPrune(40320, CPM, 10);
  EP_D = bfsPrune(40320, EPM, 10);
  SP_D = bfsPrune(24, SPM, 10);
}

function h1(tw, fl, sl) {
  const a = SLTW_D[sl * 2187 + tw];
  const b = SLFL_D[sl * 2048 + fl];
  return Math.max(a < 0 ? 0 : a, b < 0 ? 0 : b);
}
function h2(cp, ep, sp) {
  const a = CP_D[cp], b = EP_D[ep], c = SP_D[sp];
  return Math.max(a < 0 ? 0 : a, b < 0 ? 0 : b, c < 0 ? 0 : c);
}

// ---------------------------------------------------------------- search --
// Shared search state, reset per cube. Budgets are counted nodes only.
let nodes = 0;
let nodeLimit = 0;
let aborted = false;
let bestLen = 99;
let bestMoves = null;
let found2 = -1; // actual phase-2 depth when dfs2 succeeds (may be < target)
let path1 = new Array(14).fill(0);
let path2 = new Array(20).fill(0);
// Diagnostics only (never influence the search): G1 states reached,
// phase-2 attempts, phase-2 successes.
let dbgG1 = 0, dbgP2 = 0, dbgP2ok = 0, dbgP2cap = 0;
// Phase-2 node accounting: each G1 state gets its own cap, so one state
// whose phase-2 distance sits far above its heuristic cannot eat the
// whole budget in failed iterative-deepening rounds.
let p2Nodes = 0, p2Limit = 0, p2Aborted = false;
let initCube = null; // the cube being solved, in the current axis frame

function dfs2(cp, ep, sp, depth, target, lastFace) {
  if (++nodes > nodeLimit) { aborted = true; return false; }
  if (++p2Nodes > p2Limit) { p2Aborted = true; return false; }
  const h = h2(cp, ep, sp);
  if (h === 0) { found2 = depth; return true; } // solved; path2[0..depth) is the answer
  if (depth === target) return false;
  if (h > target - depth) return false;
  const cpB = cp * 10, epB = ep * 10, spB = sp * 10;
  for (let k = 0; k < 10; k++) {
    const f = P2FACE[k];
    if (f === lastFace) continue;
    if (OPP[f] === lastFace && f < lastFace) continue;
    path2[depth] = P2[k];
    if (dfs2(CPM[cpB + k], EPM[epB + k], SPM[spB + k], depth + 1, target, f)) return true;
    if (aborted) return false;
  }
  return false;
}

// Try to finish the phase-1 state reached by path1[0..d1). Phase 2 is
// iterative deepening from its heuristic lower bound, so the depth found
// is the state's minimal phase-2 length; a per-state node cap abandons
// states whose phase-2 distance sits far above the heuristic (their
// failed rounds would eat the whole budget), and the phase-2 depth is
// capped at 14 (deeper than that cannot help the totals we want).
// Updates bestMoves/bestLen on success.
let P2_NODE_CAP = 60000;
const P2_MAX_DEPTH = 14;
function tryPhase2(d1) {
  dbgP2++;
  const c = { cp: initCube.cp.slice(), co: initCube.co.slice(), ep: initCube.ep.slice(), eo: initCube.eo.slice() };
  for (let i = 0; i < d1; i++) applyMove(c, path1[i]);
  const cp = permIndex(c.cp, 8);
  const ep = permIndex(c.ep.slice(0, 8), 8);
  const sp = permIndex(c.ep.slice(8).map((v) => v - 8), 4);
  const h = h2(cp, ep, sp);
  if (d1 + h >= bestLen) return;
  const maxL = Math.min(bestLen - 1 - d1, P2_MAX_DEPTH);
  p2Nodes = 0;
  p2Limit = P2_NODE_CAP;
  p2Aborted = false;
  for (let L = h; L <= maxL; L++) {
    if (aborted) return;
    found2 = -1;
    if (dfs2(cp, ep, sp, 0, L, -1)) {
      dbgP2ok++;
      bestLen = d1 + found2;
      bestMoves = path1.slice(0, d1).concat(path2.slice(0, found2));
      return; // minimal phase-2 length for this state
    }
    if (p2Aborted) { dbgP2cap++; return; } // abandon this state
    if (aborted) return;
  }
}

function dfs1(tw, fl, sl, depth, lastFace, maxD1) {
  if (++nodes > nodeLimit) { aborted = true; return; }
  if (aborted) return;
  const h = h1(tw, fl, sl);
  if (h === 0) { dbgG1++; tryPhase2(depth); return; }
  if (depth >= maxD1) return;
  if (depth + h >= bestLen) return;
  if (depth + h > maxD1) return;
  const twB = tw * 18, flB = fl * 18, slB = sl * 18;
  for (let f = 0; f < 6; f++) {
    if (f === lastFace) continue;
    if (OPP[f] === lastFace && f < lastFace) continue;
    const fB = f * 3;
    for (let p = 0; p < 3; p++) {
      const m = fB + p;
      path1[depth] = m;
      dfs1(TW[twB + m], FL[flB + m], SL[slB + m], depth + 1, f, maxD1);
      if (aborted) return;
    }
  }
}

// Face relabellings (rotations) for the extra axes. A rotation is a rigid
// motion of the cube: facelet coordinates transform by rotInv (new -> old)
// and face names by facePerm (old -> new). The relabelled cube's face g
// shows the original face facePermInv[g], colours renamed by facePerm, so
// its U/D axis is a different physical axis of the original cube, and a
// move on relabelled face g is a move on original face facePermInv[g].
// Coordinates: x R+, y U+, z F+; facelet (face, row, col) in the net's
// picture: U rows back->front, D rows front->back, F/B/R/L rows top->bottom,
// U/D/F cols left->right, B cols right->left, R cols front->back,
// L cols back->front.
const FACELET_COORD = (() => {
  // Each facelet as [x, y, z, nx, ny, nz]: its 3D position plus its face
  // normal (three facelets share one corner/edge position but differ in
  // normal, so the normal is part of the identity).
  const NORM = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
  const arr = new Array(54);
  for (let f = 0; f < 6; f++) for (let n = 0; n < 9; n++) {
    const row = (n / 3) | 0, col = n % 3;
    let c;
    if (f === 0) c = [col - 1, 1, row - 1];
    else if (f === 3) c = [col - 1, -1, 1 - row];
    else if (f === 2) c = [col - 1, 1 - row, 1];
    else if (f === 5) c = [1 - col, 1 - row, -1];
    else if (f === 1) c = [1, 1 - row, 1 - col];
    else c = [-1, 1 - row, col - 1];
    arr[f * 9 + n] = c.concat(NORM[f]);
  }
  return arr;
})();
const COORD_INDEX = (() => {
  const m = new Map();
  for (let i = 0; i < 54; i++) m.set(FACELET_COORD[i].join(','), i);
  return m;
})();
const AXES = [
  // axis 0: identity (U/D axis)
  { facePerm: [0, 1, 2, 3, 4, 5], inv: [0, 1, 2, 3, 4, 5], rotInv: (x, y, z) => [x, y, z] },
  // axis 1: rotate about the R axis so old F becomes U (F/B axis)
  { facePerm: [5, 1, 0, 2, 4, 3], inv: [2, 1, 3, 5, 4, 0], rotInv: (x, y, z) => [x, -z, y] },
  // axis 2: rotate about the F axis so old R becomes U (R/L axis)
  { facePerm: [4, 0, 2, 1, 3, 5], inv: [1, 3, 2, 4, 0, 5], rotInv: (x, y, z) => [y, -x, z] },
];
function relabelString(s, axis) {
  const { facePerm, rotInv } = AXES[axis];
  const out = new Array(54);
  for (let j = 0; j < 54; j++) {
    const c = FACELET_COORD[j];
    const op = rotInv(c[0], c[1], c[2]);
    const on = rotInv(c[3], c[4], c[5]);
    const oi = COORD_INDEX.get(op.concat(on).join(','));
    out[j] = FACES[facePerm[FACES.indexOf(s[oi])]];
  }
  return out.join('');
}
function unmapMoves(moves, axis) {
  if (axis === 0) return moves;
  const { inv } = AXES[axis];
  return moves.map((m) => inv[(m / 3) | 0] * 3 + (m % 3));
}

// Node budget for the whole set; shared across cubes, leftovers roll over.
let globalNodes = 0;
let globalLimit = 0;
let cubesLeft = 10;

function solveOne(facelet) {
  bestLen = 99;
  bestMoves = null;
  aborted = false;
  const parsed = parseCube(facelet);
  if (parsed.cp.every((v, i) => v === i) && parsed.co.every((v) => v === 0) &&
      parsed.ep.every((v, i) => v === i) && parsed.eo.every((v) => v === 0)) return [];
  // One node pool for the whole cube, split across the axes: each axis
  // gets an equal share of what is left (unused shares roll to the later
  // axes), so no axis can starve the later cubes. Unused pool rolls over
  // to the remaining cubes through the share formula.
  const cubeBudget = Math.max(1000000, Math.floor((globalLimit - globalNodes) / Math.max(1, cubesLeft)));
  nodes = 0;
  nodeLimit = cubeBudget;
  aborted = false;
  for (let axis = 0; axis < AXES.length; axis++) {
    if (bestLen <= 17) break; // good enough; keep the rest of the budget
    if (nodes >= cubeBudget) break; // cube pool exhausted
    // This axis's share of the cube's remaining pool. `aborted` only
    // means the previous axis spent its share; each axis starts fresh.
    aborted = false;
    const axesLeft = AXES.length - axis;
    const axisShare = Math.max(200000, Math.floor((cubeBudget - nodes) / axesLeft));
    nodeLimit = nodes + axisShare;
    const s = axis === 0 ? facelet : relabelString(facelet, axis);
    initCube = parseCube(s);
    const tw = twistOf(initCube.co), fl = flipOf(initCube.eo), sl = sliceOf(initCube.ep);
    // Phase 1 by iterative deepening: tight depth limits first, so the
    // search funnels to G1 instead of wandering a depth-13 tree. Levels
    // below 10 hold no G1 state for these cubes, so deepening starts
    // there; each level re-finds shallower G1 states, but the deepest
    // level dominates the cost, so the total stays near one deep search.
    const hInit = Math.max(10, h1(tw, fl, sl));
    for (let d1lim = hInit; d1lim <= 13; d1lim++) {
      if (aborted) break;
      if (bestLen <= 17) break;
      if (d1lim + 6 >= bestLen) break; // even a 6-move phase 2 cannot improve
      const beforeLen = bestLen;
      dfs1(tw, fl, sl, 0, -1, d1lim);
      if (bestLen < beforeLen) bestMoves = unmapMoves(bestMoves, axis);
    }
  }
  let cubeNodes = nodes;
  // Fallback that must not fail: if no axis found anything, retry axis 0
  // deeper with a generous cap (any cube has a solution well under this).
  if (bestMoves === null) {
    initCube = parseCube(facelet);
    nodes = 0;
    nodeLimit = 4000000;
    aborted = false;
    bestLen = 25;
    dfs1(twistOf(initCube.co), flipOf(initCube.eo), sliceOf(initCube.ep), 0, -1, 14);
    cubeNodes += nodes;
  }
  globalNodes += cubeNodes;
  cubesLeft--;
  return bestMoves === null ? [] : bestMoves;
}

// ------------------------------------------------------------------ main --
function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  buildMoveTables();
  buildPruneTables();
  // Total node budget for the set (10 cubes). Calibrated so the run stays
  // well inside the 60 s wall on the grader's slower sandbox: ~17 s on
  // this machine for 400M nodes, and the budget (not the clock) bounds
  // the work, so a harder final set costs the same time. Doubling the
  // budget past this point did not improve practice lengths.
  globalLimit = 400000000;
  const ids = readdirSync(I).sort();
  cubesLeft = ids.length;
  for (const id of ids) {
    const s = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const moves = solveOne(s);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}

main();

// A faster drop-in for makefun-diff 1.0.0: run(input) returns make.fun's own patch of
// { old, new }, byte for byte identical to vendor makefun-diff 1.0.0, but computed with
// a V-array Myers search (no per-step path objects) over integer line ids.
//
// The rule it reproduces (see the house baseline's vendor/makefun-diff/index.js):
// lines split after every "\n" ("\r" stays inside its line); common prefix then common
// suffix kept; between them Myers's greedy search, furthest into the old text on each
// diagonal, deletion on a tie, no edge-diagonal pruning, snakes run to the end of each
// equal run; the first path to reach both ends is the script. Patch: header line,
// hunks with up to 3 context lines, runs at most 6 kept lines apart merged, deletions
// before insertions, "%" after a line with no trailing newline, identical texts are
// the header alone.
//
// The search keeps, per depth d, one Int32Array V of length d + 1: entry j holds the
// furthest old-lines-consumed x on diagonal k = 2j - d, stored as x + 1 (0 means the
// diagonal is unreachable), so a fresh array needs no fill. It then backtracks the
// winning path from those arrays.
//
// SPDX-License-Identifier: MIT

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;

// Run kinds, internal codes.
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** Split a text after every "\n": the parts without the separator, the line count, and whether it ends with one. */
function splitLines(text) {
  const parts = text.split('\n');
  let n = parts.length;
  let endsNL = false;
  if (parts[n - 1] === '') {
    n--;
    endsNL = true;
  }
  return { parts, n, endsNL };
}

/**
 * The edit runs of a into b, [[kind, count]] in order, by makefun-diff's rule.
 * a and b are Int32Array views of line ids (equal ids <=> equal lines).
 */
function editRuns(a, b) {
  const n = a.length;
  const m = b.length;
  const Vs = [];
  let D = -1;
  let K = 0;

  // d = 0: the snake from (0, 0).
  {
    let x = 0;
    while (x < n && x < m && a[x] === b[x]) x++;
    const v0 = new Int32Array(1);
    v0[0] = x + 1;
    Vs.push(v0);
    if (x === n && x === m) {
      D = 0;
      K = 0;
    }
  }

  // d >= 1. Diagonal k = 2j - d, j = 0..d. The deletion comes from diagonal k - 1
  // (vp[j - 1]) and the insertion from diagonal k + 1 (vp[j]); the value before
  // this one is carried in xd, so each step reads the previous V once. Stored
  // values are x + 1, 0 = unreachable.
  //
  // Two facts trim the per-step work (Kf = n - m, the final diagonal):
  // - a deletion's old line only runs out when k > Kf, an insertion's new line
  //   only when k < Kf, so each side's bound check is skipped on its safe side;
  // - only the diagonal k = Kf can reach both ends, so the end test runs there.
  // j = 0 takes insertions only, j = d deletions only; the interior splits at
  // k = Kf into a part below it, the diagonal itself, and a part above it.
  const Kf = n - m;
  outer: for (let d = 1; D < 0 && d <= n + m; d++) {
    const v = new Int32Array(d + 1);
    const vp = Vs[d - 1];
    // j = 0, k = -d: insertion only, from vp[0].
    {
      const xi = vp[0];
      if (xi !== 0 && (-d >= Kf || xi + d - 2 < m)) {
        let x = xi - 1;
        let y = x + d;
        while (x < n && y < m && a[x] === b[y]) {
          x++;
          y++;
        }
        v[0] = x + 1;
        if (-d === Kf && x === n) {
          D = d;
          K = -d;
          Vs.push(v);
          break outer;
        }
      }
    }
    let xd = vp[0];
    // Interior j = 1..d-1. k < Kf iff 2j < Kf + d; jK2 = Kf + d = 2 * jK.
    const jK2 = Kf + d;
    // Segment A: k < Kf (deletion always in bounds). j <= ceil(jK2/2) - 1.
    let jA = Math.ceil(jK2 / 2) - 1;
    if (jA > d - 1) jA = d - 1;
    for (let j = 1, k = 2 - d; j <= jA; j++, k += 2) {
      const xi = vp[j];
      const byDel = xd !== 0 ? xd - 1 : -2;
      const byIns = xi !== 0 && xi - k - 2 < m ? xi - 2 : -2;
      if (byDel === -2 && byIns === -2) {
        xd = xi;
        continue;
      }
      let x = byDel >= byIns ? xd : xi - 1;
      xd = xi;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[j] = x + 1;
    }
    // Segment B: k = Kf, when jK2 is even and the diagonal is interior.
    // Both sides always in bounds; only this diagonal can end the search.
    if (jK2 % 2 === 0) {
      const j = jK2 / 2;
      if (j >= 1 && j <= d - 1) {
        const xi = vp[j];
        const byDel = xd !== 0 ? xd - 1 : -2;
        const byIns = xi !== 0 ? xi - 2 : -2;
        if (byDel !== -2 || byIns !== -2) {
          let x = byDel >= byIns ? xd : xi - 1;
          let y = x - Kf;
          while (x < n && y < m && a[x] === b[y]) {
            x++;
            y++;
          }
          v[j] = x + 1;
          if (x === n) {
            D = d;
            K = Kf;
            Vs.push(v);
            break outer;
          }
        }
        xd = xi;
      }
    }
    // Segment C: k > Kf (insertion always in bounds). j >= floor(jK2/2) + 1.
    let jC = Math.floor(jK2 / 2) + 1;
    if (jC < 1) jC = 1;
    for (let j = jC, k = 2 * j - d; j <= d - 1; j++, k += 2) {
      const xi = vp[j];
      const byDel = xd !== 0 && xd - 1 < n ? xd - 1 : -2;
      const byIns = xi !== 0 ? xi - 2 : -2;
      if (byDel === -2 && byIns === -2) {
        xd = xi;
        continue;
      }
      let x = byDel >= byIns ? xd : xi - 1;
      xd = xi;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[j] = x + 1;
    }
    // j = d, k = d: deletion only, from xd (= vp[d - 1]).
    {
      if (xd !== 0 && (d <= Kf || xd - 1 < n)) {
        let x = xd;
        let y = x - d;
        while (x < n && y < m && a[x] === b[y]) {
          x++;
          y++;
        }
        v[d] = x + 1;
        if (d === Kf && x === n) {
          D = d;
          K = d;
          Vs.push(v);
          break outer;
        }
      }
    }
    Vs.push(v);
  }
  if (D < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Backtrack the winning path. Runs are collected reversed, then flipped while
  // merging neighbours of the same kind.
  const revKind = [];
  const revCount = [];
  let x = n;
  let y = m;
  let d = D;
  let k = K;
  while (d > 0) {
    const vp = Vs[d - 1];
    const j = (k + d) >> 1;
    const xd = j > 0 ? vp[j - 1] : 0;
    const xi = j < d ? vp[j] : 0;
    const byDel = xd !== 0 && xd - 1 < n ? xd - 1 : -2;
    const byIns = xi !== 0 && xi - k - 2 < m ? xi - 2 : -2;
    if (byDel >= byIns) {
      // Deletion from (d - 1, k - 1): the snake ran from (xd, .) to (x, y).
      const keep = x - xd;
      if (keep > 0) {
        revKind.push(KEEP);
        revCount.push(keep);
      }
      revKind.push(DELETE);
      revCount.push(1);
      x = xd - 1;
      y = x - (k - 1);
      d--;
      k--;
    } else {
      // Insertion from (d - 1, k + 1): the snake ran from (xi - 1, .) to (x, y).
      const keep = x - (xi - 1);
      if (keep > 0) {
        revKind.push(KEEP);
        revCount.push(keep);
      }
      revKind.push(INSERT);
      revCount.push(1);
      x = xi - 1;
      y = x - (k + 1);
      d--;
      k++;
    }
  }
  // d = 0: the opening snake, all kept.
  if (x > 0) {
    revKind.push(KEEP);
    revCount.push(x);
  }
  const runs = [];
  for (let i = revKind.length - 1; i >= 0; i--) {
    const kind = revKind[i];
    const count = revCount[i];
    const last = runs.length > 0 ? runs[runs.length - 1] : undefined;
    if (last !== undefined && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  }
  return runs;
}

/** A line as the patch writes it: op + part + "\n", plus "%\n" when the line had no newline. */
function pushWritten(out, op, part, terminated) {
  if (terminated) {
    out.push(op, part, '\n');
  } else {
    out.push(op, part, '\n%\n');
  }
}

/** make.fun's own patch of input.old into input.new. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const aSplit = splitLines(input.old);
  const bSplit = splitLines(input.new);
  const aParts = aSplit.parts;
  const bParts = bSplit.parts;
  const n = aSplit.n;
  const m = bSplit.n;
  const oldEndsNL = aSplit.endsNL;
  const newEndsNL = bSplit.endsNL;

  // Line ids: one shared map, so equal lines get equal ids in both texts.
  // Keys are the parts without "\n": every line but a bare last line ends with
  // one, so only a bare last line needs its own id (it never equals a
  // terminated line, and the two bare last lines are equal iff their parts are).
  const ids = new Map();
  let nextId = 0;
  const aId = new Int32Array(n);
  const bId = new Int32Array(m);
  const oldBare = n > 0 && !oldEndsNL;
  const newBare = m > 0 && !newEndsNL;
  let oldBareId = -1;
  if (oldBare) oldBareId = nextId++;
  const aEnd = oldBare ? n - 1 : n;
  for (let i = 0; i < aEnd; i++) {
    const s = aParts[i];
    let id = ids.get(s);
    if (id === undefined) {
      id = nextId++;
      ids.set(s, id);
    }
    aId[i] = id;
  }
  if (oldBare) aId[n - 1] = oldBareId;
  let newBareId = -1;
  if (newBare) newBareId = oldBare && aParts[n - 1] === bParts[m - 1] ? oldBareId : nextId++;
  const bEnd = newBare ? m - 1 : m;
  for (let i = 0; i < bEnd; i++) {
    const s = bParts[i];
    let id = ids.get(s);
    if (id === undefined) {
      id = nextId++;
      ids.set(s, id);
    }
    bId[i] = id;
  }
  if (newBare) bId[m - 1] = newBareId;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && aId[prefix] === bId[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aId[n - 1 - suffix] === bId[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  if (prefix < n - suffix || prefix < m - suffix) {
    const mid = editRuns(aId.subarray(prefix, n - suffix), bId.subarray(prefix, m - suffix));
    for (let i = 0; i < mid.length; i++) runs.push(mid[i]);
  }
  if (suffix > 0) runs.push([KEEP, suffix]);

  // The change runs: each a stretch of deletions and insertions between two kept
  // lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let r = 0; r < runs.length; r++) {
    const kind = runs[r][0];
    const count = runs[r][1];
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes.length > 0 ? changes[changes.length - 1] : undefined;
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i];
    const h = hunks.length > 0 ? hunks[hunks.length - 1] : undefined;
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (let hi = 0; hi < hunks.length; hi++) {
    const h = hunks[hi];
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let ci = 0; ci < h.length; ci++) {
      const c = h[ci];
      for (; at < c.o; at++) pushWritten(out, '=', aParts[at], at < n - 1 || oldEndsNL);
      for (let i = 0; i < c.dels; i++) pushWritten(out, '-', aParts[c.o + i], c.o + i < n - 1 || oldEndsNL);
      for (let i = 0; i < c.ins; i++) pushWritten(out, '+', bParts[c.p + i], c.p + i < m - 1 || newEndsNL);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) pushWritten(out, '=', aParts[at], at < n - 1 || oldEndsNL);
  }
  return out.join('');
}

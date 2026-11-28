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

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function tokenize(text) {
  const parts = text.split('\n');
  const lines = new Array(parts.length);
  const last = parts.length - 1;
  for (let i = 0; i < last; i++) lines[i] = parts[i] + '\n';
  if (parts[last] !== '') lines[last] = parts[last];
  else lines.length = last;
  return lines;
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
  // this one (vp[j - 1] of the previous j) is carried in xd, so each step reads
  // the previous V once. Stored values are x + 1, 0 = unreachable.
  outer: for (let d = 1; D < 0 && d <= n + m; d++) {
    const v = new Int32Array(d + 1);
    const vp = Vs[d - 1];
    let xd = 0;
    let k = -d;
    for (let j = 0; j <= d; j++, k += 2) {
      const xi = j < d ? vp[j] : 0;
      // A deletion consumes old line xd - 1 (must exist); an insertion consumes
      // new line xi - k - 2 (must exist). -2 marks the unavailable side; the
      // deletion wins when both sides reach the same point.
      const byDel = xd !== 0 && xd - 1 < n ? xd - 1 : -2;
      const byIns = xi !== 0 && xi - k - 2 < m ? xi - 2 : -2;
      if (byDel === -2 && byIns === -2) {
        xd = xi;
        continue;
      }
      // Deletion: x is the stored xd (xPrevDel + 1); insertion: x is xi - 1.
      let x = byDel >= byIns ? xd : xi - 1;
      xd = xi;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[j] = x + 1;
      if (x === n && y === m) {
        D = d;
        K = k;
        Vs.push(v);
        break outer;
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

/** A line as the patch writes it: op + line, plus "\n%\n" when the line had no newline. */
function pushWritten(out, op, line) {
  if (line.charCodeAt(line.length - 1) === 10) {
    out.push(op, line);
  } else {
    out.push(op, line, '\n%\n');
  }
}

/** make.fun's own patch of input.old into input.new. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const aStr = tokenize(input.old);
  const bStr = tokenize(input.new);
  const n = aStr.length;
  const m = bStr.length;

  // Line ids: one shared map, so equal lines get equal ids in both texts.
  const ids = new Map();
  const aId = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const s = aStr[i];
    let id = ids.get(s);
    if (id === undefined) {
      id = ids.size;
      ids.set(s, id);
    }
    aId[i] = id;
  }
  const bId = new Int32Array(m);
  for (let i = 0; i < m; i++) {
    const s = bStr[i];
    let id = ids.get(s);
    if (id === undefined) {
      id = ids.size;
      ids.set(s, id);
    }
    bId[i] = id;
  }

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
      for (; at < c.o; at++) pushWritten(out, '=', aStr[at]);
      for (let i = 0; i < c.dels; i++) pushWritten(out, '-', aStr[c.o + i]);
      for (let i = 0; i < c.ins; i++) pushWritten(out, '+', bStr[c.p + i]);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) pushWritten(out, '=', aStr[at]);
  }
  return out.join('');
}

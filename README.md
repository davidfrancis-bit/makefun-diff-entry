# fast makefun-diff

A faster drop-in for makefun-diff 1.0.0: `solve.js` exports `run(input)`, which
returns make.fun's own patch of `{ old, new }`, byte for byte identical to the
house baseline, computed with a V-array Myers search over integer line ids.
`main.ts` is the driver the harness runs.

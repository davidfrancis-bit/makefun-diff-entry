# fast makefun-diff

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/davidfrancis-bit/makefun-diff-entry/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/davidfrancis-bit/makefun-diff-entry/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

A faster drop-in for makefun-diff 1.0.0: `solve.js` exports `run(input)`, which returns make.fun's own patch of `{ old, new }`, byte for byte identical to the house baseline, computed with a V-array Myers search over integer line ids. `main.ts` is the driver the harness runs.

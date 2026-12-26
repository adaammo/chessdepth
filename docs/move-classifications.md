# Move classification policy

This change is limited to the client-side move labels and their counts. Brilliant
remains unimplemented. The accuracy formulas, their score inputs, the per-color
accuracy arrays, and the game accuracy aggregation retain their previous behavior.

## Ordinary move scores

Stockfish centipawn scores are evaluated from the side to move. The before score
is already from the mover's perspective; the after score must be negated. Both
colors use that same conversion. Classifications retain the existing logistic
scale, `P(cp) = 1 / (1 + exp(-0.00368208 * cp))`, and use
`max(0, P(before) - P(after))` to measure deterioration.

These are ChessDepth policy thresholds, not Stockfish-provided move labels or
calibrated winning probabilities. Keeping a position-sensitive scale avoids
equating a three-pawn loss in an already decided game with losing three pawns
from an equal position.

| Label | Rule |
| --- | --- |
| Brilliant | Reserved; no detection or new count added. |
| Exceptional | The engine's best move, meeting the additional conditions below. |
| Best | Matches Stockfish's final UCI `bestmove`, including a promotion suffix. |
| Precise | Alternative move losing at most 2 percentage points on the scale. |
| Good | More than 2 and at most 5 points lost. |
| Confusing | More than 5 and at most 10 points lost. |
| Incorrect | More than 10 and at most 20 points lost. |
| Throw | More than 20 points lost, or a forced-win-to-forced-loss mate reversal. |

The previous ordinary boundaries were 1, 3, 15, and 30 points. The new boundaries
allow modest evaluation differences while separating material mistakes and
complete collapses earlier. For non-best moves from an equal position:

| Resulting mover evaluation | Previous label | New label |
| --- | --- | --- |
| -0.20 pawns | Good | Precise |
| -0.40 pawns | Confusing | Good |
| -1.50 pawns | Confusing | Incorrect |
| -3.00 pawns | Incorrect | Throw |

Ordinary engine-best moves remain best despite disagreement between the separate
time-limited before and after searches. Actual terminal results and a reversal
of forced mate take precedence over that match.

## Exceptional moves

Exceptional now requires all of the following:

1. The played move matches the final `bestmove`, and the principal variation
   agrees with that move.
2. Two distinct candidate moves have exact scores at the same depth. Missing
   alternatives, partial depths, and upper/lower bounds cannot prove superiority.
3. The best line is winning: at least +200 centipawns or a forced mate for the mover.
4. The position after the move still has at least that winning status.
5. The best line exceeds the second line by at least 20 points on the same scale.

This replaces the old 250/350-centipawn gap and arbitrary +700-centipawn ceiling.
A large gap between two losing moves or two already decisive wins no longer
earns exceptional. A uniquely winning mating line can qualify, but two forced
mates do not become exceptional merely because their distances differ.

## Mates and terminal positions

- Mate scores represent an outcome for classification: 1 for a mover's forced
  win, 0 for a forced loss. Mate distances are never passed to probability-loss
  thresholds. A longer forced win and a shorter already-forced loss preserve
  their outcomes; an alternative move in either case is precise.
- A forced win becoming an opponent's forced mate is a throw, including when a
  previous time-limited search named the played move best.
- A newly allowed forced mate is at least incorrect. It becomes a throw when
  more than 20 points are lost; an already badly losing position is not treated
  as a fresh complete collapse.
- Losing a mating sequence to a centipawn position uses the same outcome-loss
  scale. Keeping a large advantage can be good or precise; conceding a draw or
  loss is a throw. Escaped mates receive a classification instead of null.
- When Stockfish returns `bestmove (none)`, chess.js distinguishes checkmate
  from stalemate using the final board. Checkmate is best (or exceptional when
  its existing conditions hold). Stalemate is scored as a draw; throwing away a
  win is penalized, while drawing an equal or losing position is not.
- The terminal move is included in the review, its category count, and the final
  progress frame. Previously it was omitted from all three.

## Implementation scope

- `src/components/Review/move-classification.ts` owns classification policy and
  the shared engine-score/candidate types. It is client-side code.
- `src/components/Review/stockfish.ts` classifies and records each move once,
  replacing duplicated classification switches and per-category counters. The
  parser retains optional UCI bound metadata for the exceptional check; it does
  not change which scores are supplied to accuracy. Misleading debug output
  that recalculated a different label has been removed.
- `api/tests/move-classification.test.ts` uses the already installed Vitest runner
  to test the frontend helper and review pipeline with scripted UCI messages.
  No Stockfish evaluation has been moved into API production code.
- No dependencies, schema, job logic, BullMQ settings, engine settings, UI
  components, or accuracy algorithms are changed. The pre-existing local edit
  in `ReviewLoading.tsx` is excluded from the commit.

## Regression evidence and validation

Before the change, all 15 existing API tests passed on Node 24.2.0. Running the
new review integration assertions against the original `stockfish.ts` reproduced
11 failures: retained mate labeled throw; mate reversal labeled precise; escaped
mate and a retained large advantage left null; losing best move labeled
exceptional; three unreliable MultiPV comparisons awarded exceptional; and three
terminal-position reviews omitted. These are demonstrated classification defects,
not a performance benchmark. No existing tests were removed or changed.

The final suite passes **76 tests**: 15 unchanged API tests and 61 new tests.
Coverage includes threshold boundaries, both colors, context-sensitive loss,
exceptional eligibility, score bounds, partial depths, mate transitions,
promotions, terminal boards, mixed category counts, and empty history.

All 13 accuracy regression cases also passed against the original implementation.
They cover centipawns, both mate directions, preserved/reversed mating outcomes,
black's score perspective, and checkmate/stalemate. Existing accuracy behavior
for empty samples (`NaN`), skipped mate escapes/reversals, and the fixed terminal
accuracy of 100 is intentionally preserved, even where it disagrees with a newly
corrected classification. Those accuracy issues are outside this request.

Checks performed:

- `npm ci` and `npm --prefix api ci`: completed using the existing lockfiles.
- `API_KEY=test_key npm --prefix api run test:run`: 76/76 pass. Supertest requires
  local socket access outside the restricted sandbox.
- ESLint on the three changed TypeScript files: passes without warnings.
- `tsc --noEmit --incremental false`: passes.
- `npm run build -- --webpack`: production build passes.
- `git diff --check`: passes.
- `npm run lint`: blocked by 7 existing errors in the unmodified bundled
  `public/stockfish/stockfish-19-single.js` (plus existing warnings).
- Default `npm run build`: Turbopack cannot bind a required local port in this
  environment, including on retry; the webpack production build above succeeds.
- `npm --prefix api run build`: existing `api/tsconfig.json` points `include` at
  `/src` and uses deprecated `moduleResolution=node10` with TypeScript 6.
  This unrelated configuration was not changed.

The engine still searches each position for 200 ms. Classifications remain
dependent on the returned depth and search stability; this change does not claim
deep-analysis certainty or empirical calibration against a game corpus.

UCI reference: [Stockfish output formatting](https://github.com/official-stockfish/Stockfish/blob/master/src/uci.cpp)
and the [UCI protocol specification](https://github.com/echecsjs/uci/blob/main/SPEC.md).

## CI failure follow-up

The first push and PR checks failed after the local validation above. That local
run was insufficient: both packages were installed locally, but the GitHub
workflow installed only `api/package-lock.json`. The new frontend integration
suite imports `chess.js`, which is an existing root-package dependency. In a
clean checkout the suite failed to load with `Cannot find package 'chess.js'`.
The 15 existing tests passed; none of the 61 new tests ran in that setup.

The fix and its rationale are:

1. Reproduce the original workflow in an isolated checkout of commit `24bde18`,
   with no root `node_modules` or local environment files. An API-only `npm ci`
   reproduces one failed suite and 15 passing tests.
2. Install the existing root lockfile before the API lockfile in CI. Override
   `working-directory` to `.` for the frontend install because the workflow's
   default directory is `./api`. No dependency or lockfile is added or changed.
3. Include both lockfiles in the setup-node npm cache key so either package's
   locked dependencies participate in cache invalidation. Both installs still
   use `npm ci`; the cache does not replace installation.
4. Preserve every test and assertion. This is an environment setup correction,
   not a stale test or a reason to remove, skip, or weaken coverage. Classification,
   accuracy, engine settings, and API production code are unchanged by the fix.
5. Run both locked installs and the complete suite in the same isolated checkout.
   All four suites and all 76 tests pass without local environment files. This
   includes all 61 new tests and all 15 existing tests.

The PR was closed by the user after the failed check and is left closed during
this follow-up. The correction is limited to the CI workflow and this record.

# Stockfish review algorithm

## Scope and names

Analysis stays in the browser with the existing Stockfish 19 single-thread WASM. Inhumane remains a disabled placeholder. Sacrifice detection is outside this change. No queue, database, or backend behavior changes.

Exceptional and Best retain their names. Good merges into Precise, Confusing becomes Imprecise, and Incorrect and Throw retain their names. Shared metadata controls both loading and completed rows.

## Original limitations

The original algorithm mixed centipawn accuracy, mate-distance penalties, and probability thresholds. Mate distances could be passed directly into probability thresholds. Terminal positions received automatic perfect accuracy and skipped the review entry. Empty accuracy arrays produced NaN, and aggregate penalties increased with game length. Candidate ranks could come from different depths. The review displayed a hardcoded depth and lacked initialization, cancellation, and failure handling.

The regression tests exercise these failure conditions through scoring functions, protocol transcripts, and complete game replay. The baseline source was preserved before replacement for the benchmark below.

## Search budget and evidence

Each nonterminal position receives one `go movetime 200` search with MultiPV 2. The initial position is analyzed once and each successor is reused as the next move's starting evaluation. Terminal positions need no search. There are no deeper searches or automatic retries. Move history accompanies the initial FEN so repetition remains visible to Stockfish.

Wait for uciok, configure the engine, then wait for readyok. Startup has a 30-second watchdog and subsequent exchanges have a five-second watchdog. These are failure deadlines, not search budgets. Cancellation or failure terminates the worker and removes listeners. React cleanup cancels obsolete reviews.

Candidate comparisons use the deepest completed pair of exact scores, excluding bounds. Single-legal-move positions need only rank one. If the final bestmove changes during an incomplete iteration, use the best move from the completed evaluated pair. This avoids attaching an older score to a newly announced move. Exceptional requires the same leading move in the last two complete iterations and at least two legal alternatives. A search with no usable complete evaluation fails explicitly.

The 200 ms budget applies to engine work. Download, startup, message delivery, chess.js replay, and browser scheduling add elapsed time. Cold startup includes the existing approximately 95 MB WASM asset. No fixed depth or hardware-independent classification accuracy is promised.

## Scoring

Convert side-to-move centipawns using `1 / (1 + exp(-0.00368208 * cp))`. Negate perspective through `1 - value` for the resulting position. Positive mate scores map to 1, negative or zero mate scores to 0. Actual checkmate maps to 1 for the mover and actual draws to 0.5. Mate distance is never a probability. These values are a ChessDepth heuristic, not calibrated human win probabilities.

Loss is `max(0, beforeValue - afterValue)`. Verified best moves receive 100 accuracy. Other moves receive `100 * exp(-10 * loss)`. Average per-player move accuracy, round to two decimals, and return null for a player with no moves. There is no length-dependent penalty.

Classification precedence follows this table.

| Label | Rule |
| --- | --- |
| Exceptional | Stable best move with a best-to-second value gap of at least 0.15 |
| Best | First choice from the completed evaluation |
| Precise | Other move with loss at most 0.03 |
| Imprecise | Loss above 0.03 through 0.10 |
| Incorrect | Loss above 0.10 through 0.20 |
| Throw | Loss above 0.20 |

The same rules apply to centipawn and mate transitions. Preserving a forced win does not become an error because mate takes longer. Thresholds are explicit product heuristics. Short searches can still change best-move rankings and labels near boundaries.

## Validation and measured results

Run `npm --prefix api run test:run` for the existing API tests and analysis regressions. The following measurements were collected during implementation. The temporary benchmark harness is not included in this change.

The benchmark runs the exact bundled WASM in Node on the same machine, with fresh workers, two fixed PGNs, and a 1000 ms reference search using the new scoring algorithm. It includes engine startup but excludes browser download and rendering. Each configuration was sampled once. It is a smoke benchmark, not a statistical accuracy study or proof of ground truth.

| Fixture | Before | After | Reference | New labels matching reference |
| --- | --- | --- | --- | --- |
| Fool's mate, 4 plies | 1134 ms | 1114 ms | 4298 ms | 3/4 |
| Italian opening, 12 plies | 2923 ms | 3456 ms | 13399 ms | 11/12 |

Fool's mate now includes the final checkmating move. The remaining discrepancy was the first move, classified Imprecise at 200 ms and Incorrect at 1000 ms. The opening discrepancy was Best versus Precise on move seven. Runtime did not uniformly improve, with a 533 ms increase on the opening fixture. The benefit is consistent scoring and complete review output while preserving the search budget.

Validation produced 24 passing analysis tests and 15 passing existing API tests. Tests cover thresholds, mate outcomes, perspective symmetry, length invariance, terminal moves for both colors, stalemate, repetition history, promotion notation, incomplete iterations, cancellation, timeout, and worker errors. TypeScript checking passed. Production compilation succeeded using `npm run build -- --webpack`. Default Turbopack builds encountered environment restrictions involving font fetching and subprocess port binding. Repository-wide lint has pre-existing errors outside this feature. Focused analysis and review lint has no errors.

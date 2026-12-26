import { describe, expect, it, vi } from "vitest";
import { Chess } from "chess.js";
import { classifyMove, type Candidate, type EngineScore } from "../../src/components/Review/move-classification";
import { EvaluateGame } from "../../src/components/Review/stockfish";

const cp = (value: number): EngineScore => ({ type: "cp", value });
const mate = (winner: "w" | "b", value = 3): EngineScore => ({ type: "mate", winner, value });
const candidate = (score: EngineScore, overrides: Partial<Candidate> = {}): Candidate => ({
    rank: 1, score, moves: ["e2e4"], depth: 16, ...overrides,
});

describe("move classification policy", () => {
    it.each(["w", "b"] as const)("normalizes centipawns for a %s mover", (mover) => {
        const cases = [
            [10, "precise"], [0, "precise"], [-10, "precise"],
            [-30, "good"], [-100, "confusing"], [-200, "incorrect"], [-400, "throw"],
        ] as const;
        for (const [playedEval, expected] of cases) {
            expect(classifyMove({ before: candidate(cp(0)), after: cp(-playedEval), mover, playedMove: "d2d4", bestMove: "e2e4" }))
                .toBe(expected);
        }
    });

    it.each([
        [0.02, "precise", "good"], [0.05, "good", "confusing"],
        [0.10, "confusing", "incorrect"], [0.20, "incorrect", "throw"],
    ] as const)("separates the bands at %s loss", (limit, below, above) => {
        for (const [loss, expected] of [[limit - 0.000001, below], [limit + 0.000001, above]] as const) {
            const chance = 0.5 - loss;
            const playedEval = Math.log(chance / (1 - chance)) / 0.00368208;
            expect(classifyMove({ before: candidate(cp(0)), after: cp(-playedEval), mover: "w", playedMove: "d2d4", bestMove: "e2e4" }))
                .toBe(expected);
        }
    });

    it("honors the engine's best move despite follow-up search noise", () => {
        expect(classifyMove({ before: candidate(cp(0)), after: cp(80), mover: "w", playedMove: "e2e4", bestMove: "e2e4" })).toBe("best");
    });

    it("does not call a tied alternative the engine's best move", () => {
        expect(classifyMove({ before: candidate(cp(0)), after: cp(0), mover: "w", playedMove: "d2d4", bestMove: "e2e4" })).toBe("precise");
    });

    it.each([
        [1000, 700, "good"], [-700, -1000, "good"], [300, 0, "throw"], [0, -300, "throw"],
    ] as const)("accounts for the position when %s becomes %s", (before, after, expected) => {
        expect(classifyMove({ before: candidate(cp(before)), after: cp(-after), mover: "w", playedMove: "d2d4", bestMove: "e2e4" })).toBe(expected);
    });

    it.each(["w", "b"] as const)("reserves exceptional for a commanding best move by %s", (mover) => {
        expect(classifyMove({
            before: candidate(cp(300)), second: candidate(cp(0), { rank: 2, moves: ["d2d4"] }),
            after: cp(-300), mover, playedMove: "e2e4", bestMove: "e2e4",
        })).toBe("exceptional");
    });

    it.each([
        [cp(-300), cp(-700), cp(300)],
        [cp(100), cp(-300), cp(-100)],
        [cp(900), cp(600), cp(-900)],
        [mate("w", 3), mate("w", 8), mate("w", -2)],
        [mate("w"), cp(500), mate("w", -2)],
        [cp(300), cp(0), cp(50)],
    ])("does not inflate losing, equal, decided, or unconfirmed advantages", (before, second, after) => {
        expect(classifyMove({
            before: candidate(before), second: candidate(second, { rank: 2, moves: ["d2d4"] }),
            after, mover: "w", playedMove: "e2e4", bestMove: "e2e4",
        })).toBe("best");
    });

    it.each([
        undefined,
        candidate(cp(0), { rank: 2, moves: ["d2d4"], depth: 15 }),
        candidate(cp(0), { rank: 2, moves: ["d2d4"], bound: "upperbound" }),
        candidate(cp(0), { rank: 2, moves: ["e2e4"] }),
    ])("requires a distinct exact same-depth alternative for exceptional", (second) => {
        expect(classifyMove({ before: candidate(cp(300)), second, after: cp(-300), mover: "w", playedMove: "e2e4", bestMove: "e2e4" })).toBe("best");
    });

    it("rejects a bounded principal variation for exceptional", () => {
        expect(classifyMove({
            before: candidate(cp(300), { bound: "lowerbound" }),
            second: candidate(cp(0), { rank: 2, moves: ["d2d4"] }),
            after: cp(-300), mover: "w", playedMove: "e2e4", bestMove: "e2e4",
        })).toBe("best");
    });

    it("can recognize a uniquely winning mating line", () => {
        expect(classifyMove({
            before: candidate(mate("w")), second: candidate(cp(0), { rank: 2, moves: ["d2d4"] }),
            after: mate("w", -2), mover: "w", playedMove: "e2e4", bestMove: "e2e4",
        })).toBe("exceptional");
    });

    it("does not award exceptional to a non-best move", () => {
        expect(classifyMove({
            before: candidate(cp(300)), second: candidate(cp(0), { rank: 2, moves: ["d2d4"] }),
            after: cp(-300), mover: "w", playedMove: "d2d4", bestMove: "e2e4",
        })).toBe("precise");
    });

    it.each(["w", "b"] as const)("handles mate outcomes for a %s mover", (mover) => {
        const opponent = mover === "w" ? "b" : "w";
        const cases: [EngineScore, EngineScore, string][] = [
            [cp(0), mate(mover, -3), "precise"],
            [cp(0), mate(opponent, 3), "throw"],
            [cp(-1000), mate(opponent, 3), "incorrect"],
            [mate(mover, 3), mate(mover, -8), "precise"],
            [mate(opponent, -8), mate(opponent, 1), "precise"],
            [mate(mover), mate(opponent), "throw"],
            [mate(opponent), mate(mover), "precise"],
            [mate(mover), cp(200), "throw"],
            [mate(mover), cp(0), "throw"],
            [mate(mover), cp(-500), "incorrect"],
            [mate(mover), cp(-700), "confusing"],
            [mate(mover), cp(-1000), "good"],
            [mate(mover), cp(-1500), "precise"],
            [mate(opponent), cp(200), "precise"],
        ];
        for (const [before, after, expected] of cases) {
            expect(classifyMove({ before: candidate(before), after, mover, playedMove: "d2d4", bestMove: "e2e4" })).toBe(expected);
        }
    });

    it("does not hide a forced-mate reversal behind best move matching", () => {
        expect(classifyMove({ before: candidate(mate("w")), after: mate("b"), mover: "w", playedMove: "e2e4", bestMove: "e2e4" })).toBe("throw");
    });

    it.each(["w", "b"] as const)("requires an exact top-move match for every best or exceptional label for %s", (mover) => {
        const opponent = mover === "w" ? "b" : "w";
        const scores = [cp(-500), cp(0), cp(300), mate(mover), mate(opponent)];
        for (const score of scores) {
            for (const after of scores) {
                for (const terminal of [undefined, "checkmate", "stalemate"] as const) {
                    const classification = classifyMove({
                        before: candidate(score), second: candidate(cp(-500), { rank: 2, moves: ["d2d4"] }),
                        after, mover, playedMove: "d2d4", bestMove: "e2e4", terminal,
                    });
                    expect(classification).not.toBe("best");
                    expect(classification).not.toBe("exceptional");
                }
            }
        }
    });

    it.each([
        { rank: 2 },
        { moves: [] },
        { moves: ["d2d4"] },
    ])("does not trust a bestmove match without a matching rank-one PV: %j", (overrides) => {
        expect(classifyMove({ before: candidate(cp(300), overrides), after: cp(-300),
            mover: "w", playedMove: "e2e4", bestMove: "e2e4" })).toBe("precise");
    });

    it("does not trust a matching PV when the final bestmove selects another move", () => {
        expect(classifyMove({ before: candidate(cp(300)), after: cp(-300),
            mover: "w", playedMove: "e2e4", bestMove: "d2d4" })).toBe("precise");
    });
});

// Exercise the actual browser review pipeline with deterministic UCI output.
// This imports client code for tests only; no engine runs in the API.
class ScriptedWorker extends EventTarget {
    private positionIndex = 0;
    constructor(private readonly positions: string[][]) { super(); }
    postMessage(message: string) {
        if (!message.startsWith("go ")) return;
        const lines = this.positions[this.positionIndex++];
        if (!lines) throw new Error("Missing scripted Stockfish position");
        queueMicrotask(() => {
            for (const line of lines) this.dispatchEvent(new MessageEvent("message", { data: line }));
        });
    }
}

function position(score: string, bestMove = "d2d4", extra: string[] = []): string[] {
    return [`info depth 16 multipv 1 score ${score} pv ${bestMove}`, ...extra, `bestmove ${bestMove}`];
}

async function review(positions: string[][], moves = ["e4"], fen?: string) {
    const board = new Chess(fen);
    for (const move of moves) board.move(move);
    const onMoveChange = vi.fn();
    const output = await EvaluateGame({
        worker: new ScriptedWorker(positions) as unknown as Worker,
        history: board.history({ verbose: true }), setLoadingAnim: vi.fn(), onMoveChange,
    });
    expect(output).not.toBeNull();
    return { output: output!, onMoveChange, board };
}

describe("EvaluateGame classification integration", () => {
    it("records a retained forced win without treating mate distances as probability loss", async () => {
        const { output } = await review([position("mate 3"), position("mate -8", "e7e5")]);
        expect(output.moveReviews[0].classification).toBe("precise");
        expect(output.whiteClassifications.precise).toBe(1);
    });

    it("records a forced-mate reversal as a throw", async () => {
        const { output } = await review([position("mate 3"), position("mate 4", "e7e5")]);
        expect(output.moveReviews[0].classification).toBe("throw");
        expect(output.whiteClassifications.throw).toBe(1);
    });

    it("classifies an escaped mate instead of leaving a null review", async () => {
        const { output } = await review([position("mate -3"), position("cp 200", "e7e5")]);
        expect(output.moveReviews[0].classification).toBe("precise");
        expect(output.whiteClassifications.precise).toBe(1);
    });

    it("classifies a missed mate that retains a large winning advantage", async () => {
        const { output } = await review([position("mate 3"), position("cp -1000", "e7e5")]);
        expect(output.moveReviews[0].classification).toBe("good");
        expect(output.whiteClassifications.good).toBe(1);
    });

    it("does not call the least bad move in a losing position exceptional", async () => {
        const { output } = await review([
            position("cp -300", "e2e4", ["info depth 16 multipv 2 score cp -700 pv d2d4"]),
            position("cp 300", "e7e5"),
        ]);
        expect(output.moveReviews[0].classification).toBe("best");
        expect(output.whiteClassifications.exceptional).toBe(0);
    });

    it("records a commanding best move as exceptional", async () => {
        const { output } = await review([
            position("cp 300", "e2e4", ["info depth 16 multipv 2 score cp 0 pv d2d4"]),
            position("cp -300", "e7e5"),
        ]);
        expect(output.moveReviews[0].classification).toBe("exceptional");
        expect(output.whiteClassifications.exceptional).toBe(1);
        expect(output.whiteClassifications.best).toBe(0);
    });

    it.each([
        ["mate 3", "mate -8", "precise"],
        ["mate 3", "mate 4", "throw"],
    ])("parses mate winners correctly when black moves: %s -> %s", async (before, after, expected) => {
        const { output } = await review([
            position("cp 0", "e2e4"), position(before, "c7c5"), position(after, "g1f3"),
        ], ["e4", "e5"]);
        expect(output.moveReviews[1]).toMatchObject({ color: "b", classification: expected });
    });

    it.each([
        "info depth 15 multipv 2 score cp 0 pv d2d4",
        "info depth 16 multipv 2 score cp 0 upperbound pv d2d4",
    ])("does not infer exceptional from an incomplete or bounded alternative: %s", async (line) => {
        const { output } = await review([position("cp 400", "e2e4", [line]), position("cp -400", "e7e5")]);
        expect(output.moveReviews[0].classification).toBe("best");
    });

    it("does not infer best or exceptional when the final bestmove disagrees with the PV", async () => {
        const { output } = await review([
            ["info depth 16 multipv 1 score cp 400 pv d2d4", "info depth 16 multipv 2 score cp 0 pv e2e4", "bestmove e2e4"],
            position("cp -400", "e7e5"),
        ]);
        expect(output.moveReviews[0].classification).toBe("precise");
        expect(output.whiteClassifications.best).toBe(0);
        expect(output.whiteClassifications.exceptional).toBe(0);
    });

    it("does not award best when only a lower-ranked PV is available", async () => {
        const { output } = await review([
            ["info depth 16 multipv 2 score cp 0 pv e2e4", "bestmove e2e4"],
            position("cp 0", "e7e5"),
        ]);
        expect(output.moveReviews[0].classification).toBe("precise");
        expect(output.whiteClassifications.best).toBe(0);
    });

    it.each(["cp 0", "cp -30"])("does not promote a tied or improved alternative to best: %s", async (after) => {
        const { output } = await review([
            position("cp 0", "d2d4", ["info depth 16 multipv 2 score cp 0 pv e2e4"]),
            position(after, "e7e5"),
        ]);
        expect(output.moveReviews[0]).toMatchObject({ san: "e2e4", bestMove: "d2d4", classification: "precise" });
        expect(output.whiteClassifications.best).toBe(0);
    });

    it("matches the first-ranked PV even when MultiPV lines arrive out of order", async () => {
        const { output } = await review([
            ["info depth 16 multipv 2 score cp 0 pv d2d4", "info depth 16 multipv 1 score cp 0 pv e2e4", "bestmove e2e4"],
            position("cp 0", "e7e5"),
        ]);
        expect(output.moveReviews[0].classification).toBe("best");
        expect(output.whiteClassifications.best).toBe(1);
    });

    it("does not mistake a ponder move for the top engine move", async () => {
        const { output } = await review([
            ["info depth 16 multipv 1 score cp 0 pv d2d4", "bestmove d2d4 ponder e2e4"],
            position("cp 0", "e7e5"),
        ]);
        expect(output.moveReviews[0].classification).toBe("precise");
        expect(output.whiteClassifications.best).toBe(0);
    });

    it("records a checkmating move and advances the final review frame", async () => {
        const { output, onMoveChange, board } = await review([
            position("mate 1", "f7g7"), ["info depth 0 score mate 0", "bestmove (none)"],
        ], ["Qg7#"], "7k/5Q2/6K1/8/8/8/8/8 w - - 0 1");
        expect(board.isCheckmate()).toBe(true);
        expect(output.moveReviews).toHaveLength(1);
        expect(output.moveReviews[0].classification).toBe("best");
        expect(output.whiteClassifications.best).toBe(1);
        expect(onMoveChange).toHaveBeenLastCalledWith({ fen: board.fen(), moveIndex: 1 });
    });

    it("does not award best to a different checkmating move", async () => {
        const { output, board } = await review([
            position("mate 1", "f7g7"), ["info depth 0 score mate 0", "bestmove (none)"],
        ], ["Qf8#"], "7k/5Q2/6K1/8/8/8/8/8 w - - 0 1");
        expect(board.isCheckmate()).toBe(true);
        expect(output.moveReviews[0]).toMatchObject({ san: "f7f8", bestMove: "f7g7", classification: "precise" });
        expect(output.whiteClassifications.best).toBe(0);
        expect(output.whiteClassifications.precise).toBe(1);
        expect(output.whiteAccuracy).toBe(100);
    });

    it("counts stalemating away a forced win as a throw even if bestmove matched", async () => {
        const { output, board } = await review([
            position("mate 2", "f7e6"), ["info depth 0 score cp 0", "bestmove (none)"],
        ], ["Qe6"], "7k/5Q2/6K1/8/8/8/8/8 w - - 0 1");
        expect(board.isStalemate()).toBe(true);
        expect(output.moveReviews[0].classification).toBe("throw");
        expect(output.whiteClassifications.throw).toBe(1);
    });

    it("does not penalize a stalemate from an equal position", async () => {
        const { output } = await review([position("cp 0", "f7e6"), ["bestmove (none)"]],
            ["Qe6"], "7k/5Q2/6K1/8/8/8/8/8 w - - 0 1");
        expect(output.moveReviews[0].classification).toBe("best");
    });

    it("includes promotion suffixes when identifying the best move", async () => {
        const { output } = await review([position("cp 500", "a7a8n"), position("cp -500", "h8h7")],
            ["a8=N"], "7k/P7/8/8/8/8/8/7K w - - 0 1");
        expect(output.moveReviews[0]).toMatchObject({ san: "a7a8n", bestMove: "a7a8n", classification: "best" });
    });

    it("does not award best for a different promotion on the same squares", async () => {
        const { output } = await review([position("cp 500", "a7a8q"), position("cp -500", "h8h7")],
            ["a8=N"], "7k/P7/8/8/8/8/8/7K w - - 0 1");
        expect(output.moveReviews[0]).toMatchObject({ san: "a7a8n", bestMove: "a7a8q", classification: "precise" });
        expect(output.whiteClassifications.best).toBe(0);
    });

    it("counts each white and black move once in the same category as its review", async () => {
        const { output } = await review([
            position("cp 0", "e2e4"), position("cp 0", "e7e5"),
            position("cp 0", "g1f3"), position("cp 0", "b8c6"), position("cp 0", "f1c4"),
        ], ["e4", "e5", "Nf3", "Nc6"]);
        expect(output.moveReviews).toHaveLength(4);
        expect(output.moveReviews.every(move => move.classification === "best")).toBe(true);
        for (const counts of [output.whiteClassifications, output.blackClassifications]) {
            expect(counts.best).toBe(2);
            expect(Object.values(counts).reduce((sum, count) => sum + count, 0)).toBe(2);
            expect(counts).not.toHaveProperty("brilliant");
        }
    });

    it("keeps category totals aligned across mixed white and black classifications", async () => {
        const { output } = await review([
            position("cp 0", "d2d4"), position("cp 30", "c7c5"),
            position("cp 100", "b1c3"), position("cp 400", "g8f6"), position("cp -400", "f1c4"),
        ], ["e4", "e5", "Nf3", "Nc6"]);
        expect(output.moveReviews.map(move => move.classification)).toEqual(["good", "incorrect", "throw", "precise"]);
        expect(output.whiteClassifications).toEqual({ exceptional: 0, best: 0, precise: 0, good: 1, confusing: 0, incorrect: 0, throw: 1 });
        expect(output.blackClassifications).toEqual({ exceptional: 0, best: 0, precise: 1, good: 0, confusing: 0, incorrect: 1, throw: 0 });
    });

    it("returns null for an empty game without asking the engine to analyze", async () => {
        const postMessage = vi.fn();
        expect(await EvaluateGame({ worker: { postMessage } as unknown as Worker,
            history: [], setLoadingAnim: vi.fn(), onMoveChange: vi.fn() })).toBeNull();
        expect(postMessage).not.toHaveBeenCalled();
    });
});

describe("EvaluateGame accuracy regression (existing algorithm unchanged)", () => {
    it.each([
        ["cp 0", "cp 50", "d2d4", 88.25],
        ["cp 0", "mate 3", "d2d4", 0],
        ["cp 0", "mate 3", "e2e4", 100],
        ["cp 0", "mate -3", "d2d4", 100],
        ["mate 3", "cp -700", "d2d4", 43],
        ["mate 3", "cp -1000", "d2d4", 58],
        ["mate 3", "mate -8", "d2d4", 100],
        ["mate -8", "mate 1", "d2d4", 16.38],
        ["mate -3", "cp 200", "d2d4", NaN],
        ["mate 3", "mate 4", "d2d4", NaN],
    ])("preserves accuracy for %s -> %s (bestmove %s)", async (before, after, bestMove, expected) => {
        const { output } = await review([position(before, bestMove), position(after, "e7e5")]);
        expect(output.whiteAccuracy).toBe(expected);
        expect(output.blackAccuracy).toBeNaN();
    });

    it("preserves black's score perspective", async () => {
        const { output } = await review([position("cp 0", "e2e4"), position("cp 0", "c7c5"), position("cp 100", "g1f3")], ["e4", "e5"]);
        expect(output.whiteAccuracy).toBe(100);
        expect(output.blackAccuracy).toBe(77.88);
    });

    it.each(["Qg7#", "Qe6"])("preserves terminal accuracy for %s", async (move) => {
        const { output } = await review([position("mate 2", "f7g7"), ["bestmove (none)"]],
            [move], "7k/5Q2/6K1/8/8/8/8/8 w - - 0 1");
        expect(output.whiteAccuracy).toBe(100);
    });
});

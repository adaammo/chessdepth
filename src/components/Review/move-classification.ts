import type { MoveClassifications } from "@/src/lib/services/types";

export type EngineScore =
    | { type: "cp"; value: number }
    | { type: "mate"; winner: "w" | "b"; value: number };

export type Candidate = {
    rank: number;
    score: EngineScore;
    moves: string[];
    depth: number;
    bound?: "lowerbound" | "upperbound";
};

type MoveClassificationInput = {
    before: Candidate;
    second?: Candidate;
    after: EngineScore;
    mover: "w" | "b";
    playedMove: string;
    bestMove: string;
    terminal?: "checkmate" | "stalemate";
};

// Classification policy, in probability points on the existing logistic scale.
// These are application thresholds, not labels or calibrated odds from Stockfish.
const LOSS_LIMITS = {
    precise: 0.02,
    good: 0.05,
    confusing: 0.10,
    incorrect: 0.20,
};

function positionChance(cp: number): number {
    // Kept independent of the accuracy calculation and its inputs.
    return 1 / (1 + Math.exp(-0.00368208 * cp));
}

function moverChance(score: EngineScore, mover: "w" | "b", after = false): number {
    if (score.type === "mate") return score.winner === mover ? 1 : 0;
    // UCI scores are relative to the side to move, which flips after the move.
    return positionChance(after ? -score.value : score.value);
}

function classifyLoss(loss: number): MoveClassifications {
    if (loss <= LOSS_LIMITS.precise) return "precise";
    if (loss <= LOSS_LIMITS.good) return "good";
    if (loss <= LOSS_LIMITS.confusing) return "confusing";
    if (loss <= LOSS_LIMITS.incorrect) return "incorrect";
    return "throw";
}

function isExceptional({ before, second, after, mover }: MoveClassificationInput): boolean {
    // Compare exact MultiPV alternatives from the same search depth. A forced
    // move, a bound, or a partially completed depth cannot establish uniqueness.
    if (!second || before.depth !== second.depth || before.bound || second.bound) return false;
    if (before.moves[0] === second.moves[0]) return false;

    const winningBefore = before.score.type === "mate"
        ? before.score.winner === mover
        : before.score.value >= 200;
    const winningAfter = after.type === "mate"
        ? after.winner === mover
        : -after.value >= 200;
    if (!winningBefore || !winningAfter) return false;

    // Two forced wins are both winning regardless of their mate distances.
    // A large raw pawn gap in an already decided position is not exceptional.
    const gap = moverChance(before.score, mover) - moverChance(second.score, mover);
    return gap >= 0.20;
}

export function classifyMove(input: MoveClassificationInput): MoveClassifications {
    const { before, after, mover, playedMove, bestMove, terminal } = input;
    // Require the exact UCI move (including promotion) to match both the final
    // bestmove and rank-one PV. Conflicting or incomplete output cannot prove
    // that the played move was the top engine choice.
    const playedTopMove = before.rank === 1 &&
        playedMove === bestMove && playedMove === before.moves[0];
    const beforeChance = moverChance(before.score, mover);
    const afterChance = moverChance(after, mover, true);
    const loss = Math.max(0, beforeChance - afterChance);

    // Throwing away a win by stalemate takes precedence over an earlier search.
    if (terminal === "stalemate" && loss > LOSS_LIMITS.precise) {
        return classifyLoss(loss);
    }

    // Losing a forced win to an opponent's forced mate is a complete reversal.
    if (before.score.type === "mate" && before.score.winner === mover &&
        after.type === "mate" && after.winner !== mover) return "throw";

    // This is the only path to best or exceptional, including on checkmate.
    // Equal evaluations, alternate mates and improved scores do not qualify.
    if (playedTopMove) return isExceptional(input) ? "exceptional" : "best";

    // A newly allowed forced mate is at least incorrect. Reserve throw for a
    // substantial collapse; a position that was already lost cannot lose much
    // more. Already being mated or retaining a forced win preserves the outcome.
    if (before.score.type === "cp" && after.type === "mate" && after.winner !== mover) {
        return loss > LOSS_LIMITS.incorrect ? "throw" : "incorrect";
    }

    // Mate scores are outcomes (0 or 1), never distances fed into loss bands.
    // This also classifies escaped mates and missed mates without null gaps.
    return classifyLoss(loss);
}

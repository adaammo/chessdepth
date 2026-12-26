import type { AnalyzedOutput, EvaluateGameProps, MoveClassifications, MoveReview } from "@/src/lib/services/types";
import { Chess } from "chess.js";
import { classifyMove, type Candidate, type EngineScore } from "./move-classification";

export function createStockfishWorker() {
    const worker = new Worker(
        "/stockfish/stockfish-19-single.js"
    );
    worker.postMessage("uci");
    worker.postMessage("setoption name MultiPV value 2");
    return worker;
}

function emptyClassifications(): Record<MoveClassifications, number> {
    return { exceptional: 0, best: 0, precise: 0, good: 0, confusing: 0, incorrect: 0, throw: 0 };
}

export async function EvaluateGame({ worker, history, setLoadingAnim, onMoveChange }: EvaluateGameProps): Promise<AnalyzedOutput | null> {
    const whiteAccuracies = []
    const blackAccuracies = [];
    const moveReviews: MoveReview[] = []
    const whiteClassifications = emptyClassifications();
    const blackClassifications = emptyClassifications();

    if (history.length === 0) {
        return null;
    }

    let beforeAnalysis = await analyzePosition(
        worker,
        history[0].before
    );
    for (const [index, move] of history.entries()) {
        setLoadingAnim(move.after)
        const afterAnalysis = await analyzePosition(worker, move.after);
        const beforeScore = beforeAnalysis.topMoves[0].score;
        const playedMove = `${move.from}${move.to}${move.promotion ?? ""}`;
        const playedBestMove = playedMove === beforeAnalysis.bestMove;
        const terminal = afterAnalysis.gameEnded
            ? new Chess(move.after).isCheckmate() ? "checkmate" : "stalemate"
            : undefined;
        // Stockfish has no PV after mate/stalemate. Use the board result only
        // for classification; preserve the existing terminal accuracy below.
        const afterScore: EngineScore = terminal
            ? terminal === "checkmate"
                ? { type: "mate", winner: move.color, value: 0 }
                : { type: "cp", value: 0 }
            : afterAnalysis.topMoves[0].score;
        const classification = classifyMove({
            before: beforeAnalysis.topMoves[0],
            second: beforeAnalysis.topMoves[0].moves[0] === beforeAnalysis.bestMove
                ? beforeAnalysis.topMoves[1] : undefined,
            after: afterScore,
            mover: move.color,
            playedMove,
            bestMove: beforeAnalysis.bestMove,
            terminal,
        });
        const counts = move.color === "w" ? whiteClassifications : blackClassifications;
        counts[classification] += 1;
        moveReviews.push({
            index,
            san: playedMove,
            color: move.color,
            classification,
            bestMove: beforeAnalysis.bestMove,
            depth: afterAnalysis.topMoves[0]?.depth ?? beforeAnalysis.topMoves[0].depth,
        });

        if (afterAnalysis.gameEnded) {
            const accuracy = 100;
            if (move.color === "w") {
                whiteAccuracies.push(accuracy);
            }
            else {
                blackAccuracies.push(accuracy);
            }
            onMoveChange({ fen: move.after, moveIndex: index + 1 });
            break;
        }
        const moveAnalysis = calculateMove(beforeScore, afterScore);

        // Accuracy formulas, score inputs, and aggregation are unchanged.
        if (moveAnalysis === "cp->cp") {
            const bestEval = beforeScore.value;
            const playedEval = -afterScore.value;
            const centipawnLoss = Math.max(0, bestEval - playedEval);
            const accuracy = moveAccuracy(centipawnLoss);
            if (move.color === "w") {
                whiteAccuracies.push(accuracy);
            }
            else {
                blackAccuracies.push(accuracy);
            }
        }
        else if (moveAnalysis === "cp->mate") {
            if (afterScore.type === "mate") {
                const beforeChance = winProbability(beforeScore.value);
                const afterChance = afterScore.winner === move.color ? 1 : 0;
                const loss = Math.max(0, beforeChance - afterChance);
                const accuracy = playedBestMove
                    ? 100
                    : 100 * Math.exp(-loss / 0.1);
                if (move.color === "w") {
                    whiteAccuracies.push(accuracy);
                }
                else {
                    blackAccuracies.push(accuracy);
                }
            }
        }
        else if (moveAnalysis === "mate->cp") {
            if (beforeScore.type === "mate" && afterScore.type === "cp") {
                const whoHadMate = beforeScore.winner;
                const afterCenti = normalizeEval(afterScore.value, move.after);
                const moverEval = move.color === "w" ? afterCenti : -afterCenti;
                if (whoHadMate === move.color) {
                    const accuracy = lostMateAccuracy(moverEval);
                    if (move.color === "w") {
                        whiteAccuracies.push(accuracy);
                    }
                    else {
                        blackAccuracies.push(accuracy);
                    }
                }
            }
        }
        else if (moveAnalysis === "mate->mate") {
            if (beforeScore.type === "mate" && afterScore.type === "mate") {
                const beforeWinner = beforeScore.winner;
                const afterWinner = afterScore.winner;
                let accuracy: number;
                if (beforeWinner === move.color) {
                    accuracy = 100;
                }
                else {
                    const beforeMate = Math.abs(beforeScore.value);
                    const afterMate = Math.abs(afterScore.value);
                    accuracy = mateDefenseAccuracy(Math.max(0, beforeMate - afterMate))
                }
                if (move.color === "w" && beforeWinner == afterWinner) {
                    whiteAccuracies.push(accuracy);
                } else if (move.color === "b" && beforeWinner == afterWinner) {
                    blackAccuracies.push(accuracy);
                }
            }
        }

        beforeAnalysis = afterAnalysis;
        onMoveChange({
            fen: move.after,
            moveIndex: index + 1,
        });
    }
    const whiteAccuracy = gameAccuracy(whiteAccuracies)
    const blackAccuracy = gameAccuracy(blackAccuracies)
    return {
        whiteAccuracy,
        blackAccuracy,
        whiteClassifications,
        blackClassifications,
        moveReviews
    }
}
// Meant to help know if w/b played a decent move between M6->M5 or M6->M1 ended the game instantly
function mateDefenseAccuracy(distanceLost: number) {
    return 100 * Math.exp(-distanceLost / 4);
}
function moveAccuracy(centipawn: number) {
    return 100 * Math.exp(-centipawn / 400);
}
function calculateMove(before: EngineScore, after: EngineScore):
    "cp->cp" | "cp->mate" | "mate->cp" | "mate->mate" {
    // cp -> cp
    if (
        before.type === "cp" &&
        after.type === "cp"
    ) {
        return "cp->cp";
    }

    if (
        before.type === "cp" &&
        after.type === "mate"
    ) {
        return "cp->mate";
    }

    if (
        before.type === "mate" &&
        after.type === "cp"
    ) {
        return "mate->cp";
    }

    return "mate->mate";
}

type PositionAnalysis = {
    bestMove: string;
    topMoves: Candidate[];
    gameEnded: boolean
};


function analyzePosition(worker: Worker, fen: string): Promise<PositionAnalysis> {
    return new Promise((resolve) => {
        const topMoves = new Map<number, Candidate>();
        const handler = (event: MessageEvent) => {
            const line = event.data as string;
            if (line.startsWith("info")) {
                const topMove = parseMultiPv(line, fen);
                if (topMove) {
                    topMoves.set(topMove.rank, topMove)
                }
            }
            if (line.startsWith("bestmove")) {
                worker.removeEventListener("message", handler);
                const bestMove = line.split(" ")[1]
                resolve({ bestMove, topMoves: [...topMoves.values()].sort((a, b) => a.rank - b.rank), gameEnded: bestMove === "(none)" ? true : false });
            }
        }
        worker.addEventListener("message", handler);
        worker.postMessage(`position fen ${fen}`);
        worker.postMessage("go depth 245 movetime 200");

    })
}

function parseMultiPv(line: string, fen: string): Candidate | null {
    const rank = line.match(/multipv (\d+)/);
    const cp = line.match(/score cp (-?\d+)/);
    const mate = line.match(/score mate (-?\d+)/);
    const pv = line.match(/ pv (.+)$/);
    if (!rank || !pv || (!cp && !mate)) {
        return null;
    }
    const depthMatch = line.match(/\bdepth\s+(\d+)\b/);
    if (!depthMatch) return null;
    return {
        rank: Number(rank[1]),
        score: cp
            ? {
                type: "cp",
                value: Number(cp[1]),
            }
            : {
                type: "mate",
                value: Number(mate![1]),
                winner: getMateWinner(Number(mate![1]), fen)
            },
        depth: Number(depthMatch[1]),
        bound: line.includes(" lowerbound") ? "lowerbound"
            : line.includes(" upperbound") ? "upperbound" : undefined,
        moves: pv[1].split(" "),
    };
}
function getMateWinner(mateValue: number, fen: string): "w" | "b" {
    const sideToMove =
        fen.split(" ")[1] as "w" | "b";
    if (mateValue > 0) {
        return sideToMove;
    }
    return sideToMove === "w"
        ? "b"
        : "w";
}
function normalizeEval(evalCp: number, fen: string): number {
    const sideToMove = fen.split(" ")[1];
    return sideToMove === "w"
        ? evalCp
        : -evalCp;
}

function lostMateAccuracy(moverEval: number): number {
    if (moverEval <= -200) return 0;
    if (moverEval <= 0) return 5;
    if (moverEval <= 200) return 15;
    if (moverEval <= 500) return 30;
    if (moverEval <= 900) return 45;
    if (moverEval <= 1500) return 60;
    return 70;
}

function gameAccuracy(accuracies: number[]): number {
    const average = accuracies.reduce((a, b) => a + b, 0) / accuracies.length;

    const terribleMoves = accuracies.filter(a => a < 30).length;

    const badMoves = accuracies.filter(a => a >= 30 && a < 65).length;

    const penalty =
        terribleMoves +
        badMoves * 2;

    return Number(Math.max(0, average - penalty).toFixed(2));
}

// This is very specific for the formula. This is mainly from surfing lichess open source contributions and this is the number fine tuned to fit
// Win probability.
function winProbability(cp: number): number {
    return 1 / (1 + Math.exp(-0.00368208 * cp));
}

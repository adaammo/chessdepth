import { AnalyzeGame } from "@/api/lib/types";
import { AnalyzedOutput, EvaluateGameProps, MoveClassifications, MoveReview } from "@/src/lib/services/types";
import { Move } from "chess.js";
import { SetStateAction } from "react";
/**
 * 
 * @file The entire stockfish evaluation algorithm
 * 
 */
export function createStockfishWorker() {
    const worker = new Worker(
        "/stockfish/stockfish-19-single.js"
    );
    worker.postMessage("uci");
    worker.postMessage("setoption name MultiPV value 2");
    return worker;
}




export async function EvaluateGame({ worker, history, setLoadingAnim, onMoveChange }: EvaluateGameProps): Promise<AnalyzedOutput | null> {
    const whiteAccuracies = []
    const blackAccuracies = [];
    const moveReviews: MoveReview[] = []
    // let whiteInhumaneMoves = 0;
    // let blackInhumaneMoves = 0;

    let whiteExceptionalMoves = 0;
    let blackExceptionalMoves = 0;

    let whiteBestMoves = 0;
    let blackBestMoves = 0;

    let whitePreciceMoves = 0;
    let blackPreciceMoves = 0;


    let whiteGoodMoves = 0;
    let blackGoodMoves = 0;

    let whiteConfusingMoves = 0;
    let blackConfusingMoves = 0;

    let whiteIncorrectMoves = 0;
    let blackIncorrectMoves = 0;

    let whiteThrowMoves = 0;
    let blackThrowMoves = 0;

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
        if (afterAnalysis.gameEnded) {
            const accuracy = 100;
            if (move.color === "w") {
                whiteAccuracies.push(accuracy);
            }
            else {
                blackAccuracies.push(accuracy);
            }
            break;
        }
        const beforeScore = beforeAnalysis.topMoves[0].score
        const afterScore = afterAnalysis.topMoves[0].score
        const moveAnalysis = calculateMove(beforeScore, afterScore);
        const playedMove = `${move.from}${move.to}${move.promotion ?? ""}`;
        const playedBestMove = playedMove === beforeAnalysis.bestMove;

        if (moveAnalysis === "cp->cp") {

            const beforeChance = winProbability(beforeScore.value);
            const afterChance = winProbability(-afterScore.value);
            const loss = Math.max(0, beforeChance - afterChance);

            const bestEval = beforeScore.value;
            const playedEval = -afterScore.value;
            const centipawnLoss = Math.max(0, bestEval - playedEval);

            const accuracy = moveAccuracy(centipawnLoss);

            // mini helper inside no need to seperate
            function outcome(cp: number) {
                if (cp >= 200) return "winning";
                if (cp <= -200) return "losing";
                return "equal";
            }

            const best = beforeAnalysis.topMoves[0];
            const second = beforeAnalysis.topMoves[1];
            let isExceptional = false;

            if (playedBestMove &&
                best?.score.type === "cp" &&
                second?.score.type === "cp") {
                const gap = best.score.value - second.score.value;

                const changesOutcome = outcome(best.score.value) !== outcome(second.score.value);

                // Now a exceptions = great (chess.com) is >= 2 1/2 pawns, isnt the same as the second score, and isnt dominant
                isExceptional =
                    best.score.value < 700 &&
                    (gap >= 350 || (gap >= 250 && changesOutcome));
            }
            let classification: MoveClassifications | null = null
            if (isExceptional) {
                if (move.color === "w") {
                    whiteExceptionalMoves += 1
                }
                else {
                    blackExceptionalMoves += 1
                }
                classification = "exceptional"
            }
            else {
                // bets possible eval score
                // what the user instead did
                const moveJustification =
                    resolveMoveJustification(loss, playedBestMove);
                switch (moveJustification) {
                    case "best": {
                        if (move.color === "w") {
                            whiteBestMoves += 1;
                        } else {
                            blackBestMoves += 1;
                        }
                        classification = "best"
                        break;
                    }

                    case "precise": {
                        if (move.color === "w") {
                            whitePreciceMoves += 1;
                        } else {
                            blackPreciceMoves += 1;
                        }
                        classification = "precise"
                        break;
                    }

                    case "good": {
                        if (move.color === "w") {
                            whiteGoodMoves += 1;
                        } else {
                            blackGoodMoves += 1;
                        }
                        classification = "good"
                        break;
                    }

                    case "confusing": {
                        if (move.color === "w") {
                            whiteConfusingMoves += 1;
                        } else {
                            blackConfusingMoves += 1;
                        }
                        classification = "confusing"
                        break;
                    }

                    case "incorrect": {
                        if (move.color === "w") {
                            whiteIncorrectMoves += 1;
                        } else {
                            blackIncorrectMoves += 1;
                        }
                        classification = "incorrect"
                        break;
                    }

                    case "throw": {
                        if (move.color === "w") {
                            whiteThrowMoves += 1;
                        } else {
                            blackThrowMoves += 1;
                        }
                        classification = "throw"
                        break;
                    }
                }
            }
            if (move.color === "w") {
                whiteAccuracies.push(accuracy);
            }
            else {
                blackAccuracies.push(accuracy);
            }
            moveReviews.push({
                index,
                san: `${move.from}${move.to}${move.promotion ?? ""}`,
                color: move.color,
                classification,
                bestMove: beforeAnalysis.bestMove,
                depth: afterAnalysis.topMoves[0].depth
            })
            console.table({
                move: move.san,
                bestMove: beforeAnalysis.bestMove,
                bestCp: bestEval,
                playedCp: playedEval,
                lossPercent: (loss * 100).toFixed(2),
                classification: resolveMoveJustification(
                  loss,
                  playedBestMove
                ),
              });
        }
        else if (moveAnalysis === "cp->mate") {
            let classification: MoveClassifications | null = null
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
                const moveJustification = resolveMoveJustification(loss, playedBestMove);
                switch (moveJustification) {
                    case "best": {
                        if (move.color === "w") {
                            whiteBestMoves += 1;
                        } else {
                            blackBestMoves += 1;
                        }
                        classification = "best"
                        break;
                    }

                    case "precise": {
                        if (move.color === "w") {
                            whitePreciceMoves += 1;
                        } else {
                            blackPreciceMoves += 1;
                        }
                        classification = "precise"
                        break;
                    }

                    case "good": {
                        if (move.color === "w") {
                            whiteGoodMoves += 1;
                        } else {
                            blackGoodMoves += 1;
                        }
                        classification = "good"
                        break;
                    }

                    case "confusing": {
                        if (move.color === "w") {
                            whiteConfusingMoves += 1;
                        } else {
                            blackConfusingMoves += 1;
                        }
                        classification = "confusing"
                        break;
                    }

                    case "incorrect": {
                        if (move.color === "w") {
                            whiteIncorrectMoves += 1;
                        } else {
                            blackIncorrectMoves += 1;
                        }
                        classification = "incorrect"
                        break;
                    }

                    case "throw": {
                        if (move.color === "w") {
                            whiteThrowMoves += 1;
                        } else {
                            blackThrowMoves += 1;
                        }
                        classification = "throw"
                        break;
                    }
                }
            }
            moveReviews.push({
                index,
                san: `${move.from}${move.to}${move.promotion ?? ""}`,
                color: move.color,
                classification,
                bestMove: beforeAnalysis.bestMove,
                depth: afterAnalysis.topMoves[0].depth
            })
        }

        else if (moveAnalysis === "mate->cp") {
            // THIS IS LOGICAL. A mate->cp only works if one side misses the mate. The idea is if they blundered so bad the game swaps it needs
            // To know that.
            let classification: MoveClassifications | null = null
            if (beforeScore.type === "mate" && afterScore.type === "cp") {
                const whoHadMate = beforeScore.winner;

                const afterCenti = normalizeEval(
                    afterScore.value,
                    move.after
                );
                const moverEval =
                    move.color === "w"
                        ? afterCenti
                        : -afterCenti;
                if (whoHadMate === move.color) {
                    // The mover lost their own mating sequence.
                    const moveJustification =
                        resolveLostMateJustification(moverEval);

                    // Record classification and accuracy here.
                    switch (moveJustification) {
                        case "best": {
                            if (move.color === "w") {
                                whiteBestMoves += 1;
                            } else {
                                blackBestMoves += 1;
                            }
                            classification = "best"
                            break;
                        }

                        case "precise": {
                            if (move.color === "w") {
                                whitePreciceMoves += 1;
                            } else {
                                blackPreciceMoves += 1;
                            }
                            classification = "precise"
                            break;
                        }

                        case "good": {
                            if (move.color === "w") {
                                whiteGoodMoves += 1;
                            } else {
                                blackGoodMoves += 1;
                            }
                            classification = "good"
                            break;
                        }

                        case "confusing": {
                            if (move.color === "w") {
                                whiteConfusingMoves += 1;
                            } else {
                                blackConfusingMoves += 1;
                            }
                            classification = "confusing"
                            break;
                        }

                        case "incorrect": {
                            if (move.color === "w") {
                                whiteIncorrectMoves += 1;
                            } else {
                                blackIncorrectMoves += 1;
                            }
                            classification = "incorrect"
                            break;
                        }

                        case "throw": {
                            if (move.color === "w") {
                                whiteThrowMoves += 1;
                            } else {
                                blackThrowMoves += 1;
                            }
                            classification = "throw"
                            break;
                        }
                    }
                    const accuracy = lostMateAccuracy(moverEval);
                    if (move.color === "w") {
                        whiteAccuracies.push(accuracy);
                    }
                    else {
                        blackAccuracies.push(accuracy);
                    }
                }
            }
            moveReviews.push({
                index,
                san: `${move.from}${move.to}${move.promotion ?? ""}`,
                color: move.color,
                classification,
                bestMove: beforeAnalysis.bestMove,
                depth: afterAnalysis.topMoves[0].depth
            })
        }

        else if (moveAnalysis === "mate->mate") {
            if (
                beforeScore.type === "mate" &&
                afterScore.type === "mate"
            ) {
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
                const beforeChance = beforeScore.value
                const afterChance = afterScore.value
                const loss = Math.max(0, beforeChance - afterChance)
                const classification = resolveMoveJustification(loss, playedBestMove);

                switch (classification) {
                    case "best": {
                        if (move.color === "w") {
                            whiteBestMoves += 1;
                        } else {
                            blackBestMoves += 1;
                        }
                        break;
                    }

                    case "precise": {
                        if (move.color === "w") {
                            whitePreciceMoves += 1;
                        } else {
                            blackPreciceMoves += 1;
                        }
                        break;
                    }

                    case "good": {
                        if (move.color === "w") {
                            whiteGoodMoves += 1;
                        } else {
                            blackGoodMoves += 1;
                        }
                        break;
                    }

                    case "confusing": {
                        if (move.color === "w") {
                            whiteConfusingMoves += 1;
                        } else {
                            blackConfusingMoves += 1;
                        }
                        break;
                    }

                    case "incorrect": {
                        if (move.color === "w") {
                            whiteIncorrectMoves += 1;
                        } else {
                            blackIncorrectMoves += 1;
                        }
                        break;
                    }

                    case "throw": {
                        if (move.color === "w") {
                            whiteThrowMoves += 1;
                        } else {
                            blackThrowMoves += 1;
                        }
                        break;
                    }
                }
                if (move.color === "w" && beforeWinner == afterWinner) {
                    whiteAccuracies.push(accuracy);
                } else if (move.color === "b" && beforeWinner == afterWinner) {
                    blackAccuracies.push(accuracy);
                }
                moveReviews.push({
                    index,
                    san: `${move.from}${move.to}${move.promotion ?? ""}`,
                    color: move.color,
                    classification,
                    bestMove: beforeAnalysis.bestMove,
                    depth: afterAnalysis.topMoves[0].depth
                })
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
    console.log(moveReviews)
    return {
        whiteAccuracy,
        blackAccuracy,
        whiteClassifications: {
            exceptional: whiteExceptionalMoves,
            precise: whitePreciceMoves,
            best: whiteBestMoves,
            good: whiteGoodMoves,
            confusing: whiteConfusingMoves,
            incorrect: whiteIncorrectMoves,
            throw: whiteThrowMoves,
        },
        blackClassifications: {
            exceptional: blackExceptionalMoves,
            precise: blackPreciceMoves,
            best: blackBestMoves,
            good: blackGoodMoves,
            confusing: blackConfusingMoves,
            incorrect: blackIncorrectMoves,
            throw: blackThrowMoves,
        },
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
type EngineScore =
    | {
        type: "cp";
        value: number;
    }
    | {
        type: "mate";
        winner: "w" | "b";
        value: number
    };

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

type Candidate = {
    rank: number;
    score: EngineScore
    moves: string[];
    depth: number
};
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

function resolveLostMateJustification(
    moverEval: number
): MoveClassifications | null {
    if (moverEval <= 0) {
        return "throw";
    }

    if (moverEval <= 500) {
        return "incorrect";
    }

    if (moverEval <= 900) {
        return "confusing";
    }

    if (moverEval <= 1500) {
        return null;
    }

    return "good";
}
// This is very specific for the formula. This is mainly from surfing lichess open source contributions and this is the number fine tuned to fit
// Win probability.
function winProbability(cp: number): number {
    return 1 / (1 + Math.exp(-0.00368208 * cp));
}


function resolveMoveJustification(
    loss: number,
    playedBestMove: boolean
): | "best" | "exceptional" | "precise" | "good" | "confusing" | "incorrect" | "throw" | null {
    if (playedBestMove) {
        return "best"
    }

    if (loss <= 0.01) return "precise";
    if (loss <= 0.03) return "good";
    if (loss <= 0.15) return "confusing";
    if (loss <= 0.30) return "incorrect";

    return "throw";
}
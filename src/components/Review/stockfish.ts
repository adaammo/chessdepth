import { Chess } from "chess.js";
import type { AnalyzedOutput, EvaluateGameProps, MoveClassifications } from "../../lib/services/types";

export type EngineScore = { type: "cp" | "mate"; value: number };
export type Candidate = { rank: number; score: EngineScore; moves: string[]; depth: number };
export type PositionAnalysis = { bestMove: string; topMoves: Candidate[]; stable: boolean };

export function createStockfishWorker() {
    return new Worker("/stockfish/stockfish-19-single.js");
}

// One exchange at a time. The caller terminates a failed/aborted worker so late
// bestmove messages can never be mistaken for the next position's result.
function exchange<T>(worker: Worker, commands: string[], consume: (line: string) => T | undefined, signal?: AbortSignal, timeout = 5000): Promise<T> {
    return new Promise((resolve, reject) => {
        const cleanup = () => {
            clearTimeout(timer);
            worker.removeEventListener("message", message);
            worker.removeEventListener("error", error);
            worker.removeEventListener("messageerror", error);
            signal?.removeEventListener("abort", abort);
        };
        const fail = (reason: Error) => { cleanup(); reject(reason); };
        const abort = () => fail(new DOMException("Analysis cancelled", "AbortError"));
        const error = () => fail(new Error("Stockfish worker failed"));
        const message = (event: MessageEvent) => {
            if (typeof event.data !== "string") return;
            try {
                for (const line of event.data.split(/\r?\n/)) {
                    const result = consume(line.trim());
                    if (result !== undefined) { cleanup(); resolve(result); return; }
                }
            } catch (reason) { fail(reason instanceof Error ? reason : new Error(String(reason))); }
        };
        const timer = setTimeout(() => fail(new Error("Stockfish timed out")), timeout);
        worker.addEventListener("message", message);
        worker.addEventListener("error", error);
        worker.addEventListener("messageerror", error);
        signal?.addEventListener("abort", abort, { once: true });
        if (signal?.aborted) { abort(); return; }
        try { commands.forEach(command => worker.postMessage(command)); }
        catch (reason) { fail(reason instanceof Error ? reason : new Error(String(reason))); }
    });
}

export function parseMultiPv(line: string): Candidate | null {
    if (!line.startsWith("info ") || /\b(lowerbound|upperbound)\b/.test(line)) return null;
    const rank = line.match(/\bmultipv (\d+)/);
    const depth = line.match(/\bdepth (\d+)/);
    const score = line.match(/\bscore (cp|mate) (-?\d+)/);
    const pv = line.match(/\bpv (.+)$/);
    if (!rank || !depth || !score || !pv) return null;
    return { rank: +rank[1], depth: +depth[1], score: { type: score[1] as EngineScore["type"], value: +score[2] }, moves: pv[1].split(/\s+/) };
}

export function analyzePosition(worker: Worker, position: string, legalMoves: string[], signal?: AbortSignal): Promise<PositionAnalysis> {
    const depths = new Map<number, Map<number, Candidate>>();
    return exchange(worker, [position, "go movetime 200"], line => {
        const candidate = parseMultiPv(line);
        if (candidate && legalMoves.includes(candidate.moves[0])) {
            const batch = depths.get(candidate.depth) ?? new Map<number, Candidate>();
            batch.set(candidate.rank, candidate);
            depths.set(candidate.depth, batch);
        }
        if (!line.startsWith("bestmove ")) return;
        const bestMove = line.split(/\s+/)[1];
        if (!legalMoves.includes(bestMove)) throw new Error("Stockfish returned no legal best move");
        const complete = [...depths.entries()].filter(([, batch]) => batch.has(1) && (legalMoves.length === 1 || (batch.has(2) && batch.get(1)!.moves[0] !== batch.get(2)!.moves[0]))).sort((a, b) => b[0] - a[0]);
        const selected = complete[0]?.[1];
        if (!selected) throw new Error("Stockfish returned no consistent completed evaluation");
        const evaluatedBest = selected.get(1)!.moves[0];
        return { bestMove: evaluatedBest, topMoves: [...selected.values()].filter(c => c.rank <= 2).sort((a, b) => a.rank - b.rank), stable: complete.length >= 2 && complete[1][1].get(1)!.moves[0] === evaluatedBest };
    }, signal);
}

export function scoreValue(score: EngineScore): number {
    if (score.type === "mate") return score.value > 0 ? 1 : 0;
    return 1 / (1 + Math.exp(-0.00368208 * score.value));
}
export function classify(loss: number, best: boolean, exceptional = false): MoveClassifications {
    if (best) return exceptional ? "exceptional" : "best";
    if (loss <= 0.03) return "precise";
    if (loss <= 0.10) return "imprecise";
    if (loss <= 0.20) return "incorrect";
    return "throw";
}
export function gameAccuracy(values: number[]): number | null {
    return values.length ? Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(2)) : null;
}
const counts = () => ({ exceptional: 0, best: 0, precise: 0, imprecise: 0, incorrect: 0, throw: 0 });
const uci = (move: { from: string; to: string; promotion?: string }) => `${move.from}${move.to}${move.promotion ?? ""}`;

export async function EvaluateGame({ worker, history, setLoadingAnim, onMoveChange, signal }: EvaluateGameProps): Promise<AnalyzedOutput | null> {
    if (!history.length) return null;
    try {
        await exchange(worker, ["uci"], line => line === "uciok" ? true : undefined, signal, 30000);
        await exchange(worker, ["setoption name MultiPV value 2", "ucinewgame", "isready"], line => line === "readyok" ? true : undefined, signal);
        const board = new Chess(history[0].before);
        const played: string[] = [];
        const position = () => `position fen ${history[0].before}${played.length ? ` moves ${played.join(" ")}` : ""}`;
        const search = () => analyzePosition(worker, position(), board.moves({ verbose: true }).map(uci), signal);
        let before = await search();
        const accuracies = { w: [] as number[], b: [] as number[] };
        const totals = { w: counts(), b: counts() };
        const moveReviews: AnalyzedOutput["moveReviews"] = [];
        for (const [index, move] of history.entries()) {
            if (signal?.aborted) throw new DOMException("Analysis cancelled", "AbortError");
            const playedMove = uci(move);
            const legalCount = board.moves().length;
            board.move(playedMove);
            played.push(playedMove);
            setLoadingAnim(board.fen());
            const terminal = board.isGameOver();
            const after = terminal ? null : await search();
            const afterValue = board.isCheckmate() ? 1 : terminal ? 0.5 : 1 - scoreValue(after!.topMoves[0].score);
            const loss = Math.max(0, scoreValue(before.topMoves[0].score) - afterValue);
            const best = playedMove === before.bestMove;
            const second = before.topMoves[1];
            const exceptional = before.stable && legalCount > 1 && !!second && scoreValue(before.topMoves[0].score) - scoreValue(second.score) >= 0.15;
            const classification = classify(loss, best, exceptional);
            totals[move.color][classification]++;
            accuracies[move.color].push(best ? 100 : 100 * Math.exp(-10 * loss));
            moveReviews.push({ index, san: playedMove, color: move.color, classification, bestMove: before.bestMove, depth: before.topMoves[0].depth });
            onMoveChange({ fen: board.fen(), moveIndex: index + 1 });
            if (terminal) break;
            before = after!;
        }
        return { whiteAccuracy: gameAccuracy(accuracies.w), blackAccuracy: gameAccuracy(accuracies.b), whiteClassifications: totals.w, blackClassifications: totals.b, moveReviews };
    } catch (error) { worker.terminate(); throw error; }
}

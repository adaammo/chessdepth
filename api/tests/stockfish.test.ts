import { describe, expect, it, vi } from "vitest";
import { Chess } from "chess.js";
import { analyzePosition, classify, EvaluateGame, gameAccuracy, parseMultiPv, scoreValue } from "../../src/components/Review/stockfish";

class FakeWorker extends EventTarget {
    commands: string[] = [];
    terminate = vi.fn();
    respond: (command: string) => string[] = command => command === "uci" ? ["uciok"] : command === "isready" ? ["readyok"] : [];
    postMessage(command: string) {
        this.commands.push(command);
        queueMicrotask(() => this.respond(command).forEach(line => this.dispatchEvent(new MessageEvent("message", { data: line }))));
    }
    asWorker() { return this as unknown as Worker; }
}
const info = (depth: number, rank: number, move: string, value = 0) => `info depth ${depth} multipv ${rank} score cp ${value} pv ${move}`;

describe("review scoring regressions", () => {
    it.each([[0.03,"precise"],[0.0301,"imprecise"],[0.10,"imprecise"],[0.1001,"incorrect"],[0.20,"incorrect"],[0.2001,"throw"]] as const)("classifies loss %s as %s", (loss, expected) => expect(classify(loss, false)).toBe(expected));
    it("reserves exceptional for best moves", () => {
        expect(classify(0, true, true)).toBe("exceptional");
        expect(classify(0, true)).toBe("best");
        expect(classify(0, false, true)).toBe("precise");
    });
    it("uses mate outcome, never mate distance", () => {
        expect(scoreValue({type:"mate", value:1})).toBe(scoreValue({type:"mate", value:8}));
        expect(scoreValue({type:"mate", value:-2})).toBe(0);
        expect(scoreValue({type:"mate", value:0})).toBe(0);
    });
    it("normalizes opposite perspectives", () => expect(scoreValue({type:"cp",value:150}) + scoreValue({type:"cp",value:-150})).toBeCloseTo(1));
    it("does not penalize longer games or produce NaN on empty sides", () => {
        expect(gameAccuracy([50,100])).toBe(gameAccuracy([50,100,50,100]));
        expect(gameAccuracy([])).toBeNull();
    });
    it("rejects bound and incomplete info", () => {
        expect(parseMultiPv(info(10,1,"e2e4") + " lowerbound")).toBeNull();
        expect(parseMultiPv("info depth 10 score cp 0")).toBeNull();
    });
});

describe("worker protocol", () => {
    it("uses a shared completed depth within the 200 ms budget", async () => {
        const worker = new FakeWorker();
        worker.respond = () => [info(9,1,"e2e4"),info(9,2,"d2d4"),info(10,1,"e2e4"),info(10,2,"d2d4"),info(11,1,"e2e4"),"bestmove e2e4"];
        const result = await analyzePosition(worker.asWorker(), "position startpos", ["e2e4","d2d4"]);
        expect(result.topMoves.map(m => m.depth)).toEqual([10,10]);
        expect(result.stable).toBe(true);
        expect(worker.commands).toEqual(["position startpos","go movetime 200"]);
    });
    it("supports one legal move without exceptional evidence", async () => {
        const worker = new FakeWorker(); worker.respond = () => [info(8,1,"e2e4"),"bestmove e2e4"];
        expect((await analyzePosition(worker.asWorker(), "position startpos", ["e2e4"])).topMoves).toHaveLength(1);
    });
    it("rejects missing evaluations", async () => {
        const worker = new FakeWorker(); worker.respond = () => ["bestmove e2e4"];
        await expect(analyzePosition(worker.asWorker(),"position startpos",["e2e4"])).rejects.toThrow("evaluation");
    });
    it("cancels pending work", async () => {
        const worker = new FakeWorker(); const controller = new AbortController();
        const result = analyzePosition(worker.asWorker(),"position startpos",["e2e4"],controller.signal);
        controller.abort(); await expect(result).rejects.toMatchObject({name:"AbortError"});
    });
    it("rejects worker errors", async () => {
        const worker = new FakeWorker(); const result = analyzePosition(worker.asWorker(),"position startpos",["e2e4"]);
        worker.dispatchEvent(new Event("error")); await expect(result).rejects.toThrow("worker failed");
    });
    it("times out a stalled worker", async () => {
        vi.useFakeTimers();
        try {
            const worker = new FakeWorker(); const result = analyzePosition(worker.asWorker(),"position startpos",["e2e4"]);
            const assertion = expect(result).rejects.toThrow("timed out");
            await vi.advanceTimersByTimeAsync(5000); await assertion;
        } finally { vi.useRealTimers(); }
    });
    it.each([
        ["7k/5Q2/6K1/8/8/8/8/8 w - - 0 1", "Qg7#"],
        ["7k/5Q2/6K1/8/8/8/8/8 w - - 0 1", "Qe6"],
        ["8/8/8/8/8/6k1/5q2/7K b - - 0 1", "Qg2#"],
    ])("records terminal moves and completes progress for %s %s", async (fen, san) => {
        const board = new Chess(fen); const move = board.move(san); const worker = new FakeWorker();
        const best = `${move.from}${move.to}`;
        worker.respond = command => command === "uci" ? ["uciok"] : command === "isready" ? ["readyok"] : command.startsWith("go ") ? [info(8,1,best),info(8,2,"f7f8" === best ? "f7e7" : (move.color === "w" ? "f7f8" : "f2f1")),`bestmove ${best}`] : [];
        const progress = vi.fn();
        const result = await EvaluateGame({worker:worker.asWorker(),history:[move],setLoadingAnim:vi.fn(),onMoveChange:progress});
        expect(result?.moveReviews).toHaveLength(1);
        expect(result?.moveReviews[0].classification).toBe("best");
        expect(progress).toHaveBeenLastCalledWith({fen:move.after,moveIndex:1});
        expect(worker.commands.filter(c => c.startsWith("go"))).toHaveLength(1);
        expect(worker.commands.slice(0,4)).toEqual(["uci","setoption name MultiPV value 2","ucinewgame","isready"]);
    });
});

describe("complete game history", () => {
    it("includes repetition history and stops at the draw", async () => {
        const board = new Chess(); board.loadPgn("1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6 4. Ng1 Ng8");
        const history = board.history({verbose:true}); const worker = new FakeWorker(); let index = 0;
        worker.respond = command => {
            if (command === "uci") return ["uciok"];
            if (command === "isready") return ["readyok"];
            if (!command.startsWith("go")) return [];
            const move = history[index++]; const position = new Chess(move.before);
            const best = `${move.from}${move.to}`;
            const second = position.moves({verbose:true}).map(m => `${m.from}${m.to}`).find(m => m !== best)!;
            return [info(8,1,best),info(8,2,second),`bestmove ${best}`];
        };
        const result = await EvaluateGame({worker:worker.asWorker(),history,setLoadingAnim:vi.fn(),onMoveChange:vi.fn()});
        expect(result?.moveReviews).toHaveLength(8);
        expect(result?.whiteClassifications.best).toBe(4);
        expect(result?.blackClassifications.best).toBe(4);
        expect(worker.commands.some(c => c.endsWith("moves g1f3 g8f6 f3g1 f6g8 g1f3 g8f6 f3g1"))).toBe(true);
    });
    it("uses the evaluated candidate when bestmove changes during an incomplete depth", async () => {
        const worker = new FakeWorker(); worker.respond = () => [info(8,1,"e2e4"),info(8,2,"d2d4"),info(9,1,"d2d4"),"bestmove d2d4"];
        const result = await analyzePosition(worker.asWorker(),"position startpos",["e2e4","d2d4"]);
        expect(result.bestMove).toBe("e2e4");
        expect(result.stable).toBe(false);
    });
    it("preserves promotion suffixes", async () => {
        const worker = new FakeWorker(); worker.respond = () => [info(8,1,"a7a8q"),info(8,2,"a7a8n"),"bestmove a7a8q"];
        expect((await analyzePosition(worker.asWorker(),"position fen",["a7a8q","a7a8n"])).bestMove).toBe("a7a8q");
    });
    it("returns no analysis for empty histories without starting the worker", async () => {
        const worker = new FakeWorker();
        expect(await EvaluateGame({worker:worker.asWorker(),history:[],setLoadingAnim:vi.fn(),onMoveChange:vi.fn()})).toBeNull();
        expect(worker.commands).toEqual([]);
    });
});

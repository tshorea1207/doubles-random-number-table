/**
 * 案A: ラウンド内の最適性の検証（調査用。本番コードは変更しない）
 *
 * 逐次決定法で生成したスケジュールのうち、不要な重複（D1×3 + D2×1、roundViolations）が
 * 残ったラウンドを取り出し、休憩者と履歴を固定したまま、その値が最小になる割り当てを
 * 分枝限定法で厳密に求めて、現在の結果との差（ギャップ）を集計する。
 *
 * 実行例:
 *   npx tsx scripts/d2RoundOptimality.ts
 *   npx tsx scripts/d2RoundOptimality.ts --courts 4 --players 20 --rounds 20 --seed 1 --samples 50
 */

import { parseArgs } from "node:util";
import { SequentialDecisionStrategy } from "../src/strategies/sequential-decision";
import {
  courtViolations,
  createRoundCostContext,
  roundViolations,
  type RoundCostContext,
} from "../src/strategies/sequential-decision/sequentialUtils";
import { initializeCountMatrix, updateCountMatrices } from "../src/utils/evaluation";
import { mulberry32 } from "../src/matchtest/run";
import type { Round } from "../src/types/schedule";

type Court = [number, number, number, number];

const { values } = parseArgs({
  options: {
    courts: { type: "string" },
    players: { type: "string" },
    rounds: { type: "string" },
    seed: { type: "string" },
    samples: { type: "string" },
  },
});
const courts = Number(values.courts ?? 4);
const players = Number(values.players ?? 20);
const roundsCount = Number(values.rounds ?? 20);
const seed0 = Number(values.seed ?? 1);
const samples = Number(values.samples ?? 50);

/** 4人の3通りのペアリングのうち、不要な重複が最小の値 */
function quartetCost(q: number[], ctx: RoundCostContext): number {
  const [a, b, c, d] = q;
  return Math.min(
    courtViolations([a, b, c, d], ctx),
    courtViolations([a, c, b, d], ctx),
    courtViolations([a, d, b, c], ctx),
  );
}

/** 出場者を4人ずつのコートに分け、不要な重複の合計を最小化する（分枝限定法） */
function optimalRound(playing: number[], ctx: RoundCostContext, upper: number): { cost: number; nodes: number } {
  let best = upper;
  let nodes = 0;
  const memo = new Map<string, number>();
  const cost4 = (q: number[]): number => {
    const key = q.join(",");
    let v = memo.get(key);
    if (v === undefined) {
      v = quartetCost(q, ctx);
      memo.set(key, v);
    }
    return v;
  };

  const rec = (rest: number[], partial: number) => {
    nodes++;
    if (partial >= best) return;
    if (rest.length === 0) {
      best = partial;
      return;
    }
    const [first, ...others] = rest; // rest は昇順
    const m = others.length;
    for (let i = 0; i < m - 2; i++) {
      for (let j = i + 1; j < m - 1; j++) {
        for (let k = j + 1; k < m; k++) {
          const q = [first, others[i], others[j], others[k]];
          const c = cost4(q);
          if (partial + c >= best) continue;
          rec(
            others.filter((_, idx) => idx !== i && idx !== j && idx !== k),
            partial + c,
          );
          if (best === 0) return;
        }
      }
    }
  };
  rec(playing.slice().sort((a, b) => a - b), 0);
  return { cost: best, nodes };
}

function roundToCourts(round: Round): Court[] {
  return round.matches.map((m) => [m.pairA.player1, m.pairA.player2, m.pairB.player1, m.pairB.player2]);
}

interface Sample {
  seed: number;
  round: number;
  current: number;
  optimal: number;
}

const strategy = new SequentialDecisionStrategy();
const originalRandom = Math.random;
const results: Sample[] = [];
const t0 = performance.now();

try {
  for (let seed = seed0; results.length < samples; seed++) {
    Math.random = mulberry32(seed);
    const schedule = strategy.generateSchedule({
      courtsCount: courts,
      playersCount: players,
      roundsCount,
      weights: { w1: 1, w2: 0.5, w3: 2 },
      fixedPairs: [],
    });
    Math.random = originalRandom;

    const ph = initializeCountMatrix(players);
    const oh = initializeCountMatrix(players);
    for (const round of schedule.rounds) {
      const playing = round.matches.flatMap((m) => [m.pairA.player1, m.pairA.player2, m.pairB.player1, m.pairB.player2]);
      const ctx = createRoundCostContext(ph, oh, playing);
      const current = roundViolations(roundToCourts(round), ctx);
      if (current > 0 && results.length < samples) {
        const { cost } = optimalRound(playing, ctx, current);
        results.push({ seed, round: round.roundNumber, current, optimal: cost });
        process.stderr.write(`\r${results.length}/${samples}`);
      }
      updateCountMatrices(round, ph, oh);
    }
  }
} finally {
  Math.random = originalRandom;
}
process.stderr.write("\n");

const gaps = results.map((s) => s.current - s.optimal);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const curSum = sum(results.map((s) => s.current));
const optSum = sum(results.map((s) => s.optimal));

const out: string[] = [];
out.push(`条件: ${courts}面${players}人${roundsCount}R、seed ${seed0}〜、対象 ${results.length} ラウンド（不要な重複 > 0 のラウンド）`);
out.push(`経過時間: ${((performance.now() - t0) / 1000).toFixed(1)} 秒`);
out.push("");
out.push(`不要な重複（D1×3 + D2×1）の平均: 現在 ${(curSum / results.length).toFixed(2)} / 最適 ${(optSum / results.length).toFixed(2)}`);
out.push(`ギャップ: 平均 ${(sum(gaps) / results.length).toFixed(2)}、最大 ${Math.max(...gaps)}、0 の割合 ${((gaps.filter((g) => g === 0).length / results.length) * 100).toFixed(0)}%`);
out.push(`削減できる割合（合計）: ${(((curSum - optSum) / curSum) * 100).toFixed(1)}%`);
out.push("");
out.push("ラウンド番号別（件数 / 現在の平均 / 最適の平均）:");
const byRound = new Map<number, Sample[]>();
for (const s of results) byRound.set(s.round, [...(byRound.get(s.round) ?? []), s]);
for (const r of [...byRound.keys()].sort((a, b) => a - b)) {
  const ss = byRound.get(r)!;
  out.push(
    `  R${String(r).padStart(2)}: ${String(ss.length).padStart(3)} / ${(sum(ss.map((s) => s.current)) / ss.length).toFixed(2)} / ${(sum(ss.map((s) => s.optimal)) / ss.length).toFixed(2)}`,
  );
}
console.log(out.join("\n"));

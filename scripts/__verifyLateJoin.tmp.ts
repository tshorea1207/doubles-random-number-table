/**
 * 一時検証スクリプト（途中参戦者の休憩公平性）
 * 検証後に削除する
 */

import { describe, it } from "vitest";
import { SequentialDecisionStrategy } from "../src/strategies/sequential-decision";
import type { Round } from "../src/types/schedule";

const WEIGHTS = { w1: 1.0, w2: 0.5, w3: 2.0 };
const RUNS = 200;

const noopCallbacks = { onProgress: () => {}, onRoundComplete: () => {} };

function countRests(rounds: Round[], player: number): number {
  return rounds.filter((r) => r.restingPlayers.includes(player)).length;
}

function participated(round: Round, player: number): boolean {
  if (round.restingPlayers.includes(player)) return true;
  return round.matches.some(
    (m) =>
      m.pairA.player1 === player ||
      m.pairA.player2 === player ||
      m.pairB.player1 === player ||
      m.pairB.player2 === player
  );
}

describe("途中参戦者の休憩公平性", () => {
  it("10人4R消化 → 11人目が参戦 → 残り6Rの休憩分布", async () => {
    const strategy = new SequentialDecisionStrategy();

    // 11人 / 2コート → 毎ラウンド3人休憩。残り6R × 3枠 = 18枠を11人で分配
    // 期待値: 18/11 = 1.64 回/人
    const newcomerRests: number[] = [];
    const allPlayerRests: number[][] = [];

    for (let run = 0; run < RUNS; run++) {
      // Step 1: 10人 / 2コート / 10R で生成
      const base = await strategy.generateScheduleAsync(
        { courtsCount: 2, playersCount: 10, roundsCount: 10, weights: WEIGHTS, fixedPairs: [] },
        noopCallbacks
      );

      // Step 2: R1-R4 を消化済みとして、11人目を追加して残り6Rを再生成
      const regenerated = await strategy.generateRemainingScheduleAsync(
        {
          courtsCount: 2,
          completedRounds: base.rounds.slice(0, 4),
          activePlayers: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
          remainingRoundsCount: 6,
          weights: WEIGHTS,
          fixedPairs: [],
        },
        noopCallbacks
      );

      const remaining = regenerated.rounds.filter((r) => r.roundNumber >= 5);

      // 健全性チェック
      if (remaining.length !== 6) throw new Error(`残りラウンド数が不正: ${remaining.length}`);
      for (const r of remaining) {
        if (r.restingPlayers.length !== 3) {
          throw new Error(`R${r.roundNumber} の休憩者数が不正: ${r.restingPlayers.length}`);
        }
        for (let p = 1; p <= 11; p++) {
          if (!participated(r, p)) throw new Error(`R${r.roundNumber} にプレイヤー${p}が不在`);
        }
      }

      newcomerRests.push(countRests(remaining, 11));
      allPlayerRests.push(
        Array.from({ length: 11 }, (_, i) => countRests(remaining, i + 1))
      );
    }

    // 集計
    const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const newcomerAvg = avg(newcomerRests);
    const existingAvg = avg(allPlayerRests.flatMap((rests) => rests.slice(0, 10)));

    const dist = new Map<number, number>();
    for (const n of newcomerRests) dist.set(n, (dist.get(n) ?? 0) + 1);

    console.log("\n━━━ 途中参戦者（プレイヤー11）の休憩回数 / 残り6ラウンド ━━━");
    console.log(`  試行回数:                 ${RUNS}`);
    console.log(`  理論上の公平値:           ${(18 / 11).toFixed(2)} 回`);
    console.log(`  新規参戦者(P11) 平均:     ${newcomerAvg.toFixed(2)} 回`);
    console.log(`  既存メンバー(P1-10) 平均: ${existingAvg.toFixed(2)} 回`);
    console.log(`  P11 の最小/最大:          ${Math.min(...newcomerRests)} / ${Math.max(...newcomerRests)} 回`);
    console.log("  P11 の休憩回数の分布:");
    for (const n of [...dist.keys()].sort((a, b) => a - b)) {
      const count = dist.get(n)!;
      const bar = "#".repeat(Math.round((count / RUNS) * 50));
      console.log(`    ${n}回: ${String(count).padStart(4)} (${((count / RUNS) * 100).toFixed(1).padStart(5)}%) ${bar}`);
    }
    console.log("");
  }, 600000);
});

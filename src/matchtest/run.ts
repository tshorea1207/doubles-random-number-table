/**
 * マッチングテストの実行（本番と同じ生成ロジックを複数回実行して分析する）
 */

import { SequentialDecisionStrategy } from "../strategies/sequential-decision";
import { analyzeSchedule } from "./analyze";
import { aggregateRuns } from "./aggregate";
import type { DissatisfactionWeights, MatchTestConfig, MatchTestReport, RunResult } from "./types";

/** 再現性確保用の 32bit PRNG */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface RunOptions {
  courts: number;
  players: number;
  rounds: number;
  runs: number;
  seed: number | null;
  label: string;
  scheduleWeights: { w1: number; w2: number; w3: number };
  dissatisfactionWeights: DissatisfactionWeights;
  onRunComplete?: (run: RunResult) => void;
}

export function runMatchTest(opts: RunOptions): MatchTestReport {
  const strategy = new SequentialDecisionStrategy();
  const config: MatchTestConfig = {
    courts: opts.courts,
    players: opts.players,
    rounds: opts.rounds,
    runs: opts.runs,
    seed: opts.seed,
    label: opts.label,
    strategy: strategy.meta.id,
    scheduleWeights: opts.scheduleWeights,
    dissatisfactionWeights: opts.dissatisfactionWeights,
    createdAt: new Date().toISOString(),
  };

  const originalRandom = Math.random;
  const runs: RunResult[] = [];
  try {
    for (let i = 1; i <= opts.runs; i++) {
      const seed = opts.seed === null ? null : opts.seed + i - 1;
      if (seed !== null) Math.random = mulberry32(seed);

      const t0 = performance.now();
      const schedule = strategy.generateSchedule({
        courtsCount: opts.courts,
        playersCount: opts.players,
        roundsCount: opts.rounds,
        weights: opts.scheduleWeights,
        fixedPairs: [],
      });
      const elapsedMs = performance.now() - t0;

      const analysis = analyzeSchedule(schedule, opts.dissatisfactionWeights);
      const run: RunResult = { index: i, seed, elapsedMs, schedule, ...analysis };
      runs.push(run);
      opts.onRunComplete?.(run);
    }
  } finally {
    Math.random = originalRandom;
  }

  return {
    version: 1,
    config,
    aggregate: aggregateRuns(runs, opts.players, opts.rounds),
    runs,
  };
}

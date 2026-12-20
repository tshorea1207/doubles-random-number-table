/**
 * 複数 run の結果を集計する（純粋関数）
 */

import {
  EVENT_TYPES,
  type AggregateResult,
  type EventType,
  type RunMetrics,
  type RunResult,
  type StatSummary,
} from "./types";

export interface MetricDef {
  key: string;
  label: string;
  get: (m: RunMetrics, run: RunResult) => number;
  /** 表示形式 */
  kind: "num" | "pct" | "int" | "ms";
  /** 小さいほど良いか（カバレッジは大きいほど良い） */
  lowerIsBetter: boolean;
}

export const METRIC_DEFS: MetricDef[] = [
  { key: "avgScore", label: "平均不満指数", get: (m) => m.avgScore, kind: "num", lowerIsBetter: true },
  { key: "maxScore", label: "最大不満指数", get: (m) => m.maxScore, kind: "num", lowerIsBetter: true },
  { key: "gini", label: "不満のGini係数", get: (m) => m.gini, kind: "num", lowerIsBetter: true },
  { key: "pairStdDev", label: "pairStdDev", get: (m) => m.evaluation.pairStdDev, kind: "num", lowerIsBetter: true },
  { key: "oppoStdDev", label: "oppoStdDev", get: (m) => m.evaluation.oppoStdDev, kind: "num", lowerIsBetter: true },
  { key: "restStdDev", label: "restStdDev", get: (m) => m.evaluation.restStdDev, kind: "num", lowerIsBetter: true },
  { key: "totalScore", label: "totalScore", get: (m) => m.evaluation.totalScore, kind: "num", lowerIsBetter: true },
  { key: "coveragePair", label: "ペアカバー率", get: (m) => m.coverage.pair, kind: "pct", lowerIsBetter: false },
  { key: "coverageOppo", label: "対戦カバー率", get: (m) => m.coverage.oppo, kind: "pct", lowerIsBetter: false },
  { key: "coverageCourt", label: "同コートカバー率", get: (m) => m.coverage.court, kind: "pct", lowerIsBetter: false },
  { key: "maxPairCount", label: "同一ペア最大回数", get: (m) => m.maxPairCount, kind: "int", lowerIsBetter: true },
  { key: "maxOppoCount", label: "同一対戦最大回数", get: (m) => m.maxOppoCount, kind: "int", lowerIsBetter: true },
  { key: "restRange", label: "休憩回数の差(max-min)", get: (m) => m.restRange, kind: "int", lowerIsBetter: true },
  { key: "gamesRange", label: "試合数の差(max-min)", get: (m) => m.gamesRange, kind: "int", lowerIsBetter: true },
  { key: "d2Avoidable", label: "D2a 避けられる余地あり", get: (m) => m.d2Breakdown?.avoidable ?? 0, kind: "int", lowerIsBetter: true },
  { key: "d2OneLeft", label: "D2 未対戦の出場者1人", get: (m) => m.d2Breakdown?.oneLeft ?? 0, kind: "int", lowerIsBetter: true },
  { key: "d2Unavoidable", label: "D2 避けられない", get: (m) => m.d2Breakdown?.unavoidable ?? 0, kind: "int", lowerIsBetter: true },
  { key: "elapsedMs", label: "生成時間", get: (_m, r) => r.elapsedMs, kind: "ms", lowerIsBetter: true },
];

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function summarize(values: number[]): StatSummary {
  if (values.length === 0) return { mean: 0, min: 0, max: 0, p50: 0, p90: 0 };
  const sorted = values.slice().sort((a, b) => a - b);
  return {
    mean: values.reduce((s, v) => s + v, 0) / values.length,
    min: sorted[0],
    max: sorted[sorted.length - 1],
    p50: quantile(sorted, 0.5),
    p90: quantile(sorted, 0.9),
  };
}

export function aggregateRuns(runs: RunResult[], playersCount: number, roundsCount: number): AggregateResult {
  const metrics: Record<string, StatSummary> = {};
  for (const def of METRIC_DEFS) {
    metrics[def.key] = summarize(runs.map((r) => def.get(r.metrics, r)));
  }

  const eventCounts = Object.fromEntries(
    EVENT_TYPES.map((t) => [t, summarize(runs.map((r) => r.metrics.eventCounts[t]))]),
  ) as Record<EventType, StatSummary>;

  const playerScore = summarize(runs.flatMap((r) => r.players.map((p) => p.score)));

  const playerSums = Array(playersCount).fill(0);
  const roundSums = Array(roundsCount).fill(0);
  for (const run of runs) {
    for (const p of run.players) {
      playerSums[p.player - 1] += p.score;
      p.roundScores.forEach((s, i) => (roundSums[i] += s));
    }
  }
  const k = runs.length || 1;

  let bestRun = runs[0]?.index ?? 0;
  let worstRun = bestRun;
  let best = Infinity;
  let worst = -Infinity;
  for (const r of runs) {
    if (r.metrics.avgScore < best) {
      best = r.metrics.avgScore;
      bestRun = r.index;
    }
    if (r.metrics.avgScore > worst) {
      worst = r.metrics.avgScore;
      worstRun = r.index;
    }
  }

  return {
    metrics,
    eventCounts,
    playerScore,
    playerMeanScores: playerSums.map((s) => s / k),
    roundMeanScores: roundSums.map((s) => s / k),
    bestRun,
    worstRun,
  };
}

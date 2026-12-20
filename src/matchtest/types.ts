/**
 * マッチングテスト（不満指数による精度評価）の型定義
 *
 * CLI（scripts/matchtest.ts）と GUI（matchtest.html）で共有する。
 * report.json はこの MatchTestReport 型のシリアライズ結果。
 */

import type { Evaluation, Schedule } from "../types/schedule";

/** 不満イベント種別 */
export type EventType = "D1" | "D2" | "D3" | "D4" | "D5" | "D6" | "D7" | "D8" | "D9";

export const EVENT_TYPES: EventType[] = ["D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8", "D9"];

export interface EventDef {
  name: string;
  description: string;
  defaultWeight: number;
}

/**
 * 不満イベントの定義
 * 判定は「そのラウンド開始前までの累積」に対して行う。
 * イベントは不満を感じる参加者本人に計上する（2人に関わる事象は両者に1件ずつ）。
 */
export const EVENT_DEFS: Record<EventType, EventDef> = {
  D1: {
    name: "重複ペア",
    description: "未ペアの参加者が残っているのに、既にペアを組んだ相手と再ペア",
    defaultWeight: 3,
  },
  D2: {
    name: "重複対戦",
    description: "未対戦の参加者が残っているのに、既に対戦した相手と再対戦（相手1人ごと）",
    defaultWeight: 1,
  },
  D3: {
    name: "連続同コート",
    description: "前ラウンドと同じコートだった人と今ラウンドも同じコート（同席者1人ごと。D4〜D6はこれに加算）",
    defaultWeight: 1,
  },
  D4: {
    name: "連続ペア",
    description: "前ラウンドと同じパートナー",
    defaultWeight: 5,
  },
  D5: {
    name: "前R対戦→今Rペア",
    description: "前ラウンドの対戦相手が今ラウンドのパートナー",
    defaultWeight: 1,
  },
  D6: {
    name: "前Rペア→今R対戦",
    description: "前ラウンドのパートナーが今ラウンドの対戦相手",
    defaultWeight: 1,
  },
  D7: {
    name: "同一4人組の再現",
    description: "過去と全く同じ4人が同じコートに揃った",
    defaultWeight: 3,
  },
  D8: {
    name: "不公平休憩",
    description: "休憩過不足（参加ラウンドで正規化）がより小さい人が試合しているのに休憩",
    defaultWeight: 3,
  },
  D9: {
    name: "連続休憩",
    description: "前ラウンドに続けて休憩",
    defaultWeight: 4,
  },
};

export type DissatisfactionWeights = Record<EventType, number>;

export const DISSATISFACTION_WEIGHTS: DissatisfactionWeights = Object.fromEntries(
  EVENT_TYPES.map((t) => [t, EVENT_DEFS[t].defaultWeight]),
) as DissatisfactionWeights;

export type EventCounts = Record<EventType, number>;

export function emptyEventCounts(): EventCounts {
  return Object.fromEntries(EVENT_TYPES.map((t) => [t, 0])) as EventCounts;
}

/** 1件の不満イベント */
export interface DissatisfactionEvent {
  round: number; // 1始まり
  player: number; // 不満を感じる参加者
  type: EventType;
  others: number[]; // 関係する相手
  weight: number; // 不満指数への加算値
}

/** 1 run 内の参加者ごとの結果 */
export interface PlayerResult {
  player: number;
  score: number; // 不満指数（Σ weight）
  counts: EventCounts; // 種別ごとのイベント件数
  games: number;
  rests: number;
  roundScores: number[]; // index = round - 1
}

/** 1 run のスケジュール全体の指標 */
export interface RunMetrics {
  evaluation: Evaluation;
  coverage: { pair: number; oppo: number; court: number }; // 0..1
  coverageUpper: { pair: number; oppo: number; court: number }; // ラウンド数から見た達成可能上限
  maxPairCount: number;
  maxOppoCount: number;
  restRange: number; // 休憩回数の max - min
  gamesRange: number; // 試合数の max - min
  avgScore: number;
  maxScore: number;
  minScore: number;
  gini: number;
  worstPlayer: number;
  totalDissatisfaction: number;
  eventCounts: EventCounts;
  /**
   * D2 の内訳（発生時点で、本人から見た「出場中の未対戦者」の数で分類。パートナーは除く）
   * - unavoidable: 0人（未対戦者が全員休憩中、または自分のパートナーだけ）
   * - oneLeft: 1人（対戦相手は2人なので、少なくとも片方は既対戦になる）
   * - avoidable: 2人以上（D2a。本人だけを見れば避けられる余地がある）
   * 古い report.json には存在しない。
   */
  d2Breakdown?: D2Breakdown;
}

export interface D2Breakdown {
  unavoidable: number;
  oneLeft: number;
  avoidable: number;
}

export interface RunResult {
  index: number; // 1始まり
  seed: number | null;
  elapsedMs: number;
  schedule: Schedule;
  events: DissatisfactionEvent[];
  players: PlayerResult[];
  metrics: RunMetrics;
}

export interface MatchTestConfig {
  courts: number;
  players: number;
  rounds: number;
  runs: number;
  seed: number | null;
  label: string;
  strategy: string;
  scheduleWeights: { w1: number; w2: number; w3: number };
  dissatisfactionWeights: DissatisfactionWeights;
  createdAt: string; // ISO
}

export interface StatSummary {
  mean: number;
  min: number;
  max: number;
  p50: number;
  p90: number;
}

export interface AggregateResult {
  /** run ごとの指標値の統計（キーは METRIC_KEYS 参照） */
  metrics: Record<string, StatSummary>;
  /** run ごとのイベント件数の統計 */
  eventCounts: Record<EventType, StatSummary>;
  /** 全 run の参加者不満指数をプールした分布 */
  playerScore: StatSummary;
  /** 参加者番号ごとの平均不満指数（index = player - 1） */
  playerMeanScores: number[];
  /** ラウンドごとの平均不満（全参加者合計の run 平均、index = round - 1） */
  roundMeanScores: number[];
  bestRun: number; // avgScore 最小の run index
  worstRun: number; // avgScore 最大の run index
}

export interface MatchTestReport {
  version: 1;
  config: MatchTestConfig;
  aggregate: AggregateResult;
  runs: RunResult[];
}

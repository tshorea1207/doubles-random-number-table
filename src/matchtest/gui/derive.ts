/**
 * GUI 表示用の派生データ計算
 * view = 'all'（全 run の平均）または run 番号
 */

import { EVENT_DEFS, EVENT_TYPES, type DissatisfactionEvent, type EventType, type MatchTestReport, type RunResult } from "../types";

/** 9種のイベントを3グループに畳む（カテゴリ色は3色まで） */
export interface EventGroup {
  id: "repeat" | "streak" | "rest";
  name: string;
  types: EventType[];
  color: string;
}

export const EVENT_GROUPS: EventGroup[] = [
  { id: "repeat", name: "重複 (D1,D2,D7)", types: ["D1", "D2", "D7"], color: "#257de0" },
  { id: "streak", name: "連続 (D3〜D6)", types: ["D3", "D4", "D5", "D6"], color: "#f47230" },
  { id: "rest", name: "休憩 (D8,D9)", types: ["D8", "D9"], color: "#00b894" },
];

export const GROUP_OF: Record<EventType, number> = Object.fromEntries(
  EVENT_GROUPS.flatMap((g, i) => g.types.map((t) => [t, i])),
) as Record<EventType, number>;

/** 逐次（sequential）ブルー: 0 付近は面に溶ける */
export const SEQ_RAMP = ["#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#1757ac", "#0e3d7e"];

export function seqColor(v: number, max: number): string {
  if (v <= 0 || max <= 0) return "#f4f4f4";
  const i = Math.min(SEQ_RAMP.length - 1, Math.floor((v / max) * SEQ_RAMP.length));
  return SEQ_RAMP[i];
}

export function seqInk(v: number, max: number): string {
  if (v <= 0 || max <= 0) return "#666666";
  return (v / max) * SEQ_RAMP.length >= 3 ? "#ffffff" : "#191919";
}

export type View = "all" | number;

export interface PlayerRow {
  player: number;
  total: number;
  groups: number[]; // EVENT_GROUPS の順
  counts: Record<EventType, number>; // 件数（all のときは run 平均）
  games: number;
  rests: number;
}

export interface Derived {
  runs: RunResult[]; // 対象 run
  players: PlayerRow[]; // 参加者番号順
  roundTotals: number[]; // ラウンドごとの不満合計
  roundGroups: number[][]; // [round][group]
  heat: number[][]; // [round][playerIdx]
  heatMax: number;
  eventsByCell: Map<string, DissatisfactionEvent[]>; // `${round}-${player}`（単一 run のみ）
  eventCounts: Record<EventType, number>; // run 平均
  d2Avoidable: number | null; // D2a 件数の run 平均（古い report.json では null）
}

export function derive(report: MatchTestReport, view: View): Derived {
  const runs = view === "all" ? report.runs : report.runs.filter((r) => r.index === view);
  const k = runs.length || 1;
  const w = report.config.dissatisfactionWeights;
  const nP = report.config.players;
  const nR = report.config.rounds;

  const players: PlayerRow[] = Array.from({ length: nP }, (_, i) => ({
    player: i + 1,
    total: 0,
    groups: EVENT_GROUPS.map(() => 0),
    counts: Object.fromEntries(EVENT_TYPES.map((t) => [t, 0])) as Record<EventType, number>,
    games: 0,
    rests: 0,
  }));
  const heat = Array.from({ length: nR }, () => Array(nP).fill(0));
  const roundGroups = Array.from({ length: nR }, () => EVENT_GROUPS.map(() => 0));
  const eventCounts = Object.fromEntries(EVENT_TYPES.map((t) => [t, 0])) as Record<EventType, number>;
  const eventsByCell = new Map<string, DissatisfactionEvent[]>();

  for (const run of runs) {
    for (const p of run.players) {
      const row = players[p.player - 1];
      row.total += p.score / k;
      row.games += p.games / k;
      row.rests += p.rests / k;
      for (const t of EVENT_TYPES) {
        row.counts[t] += p.counts[t] / k;
        row.groups[GROUP_OF[t]] += (p.counts[t] * w[t]) / k;
      }
      p.roundScores.forEach((s, ri) => (heat[ri][p.player - 1] += s / k));
    }
    for (const e of run.events) {
      roundGroups[e.round - 1][GROUP_OF[e.type]] += e.weight / k;
      eventCounts[e.type] += 1 / k;
      if (view !== "all") {
        const key = `${e.round}-${e.player}`;
        const list = eventsByCell.get(key) ?? [];
        list.push(e);
        eventsByCell.set(key, list);
      }
    }
  }

  return {
    runs,
    players,
    roundTotals: roundGroups.map((g) => g.reduce((s, v) => s + v, 0)),
    roundGroups,
    heat,
    heatMax: Math.max(0, ...heat.flat()),
    eventsByCell,
    eventCounts,
    d2Avoidable: runs.every((r) => r.metrics.d2Breakdown)
      ? runs.reduce((s, r) => s + r.metrics.d2Breakdown!.avoidable, 0) / k
      : null,
  };
}

export function describeEvent(e: DissatisfactionEvent): string {
  const who = e.others.length > 0 ? ` 相手: ${e.others.join(",")}` : "";
  return `${e.type} ${EVENT_DEFS[e.type].name} (+${e.weight})${who}`;
}

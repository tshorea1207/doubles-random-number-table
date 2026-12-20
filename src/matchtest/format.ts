/**
 * テキスト出力の整形（summary.txt / events.tsv / players.tsv / schedules.txt）
 */

import type { Round } from "../types/schedule";
import { METRIC_DEFS, type MetricDef } from "./aggregate";
import { EVENT_DEFS, EVENT_TYPES, type MatchTestReport, type StatSummary } from "./types";

/** 全角文字を幅2として数える */
function displayWidth(s: string): number {
  let w = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    w += c > 0xff && !(c >= 0xff61 && c <= 0xff9f) ? 2 : 1;
  }
  return w;
}

function padEnd(s: string, width: number): string {
  return s + " ".repeat(Math.max(0, width - displayWidth(s)));
}

function padStart(s: string, width: number): string {
  return " ".repeat(Math.max(0, width - displayWidth(s))) + s;
}

export function formatValue(v: number, kind: MetricDef["kind"]): string {
  switch (kind) {
    case "pct":
      return `${(v * 100).toFixed(1)}%`;
    case "int":
      return Number.isInteger(v) ? String(v) : v.toFixed(2);
    case "ms":
      return `${v.toFixed(1)}ms`;
    default:
      return v.toFixed(3);
  }
}

function statRow(label: string, s: StatSummary, kind: MetricDef["kind"], labelWidth: number): string {
  const cols = [s.mean, s.min, s.p50, s.p90, s.max].map((v) => padStart(formatValue(v, kind), 10));
  return `  ${padEnd(label, labelWidth)}${cols.join("")}`;
}

export function formatRound(round: Round): string {
  const courts = round.matches
    .map((m) => `[${m.pairA.player1},${m.pairA.player2} : ${m.pairB.player1},${m.pairB.player2}]`)
    .join(" ");
  const rest = round.restingPlayers.length > 0 ? `  rest: ${round.restingPlayers.join(",")}` : "";
  return `R${String(round.roundNumber).padStart(2)}: ${courts}${rest}`;
}

export function formatSummary(report: MatchTestReport, dir?: string): string {
  const { config, aggregate, runs } = report;
  const SEP = "=".repeat(78);
  const L = 26;
  const head = `  ${padEnd("", L)}${["mean", "min", "p50", "p90", "max"].map((h) => padStart(h, 10)).join("")}`;
  const out: string[] = [];

  out.push(SEP);
  out.push(`マッチングテスト: ${config.label}`);
  out.push(SEP);
  out.push(
    `設定      : コート${config.courts} / 人数${config.players} / ラウンド${config.rounds} / runs ${config.runs} / seed ${config.seed ?? "なし"}`,
  );
  out.push(`ストラテジ: ${config.strategy}  重み w1=${config.scheduleWeights.w1} w2=${config.scheduleWeights.w2} w3=${config.scheduleWeights.w3}`);
  out.push(`生成日時  : ${config.createdAt}`);
  if (dir) out.push(`ログ      : ${dir}`);
  out.push("");

  out.push("[指標] run ごとの値の分布");
  out.push(head);
  for (const def of METRIC_DEFS) {
    out.push(statRow(def.label, aggregate.metrics[def.key], def.kind, L));
  }
  out.push(statRow("参加者ごとの不満指数(全run)", aggregate.playerScore, "num", L));
  out.push("");

  out.push("[不満イベント] run あたり件数の分布  (重み)");
  out.push(head);
  for (const t of EVENT_TYPES) {
    const w = config.dissatisfactionWeights[t];
    out.push(statRow(`${t} ${EVENT_DEFS[t].name} (${w})`, aggregate.eventCounts[t], "int", L));
  }
  out.push("");

  out.push("[ラウンド別] 全参加者の不満合計(run平均)");
  const maxRound = Math.max(...aggregate.roundMeanScores, 1);
  aggregate.roundMeanScores.forEach((v, i) => {
    const bar = "#".repeat(Math.round((v / maxRound) * 40));
    out.push(`  R${String(i + 1).padStart(2)} ${padStart(v.toFixed(2), 8)} ${bar}`);
  });
  out.push("");

  out.push("[参加者別] 平均不満指数 上位10");
  aggregate.playerMeanScores
    .map((s, i) => ({ player: i + 1, s }))
    .sort((a, b) => b.s - a.s)
    .slice(0, 10)
    .forEach(({ player, s }) => out.push(`  P${String(player).padStart(2)} ${s.toFixed(2)}`));
  out.push("");

  out.push("[run 一覧]");
  out.push(
    `  ${padStart("run", 4)}${padStart("avg", 8)}${padStart("max", 6)}${padStart("gini", 7)}${padStart("total", 8)}  ${EVENT_TYPES.map((t) => padStart(t, 4)).join("")}${padStart("D2a", 5)}`,
  );
  for (const r of runs) {
    const m = r.metrics;
    const mark = r.index === aggregate.worstRun ? " <worst" : r.index === aggregate.bestRun ? " <best" : "";
    out.push(
      `  ${padStart(String(r.index), 4)}${padStart(m.avgScore.toFixed(2), 8)}${padStart(String(m.maxScore), 6)}${padStart(m.gini.toFixed(3), 7)}${padStart(m.evaluation.totalScore.toFixed(2), 8)}  ${EVENT_TYPES.map((t) => padStart(String(m.eventCounts[t]), 4)).join("")}${padStart(String(m.d2Breakdown?.avoidable ?? "-"), 5)}${mark}`,
    );
  }
  out.push("");

  out.push("[指標の定義]");
  for (const t of EVENT_TYPES) out.push(`  ${t} ${EVENT_DEFS[t].name}: ${EVENT_DEFS[t].description}`);
  out.push("  D2a: D2 のうち、発生時点で出場中の未対戦者（パートナーを除く）が2人以上いたもの（補助指標）");
  out.push("");

  return out.join("\n");
}

export function formatEventsTsv(report: MatchTestReport): string {
  const lines = ["run\tround\tplayer\ttype\tname\tweight\tothers"];
  for (const r of report.runs) {
    for (const e of r.events) {
      lines.push([r.index, e.round, e.player, e.type, EVENT_DEFS[e.type].name, e.weight, e.others.join(",")].join("\t"));
    }
  }
  return lines.join("\n") + "\n";
}

export function formatPlayersTsv(report: MatchTestReport): string {
  const lines = [["run", "player", "score", "games", "rests", ...EVENT_TYPES].join("\t")];
  for (const r of report.runs) {
    for (const p of r.players) {
      lines.push([r.index, p.player, p.score, p.games, p.rests, ...EVENT_TYPES.map((t) => p.counts[t])].join("\t"));
    }
  }
  return lines.join("\n") + "\n";
}

export function formatSchedules(report: MatchTestReport): string {
  const out: string[] = [];
  for (const r of report.runs) {
    const m = r.metrics;
    out.push(`# run ${r.index}  seed=${r.seed ?? "-"}  avg=${m.avgScore.toFixed(2)}  max=${m.maxScore}(P${m.worstPlayer})  totalScore=${m.evaluation.totalScore.toFixed(3)}`);
    for (const round of r.schedule.rounds) out.push(formatRound(round));
    out.push("");
  }
  return out.join("\n");
}

/**
 * マッチングテスト CLI
 *
 * 本番と同じ生成ロジックで複数回スケジュールを生成し、参加者の不満指数などの指標をログに残す。
 *
 * 実行例:
 *   npm run matchtest
 *   npm run matchtest -- --courts 4 --players 20 --rounds 20 --runs 30 --seed 1 --label baseline
 *   npm run matchtest -- --dweights '{"D4":10}'
 *
 * 出力: matchtest-logs/<日時>_<label>_c4p20r20n20/
 *   summary.txt    人が読むレポート（標準出力にも表示）
 *   report.json    全データ（GUI: npm run matchtest:gui で可視化）
 *   events.tsv     1行1不満イベント（grep / awk 向け）
 *   players.tsv    run × 参加者ごとの不満指数と内訳
 *   schedules.txt  各 run の対戦表
 * matchtest-logs/latest.txt に最新ディレクトリ名を記録する。
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { runMatchTest } from "../src/matchtest/run";
import { formatEventsTsv, formatPlayersTsv, formatSchedules, formatSummary } from "../src/matchtest/format";
import { DISSATISFACTION_WEIGHTS, EVENT_TYPES, type DissatisfactionWeights } from "../src/matchtest/types";

const HELP = `使い方: npm run matchtest -- [options]

  --courts <n>      コート数            (既定 4)
  --players <n>     参加人数            (既定 20)
  --rounds <n>      ラウンド数          (既定 20)
  --runs <n>        生成回数            (既定 20)
  --seed <n>        乱数シード。指定すると run i は seed+i-1 で再現可能
  --label <s>       ログ名に付けるラベル (既定 run)
  --w1/--w2/--w3    生成ロジックの評価重み (既定 1.0 / 0.5 2.0)
  --dweights <json> 不満イベントの重み上書き 例: '{"D4":10,"D9":0}'
  --out <dir>       出力先ルート        (既定 matchtest-logs)
  --quiet           summary を標準出力に出さない
  -h, --help        このヘルプ
`;

function toInt(name: string, v: string | undefined, def: number): number {
  if (v === undefined) return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new Error(`--${name} は0以上の整数を指定してください: ${v}`);
  return n;
}

function toNum(name: string, v: string | undefined, def: number): number {
  if (v === undefined) return def;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`--${name} は数値を指定してください: ${v}`);
  return n;
}

function timestamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function main(): void {
  const { values } = parseArgs({
    options: {
      courts: { type: "string" },
      players: { type: "string" },
      rounds: { type: "string" },
      runs: { type: "string" },
      seed: { type: "string" },
      label: { type: "string" },
      w1: { type: "string" },
      w2: { type: "string" },
      w3: { type: "string" },
      dweights: { type: "string" },
      out: { type: "string" },
      quiet: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });

  if (values.help) {
    process.stdout.write(HELP);
    return;
  }

  const courts = toInt("courts", values.courts, 4);
  const players = toInt("players", values.players, 20);
  const rounds = toInt("rounds", values.rounds, 20);
  const runs = toInt("runs", values.runs, 20);
  const seed = values.seed === undefined ? null : toInt("seed", values.seed, 0);
  const label = (values.label ?? "run").replace(/[^\w.-]/g, "_");

  if (courts < 1) throw new Error("--courts は1以上を指定してください");
  if (players < courts * 4) throw new Error(`--players はコート数×4 (${courts * 4}) 以上を指定してください`);
  if (rounds < 1 || runs < 1) throw new Error("--rounds と --runs は1以上を指定してください");

  const dissatisfactionWeights: DissatisfactionWeights = { ...DISSATISFACTION_WEIGHTS };
  if (values.dweights) {
    const parsed = JSON.parse(values.dweights) as Record<string, unknown>;
    for (const [k, v] of Object.entries(parsed)) {
      if (!(EVENT_TYPES as string[]).includes(k) || typeof v !== "number") {
        throw new Error(`--dweights の指定が不正です: ${k}=${String(v)}（キーは ${EVENT_TYPES.join(",")}、値は数値）`);
      }
      dissatisfactionWeights[k as keyof DissatisfactionWeights] = v;
    }
  }

  const outRoot = resolve(values.out ?? "matchtest-logs");
  const dirName = `${timestamp(new Date())}_${label}_c${courts}p${players}r${rounds}n${runs}`;
  const dir = join(outRoot, dirName);

  const report = runMatchTest({
    courts,
    players,
    rounds,
    runs,
    seed,
    label,
    scheduleWeights: {
      w1: toNum("w1", values.w1, 1.0),
      w2: toNum("w2", values.w2, 0.5),
      w3: toNum("w3", values.w3, 2.0),
    },
    dissatisfactionWeights,
    onRunComplete: (r) => process.stderr.write(`\r生成中 ${r.index}/${runs}`),
  });
  process.stderr.write("\n");

  mkdirSync(dir, { recursive: true });
  const summary = formatSummary(report, dir);
  writeFileSync(join(dir, "summary.txt"), summary);
  writeFileSync(join(dir, "report.json"), JSON.stringify(report));
  writeFileSync(join(dir, "events.tsv"), formatEventsTsv(report));
  writeFileSync(join(dir, "players.tsv"), formatPlayersTsv(report));
  writeFileSync(join(dir, "schedules.txt"), formatSchedules(report));
  writeFileSync(join(outRoot, "latest.txt"), dirName + "\n");

  if (!values.quiet) process.stdout.write(summary + "\n");
  process.stderr.write(`ログ出力: ${dir}\n`);
}

try {
  main();
} catch (e) {
  process.stderr.write(`エラー: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
}

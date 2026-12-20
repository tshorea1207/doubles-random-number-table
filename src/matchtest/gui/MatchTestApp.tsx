/**
 * マッチングテスト結果ビューア
 * CLI（npm run matchtest）が出力した report.json を可視化する。
 */

import { Fragment, useCallback, useEffect, useMemo, useState, type ChangeEvent } from "react";
import {
  Alert,
  Box,
  Button,
  Container,
  FormControl,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tooltip,
  Typography,
} from "@mui/material";
import { PlayerStatsTable } from "../../components/PlayerStatsTable";
import { METRIC_DEFS } from "../aggregate";
import { formatValue } from "../format";
import { EVENT_DEFS, EVENT_TYPES, type MatchTestReport, type RunResult, type StatSummary } from "../types";
import { Heatmap, Legend, PlayerBarChart, RoundColumnChart } from "./charts";
import { EVENT_GROUPS, GROUP_OF, derive, describeEvent, seqColor, type View } from "./derive";

const API = `${import.meta.env.BASE_URL}__matchtest`;

function Section({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <Paper sx={{ p: 2 }}>
      <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
        {title}
      </Typography>
      {subtitle && (
        <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1 }}>
          {subtitle}
        </Typography>
      )}
      {children}
    </Paper>
  );
}

const KPI_KEYS = ["avgScore", "maxScore", "gini", "totalScore", "coveragePair", "coverageOppo"];

function KpiTiles({ report, view }: { report: MatchTestReport; view: View }) {
  const run = view === "all" ? null : report.runs.find((r) => r.index === view)!;
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: { xs: "repeat(2, 1fr)", md: "repeat(6, 1fr)" }, gap: 1.5 }}>
      {KPI_KEYS.map((key) => {
        const def = METRIC_DEFS.find((d) => d.key === key)!;
        const s: StatSummary = report.aggregate.metrics[key];
        const value = run ? def.get(run.metrics, run) : s.mean;
        return (
          <Paper key={key} sx={{ p: 1.5 }}>
            <Typography variant="caption" color="text.secondary">
              {def.label}
              {run ? "" : "（平均）"}
            </Typography>
            <Typography sx={{ fontSize: 26, fontWeight: 600, lineHeight: 1.2 }}>{formatValue(value, def.kind)}</Typography>
            <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: "tabular-nums" }}>
              全run: {formatValue(s.min, def.kind)} 〜 {formatValue(s.max, def.kind)}
            </Typography>
          </Paper>
        );
      })}
    </Box>
  );
}

function EventTable({
  report,
  counts,
  d2Avoidable,
}: {
  report: MatchTestReport;
  counts: Record<string, number>;
  d2Avoidable: number | null;
}) {
  const d2aRange = report.aggregate.metrics.d2Avoidable;
  const w = report.config.dissatisfactionWeights;
  const contrib = EVENT_TYPES.map((t) => counts[t] * w[t]);
  const max = Math.max(...contrib, 1);
  return (
    <TableContainer>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>ID</TableCell>
            <TableCell>不満イベント</TableCell>
            <TableCell align="right">重み</TableCell>
            <TableCell align="right">件数/run</TableCell>
            <TableCell align="right">全run 範囲</TableCell>
            <TableCell sx={{ width: "30%" }}>不満指数への寄与</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {EVENT_TYPES.map((t, i) => {
            const s = report.aggregate.eventCounts[t];
            return (
              <Fragment key={t}>
              <TableRow>
                <TableCell>{t}</TableCell>
                <TableCell>
                  <Tooltip title={EVENT_DEFS[t].description}>
                    <span>{EVENT_DEFS[t].name}</span>
                  </Tooltip>
                </TableCell>
                <TableCell align="right">{w[t]}</TableCell>
                <TableCell align="right" sx={{ fontVariantNumeric: "tabular-nums" }}>
                  {counts[t].toFixed(1)}
                </TableCell>
                <TableCell align="right" sx={{ fontVariantNumeric: "tabular-nums", color: "text.secondary" }}>
                  {s.min}〜{s.max}
                </TableCell>
                <TableCell>
                  <Stack direction="row" alignItems="center" spacing={1}>
                    <Box
                      sx={{
                        height: 10,
                        width: `${(contrib[i] / max) * 100}%`,
                        minWidth: contrib[i] > 0 ? 2 : 0,
                        bgcolor: EVENT_GROUPS[GROUP_OF[t]].color,
                        borderRadius: "0 4px 4px 0",
                      }}
                    />
                    <Typography variant="caption" sx={{ fontVariantNumeric: "tabular-nums" }}>
                      {contrib[i].toFixed(1)}
                    </Typography>
                  </Stack>
                </TableCell>
              </TableRow>
              {t === "D2" && d2Avoidable !== null && (
                <TableRow>
                  <TableCell />
                  <TableCell sx={{ color: "text.secondary", pl: 3 }}>
                    <Tooltip title="D2 のうち、発生時点で出場中の未対戦者（パートナーを除く）が2人以上いたもの。本人だけを見れば避けられる余地がある">
                      <span>うち D2a 避けられる余地あり</span>
                    </Tooltip>
                  </TableCell>
                  <TableCell />
                  <TableCell align="right" sx={{ fontVariantNumeric: "tabular-nums", color: "text.secondary" }}>
                    {d2Avoidable.toFixed(1)}
                  </TableCell>
                  <TableCell align="right" sx={{ fontVariantNumeric: "tabular-nums", color: "text.secondary" }}>
                    {d2aRange ? `${d2aRange.min}〜${d2aRange.max}` : ""}
                  </TableCell>
                  <TableCell />
                </TableRow>
              )}
              </Fragment>
            );
          })}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

function RunList({ report, view, onSelect }: { report: MatchTestReport; view: View; onSelect: (v: View) => void }) {
  return (
    <TableContainer sx={{ maxHeight: 360 }}>
      <Table size="small" stickyHeader>
        <TableHead>
          <TableRow>
            <TableCell>run</TableCell>
            <TableCell align="right">平均不満</TableCell>
            <TableCell align="right">最大</TableCell>
            <TableCell align="right">Gini</TableCell>
            <TableCell align="right">totalScore</TableCell>
            {EVENT_TYPES.map((t) => (
              <TableCell key={t} align="right">
                {t}
              </TableCell>
            ))}
            <TableCell align="right">D2a</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {report.runs.map((r) => (
            <TableRow key={r.index} hover selected={view === r.index} onClick={() => onSelect(r.index)} sx={{ cursor: "pointer" }}>
              <TableCell>
                {r.index}
                {r.index === report.aggregate.worstRun && " (最悪)"}
                {r.index === report.aggregate.bestRun && " (最良)"}
              </TableCell>
              <TableCell align="right">{r.metrics.avgScore.toFixed(2)}</TableCell>
              <TableCell align="right">
                {r.metrics.maxScore} (P{r.metrics.worstPlayer})
              </TableCell>
              <TableCell align="right">{r.metrics.gini.toFixed(3)}</TableCell>
              <TableCell align="right">{r.metrics.evaluation.totalScore.toFixed(3)}</TableCell>
              {EVENT_TYPES.map((t) => (
                <TableCell key={t} align="right">
                  {r.metrics.eventCounts[t]}
                </TableCell>
              ))}
              <TableCell align="right">{r.metrics.d2Breakdown?.avoidable ?? "-"}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

/** 単一 run の対戦表。コートごとに不満合計で色付けし、ホバーでイベントを表示 */
function RunSchedule({ run }: { run: RunResult }) {
  const byRoundPlayer = new Map<string, number>();
  const eventsByRoundPlayer = new Map<string, string[]>();
  for (const e of run.events) {
    const key = `${e.round}-${e.player}`;
    byRoundPlayer.set(key, (byRoundPlayer.get(key) ?? 0) + e.weight);
    const list = eventsByRoundPlayer.get(key) ?? [];
    list.push(describeEvent(e));
    eventsByRoundPlayer.set(key, list);
  }
  const courtScore = (round: number, ps: number[]) => ps.reduce((s, p) => s + (byRoundPlayer.get(`${round}-${p}`) ?? 0), 0);
  const allCourtScores = run.schedule.rounds.flatMap((r) =>
    r.matches.map((m) => courtScore(r.roundNumber, [m.pairA.player1, m.pairA.player2, m.pairB.player1, m.pairB.player2])),
  );
  const max = Math.max(...allCourtScores, 0);

  return (
    <TableContainer sx={{ maxHeight: 560 }}>
      <Table size="small" stickyHeader>
        <TableHead>
          <TableRow>
            <TableCell>R</TableCell>
            {run.schedule.rounds[0].matches.map((_, i) => (
              <TableCell key={i} align="center">
                コート{i + 1}
              </TableCell>
            ))}
            <TableCell>休憩</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {run.schedule.rounds.map((r) => (
            <TableRow key={r.roundNumber}>
              <TableCell>{r.roundNumber}</TableCell>
              {r.matches.map((m, i) => {
                const ps = [m.pairA.player1, m.pairA.player2, m.pairB.player1, m.pairB.player2];
                const score = courtScore(r.roundNumber, ps);
                const lines = ps.flatMap((p) => (eventsByRoundPlayer.get(`${r.roundNumber}-${p}`) ?? []).map((d) => `P${p}: ${d}`));
                const strong = max > 0 && score / max > 3 / 7;
                return (
                  <Tooltip
                    key={i}
                    title={
                      lines.length > 0 ? (
                        <Box sx={{ fontSize: 12 }}>
                          <b>不満合計 {score}</b>
                          {lines.map((l, j) => (
                            <div key={j}>{l}</div>
                          ))}
                        </Box>
                      ) : (
                        "不満イベントなし"
                      )
                    }
                  >
                    <TableCell
                      align="center"
                      sx={{
                        bgcolor: seqColor(score, max),
                        color: strong ? "#fff" : "text.primary",
                        whiteSpace: "nowrap",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {m.pairA.player1},{m.pairA.player2} : {m.pairB.player1},{m.pairB.player2}
                    </TableCell>
                  </Tooltip>
                );
              })}
              <TableCell sx={{ whiteSpace: "nowrap" }}>{r.restingPlayers.join(", ")}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

export default function MatchTestApp() {
  const [logs, setLogs] = useState<string[] | null>(null);
  const [selectedLog, setSelectedLog] = useState<string>("");
  const [report, setReport] = useState<MatchTestReport | null>(null);
  const [view, setView] = useState<View>("all");
  const [error, setError] = useState<string | null>(null);

  const loadLog = useCallback(async (name: string, initialView: View = "all") => {
    setError(null);
    try {
      const res = await fetch(`${API}/files/${encodeURIComponent(name)}/report.json`);
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      setReport((await res.json()) as MatchTestReport);
      setSelectedLog(name);
      setView(initialView);
      const url = new URL(window.location.href);
      url.searchParams.set("log", name);
      if (initialView === "all") url.searchParams.delete("run");
      window.history.replaceState(null, "", url);
    } catch (e) {
      setError(`読み込みに失敗しました: ${name} (${String(e)})`);
    }
  }, []);

  useEffect(() => {
    fetch(`${API}/list`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((list: string[]) => {
        setLogs(list);
        const params = new URLSearchParams(window.location.search);
        const fromUrl = params.get("log");
        const runParam = Number(params.get("run"));
        const initial = fromUrl && list.includes(fromUrl) ? fromUrl : list[0];
        if (initial) void loadLog(initial, Number.isInteger(runParam) && runParam > 0 ? runParam : "all");
      })
      .catch(() => setLogs([]));
  }, [loadLog]);

  const onUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    file
      .text()
      .then((t) => {
        setReport(JSON.parse(t) as MatchTestReport);
        setSelectedLog("");
        setView("all");
        setError(null);
      })
      .catch((err) => setError(`JSON の読み込みに失敗しました: ${String(err)}`));
  };

  const derived = useMemo(() => (report ? derive(report, view) : null), [report, view]);
  const run = report && view !== "all" ? report.runs.find((r) => r.index === view) ?? null : null;

  return (
    <Container maxWidth="xl" sx={{ py: 3 }}>
      <Stack spacing={2}>
        <Stack direction={{ xs: "column", md: "row" }} spacing={2} alignItems={{ md: "center" }}>
          <Typography variant="h5" sx={{ fontWeight: 600, flexGrow: 1 }}>
            マッチングテスト 不満指数ビューア
          </Typography>
          <FormControl size="small" sx={{ minWidth: 360 }}>
            <InputLabel>ログ</InputLabel>
            <Select label="ログ" value={selectedLog} onChange={(e) => void loadLog(e.target.value)} displayEmpty>
              {selectedLog === "" && <MenuItem value="">{report ? "（アップロードしたファイル）" : "（なし）"}</MenuItem>}
              {(logs ?? []).map((name) => (
                <MenuItem key={name} value={name}>
                  {name}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
          <Button variant="outlined" component="label">
            report.json を開く
            <input type="file" accept="application/json,.json" hidden onChange={onUpload} />
          </Button>
        </Stack>

        {error && <Alert severity="error">{error}</Alert>}
        {logs !== null && logs.length === 0 && !report && (
          <Alert severity="info">
            ログがありません。<code>npm run matchtest</code> を実行してから再読み込みするか、report.json を開いてください。
          </Alert>
        )}

        {report && derived && (
          <>
            <Stack direction={{ xs: "column", md: "row" }} spacing={2} alignItems={{ md: "center" }}>
              <Typography variant="body2" color="text.secondary" sx={{ flexGrow: 1 }}>
                {report.config.label}　コート{report.config.courts} / 人数{report.config.players} / ラウンド{report.config.rounds} / {report.config.runs} runs / seed{" "}
                {report.config.seed ?? "なし"}　{report.config.strategy}　{new Date(report.config.createdAt).toLocaleString()}
              </Typography>
              <FormControl size="small" sx={{ minWidth: 220 }}>
                <InputLabel>表示対象</InputLabel>
                <Select label="表示対象" value={String(view)} onChange={(e) => setView(e.target.value === "all" ? "all" : Number(e.target.value))}>
                  <MenuItem value="all">全 run の平均</MenuItem>
                  {report.runs.map((r) => (
                    <MenuItem key={r.index} value={String(r.index)}>
                      run {r.index}（平均不満 {r.metrics.avgScore.toFixed(2)}）
                      {r.index === report.aggregate.worstRun ? " 最悪" : r.index === report.aggregate.bestRun ? " 最良" : ""}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Stack>

            <KpiTiles report={report} view={view} />

            <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", lg: "1fr 1fr" }, gap: 2 }}>
              <Section title="参加者別 不満指数" subtitle={view === "all" ? "参加者番号ごとの run 平均（降順）" : "降順"}>
                <Legend />
                <PlayerBarChart players={derived.players} />
              </Section>
              <Stack spacing={2}>
                <Section title="ラウンド別 不満合計" subtitle="全参加者の不満指数の合計。どのラウンドで偏りが生じるかを見る">
                  <Legend />
                  <RoundColumnChart roundGroups={derived.roundGroups} />
                </Section>
                <Section title="不満イベント内訳" subtitle={view === "all" ? "件数は run 平均" : `run ${view} の件数`}>
                  <EventTable report={report} counts={derived.eventCounts} d2Avoidable={derived.d2Avoidable} />
                </Section>
              </Stack>
            </Box>

            <Section
              title="ラウンド × 参加者 ヒートマップ"
              subtitle={view === "all" ? "セルの色 = そのラウンドでの不満（run 平均）" : "セルの色と数値 = そのラウンドでの不満。ホバーでイベント詳細"}
            >
              <Heatmap derived={derived} singleRun={view !== "all"} />
            </Section>

            <Section title="run 一覧" subtitle="行をクリックするとその run を表示">
              <RunList report={report} view={view} onSelect={setView} />
            </Section>

            {run && (
              <>
                <Section title={`run ${run.index} の対戦表`} subtitle="コートの色 = 4人の不満合計。ホバーでイベント詳細">
                  <RunSchedule run={run} />
                </Section>
                <PlayerStatsTable schedule={run.schedule} />
              </>
            )}
          </>
        )}
      </Stack>
    </Container>
  );
}

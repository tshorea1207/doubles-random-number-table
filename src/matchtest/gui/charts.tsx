/**
 * SVG チャート（依存追加なし）
 */

import { Box, Stack, Tooltip, Typography } from "@mui/material";
import type { ReactNode } from "react";
import { EVENT_GROUPS, describeEvent, seqColor, seqInk, type Derived, type PlayerRow } from "./derive";

const INK = "#191919";
const INK2 = "#666666";
const GRID = "#e7e7e7";
const AXIS = "#c2c2c2";
const GAP = 2;

/** 右端だけ角丸の横棒 */
function hBarPath(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.min(r, w, h / 2);
  return `M${x},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h - rr}Q${x + w},${y + h} ${x + w - rr},${y + h}H${x}Z`;
}

/** 上端だけ角丸の縦棒 */
function vBarPath(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

/** 4〜5本程度のきりのよい目盛り */
function niceTicks(v: number): number[] {
  if (v <= 0) return [0, 1];
  const raw = v / 4;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw)!;
  const top = Math.ceil(v / step) * step;
  const ticks: number[] = [];
  for (let t = 0; t <= top + step / 2; t += step) ticks.push(Number(t.toFixed(6)));
  return ticks;
}

function fmt(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

export function Legend() {
  return (
    <Stack direction="row" spacing={2} sx={{ flexWrap: "wrap", mb: 1 }}>
      {EVENT_GROUPS.map((g) => (
        <Stack key={g.id} direction="row" spacing={0.75} alignItems="center">
          <Box sx={{ width: 12, height: 12, borderRadius: "3px", bgcolor: g.color }} />
          <Typography variant="caption" sx={{ color: INK2 }}>
            {g.name}
          </Typography>
        </Stack>
      ))}
    </Stack>
  );
}

function GroupTooltip({ title, groups, extra }: { title: string; groups: number[]; extra?: ReactNode }) {
  const total = groups.reduce((s, v) => s + v, 0);
  return (
    <Box sx={{ fontSize: 12 }}>
      <b>{title}</b>　合計 {fmt(total)}
      {EVENT_GROUPS.map((g, i) => (
        <div key={g.id}>
          <span style={{ display: "inline-block", width: 8, height: 8, background: g.color, marginRight: 6, borderRadius: 2 }} />
          {g.name}: {fmt(groups[i])}
        </div>
      ))}
      {extra}
    </Box>
  );
}

/** 参加者別 不満指数（横積み上げ棒、降順） */
export function PlayerBarChart({ players }: { players: PlayerRow[] }) {
  const rows = players.slice().sort((a, b) => b.total - a.total);
  const rowH = 20;
  const barH = 13;
  const labelW = 40;
  const valueW = 44;
  const width = 560;
  const plotW = width - labelW - valueW;
  const ticks = niceTicks(Math.max(...rows.map((r) => r.total)));
  const max = ticks[ticks.length - 1];
  const height = rows.length * rowH + 24;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} width="100%" role="img" aria-label="参加者別不満指数">
      {ticks.map((t) => {
        const x = labelW + (t / max) * plotW;
        return (
          <g key={t}>
            <line x1={x} x2={x} y1={0} y2={rows.length * rowH} stroke={t === 0 ? AXIS : GRID} />
            <text x={x} y={rows.length * rowH + 16} fontSize={11} fill={INK2} textAnchor="middle" style={{ fontVariantNumeric: "tabular-nums" }}>
              {fmt(t)}
            </text>
          </g>
        );
      })}
      {rows.map((r, i) => {
        const y = i * rowH + (rowH - barH) / 2;
        const segs: ReactNode[] = [];
        let x = labelW;
        const nonzero = r.groups.map((v, gi) => ({ v, gi })).filter((s) => s.v > 0);
        nonzero.forEach(({ v, gi }, si) => {
          const w = (v / max) * plotW;
          const last = si === nonzero.length - 1;
          const drawW = Math.max(0, w - (last ? 0 : GAP));
          segs.push(
            last ? (
              <path key={gi} d={hBarPath(x, y, drawW, barH, 4)} fill={EVENT_GROUPS[gi].color} />
            ) : (
              <rect key={gi} x={x} y={y} width={drawW} height={barH} fill={EVENT_GROUPS[gi].color} />
            ),
          );
          x += w;
        });
        return (
          <Tooltip
            key={r.player}
            followCursor
            title={<GroupTooltip title={`P${r.player}`} groups={r.groups} extra={<div>試合 {fmt(r.games)} / 休憩 {fmt(r.rests)}</div>} />}
          >
            <g>
              <rect x={0} y={i * rowH} width={width} height={rowH} fill="transparent" />
              <text x={labelW - 6} y={i * rowH + rowH / 2 + 4} fontSize={11} fill={INK2} textAnchor="end">
                P{r.player}
              </text>
              {segs}
              <text x={x + 4} y={i * rowH + rowH / 2 + 4} fontSize={11} fill={INK} style={{ fontVariantNumeric: "tabular-nums" }}>
                {fmt(r.total)}
              </text>
            </g>
          </Tooltip>
        );
      })}
    </svg>
  );
}

/** ラウンド別 不満合計（縦積み上げ棒） */
export function RoundColumnChart({ roundGroups }: { roundGroups: number[][] }) {
  const width = 560;
  const height = 220;
  const left = 36;
  const bottom = 22;
  const top = 8;
  const plotW = width - left - 8;
  const plotH = height - bottom - top;
  const totals = roundGroups.map((g) => g.reduce((s, v) => s + v, 0));
  const ticks = niceTicks(Math.max(...totals));
  const max = ticks[ticks.length - 1];
  const slot = plotW / roundGroups.length;
  const barW = Math.max(4, slot - 6);
  const yOf = (v: number) => top + plotH - (v / max) * plotH;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} width="100%" role="img" aria-label="ラウンド別不満合計">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={left} x2={width - 8} y1={yOf(t)} y2={yOf(t)} stroke={t === 0 ? AXIS : GRID} />
          <text x={left - 6} y={yOf(t) + 4} fontSize={11} fill={INK2} textAnchor="end" style={{ fontVariantNumeric: "tabular-nums" }}>
            {fmt(t)}
          </text>
        </g>
      ))}
      {roundGroups.map((groups, ri) => {
        const x = left + ri * slot + (slot - barW) / 2;
        const nonzero = groups.map((v, gi) => ({ v, gi })).filter((s) => s.v > 0);
        let acc = 0;
        const segs = nonzero.map(({ v, gi }, si) => {
          const y0 = yOf(acc);
          acc += v;
          const y1 = yOf(acc);
          const last = si === nonzero.length - 1;
          const h = Math.max(0, y0 - y1 - (si === 0 ? 0 : GAP));
          const yTop = y1;
          return last ? (
            <path key={gi} d={vBarPath(x, yTop, barW, h, 4)} fill={EVENT_GROUPS[gi].color} />
          ) : (
            <rect key={gi} x={x} y={yTop} width={barW} height={h} fill={EVENT_GROUPS[gi].color} />
          );
        });
        return (
          <Tooltip key={ri} followCursor title={<GroupTooltip title={`R${ri + 1}`} groups={groups} />}>
            <g>
              <rect x={left + ri * slot} y={top} width={slot} height={plotH} fill="transparent" />
              {segs}
              {(roundGroups.length <= 20 || (ri + 1) % 5 === 0 || ri === 0) && (
                <text x={left + ri * slot + slot / 2} y={height - 6} fontSize={11} fill={INK2} textAnchor="middle">
                  {ri + 1}
                </text>
              )}
            </g>
          </Tooltip>
        );
      })}
    </svg>
  );
}

/** ラウンド × 参加者 ヒートマップ */
export function Heatmap({ derived, singleRun }: { derived: Derived; singleRun: boolean }) {
  const { heat, heatMax, eventsByCell } = derived;
  const nR = heat.length;
  const nP = heat[0]?.length ?? 0;
  const cell = 24;
  const left = 34;
  const top = 20;
  const width = left + nP * cell + 2;
  const height = top + nR * cell + 2;

  return (
    <Box sx={{ overflowX: "auto" }}>
      <svg viewBox={`0 0 ${width} ${height}`} width={Math.max(width, 320)} style={{ maxWidth: "100%" }} role="img" aria-label="ラウンド×参加者の不満">
        {Array.from({ length: nP }, (_, pi) => (
          <text key={pi} x={left + pi * cell + cell / 2} y={top - 6} fontSize={10} fill={INK2} textAnchor="middle">
            {pi + 1}
          </text>
        ))}
        {heat.map((row, ri) => (
          <g key={ri}>
            <text x={left - 6} y={top + ri * cell + cell / 2 + 4} fontSize={10} fill={INK2} textAnchor="end">
              R{ri + 1}
            </text>
            {row.map((v, pi) => {
              const events = eventsByCell.get(`${ri + 1}-${pi + 1}`) ?? [];
              const title = singleRun ? (
                <Box sx={{ fontSize: 12 }}>
                  <b>
                    R{ri + 1} P{pi + 1}
                  </b>
                  　不満 {fmt(v)}
                  {events.map((e, i) => (
                    <div key={i}>{describeEvent(e)}</div>
                  ))}
                </Box>
              ) : (
                <Box sx={{ fontSize: 12 }}>
                  <b>
                    R{ri + 1} P{pi + 1}
                  </b>
                  　平均不満 {v.toFixed(2)}
                </Box>
              );
              return (
                <Tooltip key={pi} title={title} disableInteractive>
                  <g>
                    <rect
                      x={left + pi * cell + 1}
                      y={top + ri * cell + 1}
                      width={cell - 2}
                      height={cell - 2}
                      rx={3}
                      fill={seqColor(v, heatMax)}
                    />
                    {v > 0 && singleRun && (
                      <text
                        x={left + pi * cell + cell / 2}
                        y={top + ri * cell + cell / 2 + 4}
                        fontSize={10}
                        fill={seqInk(v, heatMax)}
                        textAnchor="middle"
                        pointerEvents="none"
                      >
                        {fmt(v)}
                      </text>
                    )}
                  </g>
                </Tooltip>
              );
            })}
          </g>
        ))}
      </svg>
    </Box>
  );
}

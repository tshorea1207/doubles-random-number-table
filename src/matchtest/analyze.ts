/**
 * スケジュールから不満イベントと指標を算出する（純粋関数）
 */

import type { Match, Round, Schedule } from "../types/schedule";
import {
  initializeCountMatrix,
  initializeRestCounts,
  initializeRestDeficits,
  updateCountMatrices,
  updateRestCounts,
  updateRestDeficits,
} from "../utils/evaluation";
import {
  EVENT_TYPES,
  emptyEventCounts,
  type D2Breakdown,
  type DissatisfactionEvent,
  type DissatisfactionWeights,
  type EventCounts,
  type EventType,
  type PlayerResult,
  type RunMetrics,
} from "./types";

const EPS = 1e-9;

export interface ScheduleAnalysis {
  events: DissatisfactionEvent[];
  players: PlayerResult[];
  metrics: RunMetrics;
}

function matchPlayers(m: Match): [number, number, number, number] {
  return [m.pairA.player1, m.pairA.player2, m.pairB.player1, m.pairB.player2];
}

/** player → partner */
function partnerMap(round: Round): Map<number, number> {
  const map = new Map<number, number>();
  for (const m of round.matches) {
    for (const p of [m.pairA, m.pairB]) {
      map.set(p.player1, p.player2);
      map.set(p.player2, p.player1);
    }
  }
  return map;
}

/** player → 同コートの他3人 */
function courtmateMap(round: Round): Map<number, number[]> {
  const map = new Map<number, number[]>();
  for (const m of round.matches) {
    const ps = matchPlayers(m);
    for (const p of ps) map.set(p, ps.filter((q) => q !== p));
  }
  return map;
}

/** player → 対戦相手2人 */
function opponentMap(round: Round): Map<number, Set<number>> {
  const map = new Map<number, Set<number>>();
  for (const m of round.matches) {
    const a = [m.pairA.player1, m.pairA.player2];
    const b = [m.pairB.player1, m.pairB.player2];
    for (const p of a) map.set(p, new Set(b));
    for (const p of b) map.set(p, new Set(a));
  }
  return map;
}

function quartetKey(m: Match): string {
  return matchPlayers(m)
    .slice()
    .sort((x, y) => x - y)
    .join(",");
}

/** Gini 係数（0 = 全員同じ不満、1 に近いほど一部に集中） */
export function gini(values: number[]): number {
  const n = values.length;
  if (n === 0) return 0;
  const sum = values.reduce((s, v) => s + v, 0);
  if (sum <= 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  let acc = 0;
  for (let i = 0; i < n; i++) acc += (2 * (i + 1) - n - 1) * sorted[i];
  return acc / (n * sum);
}

export function analyzeSchedule(schedule: Schedule, weights: DissatisfactionWeights): ScheduleAnalysis {
  const n = schedule.players;
  const active = schedule.activePlayers;
  const roundsCount = schedule.rounds.length;

  const pairCounts = initializeCountMatrix(n);
  const oppoCounts = initializeCountMatrix(n);
  const courtCounts = initializeCountMatrix(n);
  const restCounts = initializeRestCounts(n);
  const restDeficits = initializeRestDeficits(n);
  const seenQuartets = new Set<string>();

  const events: DissatisfactionEvent[] = [];
  const playerIndex = new Map(active.map((p, i) => [p, i]));
  const players: PlayerResult[] = active.map((p) => ({
    player: p,
    score: 0,
    counts: emptyEventCounts(),
    games: 0,
    rests: 0,
    roundScores: Array(roundsCount).fill(0),
  }));

  const emit = (round: number, player: number, type: EventType, others: number[]) => {
    const weight = weights[type];
    events.push({ round, player, type, others, weight });
    const pr = players[playerIndex.get(player)!];
    if (!pr) return;
    pr.score += weight;
    pr.counts[type]++;
    pr.roundScores[round - 1] += weight;
  };

  // 未ペア / 未対戦の相手が残っているか
  const hasUnmet = (matrix: number[][], p: number): boolean =>
    active.some((q) => q !== p && matrix[p - 1][q - 1] === 0);

  const d2Breakdown: D2Breakdown = { unavoidable: 0, oneLeft: 0, avoidable: 0 };
  let prev: Round | null = null;

  for (const round of schedule.rounds) {
    const r = round.roundNumber;

    // ── D1: 重複ペア ─────────────────────────────
    for (const m of round.matches) {
      for (const pair of [m.pairA, m.pairB]) {
        const { player1: a, player2: b } = pair;
        if (pairCounts[a - 1][b - 1] > 0) {
          if (hasUnmet(pairCounts, a)) emit(r, a, "D1", [b]);
          if (hasUnmet(pairCounts, b)) emit(r, b, "D1", [a]);
        }
      }
    }

    // ── D2: 重複対戦 ─────────────────────────────
    const playingNow = round.matches.flatMap(matchPlayers);
    const partnersNow = partnerMap(round);
    const emitD2 = (p: number, other: number) => {
      emit(r, p, "D2", [other]);
      // 内訳: 出場中（本人とパートナーを除く）の未対戦者の数
      const partner = partnersNow.get(p);
      let unmetPlaying = 0;
      for (const q of playingNow) {
        if (q !== p && q !== partner && oppoCounts[p - 1][q - 1] === 0) unmetPlaying++;
      }
      if (unmetPlaying === 0) d2Breakdown.unavoidable++;
      else if (unmetPlaying === 1) d2Breakdown.oneLeft++;
      else d2Breakdown.avoidable++;
    };
    for (const m of round.matches) {
      const as = [m.pairA.player1, m.pairA.player2];
      const bs = [m.pairB.player1, m.pairB.player2];
      for (const a of as) {
        for (const b of bs) {
          if (oppoCounts[a - 1][b - 1] > 0) {
            if (hasUnmet(oppoCounts, a)) emitD2(a, b);
            if (hasUnmet(oppoCounts, b)) emitD2(b, a);
          }
        }
      }
    }

    // ── D3〜D6: 前ラウンドとの連続性 ──────────────
    if (prev) {
      const prevMates = courtmateMap(prev);
      const prevPartner = partnerMap(prev);
      const prevOppo = opponentMap(prev);
      const curMates = courtmateMap(round);
      const curPartner = partnerMap(round);
      const curOppo = opponentMap(round);

      for (const [p, mates] of curMates) {
        const before = prevMates.get(p);
        if (!before) continue;
        for (const q of mates) {
          if (before.includes(q)) emit(r, p, "D3", [q]);
        }
        const partner = curPartner.get(p)!;
        if (prevPartner.get(p) === partner) emit(r, p, "D4", [partner]);
        if (prevOppo.get(p)?.has(partner)) emit(r, p, "D5", [partner]);
        const prevP = prevPartner.get(p);
        if (prevP !== undefined && curOppo.get(p)?.has(prevP)) emit(r, p, "D6", [prevP]);
      }
    }

    // ── D7: 同一4人組の再現 ───────────────────────
    for (const m of round.matches) {
      const key = quartetKey(m);
      if (seenQuartets.has(key)) {
        const ps = matchPlayers(m);
        for (const p of ps) emit(r, p, "D7", ps.filter((q) => q !== p));
      }
    }

    // ── D8: 不公平休憩 ───────────────────────────
    if (round.restingPlayers.length > 0) {
      const playing = round.matches.flatMap(matchPlayers);
      for (const p of round.restingPlayers) {
        const lower = playing.filter((q) => restDeficits[q - 1] < restDeficits[p - 1] - EPS);
        if (lower.length > 0) emit(r, p, "D8", lower.sort((x, y) => x - y));
      }
    }

    // ── D9: 連続休憩 ─────────────────────────────
    if (prev) {
      const prevRest = new Set(prev.restingPlayers);
      for (const p of round.restingPlayers) {
        if (prevRest.has(p)) emit(r, p, "D9", []);
      }
    }

    // ── 累積更新（判定の後） ─────────────────────
    updateCountMatrices(round, pairCounts, oppoCounts);
    updateRestCounts(round, restCounts);
    updateRestDeficits(round, restDeficits);
    for (const m of round.matches) {
      seenQuartets.add(quartetKey(m));
      const ps = matchPlayers(m);
      for (const p of ps) {
        const pr = players[playerIndex.get(p)!];
        if (pr) pr.games++;
        for (const q of ps) if (q !== p) courtCounts[p - 1][q - 1]++;
      }
    }
    for (const p of round.restingPlayers) {
      const pr = players[playerIndex.get(p)!];
      if (pr) pr.rests++;
    }
    prev = round;
  }

  // ── スケジュール全体の指標 ─────────────────────
  let pairCovered = 0;
  let oppoCovered = 0;
  let courtCovered = 0;
  let maxPairCount = 0;
  let maxOppoCount = 0;
  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i] - 1;
      const b = active[j] - 1;
      if (pairCounts[a][b] > 0) pairCovered++;
      if (oppoCounts[a][b] > 0) oppoCovered++;
      if (courtCounts[a][b] > 0) courtCovered++;
      maxPairCount = Math.max(maxPairCount, pairCounts[a][b]);
      maxOppoCount = Math.max(maxOppoCount, oppoCounts[a][b]);
    }
  }
  const combos = (active.length * (active.length - 1)) / 2 || 1;
  const slots = roundsCount * schedule.courts;

  const scores = players.map((p) => p.score);
  const games = players.map((p) => p.games);
  const rests = players.map((p) => p.rests);
  const totalDissatisfaction = scores.reduce((s, v) => s + v, 0);
  const maxScore = Math.max(...scores);
  const eventCounts: EventCounts = emptyEventCounts();
  for (const e of events) eventCounts[e.type]++;

  const metrics: RunMetrics = {
    evaluation: schedule.evaluation,
    coverage: {
      pair: pairCovered / combos,
      oppo: oppoCovered / combos,
      court: courtCovered / combos,
    },
    coverageUpper: {
      pair: Math.min(1, (slots * 2) / combos),
      oppo: Math.min(1, (slots * 4) / combos),
      court: Math.min(1, (slots * 6) / combos),
    },
    maxPairCount,
    maxOppoCount,
    restRange: Math.max(...rests) - Math.min(...rests),
    gamesRange: Math.max(...games) - Math.min(...games),
    avgScore: totalDissatisfaction / players.length,
    maxScore,
    minScore: Math.min(...scores),
    gini: gini(scores),
    worstPlayer: players[scores.indexOf(maxScore)].player,
    totalDissatisfaction,
    eventCounts,
    d2Breakdown,
  };

  return { events, players, metrics };
}

/** EVENT_TYPES の順で件数を並べる（TSV 出力用） */
export function countsInOrder(counts: EventCounts): number[] {
  return EVENT_TYPES.map((t) => counts[t]);
}

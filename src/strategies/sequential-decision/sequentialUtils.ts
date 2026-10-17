/**
 * 逐次決定法のユーティリティ関数
 */

import type { CountMatrix, FixedPair } from '../../types/schedule';

/**
 * 配列からランダムに1要素を選択する
 */
export function randomPick(arr: number[]): number {
  return arr[Math.floor(Math.random() * arr.length)];
}

/**
 * 配列をその場でシャッフルする（Fisher-Yates）
 */
export function shuffle<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** 休憩過不足は小数のため、同率判定にこの許容誤差を用いる */
const REST_TIE_EPSILON = 1e-9;

/** 固定ペアのアトミック単位スコアに加える微小なランダム揺らぎの上限 */
const REST_SCORE_JITTER = 1e-3;

/** 連続休憩を回避するためのペナルティ（過不足の差より十分大きい値） */
const CONSECUTIVE_REST_PENALTY = 1000;

/**
 * 休憩優先度の昇順でプレイヤーを並べる
 *
 * 優先順位:
 * 1. 休憩過不足が小さい（= 休憩が不足している）プレイヤー
 * 2. 前ラウンドで休憩していないプレイヤー（連続休憩回避）
 * 3. ランダム
 *
 * 事前に Fisher-Yates でシャッフルしてから安定ソートすることで、
 * 同率者の中から一様ランダムに並ぶようにしている。
 * （コンパレータ内で Math.random() - 0.5 を返す方式は一様分布にならない）
 */
function sortByRestPriority(
  players: number[],
  restDeficits: number[],
  prevRestSet: Set<number>
): number[] {
  return shuffle([...players]).sort((a, b) => {
    const diff = restDeficits[a - 1] - restDeficits[b - 1];
    if (Math.abs(diff) > REST_TIE_EPSILON) return diff;
    const aPrev = prevRestSet.has(a) ? 1 : 0;
    const bPrev = prevRestSet.has(b) ? 1 : 0;
    return aPrev - bPrev;
  });
}

/**
 * 休憩者を1パターン決定する
 *
 * 休憩過不足（実際の休憩回数 − 参加ラウンドから算出した期待休憩回数）が
 * 最少のプレイヤーから優先的に必要人数を選択する。
 * 絶対休憩回数ではなく過不足で比較するため、途中参戦したプレイヤーが
 * 休憩回数0を理由に連続して休憩に選ばれることがない。
 * 同率のプレイヤーが複数いる場合はランダムに選ぶ。
 * 固定ペアがある場合、ペアをアトミック単位として扱い分断を防止する。
 *
 * @param allPlayers - 全プレイヤー番号
 * @param restCount - 休憩させる人数
 * @param restDeficits - 各プレイヤーの現在の休憩過不足（0-based index、小数・負値を取りうる）
 * @param previousRestingPlayers - 前ラウンドの休憩者（連続休憩回避用、省略可）
 * @param fixedPairs - 固定ペアの配列（固定ペア分断防止用、省略可）
 * @param forcePlayers - 強制的に休憩させるプレイヤー番号の配列（ユーザー指定、省略可）
 * @returns 休憩者のプレイヤー番号配列（昇順）
 */
export function selectRestingPlayers(
  allPlayers: number[],
  restCount: number,
  restDeficits: number[],
  previousRestingPlayers?: number[],
  fixedPairs?: FixedPair[],
  forcePlayers?: number[]
): number[] {
  if (restCount === 0) return [];

  if (forcePlayers && forcePlayers.length > 0) {
    const validForced = forcePlayers.filter(p => allPlayers.includes(p));
    if (validForced.length >= restCount) {
      return validForced.slice(0, restCount).sort((a, b) => a - b);
    }
    if (validForced.length > 0) {
      const forcedSet = new Set(validForced);
      const remaining = allPlayers.filter(p => !forcedSet.has(p));
      const others = selectRestingPlayers(
        remaining, restCount - validForced.length, restDeficits, previousRestingPlayers, fixedPairs
      );
      return [...others, ...validForced].sort((a, b) => a - b);
    }
  }

  const prevRestSet = new Set(previousRestingPlayers ?? []);

  // restCount >= 半数の場合、連続休憩回避は数学的に不可能。
  // ペナルティ適用はグループ分離を引き起こすため無効化する。
  if (restCount >= allPlayers.length / 2) {
    prevRestSet.clear();
  }

  const activeFixedPairs = (fixedPairs ?? []).filter(
    fp => allPlayers.includes(fp.player1) && allPlayers.includes(fp.player2)
  );

  // 固定ペアなし: 過不足の昇順で選択
  if (activeFixedPairs.length === 0) {
    const sorted = sortByRestPriority(allPlayers, restDeficits, prevRestSet);
    return sorted.slice(0, restCount).sort((a, b) => a - b);
  }

  // 固定ペアあり: アトミック単位（ペア=2枠、ソロ=1枠）で選択
  const fixedPairMembers = new Set<number>();
  for (const fp of activeFixedPairs) {
    fixedPairMembers.add(fp.player1);
    fixedPairMembers.add(fp.player2);
  }
  const soloPlayers = allPlayers.filter(p => !fixedPairMembers.has(p));

  // 各単位のスコアを計算（低い = 休憩優先）
  type RestUnit = { players: number[]; score: number };
  const units: RestUnit[] = [];

  for (const fp of activeFixedPairs) {
    const combinedDeficit = restDeficits[fp.player1 - 1] + restDeficits[fp.player2 - 1];
    const prevPenalty = (prevRestSet.has(fp.player1) || prevRestSet.has(fp.player2)) ? CONSECUTIVE_REST_PENALTY : 0;
    units.push({
      players: [fp.player1, fp.player2],
      score: combinedDeficit + prevPenalty + Math.random() * REST_SCORE_JITTER,
    });
  }

  for (const p of soloPlayers) {
    const prevPenalty = prevRestSet.has(p) ? CONSECUTIVE_REST_PENALTY : 0;
    units.push({
      players: [p],
      // ソロは1人分なのでペアと比較可能にするため2倍
      score: restDeficits[p - 1] * 2 + prevPenalty + Math.random() * REST_SCORE_JITTER,
    });
  }

  units.sort((a, b) => a.score - b.score);

  // 貪欲法で restCount 枠を埋める
  const selected: number[] = [];
  for (const unit of units) {
    if (selected.length + unit.players.length <= restCount) {
      selected.push(...unit.players);
    }
    if (selected.length === restCount) break;
  }

  // restCount を満たせない場合（例: 全員が固定ペア & 奇数restCount）
  // → 固定ペア制約を無視してフォールバック
  if (selected.length < restCount) {
    const sorted = sortByRestPriority(allPlayers, restDeficits, prevRestSet);
    return sorted.slice(0, restCount).sort((a, b) => a - b);
  }

  return selected.sort((a, b) => a - b);
}

/**
 * 候補からスコア最小のプレイヤーを選択する（タイブレークはランダム）
 */
function pickMinScore(candidates: number[], scoreFn: (p: number) => number): number {
  let minScore = Infinity;
  const best: number[] = [];
  for (const p of candidates) {
    const score = scoreFn(p);
    if (score < minScore) {
      minScore = score;
      best.length = 0;
      best.push(p);
    } else if (score === minScore) {
      best.push(p);
    }
  }
  return best[Math.floor(Math.random() * best.length)];
}

/**
 * 候補固定ペアからスコア最小のペアを選択する（タイブレークはランダム）
 */
function pickMinScoreFixedPair(
  candidates: FixedPair[],
  scoreFn: (fp: FixedPair) => number
): FixedPair {
  let minScore = Infinity;
  const best: FixedPair[] = [];
  for (const fp of candidates) {
    const score = scoreFn(fp);
    if (score < minScore) {
      minScore = score;
      best.length = 0;
      best.push(fp);
    } else if (score === minScore) {
      best.push(fp);
    }
  }
  return best[Math.floor(Math.random() * best.length)];
}

/**
 * available 配列から指定プレイヤーを除去する
 */
function removeFromAvailable(available: number[], player: number): void {
  available.splice(available.indexOf(player), 1);
}

// === Phase 1: ハード制約 + バックトラック ===

/**
 * 1コートの4人をDFSバックトラックで割り当てる（ハード制約）
 *
 * p4で詰まったらp3を変更、p3で詰まったらp2を変更…と系統的に探索する。
 * ハード制約が充足不可能な場合は null を返す。
 *
 * @param available - 利用可能なプレイヤー番号（成功時のみ変更される）
 * @param pairHistory - ペア履歴行列
 * @param opponentHistory - 対戦履歴行列
 * @returns 成功時: [p1, p2, p3, p4]、失敗時: null
 */
export function tryAssignCourtWithBacktracking(
  available: number[],
  pairHistory: CountMatrix,
  opponentHistory: CountMatrix,
): [number, number, number, number] | null {
  if (available.length < 4) return null;

  const shuffled = shuffle([...available]);

  for (const p1 of shuffled) {
    const p2Candidates = shuffled.filter(p =>
      p !== p1 && pairHistory[p1 - 1][p - 1] === 0
    );

    for (const p2 of p2Candidates) {
      const p3Candidates = shuffled.filter(p =>
        p !== p1 && p !== p2 &&
        opponentHistory[p1 - 1][p - 1] === 0 &&
        opponentHistory[p2 - 1][p - 1] === 0
      );

      for (const p3 of p3Candidates) {
        const p4Candidates = shuffled.filter(p =>
          p !== p1 && p !== p2 && p !== p3 &&
          opponentHistory[p1 - 1][p - 1] === 0 &&
          opponentHistory[p2 - 1][p - 1] === 0 &&
          pairHistory[p3 - 1][p - 1] === 0
        );

        if (p4Candidates.length > 0) {
          const p4 = p4Candidates[0];
          removeFromAvailable(available, p1);
          removeFromAvailable(available, p2);
          removeFromAvailable(available, p3);
          removeFromAvailable(available, p4);
          return [p1, p2, p3, p4];
        }
      }
    }
  }

  return null;
}

// === Phase 1: ペア＋対戦ハード制約バックトラック ===

/**
 * 固定ペアを考慮したDFSバックトラック割り当て（ハード制約）
 *
 * 固定ペアが available に両方いる場合、それを p1, p2 として使用し、
 * p3, p4 をバックトラックで探索する。
 * 固定ペアがない場合は通常のバックトラック版にフォールバックする。
 */
export function tryAssignCourtWithBacktrackingFixedPairs(
  available: number[],
  pairHistory: CountMatrix,
  opponentHistory: CountMatrix,
  fixedPairs: FixedPair[],
): [number, number, number, number] | null {
  const availableSet = new Set(available);
  const applicableFixed = fixedPairs.filter(
    fp => availableSet.has(fp.player1) && availableSet.has(fp.player2)
  );

  if (applicableFixed.length > 0) {
    const shuffledFixed = shuffle([...applicableFixed]);
    for (const fp1 of shuffledFixed) {
      const p1 = fp1.player1;
      const p2 = fp1.player2;
      const remainingSet = new Set(available.filter(p => p !== p1 && p !== p2));

      // Step A: 対戦相手側も固定ペアから選択を試みる
      const opponentFixed = shuffle(applicableFixed.filter(fp2 =>
        fp2 !== fp1 && remainingSet.has(fp2.player1) && remainingSet.has(fp2.player2)
      ));
      for (const fp2 of opponentFixed) {
        const p3 = fp2.player1;
        const p4 = fp2.player2;
        if (
          opponentHistory[p1 - 1][p3 - 1] === 0 &&
          opponentHistory[p1 - 1][p4 - 1] === 0 &&
          opponentHistory[p2 - 1][p3 - 1] === 0 &&
          opponentHistory[p2 - 1][p4 - 1] === 0
        ) {
          removeFromAvailable(available, p1);
          removeFromAvailable(available, p2);
          removeFromAvailable(available, p3);
          removeFromAvailable(available, p4);
          return [p1, p2, p3, p4];
        }
      }

      // Step B: 固定ペアが使えない場合、個別選択にフォールバック
      const remaining = shuffle([...remainingSet]);
      for (const p3 of remaining) {
        if (opponentHistory[p1 - 1][p3 - 1] !== 0 || opponentHistory[p2 - 1][p3 - 1] !== 0) continue;

        const p4Candidates = remaining.filter(p =>
          p !== p3 &&
          opponentHistory[p1 - 1][p - 1] === 0 &&
          opponentHistory[p2 - 1][p - 1] === 0 &&
          pairHistory[p3 - 1][p - 1] === 0
        );

        if (p4Candidates.length > 0) {
          const p4 = p4Candidates[0];
          removeFromAvailable(available, p1);
          removeFromAvailable(available, p2);
          removeFromAvailable(available, p3);
          removeFromAvailable(available, p4);
          return [p1, p2, p3, p4];
        }
      }
    }
    return null;
  }

  return tryAssignCourtWithBacktracking(available, pairHistory, opponentHistory);
}

// === Phase 1.5: 対戦制約のみバックトラック ===

/**
 * 1コートの4人をDFSバックトラックで割り当てる（対戦制約のみ）
 *
 * Phase 1.5: ペア制約を緩和し、対戦のみのハード制約で探索する。
 * ペア回数の少ない相手をソフト優先する。
 *
 * @param available - 利用可能なプレイヤー番号（成功時のみ変更される）
 * @param pairHistory - ペア履歴行列（ソフト制約として参照）
 * @param opponentHistory - 対戦履歴行列（ハード制約）
 * @returns 成功時: [p1, p2, p3, p4]、失敗時: null
 */
export function tryAssignCourtOpponentOnly(
  available: number[],
  pairHistory: CountMatrix,
  opponentHistory: CountMatrix,
): [number, number, number, number] | null {
  if (available.length < 4) return null;

  const shuffled = shuffle([...available]);

  for (const p1 of shuffled) {
    // p2: ペア制約なし、ペア回数昇順でソフト優先
    const p2Candidates = shuffled
      .filter(p => p !== p1)
      .sort((a, b) => pairHistory[p1 - 1][a - 1] - pairHistory[p1 - 1][b - 1]);

    for (const p2 of p2Candidates) {
      const p3Candidates = shuffled.filter(p =>
        p !== p1 && p !== p2 &&
        opponentHistory[p1 - 1][p - 1] === 0 &&
        opponentHistory[p2 - 1][p - 1] === 0
      );

      for (const p3 of p3Candidates) {
        const p4Candidates = shuffled.filter(p =>
          p !== p1 && p !== p2 && p !== p3 &&
          opponentHistory[p1 - 1][p - 1] === 0 &&
          opponentHistory[p2 - 1][p - 1] === 0
        );

        if (p4Candidates.length > 0) {
          // p4候補の中でp3とのペア回数が最小のものを選択
          const p4 = p4Candidates.reduce((best, p) =>
            pairHistory[p3 - 1][p - 1] < pairHistory[p3 - 1][best - 1] ? p : best
          );
          removeFromAvailable(available, p1);
          removeFromAvailable(available, p2);
          removeFromAvailable(available, p3);
          removeFromAvailable(available, p4);
          return [p1, p2, p3, p4];
        }
      }
    }
  }

  return null;
}

// === Phase 1.5: 対戦制約のみバックトラック ===

/**
 * 固定ペアを考慮した対戦制約のみバックトラック（Phase 1.5）
 */
export function tryAssignCourtOpponentOnlyFixedPairs(
  available: number[],
  pairHistory: CountMatrix,
  opponentHistory: CountMatrix,
  fixedPairs: FixedPair[],
): [number, number, number, number] | null {
  const availableSet = new Set(available);
  const applicableFixed = fixedPairs.filter(
    fp => availableSet.has(fp.player1) && availableSet.has(fp.player2)
  );

  if (applicableFixed.length > 0) {
    const shuffledFixed = shuffle([...applicableFixed]);
    for (const fp1 of shuffledFixed) {
      const p1 = fp1.player1;
      const p2 = fp1.player2;
      const remainingSet = new Set(available.filter(p => p !== p1 && p !== p2));

      // Step A: 対戦相手側も固定ペアから選択を試みる
      const opponentFixed = shuffle(applicableFixed.filter(fp2 =>
        fp2 !== fp1 && remainingSet.has(fp2.player1) && remainingSet.has(fp2.player2)
      ));
      for (const fp2 of opponentFixed) {
        const p3 = fp2.player1;
        const p4 = fp2.player2;
        if (
          opponentHistory[p1 - 1][p3 - 1] === 0 &&
          opponentHistory[p1 - 1][p4 - 1] === 0 &&
          opponentHistory[p2 - 1][p3 - 1] === 0 &&
          opponentHistory[p2 - 1][p4 - 1] === 0
        ) {
          removeFromAvailable(available, p1);
          removeFromAvailable(available, p2);
          removeFromAvailable(available, p3);
          removeFromAvailable(available, p4);
          return [p1, p2, p3, p4];
        }
      }

      // Step B: 固定ペアが使えない場合、個別選択にフォールバック
      const remaining = shuffle([...remainingSet]);
      for (const p3 of remaining) {
        if (opponentHistory[p1 - 1][p3 - 1] !== 0 || opponentHistory[p2 - 1][p3 - 1] !== 0) continue;

        const p4Candidates = remaining.filter(p =>
          p !== p3 &&
          opponentHistory[p1 - 1][p - 1] === 0 &&
          opponentHistory[p2 - 1][p - 1] === 0
        );

        if (p4Candidates.length > 0) {
          const p4 = p4Candidates.reduce((best, p) =>
            pairHistory[p3 - 1][p - 1] < pairHistory[p3 - 1][best - 1] ? p : best
          );
          removeFromAvailable(available, p1);
          removeFromAvailable(available, p2);
          removeFromAvailable(available, p3);
          removeFromAvailable(available, p4);
          return [p1, p2, p3, p4];
        }
      }
    }
    return null;
  }

  return tryAssignCourtOpponentOnly(available, pairHistory, opponentHistory);
}

// === Phase 2: スコアリングベースのフォールバック（常に成功） ===

/**
 * 連続対戦ペナルティを計算するヘルパー
 */
function consecutiveOpponentPenalty(
  player: number,
  opponents: number[],
  previousOpponents?: Map<number, Set<number>>,
): number {
  if (!previousOpponents) return 0;
  const PENALTY = 100;
  let penalty = 0;
  const prevSet = previousOpponents.get(player);
  if (prevSet) {
    for (const opp of opponents) {
      if (prevSet.has(opp)) penalty += PENALTY;
    }
  }
  return penalty;
}

/**
 * 1コートの4人をスコアリングで割り当てる（常に成功）
 *
 * ハード制約の代わりに、履歴カウントが最小のプレイヤーを優先的に選択する。
 * 制約が充足不可能な状況でも必ず結果を返す。
 * 連続対戦にはペナルティを加算して回避する。
 *
 * @param available - 利用可能なプレイヤー番号（この関数内で変更される）
 * @param pairHistory - ペア履歴行列
 * @param opponentHistory - 対戦履歴行列
 * @param previousOpponents - 前ラウンドの対戦相手マップ（連続対戦回避用）
 * @returns [p1, p2, p3, p4]（常に成功）
 */
export function assignCourtWithScoring(
  available: number[],
  pairHistory: CountMatrix,
  opponentHistory: CountMatrix,
  previousOpponents?: Map<number, Set<number>>,
): [number, number, number, number] {
  const p1 = randomPick(available);
  removeFromAvailable(available, p1);

  const p2 = pickMinScore(available, p => pairHistory[p1 - 1][p - 1]);
  removeFromAvailable(available, p2);

  const p3 = pickMinScore(available, p =>
    opponentHistory[p1 - 1][p - 1] + opponentHistory[p2 - 1][p - 1]
    + consecutiveOpponentPenalty(p, [p1, p2], previousOpponents)
  );
  removeFromAvailable(available, p3);

  const p4 = pickMinScore(available, p =>
    opponentHistory[p1 - 1][p - 1] + opponentHistory[p2 - 1][p - 1] + pairHistory[p3 - 1][p - 1]
    + consecutiveOpponentPenalty(p, [p1, p2], previousOpponents)
  );
  removeFromAvailable(available, p4);

  return [p1, p2, p3, p4];
}

/**
 * 固定ペアを考慮したスコアリング割り当て（常に成功）
 */
export function assignCourtWithScoringFixedPairs(
  available: number[],
  pairHistory: CountMatrix,
  opponentHistory: CountMatrix,
  fixedPairs: FixedPair[],
  previousOpponents?: Map<number, Set<number>>,
): [number, number, number, number] {
  const availableSet = new Set(available);
  const applicableFixed = fixedPairs.filter(
    fp => availableSet.has(fp.player1) && availableSet.has(fp.player2)
  );

  if (applicableFixed.length > 0) {
    const fp1 = applicableFixed[Math.floor(Math.random() * applicableFixed.length)];
    const p1 = fp1.player1;
    const p2 = fp1.player2;
    removeFromAvailable(available, p1);
    removeFromAvailable(available, p2);

    // Step A: 対戦相手側も固定ペアから選択を試みる
    const remainingApplicable = applicableFixed.filter(fp2 =>
      fp2 !== fp1 && available.includes(fp2.player1) && available.includes(fp2.player2)
    );

    if (remainingApplicable.length > 0) {
      const fp2 = pickMinScoreFixedPair(remainingApplicable, fp =>
        opponentHistory[p1 - 1][fp.player1 - 1] + opponentHistory[p1 - 1][fp.player2 - 1]
        + opponentHistory[p2 - 1][fp.player1 - 1] + opponentHistory[p2 - 1][fp.player2 - 1]
        + consecutiveOpponentPenalty(fp.player1, [p1, p2], previousOpponents)
        + consecutiveOpponentPenalty(fp.player2, [p1, p2], previousOpponents)
      );
      const p3 = fp2.player1;
      const p4 = fp2.player2;
      removeFromAvailable(available, p3);
      removeFromAvailable(available, p4);
      return [p1, p2, p3, p4];
    }

    // Step B: 固定ペアが使えない場合、個別選択にフォールバック
    const p3 = pickMinScore(available, p =>
      opponentHistory[p1 - 1][p - 1] + opponentHistory[p2 - 1][p - 1]
      + consecutiveOpponentPenalty(p, [p1, p2], previousOpponents)
    );
    removeFromAvailable(available, p3);

    const p4 = pickMinScore(available, p =>
      opponentHistory[p1 - 1][p - 1] + opponentHistory[p2 - 1][p - 1] + pairHistory[p3 - 1][p - 1]
      + consecutiveOpponentPenalty(p, [p1, p2], previousOpponents)
    );
    removeFromAvailable(available, p4);

    return [p1, p2, p3, p4];
  }

  return assignCourtWithScoring(available, pairHistory, opponentHistory, previousOpponents);
}

/**
 * コート割り当て結果からMatch配列を構築し正規化する
 *
 * @param courtAssignments - 各コートの [p1, p2, p3, p4] 配列
 * @returns 正規化されたMatch配列
 */
export function buildNormalizedMatches(
  courtAssignments: [number, number, number, number][]
): { pairA: { player1: number; player2: number }; pairB: { player1: number; player2: number } }[] {
  const matches = courtAssignments.map(([p1, p2, p3, p4]) => {
    // ペア内ソート
    const pair1 = p1 < p2 ? { player1: p1, player2: p2 } : { player1: p2, player2: p1 };
    const pair2 = p3 < p4 ? { player1: p3, player2: p4 } : { player1: p4, player2: p3 };

    // ペア間ソート: min(pairA) < min(pairB)
    const minPair1 = Math.min(pair1.player1, pair1.player2);
    const minPair2 = Math.min(pair2.player1, pair2.player2);
    if (minPair1 < minPair2) {
      return { pairA: pair1, pairB: pair2 };
    } else {
      return { pairA: pair2, pairB: pair1 };
    }
  });

  // コート割り当てをランダム化（評価品質に影響なし）
  shuffle(matches);

  return matches;
}

// === Phase 3: 不要なペア重複修正 ===

/**
 * Phase3対象コートのインデックスを返す
 *
 * 以下の条件を満たすコートを「Phase3対象」とする:
 * - コート内に既ペア済ペアが存在する (pairHistory > 0)
 * - かつ当該プレイヤーにはまだペアを組んでいない相手が playingPlayers 内に存在する
 */
function findPhase3TargetCourts(
  courtAssignments: [number, number, number, number][],
  pairHistory: CountMatrix,
  playingPlayers: number[],
): number[] {
  const targets: number[] = [];
  for (let k = 0; k < courtAssignments.length; k++) {
    const [p1, p2, p3, p4] = courtAssignments[k];
    let isTarget = false;
    for (const [p, q] of [[p1, p2], [p3, p4]] as [number, number][]) {
      if (pairHistory[p - 1][q - 1] > 0) {
        const hasUnpairedPartner = playingPlayers.some(
          r => r !== p && r !== q && pairHistory[p - 1][r - 1] === 0
        );
        if (hasUnpairedPartner) { isTarget = true; break; }
      }
    }
    if (isTarget) targets.push(k);
  }
  return targets;
}

/**
 * 8人のプレイヤーを4+4に分割する全組み合わせを生成する
 *
 * players8[0] を常にグループAに固定して C(7,3) = 35 通りに削減する。
 */
function generateSplits4From8(players8: number[]): [number[], number[]][] {
  const result: [number[], number[]][] = [];
  const fixed = players8[0];
  const rest = players8.slice(1);
  for (let a = 0; a < rest.length - 2; a++) {
    for (let b = a + 1; b < rest.length - 1; b++) {
      for (let c = b + 1; c < rest.length; c++) {
        const groupA = [fixed, rest[a], rest[b], rest[c]];
        const groupB = rest.filter((_, idx) => idx !== a && idx !== b && idx !== c);
        result.push([groupA, groupB]);
      }
    }
  }
  return result;
}

/**
 * 12人のプレイヤーを4+4+4に分割する全組み合わせを生成する
 *
 * players12[0] を常にグループAに固定し、残りの先頭をグループBに固定することで
 * C(11,3) × C(7,3) = 165 × 35 = 5,775 通りに削減する。
 */
function generateSplits4From12(players12: number[]): [number[], number[], number[]][] {
  const result: [number[], number[], number[]][] = [];
  const fixedA = players12[0];
  const restA = players12.slice(1); // 11要素
  for (let a = 0; a < restA.length - 2; a++) {
    for (let b = a + 1; b < restA.length - 1; b++) {
      for (let c = b + 1; c < restA.length; c++) {
        const groupA = [fixedA, restA[a], restA[b], restA[c]];
        const remaining8 = restA.filter((_, idx) => idx !== a && idx !== b && idx !== c);
        const fixedB = remaining8[0];
        const restB = remaining8.slice(1); // 7要素
        for (let d = 0; d < restB.length - 2; d++) {
          for (let e = d + 1; e < restB.length - 1; e++) {
            for (let f = e + 1; f < restB.length; f++) {
              const groupB = [fixedB, restB[d], restB[e], restB[f]];
              const groupC = restB.filter((_, idx) => idx !== d && idx !== e && idx !== f);
              result.push([groupA, groupB, groupC]);
            }
          }
        }
      }
    }
  }
  return result;
}

/**
 * 4人の全ペアリングパターン（3通り）を返す
 */
function generatePairings4(players: number[]): [number, number, number, number][] {
  const [p1, p2, p3, p4] = players;
  return [
    [p1, p2, p3, p4],
    [p1, p3, p2, p4],
    [p1, p4, p2, p3],
  ];
}

/**
 * 不要なペア重複の数を数える
 *
 * ペア (p, q) が以下の条件を満たす場合「不要な重複ペア」とみなす:
 * - pairHistory[p-1][q-1] > 0（既にペアになったことがある）
 * - かつ playingPlayers にまだ p とペアを組んでいないプレイヤー r が存在する
 *
 * @param courtAssignments - 各コートの [p1, p2, p3, p4] 配列
 * @param pairHistory - ペア履歴行列
 * @param playingPlayers - 今ラウンドでプレイするプレイヤー（休憩者を除く）
 * @returns 不要な重複ペアの総数
 */
export function countUnnecessaryRepeatPairs(
  courtAssignments: [number, number, number, number][],
  pairHistory: CountMatrix,
  playingPlayers: number[],
): number {
  let violations = 0;
  for (const [p1, p2, p3, p4] of courtAssignments) {
    for (const [p, q] of [[p1, p2], [p3, p4]] as [number, number][]) {
      if (pairHistory[p - 1][q - 1] > 0) {
        const hasUnpairedPartner = playingPlayers.some(
          r => r !== p && r !== q && pairHistory[p - 1][r - 1] === 0
        );
        if (hasUnpairedPartner) violations++;
      }
    }
  }
  return violations;
}

/**
 * Phase 3: コート内ペアリングを再配置して不要な重複ペアを削減する
 *
 * 各コートの4人はそのまま維持し、ペアリングのみ変更する。
 * 3^C の全組み合わせを列挙し、最も違反の少ない組み合わせを返す。
 * タイブレークはペア履歴カウントの合計（小さい方が優先）。
 * 改善なしの場合は null を返す。
 *
 * @param courtAssignments - 各コートの [p1, p2, p3, p4] 配列
 * @param pairHistory - ペア履歴行列
 * @param playingPlayers - 今ラウンドでプレイするプレイヤー（休憩者を除く）
 * @returns 改善された割り当て配列、または null（改善なし）
 */
export function tryPhase3Fix(
  courtAssignments: [number, number, number, number][],
  pairHistory: CountMatrix,
  playingPlayers: number[],
): [number, number, number, number][] | null {
  const C = courtAssignments.length;
  if (C === 0) return null;

  // 各コートについて3つのペアリング候補を構築
  // variants[k][0] = 元の割り当て, [1] = p2↔p3 入れ替え, [2] = p2↔p4 入れ替え
  const variants: [number, number, number, number][][] = courtAssignments.map(([p1, p2, p3, p4]) => [
    [p1, p2, p3, p4],
    [p1, p3, p2, p4],
    [p1, p4, p2, p3],
  ]);

  const originalViolations = countUnnecessaryRepeatPairs(courtAssignments, pairHistory, playingPlayers);
  let bestViolations = originalViolations;
  let bestTiebreak = Infinity;
  let bestIndices: number[] | null = null;

  // 3^C 組み合わせをオドメーター方式で列挙
  const indices = new Array<number>(C).fill(0);
  outer: while (true) {
    const candidate: [number, number, number, number][] = indices.map((idx, k) => variants[k][idx]);
    const violations = countUnnecessaryRepeatPairs(candidate, pairHistory, playingPlayers);
    let tiebreak = 0;
    for (const [p1, p2, p3, p4] of candidate) {
      tiebreak += pairHistory[p1 - 1][p2 - 1] + pairHistory[p3 - 1][p4 - 1];
    }
    if (violations < bestViolations || (violations === bestViolations && tiebreak < bestTiebreak)) {
      bestViolations = violations;
      bestTiebreak = tiebreak;
      bestIndices = [...indices];
    }

    // インクリメント（オドメーター）
    let pos = C - 1;
    while (pos >= 0) {
      indices[pos]++;
      if (indices[pos] < 3) break;
      indices[pos] = 0;
      pos--;
    }
    if (pos < 0) break outer;
  }

  // 改善がなければ null を返す
  if (bestViolations >= originalViolations || bestIndices === null) return null;
  return bestIndices.map((idx, k) => variants[k][idx]);
}

/**
 * Phase 3 拡張版: コート内修正で改善できない場合、別の Phase3 対象コートと
 * プレイヤーを入れ替えてペア重複削減を試みる
 *
 * 手順:
 * 1. コート内のみの Phase3 修正（tryPhase3Fix）を試みる → 改善あれば返す
 * 2. 改善なし → Phase3 対象コートの全ペアに対して C(7,3) × 9 = 315 通りを探索
 *
 * Phase3対象コートの条件: 未ペアプレイヤーが存在するにもかかわらず、
 * コート内に既ペア済ペアが含まれているコート。
 *
 * @param courtAssignments - 各コートの [p1, p2, p3, p4] 配列
 * @param pairHistory - ペア履歴行列
 * @param playingPlayers - 今ラウンドでプレイするプレイヤー
 * @returns 改善された割り当て配列、または null（改善なし）
 */
export function tryPhase3FixExpanded(
  courtAssignments: [number, number, number, number][],
  pairHistory: CountMatrix,
  playingPlayers: number[],
): [number, number, number, number][] | null {
  const intraFix = tryPhase3Fix(courtAssignments, pairHistory, playingPlayers);
  if (intraFix !== null) return intraFix;

  const targetIndices = findPhase3TargetCourts(courtAssignments, pairHistory, playingPlayers);
  if (targetIndices.length < 2) return null;

  const originalViolations = countUnnecessaryRepeatPairs(courtAssignments, pairHistory, playingPlayers);
  let bestViolations = originalViolations;
  let bestTiebreak = Infinity;
  let bestResult: [number, number, number, number][] | null = null;

  for (let i = 0; i < targetIndices.length - 1; i++) {
    for (let j = i + 1; j < targetIndices.length; j++) {
      const courtI = targetIndices[i];
      const courtJ = targetIndices[j];
      const players8 = [...courtAssignments[courtI], ...courtAssignments[courtJ]];

      for (const [groupA, groupB] of generateSplits4From8(players8)) {
        for (const pA of generatePairings4(groupA)) {
          for (const pB of generatePairings4(groupB)) {
            const candidate = [...courtAssignments] as [number, number, number, number][];
            candidate[courtI] = pA;
            candidate[courtJ] = pB;

            const violations = countUnnecessaryRepeatPairs(candidate, pairHistory, playingPlayers);
            const tiebreak =
              pairHistory[pA[0] - 1][pA[1] - 1] + pairHistory[pA[2] - 1][pA[3] - 1] +
              pairHistory[pB[0] - 1][pB[1] - 1] + pairHistory[pB[2] - 1][pB[3] - 1];

            if (violations < bestViolations ||
                (violations === bestViolations && tiebreak < bestTiebreak)) {
              bestViolations = violations;
              bestTiebreak = tiebreak;
              bestResult = [...candidate] as [number, number, number, number][];
            }
          }
        }
      }
    }
  }

  return bestResult;
}

/**
 * Phase 3 拡張版②: ①②で改善できない場合、Phase3対象コートのペアに非対象コートを
 * 1つ加えた3コート間でプレイヤー交換を試みる
 *
 * 手順:
 * 1. Phase3対象コートのペア × 非対象コート（①②未使用）を順に試す
 * 2. C(11,3) × C(7,3) × 3^3 = 5,775 × 27 = 155,925 通り/トリプルを探索
 *
 * @param courtAssignments - 各コートの [p1, p2, p3, p4] 配列
 * @param pairHistory - ペア履歴行列
 * @param playingPlayers - 今ラウンドでプレイするプレイヤー
 * @returns 改善された割り当て配列、または null（改善なし）
 */
export function tryPhase3FixWithExtraCourt(
  courtAssignments: [number, number, number, number][],
  pairHistory: CountMatrix,
  playingPlayers: number[],
): [number, number, number, number][] | null {
  const targetIndices = findPhase3TargetCourts(courtAssignments, pairHistory, playingPlayers);
  if (targetIndices.length < 2) return null;
  const targetSet = new Set(targetIndices);
  const nonTargetIndices = courtAssignments.map((_, k) => k).filter(k => !targetSet.has(k));
  if (nonTargetIndices.length === 0) return null;

  const originalViolations = countUnnecessaryRepeatPairs(courtAssignments, pairHistory, playingPlayers);
  let bestViolations = originalViolations;
  let bestTiebreak = Infinity;
  let bestResult: [number, number, number, number][] | null = null;

  for (let i = 0; i < targetIndices.length - 1; i++) {
    for (let j = i + 1; j < targetIndices.length; j++) {
      const courtI = targetIndices[i];
      const courtJ = targetIndices[j];
      for (const courtK of nonTargetIndices) {
        const players12 = [...courtAssignments[courtI], ...courtAssignments[courtJ], ...courtAssignments[courtK]];
        for (const [groupA, groupB, groupC] of generateSplits4From12(players12)) {
          for (const pA of generatePairings4(groupA)) {
            for (const pB of generatePairings4(groupB)) {
              for (const pC of generatePairings4(groupC)) {
                const candidate = [...courtAssignments] as [number, number, number, number][];
                candidate[courtI] = pA;
                candidate[courtJ] = pB;
                candidate[courtK] = pC;
                const violations = countUnnecessaryRepeatPairs(candidate, pairHistory, playingPlayers);
                const tiebreak =
                  pairHistory[pA[0] - 1][pA[1] - 1] + pairHistory[pA[2] - 1][pA[3] - 1] +
                  pairHistory[pB[0] - 1][pB[1] - 1] + pairHistory[pB[2] - 1][pB[3] - 1] +
                  pairHistory[pC[0] - 1][pC[1] - 1] + pairHistory[pC[2] - 1][pC[3] - 1];
                if (violations < bestViolations ||
                    (violations === bestViolations && tiebreak < bestTiebreak)) {
                  bestViolations = violations;
                  bestTiebreak = tiebreak;
                  bestResult = [...candidate] as [number, number, number, number][];
                }
              }
            }
          }
        }
      }
    }
  }

  return bestResult;
}

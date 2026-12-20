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

/** 境界グループから休憩者を選ぶ組み合わせを評価する上限数（超える場合はランダム抽出） */
const MAX_REST_COMBINATIONS = 300;

/** k 要素の組み合わせを列挙する（インデックス配列） */
function forEachCombination(m: number, k: number, fn: (idx: number[]) => void): void {
  const idx = Array.from({ length: k }, (_, i) => i);
  while (true) {
    fn(idx);
    let i = k - 1;
    while (i >= 0 && idx[i] === m - k + i) i--;
    if (i < 0) return;
    idx[i]++;
    for (let j = i + 1; j < k; j++) idx[j] = idx[j - 1] + 1;
  }
}

function binomial(m: number, k: number): number {
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (m - k + i)) / i;
  return Math.round(r);
}

/**
 * 休憩優先度が同率の候補（境界グループ）の中から、対戦の偏りを考慮して休憩者を選ぶ
 *
 * 境界グループより優先度の高いプレイヤーはそのまま休憩に確定し、
 * 残りの枠を境界グループから選ぶ。各候補を次の辞書式順序で評価する:
 * 1. 出場者の中に未対戦の相手が1人もいない出場者の数（少ないほど良い）
 * 2. 出場者同士の未対戦の組み合わせの数（多いほど良い）
 * 3. ランダム
 * 休憩過不足と連続休憩の優先順位は変えないため、休憩の公平性は従来どおり。
 *
 * @param sorted - sortByRestPriority で並べたプレイヤー
 */
function chooseRestFromTieGroup(
  sorted: number[],
  restCount: number,
  restDeficits: number[],
  prevRestSet: Set<number>,
  opponentHistory: CountMatrix
): number[] {
  const sameKey = (a: number, b: number) =>
    Math.abs(restDeficits[a - 1] - restDeficits[b - 1]) <= REST_TIE_EPSILON &&
    prevRestSet.has(a) === prevRestSet.has(b);

  const boundary = sorted[restCount - 1];
  let start = restCount - 1;
  while (start > 0 && sameKey(sorted[start - 1], boundary)) start--;
  let end = restCount; // exclusive
  while (end < sorted.length && sameKey(sorted[end], boundary)) end++;

  const fixed = sorted.slice(0, start);
  const group = sorted.slice(start, end);
  const k = restCount - start;
  if (k === group.length) {
    return sorted.slice(0, restCount).sort((a, b) => a - b);
  }

  const evaluate = (resting: Set<number>): [number, number] => {
    const playing = sorted.filter(p => !resting.has(p));
    let zero = 0;
    let unmetPairs = 0;
    for (const p of playing) {
      let unmet = 0;
      for (const q of playing) {
        if (q !== p && opponentHistory[p - 1][q - 1] === 0) unmet++;
      }
      if (unmet === 0) zero++;
      unmetPairs += unmet;
    }
    return [zero, unmetPairs / 2];
  };

  let bestZero = Infinity;
  let bestPairs = -Infinity;
  let bests: number[][] = [];
  const consider = (chosen: number[]) => {
    const [zero, pairs] = evaluate(new Set([...fixed, ...chosen]));
    if (zero < bestZero || (zero === bestZero && pairs > bestPairs)) {
      bestZero = zero;
      bestPairs = pairs;
      bests = [chosen];
    } else if (zero === bestZero && pairs === bestPairs) {
      bests.push(chosen);
    }
  };

  if (binomial(group.length, k) <= MAX_REST_COMBINATIONS) {
    forEachCombination(group.length, k, idx => consider(idx.map(i => group[i])));
  } else {
    for (let t = 0; t < MAX_REST_COMBINATIONS; t++) {
      consider(shuffle([...group]).slice(0, k));
    }
  }

  const chosen = bests[Math.floor(Math.random() * bests.length)];
  return [...fixed, ...chosen].sort((a, b) => a - b);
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
 * @param opponentHistory - 対戦履歴行列（省略可）。指定すると、休憩優先度が同率の候補の中から
 *   出場者同士の未対戦の組み合わせが多く残る休憩者を選ぶ（固定ペアがない場合のみ）
 * @returns 休憩者のプレイヤー番号配列（昇順）
 */
export function selectRestingPlayers(
  allPlayers: number[],
  restCount: number,
  restDeficits: number[],
  previousRestingPlayers?: number[],
  fixedPairs?: FixedPair[],
  forcePlayers?: number[],
  opponentHistory?: CountMatrix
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
        remaining, restCount - validForced.length, restDeficits, previousRestingPlayers, fixedPairs,
        undefined, opponentHistory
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
    if (opponentHistory) {
      return chooseRestFromTieGroup(sorted, restCount, restDeficits, prevRestSet, opponentHistory);
    }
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
 * @param ctx - 不要な重複対戦の判定用コンテキスト（省略時はペナルティなし）
 * @returns [p1, p2, p3, p4]（常に成功）
 */
export function assignCourtWithScoring(
  available: number[],
  pairHistory: CountMatrix,
  opponentHistory: CountMatrix,
  previousOpponents?: Map<number, Set<number>>,
  ctx?: RoundCostContext,
): [number, number, number, number] {
  const p1 = randomPick(available);
  removeFromAvailable(available, p1);

  const p2 = pickMinScore(available, p => pairHistory[p1 - 1][p - 1]);
  removeFromAvailable(available, p2);

  const p3 = pickMinScore(available, p =>
    opponentHistory[p1 - 1][p - 1] + opponentHistory[p2 - 1][p - 1]
    + consecutiveOpponentPenalty(p, [p1, p2], previousOpponents)
    + unnecessaryOpponentPenalty(p, [p1, p2], ctx)
  );
  removeFromAvailable(available, p3);

  const p4 = pickMinScore(available, p =>
    opponentHistory[p1 - 1][p - 1] + opponentHistory[p2 - 1][p - 1] + pairHistory[p3 - 1][p - 1]
    + consecutiveOpponentPenalty(p, [p1, p2], previousOpponents)
    + unnecessaryOpponentPenalty(p, [p1, p2], ctx)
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
  ctx?: RoundCostContext,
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
        + unnecessaryOpponentPenalty(fp.player1, [p1, p2], ctx)
        + unnecessaryOpponentPenalty(fp.player2, [p1, p2], ctx)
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
      + unnecessaryOpponentPenalty(p, [p1, p2], ctx)
    );
    removeFromAvailable(available, p3);

    const p4 = pickMinScore(available, p =>
      opponentHistory[p1 - 1][p - 1] + opponentHistory[p2 - 1][p - 1] + pairHistory[p3 - 1][p - 1]
      + consecutiveOpponentPenalty(p, [p1, p2], previousOpponents)
      + unnecessaryOpponentPenalty(p, [p1, p2], ctx)
    );
    removeFromAvailable(available, p4);

    return [p1, p2, p3, p4];
  }

  return assignCourtWithScoring(available, pairHistory, opponentHistory, previousOpponents, ctx);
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

// === Phase 3: 不要なペア重複・対戦重複の修正 ===

/**
 * 不要な重複ペア1件（不満を感じる本人ごと）のコスト。
 * マッチングテストの不満イベント D1（重複ペア）の既定重みに合わせる。
 */
const PAIR_VIOLATION_WEIGHT = 3;

/**
 * 不要な重複対戦1件（不満を感じる本人ごと）のコスト。
 * マッチングテストの不満イベント D2（重複対戦）の既定重みに合わせる。
 */
const OPPO_VIOLATION_WEIGHT = 1;

/** コスト値の辞書式エンコード用スケール（違反コスト ≫ ペア履歴合計 ≫ 対戦履歴合計） */
const COST_VIOLATION_SCALE = 1_000_000;
const COST_PAIR_SUM_SCALE = 1_000;

/** Phase 2 のスコアリングで、不要な重複対戦1件に加えるペナルティ */
const UNNECESSARY_OPPONENT_PENALTY = 10;

/** Phase 3 のコート間入れ替えを繰り返す上限回数 */
const MAX_PHASE3_SWAP_ITERATIONS = 10;

/**
 * ラウンド内の割り当て候補を評価するための前計算済みコンテキスト
 *
 * 「未ペア / 未対戦の相手が残っているか」は候補によらずラウンド内で一定のため、
 * 一度だけ計算して大量の候補評価で使い回す。
 */
export interface RoundCostContext {
  pairHistory: CountMatrix;
  opponentHistory: CountMatrix;
  /** index = player - 1。今ラウンドの出場者内に、まだペアを組んでいない相手が残っているか */
  hasUnpaired: boolean[];
  /** index = player - 1。今ラウンドの出場者内に、まだ対戦していない相手が残っているか */
  hasUnmetOpponent: boolean[];
}

/**
 * RoundCostContext を構築する
 *
 * @param pairHistory - ペア履歴行列
 * @param opponentHistory - 対戦履歴行列
 * @param playingPlayers - 今ラウンドでプレイするプレイヤー（休憩者を除く）
 */
export function createRoundCostContext(
  pairHistory: CountMatrix,
  opponentHistory: CountMatrix,
  playingPlayers: number[],
): RoundCostContext {
  const size = pairHistory.length;
  const hasUnpaired = new Array<boolean>(size).fill(false);
  const hasUnmetOpponent = new Array<boolean>(size).fill(false);
  for (const p of playingPlayers) {
    for (const r of playingPlayers) {
      if (r === p) continue;
      if (pairHistory[p - 1][r - 1] === 0) hasUnpaired[p - 1] = true;
      if (opponentHistory[p - 1][r - 1] === 0) hasUnmetOpponent[p - 1] = true;
    }
  }
  return { pairHistory, opponentHistory, hasUnpaired, hasUnmetOpponent };
}

/**
 * 1コートの不要な重複の重み付き件数を返す
 *
 * - 不要な重複ペア: 既にペアを組んだ相手と再ペア、かつ本人に未ペア相手が残る（本人ごとに1件）
 * - 不要な重複対戦: 既に対戦した相手と再対戦、かつ本人に未対戦相手が残る（本人・相手1人ごとに1件）
 *
 * 判定はマッチングテストの D1 / D2 と同じ考え方（ただし未ペア・未対戦の母集団は今ラウンドの出場者）。
 */
export function courtViolations(court: [number, number, number, number], ctx: RoundCostContext): number {
  const [p1, p2, p3, p4] = court;
  const { pairHistory: ph, opponentHistory: oh, hasUnpaired, hasUnmetOpponent } = ctx;
  let v = 0;

  if (ph[p1 - 1][p2 - 1] > 0) {
    if (hasUnpaired[p1 - 1]) v += PAIR_VIOLATION_WEIGHT;
    if (hasUnpaired[p2 - 1]) v += PAIR_VIOLATION_WEIGHT;
  }
  if (ph[p3 - 1][p4 - 1] > 0) {
    if (hasUnpaired[p3 - 1]) v += PAIR_VIOLATION_WEIGHT;
    if (hasUnpaired[p4 - 1]) v += PAIR_VIOLATION_WEIGHT;
  }

  if (oh[p1 - 1][p3 - 1] > 0) {
    if (hasUnmetOpponent[p1 - 1]) v += OPPO_VIOLATION_WEIGHT;
    if (hasUnmetOpponent[p3 - 1]) v += OPPO_VIOLATION_WEIGHT;
  }
  if (oh[p1 - 1][p4 - 1] > 0) {
    if (hasUnmetOpponent[p1 - 1]) v += OPPO_VIOLATION_WEIGHT;
    if (hasUnmetOpponent[p4 - 1]) v += OPPO_VIOLATION_WEIGHT;
  }
  if (oh[p2 - 1][p3 - 1] > 0) {
    if (hasUnmetOpponent[p2 - 1]) v += OPPO_VIOLATION_WEIGHT;
    if (hasUnmetOpponent[p3 - 1]) v += OPPO_VIOLATION_WEIGHT;
  }
  if (oh[p2 - 1][p4 - 1] > 0) {
    if (hasUnmetOpponent[p2 - 1]) v += OPPO_VIOLATION_WEIGHT;
    if (hasUnmetOpponent[p4 - 1]) v += OPPO_VIOLATION_WEIGHT;
  }

  return v;
}

/**
 * ラウンド全体の不要な重複の重み付き件数を返す
 */
export function roundViolations(
  courtAssignments: [number, number, number, number][],
  ctx: RoundCostContext,
): number {
  let v = 0;
  for (const court of courtAssignments) v += courtViolations(court, ctx);
  return v;
}

/**
 * 1コートのコスト（小さいほど良い）
 *
 * 辞書式順序: 不要な重複の重み付き件数 → ペア履歴合計 → 対戦履歴合計
 * コート単位の加算で表せるため、入れ替え探索では変更したコート分だけ再計算すればよい。
 */
function courtCost(court: [number, number, number, number], ctx: RoundCostContext): number {
  const [p1, p2, p3, p4] = court;
  const { pairHistory: ph, opponentHistory: oh } = ctx;
  const pairSum = ph[p1 - 1][p2 - 1] + ph[p3 - 1][p4 - 1];
  const oppoSum = oh[p1 - 1][p3 - 1] + oh[p1 - 1][p4 - 1] + oh[p2 - 1][p3 - 1] + oh[p2 - 1][p4 - 1];
  return courtViolations(court, ctx) * COST_VIOLATION_SCALE + pairSum * COST_PAIR_SUM_SCALE + oppoSum;
}

/**
 * Phase 2 のスコアリング用: 候補 p が opponents と対戦する場合の不要な重複対戦ペナルティ
 */
function unnecessaryOpponentPenalty(p: number, opponents: number[], ctx?: RoundCostContext): number {
  if (!ctx) return 0;
  let n = 0;
  for (const o of opponents) {
    if (ctx.opponentHistory[p - 1][o - 1] > 0) {
      if (ctx.hasUnmetOpponent[p - 1]) n++;
      if (ctx.hasUnmetOpponent[o - 1]) n++;
    }
  }
  return n * UNNECESSARY_OPPONENT_PENALTY;
}

/**
 * Phase3対象コートのインデックスを返す
 *
 * 不要な重複ペア または 不要な重複対戦 を含むコートを「Phase3対象」とする。
 */
function findPhase3TargetCourts(
  courtAssignments: [number, number, number, number][],
  ctx: RoundCostContext,
): number[] {
  const targets: number[] = [];
  for (let k = 0; k < courtAssignments.length; k++) {
    if (courtViolations(courtAssignments[k], ctx) > 0) targets.push(k);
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
 * 4人の全ペアリングパターン（3通り）から、コスト最小のものを返す
 *
 * コストはコート単位で独立なので、複数コートの最適ペアリングは
 * コートごとの最適を組み合わせるだけで求まる（3^C の全列挙は不要）。
 */
function bestPairing(
  players: number[],
  ctx: RoundCostContext,
): { court: [number, number, number, number]; cost: number } {
  const [p1, p2, p3, p4] = players;
  const variants: [number, number, number, number][] = [
    [p1, p2, p3, p4],
    [p1, p3, p2, p4],
    [p1, p4, p2, p3],
  ];
  let best = variants[0];
  let bestCost = courtCost(best, ctx);
  for (let i = 1; i < variants.length; i++) {
    const cost = courtCost(variants[i], ctx);
    if (cost < bestCost) {
      best = variants[i];
      bestCost = cost;
    }
  }
  return { court: best, cost: bestCost };
}

/**
 * Phase 3: コート内ペアリングを再配置して不要な重複（ペア・対戦）を削減する
 *
 * 各コートの4人はそのまま維持し、ペアリングのみ変更する。
 * 改善なしの場合は null を返す。
 *
 * @param courtAssignments - 各コートの [p1, p2, p3, p4] 配列
 * @param ctx - createRoundCostContext で構築した評価コンテキスト
 * @returns 改善された割り当て配列、または null（改善なし）
 */
export function tryPhase3Fix(
  courtAssignments: [number, number, number, number][],
  ctx: RoundCostContext,
): [number, number, number, number][] | null {
  if (courtAssignments.length === 0) return null;
  let improved = false;
  const result = courtAssignments.map((court) => {
    const { court: best, cost } = bestPairing(court, ctx);
    if (cost < courtCost(court, ctx)) {
      improved = true;
      return best;
    }
    return court;
  });
  return improved ? result : null;
}

/**
 * Phase 3 拡張版: コート内修正に加え、Phase3 対象コート同士でプレイヤーを入れ替えて
 * 不要な重複（ペア・対戦）を削減する
 *
 * 手順:
 * 1. コート内のペアリング修正（tryPhase3Fix）を適用
 * 2. Phase3 対象コートの全ペアについて C(7,3) = 35 通りの4+4分割 × 最適ペアリングを探索し、
 *    最も改善する入れ替えを適用。改善がなくなるまで繰り返す
 *
 * @param courtAssignments - 各コートの [p1, p2, p3, p4] 配列
 * @param ctx - createRoundCostContext で構築した評価コンテキスト
 * @returns 改善された割り当て配列、または null（改善なし）
 */
export function tryPhase3FixExpanded(
  courtAssignments: [number, number, number, number][],
  ctx: RoundCostContext,
): [number, number, number, number][] | null {
  let current = tryPhase3Fix(courtAssignments, ctx) ?? courtAssignments;
  let improved = current !== courtAssignments;

  for (let iter = 0; iter < MAX_PHASE3_SWAP_ITERATIONS; iter++) {
    const targetIndices = findPhase3TargetCourts(current, ctx);
    if (targetIndices.length < 2) break;

    let bestGain = 0;
    let bestMove: { i: number; j: number; a: [number, number, number, number]; b: [number, number, number, number] } | null = null;

    for (let x = 0; x < targetIndices.length - 1; x++) {
      for (let y = x + 1; y < targetIndices.length; y++) {
        const courtI = targetIndices[x];
        const courtJ = targetIndices[y];
        const before = courtCost(current[courtI], ctx) + courtCost(current[courtJ], ctx);
        const players8 = [...current[courtI], ...current[courtJ]];

        for (const [groupA, groupB] of generateSplits4From8(players8)) {
          const a = bestPairing(groupA, ctx);
          const b = bestPairing(groupB, ctx);
          const gain = before - (a.cost + b.cost);
          if (gain > bestGain) {
            bestGain = gain;
            bestMove = { i: courtI, j: courtJ, a: a.court, b: b.court };
          }
        }
      }
    }

    if (bestMove === null) break;
    current = [...current];
    current[bestMove.i] = bestMove.a;
    current[bestMove.j] = bestMove.b;
    improved = true;
  }

  return improved ? current : null;
}

/**
 * Phase 3 拡張版②: 拡張版で改善できない場合、Phase3対象コートのペアに非対象コートを
 * 1つ加えた3コート間でプレイヤー交換を試みる
 *
 * 手順:
 * 1. Phase3対象コートのペア × 非対象コートを順に試す
 * 2. C(11,3) × C(7,3) = 5,775 通りの分割 × 各グループの最適ペアリングを探索
 *
 * @param courtAssignments - 各コートの [p1, p2, p3, p4] 配列
 * @param ctx - createRoundCostContext で構築した評価コンテキスト
 * @returns 改善された割り当て配列、または null（改善なし）
 */
export function tryPhase3FixWithExtraCourt(
  courtAssignments: [number, number, number, number][],
  ctx: RoundCostContext,
): [number, number, number, number][] | null {
  const targetIndices = findPhase3TargetCourts(courtAssignments, ctx);
  if (targetIndices.length < 2) return null;
  const targetSet = new Set(targetIndices);
  const nonTargetIndices = courtAssignments.map((_, k) => k).filter(k => !targetSet.has(k));
  if (nonTargetIndices.length === 0) return null;

  let bestGain = 0;
  let bestResult: [number, number, number, number][] | null = null;

  for (let x = 0; x < targetIndices.length - 1; x++) {
    for (let y = x + 1; y < targetIndices.length; y++) {
      const courtI = targetIndices[x];
      const courtJ = targetIndices[y];
      for (const courtK of nonTargetIndices) {
        const before =
          courtCost(courtAssignments[courtI], ctx) +
          courtCost(courtAssignments[courtJ], ctx) +
          courtCost(courtAssignments[courtK], ctx);
        const players12 = [...courtAssignments[courtI], ...courtAssignments[courtJ], ...courtAssignments[courtK]];
        for (const [groupA, groupB, groupC] of generateSplits4From12(players12)) {
          const a = bestPairing(groupA, ctx);
          const b = bestPairing(groupB, ctx);
          const c = bestPairing(groupC, ctx);
          const gain = before - (a.cost + b.cost + c.cost);
          if (gain > bestGain) {
            bestGain = gain;
            const candidate = [...courtAssignments] as [number, number, number, number][];
            candidate[courtI] = a.court;
            candidate[courtJ] = b.court;
            candidate[courtK] = c.court;
            bestResult = candidate;
          }
        }
      }
    }
  }

  return bestResult;
}

/**
 * Phase 3 全体: 拡張版 → 3コート版の順に適用し、最終的な割り当てを返す
 *
 * 3コート版は計算コストが高いため、拡張版の結果になお対象コートが残る場合のみ実行する。
 */
export function applyPhase3(
  courtAssignments: [number, number, number, number][],
  ctx: RoundCostContext,
): [number, number, number, number][] {
  const expanded = tryPhase3FixExpanded(courtAssignments, ctx) ?? courtAssignments;
  const extra = tryPhase3FixWithExtraCourt(expanded, ctx);
  if (extra === null) return expanded;
  // 3コート版で改善した場合、さらに拡張版で仕上げる
  return tryPhase3FixExpanded(extra, ctx) ?? extra;
}

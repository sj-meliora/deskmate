// 키보드로 카드를 고르는 규칙 (FR-34, DP-23). 화면의 상태를 건드리지 않고, 무엇을 할지만 정한다.

const MOVE = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 };

/**
 * 누른 키에 따라 할 일을 정한다.
 * @param {string[]} ids 화면에 보이는 카드의 키. 위에서 아래 순서다.
 * @param {string|null} selected 지금 선택한 카드의 키.
 * @returns {{select: string|null}|{send: string}|null} 할 일이 없는 키면 null.
 */
export function cardKey(ids, selected, key) {
  if (!ids.length) return null;
  const at = ids.indexOf(selected);
  const move = MOVE[key];
  if (move) {
    // 선택한 카드가 없으면 방향에 따라 첫 카드나 마지막 카드에서 시작하고, 목록의 끝에서는 멈춘다.
    if (at < 0) return { select: move > 0 ? ids[0] : ids[ids.length - 1] };
    return { select: ids[Math.min(ids.length - 1, Math.max(0, at + move))] };
  }
  if (at < 0) return null;
  if (key === 'Enter') return { send: selected };
  if (key === 'Escape') return { select: null };
  return null;
}

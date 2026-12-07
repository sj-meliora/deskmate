// 화면과 서버가 함께 쓰는 규칙: 엮기(FR-7, DP-14)와 "오늘 집중" 판정(FR-2, FR-3, DP-13).
// 브라우저와 Node 양쪽에서 그대로 불러 쓰므로 다른 모듈에 기대지 않는다.

const KEY = /\b[A-Z][A-Z0-9]+-\d+\b/g;
const REF = /[\w.-]+\/[\w.-]+#\d+/g;
const DEFAULT_DONE = ['완료', 'Done', 'Closed', 'Resolved'];

function firstKnown(text, pattern, known) {
  for (const m of String(text || '').matchAll(pattern)) {
    if (known.has(m[0])) return m[0];
  }
  return null;
}

/**
 * 세 출처를 카드 목록으로 엮는다. 제목에 적힌 키가 수집한 목록에 실제로 있을 때만 붙인다.
 * @returns {Array<{id:string, src:'ims'|'gh'|'own', item:object, kids:Array}>}
 */
export function buildCards({ ims = [], github = [], todos = [] }) {
  const list = [];
  const byKey = new Map();
  const byRef = new Map();
  for (const item of ims) {
    const card = { id: item.key, src: 'ims', item, kids: [] };
    byKey.set(item.key, card);
    list.push(card);
  }
  for (const item of github) {
    const card = { id: item.ref, src: 'gh', item, kids: [] };
    byRef.set(item.ref, card);
    const key = firstKnown(`${item.title} ${item.body || ''}`, KEY, byKey);
    if (key) byKey.get(key).kids.push(card);
    else list.push(card);
  }
  for (const item of todos) {
    const card = { id: `own-${item.id}`, src: 'own', item, kids: [] };
    const key = firstKnown(item.title, KEY, byKey);
    const ref = key ? null : firstKnown(item.title, REF, byRef);
    if (key) byKey.get(key).kids.push(card);
    else if (ref) byRef.get(ref).kids.push(card);
    else list.push(card);
  }
  return list;
}

export function isDone(card, doneStatuses = DEFAULT_DONE) {
  if (card.src === 'ims') return doneStatuses.includes(card.item.status);
  if (card.src === 'own') return Boolean(card.item.done);
  return false;
}

export function dueOf(card) {
  return card.src === 'gh' ? null : card.item.due || null;
}

export function isLate(card, today, doneStatuses) {
  const due = dueOf(card);
  return Boolean(due) && due < today && !isDone(card, doneStatuses);
}

/** 기한이 오늘이거나 지난 일, 직접 올린 일이 집중에 올라간다. 직접 내린 일은 빠진다. */
export function inFocus(card, pins, today, doneStatuses) {
  if (isDone(card, doneStatuses)) return false;
  if (pins[card.id] === false) return false;
  if (pins[card.id] === true) return true;
  const due = dueOf(card);
  return Boolean(due) && due <= today;
}

/**
 * 집중 목록을 만든다. 카드가 통째로 올라가면 딸린 일도 함께 가고,
 * 딸린 일만 해당하면 그 일만 올린다. 순서는 priority 가 있으면 그것을 따르고,
 * 나머지는 기한이 빠른 순서로 뒤에 붙인다.
 * @returns {Array<{card:object, why:string|null}>}
 */
export function focusEntries(cards, pins, today, priority = [], doneStatuses) {
  const found = [];
  const visit = (card) => {
    if (inFocus(card, pins, today, doneStatuses)) found.push(card);
    else card.kids.forEach(visit);
  };
  cards.forEach(visit);

  const entries = [];
  for (const p of priority) {
    const card = found.find((c) => c.id === p.id);
    if (card && !entries.some((e) => e.card === card)) entries.push({ card, why: p.why || null });
  }
  const rest = found
    .filter((c) => !entries.some((e) => e.card === c))
    .sort((a, b) => (dueOf(a) || '9999') .localeCompare(dueOf(b) || '9999'));
  for (const card of rest) entries.push({ card, why: null });
  return entries;
}

/** 집중에 올라가지 않은, 열려 있는 최상위 카드. */
export function openCards(cards, pins, today, doneStatuses) {
  return cards.filter((c) => !isDone(c, doneStatuses) && !inFocus(c, pins, today, doneStatuses));
}

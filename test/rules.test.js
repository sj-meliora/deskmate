import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCards, inFocus, focusEntries, openCards, isLate } from '../shared/rules.js';

const TODAY = '2026-12-07';
const ims = [
  { key: 'PLAT-101', title: '캐시 오류', status: '진행 중', due: '2026-12-07' },
  { key: 'PLAT-118', title: '양식 개편', status: '할 일', due: '2026-12-04' },
  { key: 'QA-342', title: '알림 중복', status: '검토 중', due: '2026-12-11' },
  { key: 'DOC-55', title: '문서 개정', status: '완료', due: '2026-12-01' },
];
const github = [
  { ref: 'example/build-tools#42', title: 'PLAT-101 캐시 키 수정' },
  { ref: 'example/night-log#17', title: '재현 절차 정리', body: 'QA-342 의 재현 절차' },
  { ref: 'example/test-map#8', title: '정렬 수정' },
  { ref: 'example/test-map#11', title: 'UTF-8 이 아닌 파일 이름 처리' },
];
const todos = [
  { id: 't1', title: 'PLAT-101 재현 로그 첨부', due: '2026-12-07', done: false },
  { id: 't2', title: 'example/test-map#8 리뷰 의견 정리', due: null, done: false },
  { id: 't3', title: '회의실 예약', due: null, done: false },
  { id: 't4', title: 'ABC-999 없는 이슈 확인', due: null, done: false },
];
const build = () => buildCards({ ims, github, todos });
const byId = (cards, id) => cards.find((c) => c.id === id);

test('제목에 IMS 키가 있는 GitHub 항목은 그 IMS 카드에 붙는다', () => {
  const kids = byId(build(), 'PLAT-101').kids.map((k) => k.id);
  assert.deepEqual(kids, ['example/build-tools#42', 'own-t1']);
});

test('본문에만 IMS 키가 있어도 붙는다', () => {
  assert.deepEqual(byId(build(), 'QA-342').kids.map((k) => k.id), ['example/night-log#17']);
});

test('직접 적은 할 일은 org/repo#번호로 GitHub 카드에 붙는다', () => {
  assert.deepEqual(byId(build(), 'example/test-map#8').kids.map((k) => k.id), ['own-t2']);
});

test('모양만 맞고 수집한 목록에 없는 키에는 붙지 않는다', () => {
  const top = build().map((c) => c.id);
  assert.ok(top.includes('example/test-map#11'), 'UTF-8 은 IMS 키가 아니다');
  assert.ok(top.includes('own-t4'), '수집하지 않은 키는 엮지 않는다');
});

test('기한이 오늘이거나 지난 일은 집중에 올라가고, 완료한 일은 올라가지 않는다', () => {
  const cards = build();
  assert.equal(inFocus(byId(cards, 'PLAT-101'), {}, TODAY), true);
  assert.equal(inFocus(byId(cards, 'PLAT-118'), {}, TODAY), true);
  assert.equal(inFocus(byId(cards, 'QA-342'), {}, TODAY), false);
  assert.equal(inFocus(byId(cards, 'DOC-55'), {}, TODAY), false);
});

test('직접 올리고 내린 표시가 규칙보다 앞선다', () => {
  const cards = build();
  assert.equal(inFocus(byId(cards, 'QA-342'), { 'QA-342': true }, TODAY), true);
  assert.equal(inFocus(byId(cards, 'PLAT-101'), { 'PLAT-101': false }, TODAY), false);
});

test('집중 목록은 우선순위를 따르고, 카드가 올라가면 딸린 일은 따로 올리지 않는다', () => {
  const entries = focusEntries(build(), {}, TODAY, [{ id: 'PLAT-118', why: '기한 지남' }, { id: 'PLAT-101', why: '오늘 기한' }]);
  assert.deepEqual(entries.map((e) => e.card.id), ['PLAT-118', 'PLAT-101']);
  assert.equal(entries[0].why, '기한 지남');
});

test('부모가 집중에서 내려가면 기한이 된 딸린 일만 올라간다', () => {
  const entries = focusEntries(build(), { 'PLAT-101': false }, TODAY);
  assert.deepEqual(entries.map((e) => e.card.id), ['PLAT-118', 'own-t1']);
});

test('우선순위에 없는 일은 기한이 빠른 순서로 뒤에 붙는다', () => {
  const entries = focusEntries(build(), { 'QA-342': true }, TODAY, [{ id: 'PLAT-101' }]);
  assert.deepEqual(entries.map((e) => e.card.id), ['PLAT-101', 'PLAT-118', 'QA-342']);
});

test('열려 있는 일에는 집중에 올라간 카드와 완료한 카드가 빠진다', () => {
  const ids = openCards(build(), {}, TODAY).map((c) => c.id);
  assert.deepEqual(ids, ['QA-342', 'example/test-map#8', 'example/test-map#11', 'own-t3', 'own-t4']);
});

test('완료한 일은 기한이 지나도 늦은 것으로 보지 않는다', () => {
  const cards = build();
  assert.equal(isLate(byId(cards, 'PLAT-118'), TODAY), true);
  assert.equal(isLate(byId(cards, 'DOC-55'), TODAY), false);
});

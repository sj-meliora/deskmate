import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store, StoreError, parseNote, serializeNote } from '../server/store.js';
import { ROOT, resolveDataDir } from '../server/datadir.js';

function sampleStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deskmate-test-'));
  fs.cpSync(path.join(ROOT, 'sample'), dir, { recursive: true });
  return new Store(dir, { now: () => new Date('2026-12-07T09:00:00+09:00') });
}

test('노트는 머리말과 본문을 그대로 되살린다', () => {
  const note = { title: '제목: 콜론 포함', tags: ['배포', '캐시'], pinned: true, updated: '2026-12-06', body: '## 본문\n\n- 하나' };
  assert.deepEqual(parseNote(serializeNote(note)), note);
});

test('본문에 --- 줄이 있어도 머리말로 읽지 않는다', () => {
  const note = { title: '구분선', tags: [], pinned: false, updated: '2026-12-06', body: '위\n\n---\n\n아래' };
  assert.equal(parseNote(serializeNote(note)).body, note.body);
});

test('할 일을 추가하고, 완료하고, 지운다', () => {
  const store = sampleStore();
  const todo = store.addTodo({ title: '  새 할 일  ', due: '2026-12-10' });
  assert.equal(todo.title, '새 할 일');
  assert.equal(store.updateTodo(todo.id, { done: true }).done, true);
  store.deleteTodo(todo.id);
  assert.equal(store.todosFile().todos.some((t) => t.id === todo.id), false);
});

test('완료와 완료 취소는 이력에 남는다', () => {
  const store = sampleStore();
  const before = fs.readFileSync(store.file('history.jsonl'), 'utf8').trim().split('\n').length;
  store.updateTodo('t1', { done: true });
  store.updateTodo('t1', { done: true }); // 같은 상태로 다시 보내면 남기지 않는다.
  store.updateTodo('t1', { done: false });
  const lines = fs.readFileSync(store.file('history.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, before + 2);
  assert.deepEqual(lines.slice(-2).map((l) => l.type), ['todo.done', 'todo.reopened']);
});

test('잘못된 입력은 거절한다', () => {
  const store = sampleStore();
  assert.throws(() => store.addTodo({ title: '   ' }), StoreError);
  assert.throws(() => store.addTodo({ title: '할 일', due: '내일' }), StoreError);
  assert.throws(() => store.updateTodo('없는-id', { done: true }), (e) => e.status === 404);
  assert.throws(() => store.setFocus('PLAT-101', 'yes'), StoreError);
});

test('집중 표시는 올림, 내림, 규칙에 맡김을 구분해서 저장한다', () => {
  const store = sampleStore();
  store.setFocus('QA-342', true);
  store.setFocus('PLAT-101', false);
  assert.deepEqual(store.setFocus('example/test-map#8', null), { 'QA-342': true, 'PLAT-101': false });
});

test('노트는 종류별 폴더에 만들어지고, 종류 밖의 경로는 쓸 수 없다', () => {
  const store = sampleStore();
  const note = store.addNote({ type: 'work' });
  assert.ok(fs.existsSync(store.file('notes', 'work', `${note.id}.md`)));
  assert.throws(() => store.addNote({ type: 'public' }), StoreError);
  assert.throws(() => store.updateNote('work', '../../config', { body: 'x' }), StoreError);
});

test('노트를 고치면 고친 날짜가 바뀌고, 고정만 바꾸면 그대로다', () => {
  const store = sampleStore();
  assert.equal(store.updateNote('work', 'meeting-12w1', { pinned: true }).updated, '2026-12-02');
  const saved = store.updateNote('work', 'meeting-12w1', { body: '새 내용', tags: ['#회의', ' 주간 '] });
  assert.equal(saved.updated, '2026-12-07');
  assert.deepEqual(saved.tags, ['회의', '주간']);
  assert.equal(store.notes().find((n) => n.id === 'meeting-12w1').body, '새 내용');
});

test('다른 날에 정한 우선순위는 내려주지 않는다', () => {
  const store = sampleStore();
  assert.equal(store.state('sample').priority.length, 4);
  const later = new Store(store.dir, { now: () => new Date('2026-12-08T09:00:00+09:00') });
  assert.deepEqual(later.state('sample').priority, []);
});

test('data 폴더가 없으면 샘플을 임시 폴더에 복사해서 쓴다', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'deskmate-root-'));
  fs.cpSync(path.join(ROOT, 'sample'), path.join(root, 'sample'), { recursive: true });
  const sample = await resolveDataDir({ env: {}, root });
  assert.equal(sample.mode, 'sample');
  assert.notEqual(sample.dir, path.join(root, 'sample'));
  assert.ok(fs.existsSync(path.join(sample.dir, 'todos.json')));
  fs.mkdirSync(path.join(root, 'data'));
  assert.deepEqual(await resolveDataDir({ env: {}, root }), { dir: path.join(root, 'data'), mode: 'data' });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ClaudeChat, claudeArgs, needsInhouse } from '../server/chat.js';
import { createServer } from '../server/main.js';
import { Store } from '../server/store.js';
import { ROOT } from '../server/datadir.js';

// 실제 Claude Code 는 띄우지 않고, 출력 모양을 흉내 낸 가짜 실행 파일로 확인한다 (DP-17).
const FAKE = path.join(ROOT, 'test', 'fixtures', 'fake-claude.js');

function fakeChat() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deskmate-chat-'));
  fs.cpSync(path.join(ROOT, 'sample'), dir, { recursive: true });
  const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'deskmate-chatlog-')), 'calls.jsonl');
  const chat = new ClaudeChat({ cwd: dir, command: process.execPath, baseArgs: [FAKE], env: { ...process.env, FAKE_CLAUDE_LOG: log } });
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  return { chat, dir, calls };
}

async function ask(chat, text, signal) {
  const events = [];
  const result = await chat.send(text, (ev) => events.push(ev), signal);
  return { events, result, text: events.filter((e) => e.type === 'text').map((e) => e.text).join('') };
}

test('IMS · Confluence · 주간 보고가 들어간 메시지는 사내 모델로 넘길 것으로 본다', () => {
  for (const t of ['IMS 에 task 추가해 줘', 'ims 이슈 본문 읽어 줘', 'Confluence 페이지 고쳐 줘', '주간 보고 써 줘', '주간보고 초안', 'Jira 에 등록해 줘']) assert.equal(needsInhouse(t), true, t);
  for (const t of ['오늘은 뭐부터 할까?', 'PLAT-101 어떻게 됐어?', '노트 정리해 줘', 'claims 문서 찾아 줘']) assert.equal(needsInhouse(t), false, t);
});

test('명령 실행과 네트워크 도구 없이, notes/ 와 todos.json 만 쓸 수 있게 실행한다', () => {
  const args = claudeArgs(null);
  assert.equal(args[args.indexOf('--tools') + 1], 'Read,Glob,Grep,Edit,Write');
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'dontAsk');
  assert.ok(args.includes('--strict-mcp-config'));
  // 읽기 도구를 이름만으로 허용하면 작업 폴더 밖까지 읽을 수 있어서, 쓰기 규칙만 둔다.
  assert.deepEqual(args.slice(args.indexOf('--allowedTools') + 1), ['Edit(notes/**)', 'Edit(todos.json)']);
  assert.ok(!args.includes('--resume'));
  assert.match(claudeArgs(null, new Date(2026, 11, 7, 9, 5))[args.indexOf('--append-system-prompt') + 1], /2026-12-07T09:05[+-]\d\d:\d\d/);
});

test('답을 조각으로 흘려보내고, 다음 메시지는 같은 세션으로 이어 간다', async () => {
  const { chat, calls } = fakeChat();
  const first = await ask(chat, '안녕');
  assert.deepEqual(first.events.filter((e) => e.type === 'text').map((e) => e.text), ['답: ', '안녕']);
  assert.deepEqual(first.result, { changed: false, ok: true });
  await ask(chat, '-p 로 시작하는 메시지');
  const [a, b] = calls();
  assert.ok(!a.args.includes('--resume'));
  assert.equal(b.args[b.args.indexOf('--resume') + 1], 'sess-1');
  assert.equal(b.prompt, '-p 로 시작하는 메시지', '메시지는 인자가 아니라 표준 입력으로 간다');
  assert.ok(!b.args.includes('-p 로 시작하는 메시지'));

  chat.reset();
  await ask(chat, '새로');
  assert.ok(!calls()[2].args.includes('--resume'), '새 대화는 이전 세션을 잇지 않는다');
});

test('넘기라는 표시는 화면에 보내지 않고 handoff 로 알린다', async () => {
  const { chat } = fakeChat();
  const { events, text } = await ask(chat, '이건 넘겨');
  assert.equal(text, '');
  assert.ok(events.some((e) => e.type === 'handoff'));
});

test('파일을 고치는 도구를 썼으면 changed 로 알린다', async () => {
  const { chat } = fakeChat();
  const { events, result, text } = await ask(chat, '할 일 고쳐');
  assert.equal(result.changed, true);
  assert.deepEqual(events.find((e) => e.type === 'tool'), { type: 'tool', name: 'Edit', target: 'todos.json' });
  assert.equal(text, '고쳤어요.');
});

test('조각 없이 완성된 글만 와도 답을 보여준다', async () => {
  const { chat } = fakeChat();
  assert.equal((await ask(chat, '통째로')).text, '한 번에 온 답');
});

test('Claude Code 가 실패하면 이유를 error 로 알리고, 다음 메시지를 받을 수 있다', async () => {
  const { chat } = fakeChat();
  const failed = await ask(chat, '실패');
  assert.equal(failed.result.ok, false);
  assert.match(failed.events.find((e) => e.type === 'error').message, /한도를 넘었어요/);
  const died = await ask(chat, '죽어');
  assert.match(died.events.find((e) => e.type === 'error').message, /종료 코드 3.*로그인이 필요해요/);
  assert.equal(chat.busy, false);
  assert.equal((await ask(chat, '다시')).text, '답: 다시');
});

test('실행 파일이 없으면 설치를 확인하라고 알린다', async () => {
  const chat = new ClaudeChat({ cwd: os.tmpdir(), command: path.join(os.tmpdir(), 'deskmate-no-such-claude') });
  const { events, result } = await ask(chat, '안녕');
  assert.equal(result.ok, false);
  assert.match(events.find((e) => e.type === 'error').message, /찾지 못했어요/);
  assert.equal(chat.busy, false);
});

test('답하는 중에는 다음 메시지를 받지 않고, 멈추면 프로세스를 끝낸다', async () => {
  const { chat } = fakeChat();
  const stop = new AbortController();
  const pending = ask(chat, '기다려', stop.signal);
  assert.throws(() => chat.send('끼어들기', () => {}), /답하는 중/);
  stop.abort();
  const { events, result } = await pending;
  assert.equal(result.ok, false);
  assert.match(events.find((e) => e.type === 'error').message, /멈췄어요/);
  assert.equal(chat.busy, false);
});

// ── 서버 경로 ──────────────────────────────────────────
async function startServer({ withChat = true } = {}) {
  const { chat, dir, calls } = fakeChat();
  let touched = 0;
  const sync = { touch: () => { touched += 1; }, status: () => ({ state: 'synced' }), syncNow: async () => ({ state: 'synced' }) };
  const server = createServer({ store: new Store(dir), mode: 'data', sync, chat: withChat ? chat : null });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (body) => {
    const res = await fetch(`${base}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const raw = await res.text();
    const events = res.headers.get('content-type').includes('ndjson') ? raw.trim().split('\n').map((l) => JSON.parse(l)) : [];
    return { status: res.status, events, raw };
  };
  return { server, base, post, calls, touched: () => touched };
}

test('POST /api/chat 은 답을 한 줄에 사건 하나씩 내려준다', async (t) => {
  const { server, post, touched } = await startServer();
  t.after(() => server.close());
  const { status, events } = await post({ text: '안녕' });
  assert.equal(status, 200);
  assert.deepEqual(events, [{ type: 'text', text: '답: ' }, { type: 'text', text: '안녕' }, { type: 'done', changed: false }]);
  assert.equal(touched(), 0);
  const edited = await post({ text: '할 일 고쳐' });
  assert.deepEqual(edited.events.at(-1), { type: 'done', changed: true });
  assert.equal(touched(), 1, 'Claude 가 파일을 고쳤으면 커밋할 것이 생겼다고 알린다');
});

test('사내 모델로 가야 하는 메시지는 Claude 에게 보내지 않는다', async (t) => {
  const { server, post, calls } = await startServer();
  t.after(() => server.close());
  const handoff = await post({ text: 'IMS 에 task 추가해 줘' });
  assert.deepEqual(handoff.events, [{ type: 'handoff' }, { type: 'done', changed: false }]);
  const inhouse = await post({ text: 'IMS 에 task 추가해 줘', model: 'inhouse' });
  assert.equal(inhouse.events[0].type, 'notice');
  assert.match(inhouse.events[0].text, /아직 연결하지 않았어요/);
  assert.equal(calls().length, 0, 'Claude Code 를 띄우지 않았다');
});

test('빈 메시지는 400, 연결이 없으면 503 으로 답하고, 새 대화는 세션을 끊는다', async (t) => {
  const { server, base, post, calls } = await startServer();
  t.after(() => server.close());
  assert.equal((await post({ text: '  ' })).status, 400);
  await post({ text: '하나' });
  await post({ text: '둘' });
  const del = await fetch(`${base}/api/chat`, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(del.status, 200);
  await post({ text: '셋' });
  assert.deepEqual(calls().map((c) => c.args.includes('--resume')), [false, true, false]);

  const bare = await startServer({ withChat: false });
  t.after(() => bare.server.close());
  assert.equal((await bare.post({ text: '안녕' })).status, 503);
  assert.equal((await bare.post({ text: '주간 보고 써 줘' })).events[0].type, 'handoff', '넘기라는 안내는 연결이 없어도 한다');
});

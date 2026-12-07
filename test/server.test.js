import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../server/main.js';
import { Store } from '../server/store.js';
import { ROOT } from '../server/datadir.js';

async function start() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deskmate-test-'));
  fs.cpSync(path.join(ROOT, 'sample'), dir, { recursive: true });
  const server = createServer({ store: new Store(dir, { now: () => new Date('2026-12-07T09:00:00+09:00') }), mode: 'sample' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const json = (method, url, body, headers = { 'content-type': 'application/json' }) =>
    fetch(base + url, { method, headers: body === undefined ? {} : headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { server, base, json, dir };
}

test('상태를 한 번에 내려준다', async (t) => {
  const { server, json } = await start();
  t.after(() => server.close());
  const state = await (await json('GET', '/api/state')).json();
  assert.equal(state.mode, 'sample');
  assert.equal(state.today, '2026-12-07');
  assert.equal(state.ims.length, 5);
  assert.equal(state.notes.length, 5);
  assert.ok(state.sync.ims && state.sync.github);
});

test('할 일을 추가하면 다음 상태에 보인다', async (t) => {
  const { server, json } = await start();
  t.after(() => server.close());
  const res = await json('POST', '/api/todos', { title: 'PLAT-97 일정 묻기' });
  assert.equal(res.status, 201);
  const state = await (await json('GET', '/api/state')).json();
  assert.ok(state.todos.some((x) => x.title === 'PLAT-97 일정 묻기'));
});

test('잘못된 입력에는 이유를 담아 400 으로 답한다', async (t) => {
  const { server, json } = await start();
  t.after(() => server.close());
  const res = await json('POST', '/api/todos', { title: '' });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /제목/);
});

test('JSON 이 아닌 요청과 다른 출처의 요청은 받지 않는다', async (t) => {
  const { server, json } = await start();
  t.after(() => server.close());
  assert.equal((await json('POST', '/api/todos', { title: 'x' }, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await json('POST', '/api/todos', { title: 'x' }, { 'content-type': 'application/json', origin: 'https://evil.example.com' })).status, 403);
});

test('다른 이름으로 부르는 요청은 받지 않는다', async (t) => {
  const { server } = await start();
  t.after(() => server.close());
  const status = await new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: server.address().port, path: '/api/state', headers: { host: 'evil.example.com' } }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.end();
  });
  assert.equal(status, 403);
});

test('화면 파일은 내보내고, 데이터와 서버 코드는 주소로 읽을 수 없다', async (t) => {
  const { server, base } = await start();
  t.after(() => server.close());
  assert.equal((await fetch(`${base}/`)).status, 200);
  assert.equal((await fetch(`${base}/shared/rules.js`)).status, 200);
  assert.equal((await fetch(`${base}/server/main.js`)).status, 404);
  assert.equal((await fetch(`${base}/sample/todos.json`)).status, 404);
  assert.equal((await fetch(`${base}/web/..%2Fserver%2Fmain.js`)).status, 404);
});

test('데이터를 바꾼 요청만 커밋할 것이 생겼다고 알린다', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deskmate-test-'));
  fs.cpSync(path.join(ROOT, 'sample'), dir, { recursive: true });
  let touched = 0;
  const sync = { touch: () => { touched += 1; }, status: () => ({ state: 'pending', unpushed: 1 }), syncNow: async () => ({ state: 'synced', unpushed: 0 }) };
  const server = createServer({ store: new Store(dir), mode: 'data', sync });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (url, body) => fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  assert.equal((await (await fetch(`${base}/api/state`)).json()).save.state, 'pending');
  assert.equal(touched, 0, '읽기만 하면 알리지 않는다');
  await post('/api/todos', { title: '' });
  assert.equal(touched, 0, '거절된 요청은 알리지 않는다');
  await post('/api/todos', { title: '할 일' });
  assert.equal(touched, 1);
  assert.equal((await (await post('/api/sync', {})).json()).state, 'synced');
});

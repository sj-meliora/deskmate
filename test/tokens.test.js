import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../server/main.js';
import { Store } from '../server/store.js';
import { ROOT } from '../server/datadir.js';
import { GitCredentials, MemoryCredentials, Tokens, connectionsOf, hostOf } from '../server/tokens.js';

const CONFIG = { ims: { url: 'https://ims.example.com/jira' }, confluence: {}, model: { url: 'bad host' }, github: { hosts: ['github.example.com', 'code.example.org', 'github.example.com'] } };
const tokensWith = (opts = {}) => new Tokens({ config: () => CONFIG, credentials: new MemoryCredentials(), now: () => new Date('2026-12-08T09:00:00Z'), ...opts });

test('주소에서 호스트만 꺼내고, 형식이 맞지 않으면 버린다', () => {
  assert.equal(hostOf('https://IMS.example.com:8443/jira'), 'ims.example.com:8443');
  assert.equal(hostOf('github.example.com'), 'github.example.com');
  assert.equal(hostOf('a\nhost=evil.example.com'), null);
  assert.equal(hostOf('bad host'), null);
  assert.equal(hostOf(''), null);
});

test('설정에서 연결의 목록을 만든다. GitHub 호스트는 여럿일 수 있다', () => {
  const list = connectionsOf(CONFIG);
  assert.deepEqual(list.map((c) => c.id), ['ims', 'confluence', 'model', 'github:github.example.com', 'github:code.example.org']);
  assert.equal(list[0].host, 'ims.example.com');
  assert.deepEqual([list[1].host, list[1].configured], [null, false]);
  assert.deepEqual([list[2].host, list[2].configured], [null, true]);
  assert.deepEqual(connectionsOf({}).map((c) => c.id), ['ims', 'confluence', 'model']);
});

test('토큰을 넣으면 들어 있다고만 알려 주고, 값은 돌려주지 않는다', async () => {
  const tokens = tokensWith({ memoryOnly: true });
  const saved = await tokens.save('ims', '  secret-ims-token  ');
  assert.equal(saved.has, true);
  assert.equal(saved.canCheck, false);
  const listed = await tokens.list();
  assert.equal(listed.storage, 'sample');
  assert.ok(!JSON.stringify(listed).includes('secret-ims-token'));
  assert.equal(await tokens.read('ims'), 'secret-ims-token');
  assert.equal((await tokens.remove('ims')).has, false);
  assert.equal(await tokens.read('ims'), null);
});

test('GitHub 토큰은 넣자마자 확인하고, 호스트마다 따로 둔다', async () => {
  const calls = [];
  const fetchFn = async (url, init) => { calls.push([url, init.headers.authorization]); return url.includes('code.example.org') ? { status: 401, json: async () => ({}) } : { status: 200, json: async () => ({ login: 'sample-user' }) }; };
  const tokens = tokensWith({ memoryOnly: true, fetchFn });
  const a = await tokens.save('github:github.example.com', 'tok-a');
  const b = await tokens.save('github:code.example.org', 'tok-b');
  assert.deepEqual(calls, [['https://github.example.com/api/v3/user', 'Bearer tok-a'], ['https://code.example.org/api/v3/user', 'Bearer tok-b']]);
  assert.deepEqual([a.check.ok, a.check.detail], [true, 'sample-user 계정으로 확인했어요']);
  assert.equal(b.check.ok, false);
  assert.equal(a.check.at, '2026-12-08T09:00:00.000Z');
  // 지우면 확인 결과도 함께 사라진다.
  assert.equal((await tokens.remove('github:code.example.org')).check, null);
});

test('연결하지 못해도 오류로 끝나지 않고, 실패했다고 기록한다', async () => {
  const tokens = tokensWith({ memoryOnly: true, fetchFn: async () => { throw new Error('ENOTFOUND'); } });
  const item = await tokens.save('github:github.example.com', 'tok');
  assert.equal(item.has, true);
  assert.equal(item.check.ok, false);
});

test('잘못된 요청은 거절한다', async () => {
  const tokens = tokensWith({ memoryOnly: true });
  await assert.rejects(tokens.save('nope', 'x'), { status: 404 });
  await assert.rejects(tokens.save('confluence', 'x'), { status: 400 }); // 주소가 설정에 없다
  await assert.rejects(tokens.save('model', 'x'), { status: 400 }); // 주소의 형식이 맞지 않는다
  await assert.rejects(tokens.save('ims', ''), { status: 400 });
  await assert.rejects(tokens.save('ims', 'a\npassword=b'), { status: 400 });
  await assert.rejects(tokens.check('ims'), { status: 400 }); // 확인하는 방법이 없다
  await assert.rejects(tokens.check('github:github.example.com'), { status: 400 }); // 저장된 토큰이 없다
});

test('자격 증명 도우미가 없으면 실행하는 동안에만 기억한다', async () => {
  const none = { available: async () => false, get: async () => { throw new Error('쓰면 안 된다'); } };
  const tokens = new Tokens({ config: () => CONFIG, credentials: none });
  assert.equal((await tokens.list()).storage, 'memory');
  assert.equal((await tokens.save('ims', 'tok')).has, true);
});

test('git 의 자격 증명 저장소에 호스트별로 저장하고 지운다', async (t) => {
  // 실제 PC 의 설정을 건드리지 않도록, 임시 폴더를 HOME 으로 삼아 파일에 저장하는 도우미를 쓴다.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'deskmate-cred-'));
  const old = { HOME: process.env.HOME, XDG: process.env.XDG_CONFIG_HOME, G: process.env.GIT_CONFIG_GLOBAL, S: process.env.GIT_CONFIG_NOSYSTEM };
  Object.assign(process.env, { HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), GIT_CONFIG_GLOBAL: path.join(home, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1' });
  t.after(() => { for (const [k, v] of [['HOME', old.HOME], ['XDG_CONFIG_HOME', old.XDG], ['GIT_CONFIG_GLOBAL', old.G], ['GIT_CONFIG_NOSYSTEM', old.S]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  const cred = new GitCredentials();
  assert.equal(await cred.available(), false);
  assert.equal(await cred.get('ims.example.com'), null);
  execFileSync('git', ['config', '--global', 'credential.helper', `store --file=${path.join(home, 'creds')}`]);
  assert.equal(await cred.available(), true);
  assert.equal(await cred.set('ims.example.com', 'tok-1'), true);
  assert.equal(await cred.set('github.example.com', 'tok-2'), true);
  assert.equal((await cred.get('ims.example.com')).token, 'tok-1');
  assert.equal(await cred.set('ims.example.com', 'tok-3'), true);
  assert.equal((await cred.get('ims.example.com')).token, 'tok-3');
  await cred.remove('ims.example.com');
  assert.equal(await cred.get('ims.example.com'), null);
  assert.equal((await cred.get('github.example.com')).token, 'tok-2');
});

test('토큰 API 는 값을 받기만 하고 돌려주지 않는다', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deskmate-test-'));
  fs.cpSync(path.join(ROOT, 'sample'), dir, { recursive: true });
  const store = new Store(dir);
  const tokens = new Tokens({ config: () => store.config(), memoryOnly: true, fetchFn: async () => ({ status: 200, json: async () => ({ login: 'sample-user' }) }) });
  const server = createServer({ store, mode: 'sample', tokens });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, url, body) => fetch(base + url, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const first = await (await call('GET', '/api/tokens')).json();
  assert.deepEqual(first.items.map((i) => [i.id, i.has]), [['ims', false], ['confluence', false], ['model', false], ['github:github.example.com', false], ['github:code.example.org', false]]);
  const put = await call('PUT', `/api/tokens/${encodeURIComponent('github:github.example.com')}`, { token: 'very-secret' });
  assert.equal(put.status, 200);
  const text = await put.text();
  assert.ok(!text.includes('very-secret'));
  assert.equal(JSON.parse(text).check.ok, true);
  assert.ok(!(await (await call('GET', '/api/tokens')).text()).includes('very-secret'));
  assert.equal((await call('PUT', '/api/tokens/ims', { token: '' })).status, 400);
  assert.equal((await call('POST', '/api/tokens/ims/check', {})).status, 400);
  assert.equal((await (await call('DELETE', `/api/tokens/${encodeURIComponent('github:github.example.com')}`, {})).json()).has, false);
});

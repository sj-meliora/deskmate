import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { initData, resolveDataDir } from '../server/datadir.js';
import { DataSync } from '../server/sync.js';
import { isPublicRemote } from '../server/git.js';
import { ROOT } from '../server/datadir.js';

// 이 PC 의 git 설정에 기대지 않도록 이름과 서명 설정을 테스트 안에서 정한다.
Object.assign(process.env, {
  GIT_AUTHOR_NAME: 'tester', GIT_AUTHOR_EMAIL: 'tester@example.com',
  GIT_COMMITTER_NAME: 'tester', GIT_COMMITTER_EMAIL: 'tester@example.com',
  GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1',
});

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `deskmate-${name}-`));

/** 사내 저장소를 흉내 낸 원격과, 그것을 받은 PC 한 대를 만든다. */
function setup() {
  const remote = tmp('remote');
  sh(remote, 'init', '--bare', '--quiet', '--initial-branch=main');
  const pc = clone(remote);
  fs.cpSync(path.join(ROOT, 'sample'), path.join(pc, 'sample'), { recursive: true });
  fs.writeFileSync(path.join(pc, '.gitignore'), 'data/\n');
  sh(pc, 'add', '-A'); sh(pc, 'commit', '--quiet', '-m', 'code'); sh(pc, 'push', '--quiet', 'origin', 'HEAD:main');
  return { remote, pc };
}
function clone(remote) {
  const dir = tmp('pc');
  sh(dir, 'clone', '--quiet', remote, '.');
  return dir;
}
const sync = (dir) => new DataSync(path.join(dir, 'data'), { commitDelayMs: 0, pushIntervalMs: 0 });
const write = (dir, rel, text) => { const f = path.join(dir, 'data', rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const read = (dir, rel) => fs.readFileSync(path.join(dir, 'data', rel), 'utf8');

test('github.com 원격을 알아본다', () => {
  assert.equal(isPublicRemote('https://github.com/a/b.git'), true);
  assert.equal(isPublicRemote('git@github.com:a/b.git'), true);
  assert.equal(isPublicRemote('ssh://git@github.com/a/b.git'), true);
  assert.equal(isPublicRemote('https://ghe.example.com/a/b.git'), false);
  assert.equal(isPublicRemote('git@ghe.example.com:a/b.git'), false);
  assert.equal(isPublicRemote('/srv/git/repo.git'), false);
  assert.equal(isPublicRemote(null), false);
});

test('원격이 github.com 이면 데이터 브랜치를 만들지 않는다', async () => {
  const { pc } = setup();
  sh(pc, 'remote', 'set-url', 'origin', 'https://github.com/example/deskmate.git');
  await assert.rejects(initData({ root: pc }), /github\.com/);
  assert.equal(fs.existsSync(path.join(pc, 'data')), false);
});

test('데이터 브랜치는 코드와 이력을 공유하지 않고, 코드 파일을 담지 않는다', async () => {
  const { pc } = setup();
  await initData({ root: pc });
  assert.equal(sh(path.join(pc, 'data'), 'rev-parse', '--abbrev-ref', 'HEAD'), 'data');
  assert.equal(sh(path.join(pc, 'data'), 'rev-list', '--count', 'HEAD'), '1');
  assert.deepEqual(fs.readdirSync(path.join(pc, 'data')).sort(), ['.git', '.gitattributes', 'config.json', 'todos.json']);
  assert.equal(sh(pc, 'status', '--porcelain'), '', 'main 에서는 data/ 가 보이지 않는다');
});

test('저장한 내용을 커밋해서 올리고, 다른 PC 는 실행할 때 그 브랜치를 펼쳐 받는다', async () => {
  const { remote, pc } = setup();
  await initData({ root: pc });
  const a = sync(pc);
  await a.start();
  write(pc, 'notes/work/n1.md', '첫 노트\n');
  a.touch();
  const status = await a.syncNow();
  assert.equal(status.state, 'synced');
  assert.equal(status.unpushed, 0);
  assert.ok(status.lastPushedAt);

  const pc2 = clone(remote);
  const resolved = await resolveDataDir({ env: {}, root: pc2 });
  assert.equal(resolved.mode, 'data');
  assert.equal(resolved.attached, true);
  assert.equal(read(pc2, 'notes/work/n1.md'), '첫 노트\n');
});

test('두 PC 가 서로 다른 파일을 고치면 둘 다 남는다', async () => {
  const { remote, pc } = setup();
  await initData({ root: pc });
  const a = sync(pc); await a.start(); await a.syncNow();
  const pc2 = clone(remote); await resolveDataDir({ env: {}, root: pc2 });
  const b = sync(pc2); await b.start();

  write(pc, 'notes/work/a.md', 'A\n'); await a.syncNow();
  write(pc2, 'notes/work/b.md', 'B\n');
  assert.equal((await b.syncNow()).state, 'synced');
  assert.equal(read(pc2, 'notes/work/a.md'), 'A\n');
  await a.syncNow();
  assert.equal(read(pc, 'notes/work/b.md'), 'B\n');
});

test('이력은 양쪽에서 덧붙인 줄을 모두 남긴다', async () => {
  const { remote, pc } = setup();
  await initData({ root: pc });
  write(pc, 'history.jsonl', '{"at":"1"}\n');
  const a = sync(pc); await a.start(); await a.syncNow();
  const pc2 = clone(remote); await resolveDataDir({ env: {}, root: pc2 });
  const b = sync(pc2); await b.start();

  fs.appendFileSync(path.join(pc, 'data', 'history.jsonl'), '{"at":"2","from":"A"}\n'); await a.syncNow();
  fs.appendFileSync(path.join(pc2, 'data', 'history.jsonl'), '{"at":"3","from":"B"}\n');
  assert.equal((await b.syncNow()).state, 'synced');
  const lines = read(pc2, 'history.jsonl').trim().split('\n');
  assert.equal(lines.length, 3);
  assert.ok(lines.some((l) => l.includes('"A"')) && lines.some((l) => l.includes('"B"')));
});

test('수집 결과가 겹치면 더 나중에 수집한 쪽을 택한다', async () => {
  const { remote, pc } = setup();
  await initData({ root: pc });
  write(pc, 'collected/ims.json', '{"fetchedAt":"2026-12-07T02:00:00Z","items":[]}\n');
  const a = sync(pc); await a.start(); await a.syncNow();
  const pc2 = clone(remote); await resolveDataDir({ env: {}, root: pc2 });
  const b = sync(pc2); await b.start();

  write(pc, 'collected/ims.json', '{"fetchedAt":"2026-12-08T02:00:00Z","items":["밤사이"]}\n'); await a.syncNow();
  write(pc2, 'collected/ims.json', '{"fetchedAt":"2026-12-08T09:00:00Z","items":["아침"]}\n');
  assert.equal((await b.syncNow()).state, 'synced');
  assert.match(read(pc2, 'collected/ims.json'), /아침/);

  write(pc2, 'collected/ims.json', '{"fetchedAt":"2026-12-09T09:00:00Z","items":["B 최신"]}\n'); await b.syncNow();
  write(pc, 'collected/ims.json', '{"fetchedAt":"2026-12-08T12:00:00Z","items":["A 예전"]}\n');
  assert.equal((await a.syncNow()).state, 'synced');
  assert.match(read(pc, 'collected/ims.json'), /B 최신/);
});

test('같은 노트를 양쪽에서 고치면 합치지 않고 알리며, 내 변경은 그대로 둔다', async () => {
  const { remote, pc } = setup();
  await initData({ root: pc });
  write(pc, 'notes/work/n1.md', '처음\n');
  const a = sync(pc); await a.start(); await a.syncNow();
  const pc2 = clone(remote); await resolveDataDir({ env: {}, root: pc2 });
  const b = sync(pc2); await b.start();

  write(pc, 'notes/work/n1.md', 'A 가 고침\n'); await a.syncNow();
  write(pc2, 'notes/work/n1.md', 'B 가 고침\n');
  const status = await b.syncNow();
  assert.equal(status.state, 'conflict');
  assert.match(status.message, /notes\/work\/n1\.md/);
  assert.equal(read(pc2, 'notes/work/n1.md'), 'B 가 고침\n');
  assert.equal(sh(path.join(pc2, 'data'), 'status', '--porcelain'), '', '얹다 만 상태로 남지 않는다');
  assert.equal(sh(remote, 'show', 'data:notes/work/n1.md'), 'A 가 고침');
});

test('원격에 닿지 못해도 커밋은 남고, 다시 닿으면 올라간다', async () => {
  const { remote, pc } = setup();
  await initData({ root: pc });
  const a = sync(pc); await a.start(); await a.syncNow();
  sh(pc, 'remote', 'set-url', 'origin', path.join(os.tmpdir(), 'deskmate-없는-저장소'));
  write(pc, 'notes/work/n1.md', '오프라인에서 씀\n');
  const off = await a.syncNow();
  assert.equal(off.state, 'offline');
  assert.equal(off.unpushed, 1);
  sh(pc, 'remote', 'set-url', 'origin', remote);
  assert.equal((await a.syncNow()).state, 'synced');
  assert.equal(sh(remote, 'show', 'data:notes/work/n1.md'), '오프라인에서 씀');
});

test('git 으로 관리되지 않는 폴더는 파일로만 저장한다', async () => {
  const dir = tmp('plain');
  const s = new DataSync(dir, { commitDelayMs: 0, pushIntervalMs: 0 });
  await s.start();
  assert.equal(s.status().state, 'local-only');
  assert.equal((await s.syncNow()).state, 'local-only');
});

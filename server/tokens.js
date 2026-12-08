// 연결에 쓰는 토큰을 보관하고 확인한다 (FR-35, DP-9, DP-24).
// 토큰은 git 의 자격 증명 저장소에만 두고, 저장소의 어느 파일에도 쓰지 않는다. 화면으로는 값을 돌려주지 않는다.

import { spawn } from 'node:child_process';
import { StoreError } from './store.js';

const KIND_NAME = { ims: 'IMS', confluence: 'Confluence', model: '사내 모델', github: 'GitHub' };
const HOST_RE = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/i;
const MAX_TOKEN = 4096;

/** 주소나 호스트 이름에서 호스트만 꺼낸다. 형식이 맞지 않으면 null 이다. 자격 증명 저장소에 넘기는 값이라서 엄격하게 본다. */
export function hostOf(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  let host = text;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    try { host = new URL(text).host; } catch { return null; }
  }
  host = host.toLowerCase();
  return HOST_RE.test(host) ? host : null;
}

/**
 * 설정에서 토큰이 필요한 연결의 목록을 만든다 (DP-24). 주소는 설정 파일에서, 토큰은 화면에서 다룬다.
 * 읽는 항목: ims.url, confluence.url, model.url, github.hosts (호스트 이름의 배열).
 * 설정의 형식이 바뀌면 이 함수만 고치면 된다.
 */
export function connectionsOf(config = {}) {
  const list = [];
  for (const kind of ['ims', 'confluence', 'model']) {
    const raw = config[kind] && config[kind].url;
    list.push({ id: kind, kind, name: KIND_NAME[kind], host: hostOf(raw), configured: Boolean(raw) });
  }
  const hosts = config.github && Array.isArray(config.github.hosts) ? config.github.hosts : [];
  const seen = new Set();
  for (const raw of hosts) {
    const host = hostOf(raw);
    const id = `github:${host || String(raw)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    list.push({ id, kind: 'github', name: KIND_NAME.github, host, configured: true });
  }
  return list;
}

/** 토큰이 동작하는지 확인하는 함수들. 연결의 종류마다 하나씩 두고, 없는 종류는 "확인하지 않음"으로 보여준다. */
export const CHECKERS = {
  /** GitHub: 토큰의 주인을 물어본다. github.com 과 GitHub Enterprise 의 주소가 다르다. */
  async github({ host, token, fetchFn }) {
    const url = host === 'github.com' ? 'https://api.github.com/user' : `https://${host}/api/v3/user`;
    const res = await fetchFn(url, { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'deskmate' }, signal: AbortSignal.timeout(8000) });
    if (res.status === 200) {
      const body = await res.json().catch(() => ({}));
      return { ok: true, detail: body && body.login ? `${body.login} 계정으로 확인했어요` : '확인했어요' };
    }
    if (res.status === 401) return { ok: false, detail: '토큰이 맞지 않거나 만료됐어요' };
    if (res.status === 403) return { ok: false, detail: '토큰의 권한이 부족하거나 접근이 막혔어요' };
    return { ok: false, detail: `확인하지 못했어요 (응답 ${res.status})` };
  },
  // IMS · Confluence · 사내 모델은 호출 형식이 정해지면(DQ1, DQ4) 여기에 같은 모양으로 더한다.
};

function runGit(args, input) {
  return new Promise((resolve) => {
    // 암호를 묻는 창이 떠서 서버가 멈추지 않도록, 물어야 하는 상황이면 바로 실패하게 한다.
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
    delete env.GIT_ASKPASS;
    delete env.SSH_ASKPASS;
    const child = spawn('git', ['-c', 'core.askPass=', ...args], { env, stdio: ['pipe', 'pipe', 'ignore'] });
    let out = '';
    const timer = setTimeout(() => child.kill(), 10000);
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', () => { clearTimeout(timer); resolve({ ok: false, out: '' }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ ok: code === 0, out }); });
    child.stdin.on('error', () => {});
    child.stdin.end(input || '');
  });
}

const fields = (obj) => `${Object.entries(obj).map(([k, v]) => `${k}=${v}`).join('\n')}\n\n`;
const parse = (out) => Object.fromEntries(out.split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));

/** git 의 자격 증명 저장소. 호스트마다 토큰 하나를 둔다. */
export class GitCredentials {
  constructor({ run = runGit } = {}) { this.run = run; }

  /** 자격 증명 도우미가 설정되어 있는지 본다. 없으면 저장해도 남지 않는다 (DP-9 의 한계). */
  async available() {
    const r = await this.run(['config', '--get-all', 'credential.helper']);
    return r.ok && r.out.trim() !== '';
  }

  async get(host) {
    const r = await this.run(['credential', 'fill'], fields({ protocol: 'https', host }));
    if (!r.ok) return null;
    const got = parse(r.out);
    return got.password ? { username: got.username || '', token: got.password } : null;
  }

  async set(host, token) {
    // GitHub 처럼 git 이 이미 쓰고 있는 계정 이름이 있으면 그대로 두고, 토큰만 바꾼다.
    const old = await this.get(host);
    const username = (old && old.username) || 'deskmate';
    if (old) await this.run(['credential', 'reject'], fields({ protocol: 'https', host }));
    const r = await this.run(['credential', 'approve'], fields({ protocol: 'https', host, username, password: token }));
    return r.ok;
  }

  async remove(host) {
    const r = await this.run(['credential', 'reject'], fields({ protocol: 'https', host }));
    return r.ok;
  }
}

/** 실행하는 동안에만 기억하는 저장소. 샘플 데이터로 동작할 때와 자격 증명 도우미가 없을 때 쓴다. */
export class MemoryCredentials {
  constructor() { this.map = new Map(); }
  async available() { return true; }
  async get(host) { return this.map.has(host) ? { username: 'deskmate', token: this.map.get(host) } : null; }
  async set(host, token) { this.map.set(host, token); return true; }
  async remove(host) { this.map.delete(host); return true; }
}

export class Tokens {
  /**
   * @param {object} opts
   * @param {() => object} opts.config 설정을 읽는 함수
   * @param {boolean} [opts.memoryOnly] 샘플 데이터로 동작할 때는 PC 의 자격 증명 저장소를 건드리지 않는다
   */
  constructor({ config, memoryOnly = false, credentials = new GitCredentials(), fetchFn = fetch, checkers = CHECKERS, now = () => new Date() }) {
    this.config = config;
    this.memory = new MemoryCredentials();
    this.git = credentials;
    this.memoryOnly = memoryOnly;
    this.fetchFn = fetchFn;
    this.checkers = checkers;
    this.now = now;
    this.checks = new Map(); // 연결의 id → 마지막으로 확인한 결과. 실행하는 동안에만 기억한다.
    this.helper = null;
  }

  /** 어디에 저장하는지 정한다. 'memory' 면 앱을 끄면 사라진다. */
  async storage() {
    if (this.memoryOnly) return 'sample';
    if (this.helper === null) this.helper = await this.git.available();
    return this.helper ? 'git' : 'memory';
  }

  async store() { return (await this.storage()) === 'git' ? this.git : this.memory; }

  find(id) {
    const conn = connectionsOf(this.config()).find((c) => c.id === id);
    if (!conn) throw new StoreError(404, '그런 연결이 설정에 없어요.');
    if (!conn.host) throw new StoreError(400, conn.configured ? '설정에 적힌 주소의 형식이 맞지 않아요. config.json 을 확인해 주세요.' : '주소가 설정에 없어요. config.json 에 먼저 적어 주세요.');
    return conn;
  }

  async item(conn, store) {
    const has = conn.host ? Boolean(await store.get(conn.host)) : false;
    const canCheck = Boolean(this.checkers[conn.kind]);
    const check = has ? (this.checks.get(conn.id) || null) : null;
    return { id: conn.id, kind: conn.kind, name: conn.name, host: conn.host, configured: conn.configured, has, canCheck, check };
  }

  /** 화면에 보여줄 목록. 토큰의 값은 담지 않는다. */
  async list() {
    const store = await this.store();
    const items = [];
    for (const conn of connectionsOf(this.config())) items.push(await this.item(conn, store));
    return { storage: await this.storage(), items };
  }

  /** 수집이나 대화가 쓸 토큰을 읽는다. 서버 안에서만 쓰고 화면으로 내보내지 않는다. */
  async read(id) {
    const conn = this.find(id);
    const got = await (await this.store()).get(conn.host);
    return got ? got.token : null;
  }

  async save(id, token) {
    const conn = this.find(id);
    const value = typeof token === 'string' ? token.trim() : '';
    if (!value) throw new StoreError(400, '토큰이 비어 있어요.');
    // 줄바꿈이 들어가면 자격 증명 저장소에 다른 항목을 끼워 넣을 수 있어서 받지 않는다.
    if (value.length > MAX_TOKEN || /[\x00-\x1f\x7f]/.test(value)) throw new StoreError(400, '토큰의 형식이 맞지 않아요.');
    const store = await this.store();
    if (!(await store.set(conn.host, value))) throw new StoreError(500, '토큰을 저장하지 못했어요.');
    this.checks.delete(conn.id);
    if (this.checkers[conn.kind]) await this.check(id);
    return this.item(conn, store);
  }

  async remove(id) {
    const conn = this.find(id);
    const store = await this.store();
    await store.remove(conn.host);
    this.checks.delete(conn.id);
    return this.item(conn, store);
  }

  /** 토큰이 실제로 동작하는지 확인한다. 확인하는 방법이 없는 연결은 400 으로 거절한다. */
  async check(id) {
    const conn = this.find(id);
    const checker = this.checkers[conn.kind];
    if (!checker) throw new StoreError(400, '이 연결은 아직 확인하는 방법이 없어요.');
    const store = await this.store();
    const got = await store.get(conn.host);
    if (!got) throw new StoreError(400, '저장된 토큰이 없어요.');
    let result;
    try { result = await checker({ host: conn.host, token: got.token, fetchFn: this.fetchFn }); }
    catch { result = { ok: false, detail: '연결하지 못했어요. 주소와 네트워크를 확인해 주세요' }; }
    this.checks.set(conn.id, { ok: Boolean(result.ok), detail: String(result.detail || ''), at: this.now().toISOString() });
    return this.item(conn, store);
  }
}

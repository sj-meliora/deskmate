// deskmate 서버 (DP-2, DP-3). 내 PC 에서만 열리고, 외부 패키지를 쓰지 않는다.

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ChatError, ClaudeChat, cardPrompt, needsInhouse } from './chat.js';
import { ROOT, initData, resolveDataDir } from './datadir.js';
import { DataSync } from './sync.js';
import { Store, StoreError } from './store.js';
import { Tokens } from './tokens.js';

const HOST = '127.0.0.1';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
const MAX_BODY = 1024 * 1024;
const MAX_MESSAGE = 8000;

function send(res, status, body, headers = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, {
    'content-type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...headers,
  });
  res.end(text);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) { reject(new StoreError(413, '요청이 너무 커요.')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { reject(new StoreError(400, '요청 본문이 JSON 이 아니에요.')); }
    });
    req.on('error', reject);
  });
}

function serveStatic(res, urlPath) {
  const rel = urlPath === '/' ? 'web/index.html' : urlPath.slice(1);
  // 화면과 공용 규칙 폴더만 내보낸다. data/ 나 server/ 는 주소로 읽을 수 없다.
  if (!/^(web|shared)\//.test(rel)) return send(res, 404, '찾을 수 없어요.');
  const file = path.resolve(ROOT, rel);
  if (!file.startsWith(path.join(ROOT, 'web') + path.sep) && !file.startsWith(path.join(ROOT, 'shared') + path.sep)) return send(res, 404, '찾을 수 없어요.');
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, '찾을 수 없어요.');
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  });
}

/**
 * 화면이 보낸 카드의 종류와 키로, 서버의 데이터에서 그 카드를 찾는다 (DP-18).
 * 화면이 보낸 글은 쓰지 않는다. 무엇을 어느 모델에 보낼지를 서버가 카드의 출처로 정하기 위해서다.
 */
function findCard(store, mode, card) {
  const src = card && card.src;
  const ref = card && typeof card.ref === 'string' ? card.ref : '';
  if (!['ims', 'gh', 'own'].includes(src) || !ref) throw new StoreError(400, '카드를 알아볼 수 없어요.');
  const state = store.state(mode);
  const item = src === 'ims' ? state.ims.find((x) => x.key === ref)
    : src === 'gh' ? state.github.find((x) => x.ref === ref)
    : state.todos.find((x) => x.id === ref);
  if (!item) throw new StoreError(404, '그 카드를 찾지 못했어요. 화면을 새로 고친 뒤에 다시 보내 주세요.');
  return { src, ref, title: item.title };
}

/**
 * 대화창의 메시지나 카드 하나를 처리한다 (DP-10, DP-11, DP-18). 답은 한 줄에 사건 하나씩, 받는 대로 흘려보낸다.
 * 사내 모델로 가야 하는 메시지와 IMS 카드는 Claude 에게 보내지 않는다.
 */
async function chatTurn(req, res, body, { chat, sync, store, mode }) {
  const card = body.card === undefined ? null : findCard(store, mode, body.card);
  const text = card ? '' : typeof body.text === 'string' ? body.text.trim() : '';
  if (!card) {
    if (!text) throw new StoreError(400, '메시지가 비어 있어요.');
    if (text.length > MAX_MESSAGE) throw new StoreError(400, '메시지가 너무 길어요.');
    // 명령은 화면이 해석한다. Claude Code 가 자기 명령으로 해석하지 않도록 여기서도 막는다 (DP-21).
    if (text.startsWith('/')) throw new StoreError(400, '/ 로 시작하는 명령은 모델에게 보내지 않아요.');
  }
  const inhouse = body.model === 'inhouse';
  const toClaude = !inhouse && (card ? card.src !== 'ims' : !needsInhouse(text));
  if (toClaude && !chat) throw new StoreError(503, '대화창이 Claude Code 에 연결되어 있지 않아요.');
  if (toClaude && chat.busy) throw new StoreError(409, '앞의 메시지에 답하는 중이에요.');

  res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' });
  const emit = (ev) => { if (!res.writableEnded) res.write(`${JSON.stringify(ev)}\n`); };
  if (inhouse) {
    // 사내 모델을 부르는 방식(DQ1)이 정해지지 않아서 아직 연결하지 않았다.
    // IMS 카드의 본문과 댓글을 읽는 일(DP-19)도 사내 모델과 IMS 연결(DQ4)이 정해진 뒤에 만든다.
    emit({ type: 'notice', text: '사내 모델은 아직 연결하지 않았어요. 연결하는 방식을 사내에서 확인한 뒤에 만들 예정이에요.' });
  } else if (!toClaude) {
    emit(card ? { type: 'handoff', text: 'IMS 카드는 이슈의 본문과 댓글까지 읽어서 파악해요. 원자료를 읽는 일이라서 지금 모델로는 처리하지 않아요. 사내 모델로 바꾸면 이어서 처리할게요.' } : { type: 'handoff' });
  } else {
    // 화면을 닫거나 멈추기를 누르면 Claude Code 도 끝낸다.
    const stop = new AbortController();
    res.on('close', () => { if (!res.writableEnded) stop.abort(); });
    const result = await chat.send(card ? cardPrompt(card) : text, emit, stop.signal);
    if (result.changed && sync) sync.touch();
    emit({ type: 'done', changed: result.changed });
    return res.end();
  }
  emit({ type: 'done', changed: false });
  return res.end();
}

export function createServer({ store, mode, sync = null, chat = null, tokens = null }) {
  // 데이터를 바꾼 요청이 성공하면 커밋할 것이 생겼다고 알린다 (DP-7).
  const changed = (res, status, body) => { if (sync) sync.touch(); return send(res, status, body); };
  return http.createServer(async (req, res) => {
    try {
      const port = req.socket.localPort;
      const allowedHosts = [`${HOST}:${port}`, `localhost:${port}`];
      // 다른 사이트가 이름만 바꿔서 이 서버를 부르는 것을 막는다.
      if (!allowedHosts.includes(req.headers.host)) return send(res, 403, '허용하지 않는 주소예요.');
      const url = new URL(req.url, `http://${req.headers.host}`);
      const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);

      if (parts[0] !== 'api') {
        if (req.method !== 'GET') return send(res, 405, '허용하지 않는 요청이에요.');
        return serveStatic(res, url.pathname);
      }

      if (req.method === 'GET' && parts[1] === 'state' && parts.length === 2) return send(res, 200, { ...store.state(mode), save: sync ? sync.status() : null });

      if (req.method !== 'GET') {
        // 데이터를 바꾸는 요청은 이 화면에서 보낸 JSON 요청만 받는다.
        const origin = req.headers.origin;
        if (origin && !allowedHosts.includes(new URL(origin).host)) return send(res, 403, '허용하지 않는 출처예요.');
        if (!/^application\/json\b/.test(req.headers['content-type'] || '')) return send(res, 415, 'JSON 요청만 받아요.');
      }
      const body = req.method === 'GET' ? {} : await readBody(req);

      if (parts[1] === 'todos') {
        if (req.method === 'POST' && parts.length === 2) return changed(res, 201, store.addTodo(body));
        if (req.method === 'PATCH' && parts.length === 3) return changed(res, 200, store.updateTodo(parts[2], body));
        if (req.method === 'DELETE' && parts.length === 3) { store.deleteTodo(parts[2]); return changed(res, 200, { ok: true }); }
      }
      if (parts[1] === 'focus' && req.method === 'PUT' && parts.length === 3) return changed(res, 200, store.setFocus(parts[2], body.pinned));
      if (parts[1] === 'notes') {
        if (req.method === 'POST' && parts.length === 2) return changed(res, 201, store.addNote(body));
        if (req.method === 'PUT' && parts.length === 4) return changed(res, 200, store.updateNote(parts[2], parts[3], body));
      }
      if (parts[1] === 'sync' && req.method === 'POST' && parts.length === 2) {
        if (!sync) return send(res, 200, null);
        return send(res, 200, await sync.syncNow());
      }
      // 토큰 관리 (FR-35, DP-24). 값은 받기만 하고, 어떤 응답에도 돌려주지 않는다.
      if (parts[1] === 'tokens' && tokens) {
        if (req.method === 'GET' && parts.length === 2) return send(res, 200, await tokens.list());
        if (req.method === 'PUT' && parts.length === 3) return send(res, 200, await tokens.save(parts[2], body.token));
        if (req.method === 'DELETE' && parts.length === 3) return send(res, 200, await tokens.remove(parts[2]));
        if (req.method === 'POST' && parts.length === 4 && parts[3] === 'check') return send(res, 200, await tokens.check(parts[2]));
      }
      if (parts[1] === 'chat' && parts.length === 2) {
        if (req.method === 'POST') return await chatTurn(req, res, body, { chat, sync, store, mode });
        // 새 대화를 시작한다. 다음 메시지부터 이전 세션을 이어 가지 않는다.
        if (req.method === 'DELETE') { if (chat) chat.reset(); return send(res, 200, { ok: true }); }
      }
      return send(res, 404, { error: '찾을 수 없어요.' });
    } catch (err) {
      if (res.headersSent) { console.error(err); return res.end(); }
      if (err instanceof StoreError || err instanceof ChatError) return send(res, err.status, { error: err.message });
      console.error(err);
      return send(res, 500, { error: '서버에서 오류가 났어요.' });
    }
  });
}

async function main() {
  if (process.argv[2] === 'init-data') {
    const dir = await initData();
    console.log(`데이터 브랜치를 만들고 ${dir} 에 펼쳤어요. 앱을 실행하면 원격으로 올라가요.`);
    return;
  }
  const { dir, mode, reason, attached } = await resolveDataDir();
  const port = Number(process.env.DESKMATE_PORT || 4173);
  // 샘플로 동작할 때는 임시 폴더라서 커밋할 것이 없다.
  const sync = mode === 'data' ? new DataSync(dir) : null;
  if (sync) await sync.start();
  const store = new Store(dir);
  // 샘플 데이터로 동작할 때는 PC 의 자격 증명 저장소를 건드리지 않는다.
  const tokens = new Tokens({ config: () => store.config(), memoryOnly: mode !== 'data' });
  const server = createServer({ store, mode, sync, chat: new ClaudeChat({ cwd: dir }), tokens });
  server.listen(port, HOST, () => {
    console.log(`deskmate: http://${HOST}:${port}`);
    if (reason) console.log(reason);
    if (attached) console.log('원격의 데이터 브랜치를 data/ 폴더에 펼쳤어요.');
    console.log(mode === 'sample' ? `샘플 데이터로 동작해요. 바꾼 내용은 저장소에 남지 않아요. (${dir})` : `데이터 폴더: ${dir}`);
    if (sync && sync.status().message) console.log(sync.status().message);
  });
  // 끌 때 아직 올리지 않은 변경을 올리고 나서 끝낸다.
  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    if (sync) { console.log('변경을 올리고 끝낼게요.'); await sync.stop(); }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000).unref();
  };
  process.on('SIGINT', close);
  process.on('SIGTERM', close);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(err.message); process.exit(1); });
}

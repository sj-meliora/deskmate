// deskmate 서버 (DP-2, DP-3). 내 PC 에서만 열리고, 외부 패키지를 쓰지 않는다.

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, resolveDataDir } from './datadir.js';
import { Store, StoreError } from './store.js';

const HOST = '127.0.0.1';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
const MAX_BODY = 1024 * 1024;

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

export function createServer({ store, mode }) {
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

      if (req.method === 'GET' && parts[1] === 'state' && parts.length === 2) return send(res, 200, store.state(mode));

      if (req.method !== 'GET') {
        // 데이터를 바꾸는 요청은 이 화면에서 보낸 JSON 요청만 받는다.
        const origin = req.headers.origin;
        if (origin && !allowedHosts.includes(new URL(origin).host)) return send(res, 403, '허용하지 않는 출처예요.');
        if (!/^application\/json\b/.test(req.headers['content-type'] || '')) return send(res, 415, 'JSON 요청만 받아요.');
      }
      const body = req.method === 'GET' ? {} : await readBody(req);

      if (parts[1] === 'todos') {
        if (req.method === 'POST' && parts.length === 2) return send(res, 201, store.addTodo(body));
        if (req.method === 'PATCH' && parts.length === 3) return send(res, 200, store.updateTodo(parts[2], body));
        if (req.method === 'DELETE' && parts.length === 3) { store.deleteTodo(parts[2]); return send(res, 200, { ok: true }); }
      }
      if (parts[1] === 'focus' && req.method === 'PUT' && parts.length === 3) return send(res, 200, store.setFocus(parts[2], body.pinned));
      if (parts[1] === 'notes') {
        if (req.method === 'POST' && parts.length === 2) return send(res, 201, store.addNote(body));
        if (req.method === 'PUT' && parts.length === 4) return send(res, 200, store.updateNote(parts[2], parts[3], body));
      }
      return send(res, 404, { error: '찾을 수 없어요.' });
    } catch (err) {
      if (err instanceof StoreError) return send(res, err.status, { error: err.message });
      console.error(err);
      return send(res, 500, { error: '서버에서 오류가 났어요.' });
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { dir, mode } = resolveDataDir();
  const port = Number(process.env.DESKMATE_PORT || 4173);
  const server = createServer({ store: new Store(dir), mode });
  server.listen(port, HOST, () => {
    console.log(`deskmate: http://${HOST}:${port}`);
    console.log(mode === 'sample' ? `샘플 데이터로 동작해요. 바꾼 내용은 저장소에 남지 않아요. (${dir})` : `데이터 폴더: ${dir}`);
  });
}

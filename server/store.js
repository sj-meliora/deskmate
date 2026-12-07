// data/ 폴더의 파일을 읽고 쓴다 (DP-6).
// 할 일은 todos.json, 노트는 notes/<종류>/<id>.md, 이력은 history.jsonl 에 둔다.

import fs from 'node:fs';
import path from 'node:path';

const NOTE_TYPES = ['work', 'essay'];

export class StoreError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (err) { if (err.code === 'ENOENT') return fallback; throw err; }
}

// 쓰는 도중에 꺼져도 파일이 반쯤 쓰인 채로 남지 않도록, 옆에 쓰고 나서 이름을 바꾼다.
function writeFile(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

function newId(prefix) {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

function isDate(value) { return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value); }

export function parseNote(text) {
  const meta = {};
  let body = text;
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  if (m) {
    body = text.slice(m[0].length);
    for (const line of m[1].split('\n')) {
      const i = line.indexOf(':');
      if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
  }
  return {
    title: meta.title || '제목 없음',
    tags: meta.tags ? meta.tags.split(',').map((t) => t.trim()).filter(Boolean) : [],
    pinned: meta.pinned === 'true',
    updated: meta.updated || '',
    // 파일 끝의 줄바꿈은 저장 형식에 속하므로 본문에서는 뺀다.
    body: body.replace(/^\n+/, '').replace(/\s+$/, ''),
  };
}

export function serializeNote(note) {
  const oneLine = (s) => String(s).replace(/[\r\n]+/g, ' ').trim();
  return [
    '---',
    `title: ${oneLine(note.title)}`,
    `tags: ${note.tags.map((t) => oneLine(t).replace(/,/g, ' ')).join(', ')}`,
    `pinned: ${note.pinned ? 'true' : 'false'}`,
    `updated: ${note.updated}`,
    '---',
    '',
    note.body.replace(/\r\n?/g, '\n').replace(/\s+$/, ''),
    '',
  ].join('\n');
}

export class Store {
  constructor(dir, { now = () => new Date() } = {}) {
    this.dir = dir;
    this.now = now;
  }

  today() {
    if (process.env.DESKMATE_TODAY) return process.env.DESKMATE_TODAY;
    const d = this.now();
    const z = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
  }

  file(...parts) { return path.join(this.dir, ...parts); }

  // ── 읽기 ─────────────────────────────────────────────
  config() { return readJson(this.file('config.json'), {}); }
  collected(name) { return readJson(this.file('collected', `${name}.json`), { fetchedAt: null, items: [] }); }
  priority() { return readJson(this.file('priority.json'), { date: null, order: [] }); }
  todosFile() {
    const data = readJson(this.file('todos.json'), {});
    return { todos: data.todos || [], focus: data.focus || {} };
  }

  notes() {
    const list = [];
    for (const type of NOTE_TYPES) {
      const dir = this.file('notes', type);
      if (!fs.existsSync(dir)) continue;
      for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith('.md')) continue;
        const note = parseNote(fs.readFileSync(path.join(dir, name), 'utf8'));
        list.push({ id: name.slice(0, -3), type, ...note });
      }
    }
    return list;
  }

  // ── 할 일 (FR-4, FR-8, FR-9) ─────────────────────────
  addTodo({ title, due = null }) {
    const clean = String(title || '').trim();
    if (!clean) throw new StoreError(400, '할 일의 제목이 비어 있어요.');
    if (due !== null && !isDate(due)) throw new StoreError(400, '마감일은 YYYY-MM-DD 형식이어야 해요.');
    const data = this.todosFile();
    const todo = { id: newId('t'), title: clean, due, done: false, createdAt: this.now().toISOString() };
    data.todos.push(todo);
    writeFile(this.file('todos.json'), `${JSON.stringify(data, null, 2)}\n`);
    return todo;
  }

  updateTodo(id, patch) {
    const data = this.todosFile();
    const todo = data.todos.find((t) => t.id === id);
    if (!todo) throw new StoreError(404, '그 할 일을 찾지 못했어요.');
    if ('title' in patch) {
      const clean = String(patch.title || '').trim();
      if (!clean) throw new StoreError(400, '할 일의 제목이 비어 있어요.');
      todo.title = clean;
    }
    if ('due' in patch) {
      if (patch.due !== null && !isDate(patch.due)) throw new StoreError(400, '마감일은 YYYY-MM-DD 형식이어야 해요.');
      todo.due = patch.due;
    }
    if ('done' in patch) {
      const done = Boolean(patch.done);
      if (done !== todo.done) {
        todo.done = done;
        if (done) todo.doneAt = this.now().toISOString(); else delete todo.doneAt;
        // 경과를 묻는 질문에 답할 수 있도록 완료와 완료 취소를 이력에 남긴다 (FR-25).
        this.appendHistory({ type: done ? 'todo.done' : 'todo.reopened', id: todo.id, title: todo.title });
      }
    }
    writeFile(this.file('todos.json'), `${JSON.stringify(data, null, 2)}\n`);
    return todo;
  }

  deleteTodo(id) {
    const data = this.todosFile();
    const before = data.todos.length;
    data.todos = data.todos.filter((t) => t.id !== id);
    if (data.todos.length === before) throw new StoreError(404, '그 할 일을 찾지 못했어요.');
    delete data.focus[`own-${id}`];
    writeFile(this.file('todos.json'), `${JSON.stringify(data, null, 2)}\n`);
  }

  /** pinned: true 는 직접 올림, false 는 직접 내림, null 은 규칙에 맡김 (FR-3). */
  setFocus(cardId, pinned) {
    if (![true, false, null].includes(pinned)) throw new StoreError(400, 'pinned 는 true, false, null 중 하나여야 해요.');
    const data = this.todosFile();
    if (pinned === null) delete data.focus[cardId]; else data.focus[cardId] = pinned;
    writeFile(this.file('todos.json'), `${JSON.stringify(data, null, 2)}\n`);
    return data.focus;
  }

  appendHistory(event) {
    const line = JSON.stringify({ at: this.now().toISOString(), ...event });
    fs.mkdirSync(this.dir, { recursive: true });
    fs.appendFileSync(this.file('history.jsonl'), `${line}\n`);
  }

  // ── 노트 (FR-13, FR-14, FR-15) ───────────────────────
  notePath(type, id) {
    if (!NOTE_TYPES.includes(type)) throw new StoreError(400, '노트의 종류는 work 또는 essay 여야 해요.');
    if (!/^[a-z0-9-]+$/i.test(id)) throw new StoreError(400, '노트 ID 가 올바르지 않아요.');
    return this.file('notes', type, `${id}.md`);
  }

  // 종류는 만들 때 정하고, 그 뒤로는 바꾸는 방법을 두지 않는다 (FR-15).
  addNote({ type, title }) {
    const id = newId('n');
    const note = { title: String(title || '').trim() || (type === 'work' ? '새 업무 노트' : '새 고찰'), tags: [], pinned: false, updated: this.today(), body: '' };
    writeFile(this.notePath(type, id), serializeNote(note));
    return { id, type, ...note };
  }

  updateNote(type, id, patch) {
    const file = this.notePath(type, id);
    if (!fs.existsSync(file)) throw new StoreError(404, '그 노트를 찾지 못했어요.');
    const note = parseNote(fs.readFileSync(file, 'utf8'));
    if ('title' in patch) note.title = String(patch.title || '').trim() || note.title;
    if ('tags' in patch) {
      if (!Array.isArray(patch.tags)) throw new StoreError(400, 'tags 는 배열이어야 해요.');
      note.tags = patch.tags.map((t) => String(t).trim().replace(/^#/, '')).filter(Boolean);
    }
    if ('pinned' in patch) note.pinned = Boolean(patch.pinned);
    if ('body' in patch) note.body = String(patch.body).replace(/\r\n?/g, '\n').replace(/\s+$/, '');
    // 고정만 바꾼 것은 내용을 고친 것이 아니므로 고친 날짜를 그대로 둔다.
    if ('title' in patch || 'tags' in patch || 'body' in patch) note.updated = this.today();
    writeFile(file, serializeNote(note));
    return { id, type, ...note };
  }

  // ── 화면에 한 번에 내려주는 상태 ─────────────────────
  state(mode) {
    const config = this.config();
    const ims = this.collected('ims');
    const github = this.collected('github');
    const { todos, focus } = this.todosFile();
    const priority = this.priority();
    return {
      mode,
      today: this.today(),
      doneStatuses: config.ims?.doneStatuses || undefined,
      sync: { ims: ims.fetchedAt, github: github.fetchedAt },
      ims: ims.items || [],
      github: github.items || [],
      todos,
      focus,
      // 다른 날에 정한 순서는 쓰지 않는다 (DP-13).
      priority: priority.date === this.today() ? priority.order || [] : [],
      notes: this.notes(),
    };
  }
}

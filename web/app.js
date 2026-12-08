// deskmate 화면. 오늘 · 할 일 · 노트 (1단계: FR-1–FR-15). 대화창은 chat.js 에 있다.
// 모양은 docs/prototype 의 시안을 따르고, 엮기와 집중 판정은 서버와 같은 규칙(shared/)을 쓴다.

import { buildCards, isDone, isLate, inFocus, focusEntries, openCards, dueOf } from '/shared/rules.js';
import { renderMarkdown, firstLine } from '/shared/markdown.js';
import { h } from '/web/dom.js';
import { initChat } from '/web/chat.js';
import { cardKey } from '/web/keys.js';

const view = document.getElementById('view');
let S = null; // 서버에서 받은 상태
let T = null; // 연결과 토큰의 상태 (FR-35). 토큰의 값은 들어 있지 않다.

// 화면에만 있는 상태. data/ 에는 넣지 않는다 (DP-16).
const ui = { selected: null, src: 'all', showDone: false, open: {}, note: null, noteEdit: false, noteType: 'all', noteTag: null, noteQuery: '', tokenEdit: null, tokenBusy: null };

async function api(method, path, body) {
  const res = await fetch(path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || '요청을 처리하지 못했어요.');
  return data;
}

function showError(message) {
  const el = document.getElementById('error');
  el.textContent = message || '';
  el.hidden = !message;
}

/** 서버에 반영하고, 상태를 다시 받아서 그린다. */
async function act(method, path, body) {
  try {
    showError('');
    const result = await api(method, path, body);
    S = await api('GET', '/api/state');
    render();
    return result;
  } catch (err) {
    showError(err.message);
    return null;
  }
}

const done = (c) => isDone(c, S.doneStatuses);
const focused = (c) => inFocus(c, S.focus, S.today, S.doneStatuses);
const cards = () => buildCards({ ims: S.ims, github: S.github, todos: S.todos });

function dueEl(card) {
  const due = dueOf(card);
  if (!due) return null;
  const late = isLate(card, S.today, S.doneStatuses);
  const text = due === S.today ? '오늘까지' : late ? `기한 지남 · ${due.slice(5)}` : `기한 ${due.slice(5)}`;
  return h('span', { class: `due num${late ? ' late' : ''}`, text });
}

/**
 * 카드의 오른쪽 끝에 보여주는 기한 (DP-20). 한 줄로만 적는다.
 * 일주일 안쪽이면 며칠이 남았는지(지났는지)로, 그보다 멀면 날짜로 적는다. 정확한 날짜는 마우스를 올리면 보인다.
 */
function dueSide(card) {
  const due = dueOf(card);
  if (!due || done(card)) return null;
  const days = Math.round((Date.parse(S.today) - Date.parse(due)) / 86400000);
  const text = days > 0 ? `${days}일 지남` : days === 0 ? '오늘' : days === -1 ? '내일' : days >= -7 ? `${-days}일 남음` : due.slice(5);
  return h('span', { class: `dueside num${days > 0 ? ' late' : ''}`, title: `기한 ${due}`, text });
}

function line(card, opts = {}) {
  const i = card.item;
  const isDoneCard = done(card);
  let lead;
  let main;
  if (card.src === 'ims') {
    lead = h('span', { class: 'src ims', text: 'IMS' });
    main = [
      h('span', { class: 'title' }, [h('a', { href: i.url, target: '_blank', rel: 'noopener', class: 'mono', text: i.key }), ` ${i.title}`]),
      h('span', { class: 'sub' }, [h('span', { text: i.status }), i.role ? h('span', { text: i.role }) : null, opts.side ? null : dueEl(card)]),
    ];
  } else if (card.src === 'gh') {
    lead = h('span', { class: 'src gh', text: 'GitHub' });
    main = [
      h('span', { class: 'title' }, [h('a', { href: i.url, target: '_blank', rel: 'noopener', class: 'mono', text: i.ref }), ` ${i.title}`]),
      h('span', { class: 'sub' }, [h('span', { text: i.kind }), h('span', { text: i.state })]),
    ];
  } else {
    lead = h('button', { type: 'button', class: 'chk', 'aria-label': isDoneCard ? '완료 취소' : '완료로 표시', text: isDoneCard ? '✓' : '', on: { click: () => act('PATCH', `/api/todos/${i.id}`, { done: !i.done }) } });
    main = [h('span', { class: 'title', text: i.title }), h('span', { class: 'sub' }, [h('span', { text: '직접 적은 일' }), opts.side ? null : dueEl(card)])];
  }
  if (opts.why) main.push(h('span', { class: 'why', text: opts.why }));
  const acts = [];
  if (opts.focusBtn && !isDoneCard) {
    const on = focused(card);
    // 규칙으로 올라온 일을 내리면 false, 직접 올린 일을 내리면 규칙에 다시 맡긴다.
    const next = on ? (S.focus[card.id] === true ? null : false) : true;
    acts.push(h('button', { type: 'button', class: 'act', text: on ? '집중에서 내리기' : '오늘 집중으로', on: { click: () => act('PUT', `/api/focus/${encodeURIComponent(card.id)}`, { pinned: next }) } }));
  }
  if (card.src === 'own' && opts.del) acts.push(h('button', { type: 'button', class: 'act', text: '삭제', on: { click: () => act('DELETE', `/api/todos/${i.id}`, {}) } }));
  return h('div', { class: `row${isDoneCard ? ' done' : ''}` }, [opts.rank ? h('span', { class: 'rank num', text: opts.rank }) : null, lead, h('span', { class: 'main' }, main), opts.side ? h('span', { class: 'side' }, [dueSide(card), acts.length ? h('span', { class: 'acts' }, acts) : null]) : null, ...(opts.side ? [] : acts)]);
}

function adder(placeholder, onAdd, withDue) {
  const input = h('input', { placeholder, 'aria-label': placeholder });
  const due = withDue ? h('input', { type: 'date', 'aria-label': '마감일' }) : null;
  return h('form', { class: 'add', on: { submit: (e) => { e.preventDefault(); const t = input.value.trim(); if (t) onAdd(t, due && due.value ? due.value : null); } } }, [input, due, h('button', { class: 'btn ghost', type: 'submit', text: '추가' })]);
}

/** 대화창으로 보낼 때 카드를 가리키는 값. 서버에는 종류와 키만 가고, label 은 대화 기록에 보여줄 때만 쓴다 (DP-18). */
function cardRef(c) {
  const i = c.item;
  if (c.src === 'ims') return { src: 'ims', ref: i.key, label: `${i.key} ${i.title}` };
  if (c.src === 'gh') return { src: 'gh', ref: i.ref, label: `${i.ref} ${i.title}` };
  return { src: 'own', ref: i.id, label: i.title };
}

const KEY_HINT = '↑ ↓ 이동 · Enter 비서에게 보내기 · Esc 선택 풀기';
// 카드를 끄는 동안에는 화면을 다시 그리지 않는다. 답이 와서 화면이 바뀌어도, 끌기가 끝난 뒤에 그린다.
let dragging = false;
let grab = null;
let ghost = null;
let justDragged = false;
let renderPending = false;

/**
 * 카드의 선택을 바꾼다 (FR-32, DP-20). 화면을 다시 그리지 않고 표시만 옮긴다.
 * 다시 그리면 마우스 아래의 요소가 바뀌어서 강조가 깜빡이고, 끌기 직전에 누른 카드가 사라진다.
 */
function select(id) {
  ui.selected = id;
  let hintEl = null;
  for (const el of view.querySelectorAll('[data-card]')) {
    const on = el.dataset.card === id;
    el.classList.toggle('selected', on);
    el.setAttribute('aria-selected', on ? 'true' : 'false');
    if (on) hintEl = el.closest('.sec').querySelector('[data-hint]');
  }
  // 쓸 수 있는 키는 구역 제목의 오른쪽에 적는다. 카드 안에 적으면 카드의 높이가 바뀌어서 아래 카드들이 밀린다.
  for (const el of view.querySelectorAll('[data-hint]')) el.textContent = el === hintEl ? KEY_HINT : el.dataset.hint;
}

// 지금 화면에 그려진, 선택할 수 있는 카드들. 키보드로 고를 때 쓴다 (DP-23).
const shown = new Map();

function card(c, opts = {}) {
  const keep = (k) => (ui.showDone || !done(k)) && !(opts.hideFocus && focused(k));
  const kids = c.kids.filter(keep);
  const el = h('div', { class: `card${opts.toChat && ui.selected === c.id ? ' selected' : ''}` }, [line(c, { ...opts, side: Boolean(opts.toChat) })]);
  if (opts.toChat) {
    el.dataset.card = c.id;
    shown.set(c.id, c);
    // 누른 카드만 강조한다 (FR-32, DP-20). 카드 안의 링크·버튼·입력을 누를 때는 선택을 바꾸지 않는다.
    el.setAttribute('aria-selected', ui.selected === c.id ? 'true' : 'false');
    el.addEventListener('click', (e) => {
      if (e.target.closest('a,button,input,textarea,form')) return;
      select(ui.selected === c.id ? null : c.id);
    });
    // 카드를 끌어다 대화창에 놓으면 비서에게 보낸다 (FR-31, DP-18). 끌기는 브라우저의 끌어다 놓기 대신 포인터 사건으로 직접 처리한다. 브라우저의 끌어다 놓기는
    // 기기에 따라 놓는 사건이 오지 않는 경우가 있었다(안드로이드 크롬에 마우스를 연결했을 때).
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.pointerType === 'touch' || e.target.closest('a,button,input,textarea,form,select')) return;
      grab = { card: c, x: e.clientX, y: e.clientY, id: e.pointerId };
    });
    // 끌고 난 직후에 오는 클릭으로 선택이 바뀌지 않게 한다.
    el.addEventListener('click', (e) => { if (justDragged) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
  }
  const canAdd = opts.addChild && c.src !== 'own';
  if (kids.length || canAdd) {
    // 딸린 일은 접어 두고, 눌렀을 때만 펼친다.
    const count = kids.reduce((n, k) => n + 1 + k.kids.filter(keep).length, 0);
    const isOpen = Boolean(ui.open[c.id]);
    el.appendChild(h('button', { type: 'button', class: 'more', 'aria-expanded': isOpen ? 'true' : 'false', on: { click: () => { ui.open[c.id] = !isOpen; render(); } } },
      [h('span', { class: 'caret', 'aria-hidden': 'true', text: '▶' }), count ? `딸린 일 ${count}건` : '딸린 일 추가']));
    if (isOpen) {
      const box = h('div', { class: 'kids' }, kids.map((k) => {
        const w = h('div', { style: 'display:flex;flex-direction:column;gap:6px' }, [line(k, { del: opts.del })]);
        for (const x of k.kids.filter(keep)) w.appendChild(h('div', { style: 'margin-left:24px' }, [line(x, { del: opts.del })]));
        return w;
      }));
      // 제목 앞에 카드의 키를 붙여서, 같은 엮기 규칙으로 이 카드에 붙게 한다 (FR-8, DP-14).
      if (canAdd) box.appendChild(adder('이 카드에 딸린 할 일 추가', (t) => act('POST', '/api/todos', { title: `${c.src === 'ims' ? c.item.key : c.item.ref} ${t}` })));
      el.appendChild(box);
    }
  }
  return el;
}

function sec(title, hint, body) {
  return h('section', { class: 'sec' }, [h('div', { class: 'sechead' }, [h('h2', { text: title }), hint ? h('span', { 'data-hint': hint, text: hint }) : null]), ...body]);
}

// ── 노트 ───────────────────────────────────────────────
const typeTag = (n) => h('span', { class: `tag ${n.type === 'work' ? 'work' : 'essay'}`, text: n.type === 'work' ? '업무 노트' : '고찰' });
const byUpdated = (a, b) => (a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : 0);
const noteKey = (n) => `${n.type}/${n.id}`;

function openNote(n, edit = false) {
  ui.note = noteKey(n);
  ui.noteEdit = edit;
  if (route() === 'notes') { render(); window.scrollTo(0, 0); } else location.hash = 'notes';
}

function noteRow(n, full) {
  return h('button', { type: 'button', class: 'card', 'aria-label': `${n.title} 열기`, on: { click: () => openNote(n) } }, [h('span', { class: 'row' }, [
    h('span', { style: 'margin-top:1px' }, [typeTag(n)]),
    h('span', { class: 'main' }, [
      h('span', { class: 'title', text: (n.pinned ? '📌 ' : '') + n.title }),
      full ? h('span', { class: 'excerpt', text: firstLine(n.body) }) : null,
      h('span', { class: 'sub' }, [h('span', { class: 'num', text: `고침 ${n.updated.slice(5)}` }), ...n.tags.map((t) => h('span', { text: `#${t}` })), n.type === 'essay' ? h('span', { class: 'tag', text: '초안' }) : null]),
    ]),
  ])]);
}

function noteDetail(n) {
  const path = `/api/notes/${n.type}/${n.id}`;
  const kids = [h('button', { type: 'button', class: 'back', text: '← 노트 목록', on: { click: () => { ui.note = null; ui.noteEdit = false; render(); } } })];
  const meta = h('div', { class: 'sub' }, [typeTag(n), h('span', { class: 'num', text: `고침 ${n.updated.slice(5)}` }), ...n.tags.map((t) => h('span', { text: `#${t}` })), n.type === 'essay' ? h('span', { class: 'tag', text: '초안' }) : null]);
  if (ui.noteEdit) {
    const title = h('input', { class: 'titleinput', 'aria-label': '제목' }); title.value = n.title;
    const tags = h('input', { class: 'taginput', 'aria-label': '태그', placeholder: '쉼표로 구분해요' }); tags.value = n.tags.join(', ');
    const body = h('textarea', { class: 'editor', 'aria-label': '노트 원문' }); body.value = n.body;
    kids.push(meta, title, h('label', { class: 'field' }, ['태그', tags]), body);
    kids.push(h('div', { class: 'note-actions' }, [
      h('button', { type: 'button', class: 'btn', text: '저장', on: { click: async () => { const ok = await act('PUT', path, { title: title.value, tags: tags.value.split(','), body: body.value }); if (ok) { ui.noteEdit = false; render(); } } } }),
      h('button', { type: 'button', class: 'btn ghost', text: '취소', on: { click: () => { ui.noteEdit = false; render(); } } }),
      h('span', { class: 'hint', text: '마크다운으로 써요. 서식은 저장한 뒤에 보여요.' }),
    ]));
  } else {
    const md = h('div', { class: 'md' });
    // renderMarkdown 은 원문의 HTML 을 글자로 바꿔서 돌려주므로 그대로 넣어도 실행되지 않는다 (DP-15).
    md.innerHTML = renderMarkdown(n.body) || '<p class="hint">아직 내용이 없어요.</p>';
    kids.push(h('div', { class: 'notehead' }, [meta, h('h2', { text: (n.pinned ? '📌 ' : '') + n.title })]), md);
    kids.push(h('div', { class: 'note-actions' }, [
      h('button', { type: 'button', class: 'btn ghost', text: '고치기', on: { click: () => { ui.noteEdit = true; render(); } } }),
      h('button', { type: 'button', class: 'btn ghost', text: n.pinned ? '고정 풀기' : '고정', on: { click: () => act('PUT', path, { pinned: !n.pinned }) } }),
      // 업무 노트에는 발행과 관련된 것을 아예 두지 않는다 (FR-15). 고찰의 발행은 2단계에서 만든다.
      h('span', { class: 'hint', text: n.type === 'work' ? '업무 노트는 deskmate 안에만 있어요.' : '발행은 아직 만들지 않았어요.' }),
    ]));
  }
  view.appendChild(h('div', { style: 'display:flex;flex-direction:column;gap:16px' }, kids));
}

// ── 화면 ───────────────────────────────────────────────
const VIEWS = {
  today: { name: '오늘', draw() {
    const all = cards();
    const focus = focusEntries(all, S.focus, S.today, S.priority, S.doneStatuses);
    const open = openCards(all, S.focus, S.today, S.doneStatuses);
    const ordered = focus.some((f) => f.why);
    view.appendChild(sec('오늘 집중할 일', ordered ? '순서는 수집한 항목을 바탕으로 정했어요' : '기한이 빠른 순서예요',
      focus.length ? focus.map((f, n) => card(f.card, { rank: n + 1, why: f.why, focusBtn: true, toChat: true })) : [h('p', { class: 'hint', text: '오늘 집중할 일이 없어요.' })]));
    view.appendChild(h('p', { class: 'hint' }, [open.length ? `그 밖에 열려 있는 일이 ${open.length}건 있어요. ` : '그 밖에 열려 있는 일은 없어요. ', h('a', { href: '#tasks', text: '할 일에서 보기' })]));
    view.appendChild(sec('바로 추가', '제목에 IMS 키나 org/repo#번호를 넣으면 그 카드에 붙어요',
      [adder('할 일을 적어 보세요', (t, due) => act('POST', '/api/todos', { title: t, due }), true)]));
    view.appendChild(sec('최근 노트', null, [
      ...S.notes.slice().sort(byUpdated).slice(0, 3).map((n) => noteRow(n, false)),
      h('div', { class: 'note-actions' }, [
        h('button', { type: 'button', class: 'btn ghost', text: '업무 노트 쓰기', on: { click: () => newNote('work') } }),
        h('button', { type: 'button', class: 'btn ghost', text: '고찰 쓰기', on: { click: () => newNote('essay') } }),
      ]),
    ]));
  } },
  tasks: { name: '할 일', draw() {
    const shown = cards().filter((c) => (ui.src === 'all' || c.src === ui.src) && (ui.showDone || !done(c)));
    const pill = (pressed, text, click) => h('button', { type: 'button', class: 'pill', 'aria-pressed': pressed ? 'true' : 'false', text, on: { click } });
    view.appendChild(sec('할 일', `${shown.length}건`, [
      h('div', { class: 'filters' }, [
        ...[['all', '전체'], ['ims', 'IMS'], ['gh', 'GitHub'], ['own', '직접 적은 일']].map(([id, name]) => pill(ui.src === id, name, () => { ui.src = id; render(); })),
        pill(ui.showDone, '완료한 것 포함', () => { ui.showDone = !ui.showDone; render(); }),
      ]),
      adder('할 일을 적어 보세요', (t, due) => act('POST', '/api/todos', { title: t, due }), true),
      ...(shown.length ? shown.map((c) => card(c, { focusBtn: true, addChild: true, del: true, toChat: true })) : [h('p', { class: 'hint', text: '조건에 맞는 일이 없어요.' })]),
    ]));
    view.appendChild(sec('IMS 담당 이슈', '읽기 전용 · 원본은 링크에서 확인해요', [
      h('div', { class: 'tablewrap' }, [h('table', {}, [
        h('thead', {}, [h('tr', {}, ['키', '제목', '상태', '역할', '완료 기한'].map((t) => h('th', { scope: 'col', text: t })))]),
        h('tbody', {}, S.ims.map((i) => {
          const c = { src: 'ims', item: i };
          return h('tr', {}, [
            h('td', {}, [h('a', { href: i.url, target: '_blank', rel: 'noopener', class: 'mono', text: i.key })]),
            h('td', { text: i.title }), h('td', { text: i.status }), h('td', { text: i.role || '' }),
            h('td', { class: `num${isLate(c, S.today, S.doneStatuses) ? ' due late' : ''}`, text: i.due || '없음' }),
          ]);
        })),
      ])]),
    ]));
  } },
  // 연결과 토큰 (FR-35, DP-24). 탭에는 두지 않고 머리말의 단추로 연다.
  tokens: { name: '연결', hidden: true, draw() {
    if (!T) { view.appendChild(sec('연결과 토큰', null, [h('p', { class: 'empty', text: '연결 목록을 불러오지 못했어요.' })])); return; }
    const where = {
      git: '토큰은 이 PC 의 git 자격 증명 저장소에만 보관해요. 저장한 값은 다시 보여주지 않아요.',
      memory: 'git 에 자격 증명 도우미가 설정되어 있지 않아서, 토큰을 앱이 켜져 있는 동안에만 기억해요. git config --global credential.helper 로 도우미를 설정하면 다음부터 남아요.',
      sample: '샘플 데이터로 동작하는 중이라서 PC 의 저장소에 넣지 않아요. 앱을 끄면 사라져요.',
    }[T.storage];
    view.appendChild(sec('연결과 토큰', '주소는 config.json 에서 읽어요', [
      h('p', { class: `tokennote${T.storage === 'memory' ? ' warn' : ''}`, text: where }),
      ...T.items.map(tokenRow),
    ]));
  } },
  notes: { name: '노트', draw() {
    const current = S.notes.find((n) => noteKey(n) === ui.note);
    if (current) return noteDetail(current);
    const tags = [...new Set(S.notes.flatMap((n) => n.tags))];
    const q = ui.noteQuery.trim().toLowerCase();
    const shown = S.notes
      .filter((n) => (ui.noteType === 'all' || n.type === ui.noteType) && (!ui.noteTag || n.tags.includes(ui.noteTag)) && (!q || `${n.title} ${n.body} ${n.tags.join(' ')}`.toLowerCase().includes(q)))
      .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || byUpdated(a, b));
    const search = h('input', { placeholder: '제목·본문·태그로 찾기', 'aria-label': '노트 찾기', id: 'noteq' });
    search.value = ui.noteQuery;
    search.addEventListener('input', () => { ui.noteQuery = search.value; render(); const el = document.getElementById('noteq'); el.focus(); el.setSelectionRange(el.value.length, el.value.length); });
    const pill = (pressed, text, click) => h('button', { type: 'button', class: 'pill', 'aria-pressed': pressed ? 'true' : 'false', text, on: { click } });
    view.appendChild(sec('노트', `${shown.length}개`, [
      h('div', { class: 'add' }, [search,
        h('button', { type: 'button', class: 'btn ghost', text: '업무 노트 쓰기', on: { click: () => newNote('work') } }),
        h('button', { type: 'button', class: 'btn ghost', text: '고찰 쓰기', on: { click: () => newNote('essay') } })]),
      h('div', { class: 'filters' }, [
        ...[['all', '전체'], ['work', '업무 노트'], ['essay', '고찰']].map(([id, name]) => pill(ui.noteType === id, name, () => { ui.noteType = id; render(); })),
        ...tags.map((t) => pill(ui.noteTag === t, `#${t}`, () => { ui.noteTag = ui.noteTag === t ? null : t; render(); })),
      ]),
      ...(shown.length ? shown.map((n) => noteRow(n, true)) : [h('p', { class: 'hint', text: '조건에 맞는 노트가 없어요.' })]),
    ]));
  } },
};

/** 연결 하나의 상태를 글로 적는다. */
function tokenState(i) {
  if (!i.configured) return { cls: 'off', text: 'config.json 에 주소가 없어요' };
  if (!i.host) return { cls: 'bad', text: 'config.json 에 적힌 주소의 형식이 맞지 않아요' };
  if (!i.has) return { cls: 'need', text: '토큰이 없어요' };
  if (i.check) return i.check.ok ? { cls: 'ok', text: `동작해요 · ${i.check.detail}` } : { cls: 'bad', text: `동작하지 않아요 · ${i.check.detail}` };
  return { cls: 'has', text: i.canCheck ? '들어 있어요 · 아직 확인하지 않았어요' : '들어 있어요 · 동작하는지는 아직 확인하지 못해요' };
}
const tokenAttention = () => Boolean(T && T.items.some((i) => i.host && (!i.has || (i.check && !i.check.ok))));

async function tokenAct(id, method, suffix, body) {
  ui.tokenBusy = id; render();
  try {
    await api(method, `/api/tokens/${encodeURIComponent(id)}${suffix}`, body || {});
    showError('');
    ui.tokenEdit = null;
  } catch (err) { showError(err.message); }
  try { T = await api('GET', '/api/tokens'); } catch { /* 목록은 앞의 것을 그대로 둔다 */ }
  ui.tokenBusy = null; render();
}

function tokenRow(i) {
  const st = tokenState(i);
  const busy = ui.tokenBusy === i.id;
  const head = h('div', { class: 'row' }, [
    h('span', { class: 'src', text: i.name }),
    h('span', { class: 'main' }, [h('span', { class: 'title mono', text: i.host || '주소 없음' }), h('span', { class: `sub tokenstate ${st.cls}`, text: busy ? '처리하는 중이에요' : st.text })]),
    i.host && ui.tokenEdit !== i.id ? h('span', { class: 'tokenacts' }, [
      h('button', { type: 'button', class: 'btn ghost', disabled: busy, text: i.has ? '바꾸기' : '토큰 넣기', on: { click: () => { ui.tokenEdit = i.id; render(); const el = view.querySelector('.tokenform input'); if (el) el.focus(); } } }),
      i.has && i.canCheck ? h('button', { type: 'button', class: 'btn ghost', disabled: busy, text: '확인', on: { click: () => tokenAct(i.id, 'POST', '/check') } }) : null,
      i.has ? h('button', { type: 'button', class: 'btn ghost', disabled: busy, text: '지우기', on: { click: () => { if (window.confirm(`${i.name} (${i.host}) 의 토큰을 지울까요?`)) tokenAct(i.id, 'DELETE', ''); } } }) : null,
    ]) : null,
  ]);
  const el = h('div', { class: 'card tokencard' }, [head]);
  if (ui.tokenEdit === i.id) {
    // 입력한 값은 화면에 보이지 않게 하고, 브라우저가 기억하지 않게 한다.
    const input = h('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', 'aria-label': `${i.name} 토큰`, placeholder: '토큰을 붙여 넣어요' });
    el.appendChild(h('form', { class: 'tokenform', on: { submit: (e) => { e.preventDefault(); if (input.value.trim()) tokenAct(i.id, 'PUT', '', { token: input.value }); } } }, [
      input,
      h('button', { type: 'submit', class: 'btn', disabled: busy, text: i.canCheck ? '저장하고 확인' : '저장' }),
      h('button', { type: 'button', class: 'btn ghost', text: '취소', on: { click: () => { ui.tokenEdit = null; render(); } } }),
    ]));
  }
  return el;
}

async function newNote(type) {
  const note = await act('POST', '/api/notes', { type });
  if (note) openNote(note, true);
}

function route() {
  const id = (location.hash || '').slice(1);
  return VIEWS[id] ? id : 'today';
}

function render() {
  if (dragging) { renderPending = true; return; }
  const cur = route();
  const tabs = document.getElementById('tabs');
  tabs.textContent = '';
  for (const [id, v] of Object.entries(VIEWS)) {
    if (v.hidden) continue;
    tabs.appendChild(h('a', { href: `#${id}`, 'aria-current': id === cur ? 'page' : null, text: v.name, on: { click: () => { ui.note = null; ui.noteEdit = false; if (id === cur) render(); } } }));
  }
  const when = (iso) => (iso ? `${iso.slice(5, 10)} ${iso.slice(11, 16)}` : '아직 없음');
  const meta = document.getElementById('meta');
  meta.textContent = '';
  meta.append(
    h('span', { text: `${S.today} · IMS 수집 ${when(S.sync.ims)} · GitHub 갱신 ${when(S.sync.github)}` }),
    // 연결과 토큰을 여는 단추 (FR-35). 토큰이 없거나 동작하지 않는 연결이 있으면 점으로 알린다.
    h('a', { href: '#tokens', class: `metabtn${cur === 'tokens' ? ' on' : ''}`, title: tokenAttention() ? '토큰이 없거나 동작하지 않는 연결이 있어요' : '연결과 토큰을 관리해요' }, [tokenAttention() ? h('span', { class: 'attn', 'aria-hidden': 'true' }) : null, '연결']),
  );
  const banner = document.getElementById('banner');
  banner.hidden = S.mode !== 'sample';
  banner.textContent = '샘플 데이터로 동작하고 있어요. 여기서 바꾼 내용은 저장소에 남지 않아요.';
  drawSave();
  view.textContent = '';
  shown.clear();
  VIEWS[cur].draw();
  select(shown.has(ui.selected) ? ui.selected : null);
}

// 저장한 내용이 원격에 올라갔는지 보여준다 (DP-7). 샘플로 동작할 때는 올릴 것이 없어서 숨긴다.
let syncing = false;
function drawSave() {
  const el = document.getElementById('save');
  const save = S.save;
  el.hidden = !save;
  if (!save) return;
  const hm = (iso) => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const text = {
    synced: save.lastPushedAt ? `모두 올렸어요 · ${hm(save.lastPushedAt)}` : '모두 올라가 있어요',
    pending: save.unpushed ? `아직 올리지 않은 변경이 ${save.unpushed}건 있어요` : '아직 올리지 않은 변경이 있어요',
    starting: '저장 상태를 확인하고 있어요',
  }[save.state] || save.message || '저장 상태를 알 수 없어요';
  el.className = `save${['conflict', 'offline', 'error'].includes(save.state) ? ' warn' : ''}`;
  el.textContent = '';
  el.appendChild(h('span', { text }));
  if (save.state !== 'local-only') {
    el.appendChild(h('button', { type: 'button', disabled: syncing, text: syncing ? '올리는 중' : '지금 올리기', on: { click: async () => {
      syncing = true; drawSave();
      try { await api('POST', '/api/sync', {}); S = await api('GET', '/api/state'); showError(''); }
      catch (err) { showError(err.message); }
      syncing = false; render();
    } } }));
  }
}

// 키보드로 카드를 고르고 보낸다 (FR-34, DP-23). 글을 입력하는 중이거나 버튼·링크에 초점이 있을 때는 끼어들지 않는다.
document.addEventListener('keydown', (e) => {
  if (!S || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.closest && e.target.closest('input,textarea,select,button,a,[contenteditable]')) return;
  const todo = cardKey([...view.querySelectorAll('[data-card]')].map((el) => el.dataset.card), ui.selected, e.key);
  if (!todo) return;
  e.preventDefault();
  if (todo.send) { chatApi.sendCard(cardRef(shown.get(todo.send))); return; }
  select(todo.select);
  const el = view.querySelector('.card.selected');
  if (el) el.scrollIntoView({ block: 'nearest' });
});

// 카드를 끌어서 대화창에 놓는다 (FR-31). 누른 채 조금 움직이면 끌기가 시작되고, 대화창 위에서 놓으면 그 카드를 보낸다.
function overChat(e) {
  const r = document.getElementById('chat').getBoundingClientRect();
  return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
}
function endDrag() {
  grab = null;
  if (!dragging) return;
  dragging = false;
  if (ghost) { ghost.remove(); ghost = null; }
  document.body.classList.remove('dragging-card');
  document.getElementById('chat').classList.remove('drop');
  if (renderPending) { renderPending = false; render(); }
}
document.addEventListener('pointermove', (e) => {
  if (!grab || e.pointerId !== grab.id) return;
  if (!dragging) {
    if (Math.hypot(e.clientX - grab.x, e.clientY - grab.y) < 6) return;
    dragging = true;
    const ref = cardRef(grab.card);
    ghost = h('div', { class: 'dragghost', text: ref.label });
    document.body.appendChild(ghost);
    document.body.classList.add('dragging-card');
    const sel = window.getSelection(); if (sel) sel.removeAllRanges();
  }
  ghost.style.transform = `translate(${e.clientX + 12}px,${e.clientY + 12}px)`;
  document.getElementById('chat').classList.toggle('drop', overChat(e));
});
document.addEventListener('pointerup', (e) => {
  if (!grab || e.pointerId !== grab.id) return;
  const send = dragging && overChat(e) ? cardRef(grab.card) : null;
  if (dragging) { justDragged = true; setTimeout(() => { justDragged = false; }, 50); }
  endDrag();
  if (send) chatApi.sendCard(send);
});
document.addEventListener('pointercancel', endDrag);
window.addEventListener('blur', endDrag);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && dragging) endDrag(); });
// 끄는 동안에는 글자가 선택되거나 링크·그림이 따로 끌려가지 않게 한다.
document.addEventListener('selectstart', (e) => { if (grab) e.preventDefault(); });
document.addEventListener('dragstart', (e) => { if (grab) e.preventDefault(); });

window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });

// 대화 중에 Claude 가 노트나 할 일을 고쳤으면 화면을 다시 그린다. 노트를 고치고 있을 때는 입력을 지우지 않도록 그대로 둔다.
const chatApi = initChat({ onChanged: async () => {
  try { S = await api('GET', '/api/state'); if (!ui.noteEdit && !ui.tokenEdit) render(); } catch (err) { showError(err.message); }
} });

try {
  S = await api('GET', '/api/state');
  // 연결 목록은 없어도 나머지 화면은 그대로 동작한다.
  T = await api('GET', '/api/tokens').catch(() => null);
  render();
} catch (err) {
  showError(`서버에서 데이터를 받지 못했어요. ${err.message}`);
}

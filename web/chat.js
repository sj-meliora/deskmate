// 대화창 (FR-22, FR-30, DP-10, DP-11, DP-16).
// 화면을 바꿔도 내용이 남도록 #view 바깥에 있고, 대화 기록은 이 페이지의 메모리에만 둔다.

import { renderMarkdown } from '/shared/markdown.js';
import { h } from '/web/dom.js';

const HANDOFF_TEXT = '이 지시는 IMS 나 Confluence 를 다뤄야 해서 지금 모델로는 처리하지 않아요. 사내 모델로 바꾸면 이어서 처리할게요.';
const TOOL_TEXT = { Read: '읽는 중', Glob: '찾는 중', Grep: '찾는 중', Edit: '고치는 중', Write: '쓰는 중' };
const SUGGESTIONS = ['오늘은 뭐부터 할까?', '최근에 상태가 바뀐 일을 알려 줘'];

export function initChat({ onChanged }) {
  const chatEl = document.getElementById('chat');
  const logEl = document.getElementById('log');
  const input = document.getElementById('chatinput');
  const sendBtn = document.getElementById('chatsend');
  const switchBtn = document.getElementById('switch');
  const newBtn = document.getElementById('newchat');

  // inhouse: 지금 사내 모델과 대화하는지. pending: 사내 모델로 넘기려고 붙들어 둔 지시 한 건.
  const chat = { inhouse: false, pending: null, busy: false, stop: null, log: [] };

  function drawHead() {
    chatEl.classList.toggle('inhouse', chat.inhouse);
    document.getElementById('model').textContent = chat.inhouse ? '사내 모델' : 'Claude Code · 외부 모델';
    switchBtn.textContent = chat.inhouse ? 'Claude Code 로 돌아가기' : '사내 모델로 바꾸기';
    switchBtn.disabled = chat.busy;
    newBtn.disabled = chat.busy;
    sendBtn.textContent = chat.busy ? '멈추기' : '보내기';
  }

  const toBottom = () => { logEl.scrollTop = logEl.scrollHeight; };

  function add(who, text, cls) {
    const entry = { who, text, inhouse: chat.inhouse, el: h('div', { class: `msg ${who}${cls ? ` ${cls}` : ''}`, text }) };
    chat.log.push(entry);
    logEl.appendChild(entry.el);
    toBottom();
    return entry;
  }

  function remove(entry) {
    chat.log = chat.log.filter((m) => m !== entry);
    entry.el.remove();
  }

  /** 비서의 답을 그린다. 답은 마크다운으로 표시하고, 원문의 HTML 은 글자로 바뀌어서 실행되지 않는다 (DP-15). */
  function drawAnswer(entry) {
    entry.el.innerHTML = entry.text ? renderMarkdown(entry.text) : '';
    if (entry.working) entry.el.appendChild(h('span', { class: 'working', text: entry.working }));
    if (entry.handoff) entry.el.appendChild(h('button', { type: 'button', class: 'btn', text: '사내 모델로 바꾸기', on: { click: () => setModel(true) } }));
    toBottom();
  }

  function onEvent(ev, entry, text) {
    if (ev.type === 'text') { entry.text += ev.text; entry.working = null; }
    else if (ev.type === 'tool') entry.working = `${ev.target ? `${ev.target} ` : ''}${TOOL_TEXT[ev.name] || '확인하는 중'}`;
    else if (ev.type === 'notice') { entry.text = ev.text; entry.working = null; }
    else if (ev.type === 'handoff') {
      // 넘길 지시는 한 건만 붙들어 둔다. 그 앞의 대화는 사내 모델로 넘기지 않는다 (DP-11).
      chat.pending = text;
      entry.text = entry.text.trim() ? `${entry.text.trim()}\n\n${HANDOFF_TEXT}` : HANDOFF_TEXT;
      entry.handoff = true;
      entry.working = null;
    } else if (ev.type === 'error') { entry.working = null; add('sys', ev.message, 'warn'); }
    else if (ev.type === 'done') { entry.working = null; if (ev.changed) onChanged(); }
    drawAnswer(entry);
  }

  /** 지금 모델에게 메시지를 보내고, 답을 받는 대로 그린다. */
  async function ask(text) {
    chat.busy = true;
    chat.stop = new AbortController();
    drawHead();
    const entry = add('ai', '');
    entry.working = '답을 준비하고 있어요';
    drawAnswer(entry);
    try {
      const res = await fetch('/api/chat', {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: chat.stop.signal,
        body: JSON.stringify({ text, model: chat.inhouse ? 'inhouse' : 'claude' }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || '메시지를 보내지 못했어요.');
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) if (line.trim()) onEvent(JSON.parse(line), entry, text);
      }
    } catch (err) {
      add('sys', err.name === 'AbortError' ? '답을 받다가 멈췄어요.' : err.message, 'warn');
    }
    entry.working = null;
    if (entry.text) drawAnswer(entry); else remove(entry);
    chat.busy = false;
    chat.stop = null;
    drawHead();
  }

  function send(text) {
    if (chat.busy) return;
    add('me', text);
    ask(text);
  }

  function setModel(inhouse) {
    if (chat.busy || chat.inhouse === inhouse) return;
    if (!inhouse) {
      // 사내 모델과 나눈 대화는 돌아올 때 버린다 (FR-30, C-4).
      for (const m of chat.log.filter((x) => x.inhouse)) remove(m);
      chat.inhouse = false;
      chat.pending = null;
      add('sys', 'Claude Code 로 돌아왔어요. 사내 모델과 나눈 대화는 넘기지 않았어요.');
    } else {
      chat.inhouse = true;
      add('sys', '사내 모델로 바꿨어요. 여기서 나눈 대화는 외부로 나가지 않아요.');
      const pending = chat.pending;
      chat.pending = null;
      if (pending) ask(pending);
    }
    drawHead();
  }

  async function newChat() {
    if (chat.busy) return;
    try {
      const res = await fetch('/api/chat', { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: '{}' });
      if (!res.ok) throw new Error('새 대화를 시작하지 못했어요.');
      for (const m of chat.log.slice()) remove(m);
      chat.pending = null;
      add('sys', '새 대화를 시작했어요.');
    } catch (err) {
      add('sys', err.message, 'warn');
    }
  }

  switchBtn.addEventListener('click', () => setModel(!chat.inhouse));
  newBtn.addEventListener('click', newChat);
  document.getElementById('chatform').addEventListener('submit', (e) => {
    e.preventDefault();
    if (chat.busy) { chat.stop.abort(); return; }
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    send(text);
  });
  for (const s of SUGGESTIONS) document.getElementById('sugg').appendChild(h('button', { type: 'button', text: s, on: { click: () => send(s) } }));

  drawHead();
  add('sys', '할 일과 노트, 수집한 이슈 목록을 근거로 답해요.');
}

// 대화창 (FR-22, FR-30, FR-31, FR-33, DP-10, DP-11, DP-16, DP-18, DP-21).
// 화면을 바꿔도 내용이 남도록 #view 바깥에 있고, 대화 기록은 이 페이지의 메모리에만 둔다.

import { renderMarkdown } from '/shared/markdown.js';
import { h } from '/web/dom.js';
import { COMMANDS, pick, suggest } from '/web/commands.js';

const HANDOFF_TEXT = '이 지시는 IMS 나 Confluence 를 다뤄야 해서 지금 모델로는 처리하지 않아요. 사내 모델로 바꾸면 이어서 처리할게요.';
const TOOL_TEXT = { Read: '읽는 중', Glob: '찾는 중', Grep: '찾는 중', Edit: '고치는 중', Write: '쓰는 중' };

/** 끌어다 놓을 때 카드를 담는 형식. 이 이름으로 온 것만 카드로 받는다. */
export const CARD_TYPE = 'application/x-deskmate-card';
const SRC_LABEL = { ims: 'IMS', gh: 'GitHub', own: '할 일' };

export function initChat({ onChanged }) {
  const chatEl = document.getElementById('chat');
  const logEl = document.getElementById('log');
  const input = document.getElementById('chatinput');
  const sendBtn = document.getElementById('chatsend');
  const modelBtn = document.getElementById('modelbtn');
  const modelMenu = document.getElementById('modelmenu');
  const slashEl = document.getElementById('slash');

  // inhouse: 지금 사내 모델과 대화하는지. pending: 사내 모델로 넘기려고 붙들어 둔 지시 한 건.
  const chat = { inhouse: false, pending: null, busy: false, stop: null, log: [] };

  function drawHead() {
    chatEl.classList.toggle('inhouse', chat.inhouse);
    document.getElementById('model').textContent = chat.inhouse ? '사내 모델' : 'Claude Code';
    modelBtn.disabled = chat.busy;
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

  function onEvent(ev, entry, payload) {
    if (ev.type === 'text') { entry.text += ev.text; entry.working = null; }
    else if (ev.type === 'tool') entry.working = `${ev.target ? `${ev.target} ` : ''}${TOOL_TEXT[ev.name] || '확인하는 중'}`;
    else if (ev.type === 'notice') { entry.text = ev.text; entry.working = null; }
    else if (ev.type === 'handoff') {
      // 넘길 지시는 한 건만 붙들어 둔다. 그 앞의 대화는 사내 모델로 넘기지 않는다 (DP-11).
      chat.pending = payload;
      const why = ev.text || HANDOFF_TEXT;
      entry.text = entry.text.trim() ? `${entry.text.trim()}\n\n${why}` : why;
      entry.handoff = true;
      entry.working = null;
    } else if (ev.type === 'error') { entry.working = null; add('sys', ev.message, 'warn'); }
    else if (ev.type === 'done') { entry.working = null; if (ev.changed) onChanged(); }
    drawAnswer(entry);
  }

  /** 지금 모델에게 메시지나 카드를 보내고, 답을 받는 대로 그린다. payload 는 {text} 이거나 {card} 다. 카드는 종류와 키만 보낸다 (DP-18). */
  async function ask(payload) {
    chat.busy = true;
    chat.stop = new AbortController();
    drawHead();
    const entry = add('ai', '');
    entry.working = '답을 준비하고 있어요';
    drawAnswer(entry);
    try {
      const res = await fetch('/api/chat', {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: chat.stop.signal,
        body: JSON.stringify({ ...(payload.card ? { card: { src: payload.card.src, ref: payload.card.ref } } : { text: payload.text }), model: chat.inhouse ? 'inhouse' : 'claude' }),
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
        for (const line of lines) if (line.trim()) onEvent(JSON.parse(line), entry, payload);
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
    ask({ text });
  }

  /** 카드를 대화창으로 보낸다 (FR-31). 카드는 놓는 즉시 보내고, 비서가 내용을 파악한 뒤에 다음 동작을 묻는다. */
  function sendCard(card) {
    if (chat.busy) { add('sys', '앞의 답이 끝난 뒤에 카드를 보내 주세요.', 'warn'); return; }
    if (!SRC_LABEL[card.src]) return;
    const entry = add('me', '', 'cardmsg');
    entry.el.append(h('span', { class: `src ${card.src}`, text: SRC_LABEL[card.src] }), h('span', { text: String(card.label || card.ref) }));
    ask({ card });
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
      // 사내 모델과 나눈 대화와 붙들어 둔 지시도 함께 버린다. 고른 모델은 그대로 둔다 (DP-21).
      for (const m of chat.log.slice()) remove(m);
      chat.pending = null;
      add('sys', '새 대화를 시작했어요.');
    } catch (err) {
      add('sys', err.message, 'warn');
    }
  }

  // 모델은 머리 부분의 버튼 하나로 고른다. 지금 모델이 버튼에 항상 보인다 (FR-30).
  const MODELS = [
    { inhouse: false, name: 'Claude Code', desc: '외부 모델 · 할 일, 노트, 수집한 목록으로 답해요' },
    { inhouse: true, name: '사내 모델', desc: 'IMS 본문, Confluence, 주간 보고를 맡아요' },
  ];
  function closeMenu() { modelMenu.hidden = true; modelBtn.setAttribute('aria-expanded', 'false'); }
  function openMenu() {
    modelMenu.textContent = '';
    for (const m of MODELS) {
      const on = m.inhouse === chat.inhouse;
      modelMenu.appendChild(h('button', { type: 'button', role: 'menuitemradio', 'aria-checked': on ? 'true' : 'false', class: m.inhouse ? 'inhouse' : '', on: { click: () => { closeMenu(); setModel(m.inhouse); } } }, [
        h('span', { class: 'dot', 'aria-hidden': 'true' }),
        h('span', { class: 'mtext' }, [h('span', { class: 'mname', text: m.name }), h('span', { class: 'mdesc', text: m.desc })]),
        h('span', { class: 'check', 'aria-hidden': 'true', text: on ? '✓' : '' }),
      ]));
    }
    modelMenu.hidden = false;
    modelBtn.setAttribute('aria-expanded', 'true');
  }
  modelBtn.addEventListener('click', () => (modelMenu.hidden ? openMenu() : closeMenu()));
  document.addEventListener('click', (e) => { if (!e.target.closest('.modelpick')) closeMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeMenu(); } });

  // 슬래시 명령 (FR-33). deskmate 가 직접 처리하고 모델에게 보내지 않는다.
  const RUN = { '/today': () => send('오늘은 뭐부터 할까?'), '/clear': newChat };
  function drawSlash() {
    const shown = suggest(input.value);
    slashEl.textContent = '';
    slashEl.hidden = shown.length === 0;
    for (const c of shown) slashEl.appendChild(h('button', { type: 'button', role: 'option', on: { click: () => { input.value = ''; drawSlash(); RUN[c.name](); input.focus(); } } }, [h('span', { class: 'mono', text: c.name }), h('span', { class: 'mdesc', text: c.desc })]));
  }
  function runCommand(text) {
    const { name, command } = pick(text);
    if (command) RUN[command.name]();
    else add('sys', `${name} 라는 명령은 없어요. 쓸 수 있는 명령: ${COMMANDS.map((c) => c.name).join(', ')}`, 'warn');
  }
  input.addEventListener('input', drawSlash);
  document.getElementById('chatform').addEventListener('submit', (e) => {
    e.preventDefault();
    if (chat.busy) { chat.stop.abort(); return; }
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    drawSlash();
    if (text.startsWith('/')) { runCommand(text); return; }
    send(text);
  });
  // 카드를 끌어다 놓는 자리. 끄는 동안에는 대화창 전체가 놓을 수 있는 자리로 보인다.
  const isCard = (e) => [...e.dataTransfer.types].includes(CARD_TYPE);
  chatEl.addEventListener('dragover', (e) => { if (isCard(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; chatEl.classList.add('drop'); } });
  chatEl.addEventListener('dragleave', (e) => { if (!chatEl.contains(e.relatedTarget)) chatEl.classList.remove('drop'); });
  chatEl.addEventListener('drop', (e) => {
    if (!isCard(e)) return;
    e.preventDefault();
    chatEl.classList.remove('drop');
    let card;
    try { card = JSON.parse(e.dataTransfer.getData(CARD_TYPE)); } catch { return; }
    if (card && typeof card === 'object') sendCard(card);
  });

  drawHead();
  add('sys', '할 일과 노트, 수집한 이슈 목록을 근거로 답해요. 카드를 여기로 끌어다 놓거나, 카드를 고른 뒤 Enter 를 누르면 그 일을 파악해서 알려 줘요. / 를 입력하면 쓸 수 있는 명령이 보여요.');
  return { sendCard };
}

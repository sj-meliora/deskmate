// 대화창 뒤에서 Claude Code 를 헤드리스로 실행한다 (DP-10, DP-11).
// 메시지마다 프로세스를 하나 띄우고, 세션 ID 로 이전 대화를 이어 간다.

import { spawn } from 'node:child_process';
import path from 'node:path';

/** Claude 가 "이 지시는 사내 모델로 넘겨야 한다"고 알릴 때 답에 넣는 표시 (DP-11). */
export const HANDOFF_MARK = '[[사내 모델로]]';

// 이 낱말이 들어간 메시지는 Claude 에게 보내지 않고 사내 모델로 바꾸라고 안내한다 (DP-11 의 첫 단계).
const INHOUSE_WORDS = /(?<![a-z])(ims|jira)(?![a-z])|confluence|컨플루언스|주간\s*보고/i;
export const needsInhouse = (text) => INHOUSE_WORDS.test(text);

/**
 * 대화창으로 보낸 카드를 Claude 에게 넘길 지시문으로 바꾼다 (DP-18).
 * 카드의 내용은 서버가 자기 데이터에서 찾은 것이고, 딸린 일·이력·노트는 Claude 가 작업 폴더에서 직접 읽는다.
 * @param {{src:'gh'|'own', ref:string, title:string}} card
 */
export function cardPrompt(card) {
  const what = card.src === 'gh'
    ? `GitHub 항목 ${card.ref} "${card.title}" (collected/github.json)`
    : `직접 적은 할 일 "${card.title}" (todos.json 의 id ${card.ref})`;
  return [
    `대화창으로 카드 하나를 받았어요: ${what}`,
    '작업 폴더의 자료에서 이 카드와 이 카드에 딸린 할 일, 이력, 이 카드가 적힌 노트를 찾아서 지금 상태를 짧게 정리해 주세요.',
    '아직 아무것도 고치지 말고, 정리한 뒤에 이어서 무엇을 할지 두세 가지 보기를 들어 물어봐 주세요.',
  ].join('\n');
}

// 파일 읽기와, notes/ · todos.json 에 대한 쓰기만 허용한다. 명령 실행과 네트워크 도구는 목록에 없다 (DP-10).
// 읽기는 따로 허용하지 않는다. dontAsk 모드에서는 작업 폴더 안의 읽기만 통과하고, 폴더 밖의 읽기는 거절된다.
// 읽기 도구를 이름만으로 허용하면 폴더 밖의 파일까지 읽을 수 있게 된다.
const TOOLS = 'Read,Glob,Grep,Edit,Write';
const ALLOWED = ['Edit(notes/**)', 'Edit(todos.json)'];
const WRITE_TOOLS = new Set(['Edit', 'Write']);

const pad = (n) => String(n).padStart(2, '0');
/** 이 PC 의 시간대를 붙인 시각. 예: 2026-12-07T09:05+09:00 */
function stamp(d) {
  const off = -d.getTimezoneOffset();
  const zone = `${off < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}${zone}`;
}
const rules = (now) => [
  '당신은 deskmate 라는 개인 업무 화면의 대화창에서 답하는 비서예요.',
  '작업 폴더에는 직접 적은 할 일(todos.json), 노트(notes/), 수집한 이슈 목록(collected/), 이력(history.jsonl), 그날의 우선순위(priority.json)가 있어요. 이 자료를 읽고 그것을 근거로 답해요.',
  '고칠 수 있는 것은 notes/ 아래의 파일과 todos.json 뿐이에요. 파일의 기존 형식을 그대로 지켜요.',
  '우선순위를 묻는 질문에는 priority.json 과 수집한 항목을 먼저 보여주는 것으로 답을 시작해요.',
  '경과를 묻는 질문에는 history.jsonl 에 남은 사건으로 답해요. 이슈의 본문과 댓글은 수집하지 않아서 알 수 없다고 말해요.',
  `IMS 나 Confluence 를 직접 다뤄야 하는 지시(이슈의 본문·댓글 읽기, 새 이슈 만들기, 주간 보고 쓰기 등)는 처리하지 말고, 답 전체를 ${HANDOFF_MARK} 한 줄로만 해요. 작업 폴더에 있는 키·제목·상태·기한·이력으로 답할 수 있는 질문은 그대로 답해요.`,
  '답은 한국어로 짧게 해요.',
  // 할 일을 추가할 때 만든 시각을 적을 수 있게 알려 준다. 세션을 처음 열 때의 시각이라서, 이어 가는 대화에서는 그때의 값이 남는다.
  `이 대화를 시작한 시각은 ${stamp(now)} 이에요.`,
].join('\n');

export function claudeArgs(sessionId, now = new Date()) {
  const args = [
    '--print', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--permission-mode', 'dontAsk', '--strict-mcp-config',
    '--tools', TOOLS,
    '--append-system-prompt', rules(now),
  ];
  if (sessionId) args.push('--resume', sessionId);
  // 여러 값을 받는 옵션이라서 맨 뒤에 둔다. 메시지는 인자가 아니라 표준 입력으로 넘긴다.
  args.push('--allowedTools', ...ALLOWED);
  return args;
}

/** 표시가 여러 조각에 걸쳐 와도 화면에 새지 않도록, 표시의 앞부분일 수 있는 꼬리는 잠깐 붙들어 둔다. */
function markFilter(mark, emit) {
  let held = '';
  let found = false;
  return {
    push(chunk) {
      held += chunk;
      for (let i = held.indexOf(mark); i >= 0; i = held.indexOf(mark)) { found = true; held = held.slice(0, i) + held.slice(i + mark.length); }
      let keep = 0;
      for (let n = Math.min(mark.length - 1, held.length); n > 0; n -= 1) if (mark.startsWith(held.slice(-n))) { keep = n; break; }
      const out = held.slice(0, held.length - keep);
      held = held.slice(held.length - keep);
      if (out) emit(out);
    },
    end() { if (held) emit(held); held = ''; return found; },
  };
}

export class ChatError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export class ClaudeChat {
  /**
   * @param {object} o
   * @param {string} o.cwd 작업 폴더. data/ 이거나, 샘플로 동작할 때는 그 사본이다.
   * @param {string} [o.command] Claude Code 실행 파일. 기본은 PATH 의 `claude`.
   * @param {string[]} [o.baseArgs] 테스트에서 가짜 실행 파일을 node 로 띄울 때 앞에 붙이는 인자.
   */
  constructor({ cwd, command = process.env.DESKMATE_CLAUDE || 'claude', baseArgs = [], env = process.env }) {
    this.cwd = cwd;
    this.command = command;
    this.baseArgs = baseArgs;
    this.env = env;
    this.sessionId = null;
    this.busy = false;
  }

  /** 새 대화를 시작한다. 이전 세션의 기록은 Claude Code 쪽에 남지만 더 이어 가지 않는다. */
  reset() { this.sessionId = null; }

  /**
   * 메시지 하나를 보내고, 답을 받는 대로 emit 으로 흘려보낸다.
   * emit 하는 것: {type:'text',text} · {type:'tool',name,target} · {type:'handoff'} · {type:'error',message}
   * @returns {Promise<{changed:boolean, ok:boolean}>} changed 는 파일을 고치는 도구를 썼는지.
   */
  send(text, emit, signal) {
    if (this.busy) throw new ChatError(409, '앞의 메시지에 답하는 중이에요.');
    this.busy = true;
    return new Promise((resolve) => {
      let changed = false;
      let failed = false;
      let gotResult = false;
      let sawDelta = false;
      let wroteText = false;
      let stderr = '';
      let buffer = '';
      const filter = markFilter(HANDOFF_MARK, (t) => { wroteText = true; emit({ type: 'text', text: t }); });
      const fail = (message) => { if (!failed) { failed = true; emit({ type: 'error', message }); } };
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        this.busy = false;
        if (filter.end()) emit({ type: 'handoff' });
        resolve({ changed, ok: !failed });
      };

      let child;
      try {
        child = spawn(this.command, [...this.baseArgs, ...claudeArgs(this.sessionId)], { cwd: this.cwd, env: this.env, stdio: ['pipe', 'pipe', 'pipe'], signal });
      } catch (err) {
        fail(`Claude Code 를 실행하지 못했어요. ${err.message}`);
        return finish();
      }

      const onEvent = (ev) => {
        if (ev.session_id && (ev.type === 'system' || ev.type === 'result')) this.sessionId = ev.session_id;
        if (ev.type === 'stream_event') {
          const e = ev.event || {};
          // 도구를 쓴 뒤에 이어지는 글은 문단을 나눠서 붙인다.
          if (e.type === 'content_block_start' && e.content_block?.type === 'text' && wroteText) filter.push('\n\n');
          if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') { sawDelta = true; filter.push(e.delta.text); }
        } else if (ev.type === 'assistant') {
          for (const block of ev.message?.content || []) {
            if (block.type === 'tool_use') {
              if (WRITE_TOOLS.has(block.name)) changed = true;
              const file = block.input?.file_path;
              emit({ type: 'tool', name: block.name, target: file ? path.relative(this.cwd, file) || file : block.input?.pattern || '' });
            } else if (block.type === 'text' && !sawDelta) {
              // 조각으로 받지 못한 경우에만 완성된 글을 쓴다.
              if (wroteText) filter.push('\n\n');
              filter.push(block.text);
            }
          }
          sawDelta = false;
        } else if (ev.type === 'result') {
          gotResult = true;
          if (ev.is_error || ev.subtype !== 'success') fail(`Claude Code 가 답을 끝내지 못했어요. ${typeof ev.result === 'string' ? ev.result : ev.subtype || ''}`.trim());
        }
      };

      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        buffer += chunk;
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) {
          if (!line.trim()) continue;
          let ev;
          try { ev = JSON.parse(line); } catch { continue; }
          onEvent(ev);
        }
      });
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-2000); });
      child.on('error', (err) => {
        if (err.name === 'AbortError') fail('답을 받다가 멈췄어요.');
        else if (err.code === 'ENOENT') fail('Claude Code 를 찾지 못했어요. 설치되어 있는지, `claude` 명령이 PATH 에 있는지 확인해 주세요.');
        else fail(`Claude Code 를 실행하지 못했어요. ${err.message}`);
        // 실행 자체가 안 된 경우에는 close 가 오지 않을 수 있다.
        if (child.pid === undefined) finish();
      });
      child.on('close', (code) => {
        if (!gotResult && !failed) fail(`Claude Code 가 답 없이 끝났어요 (종료 코드 ${code}). ${stderr.trim().split('\n').pop() || ''}`.trim());
        finish();
      });
      child.stdin.on('error', () => {});
      child.stdin.end(text);
    });
  }
}

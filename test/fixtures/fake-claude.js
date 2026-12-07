// 테스트에서 Claude Code 대신 띄우는 가짜 실행 파일 (DP-17).
// 실제 `claude --print --output-format stream-json` 이 내는 줄의 모양을 흉내 낸다.
// 받은 인자와 메시지는 FAKE_CLAUDE_LOG 에 한 줄씩 적어서 테스트가 확인할 수 있게 한다.

import fs from 'node:fs';

const args = process.argv.slice(2);
// `node --test` 는 test/ 아래의 파일을 모두 실행한다. 그렇게 불렸을 때는 입력을 기다리지 않고 바로 끝낸다.
if (!args.includes('--print')) process.exit(0);
let prompt = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) prompt += chunk;
if (process.env.FAKE_CLAUDE_LOG) fs.appendFileSync(process.env.FAKE_CLAUDE_LOG, `${JSON.stringify({ args, prompt })}\n`);

const resume = args.indexOf('--resume');
const session = resume >= 0 ? args[resume + 1] : 'sess-1';
const out = (o) => process.stdout.write(`${JSON.stringify({ session_id: session, ...o })}\n`);
const delta = (text) => out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } });
const blockStart = () => out({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } });
const say = (...pieces) => { blockStart(); for (const p of pieces) delta(p); out({ type: 'assistant', message: { content: [{ type: 'text', text: pieces.join('') }] } }); };
const ok = () => out({ type: 'result', subtype: 'success', is_error: false, result: '' });

out({ type: 'system', subtype: 'init', cwd: process.cwd(), tools: [] });

if (prompt.includes('죽어')) { process.stderr.write('가짜 오류: 로그인이 필요해요\n'); process.exit(3); }
if (prompt.includes('실패')) { out({ type: 'result', subtype: 'error_during_execution', is_error: true, result: '한도를 넘었어요' }); process.exit(1); }
if (prompt.includes('기다려')) await new Promise((r) => setTimeout(r, 30000));

if (prompt.includes('넘겨')) {
  // 표시가 두 조각에 걸쳐서 오는 경우.
  say('[[사내 ', '모델로]]');
} else if (prompt.includes('고쳐')) {
  out({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: `${process.cwd()}/todos.json` } }] } });
  say('고쳤', '어요.');
} else if (prompt.includes('통째로')) {
  // 조각 없이 완성된 글만 오는 경우.
  out({ type: 'assistant', message: { content: [{ type: 'text', text: '한 번에 온 답' }] } });
} else {
  say('답: ', prompt);
}
ok();

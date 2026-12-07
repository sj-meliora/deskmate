// 대화창의 슬래시 명령 (FR-33, DP-21). 명령은 화면이 해석하고 모델에게 보내지 않는다.
// 무엇을 하는지는 chat.js 가 이름으로 연결한다. 여기에는 이름과 설명, 고르는 규칙만 둔다.

export const COMMANDS = [
  { name: '/today', desc: '오늘 무엇부터 할지 물어요' },
  { name: '/clear', desc: '새 대화를 시작해요' },
];

/** 입력란에 적은 글로 시작하는 명령들. 명령을 고르는 중이 아니면 빈 목록이다. */
export function suggest(typed, commands = COMMANDS) {
  const t = typed.trim();
  if (!t.startsWith('/') || /\s/.test(t)) return [];
  return commands.filter((c) => c.name.startsWith(t));
}

/**
 * 보낸 글에서 명령을 고른다. 이름을 끝까지 적지 않았어도 맞는 명령이 하나뿐이면 그것으로 본다.
 * @returns {{command: object|null, name: string}} name 은 적은 명령의 이름이다.
 */
export function pick(text, commands = COMMANDS) {
  const name = text.trim().split(/\s+/)[0];
  const starts = commands.filter((c) => c.name.startsWith(name));
  return { name, command: commands.find((c) => c.name === name) || (starts.length === 1 ? starts[0] : null) };
}

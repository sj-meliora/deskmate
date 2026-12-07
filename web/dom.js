/** 요소를 만든다. text 는 글자로, on 은 이벤트로, 나머지는 속성으로 넣는다. */
export function h(tag, attrs, kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'text') el.textContent = String(v);
    else if (k === 'on') for (const [e, fn] of Object.entries(v)) el.addEventListener(e, fn);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids || []) if (c) el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  return el;
}

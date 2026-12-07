import test from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown, firstLine } from '../shared/markdown.js';

test('제목, 목록, 굵게, 기울임, 코드를 서식으로 바꾼다', () => {
  const html = renderMarkdown('## 제목\n\n- **굵게** 와 *기울임*\n- `코드`\n\n1. 하나\n2. 둘');
  assert.match(html, /<h4>제목<\/h4>/);
  assert.match(html, /<ul>\n<li><strong>굵게<\/strong> 와 <em>기울임<\/em><\/li>\n<li><code>코드<\/code><\/li>\n<\/ul>/);
  assert.match(html, /<ol>\n<li>하나<\/li>\n<li>둘<\/li>\n<\/ol>/);
});

test('코드 블록, 인용, 링크를 표시한다', () => {
  const html = renderMarkdown('```\nconst a = 1 < 2;\n```\n\n> 인용한 줄\n\n[문서](https://example.com/a?b=1)');
  assert.match(html, /<pre><code>const a = 1 &lt; 2;<\/code><\/pre>/);
  assert.match(html, /<blockquote>인용한 줄<\/blockquote>/);
  assert.match(html, /<a href="https:\/\/example\.com\/a\?b=1" target="_blank" rel="noopener">문서<\/a>/);
});

test('원문의 HTML 은 실행되지 않도록 글자로 바꾼다', () => {
  const html = renderMarkdown('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>');
  assert.doesNotMatch(html, /<script|<img/);
  assert.match(html, /&lt;script&gt;/);
});

test('http 가 아닌 링크는 링크로 만들지 않는다', () => {
  const html = renderMarkdown('[누르기](javascript:alert(1))');
  assert.doesNotMatch(html, /<a /);
});

test('코드 안의 기호는 서식으로 바꾸지 않는다', () => {
  assert.match(renderMarkdown('`a ** b ** c`'), /<code>a \*\* b \*\* c<\/code>/);
});

test('표처럼 지원하지 않는 문법은 원문 그대로 보여준다', () => {
  assert.match(renderMarkdown('| a | b |'), /<p>\| a \| b \|<\/p>/);
});

test('목록에 보여줄 첫 줄은 제목을 건너뛰고 기호를 뺀다', () => {
  assert.equal(firstLine('## 제목\n\n- **첫** 줄\n- 둘째'), '첫 줄');
  assert.equal(firstLine(''), '');
});

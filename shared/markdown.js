// 마크다운을 정해진 범위만 HTML 로 바꾼다 (FR-14, DP-15).
// 표시하는 것: 제목, 목록, 굵게, 기울임, 인라인 코드, 코드 블록, 링크, 인용.
// 그 밖의 문법과 HTML 은 실행하지 않고 글자 그대로 보여준다.

export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function inline(text) {
  // 코드 조각을 먼저 떼어 내서 그 안의 기호가 서식으로 바뀌지 않게 한다.
  const parts = String(text).split(/(`[^`]+`)/);
  return parts
    .map((part) => {
      if (/^`[^`]+`$/.test(part)) return `<code>${escapeHtml(part.slice(1, -1))}</code>`;
      let out = escapeHtml(part);
      out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
      out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      out = out.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
      return out;
    })
    .join('');
}

export function renderMarkdown(source) {
  const lines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let list = null; // 'ul' | 'ol'
  let para = [];
  let quote = [];

  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  const closePara = () => { if (para.length) { out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; } };
  const closeQuote = () => { if (quote.length) { out.push(`<blockquote>${quote.map(inline).join('<br>')}</blockquote>`); quote = []; } };
  const closeAll = () => { closeList(); closePara(); closeQuote(); };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^```/.test(line)) {
      closeAll();
      const code = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i])) { code.push(lines[i]); i += 1; }
      out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    const ul = line.match(/^\s*[-*]\s+(.*)$/);
    const ol = line.match(/^\s*\d+\.\s+(.*)$/);
    const bq = line.match(/^>\s?(.*)$/);
    if (heading) {
      closeAll();
      const level = Math.min(heading[1].length + 2, 6); // 노트 제목이 h2 라서 본문 제목은 h3 부터 쓴다.
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
    } else if (ul || ol) {
      closePara(); closeQuote();
      const tag = ul ? 'ul' : 'ol';
      if (list !== tag) { closeList(); out.push(`<${tag}>`); list = tag; }
      out.push(`<li>${inline((ul || ol)[1])}</li>`);
    } else if (bq) {
      closeList(); closePara();
      quote.push(bq[1]);
    } else if (!line.trim()) {
      closeAll();
    } else {
      closeList(); closeQuote();
      para.push(line);
    }
  }
  closeAll();
  return out.join('\n');
}

/** 목록에 보여줄 본문 첫 줄. 제목 줄은 건너뛰고 서식 기호는 뺀다. */
export function firstLine(source) {
  const line = String(source || '').split('\n').find((l) => l.trim() && !/^#/.test(l) && !/^```/.test(l)) || '';
  return line.replace(/^\s*([-*]|\d+\.|>)\s+/, '').replace(/[*`]/g, '').trim();
}

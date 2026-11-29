import { marked } from '/vendor/marked.esm.js';
import DOMPurify from '/vendor/purify.es.mjs';

// 사용자 · 관리자 페이지 공용 유틸
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// 마크다운 렌더링 — marked(GFM: 표·제목·목록·코드) + DOMPurify(XSS 차단)
marked.use({
  gfm: true,
  breaks: true,
  extensions: [{
    // 한국어 조사가 바로 붙는 **굵게**은 / **"따옴표"**도 굵게 처리 (CommonMark 규칙상 깨지는 경우 보완)
    name: 'strongCJK',
    level: 'inline',
    start: (src) => src.indexOf('**'),
    tokenizer(src) {
      const m = /^\*\*(?=\S)([\s\S]*?\S)\*\*(?!\*)/.exec(src);
      if (m) return { type: 'strongCJK', raw: m[0], text: m[1], tokens: this.lexer.inlineTokens(m[1]) };
    },
    renderer(token) { return `<strong>${this.parser.parseInline(token.tokens)}</strong>`; },
  }],
});

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') { node.setAttribute('target', '_blank'); node.setAttribute('rel', 'noopener noreferrer'); }
});

// streaming=true 이면 아직 닫히지 않은 **, ` 를 임시로 닫아 생성 중에도 기호가 노출되지 않게 함
export function md(src, { streaming = false } = {}) {
  let text = String(src || '');
  if (streaming) {
    const fences = (text.match(/^```/gm) || []).length;
    if (fences % 2) text += '\n```';
    else {
      const last = text.split('\n').at(-1);
      if (((last.match(/\*\*/g) || []).length) % 2) text += '**';
      if (((last.replace(/\*\*/g, '').match(/`/g) || []).length) % 2) text += '`';
    }
  }
  const html = DOMPurify.sanitize(marked.parse(text), { FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe', 'img'], FORBID_ATTR: ['style'] });
  return html.replace(/<table>/g, '<div class="md-table"><table>').replace(/<\/table>/g, '</table></div>');
}

const fmt = (opts) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', ...opts });
const fTime = fmt({ hour: '2-digit', minute: '2-digit', hour12: false });
const fFull = fmt({ year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const fDate = fmt({ month: 'long', day: 'numeric', weekday: 'short' });
export const time = (t) => (t ? fTime.format(new Date(t)) : '');
export const dateTime = (t) => (t ? fFull.format(new Date(t)).replace(/\. /g, '.').replace(/\.(\d\d:)/, ' $1') : '');
export const dayLabel = (t) => fDate.format(new Date(t));
export const kstDay = (t = Date.now()) => new Date(new Date(t).getTime() + 9 * 3600e3).toISOString().slice(0, 10);

export function toast(msg, isError = false) {
  let wrap = $('.toast-wrap');
  if (!wrap) { wrap = document.createElement('div'); wrap.className = 'toast-wrap'; wrap.setAttribute('role', 'status'); document.body.append(wrap); }
  const t = document.createElement('div');
  t.className = 'toast' + (isError ? ' is-error' : '');
  t.textContent = msg;
  wrap.append(t);
  setTimeout(() => t.remove(), 3200);
}

export async function api(url, opts = {}) {
  const init = { ...opts, headers: { ...(opts.headers || {}) } };
  if (opts.body && !(opts.body instanceof FormData)) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `요청 실패 (${res.status})`); e.status = res.status; e.code = data.code; throw e; }
  return data;
}

export const EMO = {
  anger: { ko: '분노', cls: 'emo-anger', color: 'var(--emo-anger)' },
  calm: { ko: '평온', cls: 'emo-calm', color: 'var(--emo-calm)' },
  sadness: { ko: '슬픔', cls: 'emo-sadness', color: 'var(--emo-sadness)' },
  joy: { ko: '기쁨', cls: 'emo-joy', color: 'var(--emo-joy)' },
};
export const EMO_KEYS = ['anger', 'sadness', 'calm', 'joy'];
export const emoChip = (label, extra = '') => {
  const e = EMO[label];
  return e ? `<span class="emo ${e.cls}"><span class="dot"></span>${e.ko}${extra}</span>` : `<span class="emo emo-none"><span class="dot"></span>미분석</span>`;
};

export const wordmarkHTML = (size = 32, ground = true) =>
  `<span class="wordmark" aria-label="kigle"><span class="letters" style="font-size:${size}px">${[...'kigle'].map((c) => `<span>${c}</span>`).join('')}</span>${ground ? `<span class="ground" style="height:${Math.max(2, Math.round(size / 10))}px"></span>` : ''}</span>`;

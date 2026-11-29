// 지식 자료 파싱 — PDF, 엑셀(xlsx), CSV, 텍스트/마크다운, 웹 링크
import ExcelJS from 'exceljs';
import { extractText, getDocumentProxy } from 'unpdf';

export class IngestError extends Error {}

const clean = (s) =>
  String(s ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

export async function parsePdf(buffer) {
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  const { totalPages, text } = await extractText(pdf, { mergePages: false });
  const pages = text.map((t, i) => (clean(t) ? `[${i + 1}쪽]\n${clean(t)}` : '')).filter(Boolean);
  if (!pages.length) throw new IngestError('PDF에서 텍스트를 찾지 못했습니다. (스캔 이미지 PDF는 지원하지 않습니다)');
  return { text: pages.join('\n\n'), meta: { pages: totalPages } };
}

function cellText(v) {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((r) => r.text).join('');
    if ('result' in v) return cellText(v.result);
    if (v.text) return cellText(v.text);
    if (v.hyperlink) return v.hyperlink;
    if (v.error) return '';
    return '';
  }
  return String(v);
}

// 표를 "헤더: 값" 형태의 줄로 바꿔서 검색·이해가 쉽도록 만듦
function rowsToText(rows, title) {
  const nonEmpty = rows.filter((r) => r.some((c) => c.trim()));
  if (!nonEmpty.length) return '';
  const header = nonEmpty[0].map((h, i) => h.trim() || `열${i + 1}`);
  const lines = nonEmpty.slice(1).map((r) =>
    r
      .map((c, i) => (c.trim() ? `${header[i] || `열${i + 1}`}: ${c.trim()}` : ''))
      .filter(Boolean)
      .join(' | '),
  );
  const body = lines.length ? lines.join('\n') : header.join(' | ');
  return `[시트: ${title}]\n${body}`;
}

export async function parseExcel(buffer) {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer);
  } catch {
    throw new IngestError('엑셀 파일을 읽지 못했습니다. .xlsx 형식으로 저장해서 올려 주세요. (.xls 구형식은 지원하지 않습니다)');
  }
  const parts = [];
  let rowsTotal = 0;
  wb.eachSheet((ws) => {
    const rows = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const vals = [];
      for (let c = 1; c <= ws.columnCount; c++) vals.push(cellText(row.getCell(c).value).replace(/\s+/g, ' '));
      rows.push(vals);
    });
    rowsTotal += rows.length;
    const t = rowsToText(rows, ws.name);
    if (t) parts.push(t);
  });
  if (!parts.length) throw new IngestError('엑셀 파일에 내용이 없습니다.');
  return { text: clean(parts.join('\n\n')), meta: { sheets: parts.length, rows: rowsTotal } };
}

function parseCsvRows(src) {
  const rows = [];
  let row = [], cell = '', q = false;
  const delim = (src.split('\n')[0].match(/\t/g)?.length || 0) > (src.split('\n')[0].match(/,/g)?.length || 0) ? '\t' : ',';
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export function parseCsv(buffer, name = 'CSV') {
  const src = decodeText(buffer);
  const rows = parseCsvRows(src);
  const t = rowsToText(rows, name);
  if (!t) throw new IngestError('CSV 파일에 내용이 없습니다.');
  return { text: clean(t), meta: { rows: rows.length } };
}

function decodeText(buffer) {
  const utf8 = new TextDecoder('utf-8').decode(buffer).replace(/^﻿/, '');
  // 한국어 엑셀이 저장한 CSV(EUC-KR) 대응
  if (utf8.includes('�')) {
    try { return new TextDecoder('euc-kr').decode(buffer); } catch {}
  }
  return utf8;
}

export function parsePlain(buffer) {
  const text = clean(decodeText(buffer));
  if (!text) throw new IngestError('파일에 내용이 없습니다.');
  return { text, meta: {} };
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', hellip: '…', ndash: '–', mdash: '—', copy: '©' };
const decodeEntities = (s) =>
  s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ' ';
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });

export function htmlToText(html) {
  const rawTitle = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '';
  const s = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe|head)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(nav|footer)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/(p|div|section|article|h[1-6]|li|tr|table|ul|ol|header|main|blockquote|dd|dt)>/gi, '\n')
    .replace(/<(td|th)\b[^>]*>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ');
  const title = decodeEntities(rawTitle.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim().slice(0, 120);
  return { title, text: clean(decodeEntities(s)) };
}

export async function fetchUrl(rawUrl) {
  let url;
  try { url = new URL(rawUrl); } catch { throw new IngestError('올바른 링크 형식이 아닙니다.'); }
  if (!/^https?:$/.test(url.protocol)) throw new IngestError('http 또는 https 링크만 추가할 수 있습니다.');
  const ctrl = AbortSignal.timeout(20_000);
  let res;
  try {
    res = await fetch(url, { signal: ctrl, redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (compatible; KigleKnowledgeBot/1.0)', Accept: 'text/html,application/pdf,text/plain;q=0.9,*/*;q=0.5' } });
  } catch (e) {
    throw new IngestError('링크에 접속하지 못했습니다: ' + (e.name === 'TimeoutError' ? '시간 초과' : e.message));
  }
  if (!res.ok) throw new IngestError(`링크를 불러오지 못했습니다. (HTTP ${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 15 * 1024 * 1024) throw new IngestError('링크의 문서가 너무 큽니다. (15MB 초과)');
  const type = res.headers.get('content-type') || '';
  if (type.includes('pdf') || url.pathname.toLowerCase().endsWith('.pdf')) {
    const r = await parsePdf(buf);
    return { ...r, title: decodeURIComponent(url.pathname.split('/').pop() || url.hostname) };
  }
  if (type.includes('html') || type === '') {
    const charset = type.match(/charset=([\w-]+)/i)?.[1] || buf.toString('latin1').match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] || 'utf-8';
    let html;
    try { html = new TextDecoder(charset).decode(buf); } catch { html = buf.toString('utf8'); }
    const { title, text } = htmlToText(html);
    if (text.length < 30) throw new IngestError('페이지에서 읽을 수 있는 본문을 찾지 못했습니다. (자바스크립트로만 그려지는 페이지일 수 있어요)');
    return { text, title: title || url.hostname, meta: {} };
  }
  if (type.startsWith('text/') || type.includes('json')) {
    return { ...parsePlain(buf), title: url.hostname + url.pathname };
  }
  throw new IngestError(`지원하지 않는 링크 형식입니다. (${type})`);
}

export function detectType(filename, mimetype = '') {
  const ext = filename.toLowerCase().split('.').pop();
  if (ext === 'pdf' || mimetype.includes('pdf')) return 'pdf';
  if (ext === 'xlsx' || ext === 'xlsm') return 'excel';
  if (ext === 'xls') return 'xls';
  if (ext === 'csv' || ext === 'tsv') return 'csv';
  if (['txt', 'md', 'markdown', 'json'].includes(ext) || mimetype.startsWith('text/')) return 'text';
  return null;
}

export async function parseFile(buffer, filename, mimetype) {
  const type = detectType(filename, mimetype);
  if (type === 'pdf') return { type, ...(await parsePdf(buffer)) };
  if (type === 'excel') return { type, ...(await parseExcel(buffer)) };
  if (type === 'xls') throw new IngestError('.xls 구형식은 지원하지 않습니다. 엑셀에서 .xlsx로 다시 저장해 올려 주세요.');
  if (type === 'csv') return { type, ...parseCsv(buffer, filename) };
  if (type === 'text') return { type, ...parsePlain(buffer) };
  throw new IngestError('지원하지 않는 파일 형식입니다. (PDF, XLSX, CSV, TXT, MD)');
}

// 검색 단위로 자르기 — 문단 경계를 우선, 긴 문단은 문장 단위로
export function chunkText(text, size = 900, overlap = 150) {
  const paras = text.split(/\n{2,}|(?=\n\[)/).map((p) => p.trim()).filter(Boolean);
  const pieces = [];
  for (const p of paras) {
    if (p.length <= size) { pieces.push(p); continue; }
    const sentences = p.split(/(?<=[.!?。])\s+|\n/);
    let buf = '';
    for (const s of sentences) {
      if (s.length > size) {
        if (buf) { pieces.push(buf); buf = ''; }
        for (let i = 0; i < s.length; i += size - overlap) pieces.push(s.slice(i, i + size));
      } else if ((buf + ' ' + s).length > size) { pieces.push(buf); buf = s; }
      else buf = buf ? buf + ' ' + s : s;
    }
    if (buf) pieces.push(buf);
  }
  const chunks = [];
  let cur = '';
  for (const p of pieces) {
    if (cur && (cur + '\n\n' + p).length > size) {
      chunks.push(cur);
      const tail = cur.slice(-overlap);
      cur = (tail.length < cur.length ? '…' + tail + '\n\n' : '') + p;
      if (cur.length > size * 1.3) { chunks.push(cur); cur = ''; }
    } else cur = cur ? cur + '\n\n' + p : p;
  }
  if (cur) chunks.push(cur);
  return chunks;
}

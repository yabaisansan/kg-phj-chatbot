// 저장소 — 로컬은 JSON 파일(DATA_DIR/db.json · chunks.json), 배포(Vercel)는 Upstash Redis.
//
// 데이터는 두 종류로 나뉜다.
//  · 콘텐츠: 설정 · 지식 문서 · NPC (db.data) + 지식 조각·임베딩 (chunkStore.data)
//    — 관리자만 고친다. 메모리에 들고 있다가 요청마다 syncContent()로 최신인지 확인한다.
//    — 고친 뒤에는 반드시 await saveContent() (Vercel은 응답 후 메모리가 사라질 수 있다).
//  · 플레이 기록: 대화(session) 하나 = 레코드 하나 { ...session, messages: [...] }
//    — getSession / putSession / updateSession 으로 다룬다. 감정 분석 결과는 대화 레코드와
//      따로 저장해서(setEmotion), 대화가 이어지는 중에 분석이 끝나도 서로 덮어쓰지 않는다.
//
// 저장소 선택: STORAGE=redis 이거나 Vercel 위에서 Redis 환경 변수(KV_REST_API_URL/TOKEN 또는
// UPSTASH_REDIS_REST_URL/TOKEN)가 있으면 Redis, 아니면 파일. STORAGE=file 로 파일을 강제할 수 있다.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DEFAULT_GAME } from './game.js';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');

export const newId = (prefix = '') => prefix + crypto.randomBytes(12).toString('hex');

export const DEFAULT_SETTINGS = {
  bot: {
    name: '키글 도우미',
    greeting: '안녕하세요! 궁금한 점을 편하게 물어보세요. 등록된 안내 자료 안에서 정확하게 답해 드릴게요.',
    persona: '친절하고 차분한 안내 도우미입니다. 질문에 정확하고 따뜻하게 답합니다.',
    suggestions: [],
    baseKnowledge: '',
  },
  rules: {
    list: [
      { id: 'r_default_1', text: '확실하지 않은 내용은 추측하지 말고 모른다고 안내합니다.', enabled: true },
      { id: 'r_default_2', text: '가격·일정 등 숫자 정보는 지식에 적힌 그대로 전달합니다.', enabled: true },
      { id: 'r_default_3', text: '개인정보(주민번호, 카드번호 등)는 요청하거나 저장하지 않도록 안내합니다.', enabled: true },
    ],
    refusalMessage: '죄송해요, 그 질문은 제가 안내할 수 있는 범위를 벗어나요. 등록된 안내 내용과 관련된 질문을 해 주세요.',
    tone: 'friendly',
    answerLength: 'normal',
    allowSmallTalk: true,
    showSources: false,
  },
  game: DEFAULT_GAME,
  limits: {
    enabled: true,
    maintenanceMessage: '지금은 챗봇 점검 중이에요. 잠시 후 다시 이용해 주세요.',
    maxMessageLength: 4000,
    maxMessagesPerSession: 100,
    dailyLimitPerUser: 50,
    dailyLimitPerIp: 100,
    cooldownSeconds: 2,
    hoursEnabled: false,
    hoursStart: '09:00',
    hoursEnd: '18:00',
    blockedNames: [],
    blockedWords: [],
  },
};

// npcs: 게임 NPC 목록. docIds에 연결된 지식 문서만 해당 NPC가 참고한다.
const DEFAULT_CONTENT = { settings: DEFAULT_SETTINGS, knowledge: [], npcs: [] };
const CONTENT_KEYS = Object.keys(DEFAULT_CONTENT);

const clone = (v) => structuredClone(v);
function deepMerge(base, over) {
  if (Array.isArray(base) || typeof base !== 'object' || base === null) return over === undefined ? clone(base) : over;
  const out = {};
  for (const k of new Set([...Object.keys(base), ...Object.keys(over || {})])) {
    out[k] = k in base ? deepMerge(base[k], over?.[k]) : over[k];
  }
  return out;
}
const pickContent = (d) => Object.fromEntries(CONTENT_KEYS.map((k) => [k, d[k]]));

// ═══════════════════════ 파일 저장소 (로컬) ═══════════════════════
// db.json: { settings, knowledge, npcs, sessions: [{ ...session, messages }], emotions: { sid: { mid: {...} } }, counters }
class FileBackend {
  kind = 'file';
  constructor(dir) {
    this.dir = dir;
    this.dbFile = path.join(dir, 'db.json');
    this.chunkFile = path.join(dir, 'chunks.json');
    fs.mkdirSync(dir, { recursive: true });
    this.raw = this.#read(this.dbFile, {});
    this.chunks = this.#read(this.chunkFile, { chunks: [] });
    this.raw.sessions ||= [];
    this.raw.emotions ||= {};
    this.raw.counters ||= {};
    // 예전 형식(sessions와 messages가 따로 있는 배열) → 대화 레코드에 messages를 넣는다
    if (Array.isArray(this.raw.messages)) {
      const bySid = new Map();
      for (const m of this.raw.messages) (bySid.get(m.sessionId) || bySid.set(m.sessionId, []).get(m.sessionId)).push(m);
      for (const s of this.raw.sessions) s.messages ||= bySid.get(s.id) || [];
      delete this.raw.messages;
      this.#write();
    }
  }
  #read(file, fallback) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (e) { if (e.code !== 'ENOENT') console.warn(`[store] ${path.basename(file)} 읽기 실패, 새로 시작합니다:`, e.message); return fallback; }
  }
  #write(chunks = false) {
    const put = (file, data) => { const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(data)); fs.renameSync(tmp, file); };
    put(this.dbFile, this.raw);
    if (chunks) put(this.chunkFile, this.chunks);
  }
  async loadContent() { return { content: pickContent(this.raw), chunks: this.chunks, ver: '0', chunksVer: '0' }; }
  async versions() { return { ver: '0', chunksVer: '0' }; }   // 이 프로세스만 쓰므로 바뀌지 않는다
  async loadChunks() { return this.chunks; }
  async saveContent(content, chunks) {
    Object.assign(this.raw, clone(content));
    if (chunks) this.chunks = clone(chunks);
    this.#write(Boolean(chunks));
    return { ver: '0', chunksVer: '0' };
  }
  async getSession(id) { const s = this.raw.sessions.find((x) => x.id === id); return s ? clone(s) : null; }
  async putSession(s) {
    const i = this.raw.sessions.findIndex((x) => x.id === s.id);
    if (i >= 0) this.raw.sessions[i] = clone(s); else this.raw.sessions.unshift(clone(s));
    this.#write();
  }
  async deleteSession(id) {
    const before = this.raw.sessions.length;
    this.raw.sessions = this.raw.sessions.filter((s) => s.id !== id);
    delete this.raw.emotions[id];
    this.#write();
    return before !== this.raw.sessions.length;
  }
  async listSessions() {
    const out = clone(this.raw.sessions);
    out.sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1));
    return out.map((s) => ({ s, emo: this.raw.emotions[s.id] || {} }));
  }
  async getEmotions(sid) { return clone(this.raw.emotions[sid] || {}); }
  async setEmotion(sid, mid, value) { (this.raw.emotions[sid] ||= {})[mid] = value; this.#write(); }
  async incr(key, ttlSec) {
    const now = Date.now();
    for (const [k, v] of Object.entries(this.raw.counters)) if (v.exp < now) delete this.raw.counters[k];
    const c = this.raw.counters[key] || { n: 0, exp: now + ttlSec * 1000 };
    c.n += 1;
    this.raw.counters[key] = c;
    this.#write();
    return c.n;
  }
  async getCount(key) { const c = this.raw.counters[key]; return c && c.exp >= Date.now() ? c.n : 0; }
  async delCount(key) { delete this.raw.counters[key]; this.#write(); }
}

// ═══════════════════════ Redis 저장소 (Vercel) ═══════════════════════
// 키: content / content:ver · chunks / chunks:ver · sess:<id> (대화 레코드) · sessions (생성 시각 순 정렬 집합)
//     emo:<sid> (해시: 메시지 ID → 감정) · cnt:<key> (만료 있는 카운터)
class RedisBackend {
  kind = 'redis';
  constructor(Redis, url, token) { this.r = new Redis({ url, token }); }
  async versions() {
    const [ver, chunksVer] = await this.r.mget('content:ver', 'chunks:ver');
    return { ver: String(ver ?? '0'), chunksVer: String(chunksVer ?? '0') };
  }
  async loadContent() {
    const [content, chunks, ver, chunksVer] = await this.r.mget('content', 'chunks', 'content:ver', 'chunks:ver');
    return { content: content || {}, chunks: chunks || { chunks: [] }, ver: String(ver ?? '0'), chunksVer: String(chunksVer ?? '0') };
  }
  async loadChunks() { return (await this.r.get('chunks')) || { chunks: [] }; }
  async saveContent(content, chunks) {
    const p = this.r.multi();
    p.set('content', content);
    p.incr('content:ver');
    if (chunks) { p.set('chunks', chunks); p.incr('chunks:ver'); }
    const res = await p.exec();
    const ver = String(res[1]);
    return chunks ? { ver, chunksVer: String(res[3]) } : { ver };
  }
  async getSession(id) { return id ? (await this.r.get(`sess:${id}`)) || null : null; }
  async putSession(s) {
    const p = this.r.multi();
    p.set(`sess:${s.id}`, s);
    p.zadd('sessions', { score: Date.parse(s.createdAt) || Date.now(), member: s.id });
    await p.exec();
  }
  async deleteSession(id) {
    const p = this.r.multi();
    p.del(`sess:${id}`);
    p.del(`emo:${id}`);
    p.zrem('sessions', id);
    const res = await p.exec();
    return res[0] > 0;
  }
  async listSessions() {
    const ids = await this.r.zrange('sessions', 0, -1, { rev: true });
    const out = [];
    for (let i = 0; i < ids.length; i += 200) {
      const part = ids.slice(i, i + 200);
      const p = this.r.pipeline();
      for (const id of part) { p.get(`sess:${id}`); p.hgetall(`emo:${id}`); }
      const res = await p.exec();
      part.forEach((_, j) => { if (res[2 * j]) out.push({ s: res[2 * j], emo: res[2 * j + 1] || {} }); });
    }
    return out;
  }
  async getEmotions(sid) { return (await this.r.hgetall(`emo:${sid}`)) || {}; }
  async setEmotion(sid, mid, value) { await this.r.hset(`emo:${sid}`, { [mid]: value }); }
  async incr(key, ttlSec) {
    const p = this.r.multi();
    p.incr(`cnt:${key}`);
    p.expire(`cnt:${key}`, ttlSec, 'NX');
    const [n] = await p.exec();
    return n;
  }
  async getCount(key) { return Number(await this.r.get(`cnt:${key}`)) || 0; }
  async delCount(key) { await this.r.del(`cnt:${key}`); }
}

// ═══════════════════════ 저장소 선택 ═══════════════════════
export function redisEnv() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url, token } : null;
}
export function storageKind() {
  const want = process.env.STORAGE?.trim().toLowerCase();
  if (want === 'file') return 'file';
  if (want === 'redis' || (process.env.VERCEL && redisEnv())) return 'redis';
  return 'file';
}

// kind: 'file' | 'redis' — 데이터 옮기기 스크립트(scripts/data-sync.js)도 이걸로 양쪽을 연다
export async function openBackend(kind, dir = DATA_DIR) {
  if (kind === 'redis') {
    const env = redisEnv();
    if (!env) throw new Error('Redis 환경 변수(KV_REST_API_URL / KV_REST_API_TOKEN)가 없습니다.');
    const { Redis } = await import('@upstash/redis');
    return new RedisBackend(Redis, env.url, env.token);
  }
  if (process.env.VERCEL) throw new Error('Vercel에서는 파일에 저장할 수 없습니다. Upstash Redis를 연결해 주세요.');
  return new FileBackend(dir);
}
let backendP = null;
export const backend = () => (backendP ||= openBackend(storageKind()));

// ═══════════════════════ 콘텐츠 (메모리 캐시) ═══════════════════════
export const db = { data: clone(DEFAULT_CONTENT) };
export const chunkStore = { data: { chunks: [] } };
const cache = { loaded: false, ver: null, chunksVer: null, checkedAt: 0 };

function applyContent(content) { db.data = deepMerge(DEFAULT_CONTENT, pickContent(content || {})); }
function applyChunks(chunks) { chunkStore.data = { chunks: Array.isArray(chunks?.chunks) ? chunks.chunks : [] }; }

// 요청마다 부른다. 다른 서버(인스턴스)에서 관리자가 고쳤으면 다시 읽는다.
export async function syncContent() {
  const b = await backend();
  if (!cache.loaded) {
    const { content, chunks, ver, chunksVer } = await b.loadContent();
    applyContent(content); applyChunks(chunks);
    Object.assign(cache, { loaded: true, ver, chunksVer, checkedAt: Date.now() });
    return;
  }
  if (b.kind === 'file' || Date.now() - cache.checkedAt < 500) return;
  const v = await b.versions();
  cache.checkedAt = Date.now();
  if (v.ver !== cache.ver) { const { content, ver } = await b.loadContent(); applyContent(content); cache.ver = ver; }
  if (v.chunksVer !== cache.chunksVer) { applyChunks(await b.loadChunks()); cache.chunksVer = v.chunksVer; }
}

// 콘텐츠를 고친 뒤 부른다. chunks: true면 지식 조각(임베딩 포함, 큼)도 저장한다.
export async function saveContent({ chunks = false } = {}) {
  const b = await backend();
  const v = await b.saveContent(pickContent(db.data), chunks ? chunkStore.data : null);
  // 내가 쓴 버전은 다시 읽지 않는다
  if (v.ver) cache.ver = v.ver;
  if (v.chunksVer) cache.chunksVer = v.chunksVer;
}

// ═══════════════════════ 플레이 기록 ═══════════════════════
export const getSession = async (id) => (id ? (await backend()).getSession(String(id)) : null);
export const putSession = async (s) => (await backend()).putSession(s);
export const deleteSession = async (id) => (await backend()).deleteSession(String(id));
export const setEmotion = async (sid, mid, value) => (await backend()).setEmotion(sid, mid, value);

// 읽고 → 고치고 → 쓰기. 다른 요청(힌트 등)이 그 사이에 바꾼 값을 덮어쓰지 않도록 쓰기 직전에 다시 읽는다.
export async function updateSession(id, fn) {
  const s = await getSession(id);
  if (!s) return null;
  fn(s);
  await putSession(s);
  return s;
}

// 감정 분석 결과를 메시지에 합친다 (관리자 화면용)
const withEmotions = (s, emo) => ({ ...s, messages: (s.messages || []).map((m) => (emo[m.id] ? { ...m, ...emo[m.id] } : m)) });
export async function getSessionWithEmotions(id) {
  const s = await getSession(id);
  return s ? withEmotions(s, await (await backend()).getEmotions(s.id)) : null;
}
// 전체 대화 (최근 생성 순, 감정 포함)
export async function listSessions() {
  return (await (await backend()).listSessions()).map(({ s, emo }) => withEmotions(s, emo));
}

// 만료되는 카운터 (일일 이용 제한 · 로그인 실패 횟수)
export const incrCounter = async (key, ttlSec) => (await backend()).incr(key, ttlSec);
export const getCounter = async (key) => (await backend()).getCount(key);
export const resetCounter = async (key) => (await backend()).delCount(key);

// ── 시간 유틸 (KST 기준) ──
const KST = 9 * 3600 * 1000;
export const kstDay = (t = Date.now()) => new Date(new Date(t).getTime() + KST).toISOString().slice(0, 10);
export const kstHM = (t = Date.now()) => new Date(new Date(t).getTime() + KST).toISOString().slice(11, 16);
export const fmtKst = (t) => new Date(new Date(t).getTime() + KST).toISOString().replace('T', ' ').slice(0, 19);

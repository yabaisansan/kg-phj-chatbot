// Kigle Chatbot 서버 — 사용자 챗봇 페이지(/)와 관리자 페이지(/admin)
// 로컬: node server.js (JSON 파일 저장) · Vercel: 이 파일의 export default app을 함수로 실행 (Upstash Redis 저장)
import './lib/env.js';   // .env를 가장 먼저 읽는다
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import { waitUntil } from '@vercel/functions';
import { ROOT, db, newId, kstDay, fmtKst, DEFAULT_SETTINGS, syncContent, saveContent, getSession, putSession, updateSession, deleteSession, getSessionWithEmotions, listSessions, setEmotion, incrCounter, getCounter, resetCounter, storageKind } from './lib/store.js';
import { streamAnswer, analyzeEmotion, scoreTurn, suggestReplies, friendlyError, hasKey, chatModel, emotionModel, embeddingModel, EMOTIONS } from './lib/ai.js';
import { parseFile, fetchUrl, IngestError } from './lib/ingest.js';
import { addDocument, removeDocument, removeAllDocuments, docChunks, retrieve, buildInstructions, buildNpcInstructions, npcTurnGuide, knowledgeStats, embedMissing, TONE_OPTIONS, LENGTH_OPTIONS } from './lib/knowledge.js';
import { checkMessage, checkName, checkService } from './lib/limits.js';
import { DEFAULT_GAME, GIFTS, newGameState, judge, clampInt, buildScoreInstructions, buildScoreInput, moodGuide, silentReason, buildHintInstructions } from './lib/game.js';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

const clientIp = (req) => (req.headers['x-forwarded-for']?.split(',')[0] || req.socket.remoteAddress || '').trim().replace(/^::ffff:/, '');
const nowIso = () => new Date().toISOString();
const findNpc = (id) => (id ? db.data.npcs.find((n) => n.id === id) : null);
const activeNpc = (id) => { const n = findNpc(id); return n?.enabled ? n : null; };
const NPC_GONE = '이 NPC와는 지금 대화할 수 없어요. 관리자 페이지에서 NPC가 켜져 있는지 확인해 주세요.';
// NPC 대화 방식: chat = AI가 대화, silent = AI 없이 정해진 한마디(기본 "...")만 반복
const NPC_BEHAVIORS = ['chat', 'silent'];
const silentReply = (npc) => npc.fixedReply?.trim() || '...';
const usesGauge = (npc) => Boolean(npc);   // 무응답 NPC도 게이지 사용 (말을 걸수록 깎임)
const gameRules = () => ({ ...DEFAULT_GAME, ...db.data.settings.game });
// 게임 화면이 쓰는 NPC 공개 정보 (지식·성격 같은 내부 설정은 내보내지 않음)
const publicNpc = (n) => ({ id: n.id, name: n.name, genre: n.genre, greeting: n.greeting, behavior: n.behavior || 'chat', initiates: Boolean(n.initiates) });

// 모든 API 요청 전에 콘텐츠(설정·NPC·지식)가 최신인지 확인 (다른 인스턴스에서 관리자가 고쳤을 수 있다)
app.use('/api', async (req, res, next) => { await syncContent(); next(); });

// ═══════════════════════ 공개 API (사용자 챗봇) ═══════════════════════

app.get('/api/public/config', (req, res) => {
  const { bot } = db.data.settings;
  const L = db.data.settings.limits;
  const common = { maxMessageLength: L.maxMessageLength, notice: checkService()?.message || null };
  if (req.query.npc) {
    const npc = activeNpc(String(req.query.npc));
    if (!npc) return res.status(404).json({ error: NPC_GONE, code: 'no_npc' });
    return res.json({ ...common, npc: publicNpc(npc), name: npc.name, greeting: npc.greeting, suggestions: [] });
  }
  res.json({ ...common, name: bot.name, greeting: bot.greeting, suggestions: bot.suggestions.filter(Boolean).slice(0, 6) });
});

// 게임 화면용: 흥미 게이지 규칙
app.get('/api/public/game', (req, res) => {
  const R = gameRules();
  const pick = (keys) => Object.fromEntries(keys.map((k) => [k, R[k]]));
  res.json(pick(['startInterest', 'maxInterest', 'friendAt', 'friendsGoal', 'hintsTotal',
    'batteryMax', 'batteryPerMessage', 'batteryLeave', 'batteryAwkward', 'batteryFriend', 'batteryRest', 'batterySnack', 'dayStart', 'dayEnd', 'realMinutes']));
});

// 게임 화면용: 말문이 막혔을 때 추천 말 3개 (횟수 제한은 게임 화면이 한 판 기준으로 관리)
app.post('/api/hint', async (req, res) => {
  const s = await getSession(req.body?.sessionId);
  if (!s) return res.status(404).json({ error: '대화가 만료되었습니다.', code: 'no_session' });
  const npc = activeNpc(s.npcId);
  if (!npc) return res.status(410).json({ error: NPC_GONE, code: 'no_npc' });
  if (s.game && s.game.status !== 'talking') return res.status(409).json({ error: '이미 끝난 대화예요.', code: 'conversation_over' });
  const svc = checkService();
  if (svc) return res.status(503).json({ error: svc.message });
  if ((s.hintsUsed || 0) >= gameRules().hintsTotal) return res.status(429).json({ error: '힌트를 모두 사용했어요.', code: 'no_hints' });
  if (npc.behavior === 'silent') {
    // 무응답 NPC는 AI 없이 정해진 조언
    return res.json({ options: [], tip: '이 사람은 대화할 생각이 없어 보여요. 계속 말을 걸면 흥미가 떨어지니 조용히 자리를 뜨는 게 좋겠어요. (Esc)' });
  }
  try {
    const history = s.messages.filter((m) => m.content && !m.error).slice(-8);
    const lines = history.map((m) => `${m.role === 'user' ? s.userName : npc.name}: ${m.content}`);
    if (!lines.length && npc.greeting) lines.push(`${npc.name}: ${npc.greeting}`);
    const input = lines.length ? `[지금까지 대화]\n${lines.join('\n')}` : '[아직 대화를 시작하지 않았습니다]';
    const options = await suggestReplies({ instructions: buildHintInstructions({ npc }), input });
    await updateSession(s.id, (x) => { x.hintsUsed = (x.hintsUsed || 0) + 1; });
    res.json({ options });
  } catch (e) {
    console.warn('[hint]', friendlyError(e));
    res.status(500).json({ error: '힌트를 만들지 못했어요. 잠시 후 다시 시도해 주세요.' });
  }
});

// 게임 화면용: 대화 가능한 NPC 목록
app.get('/api/public/npcs', (req, res) => {
  res.json({ npcs: db.data.npcs.filter((n) => n.enabled).map(publicNpc) });
});

app.post('/api/session', async (req, res) => {
  const userName = String(req.body?.name || '').replace(/[\u0000-\u001F<>]/g, '').trim().slice(0, 20);
  if (!userName) return res.status(400).json({ error: '이름을 입력해 주세요.' });
  const blocked = checkName(userName);
  if (blocked) return res.status(403).json({ error: blocked });
  const svc = checkService();
  if (svc) return res.status(503).json({ error: svc.message });
  let npcId = null;
  if (req.body?.npcId) {
    const npc = activeNpc(String(req.body.npcId));
    if (!npc) return res.status(404).json({ error: NPC_GONE, code: 'no_npc' });
    npcId = npc.id;
  }
  const s = { id: newId('s_'), userName, npcId, createdAt: nowIso(), lastAt: nowIso(), ip: clientIp(req), userAgent: String(req.headers['user-agent'] || '').slice(0, 200), messages: [] };
  if (usesGauge(findNpc(npcId))) s.game = newGameState(gameRules());
  await putSession(s);
  res.json({ sessionId: s.id, userName, npcId, game: s.game || null });
});

app.get('/api/session/:id', async (req, res) => {
  const s = await getSession(req.params.id);
  if (!s) return res.status(404).json({ error: '대화를 찾을 수 없습니다.' });
  res.json({
    sessionId: s.id,
    userName: s.userName,
    npcId: s.npcId || null,
    game: s.game || null,
    messages: s.messages.filter((m) => m.content || m.error).map((m) => ({ role: m.role, content: m.content || '', error: Boolean(m.error), createdAt: m.createdAt })),
  });
});

app.post('/api/chat', async (req, res) => {
  const s = await getSession(req.body?.sessionId);
  if (!s) return res.status(404).json({ error: '대화가 만료되었습니다. 새 대화를 시작해 주세요.', code: 'no_session' });
  const text = String(req.body?.message || '').trim();
  const ip = clientIp(req);
  const npc = s.npcId ? activeNpc(s.npcId) : null;
  if (s.npcId && !npc) return res.status(410).json({ error: NPC_GONE, code: 'no_npc' });
  const g = usesGauge(npc) ? (s.game ||= newGameState(gameRules())) : null;
  if (g && g.status !== 'talking') return res.status(409).json({ error: '이미 끝난 대화예요.', code: 'conversation_over', game: g });
  const block = await checkMessage({ session: s, text, ip });
  if (block) return res.status(429).json({ error: block.message, code: block.code });

  const history = s.messages.filter((m) => m.content && !m.error).slice(-20);
  const userMsg = { id: newId('m_'), sessionId: s.id, role: 'user', content: text, createdAt: nowIso(), ip, emotion: null, hinted: req.body?.hinted === true };
  await updateSession(s.id, (x) => { x.messages.push(userMsg); x.lastAt = userMsg.createdAt; if (g) x.game = g; });

  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
  const ctrl = new AbortController();
  res.on('close', () => ctrl.abort());

  const botMsg = { id: newId('m_'), sessionId: s.id, role: 'assistant', content: '', createdAt: null };
  try {
    if (npc?.behavior === 'silent') {
      // 말 없는 NPC — AI를 부르지 않고 정해진 한마디만 돌려준다. 말을 걸 때마다 흥미가 깎이고 0이 되면 자리를 뜬다
      if (g) {
        const R = gameRules();
        const delta = -clampInt(R.silentPenalty, 0, R.maxInterest);
        g.interest = clampInt(g.interest + delta, 0, R.maxInterest);
        g.turns += 1;
        g.status = judge(g, R);
        const reason = g.status === 'left' ? '조용히 자리를 뜬다' : silentReason(g.turns);
        userMsg.score = { delta, reason, interest: g.interest };
        send({ type: 'state', game: { ...g }, delta, reason });
      }
      botMsg.content = silentReply(npc);
      botMsg.knowledgeMode = 'silent';
      send({ type: 'delta', text: botMsg.content });
    } else {
      // 지식 검색은 채점과 동시에 진행 (답변 대기 시간 줄이기)
      const prevUser = history.filter((m) => m.role === 'user').slice(-1).map((m) => m.content);
      const knowledgeP = retrieve([...prevUser, text].join('\n'), npc);
      let mood = '';
      if (g) {
        // 흥미 점수: 유저의 말을 먼저 채점하고, 결과(기분·친구·이탈)를 답변에 반영한다
        const R = gameRules();
        let sc = { delta: 0, reason: '' };
        const offer = GIFTS[npc.gift] && !g.gifted ? npc.gift : null;   // 간식 나눔러: 아직 안 받았으면 받는지 함께 판단
        try {
          sc = await scoreTurn({ instructions: buildScoreInstructions({ npc, rules: R, interest: g.interest, gift: offer }), input: buildScoreInput(history, npc.name, s.userName, text), gift: Boolean(offer) });
        } catch (e) { console.warn('[score]', friendlyError(e)); }
        const gift = offer && sc.giftAccepted ? offer : null;
        if (gift) g.gifted = gift;
        let delta = clampInt(sc.delta, -R.maxDelta, R.maxDelta);
        if (userMsg.hinted && delta > 0) delta = Math.max(0, delta - clampInt(R.hintPenalty, 0, R.maxDelta));   // 힌트를 그대로 쓰면 효과 소폭 감소
        g.interest = clampInt(g.interest + delta, 0, R.maxInterest);
        g.turns += 1;
        g.status = judge(g, R);
        userMsg.score = { delta, reason: sc.reason, interest: g.interest, ...(gift && { gift }) };
        send({ type: 'state', game: { ...g }, delta, reason: sc.reason, ...(gift && { gift, giftName: GIFTS[gift] }) });
        mood = moodGuide(g, R, g.status === 'talking' ? null : g.status);
        if (gift) mood += `- 방금 상대가 ${GIFTS[gift]}을(를) 받았습니다. 반갑게 건네며 맛을 짧게 자랑하세요.\n`;
      }
      const knowledge = await knowledgeP;
      const instructions = npc
        ? buildNpcInstructions({ settings: db.data.settings, npc, userName: s.userName, knowledge, turnGuide: g && g.status !== 'talking' ? null : npcTurnGuide(history, text), mood })
        : buildInstructions({ settings: db.data.settings, userName: s.userName, knowledge });
      const input = [...history.map((m) => ({ role: m.role, content: m.content })), { role: 'user', content: text }];
      const squash = npc?.noSpaces ? (t) => t.replace(/\s+/g, '') : (t) => t;   // 띄어쓰기 없이 말하는 NPC — 띄어쓰기·줄바꿈(문단 나눔) 모두 없앤다
      for await (const chunk of streamAnswer({ instructions, input, signal: ctrl.signal })) {
        const delta = squash(chunk);
        if (!delta) continue;
        botMsg.content += delta;
        send({ type: 'delta', text: delta });
      }
      botMsg.knowledgeMode = knowledge.mode;
    }
    send({ type: 'done' });
  } catch (err) {
    if (!ctrl.signal.aborted) {
      console.error('[chat]', err?.status || '', err?.message);
      botMsg.error = friendlyError(err);
      send({ type: 'error', message: '답변을 만드는 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요.' });
    } else botMsg.error = botMsg.content ? null : '사용자가 응답을 중단했습니다.';
  }
  botMsg.createdAt = nowIso();
  // 채점 결과(userMsg.score)·게임 상태·답변을 한 번에 저장 — 그 사이 힌트 사용 횟수 등은 다시 읽어서 보존
  await updateSession(s.id, (x) => {
    const i = x.messages.findIndex((m) => m.id === userMsg.id);
    if (i >= 0) x.messages[i] = userMsg; else x.messages.push(userMsg);
    x.messages.push(botMsg);
    x.lastAt = botMsg.createdAt;
    if (g) x.game = g;
  });
  res.end();

  analyzeLater([{ sessionId: s.id, msg: userMsg, prev: history.filter((m) => m.role === 'user').slice(-2).map((m) => m.content) }]);
});

// ── 감정 분석 (답변을 막지 않도록 응답 뒤에 처리) ──
// Vercel은 응답이 끝나면 함수가 멈출 수 있어 waitUntil로 끝날 때까지 붙잡아 둔다 (로컬에서는 그냥 실행된다).
// 결과는 대화 레코드와 따로 저장한다(setEmotion) — 그 사이 대화가 이어져도 서로 덮어쓰지 않는다.
function analyzeLater(jobs) {
  if (!hasKey() || !jobs.length) return;
  const queue = [...jobs];
  const worker = async () => {
    for (let j = queue.shift(); j; j = queue.shift()) {
      try { await setEmotion(j.sessionId, j.msg.id, { emotion: await analyzeEmotion(j.msg.content, j.prev), emotionError: null }); }
      catch (err) { const e = friendlyError(err); console.warn('[emotion]', e); await setEmotion(j.sessionId, j.msg.id, { emotion: null, emotionError: e }).catch(() => {}); }
    }
  };
  waitUntil(Promise.all([worker(), worker()]));
}

// ═══════════════════════ 관리자 인증 ═══════════════════════

// 로그인 토큰 = 만료시각.서명 (ADMIN_PASSWORD로 서명) — 서버 메모리에 저장하지 않아 Vercel의 여러 인스턴스에서도 통한다.
// 비밀번호를 바꾸면 기존 로그인은 모두 풀린다.
const COOKIE = 'kg_admin';
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const readCookie = (req) => Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=').map(decodeURIComponent)).filter((p) => p[0]))[COOKIE];
const adminSig = (exp) => crypto.createHmac('sha256', sha('kg-admin-token:' + (process.env.ADMIN_PASSWORD?.trim() || ''))).update(String(exp)).digest('hex');
function validToken(t) {
  if (!process.env.ADMIN_PASSWORD?.trim() || typeof t !== 'string') return false;
  const [exp, sig] = t.split('.');
  if (!(Number(exp) > Date.now()) || !sig) return false;
  const want = Buffer.from(adminSig(exp)), got = Buffer.from(sig);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
const cookieAttrs = (req) => `HttpOnly; SameSite=Strict; Path=/${req.secure || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`;

function requireAdmin(req, res, next) {
  if (validToken(readCookie(req))) return next();
  res.status(401).json({ error: '로그인이 필요합니다.' });
}

app.post('/api/admin/login', async (req, res) => {
  const ip = clientIp(req);
  const failKey = `loginfail:${ip}`;
  if ((await getCounter(failKey)) >= 5) return res.status(429).json({ error: '로그인 시도가 너무 많습니다. 1분 후 다시 시도하세요.' });
  const pw = process.env.ADMIN_PASSWORD?.trim();
  if (!pw) return res.status(500).json({ error: '환경 변수 ADMIN_PASSWORD가 설정되지 않았습니다.' });
  if (!crypto.timingSafeEqual(sha(req.body?.password || ''), sha(pw))) {
    await incrCounter(failKey, 60);
    return res.status(401).json({ error: '비밀번호가 올바르지 않습니다.' });
  }
  await resetCounter(failKey);
  const exp = Date.now() + 12 * 3600_000;
  res.setHeader('Set-Cookie', `${COOKIE}=${exp}.${adminSig(exp)}; ${cookieAttrs(req)}; Max-Age=43200`);
  res.json({ ok: true });
});

app.post('/api/admin/logout', (req, res) => {
  res.setHeader('Set-Cookie', `${COOKIE}=; ${cookieAttrs(req)}; Max-Age=0`);
  res.json({ ok: true });
});

const admin = express.Router();
admin.use(requireAdmin);
app.use('/api/admin', admin);

// ═══════════════════════ 관리자 API ═══════════════════════

admin.get('/status', async (req, res) => {
  res.json({
    apiKey: hasKey(),
    models: { chat: chatModel(), emotion: emotionModel(), embedding: embeddingModel() },
    knowledge: knowledgeStats(),
    tones: TONE_OPTIONS,
    lengths: LENGTH_OPTIONS,
  });
});

// ── 설정 (기초 지식 · 규칙 · 이용 제한) ──
admin.get('/settings', async (req, res) => res.json(db.data.settings));

const str = (v, max, d = '') => (typeof v === 'string' ? v.slice(0, max) : d);
const int = (v, lo, hi, d) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Math.round(Number(v)))) : d);
const list = (v, maxItems, maxLen) => (Array.isArray(v) ? v.map((x) => String(x).trim().slice(0, maxLen)).filter(Boolean).slice(0, maxItems) : []);
const hm = (v, d) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : d);

admin.put('/settings/bot', async (req, res) => {
  const b = req.body || {}, cur = db.data.settings.bot;
  db.data.settings.bot = {
    name: str(b.name, 40, cur.name).trim() || DEFAULT_SETTINGS.bot.name,
    greeting: str(b.greeting, 500, cur.greeting),
    persona: str(b.persona, 1000, cur.persona),
    suggestions: list(b.suggestions, 6, 80),
    baseKnowledge: str(b.baseKnowledge, 200_000, cur.baseKnowledge),
  };
  await saveContent();
  res.json(db.data.settings.bot);
});

admin.put('/settings/rules', async (req, res) => {
  const b = req.body || {}, cur = db.data.settings.rules;
  db.data.settings.rules = {
    list: Array.isArray(b.list)
      ? b.list.slice(0, 50).map((r) => ({ id: typeof r.id === 'string' && r.id ? r.id.slice(0, 40) : newId('r_'), text: str(r.text, 500).trim(), enabled: r.enabled !== false })).filter((r) => r.text)
      : cur.list,
    refusalMessage: str(b.refusalMessage, 300, cur.refusalMessage).trim() || DEFAULT_SETTINGS.rules.refusalMessage,
    tone: b.tone in TONE_OPTIONS ? b.tone : cur.tone,
    answerLength: b.answerLength in LENGTH_OPTIONS ? b.answerLength : cur.answerLength,
    allowSmallTalk: Boolean(b.allowSmallTalk),
    showSources: Boolean(b.showSources),
  };
  await saveContent();
  res.json(db.data.settings.rules);
});

admin.put('/settings/game', async (req, res) => {
  const b = req.body || {}, cur = gameRules();
  const maxInterest = int(b.maxInterest, 3, 100, cur.maxInterest);
  db.data.settings.game = {
    maxInterest,
    startInterest: int(b.startInterest, 1, maxInterest - 1, cur.startInterest),
    friendAt: int(b.friendAt, 1, maxInterest, cur.friendAt),
    minTurnsForFriend: int(b.minTurnsForFriend, 1, 50, cur.minTurnsForFriend),
    maxTurns: int(b.maxTurns, 1, 100, cur.maxTurns),
    maxDelta: int(b.maxDelta, 1, 10, cur.maxDelta),
    friendsGoal: int(b.friendsGoal, 1, 50, cur.friendsGoal),
    silentPenalty: int(b.silentPenalty, 0, 10, cur.silentPenalty),
    hintsTotal: int(b.hintsTotal, 0, 20, cur.hintsTotal),
    hintPenalty: int(b.hintPenalty, 0, 10, cur.hintPenalty),
    batteryMax: int(b.batteryMax, 10, 1000, cur.batteryMax),
    batteryPerMessage: int(b.batteryPerMessage, 0, 100, cur.batteryPerMessage),
    batteryLeave: int(b.batteryLeave, 0, 100, cur.batteryLeave),
    batteryAwkward: int(b.batteryAwkward, 0, 100, cur.batteryAwkward),
    batteryFriend: int(b.batteryFriend, 0, 100, cur.batteryFriend),
    batteryRest: int(b.batteryRest, 0, 50, cur.batteryRest),
    batterySnack: int(b.batterySnack, 0, 100, cur.batterySnack ?? DEFAULT_GAME.batterySnack),
    dayStart: hm(b.dayStart, cur.dayStart),
    dayEnd: hm(b.dayEnd, cur.dayEnd),
    realMinutes: int(b.realMinutes, 1, 120, cur.realMinutes),
    criteria: str(b.criteria, 3000, cur.criteria).trim() || DEFAULT_GAME.criteria,
  };
  await saveContent();
  res.json(db.data.settings.game);
});

admin.put('/settings/limits', async (req, res) => {
  const b = req.body || {}, cur = db.data.settings.limits;
  db.data.settings.limits = {
    enabled: Boolean(b.enabled),
    maintenanceMessage: str(b.maintenanceMessage, 300, cur.maintenanceMessage).trim() || DEFAULT_SETTINGS.limits.maintenanceMessage,
    maxMessageLength: int(b.maxMessageLength, 0, 20000, cur.maxMessageLength),
    maxMessagesPerSession: int(b.maxMessagesPerSession, 0, 1000, cur.maxMessagesPerSession),
    dailyLimitPerUser: int(b.dailyLimitPerUser, 0, 10000, cur.dailyLimitPerUser),
    dailyLimitPerIp: int(b.dailyLimitPerIp, 0, 100000, cur.dailyLimitPerIp),
    cooldownSeconds: int(b.cooldownSeconds, 0, 3600, cur.cooldownSeconds),
    hoursEnabled: Boolean(b.hoursEnabled),
    hoursStart: hm(b.hoursStart, cur.hoursStart),
    hoursEnd: hm(b.hoursEnd, cur.hoursEnd),
    blockedNames: list(b.blockedNames, 500, 20),
    blockedWords: list(b.blockedWords, 500, 50),
  };
  await saveContent();
  res.json(db.data.settings.limits);
});

// ── 지식 업로드 ──
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 10 } });
const fixName = (n) => (/[^\u0000-ÿ]/.test(n) ? n : Buffer.from(n, 'latin1').toString('utf8'));
const publicDoc = (d) => ({ ...d, npcIds: db.data.npcs.filter((n) => n.docIds.includes(d.id)).map((n) => n.id) });

admin.get('/knowledge', async (req, res) => res.json({ docs: db.data.knowledge.map(publicDoc), npcs: db.data.npcs.map(({ id, name }) => ({ id, name })), stats: knowledgeStats() }));

admin.post('/knowledge/upload', async (req, res) => {
  upload.array('files', 10)(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? '파일은 25MB 이하만 올릴 수 있습니다.' : err.message });
    const results = [];
    for (const f of req.files || []) {
      const name = fixName(f.originalname);
      try {
        const parsed = await parseFile(f.buffer, name, f.mimetype);
        const doc = await addDocument({ type: parsed.type, name, text: parsed.text, meta: { ...parsed.meta, bytes: f.size } });
        results.push({ name, ok: true, doc });
      } catch (e) {
        results.push({ name, ok: false, error: e instanceof IngestError ? e.message : '파일을 처리하지 못했습니다: ' + e.message });
      }
    }
    res.json({ results, stats: knowledgeStats() });
  });
});

admin.post('/knowledge/url', async (req, res) => {
  try {
    const url = String(req.body?.url || '').trim();
    const r = await fetchUrl(url);
    const doc = await addDocument({ type: 'url', name: str(req.body?.title, 200).trim() || r.title, source: url, text: r.text, meta: r.meta });
    res.json({ doc, stats: knowledgeStats() });
  } catch (e) {
    res.status(400).json({ error: e instanceof IngestError ? e.message : '링크를 처리하지 못했습니다: ' + e.message });
  }
});

admin.post('/knowledge/text', async (req, res) => {
  const title = str(req.body?.title, 200).trim();
  const text = str(req.body?.text, 500_000).trim();
  if (!title || !text) return res.status(400).json({ error: '제목과 내용을 모두 입력하세요.' });
  res.json({ doc: await addDocument({ type: 'text', name: title, text, meta: {} }), stats: knowledgeStats() });
});

admin.patch('/knowledge/:id', async (req, res) => {
  const d = db.data.knowledge.find((x) => x.id === req.params.id);
  if (!d) return res.status(404).json({ error: '문서를 찾을 수 없습니다.' });
  if (typeof req.body?.enabled === 'boolean') d.enabled = req.body.enabled;
  if (typeof req.body?.name === 'string' && req.body.name.trim()) d.name = req.body.name.trim().slice(0, 200);
  await saveContent();
  res.json({ doc: d, stats: knowledgeStats() });
});

admin.delete('/knowledge/:id', async (req, res) => {
  if (!(await removeDocument(req.params.id))) return res.status(404).json({ error: '문서를 찾을 수 없습니다.' });
  res.json({ ok: true, stats: knowledgeStats() });
});

admin.get('/knowledge/:id/preview', async (req, res) => {
  const d = db.data.knowledge.find((x) => x.id === req.params.id);
  if (!d) return res.status(404).json({ error: '문서를 찾을 수 없습니다.' });
  res.json({ doc: d, chunks: docChunks(d.id).map((c) => c.text) });
});

// 지식 초기화 — 새 주제로 바꿀 때 사용 (대화 기록은 유지)
admin.post('/knowledge/reset', async (req, res) => {
  const { docs, base, bot } = req.body || {};
  const removed = docs ? await removeAllDocuments() : 0;
  const s = db.data.settings;
  if (base) s.bot.baseKnowledge = '';
  if (bot) {
    const D = DEFAULT_SETTINGS;
    s.bot = { ...structuredClone(D.bot), baseKnowledge: s.bot.baseKnowledge };
    s.rules = { ...s.rules, list: structuredClone(D.rules.list), refusalMessage: D.rules.refusalMessage };
  }
  await saveContent();
  res.json({ removed, settings: s, stats: knowledgeStats() });
});

admin.post('/knowledge/embed', async (req, res) => {
  try { res.json({ embedded: await embedMissing(), stats: knowledgeStats() }); }
  catch (e) { res.status(400).json({ error: friendlyError(e) }); }
});

// ── NPC 관리 (NPC별 지식 문서 연결) ──
// NPC별 (메시지가 있는) 대화 수
async function npcSessionCounts() {
  const counts = new Map();
  for (const s of await listSessions()) if (s.npcId && s.messages.length) counts.set(s.npcId, (counts.get(s.npcId) || 0) + 1);
  return counts;
}
const npcView = (n, counts) => ({ ...n, stats: knowledgeStats(n), sessions: counts.get(n.id) || 0 });

function npcInput(b, cur = {}) {
  const known = new Set(db.data.knowledge.map((d) => d.id));
  return {
    name: str(b.name, 40, cur.name || '').trim(),
    genre: str(b.genre, 40, cur.genre || '').trim(),
    greeting: str(b.greeting, 300, cur.greeting || '').trim(),
    persona: str(b.persona, 2000, cur.persona || '').trim(),
    docIds: Array.isArray(b.docIds) ? [...new Set(b.docIds.map(String))].filter((id) => known.has(id)) : cur.docIds || [],
    enabled: typeof b.enabled === 'boolean' ? b.enabled : cur.enabled ?? true,
    behavior: NPC_BEHAVIORS.includes(b.behavior) ? b.behavior : cur.behavior || 'chat',
    initiates: typeof b.initiates === 'boolean' ? b.initiates : Boolean(cur.initiates),
    fixedReply: str(b.fixedReply, 100, cur.fixedReply || '').trim(),
    // 호감도 기준 (성격 시트) — 비어 있으면 공통 기준으로만 채점
    likes: str(b.likes, 1000, cur.likes || '').trim(),
    dislikes: str(b.dislikes, 1000, cur.dislikes || '').trim(),
    friendCondition: str(b.friendCondition, 1000, cur.friendCondition || '').trim(),
    noSpaces: typeof b.noSpaces === 'boolean' ? b.noSpaces : Boolean(cur.noSpaces),
    language: ['ko', 'en', 'ja-ko'].includes(b.language) ? b.language : cur.language || 'ko',
    gift: b.gift === '' || GIFTS[b.gift] ? b.gift : cur.gift || '',   // 간식 나눔러가 건네는 아이템 (게임 화면 가방에 들어감)
  };
}

admin.get('/npcs', async (req, res) => {
  const counts = await npcSessionCounts();
  res.json({
    npcs: db.data.npcs.map((n) => npcView(n, counts)),
    // chars: 실제로 프롬프트에 들어가는 조각 기준 글자 수 (NPC 목록의 '지식 분량'과 같은 기준)
    docs: db.data.knowledge.map((d) => ({ id: d.id, name: d.name, type: d.type, chars: docChunks(d.id).reduce((s, c) => s + c.text.length, 0), enabled: d.enabled })),
    limit: knowledgeStats().limit,
  });
});

admin.post('/npcs', async (req, res) => {
  if (db.data.npcs.length >= 50) return res.status(400).json({ error: 'NPC는 50명까지 만들 수 있어요.' });
  const v = npcInput(req.body || {});
  if (!v.name) return res.status(400).json({ error: 'NPC 이름을 입력하세요.' });
  const n = { id: newId('n_'), ...v, createdAt: nowIso(), updatedAt: nowIso() };
  db.data.npcs.push(n);
  await saveContent();
  res.json({ npc: npcView(n, await npcSessionCounts()) });
});

admin.put('/npcs/:id', async (req, res) => {
  const n = findNpc(req.params.id);
  if (!n) return res.status(404).json({ error: 'NPC를 찾을 수 없습니다.' });
  const v = npcInput(req.body || {}, n);
  if (!v.name) return res.status(400).json({ error: 'NPC 이름을 입력하세요.' });
  Object.assign(n, v, { updatedAt: nowIso() });
  await saveContent();
  res.json({ npc: npcView(n, await npcSessionCounts()) });
});

admin.delete('/npcs/:id', async (req, res) => {
  const before = db.data.npcs.length;
  db.data.npcs = db.data.npcs.filter((n) => n.id !== req.params.id);
  if (before === db.data.npcs.length) return res.status(404).json({ error: 'NPC를 찾을 수 없습니다.' });
  await saveContent();
  res.json({ ok: true });
});

// ── 채팅 히스토리 · 감정 ──
// s: 감정이 합쳐진 대화 레코드 (listSessions / getSessionWithEmotions)
function sessionSummary(s) {
  const msgs = s.messages;
  const users = msgs.filter((m) => m.role === 'user');
  const rated = users.filter((m) => m.emotion);
  const avg = Object.fromEntries(EMOTIONS.map((e) => [e, rated.length ? Math.round(rated.reduce((a, m) => a + m.emotion.scores[e], 0) / rated.length) : 0]));
  const dominant = rated.length ? EMOTIONS.reduce((a, b) => (avg[b] > avg[a] ? b : a)) : null;
  const peak = rated.reduce((p, m) => (['anger', 'sadness'].includes(m.emotion.label) && m.emotion.intensity > (p?.intensity || 0) ? { label: m.emotion.label, intensity: m.emotion.intensity } : p), null);
  return {
    id: s.id,
    userName: s.userName,
    npcName: s.npcId ? findNpc(s.npcId)?.name || '(삭제된 NPC)' : null,
    game: s.game || null,
    createdAt: s.createdAt,
    lastAt: s.lastAt,
    ip: s.ip,
    userCount: users.length,
    messageCount: msgs.length,
    errorCount: msgs.filter((m) => m.error).length,
    pending: users.length - rated.length,
    emotion: { dominant, avg, rated: rated.length, peak },
    lastMessage: users.at(-1)?.content?.slice(0, 80) || '',
  };
}

admin.get('/sessions', async (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const emo = String(req.query.emotion || '');
  const from = String(req.query.from || ''), to = String(req.query.to || '');
  let rows = (await listSessions()).filter((s) => s.messages.length > 0 || req.query.all);
  if (from) rows = rows.filter((s) => kstDay(s.createdAt) >= from);
  if (to) rows = rows.filter((s) => kstDay(s.createdAt) <= to);
  if (q) rows = rows.filter((s) => s.userName.toLowerCase().includes(q) || s.messages.some((m) => m.content?.toLowerCase().includes(q)));
  let out = rows.map(sessionSummary);
  if (emo) out = out.filter((s) => s.emotion.dominant === emo);
  out.sort((a, b) => (b.lastAt > a.lastAt ? 1 : -1));
  res.json({ sessions: out.slice(0, 500), total: out.length });
});

admin.get('/sessions/:id', async (req, res) => {
  const s = await getSessionWithEmotions(req.params.id);
  if (!s) return res.status(404).json({ error: '대화를 찾을 수 없습니다.' });
  res.json({ session: { ...sessionSummary(s), userAgent: s.userAgent }, messages: s.messages.map(({ ip, ...m }) => m) });
});

admin.delete('/sessions/:id', async (req, res) => {
  res.json({ ok: await deleteSession(req.params.id) });
});

admin.post('/emotions/reanalyze', async (req, res) => {
  if (!hasKey()) return res.status(400).json({ error: 'OPENAI_API_KEY가 설정되지 않았습니다.' });
  const sid = req.body?.sessionId;
  const jobs = [];
  for (const s of await listSessions()) {
    if (sid && s.id !== sid) continue;
    const users = s.messages.filter((m) => m.role === 'user');
    users.forEach((m, i) => { if (req.body?.force || !m.emotion) jobs.push({ sessionId: s.id, msg: m, prev: users.slice(Math.max(0, i - 2), i).map((x) => x.content) }); });
  }
  analyzeLater(jobs);
  res.json({ queued: jobs.length });
});

admin.get('/emotions/summary', async (req, res) => {
  const days = Math.max(1, Math.min(90, Number(req.query.days) || 14));
  const sessions = await listSessions();
  const users = sessions.flatMap((s) => s.messages).filter((m) => m.role === 'user');
  const rated = users.filter((m) => m.emotion);
  const nameOf = new Map(sessions.map((s) => [s.id, s.userName]));
  const totals = Object.fromEntries(EMOTIONS.map((e) => [e, rated.filter((m) => m.emotion.label === e).length]));

  const trend = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = kstDay(Date.now() - i * 86400_000);
    const dm = rated.filter((m) => kstDay(m.createdAt) === day);
    trend.push({ day, ...Object.fromEntries(EMOTIONS.map((e) => [e, dm.filter((m) => m.emotion.label === e).length])) });
  }

  const byUser = new Map();
  for (const m of rated) {
    const n = nameOf.get(m.sessionId) || '(삭제됨)';
    const u = byUser.get(n) || { userName: n, count: 0, sum: Object.fromEntries(EMOTIONS.map((e) => [e, 0])), valence: 0, lastAt: '' };
    u.count++;
    for (const e of EMOTIONS) u.sum[e] += m.emotion.scores[e];
    u.valence += m.emotion.valence;
    if (m.createdAt > u.lastAt) u.lastAt = m.createdAt;
    byUser.set(n, u);
  }
  const people = [...byUser.values()].map((u) => {
    const avg = Object.fromEntries(EMOTIONS.map((e) => [e, Math.round(u.sum[e] / u.count)]));
    return { userName: u.userName, count: u.count, avg, valence: Math.round(u.valence / u.count), dominant: EMOTIONS.reduce((a, b) => (avg[b] > avg[a] ? b : a)), lastAt: u.lastAt };
  }).sort((a, b) => (b.lastAt > a.lastAt ? 1 : -1));

  const alerts = rated
    .filter((m) => ['anger', 'sadness'].includes(m.emotion.label) && m.emotion.intensity >= 60)
    .sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1))
    .slice(0, 20)
    .map((m) => ({ sessionId: m.sessionId, userName: nameOf.get(m.sessionId) || '(삭제됨)', content: m.content.slice(0, 120), createdAt: m.createdAt, emotion: m.emotion }));

  const avgValence = rated.length ? Math.round(rated.reduce((a, m) => a + m.emotion.valence, 0) / rated.length) : 0;
  const avgArousal = rated.length ? Math.round(rated.reduce((a, m) => a + m.emotion.arousal, 0) / rated.length) : 0;
  res.json({ totals, rated: rated.length, pending: users.length - rated.length, failed: users.filter((m) => !m.emotion && m.emotionError).length, trend, people, alerts, avgValence, avgArousal });
});

admin.get('/dashboard', async (req, res) => {
  const today = kstDay();
  const all = await listSessions();
  const msgs = all.flatMap((s) => s.messages);
  const users = msgs.filter((m) => m.role === 'user');
  const active = all.filter((s) => s.messages.length);
  res.json({
    sessions: active.length,
    sessionsToday: active.filter((s) => kstDay(s.createdAt) === today).length,
    messagesToday: users.filter((m) => kstDay(m.createdAt) === today).length,
    messages: users.length,
    people: new Set(active.map((s) => s.userName.toLowerCase())).size,
    errorsToday: msgs.filter((m) => m.error && kstDay(m.createdAt) === today).length,
    recent: active.slice(0, 50).map(sessionSummary).sort((a, b) => (b.lastAt > a.lastAt ? 1 : -1)).slice(0, 6),
  });
});

admin.get('/export.csv', async (req, res) => {
  const sid = req.query.sessionId;
  const all = await listSessions();
  const sessions = new Map(all.map((s) => [s.id, s]));
  const rows = all.filter((s) => !sid || s.id === sid).flatMap((s) => s.messages);
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const LABEL = { anger: '분노', calm: '평온', sadness: '슬픔', joy: '기쁨' };
  const lines = [['대화ID', '이름', '시각(KST)', '구분', '내용', '감정', '감정강도', '정서가', '각성도', '오류'].map(esc).join(',')];
  for (const m of rows) {
    const s = sessions.get(m.sessionId);
    lines.push([m.sessionId, s?.userName, m.createdAt ? fmtKst(m.createdAt) : '', m.role === 'user' ? '사용자' : '챗봇', m.content, LABEL[m.emotion?.label] || '', m.emotion?.intensity ?? '', m.emotion?.valence ?? '', m.emotion?.arousal ?? '', m.error || ''].map(esc).join(','));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="chat-history-${kstDay()}.csv"`);
  res.send('﻿' + lines.join('\r\n'));
});

// ═══════════════════════ 페이지 ═══════════════════════
const pub = path.join(ROOT, 'public');
app.get(['/admin', '/admin/'], (req, res) => res.sendFile(path.join(pub, 'admin.html')));
// 정적 파일(public/) — 로컬에서는 Express가, Vercel에서는 CDN이 직접 내보낸다 (vercel.json의 cleanUrls로 /game → game.html).
// public/vendor/ 의 marked·DOMPurify는 node_modules에서 복사해 둔 파일 (npm run vendor 로 다시 복사)
app.use(express.static(pub, { extensions: ['html'] }));
app.use('/api', (req, res) => res.status(404).json({ error: '없는 API입니다.' }));

// 예상하지 못한 오류 — Express 기본 HTML 오류 페이지 대신 JSON으로
app.use((err, req, res, next) => {
  console.error('[server]', err?.stack || err);
  if (res.headersSent) return res.end();
  res.status(500).json({ error: '서버 오류가 발생했어요. 잠시 후 다시 시도해 주세요.' });
});

export default app;

if (!process.env.VERCEL) {
  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, () => {
    console.log(`\n  Kigle Chatbot 실행 중 (저장소: ${storageKind() === 'redis' ? 'Upstash Redis' : 'JSON 파일'})`);
    console.log(`  · 사용자 챗봇   http://localhost:${PORT}`);
    console.log(`  · 관리자 페이지 http://localhost:${PORT}/admin`);
    console.log(`  · 모델 ${chatModel()} · API 키 ${hasKey() ? '설정됨' : '미설정 (.env에 OPENAI_API_KEY 입력 필요)'}\n`);
  });
}

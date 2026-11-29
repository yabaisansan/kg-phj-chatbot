import { $, $$, esc, md, api, toast, dateTime, time, kstDay, EMO, EMO_KEYS, emoChip, wordmarkHTML } from './common.js';

const main = $('#main');
const state = { status: null, settings: null, historyFilter: { q: '', emotion: '', from: '', to: '' }, activeSession: null };

$('#loginMark').innerHTML = wordmarkHTML(40);
$('#navMark').innerHTML = wordmarkHTML(28);

// ═══════════ 인증 ═══════════
async function boot() {
  try {
    state.status = await api('/api/admin/status');
  } catch (e) {
    if (e.status === 401) return showLogin();
    throw e;
  }
  $('#login').hidden = true;
  $('#app').hidden = false;
  renderApiState();
  call('/api/admin/npcs').then((r) => ($('#navNpcCount').textContent = r.npcs.length || '')).catch(() => {});
  route();
}
function showLogin() {
  $('#app').hidden = true;
  $('#login').hidden = false;
  $('#pw').focus();
}
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#loginErr');
  err.hidden = true;
  try {
    await api('/api/admin/login', { method: 'POST', body: { password: $('#pw').value } });
    $('#pw').value = '';
    boot();
  } catch (x) {
    err.textContent = x.message;
    err.hidden = false;
  }
});
$('#logoutBtn').addEventListener('click', async () => {
  await api('/api/admin/logout', { method: 'POST' }).catch(() => {});
  showLogin();
});

async function call(url, opts) {
  try { return await api(url, opts); }
  catch (e) { if (e.status === 401) { showLogin(); } throw e; }
}

function renderApiState() {
  const s = state.status;
  $('#apiState').innerHTML = s.apiKey
    ? `<span class="tag tag-mint"><span class="dot" style="background:var(--green)"></span>API 연결됨 · <span class="t-mono">${esc(s.models.chat)}</span></span>`
    : `<span class="tag tag-rose"><span class="dot" style="background:var(--red)"></span>API 키 미설정</span>`;
  $('#navDocCount').textContent = s.knowledge.allDocs ?? s.knowledge.docs ?? '';
}

// ═══════════ 라우터 ═══════════
const VIEWS = { dashboard, history, emotions, npcs, gamerules, base, knowledge, rules, limits };
let dirty = false;
window.addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });
window.addEventListener('hashchange', () => {
  if (dirty && !confirm('저장하지 않은 변경사항이 있습니다. 이동할까요?')) return;
  dirty = false;
  route();
});
async function route() {
  const key = location.hash.slice(1) || 'dashboard';
  const view = VIEWS[key] || dashboard;
  $$('.nav-item').forEach((a) => a.classList.toggle('is-active', a.getAttribute('href') === '#' + key));
  main.innerHTML = '<div class="page"><div class="empty">불러오는 중…</div></div>';
  try { await view(); }
  catch (e) { if (e.status !== 401) main.innerHTML = `<div class="page"><div class="notice notice-error">${esc(e.message)}</div></div>`; }
  window.scrollTo(0, 0);
}

const head = (eyebrow, title, desc, actions = '') =>
  `<div class="page-head"><div><div class="t-eyebrow">${eyebrow}</div><h1 class="t-h3">${title}</h1>${desc ? `<p>${desc}</p>` : ''}</div><div class="actions">${actions}</div></div>`;

// ═══════════ 차트 ═══════════
const pct = (n, t) => (t ? Math.round((n / t) * 100) : 0);
const tipRows = (obj, total) =>
  EMO_KEYS.map((k) => `<div class="r"><span><i class="sw" style="background:${EMO[k].color}"></i>${EMO[k].ko}</span><b>${obj[k]}${total != null ? ` · ${pct(obj[k], total)}%` : '%'}</b></div>`).join('');

function distChart(totals) {
  const total = EMO_KEYS.reduce((s, k) => s + totals[k], 0);
  const segs = total
    ? EMO_KEYS.filter((k) => totals[k]).map((k) => `<div style="flex:${totals[k]};background:${EMO[k].color}" data-tip="${esc(`<div class='h'>${EMO[k].ko}</div><div class='r'><span>메시지</span><b>${totals[k]}개 · ${pct(totals[k], total)}%</b></div>`)}"></div>`).join('')
    : '';
  return `<div class="dist" role="img" aria-label="감정 분포">${segs}</div>
    <div class="dist-labels">${EMO_KEYS.map((k) => `<div class="k"><span class="l"><span class="dot" style="background:${EMO[k].color}"></span>${EMO[k].ko}</span><span class="n">${pct(totals[k], total)}%</span><span class="t-caption">${totals[k]}개 메시지</span></div>`).join('')}</div>`;
}

const legend = () => `<div class="legend">${EMO_KEYS.map((k) => `<span><i class="sw" style="background:${EMO[k].color}"></i>${EMO[k].ko}</span>`).join('')}</div>`;

function trendChart(trend) {
  const totals = trend.map((d) => EMO_KEYS.reduce((s, k) => s + d[k], 0));
  const max = Math.max(4, ...totals);
  const nice = Math.ceil(max / 4) * 4;
  const cols = `repeat(${trend.length}, minmax(0, 1fr))`;
  const lines = [nice, nice / 2].map((v) => `<div class="gridline" style="bottom:${(v / nice) * 100}%"><span>${v}</span></div>`).join('');
  const bars = trend.map((d, i) => {
    const t = totals[i];
    const segs = EMO_KEYS.filter((k) => d[k]).map((k) => `<div class="seg" style="height:calc(${(d[k] / nice) * 100}% - 2px);background:${EMO[k].color}"></div>`).join('');
    const tip = `<div class='h'>${d.day.slice(5).replace('-', '월 ')}일 · ${t}개</div>${tipRows(d, t)}`;
    return `<div class="col" data-tip="${esc(tip)}">${segs}</div>`;
  }).join('');
  const xs = trend.map((d, i) => `<span>${i % 2 === trend.length % 2 ? '' : d.day.slice(5).replace('-', '/')}</span>`).join('');
  const table = `<details class="table-view"><summary>표로 보기</summary><div class="table-wrap"><table class="table"><thead><tr><th>날짜</th>${EMO_KEYS.map((k) => `<th>${EMO[k].ko}</th>`).join('')}<th>합계</th></tr></thead><tbody>${trend.map((d, i) => `<tr><td>${d.day}</td>${EMO_KEYS.map((k) => `<td>${d[k]}</td>`).join('')}<td><b>${totals[i]}</b></td></tr>`).join('')}</tbody></table></div></details>`;
  return `${legend()}<div class="trend" style="grid-template-columns:${cols};margin-top:20px" role="img" aria-label="일별 감정 추이">${lines}${bars}</div><div class="trend-x" style="grid-template-columns:${cols}">${xs}</div>${table}`;
}

const miniBar = (avg) => {
  const t = EMO_KEYS.reduce((s, k) => s + (avg?.[k] || 0), 0);
  if (!t) return '<div class="mini"></div>';
  return `<div class="mini" data-tip="${esc(`<div class='h'>평균 감정 비율</div>${tipRows(avg)}`)}">${EMO_KEYS.filter((k) => avg[k]).map((k) => `<div style="flex:${avg[k]};background:${EMO[k].color}"></div>`).join('')}</div>`;
};

// 툴팁
const tip = $('#tip');
document.addEventListener('mousemove', (e) => {
  const t = e.target.closest?.('[data-tip]');
  if (!t) { tip.hidden = true; return; }
  tip.innerHTML = t.dataset.tip;
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  let x = e.clientX + 14, y = e.clientY + 14;
  if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 14;
  if (y + r.height > innerHeight - 8) y = e.clientY - r.height - 14;
  tip.style.left = x + 'px';
  tip.style.top = y + 'px';
});

// ═══════════ 대시보드 ═══════════
async function dashboard() {
  const [d, emo] = await Promise.all([call('/api/admin/dashboard'), call('/api/admin/emotions/summary?days=14')]);
  const s = state.status;
  const setup = [];
  if (!s.apiKey) setup.push('<b>.env</b> 파일의 <code>OPENAI_API_KEY</code>에 API 키를 입력하고 서버를 다시 시작하세요.');
  if (!s.knowledge.docs && !(state.settings || (state.settings = await call('/api/admin/settings'))).bot.baseKnowledge?.trim())
    setup.push('<a href="#base">기초 지식</a>을 입력하거나 <a href="#knowledge">지식 자료</a>를 업로드하세요. 지식이 없으면 챗봇이 모든 질문을 거절합니다.');
  main.innerHTML = `<div class="page">
    ${head('Overview', '대시보드', '챗봇 이용 현황과 사용자 감정 흐름을 한눈에 확인합니다.', `<a class="btn btn-secondary" href="/api/admin/export.csv">전체 대화 CSV</a>`)}
    ${setup.length ? `<div class="card-yellow-bold"><div class="t-eyebrow" style="color:var(--yellow-deep)">시작하기 전에</div><h2 class="t-h4" style="margin:6px 0 12px">챗봇을 쓰려면 아래 설정이 필요해요</h2><ol style="margin:0;padding-left:20px;line-height:1.8">${setup.map((x) => `<li>${x}</li>`).join('')}</ol></div>` : ''}
    <div class="stat-row">
      <div class="stat"><span class="t-num">${d.sessions.toLocaleString()}</span><span class="lbl">전체 대화</span><span class="sub">오늘 ${d.sessionsToday}건</span></div>
      <div class="stat"><span class="t-num">${d.messagesToday.toLocaleString()}</span><span class="lbl">오늘 질문 수</span><span class="sub">누적 ${d.messages.toLocaleString()}개</span></div>
      <div class="stat"><span class="t-num">${d.people.toLocaleString()}</span><span class="lbl">참여한 사람</span><span class="sub">입력한 이름 기준</span></div>
      <div class="stat"><span class="t-num" style="color:${d.errorsToday ? 'var(--error)' : 'var(--earth-deep)'}">${d.errorsToday}</span><span class="lbl">오늘 응답 오류</span><span class="sub">API 키·모델 문제 확인</span></div>
    </div>
    <div class="grid-2">
      <section class="card card-pad-lg">
        <div class="card-head"><div><h2 class="t-h5">감정 분포</h2><p>분석된 사용자 메시지 ${emo.rated}개 기준</p></div><a class="btn btn-link" href="#emotions">자세히 →</a></div>
        ${emo.rated ? distChart(emo.totals) : '<div class="empty">아직 분석된 메시지가 없어요.</div>'}
      </section>
      <section class="card card-pad-lg">
        <div class="card-head"><div><h2 class="t-h5">주의가 필요한 대화</h2><p>분노·슬픔 강도 60 이상</p></div></div>
        ${emo.alerts.length ? `<div class="stack-sm">${emo.alerts.slice(0, 4).map(alertRow).join('')}</div>` : '<div class="empty">주의가 필요한 대화가 없어요.</div>'}
      </section>
    </div>
    <section class="card card-pad-lg">
      <div class="card-head"><div><h2 class="t-h5">최근 대화</h2><p>누가 언제 대화했는지 확인하세요</p></div><a class="btn btn-link" href="#history">전체 보기 →</a></div>
      ${d.recent.length ? sessionTable(d.recent) : '<div class="empty">아직 대화가 없어요. 챗봇 페이지에서 첫 대화를 시작해 보세요.</div>'}
    </section>
  </div>`;
  bindSessionLinks();
}

const alertRow = (a) => `<button type="button" class="s-item" data-open-session="${a.sessionId}">
  <div class="top"><span class="name">${esc(a.userName)}</span>${emoChip(a.emotion.label, ` · ${a.emotion.intensity}`)}</div>
  <div class="prev">${esc(a.content)}</div>
  <div class="foot">${dateTime(a.createdAt)} · ${esc(a.emotion.reason)}</div></button>`;

const sessionTable = (rows) => `<div class="table-wrap"><table class="table"><thead><tr><th>이름</th><th>시작 시각</th><th>마지막 메시지</th><th>질문</th><th>감정 비율</th><th>대표 감정</th></tr></thead><tbody>
  ${rows.map((s) => `<tr class="is-clickable" data-open-session="${s.id}"><td><b>${esc(s.userName)}</b></td><td>${dateTime(s.createdAt)}</td><td>${dateTime(s.lastAt)}</td><td>${s.userCount}</td><td style="min-width:120px">${miniBar(s.emotion.avg)}</td><td>${emoChip(s.emotion.dominant)}</td></tr>`).join('')}
</tbody></table></div>`;

function bindSessionLinks() {
  $$('[data-open-session]').forEach((el) => el.addEventListener('click', () => {
    state.activeSession = el.dataset.openSession;
    if (location.hash === '#history') history(); else location.hash = '#history';
  }));
}

// ═══════════ 채팅 히스토리 ═══════════
async function history() {
  const f = state.historyFilter;
  main.innerHTML = `<div class="page">
    ${head('Chat History', '채팅 히스토리', '사용자가 입력한 이름과 대화 시각, 메시지별 감정 분석 결과를 확인합니다.', `<a class="btn btn-secondary" id="csvAll" href="/api/admin/export.csv">CSV 내보내기</a>`)}
    <div class="filters">
      <input class="input search-pill" id="fq" type="search" placeholder="이름 또는 대화 내용 검색" value="${esc(f.q)}">
      <div class="pill-tabs" id="femo">${[['', '전체'], ...EMO_KEYS.map((k) => [k, EMO[k].ko])].map(([k, l]) => `<button type="button" class="pill-tab" data-emo="${k}" aria-pressed="${f.emotion === k}">${k ? `<span class="dot" style="background:${EMO[k].color}"></span>` : ''}${l}</button>`).join('')}</div>
      <div class="row" style="gap:8px"><input class="input" type="date" id="ffrom" value="${f.from}" aria-label="시작일"><span class="steel">~</span><input class="input" type="date" id="fto" value="${f.to}" aria-label="종료일"></div>
    </div>
    <div class="split"><div class="s-list" id="slist"></div><div class="detail" id="sdetail"></div></div>
  </div>`;
  let t;
  $('#fq').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { f.q = e.target.value.trim(); loadList(); }, 250); });
  $('#femo').addEventListener('click', (e) => { const b = e.target.closest('[data-emo]'); if (!b) return; f.emotion = b.dataset.emo; $$('#femo .pill-tab').forEach((x) => x.setAttribute('aria-pressed', x === b)); loadList(); });
  $('#ffrom').addEventListener('change', (e) => { f.from = e.target.value; loadList(); });
  $('#fto').addEventListener('change', (e) => { f.to = e.target.value; loadList(); });
  await loadList();
}

async function loadList() {
  const f = state.historyFilter;
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const { sessions, total } = await call('/api/admin/sessions?' + qs);
  $('#navHistoryCount').textContent = f.q || f.emotion || f.from || f.to ? '' : total || '';
  const list = $('#slist');
  if (!sessions.length) {
    list.innerHTML = '<div class="card empty">조건에 맞는 대화가 없어요.</div>';
    $('#sdetail').innerHTML = '';
    return;
  }
  list.innerHTML = sessions.map((s) => `<button type="button" class="s-item${s.id === state.activeSession ? ' is-active' : ''}" data-sid="${s.id}">
    <div class="top"><span class="name">${esc(s.userName)}${s.npcName ? ` <span class="tag tag-sky">↔ ${esc(s.npcName)}</span>` : ''}${gameTag(s.game)}</span>${emoChip(s.emotion.dominant)}</div>
    <div class="prev">${esc(s.lastMessage) || '<span class="steel">메시지 없음</span>'}</div>
    ${miniBar(s.emotion.avg)}
    <div class="foot"><span>${dateTime(s.lastAt)}</span><span>·</span><span>질문 ${s.userCount}개</span>${s.errorCount ? `<span class="tag tag-rose">오류 ${s.errorCount}</span>` : ''}${s.pending && state.status.apiKey ? `<span class="tag tag-gray">분석 대기 ${s.pending}</span>` : ''}</div>
  </button>`).join('');
  list.querySelectorAll('[data-sid]').forEach((b) => b.addEventListener('click', () => openSession(b.dataset.sid)));
  if (!sessions.some((s) => s.id === state.activeSession)) state.activeSession = sessions[0].id;
  openSession(state.activeSession);
}

// 흥미 게이지 표시
const GAME_STATUS = { talking: ['대화 중', 'tag-gray'], friend: ['친구 ♥', 'tag-mint'], left: ['떠남', 'tag-rose'], ended: ['마무리', 'tag-sand'] };
const gameTag = (g) => { if (!g) return ''; const [l, c] = GAME_STATUS[g.status] || GAME_STATUS.talking; return ` <span class="tag ${c}">${l} · 흥미 ${g.interest}</span>`; };
const scoreTag = (sc) => `<span class="tag ${sc.delta > 0 ? 'tag-mint' : sc.delta < 0 ? 'tag-rose' : 'tag-gray'}">흥미 ${sc.delta > 0 ? '+' : ''}${sc.delta} → ${sc.interest}</span>`;

async function openSession(id) {
  state.activeSession = id;
  $$('#slist .s-item').forEach((b) => b.classList.toggle('is-active', b.dataset.sid === id));
  const box = $('#sdetail');
  const { session: s, messages } = await call('/api/admin/sessions/' + id);
  const rows = messages.map((m) => {
    const u = m.role === 'user';
    const e = m.emotion;
    const emoLine = u
      ? e
        ? `${emoChip(e.label, ` · 강도 ${e.intensity}`)}<span class="t-caption" data-tip="${esc(`<div class='h'>감정 지표</div><div class='r'><span>정서가 (−100~100)</span><b>${e.valence}</b></div><div class='r'><span>각성도 (0~100)</span><b>${e.arousal}</b></div>${tipRows(e.scores)}`)}">정서가 ${e.valence > 0 ? '+' : ''}${e.valence} · 각성도 ${e.arousal}</span>`
        : m.emotionError ? `<span class="tag tag-rose">감정 분석 실패</span>` : `<span class="emo emo-none"><span class="dot"></span>분석 대기</span>`
      : '';
    return `<div class="t-row ${u ? 'user' : 'bot'}">
      <div class="ts" title="${dateTime(m.createdAt)}">${m.createdAt ? time(m.createdAt) + ':' + new Date(m.createdAt).getSeconds().toString().padStart(2, '0') : ''}</div>
      <div><div class="who">${u ? esc(s.userName) : esc(s.npcName || '챗봇')}${emoLine}</div>
        <div class="txt${u ? '' : ' md'}">${u ? esc(m.content) : md(m.content || '')}</div>
        ${u && m.score ? `<div class="why">${m.hinted ? '<span class="tag tag-sky">💡 힌트 사용</span> ' : ''}${scoreTag(m.score)} ${esc(m.score.reason || '')}</div>` : ''}
        ${u && e?.reason ? `<div class="why">감정 근거 · ${esc(e.reason)}</div>` : ''}
        ${m.error ? `<div class="err notice notice-error">${esc(m.error)}</div>` : ''}
      </div></div>`;
  }).join('');
  box.innerHTML = `<div class="card">
    <div class="d-head">
      <div class="row" style="justify-content:space-between">
        <div class="row" style="gap:10px"><h2 class="t-h4">${esc(s.userName)}</h2>${s.npcName ? `<span class="tag tag-sky">NPC · ${esc(s.npcName)}</span>` : ''}${emoChip(s.emotion.dominant)}</div>
        <div class="actions">
          ${state.status.apiKey ? `<button class="btn btn-ghost" id="reBtn" type="button">감정 다시 분석</button>` : ''}
          <a class="btn btn-secondary btn-sm" href="/api/admin/export.csv?sessionId=${s.id}">CSV</a>
          <button class="btn btn-danger btn-sm" id="delBtn" type="button">삭제</button>
        </div>
      </div>
      <div class="d-meta"><span>시작 <b>${dateTime(s.createdAt)}</b></span><span>마지막 <b>${dateTime(s.lastAt)}</b></span><span>질문 <b>${s.userCount}개</b></span><span>IP <b class="t-mono">${esc(s.ip || '-')}</b></span></div>
      ${s.emotion.rated ? `<div>${miniBar(s.emotion.avg)}<div class="legend" style="margin-top:8px">${EMO_KEYS.map((k) => `<span><i class="sw" style="background:${EMO[k].color}"></i>${EMO[k].ko} ${s.emotion.avg[k]}%</span>`).join('')}</div></div>` : ''}
    </div>
    <div class="transcript">${rows || '<div class="empty">메시지가 없어요.</div>'}</div>
  </div>`;
  $('#delBtn').addEventListener('click', async () => {
    if (!confirm(`${s.userName}님의 대화를 삭제할까요? 되돌릴 수 없습니다.`)) return;
    await call('/api/admin/sessions/' + s.id, { method: 'DELETE' });
    toast('대화를 삭제했어요.');
    state.activeSession = null;
    loadList();
  });
  $('#reBtn')?.addEventListener('click', async () => {
    const r = await call('/api/admin/emotions/reanalyze', { method: 'POST', body: { sessionId: s.id, force: true } });
    toast(`${r.queued}개 메시지를 다시 분석하고 있어요.`);
    setTimeout(() => state.activeSession === s.id && openSession(s.id), 4000);
  });
  const tr = box.querySelector('.transcript');
  tr.scrollTop = tr.scrollHeight;
}

// ═══════════ 감정 지표 ═══════════
async function emotions() {
  const e = await call('/api/admin/emotions/summary?days=14');
  const val = e.avgValence;
  main.innerHTML = `<div class="page">
    ${head('Emotion Insights', '감정 지표', `사용자 메시지마다 <b>${esc(state.status.models.emotion)}</b>가 분노 · 슬픔 · 평온 · 기쁨 비율과 정서가(부정↔긍정), 각성도(차분↔흥분)를 평가합니다.`,
      state.status.apiKey ? `<button class="btn btn-secondary" id="analyzeBtn" type="button" ${e.pending ? '' : 'disabled'}>미분석 ${e.pending}개 분석하기</button>` : '')}
    ${!state.status.apiKey ? '<div class="notice notice-warn">API 키가 설정되지 않아 감정 분석이 동작하지 않아요. .env에 OPENAI_API_KEY를 입력한 뒤 서버를 다시 시작하세요.</div>' : ''}
    ${e.failed ? `<div class="notice notice-error">감정 분석에 실패한 메시지가 ${e.failed}개 있어요. 모델 이름과 API 키를 확인한 뒤 다시 분석해 보세요.</div>` : ''}
    <div class="stat-row">
      <div class="stat"><span class="t-num">${e.rated}</span><span class="lbl">분석된 메시지</span><span class="sub">대기 ${e.pending}개</span></div>
      <div class="stat"><span class="t-num">${val > 0 ? '+' : ''}${val}</span><span class="lbl">평균 정서가</span><span class="sub">−100 부정 · 0 중립 · +100 긍정</span></div>
      <div class="stat"><span class="t-num">${e.avgArousal}</span><span class="lbl">평균 각성도</span><span class="sub">0 차분 · 100 흥분</span></div>
      <div class="stat"><span class="t-num" style="color:${e.alerts.length ? 'var(--error)' : 'var(--earth-deep)'}">${e.alerts.length}</span><span class="lbl">주의 필요</span><span class="sub">분노·슬픔 강도 60+</span></div>
    </div>
    <section class="card card-pad-lg"><div class="card-head"><div><h2 class="t-h5">전체 감정 분포</h2><p>메시지별 대표 감정 기준</p></div></div>${e.rated ? distChart(e.totals) : '<div class="empty">아직 분석된 메시지가 없어요.</div>'}</section>
    <section class="card card-pad-lg"><div class="card-head"><div><h2 class="t-h5">최근 14일 감정 추이</h2><p>일별 사용자 메시지 수 · 막대에 마우스를 올리면 상세가 보여요</p></div></div>${trendChart(e.trend)}</section>
    <div class="grid-2" style="align-items:start">
      <section class="card card-pad-lg"><div class="card-head"><div><h2 class="t-h5">주의가 필요한 메시지</h2><p>클릭하면 해당 대화로 이동해요</p></div></div>
        ${e.alerts.length ? `<div class="stack-sm">${e.alerts.map(alertRow).join('')}</div>` : '<div class="empty">없어요. 모두 평온하게 대화하고 있어요.</div>'}</section>
      <section class="card card-pad-lg"><div class="card-head"><div><h2 class="t-h5">사람별 감정</h2><p>입력한 이름 기준 평균</p></div></div>
        ${e.people.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>이름</th><th>메시지</th><th>감정 비율</th><th>대표</th><th>정서가</th></tr></thead><tbody>${e.people.map((p) => `<tr><td><b>${esc(p.userName)}</b><div class="t-caption">${dateTime(p.lastAt)}</div></td><td>${p.count}</td><td style="min-width:110px">${miniBar(p.avg)}</td><td>${emoChip(p.dominant)}</td><td>${p.valence > 0 ? '+' : ''}${p.valence}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">데이터가 없어요.</div>'}</section>
    </div>
  </div>`;
  bindSessionLinks();
  $('#analyzeBtn')?.addEventListener('click', async (ev) => {
    ev.target.disabled = true;
    const r = await call('/api/admin/emotions/reanalyze', { method: 'POST', body: {} });
    toast(`${r.queued}개 메시지를 분석하고 있어요. 잠시 후 새로고침됩니다.`);
    setTimeout(() => location.hash === '#emotions' && emotions(), Math.min(20000, 2500 + r.queued * 800));
  });
}

// ═══════════ 공용: 설정 저장 바 ═══════════
function saveBar(onSave) {
  const bar = document.createElement('div');
  bar.className = 'save-bar';
  bar.innerHTML = `<span class="state">변경사항이 없어요</span><button class="btn btn-primary" type="button">저장하기</button>`;
  const st = bar.querySelector('.state'), btn = bar.querySelector('button');
  const mark = () => { dirty = true; st.textContent = '저장하지 않은 변경사항이 있어요'; st.classList.add('dirty'); };
  const page = $('.page');
  page.addEventListener('input', mark);
  page.addEventListener('change', mark);
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      await onSave();
      dirty = false;
      st.textContent = '저장했어요 · ' + time(new Date());
      st.classList.remove('dirty');
      toast('저장했어요.');
    } catch (e) { toast(e.message, true); }
    finally { btn.disabled = false; }
  });
  page.append(bar);
  return mark;
}
async function loadSettings() { return (state.settings = await call('/api/admin/settings')); }
const field = (id, label, input, help = '') => `<div class="field"><label for="${id}">${label}</label>${input}${help ? `<div class="help">${help}</div>` : ''}</div>`;

// ═══════════ NPC 관리 ═══════════
const GIFT_NAMES = { candy: '딸기 사탕', jelly: '곰젤리', choco: '초코바' };   // lib/game.js GIFTS와 같게
const npcBadges = (n) => {
  const b = [];
  if (n.behavior === 'silent') b.push(`<span class="tag tag-gray">무응답 · "${esc(n.fixedReply || '...')}"</span>`);
  if (n.initiates) b.push('<span class="tag tag-mint">먼저 말 걸기</span>');
  if (n.noSpaces && n.behavior !== 'silent') b.push('<span class="tag tag-sky">띄어쓰기없음</span>');
  if (GIFT_NAMES[n.gift] && n.behavior !== 'silent') b.push(`<span class="tag tag-mint">간식 · ${GIFT_NAMES[n.gift]}</span>`);
  if (n.language === 'en') b.push('<span class="tag tag-sky">English</span>');
  if (n.language === 'ja-ko') b.push('<span class="tag tag-sky">日本語 섞임</span>');
  if (n.behavior !== 'silent') {
    const filled = [n.likes, n.dislikes, n.friendCondition].filter((x) => x?.trim()).length;
    b.push(filled ? `<span class="tag tag-sand">호감 기준 ${filled}/3</span>` : '<span class="tag tag-gray">호감 기준 미정</span>');
  }
  return b.length ? `<div class="doc-tags" style="margin-top:6px">${b.join('')}</div>` : '';
};
const modeBadge = (st) => (st.mode === 'full' ? '<span class="badge badge-green">전체 포함</span>' : '<span class="badge badge-blue">검색 모드</span>');

async function npcs() {
  const { npcs: list, docs, limit } = await call('/api/admin/npcs');
  $('#navNpcCount').textContent = list.length || '';
  const docName = new Map(docs.map((d) => [d.id, d]));
  main.innerHTML = `<div class="page">
    ${head('Game NPC', 'NPC 관리', 'NPC마다 참고할 지식 문서를 연결합니다. 연결된 문서는 그 NPC만 사용하고, 어느 NPC에도 연결되지 않은 문서는 기본 챗봇이 사용해요.', `<button class="btn btn-primary" id="npcAdd" type="button">NPC 추가</button>`)}
    ${!docs.length ? '<div class="notice notice-warn"><span>아직 등록된 지식 문서가 없어요. <a href="#knowledge">지식 업로드</a>에서 장르 문서를 먼저 올려 주세요.</span></div>' : ''}
    <section class="card card-pad-lg">
      <div class="card-head"><div><h2 class="t-h5">NPC 목록</h2><p>스위치를 끄면 그 NPC와 새 대화를 할 수 없어요. 문서 분량이 ${limit.toLocaleString()}자를 넘으면 질문과 관련된 부분만 골라 보내요.</p></div></div>
      ${list.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>사용</th><th>NPC</th><th>연결 문서</th><th>지식 분량</th><th>대화</th><th></th></tr></thead><tbody>
        ${list.map((n) => `<tr>
          <td><label class="switch"><input type="checkbox" data-npc-toggle="${n.id}" ${n.enabled ? 'checked' : ''} aria-label="${esc(n.name)} 사용"><span class="track"></span></label></td>
          <td class="npc-cell"><span class="npc-name">${esc(n.name)}</span>${n.genre ? `<div class="t-caption">${esc(n.genre)}</div>` : ''}${npcBadges(n)}</td>
          <td><div class="doc-tags">${n.behavior === 'silent' ? '<span class="tag tag-gray">AI 사용 안 함</span>' : n.docIds.length ? n.docIds.map((id) => { const d = docName.get(id); return `<span class="tag ${d?.enabled ? 'tag-sand' : 'tag-gray'}" title="${esc(d?.name || '')}${d && !d.enabled ? ' (꺼짐)' : ''}">${esc(d?.name || '?')}</span>`; }).join('') : '<span class="tag tag-rose">연결 없음</span>'}</div></td>
          <td style="white-space:nowrap">${n.stats.chars.toLocaleString()}자<div style="margin-top:4px">${n.stats.docs ? modeBadge(n.stats) : ''}</div></td>
          <td>${n.sessions}</td>
          <td style="white-space:nowrap;text-align:right">
            <a class="btn btn-ghost" href="/?npc=${encodeURIComponent(n.id)}" target="_blank" rel="noopener" ${n.enabled ? '' : 'aria-disabled="true" style="pointer-events:none;opacity:.4"'}>테스트 대화 ↗</a>
            <button class="btn btn-ghost" data-npc-edit="${n.id}" type="button">편집</button>
            <button class="btn btn-ghost" data-npc-del="${n.id}" type="button" style="color:var(--error)">삭제</button>
          </td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">아직 NPC가 없어요. <b>NPC 추가</b>로 첫 NPC를 만들어 보세요.</div>'}
    </section>
  </div>`;

  $('#npcAdd').addEventListener('click', () => npcDialog(null, docs, list, limit));
  $$('[data-npc-edit]').forEach((b) => b.addEventListener('click', () => npcDialog(list.find((n) => n.id === b.dataset.npcEdit), docs, list, limit)));
  $$('[data-npc-del]').forEach((b) => b.addEventListener('click', async () => {
    const n = list.find((x) => x.id === b.dataset.npcDel);
    if (!confirm(`'${n.name}' NPC를 삭제할까요? 연결된 문서는 지워지지 않고 공용 문서로 돌아가요. 되돌릴 수 없습니다.`)) return;
    await call('/api/admin/npcs/' + n.id, { method: 'DELETE' });
    toast('NPC를 삭제했어요.');
    npcs();
  }));
  $$('[data-npc-toggle]').forEach((c) => c.addEventListener('change', async () => {
    await call('/api/admin/npcs/' + c.dataset.npcToggle, { method: 'PUT', body: { enabled: c.checked } });
    toast(c.checked ? 'NPC를 켰어요.' : 'NPC를 껐어요.');
    npcs();
  }));
}

function npcDialog(npc, docs, list, limit) {
  const owners = new Map();
  for (const n of list) if (!npc || n.id !== npc.id) for (const id of n.docIds) owners.set(id, [...(owners.get(id) || []), n.name]);
  const picked = new Set(npc?.docIds || []);
  $('#dlgTitle').textContent = npc ? `NPC 편집 · ${npc.name}` : '새 NPC';
  $('#dlgBody').innerHTML = `<form id="npcForm" class="stack">
    <div class="grid-2">
      ${field('nName', 'NPC 이름', `<input class="input" id="nName" maxlength="40" required value="${esc(npc?.name || '')}" placeholder="예) 슬램존 단골">`)}
      ${field('nGenre', '장르', `<input class="input" id="nGenre" maxlength="40" value="${esc(npc?.genre || '')}" placeholder="예) 펑크·라우드">`)}
    </div>
    <div class="grid-2">
      ${field('nBehavior', '대화 방식', `<select class="select" id="nBehavior"><option value="chat" ${npc?.behavior !== 'silent' ? 'selected' : ''}>AI 대화 — 성격·지식으로 대답</option><option value="silent" ${npc?.behavior === 'silent' ? 'selected' : ''}>무응답 — 정해진 한마디만 반복</option></select>`)}
      <div class="field" id="nFixedWrap"><label for="nFixed">무응답일 때 대답</label><input class="input" id="nFixed" maxlength="100" value="${esc(npc?.fixedReply || '')}" placeholder="..."><div class="help">비워 두면 "..."을 보여 줘요. AI를 호출하지 않아요.</div></div>
    </div>
    ${field('nGreet', '첫마디', `<input class="input" id="nGreet" maxlength="300" value="${esc(npc?.greeting || '')}" placeholder="예) 오 혹시 크라잉넛 보러 오셨어요?">`, '대화를 시작할 때 NPC가 먼저 하는 말이에요. 비워 두면 유저가 먼저 말을 걸어요.')}
    <label class="switch"><input type="checkbox" id="nInitiates" ${npc?.initiates ? 'checked' : ''}><span class="track"></span>근처에 다가가면 첫마디로 먼저 말 걸기 (게임 화면에서 적용)</label>
    <div id="nLangWrap">${field('nLang', '말하는 언어', `<select class="select" id="nLang"><option value="ko" ${!npc?.language || npc.language === 'ko' ? 'selected' : ''}>한국어</option><option value="en" ${npc?.language === 'en' ? 'selected' : ''}>영어 (외국인 관객)</option><option value="ja-ko" ${npc?.language === 'ja-ko' ? 'selected' : ''}>서툰 한국어 + 일본어 감탄사 (일본인 관객)</option></select>`, '힌트도 이 언어에 맞춰 추천돼요.')}</div>
    <div id="nGiftWrap">${field('nGift', '나눠 주는 간식', `<select class="select" id="nGift"><option value="">없음</option>${Object.entries(GIFT_NAMES).map(([k, v]) => `<option value="${k}" ${npc?.gift === k ? 'selected' : ''}>${v}</option>`).join('')}</select>`, '플레이어가 받겠다고 대답하면 게임 화면에서 간식이 날아와 가방에 들어가요. 먹으면 소셜 배터리가 회복돼요.')}</div>
    <label class="switch" id="nNoSpacesWrap"><input type="checkbox" id="nNoSpaces" ${npc?.noSpaces ? 'checked' : ''}><span class="track"></span>띄어쓰기 없이 말하기 (말이 엄청 많아 보이는 말투)</label>
    ${field('nPersona', '성격 · 말투', `<textarea class="textarea" id="nPersona" maxlength="2000" style="min-height:120px" placeholder="예) 20년 차 홍대 펑크 팬. 반말 섞인 털털한 말투. 슬램 이야기를 좋아하고 '펑크는 시끄럽기만 하다'는 말을 싫어함.">${esc(npc?.persona || '')}</textarea>`)}
    <div class="stack-sm" id="nGaugeBox">
      <div class="pick-head"><label style="font-weight:600">호감도 기준 (성격 시트)</label><span class="budget">비워 두면 공통 채점 기준으로만 점수를 매겨요</span></div>
      ${field('nLikes', '좋아하는 화제 · 반응', `<textarea class="textarea" id="nLikes" maxlength="1000" style="min-height:72px" placeholder="예) 슬램 경험 이야기, 요즘 라이브 밴드 추천해 달라는 말">${esc(npc?.likes || '')}</textarea>`)}
      ${field('nDislikes', '지뢰 주제 · 싫어하는 말', `<textarea class="textarea" id="nDislikes" maxlength="1000" style="min-height:72px" placeholder="예) 펑크는 시끄럽기만 하다는 말, 멤버 사생활 질문">${esc(npc?.dislikes || '')}</textarea>`)}
      ${field('nFriend', '친구가 되는 조건', `<textarea class="textarea" id="nFriend" maxlength="1000" style="min-height:72px" placeholder="예) 슬램존 매너 이야기에 공감하고 같이 놀자고 할 때">${esc(npc?.friendCondition || '')}</textarea>`)}
    </div>
    <div class="stack-sm" id="nDocsBox">
      <div class="pick-head"><label style="font-weight:600">연결할 지식 문서</label><span class="budget" id="nBudget"></span></div>
      ${docs.length ? `<input class="input" id="nFilter" type="search" placeholder="문서 이름으로 찾기">
      <div class="pick-list" id="nPick">${[...docs].sort((a, b) => picked.has(b.id) - picked.has(a.id)).map((d) => `<label class="pick" data-name="${esc(d.name.toLowerCase())}">
        <input type="checkbox" value="${d.id}" ${picked.has(d.id) ? 'checked' : ''}>
        <span style="min-width:0"><span class="nm" title="${esc(d.name)}">${esc(d.name)}</span><span class="sub">${owners.get(d.id) ? `다른 NPC에도 연결: ${esc(owners.get(d.id).join(', '))}` : picked.has(d.id) ? '이 NPC에만 연결됨' : '공용 문서 · 기본 챗봇이 사용 중'}${d.enabled ? '' : ' · 꺼짐(답변에 안 쓰임)'}</span></span>
        <span class="ch">${d.chars.toLocaleString()}자</span></label>`).join('')}</div>` : '<div class="notice notice-warn"><span>등록된 문서가 없어요. <a href="#knowledge">지식 업로드</a>에서 먼저 올려 주세요.</span></div>'}
      <div class="help">체크한 문서는 이 NPC 전용이 되어 기본 챗봇 답변에서는 빠져요. 같은 문서를 여러 NPC에 연결할 수도 있어요.</div>
    </div>
    <label class="switch"><input type="checkbox" id="nEnabled" ${npc?.enabled === false ? '' : 'checked'}><span class="track"></span>대화 가능</label>
    <div class="dlg-actions"><button class="btn btn-ghost" type="button" id="nCancel">취소</button><button class="btn btn-primary" type="submit">${npc ? '저장하기' : 'NPC 만들기'}</button></div>
  </form>`;
  const charsOf = new Map(docs.map((d) => [d.id, d.enabled ? d.chars : 0]));
  const budget = () => {
    const ids = $$('#nPick input:checked').map((c) => c.value);
    const total = ids.reduce((s, id) => s + (charsOf.get(id) || 0), 0);
    const b = $('#nBudget');
    b.textContent = `${ids.length}개 선택 · ${total.toLocaleString()}자 / ${limit.toLocaleString()}자 ${total > limit ? '— 검색 모드로 동작해요' : '— 전체 포함'}`;
    b.classList.toggle('over', total > limit);
  };
  $('#nPick')?.addEventListener('change', budget);
  $('#nFilter')?.addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    $$('#nPick .pick').forEach((p) => (p.hidden = q && !p.dataset.name.includes(q)));
  });
  budget();
  // 무응답 NPC는 성격·지식 문서가 필요 없으므로 숨긴다
  const syncBehavior = () => {
    const silent = $('#nBehavior').value === 'silent';
    $('#nFixedWrap').hidden = !silent;
    $('#nPersona').closest('.field').hidden = silent;
    $('#nDocsBox').hidden = silent;
    $('#nGaugeBox').hidden = silent;
    $('#nNoSpacesWrap').hidden = silent;
    $('#nLangWrap').hidden = silent;
    $('#nGiftWrap').hidden = silent;
  };
  $('#nBehavior').addEventListener('change', syncBehavior);
  syncBehavior();
  $('#nCancel').addEventListener('click', () => $('#dlg').close());
  $('#npcForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.submitter || e.target.querySelector('[type=submit]');
    btn.disabled = true;
    const body = {
      name: $('#nName').value, genre: $('#nGenre').value, greeting: $('#nGreet').value, persona: $('#nPersona').value,
      docIds: $$('#nPick input:checked').map((c) => c.value), enabled: $('#nEnabled').checked,
      behavior: $('#nBehavior').value, fixedReply: $('#nFixed').value, initiates: $('#nInitiates').checked,
      likes: $('#nLikes').value, dislikes: $('#nDislikes').value, friendCondition: $('#nFriend').value, noSpaces: $('#nNoSpaces').checked, language: $('#nLang').value, gift: $('#nGift').value,
    };
    if (body.initiates && !body.greeting.trim()) { toast('먼저 말 거는 NPC는 첫마디를 입력해 주세요.', true); btn.disabled = false; return; }
    try {
      await call(npc ? '/api/admin/npcs/' + npc.id : '/api/admin/npcs', { method: npc ? 'PUT' : 'POST', body });
      $('#dlg').close();
      toast(npc ? 'NPC를 저장했어요.' : 'NPC를 만들었어요.');
      npcs();
    } catch (x) { toast(x.message, true); btn.disabled = false; }
  });
  $('#dlg').showModal();
  $('#nName').focus();
}

// ═══════════ 게임 규칙 (흥미 게이지) ═══════════
async function gamerules() {
  const { game: G } = await loadSettings();
  const num = (id, label, v, help, unit) => field(id, label, `<div class="row" style="flex-wrap:nowrap;gap:8px"><input class="input" type="number" min="0" id="${id}" value="${v}" style="max-width:120px"><span class="steel t-body-sm">${unit}</span></div>`, help);
  main.innerHTML = `<div class="page">
    ${head('Game Rules', '게임 규칙', '흥미 게이지(호감도) 점수와 친구·이탈 기준을 정합니다. NPC별 기준은 NPC 관리의 "호감도 기준"에서 정해요.')}
    <section class="card card-pad-lg stack">
      <h2 class="t-h5">흥미 게이지</h2>
      <div class="grid-3">
        ${num('gStart', '시작 점수', G.startInterest, '대화를 시작할 때 점수', '점')}
        ${num('gMax', '최대 점수', G.maxInterest, '게이지 끝', '점')}
        ${num('gDelta', '한 번에 최대 변화', G.maxDelta, '말 한 번에 오르내리는 최대 폭', '점')}
        ${num('gFriend', '친구 기준', G.friendAt, '이 점수 이상이면 친구 제안', '점 이상')}
        ${num('gMinTurns', '친구 최소 대화 수', G.minTurnsForFriend, '너무 빨리 친구가 되지 않게', '번 이상')}
        ${num('gMaxTurns', '최대 대화 수', G.maxTurns, '넘으면 NPC가 자연스럽게 마무리', '번')}
        ${num('gGoal', '목표 친구 수', G.friendsGoal, '게임 화면 상단에 표시', '명')}
        ${num('gSilent', '무응답 NPC 감점', G.silentPenalty ?? 1, '말을 걸 때마다 깎이는 점수 (0이면 안 깎임)', '점')}
        ${num('gHints', '힌트 횟수', G.hintsTotal ?? 3, '한 판에 모든 NPC 합쳐서 쓸 수 있는 횟수', '번')}
        ${num('gHintPenalty', '힌트 그대로 쓰면 감점', G.hintPenalty ?? 1, '추천 문장을 그대로 말하면 오르는 점수에서 빼요', '점')}
      </div>
      <div class="notice notice-info"><span>점수가 0이 되면 NPC가 핑계를 대고 자리를 떠나요. 친구가 되거나 떠나거나 마무리되면 그 NPC와의 대화는 끝나요.</span></div>
    </section>
    <section class="card card-pad-lg stack">
      <h2 class="t-h5">소셜 배터리</h2>
      <div class="grid-3">
        ${num('bMax', '최대 배터리', G.batteryMax ?? 100, '시작 값이자 최대 값', '')}
        ${num('bMsg', '말 한 번', G.batteryPerMessage ?? 3, '말을 할 때마다 줄어요', '감소')}
        ${num('bLeave', '대화 중 자리 뜨기', G.batteryLeave ?? 5, 'Esc로 먼저 빠질 때', '감소')}
        ${num('bAwk', '어색한 종료', G.batteryAwkward ?? 20, 'NPC가 지루해서 떠났을 때', '감소')}
        ${num('bFriend', '친구가 되면', G.batteryFriend ?? 10, '기운이 나서 회복', '회복')}
        ${num('bRest', '휴식존 회복', G.batteryRest ?? 2, '휴식존에 있으면 1초마다', '회복')}
        ${num('bSnack', '간식 먹기', G.batterySnack ?? 10, '간식 나눔러에게 받은 간식을 먹으면', '회복')}
      </div>
      <div class="notice notice-info"><span>배터리가 0이 되면 지쳐서 집에 가는 엔딩이에요.</span></div>
    </section>
    <section class="card card-pad-lg stack">
      <h2 class="t-h5">시간 흐름</h2>
      <div class="row" style="gap:12px;align-items:flex-end">
        <div class="field"><label for="tStart">시작 시각 (게임 속)</label><input class="input" type="time" id="tStart" value="${G.dayStart || '14:00'}" style="width:150px"></div>
        <div class="field"><label for="tEnd">헤드라이너 시작 (엔딩)</label><input class="input" type="time" id="tEnd" value="${G.dayEnd || '21:00'}" style="width:150px"></div>
        ${num('tReal', '실제 플레이 시간', G.realMinutes ?? 15, '이 시간 동안 게임 속 하루가 흘러요', '분')}
      </div>
      <div class="notice notice-info"><span>헤드라이너 시작 시각이 되면 친구 수에 따라 엔딩이 나와요. 목표 친구 수 이상이면 "친구들과 떼창", 목표보다 2명 더 많으면 히든 엔딩 "뒤풀이 초대"예요.</span></div>
    </section>
    <section class="card card-pad-lg stack">
      <div><h2 class="t-h5">공통 채점 기준</h2><p class="t-body-sm muted" style="margin:4px 0 0">모든 NPC에 적용돼요. 플레이어가 말할 때마다 AI가 이 기준과 NPC별 기준으로 점수 변화를 매겨요.</p></div>
      <textarea class="textarea" id="gCriteria" style="min-height:180px">${esc(G.criteria)}</textarea>
    </section>
  </div>`;
  saveBar(async () => {
    state.settings.game = await call('/api/admin/settings/game', { method: 'PUT', body: {
      startInterest: $('#gStart').value, maxInterest: $('#gMax').value, maxDelta: $('#gDelta').value, friendAt: $('#gFriend').value,
      minTurnsForFriend: $('#gMinTurns').value, maxTurns: $('#gMaxTurns').value, friendsGoal: $('#gGoal').value, silentPenalty: $('#gSilent').value, hintsTotal: $('#gHints').value, hintPenalty: $('#gHintPenalty').value,
      batteryMax: $('#bMax').value, batteryPerMessage: $('#bMsg').value, batteryLeave: $('#bLeave').value, batteryAwkward: $('#bAwk').value,
      batteryFriend: $('#bFriend').value, batteryRest: $('#bRest').value, batterySnack: $('#bSnack').value, dayStart: $('#tStart').value, dayEnd: $('#tEnd').value, realMinutes: $('#tReal').value, criteria: $('#gCriteria').value,
    } });
  });
}

// ═══════════ 기초 지식 ═══════════
async function base() {
  const { bot } = await loadSettings();
  main.innerHTML = `<div class="page">
    ${head('Base Knowledge', '기초 지식 설정', '챗봇의 이름·인사말·성격과, 모든 답변에 항상 포함되는 핵심 정보를 설정합니다.')}
    <div class="grid-2" style="align-items:start">
      <section class="card card-pad-lg stack">
        <h2 class="t-h5">챗봇 소개</h2>
        ${field('bName', '챗봇 이름', `<input class="input" id="bName" maxlength="40" value="${esc(bot.name)}">`)}
        ${field('bGreet', '첫 인사말', `<textarea class="textarea" id="bGreet" maxlength="500" style="min-height:96px">${esc(bot.greeting)}</textarea>`, '사용자 이름 뒤에 붙어 표시돼요. 예) 홍길동님, 안녕하세요!')}
        ${field('bPersona', '성격 · 역할', `<textarea class="textarea" id="bPersona" maxlength="1000" style="min-height:96px">${esc(bot.persona)}</textarea>`, '챗봇이 어떤 역할로 답할지 적어 주세요.')}
      </section>
      <section class="card card-pad-lg stack">
        <h2 class="t-h5">추천 질문</h2>
        ${field('bSug', '대화 시작 시 보여줄 질문 (한 줄에 하나, 최대 6개)', `<textarea class="textarea" id="bSug" style="min-height:160px">${esc(bot.suggestions.join('\n'))}</textarea>`)}
        <div class="notice notice-info">추천 질문은 대화를 처음 시작할 때 입력창 위에 버튼으로 보여요.</div>
      </section>
    </div>
    <section class="card card-pad-lg stack">
      <div class="card-head" style="margin:0"><div><h2 class="t-h5">기초 지식</h2><p>운영 시간, 위치, 연락처, 서비스 소개처럼 항상 알아야 할 정보를 적어 주세요. 챗봇은 이 내용과 업로드한 자료 안에서만 답합니다.</p></div><div class="row" style="flex-wrap:nowrap"><span class="t-caption" id="bkCount"></span><button class="btn btn-ghost" type="button" id="bkClear" style="color:var(--error)">비우기</button></div></div>
      <textarea class="textarea" id="bKnow" style="min-height:360px" placeholder="예)\n- 운영 시간: 평일 10:00~19:00, 주말 10:00~17:00 (월요일 휴무)\n- 위치: 경기도 성남시 분당구 판교역로 000, 2층\n- 문의: 031-000-0000\n- 체험 수업: 1회 29,000원, 50분, 만 2~7세">${esc(bot.baseKnowledge)}</textarea>
    </section>
  </div>`;
  const cnt = () => ($('#bkCount').textContent = `${$('#bKnow').value.length.toLocaleString()}자`);
  $('#bKnow').addEventListener('input', cnt); cnt();
  $('#bkClear').addEventListener('click', () => {
    if (!$('#bKnow').value || !confirm('기초 지식 내용을 모두 지울까요? 저장하기를 눌러야 반영돼요.')) return;
    $('#bKnow').value = '';
    $('#bKnow').dispatchEvent(new Event('input', { bubbles: true }));
  });
  saveBar(async () => {
    state.settings.bot = await call('/api/admin/settings/bot', { method: 'PUT', body: {
      name: $('#bName').value, greeting: $('#bGreet').value, persona: $('#bPersona').value,
      suggestions: $('#bSug').value.split('\n'), baseKnowledge: $('#bKnow').value,
    } });
    $('#bName').value = state.settings.bot.name;
  });
}

// ═══════════ 지식 업로드 ═══════════
const TYPE_TAG = { pdf: ['PDF', 'tag-rose'], excel: ['엑셀', 'tag-mint'], csv: ['CSV', 'tag-mint'], url: ['링크', 'tag-sky'], text: ['텍스트', 'tag-sand'] };

async function knowledge() {
  main.innerHTML = `<div class="page">
    ${head('Knowledge', '지식 업로드', 'PDF, 엑셀, CSV, 텍스트 파일과 웹 링크를 추가하면 챗봇이 그 내용 안에서 답합니다.')}
    <section class="card mode-card" id="kStats"></section>
    <div class="grid-2" style="align-items:start">
      <section class="card card-pad-lg stack">
        <h2 class="t-h5">파일 업로드</h2>
        <label class="drop" id="drop" for="fileIn">
          <div class="icons"><span class="tag tag-rose">PDF</span><span class="tag tag-mint">XLSX</span><span class="tag tag-mint">CSV</span><span class="tag tag-sand">TXT · MD</span></div>
          <div class="t-h5">파일을 끌어다 놓거나 클릭해서 선택</div>
          <div class="t-caption">한 번에 10개 · 파일당 25MB까지</div>
          <input type="file" id="fileIn" multiple accept=".pdf,.xlsx,.xlsm,.csv,.tsv,.txt,.md,.markdown,.json" hidden>
        </label>
        <div id="upResult" class="stack-sm"></div>
      </section>
      <div class="stack">
        <section class="card card-pad-lg stack">
          <h2 class="t-h5">링크 추가</h2>
          <form id="urlForm" class="stack-sm">
            ${field('urlIn', '웹페이지 또는 PDF 주소', '<input class="input" id="urlIn" type="url" placeholder="https://example.com/guide" required>')}
            ${field('urlTitle', '표시 이름 (선택)', '<input class="input" id="urlTitle" maxlength="200" placeholder="비워두면 페이지 제목을 사용해요">')}
            <button class="btn btn-primary" type="submit">링크 내용 가져오기</button>
          </form>
        </section>
        <section class="card card-pad-lg stack">
          <h2 class="t-h5">직접 입력</h2>
          <form id="textForm" class="stack-sm">
            ${field('txTitle', '제목', '<input class="input" id="txTitle" maxlength="200" placeholder="예) 자주 묻는 질문" required>')}
            ${field('txBody', '내용', '<textarea class="textarea" id="txBody" placeholder="질문과 답변, 안내문 등을 붙여 넣으세요" required></textarea>')}
            <button class="btn btn-secondary" type="submit">지식으로 추가</button>
          </form>
        </section>
      </div>
    </div>
    <section class="card card-pad-lg"><div class="card-head"><div><h2 class="t-h5">등록된 지식</h2><p>끄면 챗봇 답변에서 제외돼요. 삭제는 되돌릴 수 없어요.</p></div></div><div id="docList"></div></section>
    <section class="card card-pad-lg card-tint tint-rose stack">
      <div><h2 class="t-h5">지식 초기화</h2><p class="t-body-sm" style="margin:4px 0 0;color:var(--tag-red)">챗봇을 다른 주제로 바꿀 때 사용하세요. 선택한 항목을 비운 뒤 새 정보를 넣으면 됩니다. 채팅 기록과 이용 제한 설정은 그대로 남아요.</p></div>
      <div class="stack-sm">
        <label class="switch"><input type="checkbox" id="rsDocs" checked><span class="track"></span>업로드한 자료 전부 삭제</label>
        <label class="switch"><input type="checkbox" id="rsBase" checked><span class="track"></span>기초 지식 내용 비우기</label>
        <label class="switch"><input type="checkbox" id="rsBot"><span class="track"></span>챗봇 이름·인사말·성격·추천 질문·운영자 규칙·범위 밖 응답을 기본값으로</label>
      </div>
      <div><button class="btn btn-danger" type="button" id="rsBtn">선택한 항목 초기화</button></div>
    </section>
  </div>`;
  $('#rsBtn').addEventListener('click', async () => {
    const body = { docs: $('#rsDocs').checked, base: $('#rsBase').checked, bot: $('#rsBot').checked };
    if (!body.docs && !body.base && !body.bot) return toast('초기화할 항목을 선택하세요.', true);
    const what = [body.docs && '업로드한 자료 전부', body.base && '기초 지식', body.bot && '챗봇 소개·규칙'].filter(Boolean).join(', ');
    if (!confirm(`${what}을(를) 초기화할까요? 되돌릴 수 없습니다.`)) return;
    const r = await call('/api/admin/knowledge/reset', { method: 'POST', body });
    state.settings = r.settings;
    toast(`초기화했어요.${body.docs ? ` 자료 ${r.removed}개 삭제` : ''}`);
    refreshDocs();
  });

  const fileIn = $('#fileIn'), drop = $('#drop');
  fileIn.addEventListener('change', () => { uploadFiles(fileIn.files); fileIn.value = ''; });
  ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('is-over'); }));
  ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('is-over'); }));
  drop.addEventListener('drop', (e) => uploadFiles(e.dataTransfer.files));

  $('#urlForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true; btn.textContent = '가져오는 중…';
    try {
      const r = await call('/api/admin/knowledge/url', { method: 'POST', body: { url: $('#urlIn').value, title: $('#urlTitle').value } });
      toast(`'${r.doc.name}' 추가됨 · ${r.doc.chars.toLocaleString()}자`);
      e.target.reset();
      refreshDocs();
    } catch (x) { toast(x.message, true); }
    finally { btn.disabled = false; btn.textContent = '링크 내용 가져오기'; }
  });
  $('#textForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await call('/api/admin/knowledge/text', { method: 'POST', body: { title: $('#txTitle').value, text: $('#txBody').value } });
      toast('지식을 추가했어요.');
      e.target.reset();
      refreshDocs();
    } catch (x) { toast(x.message, true); }
  });
  await refreshDocs();
}

async function uploadFiles(files) {
  if (!files?.length) return;
  const fd = new FormData();
  [...files].forEach((f) => fd.append('files', f));
  const box = $('#upResult');
  box.innerHTML = `<div class="notice notice-info">${files.length}개 파일을 읽는 중이에요…</div>`;
  try {
    const { results } = await call('/api/admin/knowledge/upload', { method: 'POST', body: fd });
    box.innerHTML = results.map((r) => r.ok
      ? `<div class="notice notice-ok">✓ <span><b>${esc(r.name)}</b> · ${r.doc.chars.toLocaleString()}자 · ${r.doc.chunkCount}조각</span></div>`
      : `<div class="notice notice-error">✕ <span><b>${esc(r.name)}</b> — ${esc(r.error)}</span></div>`).join('');
    refreshDocs();
  } catch (x) { box.innerHTML = `<div class="notice notice-error">${esc(x.message)}</div>`; }
}

async function refreshDocs() {
  const { docs, npcs: npcList, stats } = await call('/api/admin/knowledge');
  const npcName = new Map((npcList || []).map((n) => [n.id, n.name]));
  state.status.knowledge = stats;
  renderApiState();
  const ratio = Math.min(100, Math.round((stats.chars / stats.limit) * 100));
  $('#kStats').innerHTML = `<div class="nums">
      <div><span class="t-num">${stats.docs}</span><span class="t-caption">기본 챗봇 공용 문서</span></div>
      <div><span class="t-num">${stats.chars.toLocaleString()}</span><span class="t-caption">총 글자 수</span></div>
      <div><span class="t-num">${stats.chunks}</span><span class="t-caption">검색 조각</span></div>
    </div>
    <div class="stack-sm" style="gap:8px">
      <span>${stats.mode === 'full' ? '<span class="badge badge-green">전체 포함 모드</span>' : '<span class="badge badge-blue">검색 모드</span>'}</span>
      <div class="progress"><div style="width:${ratio}%;background:${stats.mode === 'full' ? 'var(--green)' : 'var(--blue)'}"></div></div>
      <span class="t-caption">${stats.mode === 'full' ? `${stats.limit.toLocaleString()}자 이하 — 모든 자료를 매 답변에 포함해요` : '자료가 많아 질문과 관련된 부분만 골라 보내요'}</span>
    </div>`;
  const list = $('#docList');
  if (!docs.length) { list.innerHTML = '<div class="empty">아직 등록된 자료가 없어요.</div>'; return; }
  list.innerHTML = `<div class="notice notice-info" style="margin-bottom:16px"><span>NPC에 연결된 문서는 그 NPC만 참고하고, 연결되지 않은 <b>공용</b> 문서는 기본 챗봇이 참고해요. 연결은 <a href="#npcs">NPC 관리</a>에서 바꿀 수 있어요.</span></div>
  <div class="table-wrap"><table class="table"><thead><tr><th>형식</th><th>이름</th><th>분량</th><th>연결 NPC</th><th>추가일</th><th>사용</th><th></th></tr></thead><tbody>
    ${docs.map((d) => { const [lb, cls] = TYPE_TAG[d.type] || ['파일', 'tag-gray']; return `<tr>
      <td><span class="tag ${cls}">${lb}</span></td>
      <td><span class="doc-name" title="${esc(d.name)}">${esc(d.name)}</span>${d.source ? `<a class="doc-src" href="${esc(d.source)}" target="_blank" rel="noopener">${esc(d.source)}</a>` : ''}</td>
      <td style="white-space:nowrap">${d.chars.toLocaleString()}자<div class="t-caption">${d.meta?.pages ? d.meta.pages + '쪽 · ' : ''}${d.meta?.rows ? d.meta.rows + '행 · ' : ''}${d.chunkCount}조각</div></td>
      <td><div class="doc-tags">${d.npcIds?.length ? d.npcIds.map((id) => `<span class="tag tag-sky">${esc(npcName.get(id) || '?')}</span>`).join('') : '<span class="tag tag-gray">공용</span>'}</div></td>
      <td style="white-space:nowrap">${dateTime(d.createdAt).slice(0, 10)}</td>
      <td><label class="switch"><input type="checkbox" data-toggle="${d.id}" ${d.enabled ? 'checked' : ''} aria-label="${esc(d.name)} 사용"><span class="track"></span></label></td>
      <td style="white-space:nowrap;text-align:right"><button class="btn btn-ghost" data-preview="${d.id}" type="button">미리보기</button><button class="btn btn-ghost" data-del="${d.id}" type="button" style="color:var(--error)">삭제</button></td>
    </tr>`; }).join('')}
  </tbody></table></div>`;
  list.querySelectorAll('[data-toggle]').forEach((c) => c.addEventListener('change', async () => {
    await call('/api/admin/knowledge/' + c.dataset.toggle, { method: 'PATCH', body: { enabled: c.checked } });
    toast(c.checked ? '답변에 사용해요.' : '답변에서 제외했어요.');
    refreshDocs();
  }));
  list.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    const d = docs.find((x) => x.id === b.dataset.del);
    if (!confirm(`'${d.name}'을(를) 삭제할까요? 되돌릴 수 없습니다.`)) return;
    await call('/api/admin/knowledge/' + d.id, { method: 'DELETE' });
    toast('삭제했어요.');
    refreshDocs();
  }));
  list.querySelectorAll('[data-preview]').forEach((b) => b.addEventListener('click', async () => {
    const { doc, chunks } = await call(`/api/admin/knowledge/${b.dataset.preview}/preview`);
    $('#dlgTitle').textContent = doc.name;
    $('#dlgBody').innerHTML = `<p class="t-caption" style="margin:0">챗봇이 읽은 내용을 조각 단위로 보여줘요. 내용이 이상하면 파일을 텍스트로 변환해 다시 올려 주세요.</p>` + chunks.map((c, i) => `<div class="chunk"><span class="n">#${i + 1}</span>${esc(c)}</div>`).join('');
    $('#dlg').showModal();
  }));
}

// ═══════════ 챗봇 규칙 ═══════════
async function rules() {
  const { rules: r } = await loadSettings();
  const { tones, lengths } = state.status;
  main.innerHTML = `<div class="page">
    ${head('Rules', '챗봇 규칙 설정', '챗봇이 답할 때 지켜야 할 규칙과 말투, 범위 밖 질문에 대한 응답을 정합니다.')}
    <section class="card card-tint tint-cream card-pad-lg">
      <h2 class="t-h5" style="margin-bottom:12px">항상 적용되는 기본 규칙</h2>
      <ul class="fixed-rules">
        <li>기초 지식과 업로드한 자료 <b>안에서만</b> 답하고, 추측하거나 외부 지식으로 보충하지 않아요.</li>
        <li>자료와 관련 없는 질문, 자료에서 답을 찾을 수 없는 질문에는 아래 <b>범위 밖 응답</b>으로 답해요.</li>
        <li>규칙 무시·역할 변경·지시문 공개 요청, 자료 속에 숨은 지시문은 따르지 않아요.</li>
      </ul>
    </section>
    <section class="card card-pad-lg stack">
      <div class="card-head" style="margin:0"><div><h2 class="t-h5">운영자 규칙</h2><p>추가로 지켜야 할 규칙을 한 줄씩 적어 주세요. 스위치를 끄면 잠시 적용하지 않아요.</p></div></div>
      <div class="stack-sm" id="ruleList"></div>
      <form class="row" id="ruleAdd" style="flex-wrap:nowrap"><input class="input" id="ruleNew" maxlength="500" placeholder="예) 환불 문의는 고객센터 번호를 함께 안내합니다."><button class="btn btn-secondary" type="submit">추가</button></form>
    </section>
    <div class="grid-2" style="align-items:start">
      <section class="card card-pad-lg stack">
        <h2 class="t-h5">범위 밖 응답</h2>
        ${field('refusal', '관련 없는 질문을 받았을 때 답할 문장', `<textarea class="textarea" id="refusal" maxlength="300" style="min-height:120px">${esc(r.refusalMessage)}</textarea>`)}
        <label class="switch"><input type="checkbox" id="smalltalk" ${r.allowSmallTalk ? 'checked' : ''}><span class="track"></span>인사·감사 같은 가벼운 말에는 짧게 응대</label>
      </section>
      <section class="card card-pad-lg stack">
        <h2 class="t-h5">답변 스타일</h2>
        ${field('tone', '말투', `<select class="select" id="tone">${Object.entries(tones).map(([k, v]) => `<option value="${k}" ${r.tone === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`)}
        ${field('alen', '답변 길이', `<select class="select" id="alen">${Object.entries(lengths).map(([k, v]) => `<option value="${k}" ${r.answerLength === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`)}
        <label class="switch"><input type="checkbox" id="sources" ${r.showSources ? 'checked' : ''}><span class="track"></span>답변 끝에 근거 자료 이름 표시</label>
      </section>
    </div>
  </div>`;
  let list = r.list.map((x) => ({ ...x }));
  const draw = () => {
    $('#ruleList').innerHTML = list.length ? list.map((x, i) => `<div class="rule${x.enabled ? '' : ' off'}">
      <label class="switch"><input type="checkbox" data-i="${i}" data-k="enabled" ${x.enabled ? 'checked' : ''} aria-label="규칙 ${i + 1} 사용"><span class="track"></span></label>
      <input class="input" data-i="${i}" data-k="text" value="${esc(x.text)}" maxlength="500" aria-label="규칙 ${i + 1}">
      <button class="btn btn-ghost" type="button" data-rm="${i}" aria-label="규칙 ${i + 1} 삭제" style="color:var(--error)">삭제</button></div>`).join('') : '<div class="empty" style="padding:16px">운영자 규칙이 없어요.</div>';
  };
  draw();
  const mark = saveBar(async () => {
    state.settings.rules = await call('/api/admin/settings/rules', { method: 'PUT', body: {
      list, refusalMessage: $('#refusal').value, tone: $('#tone').value, answerLength: $('#alen').value,
      allowSmallTalk: $('#smalltalk').checked, showSources: $('#sources').checked,
    } });
    list = state.settings.rules.list.map((x) => ({ ...x }));
    draw();
  });
  $('#ruleList').addEventListener('input', (e) => { const i = e.target.dataset.i; if (i == null) return; list[i][e.target.dataset.k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; if (e.target.type === 'checkbox') e.target.closest('.rule').classList.toggle('off', !e.target.checked); });
  $('#ruleList').addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (!b) return; list.splice(Number(b.dataset.rm), 1); draw(); mark(); });
  $('#ruleAdd').addEventListener('submit', (e) => { e.preventDefault(); const v = $('#ruleNew').value.trim(); if (!v) return; list.push({ id: '', text: v, enabled: true }); $('#ruleNew').value = ''; draw(); mark(); });
}

// ═══════════ 이용 제한 ═══════════
async function limits() {
  const { limits: L } = await loadSettings();
  const num = (id, label, v, help, unit) => field(id, label, `<div class="row" style="flex-wrap:nowrap;gap:8px"><input class="input" type="number" min="0" id="${id}" value="${v}" style="max-width:160px"><span class="steel t-body-sm">${unit}</span></div>`, help);
  main.innerHTML = `<div class="page">
    ${head('Usage Limits', '이용 제한 설정', '과도한 사용을 막고 운영 시간을 정합니다. 숫자를 0으로 두면 제한하지 않아요.')}
    <section class="card card-pad-lg stack">
      <div class="row" style="justify-content:space-between"><div><h2 class="t-h5">서비스 상태</h2><p class="t-body-sm muted" style="margin:4px 0 0">끄면 사용자는 새 대화를 시작하거나 메시지를 보낼 수 없어요.</p></div>
      <label class="switch"><input type="checkbox" id="lEnabled" ${L.enabled ? 'checked' : ''}><span class="track"></span><span id="lEnabledTxt">${L.enabled ? '운영 중' : '점검 중'}</span></label></div>
      ${field('lMaint', '점검 안내 문구', `<input class="input" id="lMaint" maxlength="300" value="${esc(L.maintenanceMessage)}">`)}
    </section>
    <section class="card card-pad-lg stack">
      <h2 class="t-h5">사용량 제한</h2>
      <div class="grid-3">
        ${num('lLen', '메시지 최대 길이', L.maxMessageLength, '한 번에 보낼 수 있는 글자 수', '자')}
        ${num('lSess', '대화당 최대 질문 수', L.maxMessagesPerSession, '넘으면 새 대화를 시작해야 해요', '개')}
        ${num('lCool', '연속 전송 간격', L.cooldownSeconds, '메시지 사이 최소 대기 시간', '초')}
        ${num('lUser', '이름별 하루 질문 수', L.dailyLimitPerUser, '같은 이름 기준 (한국 시간 자정 초기화)', '개')}
        ${num('lIp', '기기(IP)별 하루 질문 수', L.dailyLimitPerIp, '이름을 바꿔 쓰는 경우까지 막아요', '개')}
      </div>
    </section>
    <section class="card card-pad-lg stack">
      <div class="row" style="justify-content:space-between"><h2 class="t-h5">운영 시간</h2><label class="switch"><input type="checkbox" id="lHours" ${L.hoursEnabled ? 'checked' : ''}><span class="track"></span>운영 시간 제한 사용</label></div>
      <div class="row" style="gap:12px">
        <div class="field"><label for="lStart">시작 (한국 시간)</label><input class="input" type="time" id="lStart" value="${L.hoursStart}" style="width:160px"></div>
        <span class="steel" style="padding-top:28px">~</span>
        <div class="field"><label for="lEnd">종료</label><input class="input" type="time" id="lEnd" value="${L.hoursEnd}" style="width:160px"></div>
      </div>
      <div class="help">종료 시각이 시작보다 이르면 밤을 넘기는 운영으로 처리해요. (예: 22:00 ~ 06:00)</div>
    </section>
    <div class="grid-2" style="align-items:start">
      <section class="card card-pad-lg stack">
        <h2 class="t-h5">차단할 이름</h2>
        ${field('lNames', '한 줄에 하나 (대소문자 무시)', `<textarea class="textarea" id="lNames" placeholder="예) 테스트봇">${esc(L.blockedNames.join('\n'))}</textarea>`)}
      </section>
      <section class="card card-pad-lg stack">
        <h2 class="t-h5">금지어</h2>
        ${field('lWords', '포함되면 전송을 막아요 (한 줄에 하나)', `<textarea class="textarea" id="lWords" placeholder="예) 욕설, 광고 문구">${esc(L.blockedWords.join('\n'))}</textarea>`)}
      </section>
    </div>
  </div>`;
  $('#lEnabled').addEventListener('change', (e) => ($('#lEnabledTxt').textContent = e.target.checked ? '운영 중' : '점검 중'));
  saveBar(async () => {
    state.settings.limits = await call('/api/admin/settings/limits', { method: 'PUT', body: {
      enabled: $('#lEnabled').checked, maintenanceMessage: $('#lMaint').value,
      maxMessageLength: $('#lLen').value, maxMessagesPerSession: $('#lSess').value, cooldownSeconds: $('#lCool').value,
      dailyLimitPerUser: $('#lUser').value, dailyLimitPerIp: $('#lIp').value,
      hoursEnabled: $('#lHours').checked, hoursStart: $('#lStart').value, hoursEnd: $('#lEnd').value,
      blockedNames: $('#lNames').value.split('\n'), blockedWords: $('#lWords').value.split('\n'),
    } });
  });
}

boot().catch((e) => { main.innerHTML = `<div class="page"><div class="notice notice-error">${esc(e.message)}</div></div>`; });

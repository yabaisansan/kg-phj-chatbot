import { $, esc, md, time, dayLabel, kstDay, api, wordmarkHTML } from './common.js';

// ?npc=<id> 로 열면 해당 NPC와 대화 (관리자 페이지의 '테스트 대화')
const NPC = new URLSearchParams(location.search).get('npc') || null;
const KEY = NPC ? `kg_chat_session_npc_${NPC}` : 'kg_chat_session';
const store = {
  get: () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } },
  set: (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch {} },
  clear: () => { try { localStorage.removeItem(KEY); } catch {} },
};

let config = { name: '챗봇', greeting: '', suggestions: [], maxMessageLength: 500 };
let session = null;
let busy = false;
let abort = null;
let lastDay = null;

const el = {
  start: $('#start'), chat: $('#chat'), nameForm: $('#nameForm'), nameInput: $('#nameInput'), nameError: $('#nameError'), startBtn: $('#startBtn'),
  startNotice: $('#startNotice'), thread: $('#thread'), inner: $('#threadInner'), composer: $('#composer'), input: $('#msgInput'),
  send: $('#sendBtn'), stop: $('#stopBtn'), suggest: $('#suggest'), count: $('#count'), notice: $('#chatNotice'),
};

$('#heroMark').innerHTML = wordmarkHTML(44);
$('#navMark').innerHTML = wordmarkHTML(26);

async function init() {
  try { config = await api('/api/public/config' + (NPC ? '?npc=' + encodeURIComponent(NPC) : '')); }
  catch (e) {
    if (NPC) {
      $('#heroTitle').textContent = 'NPC를 찾을 수 없어요';
      el.startNotice.textContent = e.message;
      el.startNotice.hidden = false;
      el.startBtn.disabled = true;
      el.start.hidden = false;
      return;
    }
  }
  document.title = `${config.name} · Kigle`;
  $('#heroTitle').textContent = config.name;
  $('#heroGreeting').textContent = config.greeting;
  $('#botName').textContent = config.name;
  if (config.notice) { el.startNotice.textContent = config.notice; el.startNotice.hidden = false; }

  const saved = store.get();
  if (saved?.sessionId) {
    try {
      const s = await api('/api/session/' + saved.sessionId);
      if ((s.npcId || null) !== NPC) throw new Error('다른 대화');
      return openChat(s);
    } catch { store.clear(); }
  }
  showStart();
}

function showStart() {
  el.chat.hidden = true;
  el.start.hidden = false;
  el.nameInput.value = store.get()?.lastName || '';
  el.nameInput.focus();
}

el.nameForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = el.nameInput.value.trim();
  el.nameError.hidden = true;
  el.nameInput.classList.remove('is-error');
  if (!name) return nameErr('이름을 입력해 주세요.');
  el.startBtn.disabled = true;
  try {
    const s = await api('/api/session', { method: 'POST', body: { name, npcId: NPC } });
    openChat({ ...s, messages: [] });
  } catch (err) {
    nameErr(err.message);
  } finally {
    el.startBtn.disabled = false;
  }
});
function nameErr(m) {
  el.nameError.textContent = m;
  el.nameError.hidden = false;
  el.nameInput.classList.add('is-error');
  el.nameInput.focus();
}

function openChat(s) {
  session = { sessionId: s.sessionId, userName: s.userName };
  store.set({ ...session, lastName: s.userName });
  el.start.hidden = true;
  el.chat.hidden = false;
  $('#whoTag').textContent = `${s.userName}님`;
  el.inner.innerHTML = '';
  lastDay = null;
  const firstAt = s.messages[0]?.createdAt || new Date().toISOString();
  // NPC는 처음 만난 사이라 이름을 부르지 않고, 첫마디가 없으면 유저가 먼저 말을 건다
  if (config.npc) { if (config.greeting) addBot(config.greeting, firstAt); }
  else addBot(config.greeting ? `${s.userName}님, ${config.greeting}` : `${s.userName}님, 안녕하세요!`, firstAt);
  for (const m of s.messages) {
    if (m.role === 'user') addUser(m.content, m.createdAt);
    else addBot(m.error && !m.content ? '답변을 만드는 중 문제가 생겼어요.' : m.content, m.createdAt, m.error && !m.content);
  }
  renderSuggestions(!s.messages.length);
  hideNotice();
  updateComposer();
  el.input.focus();
  scrollDown(false);
}

function daySep(t) {
  const d = kstDay(t);
  if (d === lastDay) return;
  lastDay = d;
  el.inner.insertAdjacentHTML('beforeend', `<div class="day-sep">${dayLabel(t)}</div>`);
}

function addBot(text, at, isError = false) {
  daySep(at);
  const row = document.createElement('div');
  row.className = 'msg bot' + (isError ? ' error' : '');
  row.innerHTML = `<div class="avatar" aria-hidden="true">k</div><div class="body"><div class="meta">${esc(config.name)} · <time>${time(at)}</time></div><div class="bubble md">${md(text)}</div></div>`;
  el.inner.append(row);
  return row;
}

function addUser(text, at) {
  daySep(at);
  const row = document.createElement('div');
  row.className = 'msg user';
  row.innerHTML = `<div class="body"><div class="meta"><time>${time(at)}</time></div><div class="bubble">${esc(text)}</div></div>`;
  el.inner.append(row);
}

function renderSuggestions(show) {
  el.suggest.innerHTML = show ? config.suggestions.map((q) => `<button type="button" class="pill-tab">${esc(q)}</button>`).join('') : '';
  el.suggest.hidden = !show || !config.suggestions.length;
}
el.suggest.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) { el.input.value = b.textContent; send(); }
});

function scrollDown(smooth = true) {
  el.thread.scrollTo({ top: el.thread.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
}
const nearBottom = () => el.thread.scrollHeight - el.thread.scrollTop - el.thread.clientHeight < 120;

function updateComposer() {
  el.input.style.height = 'auto';
  el.input.style.height = Math.min(el.input.scrollHeight, 180) + 'px';
  const n = el.input.value.length, max = config.maxMessageLength;
  el.count.textContent = max > 0 ? `${n} / ${max}` : '';
  el.count.classList.toggle('over', max > 0 && n > max);
  el.send.disabled = busy || !el.input.value.trim() || (max > 0 && n > max);
  el.send.hidden = busy;
  el.stop.hidden = !busy;
}
el.input.addEventListener('input', updateComposer);
el.input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
});
el.composer.addEventListener('submit', (e) => { e.preventDefault(); send(); });
el.stop.addEventListener('click', () => abort?.abort());

function showNotice(m) { el.notice.textContent = m; el.notice.hidden = false; }
function hideNotice() { el.notice.hidden = true; }

async function send() {
  const text = el.input.value.trim();
  if (!text || busy || !session) return;
  const max = config.maxMessageLength;
  if (max > 0 && text.length > max) return showNotice(`메시지는 ${max}자 이내로 입력해 주세요.`);
  hideNotice();
  renderSuggestions(false);

  busy = true;
  el.input.value = '';
  updateComposer();
  addUser(text, new Date().toISOString());
  const row = addBot('', new Date().toISOString());
  const bubble = row.querySelector('.bubble');
  bubble.innerHTML = '<span class="typing" aria-label="답변 작성 중"><i></i><i></i><i></i><i></i></span>';
  scrollDown();

  abort = new AbortController();
  let acc = '';
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: session.sessionId, message: text }),
      signal: abort.signal,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      row.remove();
      el.inner.lastElementChild?.remove(); // 보내지 못한 사용자 말풍선 제거
      el.input.value = text;
      if (data.code === 'no_session') { store.clear(); showNotice(data.error); setTimeout(showStart, 1200); }
      else if (data.code === 'no_npc') { store.clear(); showNotice(data.error); }
      else showNotice(data.error || '메시지를 보내지 못했어요.');
      return;
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const line = buf.slice(0, i).replace(/^data: /, '');
        buf = buf.slice(i + 2);
        if (!line) continue;
        const ev = JSON.parse(line);
        if (ev.type === 'delta') {
          const stick = nearBottom();
          acc += ev.text;
          bubble.innerHTML = md(acc, { streaming: true });
          if (stick) scrollDown(false);
        } else if (ev.type === 'error') {
          row.classList.add('error');
          bubble.innerHTML = md(acc ? acc + '\n\n' + ev.message : ev.message);
        }
      }
    }
    if (acc && !row.classList.contains('error')) bubble.innerHTML = md(acc);
    if (!acc && !row.classList.contains('error')) { row.classList.add('error'); bubble.textContent = '답변을 받지 못했어요. 다시 시도해 주세요.'; }
  } catch (err) {
    if (err.name === 'AbortError') {
      if (!acc) bubble.innerHTML = '<span class="steel">답변을 중단했어요.</span>';
    } else {
      row.classList.add('error');
      bubble.textContent = '연결이 끊어졌어요. 네트워크를 확인하고 다시 시도해 주세요.';
    }
  } finally {
    busy = false;
    abort = null;
    row.querySelector('time').textContent = time(new Date());
    updateComposer();
    el.input.focus();
    scrollDown();
  }
}

$('#newChatBtn').addEventListener('click', () => {
  if (busy) abort?.abort();
  const lastName = session?.userName;
  session = null;
  store.set({ lastName });
  showStart();
});

init();

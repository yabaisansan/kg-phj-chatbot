// 이용 제한 검사
import { db, kstDay, kstHM, incrCounter } from './store.js';

const norm = (s) => String(s || '').trim().toLowerCase();

export function checkName(name) {
  const L = db.data.settings.limits;
  if (L.blockedNames.some((b) => b.trim() && norm(b) === norm(name))) return '이용이 제한된 이름입니다. 관리자에게 문의해 주세요.';
  return null;
}

export function checkService() {
  const L = db.data.settings.limits;
  if (!L.enabled) return { code: 'maintenance', message: L.maintenanceMessage };
  if (L.hoursEnabled) {
    const now = kstHM();
    const { hoursStart: s, hoursEnd: e } = L;
    const open = s <= e ? now >= s && now < e : now >= s || now < e;
    if (!open) return { code: 'hours', message: `챗봇 운영 시간은 ${s} ~ ${e} (한국 시간)입니다. 운영 시간에 다시 찾아 주세요.` };
  }
  return null;
}

// session: 대화 레코드({ ...session, messages }). 일일 횟수는 통과할 때만 1씩 센다 (카운터는 이틀 뒤 만료)
export async function checkMessage({ session, text, ip }) {
  const L = db.data.settings.limits;
  const svc = checkService();
  if (svc) return svc;
  const nameBlock = checkName(session.userName);
  if (nameBlock) return { code: 'blocked', message: nameBlock };
  if (!text) return { code: 'empty', message: '메시지를 입력해 주세요.' };
  if (L.maxMessageLength > 0 && text.length > L.maxMessageLength)
    return { code: 'length', message: `메시지는 ${L.maxMessageLength}자 이내로 입력해 주세요.` };
  const word = L.blockedWords.find((w) => w.trim() && norm(text).includes(norm(w)));
  if (word) return { code: 'word', message: '사용할 수 없는 표현이 포함되어 있어요. 내용을 바꿔서 다시 보내 주세요.' };

  const inSession = (session.messages || []).filter((m) => m.role === 'user');
  if (L.maxMessagesPerSession > 0 && inSession.length >= L.maxMessagesPerSession)
    return { code: 'session', message: `한 대화에서는 최대 ${L.maxMessagesPerSession}개까지 질문할 수 있어요. 새 대화를 시작해 주세요.` };

  const last = inSession.at(-1);
  if (L.cooldownSeconds > 0 && last && Date.now() - Date.parse(last.createdAt) < L.cooldownSeconds * 1000)
    return { code: 'cooldown', message: `너무 빨리 보내고 있어요. ${L.cooldownSeconds}초 후에 다시 보내 주세요.` };

  const today = kstDay();
  const TTL = 2 * 86400;
  const [byUser, byIp] = await Promise.all([
    L.dailyLimitPerUser > 0 ? incrCounter(`day:${today}:u:${norm(session.userName)}`, TTL) : 0,
    L.dailyLimitPerIp > 0 && ip ? incrCounter(`day:${today}:ip:${ip}`, TTL) : 0,
  ]);
  if (L.dailyLimitPerUser > 0 && byUser > L.dailyLimitPerUser)
    return { code: 'daily_user', message: `오늘 질문 가능 횟수(${L.dailyLimitPerUser}회)를 모두 사용했어요. 내일 다시 이용해 주세요.` };
  if (L.dailyLimitPerIp > 0 && ip && byIp > L.dailyLimitPerIp)
    return { code: 'daily_ip', message: '오늘 이 기기에서 이용할 수 있는 횟수를 모두 사용했어요. 내일 다시 이용해 주세요.' };
  return null;
}

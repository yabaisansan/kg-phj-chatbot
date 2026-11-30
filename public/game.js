// 페스티벌 스몰토크 — 탑다운 픽셀 프로토타입
// NPC 목록·대화는 서버(/api/public/npcs, /api/session, /api/chat)에서 받고,
// 맵 배치는 /game-data/layout.json, 그림은 /game-data/assets.json에서 읽는다.
// 그림 경로가 비어 있으면 임시 픽셀 그림을 코드로 그린다.
/* global Phaser */

const VIEW_W = 640, VIEW_H = 360;           // 내부 해상도 (정수 배율로 확대)
const TALK_RANGE = 46;                      // 말 걸 수 있는 거리
const INITIATE_RANGE = 84;                  // 먼저 말 거는 NPC가 반응하는 거리
const SPEED = 120;
// 터치(모바일) 조작: 이동 패드 입력값(-1~1)과 터치 모드 여부
const touch = { on: false, x: 0, y: 0, active: false };
const SKIN = 0xffe0b5, INK = 0x2b2b2b;

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const getJson = async (url, opts) => {
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `요청 실패 (${res.status})`); e.status = res.status; e.code = data.code; throw e; }
  return data;
};
const hexNum = (h, d = 0x888888) => (typeof h === 'string' && /^#?[0-9a-f]{6}$/i.test(h) ? parseInt(h.replace('#', ''), 16) : d);
// 이름으로 고정된 난수 (같은 NPC는 항상 같은 자리·색)
const seeded = (str) => { let h = 2166136261; for (const c of String(str)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296; };

const state = { name: '', battery: 100, clock: 0, ended: false, friendNames: [], talked: new Set(), hintsUsed: 0, lowWarned: false, sessions: new Map(), games: new Map(), rules: { startInterest: 4, maxInterest: 10, friendsGoal: 3, hintsTotal: 3 }, friends: 0, hintsLeft: 3, hintOptions: [], talking: null, busy: false, greeted: new Set(), log: [], items: { candy: 0, jelly: 0, choco: 0 } };

// ═════════════ 간식 아이템 (간식 나눔러에게 받으면 가방에 들어감) ═════════════
const ITEMS = {
  candy: { name: '딸기 사탕', icon: '🍬', pal: { p: '#ff8fb1', r: '#e8436f', w: '#ffffff' }, rows: ['p...rrrr...p', 'pp.rrwrrr.pp', 'pprrrrrrrrpp', 'pp.rrrrrr.pp', 'p...rrrr...p'] },
  jelly: { name: '곰젤리', icon: '🧸', pal: { g: '#7bd389', k: '#1b1b1f' }, rows: ['.g....g.', 'gggggggg', 'ggkggkgg', 'gggggggg', '.gggggg.', '.gg..gg.'] },
  choco: { name: '초코바', icon: '🍫', pal: { w: '#c0392b', b: '#6b3e26', y: '#ffd166' }, rows: ['wwwwwwwwww', 'wbbbbbbbyw', 'wbbbbbbbyw', 'wwwwwwwwww'] },
};
const objJosa = (w) => { const c = String(w).trim().slice(-1).charCodeAt(0) - 0xac00; return c >= 0 && c <= 11171 && c % 28 ? '을' : '를'; };   // 받침 있으면 '을'
const itemCanvas = (key) => {   // 가방 칸에 넣을 12×12 그림
  const it = ITEMS[key], c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = c.height = 12;
  const ox = Math.floor((12 - it.rows[0].length) / 2), oy = Math.floor((12 - it.rows.length) / 2);
  it.rows.forEach((r, y) => [...r].forEach((ch, x) => { if (ch !== '.') { g.fillStyle = it.pal[ch]; g.fillRect(ox + x, oy + y, 1, 1); } }));
  return c;
};

// ═════════════ 깃발 그림 (24×16, '.'은 바탕색) — 특정 나라 국기처럼 보이지 않게 단순한 그림 ═════════════
const FLAG_ART = {
  skull: { pal: { '.': '#f4f1e8', K: '#1b1b1f' }, rows: [   // 흰 바탕에 검은 해골
    '........................',
    '.........KKKKKK.........',
    '........KKKKKKKK........',
    '.......KKKKKKKKKK.......',
    '.......KKKKKKKKKK.......',
    '.......KK..KK..KK.......',
    '.......KK..KK..KK.......',
    '.......KKKKK.KKKK.......',
    '........KKKKKKKK........',
    '.........K.K.K.K........',
    '.........KKKKKKK........',
    '........................',
    '.....KK..........KK.....',
    '.......KKK....KKK.......',
    '..........KKKK..........',
    '.......KKK....KKK.......',
  ] },
  flame: { pal: { '.': '#1b1b1f', o: '#ff7b00', r: '#e63946', y: '#ffd166' }, rows: [   // 검은 바탕에 단순한 불꽃
    '........................',
    '...........o............',
    '..........oo............',
    '..........ooo...........',
    '.........ooro...o.......',
    '........oorro..oo.......',
    '........orrroooo........',
    '.......oorryrroo........',
    '.......orryyyrro........',
    '.......orryyyyro........',
    '.......orryyyyro........',
    '........orryyrro........',
    '.........orrrro.........',
    '..........oooo..........',
    '........................',
    '........................',
  ] },
};
for (const [k, a] of Object.entries(FLAG_ART)) if (a.rows.length !== 16 || a.rows.some((r) => r.length !== 24)) console.warn('[flag] 크기 확인', k);

// ═════════════ 임시 픽셀 그림 ═════════════
function drawCharacter(scene, key, look = {}) {
  if (scene.textures.exists(key)) return;
  const g = scene.make.graphics({ x: 0, y: 0, add: false });
  const shirt = hexNum(look.shirt, 0x3d6db5), hair = hexNum(look.hair, 0x3b2a20), legs = hexNum(look.legs, 0x6d6d6d), shorts = hexNum(look.shorts, 0x2f80ed);
  g.fillStyle(legs).fillRect(10, 37, 5, 9).fillRect(17, 37, 5, 9);           // 다리
  g.fillStyle(SKIN).fillRect(4, 22, 4, 11).fillRect(24, 22, 4, 11);          // 팔
  g.fillStyle(shirt).fillRect(8, 21, 16, 11);                                // 상의
  g.fillStyle(shorts).fillRect(8, 31, 16, 6);                                // 하의
  // acc는 하나("cap") 또는 여러 개(["longhair", "flannel"]) — 여러 소품을 겹쳐 그린다
  const accs = Array.isArray(look.acc) ? look.acc : [look.acc];
  if (accs.includes('longhair')) g.fillStyle(hair).fillRect(7, 6, 18, 18);    // 긴 머리(얼굴 뒤)
  if (accs.includes('mikumask')) g.fillStyle(0x39c5bb).fillRect(1, 4, 6, 26).fillRect(25, 4, 6, 26);  // 미쿠 트윈테일(뒤)
  g.fillStyle(SKIN).fillRect(9, 4, 14, 17).fillRect(8, 6, 16, 13);           // 얼굴
  g.fillStyle(hair).fillRect(9, 3, 14, 4).fillRect(8, 5, 2, 4).fillRect(22, 5, 2, 4); // 머리카락
  g.fillStyle(INK).fillRect(12, 12, 2, 2).fillRect(18, 12, 2, 2);            // 눈
  for (const acc of accs) switch (acc) {
    case 'mohawk': g.fillStyle(hair).fillRect(14, 0, 4, 5); break;
    case 'cap': g.fillStyle(0x1f1f1f).fillRect(8, 2, 16, 4).fillRect(20, 5, 7, 2); break;
    case 'beret': g.fillStyle(0x8b1e2d).fillRect(8, 1, 15, 4).fillRect(20, 0, 3, 2); break;
    case 'headband': g.fillStyle(0xff5d8f).fillRect(8, 6, 16, 2); break;
    case 'glasses': g.fillStyle(INK).fillRect(11, 11, 4, 4).fillRect(17, 11, 4, 4).fillRect(15, 12, 2, 1); g.fillStyle(0x9fd8ff).fillRect(12, 12, 2, 2).fillRect(18, 12, 2, 2); break;
    case 'lightstick': g.fillStyle(0x444444).fillRect(27, 26, 2, 7); g.fillStyle(0xfff36b).fillRect(26, 18, 4, 8); break;
    case 'hood': g.fillStyle(shirt).fillRect(7, 2, 18, 5).fillRect(7, 2, 3, 18).fillRect(22, 2, 3, 18); break;
    case 'bag': g.fillStyle(0xd94f8a).fillRect(1, 26, 7, 8); g.fillStyle(0xffd166).fillRect(3, 28, 2, 2); break;
    case 'beanie': g.fillStyle(0x2f3542).fillRect(8, 0, 16, 7).fillRect(7, 5, 18, 2); g.fillStyle(0x57606f).fillRect(8, 5, 16, 1); break;
    case 'beard': g.fillStyle(hair).fillRect(8, 13, 16, 9).fillRect(8, 9, 2, 6).fillRect(22, 9, 2, 6).fillRect(10, 22, 12, 2); g.fillStyle(0x3a2418).fillRect(12, 15, 8, 1); break;   // 덥수룩한 수염
    case 'ponytail': g.fillStyle(hair).fillRect(22, 4, 4, 4).fillRect(24, 7, 4, 12); g.fillStyle(0xff6b9a).fillRect(23, 6, 3, 2); break;                                  // 포니테일 + 머리끈
    case 'towel': g.fillStyle(0xff5a5a).fillRect(8, 20, 16, 3).fillRect(9, 23, 3, 7).fillRect(20, 23, 3, 7); g.fillStyle(0xffffff).fillRect(9, 26, 3, 1).fillRect(20, 26, 3, 1); break; // 목에 두른 페스티벌 타월
    case 'mic': g.fillStyle(0x333333).fillRect(26, 22, 2, 8); g.fillStyle(0xb0b0b0).fillRect(25, 18, 4, 4); break;                      // 노래방 마이크
    case 'flannel': g.fillStyle(0x8b1e1e).fillRect(8, 21, 16, 11); g.fillStyle(0x2b2b2b).fillRect(8, 24, 16, 1).fillRect(8, 28, 16, 1).fillRect(12, 21, 1, 11).fillRect(19, 21, 1, 11); break; // 체크 플란넬 셔츠
    case 'mikumask': g.fillStyle(0xf4f4f4).fillRect(9, 5, 14, 15); g.fillStyle(0x39c5bb).fillRect(9, 3, 14, 4).fillRect(10, 11, 4, 3).fillRect(18, 11, 4, 3); g.fillStyle(0xff4f7b).fillRect(6, 4, 2, 2).fillRect(24, 4, 2, 2); break; // 미쿠 복면 + 머리끈
    case 'earphones': g.fillStyle(0xffffff).fillRect(7, 11, 2, 3).fillRect(23, 11, 2, 3); g.fillStyle(0xdddddd).fillRect(8, 14, 1, 8).fillRect(23, 14, 1, 8); break;
    default: break;
  }
  g.generateTexture(key, 32, 48);
  g.destroy();
}

function drawTextures(scene) {
  if (!scene.textures.exists('grass')) {
    const g = scene.make.graphics({ add: false });
    const rnd = seeded('grass');
    g.fillStyle(0x6aa84f).fillRect(0, 0, 32, 32);
    for (let i = 0; i < 26; i++) g.fillStyle(rnd() > 0.5 ? 0x5f9a46 : 0x78b65b).fillRect(Math.floor(rnd() * 31), Math.floor(rnd() * 31), 1, 2);
    g.generateTexture('grass', 32, 32);
    g.destroy();
  }
  for (const [key, it] of Object.entries(ITEMS)) {           // 날아가는 간식
    if (scene.textures.exists(`item:${key}`)) continue;
    const g = scene.make.graphics({ x: 0, y: 0, add: false });
    it.rows.forEach((r, y) => [...r].forEach((ch, x) => { if (ch !== '.') g.fillStyle(hexNum(it.pal[ch])).fillRect(x, y, 1, 1); }));
    g.generateTexture(`item:${key}`, it.rows[0].length, it.rows.length);
    g.destroy();
  }
  if (!scene.textures.exists('heartIcon')) {               // 친구가 된 NPC 머리 위
    const g = scene.make.graphics({ add: false });
    const px = ['.##.##.', '#######', '#######', '.#####.', '..###..', '...#...'];
    px.forEach((row, y) => [...row].forEach((c, x) => c === '#' && g.fillStyle(0xff4f7b).fillRect(x * 2, y * 2, 2, 2)));
    g.generateTexture('heartIcon', 14, 12);
    g.destroy();
  }
  if (!scene.textures.exists('talkIcon')) {               // 말 걸 수 있는 NPC 머리 위 아이콘
    const g = scene.make.graphics({ add: false });
    g.fillStyle(INK).fillRect(0, 0, 14, 10).fillRect(3, 10, 3, 3);
    g.fillStyle(0xffffff).fillRect(1, 1, 12, 8).fillRect(4, 9, 1, 2);
    g.fillStyle(INK).fillRect(3, 4, 2, 2).fillRect(6, 4, 2, 2).fillRect(9, 4, 2, 2);
    g.generateTexture('talkIcon', 14, 13);
    g.destroy();
  }
}

// ═════════════ 화면 배율 (정수 배율 우선) ═════════════
function fitZoom() {
  const z = Math.min(innerWidth / VIEW_W, innerHeight / VIEW_H);
  return z >= 2 ? Math.floor(z) : Math.max(1, Math.floor(z * 2) / 2);
}
// 화면을 꽉 채우는 내부 해상도: 배율은 그대로 두고, 남는 가장자리만큼 보이는 범위를 넓힌다 (테두리 상자가 생기지 않게)
function fitView() {
  const zoom = fitZoom();
  return { zoom, w: Math.ceil(innerWidth / zoom), h: Math.ceil(innerHeight / zoom) };
}

// ═════════════ 말풍선 (DOM, 월드 좌표 추적) ═════════════
class Bubbles {
  constructor(scene) { this.scene = scene; this.items = new Map(); this.root = $('#overlay'); }
  // below: 캐릭터 발밑에 띄움 (마주 보는 두 사람의 말풍선이 겹치지 않게)
  show(id, target, html, { kind = 'npc', ttl = 0, who = '', below = false } = {}) {
    let b = this.items.get(id);
    if (!b) {
      const el = document.createElement('div');
      this.root.append(el);
      b = { el, target, timer: null };
      this.items.set(id, b);
    }
    b.target = target;
    b.below = below;
    b.el.className = kind === 'hint' ? `hint${below ? ' below' : ''}` : `bubble px ${kind}${below ? ' below' : ''}`;
    b.el.innerHTML = (who ? `<span class="who">${esc(who)}</span>` : '') + html;
    b.el.classList.remove('fade');
    clearTimeout(b.timer);
    if (ttl) b.timer = setTimeout(() => this.hide(id), ttl);
    this.place(b);
    return b;
  }
  hide(id, fade = true) {
    const b = this.items.get(id);
    if (!b) return;
    clearTimeout(b.timer);
    if (!fade) { b.el.remove(); this.items.delete(id); return; }
    b.el.classList.add('fade');
    b.timer = setTimeout(() => { b.el.remove(); this.items.delete(id); }, 260);
  }
  has(id) { return this.items.has(id); }
  place(b) {
    const s = this.scene, cam = s.cameras.main, r = s.game.canvas.getBoundingClientRect();
    const k = r.width / s.scale.width;
    const t = b.target;
    const x = r.left + (t.x - cam.worldView.x) * cam.zoom * k;
    const wy = b.below ? t.y + t.displayHeight / 2 + 8 : t.y - t.displayHeight / 2 - 6;
    const y = r.top + (wy - cam.worldView.y) * cam.zoom * k;
    const off = x < r.left - 40 || x > r.right + 40 || y < r.top - 20 || y > r.bottom + 120;
    b.el.style.visibility = off ? 'hidden' : 'visible';
    b.el.style.left = `${Math.round(x)}px`;
    b.el.style.top = `${Math.round(y)}px`;
  }
  update() { for (const b of this.items.values()) this.place(b); }
}

// ═════════════ 게임 씬 ═════════════
class FestivalScene extends Phaser.Scene {
  constructor({ layout, assets, npcs }) {
    super('festival');
    this.layout = layout;
    this.assets = assets;
    this.npcData = npcs;
    this.ready = false;
  }

  preload() {
    // 교체용 그림이 지정돼 있으면 불러오고, 없으면 create()에서 임시 그림을 그린다
    const a = this.assets;
    // SVG는 파일에 적힌 크기(32×48) 그대로 래스터화한다 — 정수 좌표 사각형이라 픽셀이 번지지 않음
    const load = (key, path) => (/\.svg(\?|$)/i.test(path) ? this.load.svg(key, path) : this.load.image(key, path));
    if (a.player) load('player', a.player);
    if (a.ground) load('grass', a.ground);
    // NPC 그림은 이름 기준으로 찾는다 (assets.json의 키 = 관리자 페이지의 NPC 이름)
    for (const [name, path] of Object.entries(a.npcs || {})) if (path) load(`npc:${name}`, path);
    // 무대를 바라보는 NPC의 뒷모습 (말을 걸면 앞모습으로 돌아봄)
    for (const [name, path] of Object.entries(a.npcBack || {})) if (path) load(`npcback:${name}`, path);
    // 관객 그림: "경로" 또는 {"src": 경로, "count": 사람 수}
    (a.filler || []).forEach((f, i) => { const path = typeof f === 'string' ? f : f?.src; if (path) load(`filler:${i}`, path); });
    // 대화하지 않는 장식 관객 (헤드뱅잉 무리, 돗자리에 앉거나 누운 사람)
    for (const [name, path] of Object.entries(a.extras || {})) if (path) load(`extra:${name}`, path);
  }

  create() {
    const { world } = this.layout;
    drawTextures(this);
    this.physics.world.setBounds(0, 0, world.width, world.height);
    // 잔디는 맵 밖까지 넉넉히 깐다 — 화면이 맵보다 넓거나 카메라가 맵 아래 여백을 비춰도 빈 바탕이 보이지 않게
    this.add.tileSprite(-640, -640, world.width + 1280, world.height + 1280, 'grass').setOrigin(0).setDepth(-10);
    this.obstacles = [];
    for (const z of this.layout.zones || []) this.drawZone(z);
    // 맵 아래 경계 울타리 (그 아래는 맵 밖)
    const fence = this.add.graphics().setDepth(world.height + 10);
    fence.fillStyle(0x6b4a2e).fillRect(0, world.height - 8, world.width, 4);
    for (let x = 6; x < world.width; x += 24) fence.fillRect(x, world.height - 16, 4, 16);

    // 플레이어
    drawCharacter(this, 'player', { shirt: '#ffffff', hair: '#2b2b2b', shorts: '#2f80ed', acc: 'cap' });
    const p0 = this.layout.playerStart;
    this.player = this.physics.add.sprite(p0.x, p0.y, 'player');
    this.fitBody(this.player);
    this.player.setCollideWorldBounds(true).setPushable(false);   // 내가 조작할 때만 움직임

    // 대화 NPC (서버 목록 기준)
    this.npcs = [];
    const statics = this.physics.add.staticGroup();
    for (const n of this.npcData) {
      const spot = this.layout.npcs?.[n.id] || this.layout.npcs?.[n.name] || this.freeSpot(n.name);   // ID 우선
      // 그림·자리는 NPC ID로 먼저 찾고(이름을 바꿔도 유지), 없으면 이름으로 찾는다
      const key = this.textures.exists(`npc:${n.id}`) ? `npc:${n.id}` : `npc:${n.name}`;
      drawCharacter(this, key, spot);
      const back = this.textures.exists(`npcback:${n.id}`) ? `npcback:${n.id}` : `npcback:${n.name}`;
      const s = statics.create(spot.x, spot.y, this.textures.exists(back) ? back : key);
      if (this.textures.exists(back)) { s.frontKey = key; s.backKey = back; }
      this.fitBody(s, true);
      s.npc = n;
      s.greet = { inRange: false, at: -Infinity };
      if (spot.anim === 'headbang') {
        // 말하는 중에도 계속 헤드뱅잉 (몸만 기울이고 충돌 범위·말풍선 위치는 그대로)
        this.tweens.add({ targets: s, angle: { from: -10, to: 10 }, duration: 170, yoyo: true, repeat: -1, ease: 'Sine.inOut' });
      } else if (spot.anim === 'bounce') {
        this.tweens.add({ targets: s, scaleY: { from: 1, to: 0.94 }, duration: 260, yoyo: true, repeat: -1 });
      }
      s.icon = this.add.image(s.x, s.y - s.displayHeight / 2 - 9, 'talkIcon').setDepth(9000);
      this.tweens.add({ targets: s.icon, y: s.icon.y - 3, duration: 600, yoyo: true, repeat: -1, ease: 'Sine.inOut' });
      this.npcs.push(s);
    }

    // 공간 채우기용 관객
    this.fillers = this.physics.add.group();
    const rnd = seeded('filler');
    const fillerImgs = (this.assets.filler || []).flatMap((f, i) => Array(typeof f === 'object' && f ? Math.max(0, f.count ?? 1) : 1).fill(`filler:${i}`)).filter((k) => this.textures.exists(k));
    const palette = ['#e74c3c', '#3498db', '#9b59b6', '#1abc9c', '#f39c12', '#34495e', '#e67e22', '#16a085', '#c0392b', '#7f8c8d'];
    for (let i = 0; i < (this.layout.filler?.count ?? 20); i++) {
      let key;
      if (fillerImgs.length) key = fillerImgs[i % fillerImgs.length];
      else { key = `filler-look:${i % 10}`; drawCharacter(this, key, { shirt: palette[i % 10], hair: rnd() > 0.5 ? '#3b2a20' : '#1b1b1b', shorts: rnd() > 0.5 ? '#2f80ed' : '#555555' }); }
      const pos = this.freeSpot(`f${i}`);
      const f = this.fillers.create(pos.x, pos.y, key);
      this.fitBody(f);
      f.setCollideWorldBounds(true);
      f.nextMove = 0;
    }

    this.placeExtras(statics);

    // 충돌
    this.physics.add.collider(this.player, statics);
    this.physics.add.collider(this.player, this.obstacles);
    this.physics.add.collider(this.fillers, statics);
    this.physics.add.collider(this.fillers, this.obstacles);
    // 관객이 나와 부딪히면 멈췄다가 다른 방향으로 걸어감
    this.physics.add.collider(this.player, this.fillers, (_, f) => { f.setVelocity(0, 0); f.nextMove = this.time.now + 400 + Math.random() * 800; });

    // 카메라
    const cam = this.cameras.main;
    // 아래쪽 여유: 대화 중 입력창에 말풍선이 가리지 않도록 카메라를 위로 올릴 공간
    this.camBounds = [0, 0, world.width, world.height + 140];
    cam.setBounds(...this.camBounds);
    cam.startFollow(this.player, true, 0.15, 0.15);
    cam.setRoundPixels(true);

    // 입력 — 입력창에서 스페이스·방향키를 쓸 수 있도록 키 가로채기는 끈다
    this.keys = this.input.keyboard.addKeys('W,A,S,D,UP,DOWN,LEFT,RIGHT,SPACE,ESC,L', false);
    this.input.keyboard.clearCaptures();
    this.input.keyboard.on('keydown-SPACE', () => this.tryTalk());
    this.input.keyboard.on('keydown-L', () => toggleLog());

    this.bubbles = new Bubbles(this);
    this.nextAmbient = 0;
    this.events.on('postupdate', () => this.bubbles.update());
  }

  fitBody(s, isStatic = false) {
    // 발밑만 부딪히게 (탑다운)
    const w = s.displayWidth, h = s.displayHeight;
    s.body.setSize(Math.round(w * 0.6), Math.round(h * 0.22));
    s.body.setOffset(Math.round(w * 0.2), Math.round(h * 0.76));
    if (isStatic) s.body.updateFromGameObject?.();
    s.setDepth(s.y);
  }

  freeSpot(seedKey) {
    // 구역과 겹치지 않는 빈자리를 이름 기준으로 고정해서 고른다
    const { world, zones = [] } = this.layout;
    const rnd = seeded(seedKey);
    for (let i = 0; i < 60; i++) {
      const x = 80 + rnd() * (world.width - 160), y = 220 + rnd() * (world.height - 300);
      const hit = zones.some((z) => x > z.x - 30 && x < z.x + z.w + 30 && y > z.y - 30 && y < z.y + z.h + 50);
      const start = this.layout.playerStart;
      const nearStart = Math.hypot(x - start.x, y - start.y) < 90;
      const nearNpc = Object.values(this.layout.npcs || {}).some((n) => Math.hypot(x - n.x, y - n.y) < 60);
      if (!hit && !nearStart && !nearNpc) return { x: Math.round(x), y: Math.round(y) };
    }
    return { x: world.width / 2, y: world.height / 2 };
  }

  placeExtras(statics) {
    // 대화하지 않는 장식 관객: 헤드뱅잉 무리 · 돗자리에 앉거나 누운 사람 (layout.json의 extras)
    for (const e of this.layout.extras || []) {
      const key = `extra:${e.img}`;
      if (!this.textures.exists(key)) continue;
      const s = statics.create(e.x, e.y, key);
      if (e.pose === 'lie') {
        s.setAngle(e.flip ? 90 : -90);                       // 90° 단위라 픽셀이 번지지 않음
        s.body.setSize(40, 14).setOffset(-4, 17);                // 누운 몸 가운데에 맞춘 충돌 범위
        s.body.updateFromGameObject?.();
        s.setDepth(e.y - 10);
      } else this.fitBody(s, true);
      if (e.flip && e.pose !== 'lie') s.setFlipX(true);
      if (e.anim === 'headbang') {
        this.tweens.add({ targets: s, angle: { from: -10, to: 10 }, duration: 170 + (e.x % 3) * 10, yoyo: true, repeat: -1, ease: 'Sine.inOut', delay: (e.x * 7) % 120 });
      }
      if ((Array.isArray(e.flag) && e.flag.length) || FLAG_ART[e.flag]) this.addFlag(s, e);
    }
  }

  addFlag(s, e) {
    // 손에 든 깃발: 깃대 + 펄럭이는 천. flag가 "skull"·"flame"이면 FLAG_ART 그림, 색 배열이면 위에서부터 줄무늬
    const art = typeof e.flag === 'string' ? FLAG_ART[e.flag] : null;
    const key = `flag:${art ? e.flag : e.flag.join('-')}`;
    if (!this.textures.exists(key)) {
      const g = this.make.graphics({ x: 0, y: 0, add: false }), w = 24, h = 16;
      g.fillStyle(0x1b1b1f).fillRect(0, 0, w + 2, h + 2);
      if (art) art.rows.forEach((r, y) => [...r].forEach((ch, x) => g.fillStyle(hexNum(art.pal[ch])).fillRect(1 + x, 1 + y, 1, 1)));
      else {
        const band = Math.ceil(h / e.flag.length);
        e.flag.forEach((c, i) => g.fillStyle(hexNum(c)).fillRect(1, 1 + i * band, w, Math.min(band, h - i * band)));
      }
      g.generateTexture(key, w + 2, h + 2);
      g.destroy();
    }
    const dir = e.flip ? -1 : 1, px = Math.round(s.x + dir * 11), top = s.y - 58;
    this.add.rectangle(px, top + 32, 2, 64, 0x6b4a2e).setDepth(s.depth + 1);               // 깃대 (손에서 머리 위로)
    this.add.rectangle(px, top, 4, 3, 0xd9b26a).setDepth(s.depth + 1);                     // 깃대 끝 장식
    const cloth = this.add.image(px + dir, top + 2, key).setOrigin(e.flip ? 1 : 0, 0).setDepth(s.depth + 2);
    this.tweens.add({ targets: cloth, scaleX: { from: 1, to: 0.82 }, scaleY: { from: 1, to: 0.92 }, duration: 420, yoyo: true, repeat: -1, ease: 'Sine.inOut', delay: (e.x * 5) % 300 });
  }

  drawZone(z) {
    const g = this.add.graphics().setDepth(z.type === 'mat' || z.type === 'rest' ? -5 : -4);   // 캐릭터가 항상 위에 보이도록
    // 장소 이름은 무대(stage)만 보여 준다. 다른 구역도 보이게 하려면 layout에서 showLabel: true
    const label = (t, x, y, color = '#ffffff') => (z.type !== 'stage' && !z.showLabel) ? null :
      this.add.text(x, y, t, { fontFamily: 'DungGeunMo, monospace', fontSize: '16px', color, stroke: '#1b1b1f', strokeThickness: 4 }).setOrigin(0.5).setDepth(9500);
    const block = (x = z.x, y = z.y, w = z.w, h = z.h) => {
      const r = this.add.rectangle(x + w / 2, y + h / 2, w, h).setVisible(false);
      this.physics.add.existing(r, true);
      this.obstacles.push(r);
    };
    if (z.type === 'stage') {
      const up = z.facing === 'up';                                                       // 맵 아래쪽 무대는 객석(위)을 바라본다
      g.fillStyle(0x3a3a44).fillRect(z.x, z.y, z.w, z.h);
      g.fillStyle(0x24242b).fillRect(z.x, up ? z.y : z.y + z.h - 14, z.w, 14);
      g.fillStyle(0x4a4a56).fillRect(z.x, up ? z.y + 14 : z.y + z.h - 18, z.w, 4);       // 무대 앞 모서리
      if (z.truss !== false) this.drawTruss(g, z);
      else for (let x = z.x + 70; x < z.x + z.w - 70; x += 60) g.fillStyle(x % 120 ? 0xffd166 : 0xff6b9a).fillRect(x, z.y + 12, 10, 6);
      if (z.speakers !== false) {
        const sw = z.speakerW ?? Math.min(64, Math.round(z.w * 0.08)), gap = 6, sy = up ? z.y : z.y + 10, sh = z.h - 10;
        this.drawSpeakers(g, z.x - sw - gap, sy, sw, sh);
        this.drawSpeakers(g, z.x + z.w + gap, sy, sw, sh);
        block(z.x - sw - gap, sy, sw, sh);
        block(z.x + z.w + gap, sy, sw, sh);
      }
      label(z.label, z.x + z.w / 2, z.y + z.h / 2 + (up ? 6 : -6), '#ffd166');
      block();
    } else if (z.type === 'pit') {
      // 깃발 & 슬램존: 밟혀서 흙이 드러난 타원 바닥 (막지 않음). 픽셀 느낌으로 4px 줄 단위로 그린다
      const cx = z.x + z.w / 2, cy = z.y + z.h / 2, rx = z.w / 2, ry = z.h / 2, step = 4;
      const ring = (r, color) => {
        g.fillStyle(color);
        for (let yy = -ry * r; yy < ry * r; yy += step) {
          const hw = Math.round((rx * r * Math.sqrt(Math.max(0, 1 - (yy / (ry * r)) ** 2))) / step) * step;
          if (hw > 0) g.fillRect(Math.round(cx - hw), Math.round(cy + yy), hw * 2, step);
        }
      };
      ring(1, 0x7d8f45);       // 눌린 잔디
      ring(0.86, 0x9a8656);    // 흙
      ring(0.6, 0xa8946a);
      const rnd = seeded(z.label);
      g.fillStyle(0x7f6c45);
      for (let i = 0; i < 40; i++) { const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * 0.8; g.fillRect(Math.round(cx + Math.cos(a) * rx * d), Math.round(cy + Math.sin(a) * ry * d), 3, 2); }
      label(z.label, cx, z.y - 12, '#ffffff');
    } else if (z.type === 'truck') {
      this.drawTruck(g, z);
      label(z.label, z.x + z.w / 2, z.y - 12, '#ffffff');
      block(z.x, z.y + 6, z.w, z.h - 6);
    } else if (z.type === 'booth') {
      g.fillStyle(0xf4f1e8).fillRect(z.x, z.y + 18, z.w, z.h - 18);
      for (let x = z.x; x < z.x + z.w; x += 20) g.fillStyle((x - z.x) % 40 ? 0xffffff : 0xe74c3c).fillRect(x, z.y, 20, 20);
      g.fillStyle(0x2b2b2b).fillRect(z.x + 20, z.y + z.h - 6, 24, 6).fillRect(z.x + z.w - 44, z.y + z.h - 6, 24, 6);
      label(z.label, z.x + z.w / 2, z.y + z.h / 2 + 10, '#ffffff');
      block();
    } else if (z.type === 'mat') {
      // 돗자리는 layout의 mats 목록대로(서로 겹치지 않게) 그린다. 없으면 구역 안에 격자로 나눠 깐다
      const colors = [0xff8fab, 0x8ecae6, 0xffd166, 0xb5e48c, 0xcdb4db, 0xffb563];
      const mats = z.mats || Array.from({ length: 6 }, (_, i) => ({ x: z.x + (i % 3) * (z.w / 3) + 10, y: z.y + Math.floor(i / 3) * (z.h / 2) + 14, w: z.w / 3 - 20, h: z.h / 2 - 28 }));
      mats.forEach((m, i) => this.drawMat(g, m, hexNum(m.color, colors[i % colors.length])));
      label(z.label, z.x + z.w / 2, z.y - 12, '#ffffff');
    } else if (z.type === 'rest') {
      g.fillStyle(0x8d6e4f);
      for (let i = 0; i < 4; i++) g.fillRect(z.x + 20 + i * 90, z.y + 40, 60, 10).fillRect(z.x + 20 + i * 90, z.y + 120, 60, 10);
      label(z.label, z.x + z.w / 2, z.y - 12, '#ffffff');
    }
  }

  drawMat(g, m, color) {
    const c = Phaser.Display.Color.IntegerToColor(color);
    const dark = Phaser.Display.Color.GetColor(c.red * 0.78, c.green * 0.78, c.blue * 0.78);
    const light = Phaser.Display.Color.GetColor(Math.min(255, c.red + 40), Math.min(255, c.green + 40), Math.min(255, c.blue + 40));
    const x = Math.round(m.x), y = Math.round(m.y), w = Math.round(m.w), h = Math.round(m.h);
    g.fillStyle(0x000000, 0.12).fillRect(x + 3, y + 3, w, h);                       // 잔디에 살짝 눌린 자국
    g.fillStyle(color).fillRect(x, y, w, h);
    g.fillStyle(light);
    for (let sx = x + 6; sx < x + w - 4; sx += 12) g.fillRect(sx, y + 2, 4, h - 4);  // 세로 줄무늬
    g.fillStyle(dark).fillRect(x, y, w, 2).fillRect(x, y + h - 2, w, 2).fillRect(x, y, 2, h).fillRect(x + w - 2, y, 2, h);
  }

  drawTruss(g, z) {
    // 무대 양옆 기둥 + 위쪽 가로대 (은색 트러스, 격자 무늬). 카메라가 맵 맨 위(y<20)는 못 비추므로 무대 안쪽에 그린다
    // 아래쪽 무대(facing up)는 객석이 위라서 가로대를 무대 뒤쪽(아래)에, 기둥은 앞 모서리부터 그린다
    const up = z.facing === 'up', metal = 0xc9ced8, shade = 0x7d8492, t = 12;
    const top = up ? z.y + 18 : z.y + 2, bottom = up ? z.y + z.h - 2 : z.y + z.h - 18, barY = up ? bottom - t : top;
    const lattice = (x, y, w, h, vertical) => {
      g.fillStyle(metal).fillRect(x, y, w, h);
      g.fillStyle(shade);
      if (vertical) for (let yy = y + 3; yy < y + h - 3; yy += 8) g.fillRect(x + 2, yy, w - 4, 2).fillRect(x + (yy % 16 ? 3 : w - 5), yy + 2, 2, 4);
      else for (let xx = x + 3; xx < x + w - 3; xx += 8) g.fillRect(xx, y + 2, 2, h - 4).fillRect(xx + 2, y + (xx % 16 ? 3 : h - 5), 4, 2);
    };
    lattice(z.x + 4, top, t, bottom - top, true);
    lattice(z.x + z.w - 4 - t, top, t, bottom - top, true);
    lattice(z.x + 4, barY, z.w - 8, t, false);
    // 가로대에 매단 조명 (객석 쪽을 비춤)
    for (let x = z.x + 40; x < z.x + z.w - 40; x += 60) {
      const ly = up ? barY - 7 : barY + t;
      g.fillStyle(0x1b1b20).fillRect(x, ly, 10, 7);
      g.fillStyle(x % 120 ? 0xffd166 : 0xff6b9a).fillRect(x + 2, up ? ly - 3 : ly + 7, 6, 3);
    }
  }

  drawSpeakers(g, x, y, w, h) {
    // 스피커 캐비닛을 위아래로 쌓는다 (검은 통 + 회색 울림판)
    const n = Math.max(2, Math.floor(h / 44)), ch = Math.floor(h / n);
    for (let i = 0; i < n; i++) {
      const cy = y + i * ch;
      g.fillStyle(0x15151a).fillRect(x, cy, w, ch - 3);
      g.fillStyle(0x2c2c34).fillRect(x + 3, cy + 3, w - 6, ch - 9);
      const r = Math.min(w, ch) / 2 - 7, cx = x + w / 2, cyc = cy + (ch - 3) / 2;
      g.fillStyle(0x5a5a66).fillRect(cx - r, cyc - r + 2, r * 2, r * 2 - 4).fillRect(cx - r + 2, cyc - r, r * 2 - 4, r * 2);
      g.fillStyle(0x1b1b20).fillRect(cx - r / 2, cyc - r / 2, r, r);
    }
  }

  drawTruck(g, z) {
    // 푸드트럭: 짐칸(창문·차양·메뉴판) + 운전석 + 바퀴
    const x = z.x, y = z.y + 16, bw = Math.round(z.w * 0.74), bh = z.h - 34;
    const body = hexNum(z.color, 0xffc94d), ink = 0x1b1b1f;
    const bc = Phaser.Display.Color.IntegerToColor(body), bodyDark = Phaser.Display.Color.GetColor(bc.red * 0.85, bc.green * 0.82, bc.blue * 0.8);
    g.fillStyle(ink).fillRect(x - 2, y - 2, bw + 4, bh + 4);                          // 짐칸 외곽선
    g.fillStyle(body).fillRect(x, y, bw, bh);
    g.fillStyle(bodyDark).fillRect(x, y + bh - 10, bw, 10);
    // 서빙 창 + 카운터
    const wx = x + 12, wy = y + 14, ww = bw - 24, wh = Math.round(bh * 0.42);
    g.fillStyle(0x4a3326).fillRect(wx, wy, ww, wh);
    g.fillStyle(0x6b4a37).fillRect(wx, wy + wh - 6, ww, 6);
    g.fillStyle(0xe8e8e8).fillRect(wx - 4, wy + wh, ww + 8, 5);
    // 카운터 위 음식 (버거 · 음료 · 핫도그)
    g.fillStyle(0xd98b3a).fillRect(wx + 8, wy + wh - 8, 10, 4); g.fillStyle(0x6bbf59).fillRect(wx + 8, wy + wh - 5, 10, 1);
    g.fillStyle(0xff6b6b).fillRect(wx + 26, wy + wh - 11, 6, 9); g.fillStyle(0xffffff).fillRect(wx + 28, wy + wh - 13, 1, 3);
    g.fillStyle(0xf2c06b).fillRect(wx + 40, wy + wh - 6, 14, 4); g.fillStyle(0xc0392b).fillRect(wx + 42, wy + wh - 5, 10, 2);
    // 줄무늬 차양 (빨강·흰색) + 물결 끝단
    for (let i = 0, sx = wx - 6; sx < wx + ww + 6; sx += 10, i++) {
      g.fillStyle(i % 2 ? 0xffffff : 0xe74c3c).fillRect(sx, wy - 12, Math.min(10, wx + ww + 6 - sx), 10);
      g.fillRect(sx + 2, wy - 2, Math.min(6, wx + ww + 6 - sx - 2), 3);
    }
    // 지붕 메뉴판
    g.fillStyle(ink).fillRect(x + bw / 2 - 30, y - 16, 60, 14);
    g.fillStyle(0xfffbea).fillRect(x + bw / 2 - 28, y - 14, 56, 10);
    g.fillStyle(0xe74c3c).fillRect(x + bw / 2 - 22, y - 11, 6, 4).fillRect(x + bw / 2 - 12, y - 11, 18, 4);
    g.fillStyle(0x2f80ed).fillRect(x + bw / 2 + 10, y - 11, 12, 4);
    // 운전석
    const cx = x + bw, cw = z.w - bw - 2, cy = y + 16, chh = bh - 16;
    g.fillStyle(ink).fillRect(cx, cy - 2, cw + 2, chh + 4);
    g.fillStyle(body).fillRect(cx, cy, cw, chh);
    g.fillStyle(0x9fd8ff).fillRect(cx + 6, cy + 6, cw - 12, Math.round(chh * 0.36));
    g.fillStyle(0xd6f0ff).fillRect(cx + 8, cy + 8, 4, 6);
    g.fillStyle(bodyDark).fillRect(cx, cy + chh - 10, cw, 10);
    g.fillStyle(0xfff3a3).fillRect(cx + cw - 6, cy + chh - 18, 6, 5);                  // 헤드라이트
    // 바퀴
    const wheel = (wxp) => { g.fillStyle(ink).fillRect(wxp, y + bh - 4, 22, 14).fillRect(wxp + 2, y + bh - 6, 18, 18); g.fillStyle(0x9a9aa3).fillRect(wxp + 7, y + bh + 1, 8, 6); };
    wheel(x + 18); wheel(x + bw - 44); wheel(cx + cw / 2 - 11);
  }

  nearestNpc(range) {
    let best = null, bd = range;
    for (const s of this.npcs) {
      if (s.done) continue;
      const d = Phaser.Math.Distance.Between(this.player.x, this.player.y, s.x, s.y);
      if (d < bd) { bd = d; best = s; }
    }
    return best;
  }

  tryTalk() {
    if (!this.ready || state.talking) return;
    const s = this.nearestNpc(TALK_RANGE);
    if (s) startTalk(this, s);
  }

  update(time, delta) {
    if (!this.ready) return;
    tickDay(this, delta / 1000);
    if (!this.ready) return;
    const k = this.keys, p = this.player;
    // 이동
    let vx = 0, vy = 0;
    if (!state.talking) {
      if (k.LEFT.isDown || k.A.isDown) vx -= 1;
      if (k.RIGHT.isDown || k.D.isDown) vx += 1;
      if (k.UP.isDown || k.W.isDown) vy -= 1;
      if (k.DOWN.isDown || k.S.isDown) vy += 1;
      if (!vx && !vy && touch.active) { vx = touch.x; vy = touch.y; }   // 터치 패드
    }
    const len = Math.hypot(vx, vy);
    const sp = len ? (SPEED * Math.min(1, len)) / len : 0;               // 키보드는 항상 최고 속도, 패드는 기울인 만큼
    p.setVelocity(vx * sp, vy * sp);
    if (vx) p.setFlipX(vx < 0);
    p.setAngle(vx || vy ? Math.sin(time / 70) * 4 : 0);
    p.setDepth(p.y);

    // 다른 관객 배회
    for (const f of this.fillers.getChildren()) {
      if (time > f.nextMove) {
        const move = Math.random() < 0.55;
        const a = Math.random() * Math.PI * 2;
        f.setVelocity(move ? Math.cos(a) * 30 : 0, move ? Math.sin(a) * 30 : 0);
        if (move) f.setFlipX(Math.cos(a) < 0);
        f.nextMove = time + 1200 + Math.random() * 2800;
      }
      f.setAngle(f.body.velocity.lengthSq() > 1 ? Math.sin(time / 90 + f.x) * 3 : 0);
      f.setDepth(f.y);
    }

    // 말 걸기 안내
    const near = state.talking ? null : this.nearestNpc(TALK_RANGE);
    if (near) this.bubbles.show('hint', near, touch.on ? `${esc(near.npc.name)} · <b>말 걸기</b>` : `${esc(near.npc.name)} · <b>Space</b> 말 걸기`, { kind: 'hint', below: true });   // NPC 머리 위 말풍선과 겹치지 않게 발밑에
    else if (this.bubbles.has('hint')) this.bubbles.hide('hint', false);
    if (touch.on && Boolean(near) !== this.actNear) { this.actNear = Boolean(near); $('#actBtn').classList.toggle('near', this.actNear); }

    // 먼저 말 거는 NPC — 가까이 올 때마다 말을 걸고(같은 NPC는 12초에 한 번), 멀어지면 말풍선을 내린다
    for (const s of this.npcs) {
      const n = s.npc;
      if (!n.initiates || !n.greeting || s.done || state.talking?.npc.id === n.id) continue;
      const d = Phaser.Math.Distance.Between(p.x, p.y, s.x, s.y);
      if (!s.greet.inRange && d < INITIATE_RANGE && !state.talking) {
        s.greet.inRange = true;
        if (time - s.greet.at > 12000) {
          s.greet.at = time;
          this.bubbles.show(`npc:${n.id}`, s, esc(n.greeting), { who: n.name, below: npcBelow(this, s) });
        }
      } else if (s.greet.inRange && d > INITIATE_RANGE + 40) {
        s.greet.inRange = false;
        this.bubbles.hide(`npc:${n.id}`);
      }
    }

    // 관객 혼잣말 (AI 사용 안 함)
    if (time > this.nextAmbient) {
      this.nextAmbient = time + 2200 + Math.random() * 2500;
      const view = this.cameras.main.worldView;
      // 대화 중에는 대화하는 두 사람 근처 관객은 조용히 (말풍선 겹침 방지)
      const quiet = (f) => state.talking && Phaser.Math.Distance.Between(f.x, f.y, this.player.x, this.player.y) < 260;
      const visible = this.fillers.getChildren().filter((f) => view.contains(f.x, f.y) && !quiet(f));
      const lines = this.layout.ambientLines || [];
      if (visible.length && lines.length) {
        const f = visible[Math.floor(Math.random() * visible.length)];
        this.bubbles.show(`amb:${this.fillers.getChildren().indexOf(f)}`, f, esc(lines[Math.floor(Math.random() * lines.length)]), { kind: 'ambient', ttl: 2600 });
      }
    }
  }
}

// ═════════════ 대화 ═════════════
const ui = {
  talk: $('#talk'), with: $('#talkWith'), form: $('#talkForm'), input: $('#talkInput'), send: $('#sendBtn'), note: $('#talkNote'),
  log: $('#log'), logList: $('#logList'),
  hintBtn: $('#hintBtn'), hintLeft: $('#hintLeft'), hintBox: $('#hintBox'),
  gauge: $('#gaugeBox'), bar: $('#gaugeBar'), num: $('#gaugeNum'), delta: $('#gaugeDelta'), why: $('#gaugeWhy'), toast: $('#toast'),
};

// ═════════════ 흥미 게이지 ═════════════
function renderGauge(game, delta = null, reason = '') {
  if (!game) { ui.gauge.hidden = true; return; }
  const max = state.rules.maxInterest;
  const r = game.interest / max;
  ui.gauge.hidden = false;
  ui.bar.className = `bar ${r <= 0.3 ? 'low' : r < 0.6 ? 'mid' : ''}`;
  ui.bar.innerHTML = Array.from({ length: max }, (_, i) => `<i class="${i < game.interest ? 'on' : ''}"></i>`).join('');
  ui.num.textContent = `${game.interest}/${max}`;
  if (delta !== null) {
    ui.delta.textContent = delta > 0 ? `+${delta}` : delta < 0 ? `${delta}` : '±0';
    ui.delta.className = `delta show ${delta > 0 ? 'up' : delta < 0 ? 'down' : ''}`;
    clearTimeout(renderGauge.t);
    renderGauge.t = setTimeout(() => ui.delta.classList.remove('show'), 2200);
  }
  ui.why.textContent = reason ? `💭 ${reason}` : '';
}

// ═════════════ 힌트 (한 판에 모든 NPC 합쳐서 정해진 횟수) ═════════════
function renderHints() {
  ui.hintLeft.textContent = state.hintsLeft;
  $('#hudHints').textContent = state.hintsLeft;
  ui.hintBtn.classList.toggle('empty', state.hintsLeft <= 0);
}
function clearHintChips() {
  state.hintOptions = [];
  ui.hintBox.innerHTML = '';
  ui.hintBox.hidden = true;
  fitTalkCamera();
}

// 대화창 높이만큼 카메라를 위로 올려서, 대화하는 두 사람이 화면 위쪽 빈 곳에 오게 한다
function fitTalkCamera() {
  const t = state.talking;
  if (!t) return;
  const scene = t.scene, cam = scene.cameras.main;
  const r = scene.game.canvas.getBoundingClientRect();
  const k = (r.height / scene.scale.height) * cam.zoom;          // 월드 1px이 화면에서 몇 px인지
  const barTop = ui.talk.getBoundingClientRect().top;
  const hud = $('#hud');
  const top = Math.max(r.top, 0, hud.hidden ? 0 : hud.getBoundingClientRect().bottom);   // 왼쪽 위 상태창 아래부터 (폰에서는 상태창이 화면 폭을 거의 다 쓴다)
  const freeH = Math.max(80, barTop - top);                       // 상태창과 입력창 사이 보이는 높이(화면 px)
  const centerShift = (r.top + r.height / 2) - (top + freeH / 2);
  // 세로로 긴 폰 화면은 맵 높이와 화면 높이가 비슷해 카메라가 맵 경계에 막힌다 → 대화 중에는 맵 밖(잔디)까지 움직일 수 있게
  const [bx, by, bw, bh] = scene.camBounds;
  cam.setBounds(bx, by - 640, bw, bh + 1280);
  cam.setFollowOffset(0, -Math.round(centerShift / k));
}
async function useHint() {
  const t = state.talking;
  if (!t || state.busy || ui.hintBtn.disabled) return;
  if (state.hintsLeft <= 0) { note('힌트를 모두 사용했어요.'); return; }
  ui.hintBtn.disabled = true;
  ui.hintLeft.textContent = '…';   // 생각 중 표시 (버튼 안 요소는 그대로 둔다)
  note('');
  try {
    const sessionId = await ensureSession(t.npc);
    const r = await getJson('/api/hint', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId }) });
    if (state.talking?.npc.id !== t.npc.id) return;
    state.hintsLeft -= 1;
    state.hintsUsed += 1;
    state.hintOptions = r.options || [];
    ui.hintBox.innerHTML = state.hintOptions.length
      ? state.hintOptions.map((o, i) => `<button type="button" class="chip" data-i="${i}">${esc(o)}</button>`).join('')
      : `<span class="tip">💡 ${esc(r.tip || '')}</span>`;
    ui.hintBox.hidden = false;
    fitTalkCamera();
    ui.hintBox.querySelectorAll('.chip').forEach((b) => b.addEventListener('click', () => {
      ui.input.value = state.hintOptions[Number(b.dataset.i)];
      ui.input.focus();
    }));
  } catch (e) {
    note(e.code === 'no_hints' ? '힌트를 모두 사용했어요.' : e.message);
  } finally {
    renderHints();
    ui.hintBtn.disabled = false;
  }
}

// ═════════════ 시간 흐름 · 소셜 배터리 · 엔딩 ═════════════
const toMin = (hhmm) => { const [h, m] = String(hhmm || '00:00').split(':').map(Number); return h * 60 + m; };
const fmtClock = (min) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(Math.floor(min % 60)).padStart(2, '0')}`;

function startDay() {
  const R = state.rules;
  state.battery = R.batteryMax;
  state.clock = toMin(R.dayStart);
  state.dayEnd = toMin(R.dayEnd);
  state.rate = (state.dayEnd - state.clock) / (R.realMinutes * 60);   // 실제 1초에 흐르는 게임 속 분
  state.lastHour = Math.floor(state.clock / 60);
  renderBattery();
  renderBag();
  $('#hudClock').textContent = fmtClock(state.clock);
}

function renderBattery() {
  const max = state.rules.batteryMax, r = state.battery / max;
  const cells = 10, on = Math.ceil(r * cells);
  $('#hudBattCells').innerHTML = Array.from({ length: cells }, (_, i) => `<i class="${i < on ? 'on' : ''}"></i>`).join('');
  $('#hudBattNum').textContent = Math.round(state.battery);
  $('#hudBatt').className = `batt${r <= 0.2 ? ' crit' : r <= 0.45 ? ' low' : ''}`;
}

function changeBattery(delta) {
  if (state.ended || !delta) return;
  state.battery = Math.max(0, Math.min(state.rules.batteryMax, state.battery + delta));
  renderBattery();
  if (state.battery <= state.rules.batteryMax * 0.2 && !state.lowWarned && state.battery > 0) {
    state.lowWarned = true;
    toast('🔋 기운이 얼마 안 남았어요. 휴식존에서 쉬어 가세요');
  }
  if (state.battery > state.rules.batteryMax * 0.4) state.lowWarned = false;
  if (state.battery <= 0) endGame('battery');
}

function inRestZone(scene) {
  const p = scene.player;
  return (scene.layout.zones || []).some((z) => z.type === 'rest' && p.x > z.x && p.x < z.x + z.w && p.y > z.y && p.y < z.y + z.h);
}

function tickDay(scene, dt) {
  if (state.ended || !state.rate) return;
  // 시간
  state.clock += state.rate * dt;
  $('#hudClock').textContent = fmtClock(state.clock);
  const hour = Math.floor(state.clock / 60);
  if (hour !== state.lastHour) {
    state.lastHour = hour;
    const left = Math.round((state.dayEnd - hour * 60) / 60);
    toast(left === 1 ? `🕑 ${fmtClock(hour * 60)} — 1시간 뒤 헤드라이너가 시작해요!` : `🕑 ${fmtClock(hour * 60)} — 다음 무대가 시작됐어요`);
  }
  if (state.clock >= state.dayEnd) { endGame('time'); return; }
  // 휴식존 회복
  const resting = !state.talking && inRestZone(scene) && state.battery < state.rules.batteryMax;
  $('#hudRest').hidden = !resting;
  if (resting) {
    state.battery = Math.min(state.rules.batteryMax, state.battery + state.rules.batteryRest * dt);
    renderBattery();
  }
}

const ENDINGS = {
  battery: ['🪫', '방전', '사람을 너무 많이 만났더니 기운이 다 빠졌어요. 헤드라이너를 못 보고 일찍 집에 갑니다…'],
  hidden: ['🍻', '뒤풀이 초대 (히든 엔딩)', '헤드라이너 떼창까지 함께한 친구들이 끝나고 뒤풀이에 초대했어요! 오늘 처음 혼자 온 게 맞나요?'],
  goal: ['🎤', '친구들과 떼창', '오늘 사귄 친구들과 헤드라이너 앞에서 목이 터져라 떼창했어요. 혼자 왔지만 혼자가 아니었던 하루!'],
  some: ['🙂', '무난한 하루', '몇 명과는 꽤 통했어요. 다음엔 조금 더 용기를 내 볼까요?'],
  alone: ['🎧', '혼자 본 헤드라이너', '그래도 음악은 좋았어요. 다음엔 먼저 말을 걸어 보는 건 어때요?'],
};

function endGame(kind) {
  if (state.ended) return;
  state.ended = true;
  const scene = state.talking?.scene || window.__festivalScene;
  if (state.talking) endTalk();
  if (scene) { scene.ready = false; scene.player.setVelocity(0, 0); }
  const goal = state.rules.friendsGoal;
  const key = kind === 'battery' ? 'battery' : state.friends >= goal + 2 ? 'hidden' : state.friends >= goal ? 'goal' : state.friends > 0 ? 'some' : 'alone';
  const [icon, title, desc] = ENDINGS[key];
  $('#endIcon').textContent = icon;
  $('#endTitle').textContent = title;
  $('#endDesc').textContent = desc;
  $('#endStat').innerHTML = [
    `🕑 ${fmtClock(Math.min(state.clock, state.dayEnd))} · 🔋 ${Math.round(state.battery)} · 💡 힌트 ${state.hintsUsed}번`,
    `말을 건 사람 ${state.talked.size}명 · 친구 ${state.friends}명`,
    state.friendNames.length ? `🤝 ${state.friendNames.map(esc).join(', ')}` : '',
  ].filter(Boolean).join('<br>');
  $('#ending').hidden = false;
  $('#againBtn').focus();
}
$('#againBtn').addEventListener('click', () => location.reload());

// ═════════════ 가방 (간식) ═════════════
function renderBag(popKey) {
  const bag = $('#hudBag');
  if (!bag.querySelector('.slot')) {
    for (const key of Object.keys(ITEMS)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'slot empty';
      b.dataset.item = key;
      b.append(itemCanvas(key), Object.assign(document.createElement('span'), { className: 'n' }));
      b.addEventListener('click', () => { eatItem(key); b.blur(); });   // 포커스가 남으면 Space가 버튼을 또 누름
      bag.append(b);
    }
  }
  for (const b of bag.querySelectorAll('.slot')) {
    const key = b.dataset.item, n = state.items[key] || 0;
    b.classList.toggle('empty', !n);
    b.classList.toggle('ready', n > 0);
    b.querySelector('.n').textContent = n || '';
    b.title = n ? `${ITEMS[key].name} ${n}개 · 눌러서 먹기 (배터리 +${state.rules.batterySnack ?? 10})` : `${ITEMS[key].name} · 간식 나눔러에게 받을 수 있어요`;
    b.setAttribute('aria-label', b.title);
    if (key === popKey) { b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); }
  }
}

function floatText(scene, target, text) {   // 머리 위로 떠오르는 글자
  const t = scene.add.text(target.x, target.y - target.displayHeight / 2 - 10, text, { fontFamily: 'DungGeunMo, monospace', fontSize: '14px', color: '#fffbea', stroke: '#1b1b1f', strokeThickness: 4 }).setOrigin(0.5).setDepth(9700);
  scene.tweens.add({ targets: t, y: t.y - 24, alpha: 0, duration: 1100, ease: 'Sine.out', onComplete: () => t.destroy() });
}

function giveItem(scene, from, key) {
  // 간식이 나눔러 손에서 포물선을 그리며 나에게 날아와 반짝이고, 가방 칸에 들어간다
  const p = scene.player, it = ITEMS[key];
  const sx = from.x + (p.x >= from.x ? 8 : -8), sy = from.y + 2, ex = p.x, ey = p.y - 4;   // 손 높이에서 출발 (위쪽 말풍선에 가리지 않게)
  const img = scene.add.image(sx, sy, `item:${key}`).setScale(2).setDepth(9600);
  scene.tweens.addCounter({
    from: 0, to: 1, duration: 750, ease: 'Linear',
    onUpdate: (tw) => { const t = tw.getValue(); img.setPosition(Math.round(sx + (ex - sx) * t), Math.round(sy + (ey - sy) * t - Math.sin(Math.PI * t) * 24)); },
    onComplete: () => {
      img.destroy();
      for (const [dx, dy] of [[0, -16], [14, -6], [-14, -6], [10, 10], [-10, 10]]) {   // 반짝
        const s = scene.add.rectangle(ex, ey, 3, 3, 0xfff3a3).setDepth(9650);
        scene.tweens.add({ targets: s, x: ex + dx, y: ey + dy, alpha: 0, duration: 500, ease: 'Sine.out', onComplete: () => s.destroy() });
      }
      floatText(scene, p, `+1 ${it.name}`);
      state.items[key] = (state.items[key] || 0) + 1;
      renderBag(key);
      toast(`${it.icon} ${it.name}${objJosa(it.name)} 받았어요 · 가방에서 눌러 먹을 수 있어요`);
    },
  });
}

function eatItem(key) {
  if (state.ended || !state.items[key]) return;
  if (state.battery >= state.rules.batteryMax) { toast('🔋 배터리가 가득 차 있어요. 나중에 먹어요'); return; }
  const gain = state.rules.batterySnack ?? 10;
  state.items[key] -= 1;
  renderBag();
  changeBattery(+gain);
  if (window.__festivalScene?.player) floatText(window.__festivalScene, window.__festivalScene.player, `배터리 +${gain}`);
  toast(`${ITEMS[key].icon} ${ITEMS[key].name}${objJosa(ITEMS[key].name)} 먹었어요 · 🔋+${gain}`);
}

function toast(msg, ms = 2600) {
  ui.toast.textContent = msg;
  ui.toast.classList.remove('hide');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => ui.toast.classList.add('hide'), ms);
}

// 대화 결과 연출: 친구 ♥ / 자리를 떠남 / 자연스러운 마무리
function finishNpc(scene, sprite, status) {
  if (sprite.done) return;
  sprite.done = status;
  const n = sprite.npc;
  if (status === 'friend') {
    state.friends += 1;
    state.friendNames.push(n.name);
    changeBattery(+state.rules.batteryFriend);
    $('#hudFriends').textContent = state.friends;
    sprite.icon.setTexture('heartIcon');
    toast(state.friends >= state.rules.friendsGoal ? `🎉 ${n.name}와(과) 친구가 됐어요! 목표 달성!` : `🤝 ${n.name}와(과) 친구가 됐어요!`);
  } else if (status === 'left') {
    toast(`${n.name}이(가) 자리를 떠났어요… 🔋-${state.rules.batteryAwkward}`);
    changeBattery(-state.rules.batteryAwkward);
    sprite.icon.destroy();
    sprite.body.enable = false;
    scene.tweens.add({ targets: sprite, alpha: 0, y: sprite.y - 40, duration: 1400, delay: 600, onComplete: () => sprite.setVisible(false) });
  } else {
    toast(`${n.name}와(과)의 대화가 자연스럽게 마무리됐어요`);
    sprite.icon.setAlpha(0.35);
  }
}

function addLog(who, text, me = false) {
  state.log.push({ who, text, me });
  if (state.log.length === 1) ui.logList.innerHTML = '';
  const row = document.createElement('div');
  row.className = `row${me ? ' me' : ''}`;
  row.innerHTML = `<span class="w">${esc(who)}</span>${esc(text)}`;
  ui.logList.append(row);
  ui.logList.scrollTop = ui.logList.scrollHeight;
}
function toggleLog(force) {
  if (document.activeElement === ui.input && force === undefined) return;
  ui.log.hidden = force !== undefined ? !force : !ui.log.hidden;
}
function note(msg) { ui.note.textContent = msg || ''; ui.note.hidden = !msg; }

async function ensureSession(npc) {
  if (state.sessions.has(npc.id)) return state.sessions.get(npc.id);
  const s = await getJson('/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: state.name, npcId: npc.id }) });
  state.sessions.set(npc.id, s.sessionId);
  if (s.game) { state.games.set(npc.id, s.game); if (state.talking?.npc.id === npc.id) renderGauge(s.game); }
  return s.sessionId;
}

function startTalk(scene, sprite) {
  const npc = sprite.npc;
  if (sprite.frontKey) sprite.setTexture(sprite.frontKey);   // 무대를 보던 NPC가 돌아봄
  state.talking = { scene, sprite, npc };
  document.body.classList.add('talking');
  touchRelease();
  scene.input.keyboard.enabled = false;           // 입력창에 타이핑하는 동안 이동·단축키 멈춤
  scene.player.setVelocity(0, 0);
  fitTalkCamera();                                   // 두 사람이 입력창에 가리지 않게 카메라를 올림
  scene.bubbles.hide('hint', false);
  for (const id of [...scene.bubbles.items.keys()]) if (id.startsWith('amb:')) scene.bubbles.hide(id);   // 주변 혼잣말 정리
  for (const id of [...scene.bubbles.items.keys()]) if (id.startsWith('npc:') && id !== `npc:${npc.id}`) scene.bubbles.hide(id, false);   // 앞서 대화한 NPC 말풍선이 남아 있으면 정리
  ui.with.textContent = npc.name;
  note('');
  renderGauge(state.games.get(npc.id) || { interest: state.rules.startInterest });
  requestAnimationFrame(fitTalkCamera);              // 입력창·게이지가 그려진 뒤 높이에 맞춰 다시 조정
  ui.talk.hidden = false;
  ui.send.disabled = false;
  clearHintChips();
  renderHints();
  ui.input.value = '';
  ui.input.focus();
  // 첫마디가 있으면 NPC가 먼저 말한다 (대화 기록에는 NPC마다 한 번만 남김)
  if (npc.greeting) {
    scene.bubbles.show(`npc:${npc.id}`, sprite, esc(npc.greeting), { who: npc.name, below: npcBelow(scene, sprite) });
    if (!state.greeted.has(npc.id)) { state.greeted.add(npc.id); addLog(npc.name, npc.greeting); }
  }
}

// NPC가 플레이어보다 아래에 있으면 NPC 말풍선은 아래로, 플레이어 말풍선은 위로
const npcBelow = (scene, sprite) => sprite.y > scene.player.y + 4;

function endTalk() {
  const t = state.talking;
  if (!t) return;
  const g = state.games.get(t.npc.id);
  if (t.said && (!g || g.status === 'talking') && !state.ended) changeBattery(-state.rules.batteryLeave);
  state.abort?.abort();
  state.talking = null;
  document.body.classList.remove('talking');
  if (touch.on) scrollTo(0, 0);                   // iOS: 키보드가 내려간 뒤 화면이 밀려 있지 않게
  if (t.sprite.backKey) t.scene.time.delayedCall(1200, () => { if (state.talking?.sprite !== t.sprite) t.sprite.setTexture(t.sprite.backKey); });   // 다시 무대를 봄
  ui.talk.hidden = true;
  ui.gauge.hidden = true;
  clearHintChips();
  ui.input.blur();
  t.scene.input.keyboard.enabled = true;
  t.scene.cameras.main.setFollowOffset(0, 0);
  t.scene.cameras.main.setBounds(...t.scene.camBounds);
  t.scene.input.keyboard.resetKeys();
  t.scene.bubbles.hide('me');
  // 1.8초 뒤 이 NPC의 말풍선을 내린다. 그 사이 다른 NPC와 대화를 시작해도 지운다(같은 NPC와 다시 이야기 중일 때만 남김)
  setTimeout(() => { if (state.talking?.npc.id !== t.npc.id) t.scene.bubbles.hide(`npc:${t.npc.id}`); }, 1800);
}

async function say(text, hinted = false) {
  const t = state.talking;
  if (!t || state.busy || !text) return;
  const { scene, sprite, npc } = t;
  state.busy = true;
  ui.send.disabled = true;
  note('');
  t.said = true;
  state.talked.add(npc.id);
  changeBattery(-state.rules.batteryPerMessage);
  const below = npcBelow(scene, sprite);
  scene.bubbles.show('me', scene.player, esc(text), { kind: 'player', who: state.name, below: !below });
  addLog(state.name, text, true);
  const bubbleId = `npc:${npc.id}`;
  const b = scene.bubbles.show(bubbleId, sprite, '<span class="dots"></span>', { who: npc.name, below });
  let acc = '';
  state.abort = new AbortController();
  try {
    const sessionId = await ensureSession(npc);
    const res = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId, message: text, hinted }), signal: state.abort.signal });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      if (data.code === 'no_session') state.sessions.delete(npc.id);
      if (data.code === 'conversation_over' && data.game) { scene.bubbles.hide(bubbleId, false); finishNpc(scene, sprite, data.game.status); setTimeout(endTalk, 1500); return; }
      throw new Error(data.error || '말을 전하지 못했어요.');
    }
    const reader = res.body.getReader(), dec = new TextDecoder();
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
          acc += ev.text;
          b.el.innerHTML = `<span class="who">${esc(npc.name)}</span>${esc(acc)}`;
        } else if (ev.type === 'state') {
          state.games.set(npc.id, ev.game);
          renderGauge(ev.game, ev.delta, ev.reason);
          if (ev.gift && ITEMS[ev.gift]) giveItem(scene, sprite, ev.gift);
        } else if (ev.type === 'error') throw new Error(ev.message);
      }
    }
    if (acc) addLog(npc.name, acc);
    else throw new Error('대답을 받지 못했어요.');
    const g = state.games.get(npc.id);
    if (g && g.status !== 'talking') {
      ui.send.disabled = true;
      setTimeout(() => { finishNpc(scene, sprite, g.status); if (state.talking?.npc.id === npc.id) endTalk(); }, 2200);
    }
  } catch (e) {
    if (e.name !== 'AbortError') {
      scene.bubbles.hide(bubbleId, false);
      note(e.message);
    }
  } finally {
    state.busy = false;
    state.abort = null;
    const st = state.games.get(npc.id)?.status;
    ui.send.disabled = Boolean(st && st !== 'talking');   // 끝난 대화는 더 보낼 수 없음
    if (state.talking) ui.input.focus();
  }
}

ui.form.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = ui.input.value.trim();
  if (!text || state.busy) return;
  ui.input.value = '';
  const hinted = state.hintOptions.includes(text);   // 추천 문장을 고치지 않고 그대로 말했는지
  clearHintChips();
  say(text, hinted);
});
$('#leaveBtn').addEventListener('click', endTalk);
ui.hintBtn.addEventListener('click', useHint);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { if (state.talking) endTalk(); else toggleLog(false); }
});
$('#logBtn').addEventListener('click', () => toggleLog(true));
$('#logClose').addEventListener('click', () => toggleLog(false));

// ═════════════ 터치(모바일) 조작 ═════════════
// 터치 기기면 왼쪽 아래 이동 패드 + 오른쪽 아래 말 걸기 버튼을 보여 준다. 키보드 조작은 그대로 둔다.
function enableTouch() {
  if (touch.on) return;
  touch.on = true;
  document.body.classList.add('touch');
  for (const el of document.querySelectorAll('.key-talk')) el.textContent = '말 걸기 버튼';
  for (const el of document.querySelectorAll('.key-esc')) el.hidden = true;
}
if (matchMedia('(hover: none) and (pointer: coarse)').matches) enableTouch();
addEventListener('touchstart', enableTouch, { once: true, passive: true });

const pad = $('#pad'), knob = pad.querySelector('.knob');
const PAD_R = 40;                                   // 손잡이가 움직이는 반지름(px)
let padPointer = null;
function padMove(e) {
  const r = pad.getBoundingClientRect();
  let dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
  const d = Math.hypot(dx, dy);
  if (d > PAD_R) { dx = (dx / d) * PAD_R; dy = (dy / d) * PAD_R; }
  knob.style.transform = `translate(${dx}px, ${dy}px)`;
  const m = Math.min(1, d / PAD_R);
  touch.active = m > 0.15;                          // 살짝 닿은 건 무시
  touch.x = d ? (dx / PAD_R) : 0; touch.y = d ? (dy / PAD_R) : 0;
}
function touchRelease() {
  padPointer = null;
  touch.active = false; touch.x = touch.y = 0;
  knob.style.transform = '';
  pad.classList.remove('on');
}
pad.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  padPointer = e.pointerId;
  try { pad.setPointerCapture(e.pointerId); } catch {}   // 손가락이 패드 밖으로 나가도 계속 받기
  pad.classList.add('on');
  padMove(e);
});
pad.addEventListener('pointermove', (e) => { if (e.pointerId === padPointer) padMove(e); });
for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(ev, (e) => { if (e.pointerId === padPointer) touchRelease(); });
$('#actBtn').addEventListener('click', () => window.__festivalScene?.tryTalk());

// 폰 키보드 높이 → CSS 변수 --kb (대화창을 키보드 위로 올리고, 카메라도 다시 맞춘다)
if (window.visualViewport) {
  const vv = window.visualViewport;
  const onVV = () => {
    const kb = Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop));
    document.documentElement.style.setProperty('--kb', `${kb}px`);
    requestAnimationFrame(fitTalkCamera);
  };
  vv.addEventListener('resize', onVV);
  vv.addEventListener('scroll', onVV);
}

// ═════════════ 시작 ═════════════
async function boot() {
  const startBtn = $('#startBtn'), err = $('#startErr');
  let scene;
  try {
    const [layout, assets, { npcs }, rules] = await Promise.all([getJson('/game-data/layout.json'), getJson('/game-data/assets.json'), getJson('/api/public/npcs'), getJson('/api/public/game')]);
    state.rules = rules;
    state.hintsLeft = rules.hintsTotal ?? 3;
    $('#hudGoal').textContent = rules.friendsGoal;
    $('#goalFriends').textContent = rules.friendsGoal;          // 시작 화면 목표 설명
    if (rules.dayEnd) $('#goalEnd').textContent = rules.dayEnd;
    $('#goalHints').textContent = rules.hintsTotal ?? 3;
    renderHints();
    await Promise.race([document.fonts.load('16px DungGeunMo'), new Promise((r) => setTimeout(r, 2500))]).catch(() => {});
    scene = new FestivalScene({ layout, assets, npcs });
    window.__festivalScene = scene;
    const view0 = fitView();
    const game = new Phaser.Game({
      type: Phaser.AUTO, parent: 'game', width: view0.w, height: view0.h,
      pixelArt: true, roundPixels: true, backgroundColor: '#5f9a3c',
      physics: { default: 'arcade', arcade: { debug: false } },
      scale: { mode: Phaser.Scale.NONE, autoCenter: Phaser.Scale.CENTER_BOTH, zoom: view0.zoom },
      scene,
    });
    // 창 크기가 바뀌면(폰 회전·주소창 접힘 포함) 다시 맞춘다. Scale.NONE 모드는 배율이 그대로면 캔버스 표시 크기(style)를
    // 갱신하지 않아서 빈 띠가 생기므로 직접 맞춘다
    addEventListener('resize', () => {
      const v = fitView();
      game.scale.setZoom(v.zoom);
      game.scale.resize(v.w, v.h);
      game.canvas.style.width = `${v.w * v.zoom}px`;
      game.canvas.style.height = `${v.h * v.zoom}px`;
      game.scale.updateCenter();
      game.scale.updateBounds();
      requestAnimationFrame(fitTalkCamera);
    });
    if (new URLSearchParams(location.search).has('debug')) window.__festival = { game, scene, state };
    startBtn.disabled = false;
    startBtn.textContent = '입장하기';
  } catch (e) {
    err.textContent = '게임을 불러오지 못했어요: ' + e.message;
    err.hidden = false;
    startBtn.textContent = '다시 시도';
    startBtn.disabled = false;
    startBtn.onclick = () => location.reload();
    return;
  }
  const nameInput = $('#nameInput');
  // 이름은 기억하지 않는다: 들어올 때마다 빈칸 ('내 이름')에서 시작
  try { localStorage.removeItem('kg_game_name'); } catch {}
  if (!touch.on) nameInput.focus();
  $('#startForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = nameInput.value.trim();
    if (!name) return;
    state.name = name;
    $('#hudName').textContent = name;
    $('#start').hidden = true;
    $('#hud').hidden = false;
    $('#logBtn').hidden = false;
    document.body.classList.add('playing');
    nameInput.blur();
    if (touch.on) scrollTo(0, 0);
    startDay();
    scene.ready = true;
  });
}

boot();

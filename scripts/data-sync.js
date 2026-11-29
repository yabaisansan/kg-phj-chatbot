// 로컬 데이터(data-festival/) ↔ 배포용 Upstash Redis 사이에서 콘텐츠(설정·NPC·지식 문서·지식 조각)를 옮긴다.
// 대화 기록은 옮기지 않는다 (로컬 테스트 대화가 배포에 섞이지 않게, 배포 대화가 로컬을 덮지 않게).
//
// 사용 (chatbot 폴더, .env에 KV_REST_API_URL · KV_REST_API_TOKEN 이 있어야 함):
//   npm run data:push            로컬 → Redis  (Redis에 이미 콘텐츠가 있으면 멈춤)
//   npm run data:push -- --force 로컬 → Redis  (덮어쓰기 전에 Redis 내용을 data-festival-backups/에 백업)
//   npm run data:pull            Redis → 로컬  (덮어쓰기 전에 로컬 db.json·chunks.json을 백업, 로컬 대화 기록은 유지)
import '../lib/env.js';
import fs from 'node:fs';
import path from 'node:path';

const { ROOT, openBackend } = await import('../lib/store.js');
const dir = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data-festival'));
const backupDir = path.join(ROOT, 'data-festival-backups');
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const [cmd] = process.argv.slice(2);
const force = process.argv.includes('--force');

const summary = (c, ch) => `NPC ${c.npcs?.length ?? 0}명 · 지식 문서 ${c.knowledge?.length ?? 0}개 · 지식 조각 ${ch.chunks?.length ?? 0}개`;

if (cmd !== 'push' && cmd !== 'pull') {
  console.log('사용: npm run data:push [-- --force]  |  npm run data:pull');
  process.exit(1);
}

const file = await openBackend('file', dir);
const redis = await openBackend('redis');
const local = await file.loadContent();
const remote = await redis.loadContent();
const remoteHas = Boolean(remote.content?.npcs?.length || remote.content?.knowledge?.length);

fs.mkdirSync(backupDir, { recursive: true });
if (cmd === 'push') {
  if (!local.content.npcs?.length && !local.content.knowledge?.length) {
    console.error(`로컬(${dir})에 올릴 콘텐츠가 없습니다.`);
    process.exit(1);
  }
  if (remoteHas && !force) {
    console.error(`Redis에 이미 콘텐츠가 있습니다 (${summary(remote.content, remote.chunks)}).`);
    console.error('배포 관리자 페이지에서 고친 내용이 덮어써질 수 있어요. 정말 덮어쓰려면: npm run data:push -- --force');
    process.exit(1);
  }
  if (remoteHas) {
    const out = path.join(backupDir, `redis-${stamp}.json`);
    fs.writeFileSync(out, JSON.stringify(remote));
    console.log(`Redis 기존 내용 백업 → ${path.relative(ROOT, out)}`);
  }
  await redis.saveContent(local.content, local.chunks);
  console.log(`로컬 → Redis 완료: ${summary(local.content, local.chunks)}`);
} else {
  if (!remoteHas) {
    console.error('Redis에 가져올 콘텐츠가 없습니다.');
    process.exit(1);
  }
  for (const f of ['db.json', 'chunks.json']) {
    const src = path.join(dir, f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(backupDir, `${path.basename(dir)}-${stamp}-${f}`));
  }
  console.log(`로컬 기존 파일 백업 → ${path.relative(ROOT, backupDir)}/`);
  await file.saveContent(remote.content, remote.chunks);
  console.log(`Redis → 로컬 완료: ${summary(remote.content, remote.chunks)}`);
}

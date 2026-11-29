// .env 읽기 — 다른 모듈보다 먼저 import해야 저장소 선택 등에 .env 값이 반영된다.
// Vercel에는 .env가 없고 환경 변수를 대시보드에서 넣으므로 조용히 넘어간다.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try { process.loadEnvFile(path.join(ROOT, '.env')); }
catch { if (!process.env.VERCEL) console.warn('[env] .env 파일이 없습니다. .env.example을 복사해 만들어 주세요.'); }

# Kigle Chatbot

Kigle 웹 디자인 시스템(`../figma/web.js`의 토큰 → `public/kigle.css`)으로 만든, **등록한 지식 안에서만 답하는** OpenAI 챗봇입니다.

## 실행

```bash
npm install
# .env 파일에 OPENAI_API_KEY 입력, ADMIN_PASSWORD 확인
npm start
```

- 사용자 챗봇: http://localhost:3000
- 관리자 페이지: http://localhost:3000/admin (비밀번호 = `.env`의 `ADMIN_PASSWORD`)

`.env`를 바꾼 뒤에는 서버를 다시 시작하세요.

## 구성

| 경로 | 역할 |
|---|---|
| `server.js` | Express 서버 · 사용자/관리자 API · 답변 스트리밍(SSE) |
| `lib/ai.js` | OpenAI Responses API (`OPENAI_MODEL`, 기본 `gpt-6.1-terra`) · 감정 분석 · 임베딩 |
| `lib/knowledge.js` | 지식 조각 저장 · 검색 · 시스템 프롬프트(지식 범위 밖 질문 거절) |
| `lib/ingest.js` | PDF · XLSX · CSV · TXT/MD · 웹 링크 파싱 |
| `lib/limits.js` | 점검 모드 · 운영 시간 · 길이/횟수/간격 제한 · 차단 이름/금지어 |
| `public/` | `index.html`(사용자), `admin.html`(관리자), `kigle.css`(디자인 토큰) |
| `data/` | `db.json`(설정·대화·감정), `chunks.json`(지식 조각) — git 제외 |

## 페스티벌 스몰토크 챗봇 (별도 인스턴스)

죠죠 챗봇과 코드는 같이 쓰지만 **데이터·설정·대화 기록은 완전히 분리**된 두 번째 챗봇입니다.

| | 기본 챗봇(죠죠) | 페스티벌 챗봇 |
|---|---|---|
| 실행 | `npm start` | `npm run start:festival` |
| 주소 | http://localhost:3000 | http://localhost:3001 |
| 데이터 폴더 | `data/` | `data-festival/` |

- 관리자 비밀번호와 OpenAI 키는 같은 `.env`를 씁니다.
- 두 챗봇을 동시에 실행해도 됩니다.

## 게임 화면 (프로토타입)

- 페스티벌 챗봇 실행 후 http://localhost:3001/game — 탑다운 픽셀 맵에서 NPC에게 말을 걸면 말풍선으로 대화합니다.
- 그림 교체(`public/game-data/assets.json`)와 NPC 위치(`public/game-data/layout.json`) 방법은 `docs/festival/game-prototype.md`를 보세요.

## 게임 NPC

- 관리자 페이지 **NPC 관리**에서 NPC를 만들고, NPC마다 참고할 지식 문서를 체크해 연결합니다.
- **문서 범위**: NPC에 연결된 문서는 그 NPC 대화에서만 쓰입니다. 어느 NPC에도 연결되지 않은 문서(공용)는 기본 챗봇(`/`)이 씁니다. 같은 문서를 여러 NPC에 연결할 수 있습니다.
- NPC별 지식이 `KNOWLEDGE_FULL_CONTEXT_CHARS` 이하면 전부 프롬프트에 넣고, 넘으면 그 NPC 문서 안에서만 검색합니다.
- NPC 대화는 `/?npc=<NPC ID>`로 열립니다. 관리자 페이지의 **테스트 대화 ↗** 버튼이 이 주소를 엽니다. NPC는 캐릭터를 유지하며 짧게 스몰토크하고, 사실 정보는 연결된 문서 안에서만 말합니다.
- 기획 A안의 NPC 10명과 장르 문서 12개(관련 장르 문서 공유 포함)를 `data-festival/`에 한 번에 등록하려면, 페스티벌 서버를 끈 상태에서 다음을 실행합니다. 여러 번 실행해도 중복 등록되지 않고, `data/`(죠죠)에는 쓰지 않도록 막혀 있습니다.

```bash
npm run seed:festival
```

## 동작 방식

- **지식 범위 제한**: 기초 지식 + 업로드 자료 총량이 `KNOWLEDGE_FULL_CONTEXT_CHARS`(기본 3만 자) 이하이면 전부 프롬프트에 넣고, 넘으면 임베딩으로 질문과 관련된 조각만 골라 넣습니다. 지식에 없는 질문은 관리자가 정한 "범위 밖 응답"으로 답합니다.
- **감정 지표**: 사용자 메시지마다 답변이 끝난 뒤 백그라운드로 분노·슬픔·평온·기쁨 비율, 정서가(−100~100), 각성도(0~100), 강도, 근거를 평가해 저장합니다.
- **대화 기록**: 사용자는 이름을 입력하고 시작하며, 관리자 페이지에서 이름·시각(KST)·메시지·감정을 확인하고 CSV로 내보낼 수 있습니다.

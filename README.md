# 강의 플랫폼 · Park Lab Classroom

교수자 소개, 교과목 안내, 수강 관리, 과제 AI 채점, 실시간 퀴즈를 한곳에서 운영하는 **대학 강의용 웹앱**입니다.
빌드 과정 없이 HTML · CSS · JavaScript 로 동작하고, 교수자 컴퓨터에서 `python server.py` 하나로 실행합니다.

![version](https://img.shields.io/badge/version-2.2.1-ff7aa8)
![python](https://img.shields.io/badge/python-3.10%2B-3776AB)
![no build](https://img.shields.io/badge/build-none-8a7dff)
![Claude](https://img.shields.io/badge/AI-Claude%20API-d97757)

> 변경 기록은 [CHANGELOG.md](CHANGELOG.md), 자세한 실행 방법은 [docs/DEPLOY.md](docs/DEPLOY.md), 교과목 등록 · 운영 방법은 [docs/COURSE-GUIDE.md](docs/COURSE-GUIDE.md) 에 있습니다.

---

## 주요 기능

| 구분 | 기능 |
|---|---|
| **교수자 홈** | 사진 · 소속 · 소개 · 연구/교육 분야 · 연락처, 개설 교과목 슬라이드, 학습 로드맵 |
| **교과목 페이지** | 강의 목표 · 일정 · 수업 방식, 15주 커리큘럼 · 달력, 공지, 투표 · 퀴즈, 주차별 eBook |
| **회원 · 수강** | 회원가입(대학 · 학과 · 학번, 교과목 여러 개 선택) → 관리자 승인 → 로그인, 과목별 추가 수강 신청 |
| **내 강의실** | 공지 · 출석 · 과제 제출 · 토론 · Q&A · 글쓰기 · 논문 찾기 · 투표 · 달력 · 내 기록 |
| **주차별 과제** | 강의 내용 기반 과제 자동 구체화, 주제 질문 500자 글 / 파일 제출(8 · 15주차) |
| **AI 채점** | 제출물마다 **3점 만점** 점수 · 피드백 초안(PDF · DOCX · HWPX · PPTX · TXT · 이미지 읽기) → 교수자 수정 후 공개 |
| **⚡ 실시간 퀴즈** | Kahoot 형식. AI 가 그 주 강의 내용으로 4지선다 문항 작성 → 진행 화면에 **QR · PIN** → 학생은 **로그인 없이** 휴대폰으로 성명 · 학번 입력해 입장 → 카운트다운 · 정답 공개 · 순위 · 시상대 → 결과 엑셀 |
| **AI 분석** | 과제 · 퀴즈 · 질의응답 분석(교수자 전용 초안), 학생 실명은 익명 번호로 바꿔 전송 |
| **eBook 제작** | AI eBook Builder 로 주차 eBook 을 만들어 히스토리에 보관 → 교과목 · 주차에 배포 |
| **관리자 화면** | 회원 승인 · 수정 · 삭제, 교과목 등록 · 공개, 운영 · 주차, 공지 · 투표 · 팝업, 명단 · 출석 · 과제, 엑셀 내보내기, 설정 저장 · 불러오기 |

키를 등록하지 않아도 모든 AI 기능은 **규칙 기반 데모**로 동작합니다(결과에 '데모' 표시).

---

## 빠른 시작

### 1. 준비

- Python **3.10 이상**
- (선택) Claude API 키 — AI 채점 · 문항 만들기 · 분석 · eBook 제작
- (선택) OpenAI API 키 — 이미지 생성

```bash
git clone <이 저장소 주소>
cd <저장소 폴더>
pip install -r requirements.txt   # anthropic (AI 기능을 쓸 때만 필요)
```

### 2. 실행

```bash
python server.py
```

- 사이트: <http://localhost:5510>
- 관리자 화면: <http://localhost:5510/admin.html> (관리자 비밀번호로 진입)

> `127.0.0.1:5510` 으로 열어도 자동으로 `localhost:5510` 으로 옮겨 갑니다. 브라우저 저장소는 주소마다 따로라, 한 주소로 맞춰야 회원 · 수강 데이터가 보입니다.

### 3. 실시간 퀴즈를 학생 휴대폰으로 받기

```bash
python server.py --lan
```

- 같은 Wi-Fi 의 휴대폰이 QR 코드로 `quiz.html` 에 들어옵니다.
- 다른 기기에는 **퀴즈 화면과 퀴즈 응답 API 만** 열립니다. 관리자 화면 · 데이터 · 키 API 는 이 컴퓨터에서만 열립니다.
- Windows 방화벽 창이 뜨면 **개인 네트워크**만 허용하세요.

### 4. API 키 등록

관리자 화면에서 등록합니다. 키는 `server.py` 가 **사용자 폴더** `~/.cjh-course-platform/secrets.json` 에 저장하며, 저장소 폴더와 브라우저에는 남지 않습니다.

| 키 | 등록 위치 |
|---|---|
| Claude | 관리자 → **Claude 분석** → Claude API 키 |
| OpenAI | 관리자 → **이미지 생성** → OpenAI API 키 |

관리자 화면에 저장한 키가 우선이고, 없을 때만 환경변수 `ANTHROPIC_API_KEY` · `OPENAI_API_KEY` 를 씁니다.

### 5. 클라우드 배포 (Railway 등)

`Procfile`(`python server.py --cloud`)로 시작합니다. 서비스 Variables 에 다음을 넣습니다.

| Variable | 내용 |
|---|---|
| `DATABASE_URL` | PostgreSQL 주소 — Railway Postgres 를 추가하고 `${{Postgres.DATABASE_URL}}` 로 연결. 있으면 회원 · 수강 · 출석 · 제출 · 게시판 · eBook · 교과목 설정을 **서버 DB**에 저장 |
| `ADMIN_PASSWORD` | 관리자 비밀번호 (없으면 코드에 있는 기본 해시의 비밀번호) |
| `ANTHROPIC_API_KEY` | Claude API 키 |
| `OPENAI_API_KEY` | OpenAI API 키 (이미지 생성) |
| `CLAUDE_MODEL` | (선택) Claude 모델 이름 |

`DATABASE_URL` 이 있으면 `datastore.py` 가 표(`app_tables`)와 파일(`app_files`)을 만들고, 권한 검사(본인 데이터 · 수강생 · 관리자)도 서버가 합니다. 없으면 예전처럼 브라우저(localStorage)에 저장합니다. 로컬에서 시험할 때는 `DATABASE_URL=sqlite:///test.db` 도 됩니다.

`server.py` 로 실행하면 관리자 비밀번호는 서버가 확인합니다. 브라우저 해시(`js/db.js`)는 서버 없이 정적 파일로 열었을 때만 씁니다.

---

## 구조

```
├─ index.html            교수자 홈
├─ course.html           교과목 상세 (course.html?id=<과목ID>)
├─ signup.html           회원가입 → 관리자 승인 후 로그인
├─ login.html            수강생 로그인 (학번 또는 이메일)
├─ enroll.html           과목별 추가 수강 신청
├─ classroom.html        내 강의실 (classroom.html?id=<과목ID>#assign 등)
├─ admin.html            관리자 화면
├─ quiz.html             실시간 퀴즈 학생 화면 (휴대폰 · 로그인 없음)
├─ ebook.html            주차 eBook 읽기
├─ apps/ebook-builder.html  AI eBook Builder
├─ css/                  style.css(테마) · quiz.css(실시간 퀴즈)
├─ js/
│  ├─ origin.js          접속 주소를 localhost 로 맞추고 이전 주소 데이터를 옮김
│  ├─ config.js          교수자 소개 · 교과목 기본값
│  ├─ store.js · db.js   설정 / 운영 데이터 (localStorage · IndexedDB)
│  ├─ ai.js              AI 결과 렌더러 · 데모 분석 엔진
│  ├─ week-plan.js       주차별 강의 내용 · 과제 라이브러리
│  ├─ live*.js · qr.js · quiz-play.js   실시간 퀴즈 (서버 연결 · 진행 화면 · 참여 카드 · QR)
│  └─ admin.js · classroom.js · course.js · …  페이지별 스크립트
├─ server.py             로컬 서버 (정적 파일 · API 키 보관 · 외부 API 대신 호출)
├─ local_ai.py           Claude 분석 · 과제 채점 · 퀴즈 문항 만들기 (/api/ai)
├─ live_quiz.py          실시간 퀴즈 (/api/live/host · /api/live/play, 메모리 저장)
├─ ebook_tools.py        eBook 제작 도구 (검색 · 가져오기 · AI 연결)
└─ docs/                 실행 안내서 · 교과목 등록 안내서
```

### 데이터는 어디에 저장되나요?

| 항목 | 저장 위치 |
|---|---|
| 교수자 소개 · 교과목 설정 | 브라우저 localStorage (`js/config.js` 기본값 + 수정본) |
| 회원 · 수강 · 출석 · 제출 · 투표 | 브라우저 localStorage |
| 과제 파일 · eBook | 브라우저 IndexedDB |
| API 키 | 교수자 컴퓨터 사용자 폴더 (`server.py`) |
| 진행 중인 실시간 퀴즈 | `server.py` 메모리 (서버를 다시 켜면 사라짐 → **결과 저장**으로 교과목에 기록) |

데이터가 **교수자 컴퓨터의 브라우저**에 있으므로 다른 컴퓨터에서는 보이지 않습니다. 백업은 관리자 화면의 **엑셀 내보내기**와 **설정 JSON 저장**을 쓰세요.

---

## 보안 원칙

- 브라우저 코드에는 **API 키와 관리자 비밀번호 평문이 없습니다.** 관리자 비밀번호는 PBKDF2 해시로만 비교합니다.
- 해시가 코드에 공개되므로 **길고 추측하기 어려운 관리자 비밀번호**를 쓰세요. 저장소를 공개하기 전에 `js/db.js` · `server.py` 의 `ADMIN_SALT` / `ADMIN_HASH` 를 본인 비밀번호로 다시 만드는 것을 권장합니다.
- `server.py` 의 키 · AI API 는 관리자 비밀번호로 받은 토큰이 있어야 쓸 수 있고, 같은 출처 요청만 받습니다.
- AI 에 보내는 자료에서 학생 실명은 익명 번호로 바뀝니다. AI 결과는 교수자 확인 전까지 학생에게 공개되지 않습니다.
- 학생 개인정보(성명 · 학번 · 연락처)는 브라우저에만 있으며 저장소에 커밋되지 않습니다.

---

## 문제 해결

| 증상 | 확인할 것 |
|---|---|
| 가입한 계정으로 로그인이 안 됨 | `localhost:5510` 으로 접속했는지 (주소가 다르면 저장소가 다름) · 관리자 승인 여부 |
| AI 버튼이 데모로만 동작 | `python server.py` 로 열었는지, 관리자 화면에서 키를 저장했는지 |
| "Claude API 키가 거부되었습니다" | 키를 다시 저장 · Anthropic Console 에서 키 상태 확인 |
| "server.py 가 예전 버전" | 코드를 바꾼 뒤 서버를 다시 켜지 않음 → Ctrl+C 후 `python server.py` |
| 휴대폰에서 퀴즈 주소가 안 열림 | `--lan` 으로 켰는지, 같은 Wi-Fi 인지, 방화벽 개인 네트워크 허용 |

더 많은 항목은 [docs/DEPLOY.md](docs/DEPLOY.md#문제-해결) 를 보세요.

---

## 버전

웹앱 버전은 `js/common.js` 의 `APP_VERSION` 에 있고 모든 페이지 헤더에 표시됩니다. 수정할 때마다 버전을 올리고 [CHANGELOG.md](CHANGELOG.md) 에 기록합니다.

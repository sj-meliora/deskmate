# deskmate

출근해서 여는 한 화면. 해야 할 일(IMS · GitHub 이슈 · 직접 적은 것)과 노트를 같이 보여주는 개인 업무 비서예요.

- 요구사항: [REQUIREMENTS.md](REQUIREMENTS.md)
- 설계: [DESIGN.md](DESIGN.md)
- 화면 시안: [docs/mockup/index.html](docs/mockup/index.html) — 내려받아 브라우저로 열어요. 표시되는 내용은 지어낸 예시예요.
- 짝이 되는 저장소: [thinking-aloud](https://github.com/sj-meliora/thinking-aloud) — deskmate 에서 쓴 고찰을 발행하고 대화하는 곳

## 실행

Node.js 20 이상이 필요해요. 외부 패키지를 쓰지 않아서 설치 단계가 없어요.

```bash
npm start
```

브라우저에서 `http://127.0.0.1:4173` 을 열어요. 포트는 `DESKMATE_PORT` 로 바꿀 수 있어요.

`data/` 폴더가 없으면 `sample/` 의 지어낸 데이터를 임시 폴더에 복사해서 동작해요. 이때 바꾼 내용은 저장소에 남지 않아요.

```bash
npm test
```

## 진행 상황

1단계(대시보드 · 할 일 · 노트)를 만들고 있어요. 오늘 · 할 일 · 노트 화면이 샘플 데이터로 동작해요.
아직 없는 것: 데이터 브랜치에 저장하고 올리기, IMS 와 GitHub 에서 수집하기, 대화창, 발행, 주간 보고.

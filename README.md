# deskmate

출근해서 여는 한 화면. 해야 할 일(IMS · GitHub 이슈 · 직접 적은 것)과 노트를 같이 보여주는 개인 업무 비서예요.

- 요구사항: [REQUIREMENTS.md](REQUIREMENTS.md)
- 설계: [DESIGN.md](DESIGN.md)
- 화면 시안: [docs/mockup/index.html](docs/mockup/index.html) — 내려받아 브라우저로 열어요. 표시되는 내용은 지어낸 예시예요.
- 최신 시안: [docs/prototype/index.html](docs/prototype/index.html) — 아직 구현하지 않은 화면(프로젝트 · 주간 보고)의 모습까지 담았어요. 같은 방법으로 열어요.
- 짝이 되는 저장소: [thinking-aloud](https://github.com/sj-meliora/thinking-aloud) — deskmate 에서 쓴 고찰을 발행하고 대화하는 곳

## 실행

Node.js 20 이상이 필요해요. 외부 패키지를 쓰지 않아서 설치 단계가 없어요.

```bash
npm start
```

브라우저에서 `http://127.0.0.1:4173` 을 열어요. 포트는 `DESKMATE_PORT` 로 바꿀 수 있어요.

`data/` 폴더가 없으면 `sample/` 의 지어낸 데이터를 임시 폴더에 복사해서 동작해요. 이때 바꾼 내용은 저장소에 남지 않아요.

### 데이터 브랜치

실제 데이터는 `data` 브랜치에 담고 `data/` 폴더에 펼쳐서 써요. 사내 저장소로 옮긴 뒤에 한 번만 만들어요.

```bash
npm run init-data
```

- 그 뒤로는 앱이 저장할 때마다 커밋하고, 몇 분마다 그리고 끌 때 원격으로 올려요. 화면 위쪽에 올린 시각과 남은 변경이 보여요.
- 다른 PC 에서는 저장소를 받아서 `npm start` 만 하면 원격의 `data` 브랜치를 자동으로 펼쳐요.
- 원격이 github.com 이면 이 명령은 거절돼요. 실제 업무 데이터를 github.com 에 올리지 않기 위해서예요.

### 연결과 토큰

IMS · Confluence · 사내 모델 · GitHub 에 쓰는 토큰은 화면 위쪽의 "연결" 단추에서 넣고, 바꾸고, 지워요.

- 연결할 곳의 주소는 `data/config.json` 에 적어요. 아래는 지어낸 예시예요.

  ```json
  {
    "ims": { "url": "https://ims.example.com" },
    "confluence": { "url": "https://wiki.example.com" },
    "model": { "url": "https://model.example.com" },
    "github": { "hosts": ["github.example.com", "code.example.org"] }
  }
  ```

- 토큰은 이 PC 의 git 자격 증명 저장소에만 보관하고, 저장소의 파일에는 쓰지 않아요. 저장한 값은 화면에 다시 보여주지 않아요.
- git 에 자격 증명 도우미가 설정되어 있지 않으면, 토큰을 앱이 켜져 있는 동안에만 기억해요. `git config --get credential.helper` 로 확인할 수 있어요.
- 샘플 데이터로 동작할 때는 PC 의 자격 증명 저장소를 건드리지 않아요.
- 토큰이 동작하는지 확인하는 기능은 지금 GitHub 에만 있어요.

### 대화창

화면 오른쪽의 대화창은 [Claude Code](https://code.claude.com/docs) 를 헤드리스로 실행해서 답해요. Claude Code 가 설치되어 있고 로그인되어 있어야 해요.

- `claude` 명령이 PATH 에 없으면 `DESKMATE_CLAUDE` 에 실행 파일의 경로를 적어요.
- Claude 는 데이터 폴더 안의 파일만 읽고, `notes/` 와 `todos.json` 만 고칠 수 있어요. 명령 실행과 네트워크 도구는 주지 않아요.
- IMS, Confluence, 주간 보고에 관한 지시는 Claude 에게 보내지 않고 사내 모델로 바꾸라고 안내해요. 사내 모델은 아직 연결하지 않았어요.
- 대화는 서버를 켜 둔 동안 한 세션으로 이어져요. `/clear` 를 입력하거나 서버를 다시 켜면 새로 시작해요.
- 입력란에 `/` 를 입력하면 쓸 수 있는 명령이 보여요. `/today` 는 오늘 무엇부터 할지 묻고, `/clear` 는 새 대화를 시작해요.
- 오늘 화면이나 할 일 화면의 카드를 끌어다 대화창에 놓거나, 카드를 선택한 뒤 `Enter` 를 누르면, 그 일을 파악해서 정리한 뒤에 무엇을 할지 물어요. IMS 카드는 사내 모델이 맡는 일이라서, 사내 모델로 바꾸라는 안내까지만 동작해요.
- 카드는 `↑` `↓` 나 `k` `j` 로 골라요. `Esc` 를 누르면 선택이 풀려요.

## 테스트

```bash
npm test
```

## 진행 상황

1단계(대시보드 · 할 일 · 노트)를 만들고 있어요. 오늘 · 할 일 · 노트 화면이 동작하고, 데이터 브랜치에 저장해서 올려요. 대화창은 Claude Code 와 연결되어 있어요.
아직 없는 것: IMS 와 GitHub 에서 수집하기, 사내 모델 연결, 발행, 주간 보고.

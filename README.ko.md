# Hamster Desk

[![release](https://img.shields.io/github/v/release/chan22222/hamster-desk?label=release)](https://github.com/chan22222/hamster-desk/releases/latest) [![license](https://img.shields.io/github/license/chan22222/hamster-desk)](LICENSE)

Claude Code 를 쓰는 사람을 위한 Windows 터미널입니다. Claude 가 고친 코드를 터미널 바로 옆에서 읽고, 걸리는 줄에 의견을 달아 돌려보냅니다. 서브에이전트는 햄스터로 나와 책상에 앉아 일합니다.

[English](README.md) · [내려받기](https://github.com/chan22222/hamster-desk/releases/latest) · [전체 기능](docs/features.md) · [변경 기록](CHANGELOG.md)

![cart.ts 의 세 줄을 골라 의견을 쓰고 Claude 입력창으로 넘기는 화면](docs/images/review.ko.webp)

## 이런 게 불편해서

- Claude 가 뭘 고쳤는지 보려고 에디터로 넘어갔다가, 다시 와서 파일 이름과 줄 번호를 손으로 옮겨 적는다.
- 서브에이전트를 여럿 띄우면 누가 뭘 하고 있는지 모른다.
- 다른 창을 보는 사이 Claude 는 권한을 물어 놓고 한참 전부터 멈춰 있다.

## 고친 줄에 바로 의견 달기

`Ctrl+Shift+G` 를 누르면 커밋하지 않은 변경이 터미널 옆에 열립니다. 줄 번호를 누르고 할 말을 적습니다. 여러 줄은 `Shift` 를 누른 채 고릅니다. 다 봤으면 모아서 Claude 입력창에 넣습니다. 파일 경로, 줄 번호, 그 자리의 코드가 같이 들어가서 어디 얘기인지 설명할 필요가 없습니다. 글이 길면 Claude Code 가 `[Pasted text]` 로 접어서 보여 주는데, 내용은 그대로 들어 있습니다.

Enter 는 직접 누릅니다. 앱이 대신 보내지 않고, 파일이나 git 을 바꾸지도 않습니다.

## 누가 뭘 하는지 보기

![서브에이전트 햄스터들이 사무실로 걸어 들어와 자리에 앉는 화면](docs/images/office.ko.webp)

사이드바에 에이전트마다 지금 하는 일과 모델, 경과 시간이 나옵니다. 사무실은 그 위에 작게 두거나, 터미널 위나 옆에 크게 펴거나, 꺼 둘 수 있습니다. 아무도 일하지 않으면 잠시 뒤 멈춥니다.

크게 펴 두면 햄스터를 잡아서 던질 수 있습니다. 쓸모는 없습니다.

## 기다리고 있으면 알려 주기

<img src="docs/images/notify-window.png" width="392" alt="권한 요청, 턴 완료, 질문 알림 카드">

창이 뒤에 있을 때 Claude 가 권한을 묻거나 질문하거나 일을 마치면 화면 구석에 뜹니다. 누르면 그 탭으로 갑니다.

## 그 밖에

| | |
|---|---|
| 여러 계정 | 탭마다 다른 계정으로. 같은 폴더를 두 계정으로 나란히 열 수도 있습니다 |
| 사용량 | 5시간·주간 한도를 얼마나 썼고 언제 초기화되는지 |
| 모델과 effort | 설치된 Claude Code 가 알려 주는 목록 그대로. 새 모델이 나와도 앱 업데이트를 기다리지 않습니다 |
| 지난 대화 | 목록에서 골라 새 탭에서 이어 하기 |
| 파일 탐색 | 보고 있는 폴더에서 새 터미널 열기, 파일 옆 `@` 로 Claude 입력창에 넣기 |
| 미니 모드 | 항상 위에 떠 있는 작은 창 |
| 언어 | 한국어, English, 日本語, 中文, Español, Deutsch, Français, Português, Русский |

## 설치

1. [Claude Code](https://claude.com/claude-code) 를 먼저 설치합니다.
2. [최신 릴리스](https://github.com/chan22222/hamster-desk/releases/latest)에서 `Hamster-Desk-Setup-<버전>.exe` 를 받아 실행합니다. 관리자 권한은 필요 없습니다.
3. 터미널에서 평소처럼 `claude` 를 칩니다.

코드 서명이 없어서 처음에 "Windows의 PC 보호" 창이 뜹니다. `추가 정보` → `실행` 을 누르면 됩니다. 꺼림칙하면 [소스에서 직접 실행](#소스에서-실행)하세요. 새 버전이 나오면 앱이 알려 줍니다.

## 내 설정과 데이터는

CLI 를 감싸거나 가로채지 않습니다. 훅도 프록시도 API 키도 없습니다. Claude Code 가 디스크에 남기는 기록을 읽어서 화면을 그리고, 로그인은 쓰던 그대로입니다.

앱이 `~/.claude` 에 쓰는 것은 두 가지입니다.

- `CLAUDE.md` 끝에 붙는 블록 하나. 나눌 수 있는 일은 서브에이전트에게 맡기라는 지시입니다. **처음부터 켜져 있습니다.** 세션 바의 `멀티 에이전트` 를 끄면 그 블록만 지웁니다.
- `settings.json` 의 상태줄. `사용량 연동` 을 직접 눌렀을 때만 넣습니다.

effort 단추는 터미널에 `/effort` 를 대신 칩니다. Claude Code 는 그 값을 새 세션의 기본값으로도 저장합니다.

앱이 직접 접속하는 곳은 GitHub(앱 업데이트 확인)와 npm(Claude Code 최신 버전 확인)뿐입니다. 사용 통계는 모으지 않습니다. 토큰을 쓰는 기능은 말풍선 요약과 5시간 창 자동 시작 둘이고, 둘 다 꺼진 채로 시작합니다.

## 아직 안 되는 것

- Windows 전용입니다.
- Claude Code 의 내부 기록 형식을 읽습니다. 그 형식이 크게 바뀌면 앱을 고칠 때까지 에이전트 표시가 어긋날 수 있습니다. 터미널은 상관없이 돌아갑니다.

## 소스에서 실행

Node 24 에서 확인했습니다.

```bash
git clone https://github.com/chan22222/hamster-desk.git
cd hamster-desk
npm install
npm run build:vite
npx electron .
```

고치면서 볼 때는 `npm run dev` 를 씁니다. Electron, React, xterm.js, node-pty, three.js 로 만들었습니다.

## 참여하기

버그나 바라는 점은 [이슈](https://github.com/chan22222/hamster-desk/issues)에 남겨 주세요. 코드를 고치려면 [CONTRIBUTING.md](CONTRIBUTING.md) 를 먼저 보고, 구조는 [docs/architecture.md](docs/architecture.md), 왜 이렇게 만들었는지는 [docs/design-notes.md](docs/design-notes.md), 빌드와 검사는 [docs/development.md](docs/development.md) 에 있습니다.

## 라이선스

[Apache-2.0](LICENSE). Anthropic 과 관계없는 비공식 프로젝트입니다.

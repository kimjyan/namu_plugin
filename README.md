# 나무위키 터미널 리더

Claude Code에서 `/namu "제목"`으로 나무위키 문서를 마크다운으로 읽습니다. 이미지는 다운로드하거나 출력하지 않습니다.

Codex 버전은 추후 개발 예정입니다.

## Claude Code에서 실행

Claude Code CLI와 Python 3가 준비된 환경에서 다음 명령을 실행하면 Links와 플러그인이 함께 설치됩니다. 설치 스크립트는 기존 Links가 있으면 재사용하고, 없으면 macOS에서는 Homebrew로, Debian·Ubuntu에서는 APT로 설치합니다. APT 설치 시 관리자 암호를 요청할 수 있습니다.

```sh
curl -fsSLo namu-install.sh https://raw.githubusercontent.com/kimjyan/namu_plugin/main/install.sh && sh namu-install.sh
```

이미 Links를 쓰는 경우 터미널에서 `claude plugin install namu --marketplace kimjyan/namu_plugin`으로 플러그인만 설치할 수도 있습니다. Claude Code 2.1.337에서 검증했습니다.

설치 후 새 Claude Code 세션의 입력창에서 실행합니다.

```text
/namu "서울"
/namu "C++"
/namu "대한민국/역사"
```

`-p`(또는 `--pane`)를 붙이면 채팅 옆에 문서가 열립니다. 기본 본문에는 링크의 표시 문구만 보입니다. 다른 문서로 이동하려면 `l`로 링크 목록을 열거나 `본문 링크 켜기`를 눌러 본문에서 직접 선택하세요.

```text
/namu -p "서울"
```

| 조작 | 동작 |
| --- | --- |
| `본문 링크 켜기` / `본문 링크 끄기` | 본문 링크 클릭 활성화(전체화면 터미널) / 읽기 화면으로 복귀 |
| `l` 또는 `[ 링크 N ]` | 이 쪽의 문서 링크 목록 ↔ 본문 전환 (Tab·방향키로 고르고 Enter) |
| `b` 또는 `[ ← 이전 문서 제목 ]` | 이전 문서로 돌아가기 |
| `,` / `.` | 긴 문서의 이전·다음 쪽 |
| 아래 입력란 | 제목을 입력해 바로 이동 |
| Esc | pane 닫기 |

키 단축키는 pane이 포커스를 가진 동안 동작합니다(`ctrl+x tab` 또는 클릭). 본문 링크를 켜면 외부 링크와 각주도 터미널의 기본 동작대로 열립니다. `-p`를 주어도 pane을 그릴 수 없는 환경(`claude -p` 등)에서는 기존처럼 마크다운 본문을 출력합니다.

Links가 로그인이나 토큰 없이 나무위키 문서를 요청합니다. 그래픽 창은 열리지 않습니다. `서울`처럼 다른 제목으로 연결되는 경우 도착한 문서의 제목과 본문을 마크다운으로 표시합니다. 문서가 없으면 터미널에 알림을 표시합니다. Links가 설치되지 않은 경우 Python HTTP 클라이언트를 사용하며, 이 환경에서는 해당 경로가 HTTP 403을 반환했습니다.

## 검증

```sh
claude plugin validate .
python3 -B -m unittest discover -s tests
claude plugin test .
claude -p '/namu' --plugin-dir .
```

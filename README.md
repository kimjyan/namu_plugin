# 나무위키 터미널 리더

Claude Code에서는 `/namu "제목"`, Codex CLI에서는 `!namu "제목"`으로 같은 조회기의 마크다운 출력을 바로 읽습니다. 이미지는 다운로드하거나 출력하지 않습니다.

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

`-p`(또는 `--pane`)를 붙이면 문서가 채팅 옆 pane에 열리며, 본문의 링크를 따라 다른 문서로 이동할 수 있습니다. pane은 Claude Code 화면 안에 그리는 텍스트 영역으로, 웹 페이지가 아니라 같은 마크다운 변환 결과를 보여줍니다.

```text
/namu -p "서울"
```

| 조작 | 동작 |
| --- | --- |
| 본문 링크 클릭 (전체화면 터미널) | 해당 나무위키 문서로 이동 |
| `l` 또는 `[ 링크 N ]` | 이 쪽의 문서 링크 목록 ↔ 본문 전환 (Tab·방향키로 고르고 Enter) |
| `b` 또는 `[ ← 이전 문서 제목 ]` | 이전 문서로 돌아가기 |
| `,` / `.` | 긴 문서의 이전·다음 쪽 |
| 아래 입력란 | 제목을 입력해 바로 이동 |
| Esc | pane 닫기 |

키 단축키는 pane이 포커스를 가진 동안 동작합니다(`ctrl+x tab` 또는 클릭). 나무위키 바깥 링크와 각주는 터미널의 기본 동작대로 열립니다. `-p`를 주어도 pane을 그릴 수 없는 환경(`claude -p` 등)에서는 기존처럼 마크다운 본문을 출력합니다.

Links가 로그인이나 토큰 없이 나무위키 문서를 요청합니다. 그래픽 창은 열리지 않습니다. `서울`처럼 다른 제목으로 연결되는 경우 도착한 문서의 제목과 본문을 마크다운으로 표시합니다. 문서가 없으면 터미널에 알림을 표시합니다. Links가 설치되지 않은 경우 Python HTTP 클라이언트를 사용하며, 이 환경에서는 해당 경로가 HTTP 403을 반환했습니다.

## Codex CLI에서 실행

Python 3와 Links가 설치된 컴퓨터에서 이 저장소의 조회기를 PATH에 연결합니다. 아래 예시는 `~/.local/bin`이 PATH에 있는 환경을 기준으로 합니다.

```sh
mkdir -p "$HOME/.local/bin"
ln -s "$PWD/scripts/namu.py" "$HOME/.local/bin/namu"
```

Codex CLI 입력창에서 실행합니다.

```text
!namu "서울"
```

모델 응답을 기다리지 않고 명령 출력에 마크다운 원문이 표시됩니다. 긴 출력은 Codex가 접어서 표시합니다. `Ctrl+T`로 실행 기록을 열어 스크롤할 수 있습니다. 일반 터미널에서는 `namu "서울" | less`로 읽을 수 있습니다.

### Codex 스킬로 호출

Codex가 대화 응답에 마크다운을 표시하도록 하려면 이 저장소에서 플러그인을 등록합니다.

```sh
codex plugin marketplace add "$PWD"
codex plugin add namu@namu-local
```

새 Codex 세션을 열고 다음과 같이 입력합니다.

```text
$namu:namu "서울"
```

응답 한도를 넘는 문서는 본문을 순서대로 표시하며, 대화에서 이어 읽을 수 있습니다.

## 검증

```sh
claude plugin validate .
python3 -B -m unittest discover -s tests
claude plugin test .
claude -p '/namu' --plugin-dir .
```

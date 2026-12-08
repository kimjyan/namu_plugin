#!/bin/sh
set -eu

fail() {
    echo "$1" >&2
    exit 1
}

has_links() {
    command -v links >/dev/null 2>&1 || [ -x "${HOME:+$HOME/.local/bin/links}" ]
}

command -v claude >/dev/null 2>&1 || fail "Claude Code CLI를 먼저 설치하세요."
python3 --version >/dev/null 2>&1 || fail "Python 3를 먼저 설치하세요."

if ! has_links; then
    case "$(uname -s)" in
        Darwin)
            command -v brew >/dev/null 2>&1 || fail "Links 설치에 필요한 Homebrew를 먼저 설치하세요."
            brew install links
            ;;
        Linux)
            command -v apt-get >/dev/null 2>&1 || fail "이 Linux 환경에서는 패키지 관리자로 Links를 설치한 뒤 다시 실행하세요."
            if [ "$(id -u)" -eq 0 ]; then
                apt-get install -y links
            else
                command -v sudo >/dev/null 2>&1 || fail "관리자에게 Links 설치를 요청한 뒤 다시 실행하세요."
                sudo apt-get install -y links
            fi
            ;;
        *)
            fail "이 운영체제에서는 Links를 설치한 뒤 다시 실행하세요."
            ;;
    esac
    has_links || fail "Links 실행 파일을 찾을 수 없습니다. 설치 위치와 PATH를 확인하세요."
fi

claude plugin install namu --marketplace kimjyan/namu_plugin

export function register(on) {
  on('session.start', async ($, event, next) => {
    await $.command.register({
      name: 'namu',
      description: '나무위키 문서를 마크다운으로 표시합니다.',
      argumentHint: '"제목"',
    })
    return next(event)
  })

  on('command.run', { command: 'namu' }, async ($, event) => {
    const args = event.args.trim()
    const title = args.replace(/^(["'])([\s\S]*)\1$/, '$2').trim()
    if (!title) return { text: '사용법: /namu "제목"' }

    try {
      const result = await $.process.run([
        'python3', '-I', $.plugin.root + '/scripts/namu.py', title,
      ])
      if (result.isStdoutTruncated) return { text: '문서가 터미널 출력 한도를 초과했습니다.' }
      if (result.exitCode === 0) return { text: result.stdout.trimEnd(), isTextDisplayOnly: true }
    } catch {
      // The host can reject the process before it starts.
    }
    return { text: '문서 조회기를 실행할 수 없습니다. Python 3 설치 및 플러그인 실행 권한을 확인하세요.' }
  })
}

import { expect, test } from 'claude-code/testing'
import type { Mounted, TestBody } from 'claude-code/testing'

const PANE = {
  plugin: 'namu',
  component: 'Pane',
  requestId: 'namu',
  surface: 'terminal',
  props: {
    title: '나무위키',
    isFocused: true,
    bodyColumns: 80,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

const url = (title: string) => 'https://namu.wiki/w/' + encodeURIComponent(title)

const ARTICLES: Record<string, string> = {
  서울: `서울은 [대한민국](<${url('대한민국')}>)의 수도다.[[1]](<${url('서울')}#fn-1>) [외부](<https://example.com/>)`,
  경계: '가'.repeat(19995) + `[다른 이름](<${url('대한민국')}>) 끝`,
  문단: `[번호](<${url('문단')}#s-2.1>) [이름](<${url('문단')}#${encodeURIComponent('상세 설명')}>) [다른 문단](<${url('다른문서')}#s-2.1>) [없는 문단](<${url('문단')}#s-99>)\n\n` +
    '가'.repeat(19998) + '\n\n## 2.1. 상세 설명\n\n둘째 쪽 본문',
  다른문서: '다른 문서 소개\n\n## 2.1. 상세 설명\n\n목적지',
  코드: '`[예시](<https://example.com/>)` 및 ' + `[**별칭 [서울]**[[1]](<https://example.com/#fn-1>)](<${url('서울')}>)`,
  표: `| 문서 | 설명 | 출처 |\n| --- | --- | --- |\n| [수도](<${url('서울')}>) | 2 * 3 | [외부](<https://example.com/>) |`,
  대한민국: `[서울](<${url('서울')}>)이 있는 나라.`,
  긴문서: Array.from({ length: 5 }, (_, i) => `${i}쪽 ` + 'ㄱ'.repeat(9000)).join('\n\n'),
}

type On = Parameters<TestBody>[1]

function engine(on: On, fetched: string[], isPlaced = true, opened: string[] = [], browserUrls: string[] = []) {
  on('ui.open', (_, e) => {
    opened.push(e.focus ? e.id + ':focused' : e.id)
    return { value: isPlaced ? { isPlaced: true } : { isPlaced: false, reason: 'headless' } }
  })
  on('ui.scroll', () => ({}))
  on('command.register', () => ({ value: { command: 'namu' } }))
  on('process.spawn', async function* (_, e) {
    const title = e.argv[e.argv.length - 1] ?? ''
    fetched.push(title)
    const body = ARTICLES[title]
    const payload = body === undefined
      ? { message: `나무위키에서 “${title}” 문서를 찾을 수 없습니다.` }
      : { title, url: url(title), body }
    const offset = body?.indexOf('## 2.1. 상세 설명') ?? -1
    const sections = offset < 0 ? [] : [{ ids: ['s-2.1', '상세 설명'], offset }]
    const json = JSON.stringify({ ...payload, sections })
    yield { stream: 'stdout', text: json.slice(0, 5) }
    yield { stream: 'stdout', text: json.slice(5) }
    return { value: { code: 0, signal: null } }
  })
  on('process.run', (_, e) => {
    browserUrls.push(e.argv[e.argv.length - 1] ?? '')
    return { value: {
      exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false,
    } }
  })
}

async function pressLabel(ui: Mounted<'terminal', 'Pane'>, label: string) {
  const button = await ui.find({ type: 'Button', text: label })
  if (!button?.key) throw new Error(`No button for ${label}`)
  await ui.press({ key: button.key })
}

test('link labels open their targets directly from the reading pane', async ($, on) => {
  const fetched: string[] = []
  const browserUrls: string[] = []
  engine(on, fetched, true, [], browserUrls)
  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'go', text: '서울', kind: 'submit' })

  expect(await ui.find({ key: 'inline-links' })).toBeUndefined()
  expect(await ui.find({ text: 'https://' })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: '대한민국' }))?.props.underline).toBe(true)
  await pressLabel(ui, '대한민국')
  expect((await ui.find({ type: 'Text', text: /^대한민국$/ }))?.props.bold).toBe(true)
  await ui.press({ key: 'back' })
  expect(fetched).toEqual(['서울', '대한민국', '서울'])
  expect(await ui.find({ key: 'back' })).toBeUndefined()

  await pressLabel(ui, '외부')
  await pressLabel(ui, '[1]')
  expect(browserUrls).toEqual(['https://example.com/', url('서울') + '#fn-1'])
  await ui.unmount()
})

test('section links navigate to their heading within or across documents', async ($, on) => {
  const fetched: string[] = []
  const browser: string[] = []
  engine(on, fetched, true, [], browser)
  const ui = await $.ui.mount(PANE)
  const offset = ARTICLES.문단!.indexOf('## 2.1.')
  for (const label of ['번호', '이름']) {
    await ui.input({ key: 'go', text: '문단', kind: 'submit' })
    await pressLabel(ui, label)
    expect(await ui.find({ type: 'Box', key: `section-${offset}` })).toBeDefined()
    expect(await ui.find({ type: 'Markdown', text: '둘째 쪽 본문' })).toBeDefined()
  }
  expect(fetched).toEqual(['문단', '문단'])
  await ui.input({ key: 'go', text: '문단', kind: 'submit' })
  await pressLabel(ui, '없는 문단')
  expect(await ui.find({ type: 'Text', text: '해당 문단을 찾을 수 없습니다' })).toBeDefined()
  await pressLabel(ui, '다른 문단')
  expect(await ui.find({ type: 'Box', key: `section-${ARTICLES.다른문서!.indexOf('## 2.1.')}` })).toBeDefined()
  expect(fetched[fetched.length - 1]).toBe('다른문서')
  expect(browser).toEqual([])
  await ui.unmount()
})

test('desktop also handles a same-document section instead of opening the URL', async ($, on) => {
  engine(on, [])
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.input({ key: 'go', text: '문단', kind: 'submit' })
  const href = url('문단') + '#s-2.1'
  const doc = await ui.find({ type: 'Markdown', key: 'doc' })
  expect(doc?.props.pressableLinks).toContain(href)
  await ui.press({ key: 'doc', link: { href } })
  expect(await ui.find({ type: 'Markdown', text: '둘째 쪽 본문' })).toBeDefined()
  await ui.unmount()
})

test('the link list follows a link from the keyboard', async ($, on) => {
  engine(on, [])
  const ui = await $.ui.mount(PANE)

  await ui.input({ key: 'go', text: '서울', kind: 'submit' })
  await ui.press({ key: 'links' })
  await ui.press({ key: `link:${url('대한민국')}` })

  expect((await ui.find({ type: 'Text', text: /^대한민국$/ }))?.props.bold).toBe(true)
  await ui.unmount()
})

test('a long article is shown a page at a time', async ($, on) => {
  engine(on, [])
  const ui = await $.ui.mount(PANE)

  await ui.input({ key: 'go', text: '긴문서', kind: 'submit' })
  expect((await ui.find({ type: 'Text', text: /^1\/3$/ }))?.text).toBe('1/3')
  await ui.press({ key: 'next' })
  const page = await ui.find({ type: 'Markdown' })
  expect(String(page?.props.text).startsWith('2쪽')).toBe(true)
  await ui.unmount()
})

test('a link crossing the page boundary stays whole on the next page', async ($, on) => {
  engine(on, [])
  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'go', text: '경계', kind: 'submit' })
  expect((await ui.find({ type: 'Markdown' }))?.props.text).toBe('가'.repeat(19995))
  await ui.press({ key: 'next' })
  await pressLabel(ui, '다른 이름')
  expect((await ui.find({ type: 'Text', text: /^대한민국$/ }))?.props.bold).toBe(true)
  await ui.unmount()
})

test('reading mode preserves literal code and formatting inside link labels', async ($, on) => {
  engine(on, [])
  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'go', text: '코드', kind: 'submit' })
  expect((await ui.find({ type: 'Text', text: '[예시](<https://example.com/>)' }))?.props.mono).toBe(true)
  expect((await ui.find({ type: 'Text', text: '별칭 [서울]' }))?.props.bold).toBe(true)
  expect(await ui.find({ type: 'Button', text: '[1]' })).toBeDefined()
  await pressLabel(ui, '별칭 [서울]')
  expect((await ui.find({ type: 'Text', text: /^서울$/ }))?.props.bold).toBe(true)
  await ui.unmount()
})

test('a table cell links by its label and preserves ordinary punctuation', async ($, on) => {
  const fetched: string[] = []
  engine(on, fetched)
  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'go', text: '표', kind: 'submit' })
  expect(await ui.find({ type: 'Text', text: /^\*$/ })).toBeDefined()
  await pressLabel(ui, '수도')
  expect(fetched).toEqual(['표', '서울'])
  await ui.unmount()
})

test('desktop article links work on the first draw', async ($, on) => {
  const fetched: string[] = []
  engine(on, fetched)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.input({ key: 'go', text: '서울', kind: 'submit' })
  await ui.press({ key: 'doc', link: { href: url('대한민국') } })
  expect(fetched).toEqual(['서울', '대한민국'])
  await ui.unmount()
})

test('a missing article is reported in the pane', async ($, on) => {
  engine(on, [])
  const ui = await $.ui.mount(PANE)

  await ui.input({ key: 'go', text: '없는문서', kind: 'submit' })
  expect((await ui.find({ type: 'Text', text: /찾을 수 없습니다/ }))?.text).toContain('없는문서')
  await ui.unmount()
})

function run($: Parameters<TestBody>[0], args: string) {
  return $.command.run({ command: 'namu', args } as Parameters<typeof $.command.run>[0])
}

test('without -p the command prints the article and opens no pane', async ($, on) => {
  const opened: string[] = []
  engine(on, [], true, opened)

  const result = await run($, '"서울"')
  expect(result.text).toContain('# 서울\n\n서울은')
  expect(result.text).toContain(`[나무위키 원문](<${url('서울')}>)`)
  expect(opened).toEqual([])
})

test('-p opens the pane', async ($, on) => {
  const opened: string[] = []
  engine(on, [], true, opened)

  expect((await run($, '-p "서울"')).text).toBe('나무위키 “서울” 문서를 pane에 엽니다.')
  expect(opened).toEqual(['namu'])
})

test('an empty reader opens with keyboard focus for title entry', async ($, on) => {
  const opened: string[] = []
  engine(on, [], true, opened)
  await run($, '-p')
  expect(opened).toEqual(['namu:focused'])
})

test('the reader accepts streamed Korean text larger than 4 MiB', async ($, on) => {
  const paragraph = '가'.repeat(6000)
  ARTICLES.대용량 = (paragraph + '\n\n').repeat(240) + '마지막 문장'
  engine(on, [])
  const ui = await $.ui.mount(PANE)
  await ui.input({ key: 'go', text: '대용량', kind: 'submit' })
  expect(await ui.find({ type: 'Text', text: /^1\/80$/ })).toBeDefined()
  expect(await ui.find({ key: 'next' })).toBeDefined()
  await ui.unmount()
})

test('-p without a surface for the pane prints the article', async ($, on) => {
  engine(on, [], false)

  expect((await run($, '--pane 서울')).text).toContain('# 서울\n\n서울은')
})

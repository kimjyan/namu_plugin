import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Doc, View } from '../types'

const PANE = 'namu'
// One drawing holds at most 100000 characters, and a Markdown at most 256
// pressable links: long articles are shown a page at a time.
const PAGE_CHARS = 20000
const MAX_LINKS = 256
const HISTORY = 50
const ARTICLE = /^https:\/\/namu\.wiki\/w\/([^?#]+)/

// Change the tag when View's fields change: it declines what an earlier
// version stored, which outlives a reload.
const view = atom({ plugin: 'namu', key: 'view' } as const, {
  history: [],
  page: 0,
  isLoading: false,
  showLinks: false,
} as View, { shape: 'view-1' })

// Only the latest request may write its result.
let latest = 0

type Fetched = { doc: Doc } | { message: string }

async function fetchDoc($: EngineInterface, title: string): Promise<Fetched> {
  try {
    const result = await $.process.run([
      'python3', '-I', $.plugin.root + '/scripts/namu.py', '--json', title,
    ])
    if (result.isStdoutTruncated) return { message: '문서가 출력 한도를 초과했습니다.' }
    if (result.exitCode === 0) {
      const data = JSON.parse(result.stdout)
      if (typeof data.body === 'string') return { doc: data as Doc }
      if (typeof data.message === 'string') return { message: data.message }
    }
  } catch {
    // The host can reject the process before it starts, or print no JSON.
  }
  return { message: '문서 조회기를 실행할 수 없습니다. Python 3 설치 및 플러그인 실행 권한을 확인하세요.' }
}

/** Loads a title into the pane: `push` keeps the current one in the history. */
async function go($: EngineInterface, title: string, mode: 'push' | 'back') {
  const wanted = title.trim()
  if (!wanted) return
  const request = ++latest
  await update($, view, v => ({ ...v, isLoading: true, message: undefined }))
  const fetched = await fetchDoc($, wanted)
  if (request !== latest) return
  await update($, view, v => {
    if ('message' in fetched) return { ...v, isLoading: false, message: fetched.message }
    const history = mode === 'back'
      ? v.history.slice(0, -1)
      : v.doc ? [...v.history, v.doc.title].slice(-HISTORY) : v.history
    return { inlineLinks: v.inlineLinks, history, doc: fetched.doc, page: 0, isLoading: false, showLinks: false }
  })
  await $.ui.scroll({ in: PANE, to: 'start' }).catch(() => undefined)
}

type BodyLink = { start: number; labelEnd: number; end: number; href: string }

/** Read the [label](<href>) form emitted by namu.py, skipping literal code. */
function bodyLinks(body: string): BodyLink[] {
  const links: BodyLink[] = []
  const brackets: number[] = []
  const tokens = /(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)|\[|\](?:\(<(https?:\/\/[^>]+)>\))?/g
  for (const match of body.matchAll(tokens)) {
    const at = match.index
    if (match[0] === '[') {
      brackets.push(at)
    } else if (match[0].startsWith(']')) {
      const start = brackets.pop()
      const href = match[2]
      if (start !== undefined && href) {
        links.push({ start, labelEnd: at, end: at + match[0].length, href })
      }
    }
  }
  return links.sort((a, b) => a.start - b.start)
}

// A footnote can sit inside another link's label. Remove both pairs of
// delimiters in source order so the nested label also survives.
function readingText(body: string, start: number, end: number, links: BodyLink[]) {
  const hidden = links.flatMap(link => [
    { from: link.start, to: link.start + 1 },
    { from: link.labelEnd, to: link.end },
  ]).sort((a, b) => a.from - b.from)
  let text = ''
  for (const { from, to } of hidden) {
    text += body.slice(start, from)
    start = to
  }
  return text + body.slice(start, end)
}

type PanePage = { reading: string; markdown: string; links: BodyLink[] }

function pages(body: string): PanePage[] {
  const links = bodyLinks(body)
  const result: PanePage[] = []
  let index = 0
  let start = 0
  while (start < body.length) {
    let end = Math.min(start + PAGE_CHARS, body.length)
    if (end < body.length) {
      const paragraph = body.slice(start, end + 2).lastIndexOf('\n\n')
      if (paragraph > 0) end = start + paragraph
    }
    const pageLinks: BodyLink[] = []
    while (index < links.length && links[index]!.start < end) {
      const link = links[index]!
      if (link.end > end && link.start > start) {
        end = link.start
        break
      }
      end = Math.max(end, link.end)
      pageLinks.push(link)
      index++
    }
    result.push({ reading: readingText(body, start, end, pageLinks), markdown: body.slice(start, end), links: pageLinks })
    start = body.startsWith('\n\n', end) ? end + 2 : end
  }
  return result
}

/** The article a namu.wiki link opens, or undefined for any other link. */
export function articleTitle(href: string): string | undefined {
  const match = ARTICLE.exec(href)
  if (!match) return undefined
  try {
    return match[1] ? decodeURIComponent(match[1]) : undefined
  } catch {
    return undefined
  }
}

/** The other articles a page links to, once each, in order. */
function articleLinks(bodyLinks: BodyLink[], self: string) {
  const titles = new Set<string>()
  const links: { href: string; title: string }[] = []
  for (const { href } of bodyLinks) {
    const title = articleTitle(href)
    if (!title || title === self || titles.has(title)) continue
    titles.add(title)
    links.push({ href, title })
  }
  return links
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'namu',
      description: '나무위키 문서를 마크다운으로 표시합니다. -p를 주면 pane에서 링크를 따라 읽습니다.',
      argumentHint: '[-p] "제목"',
    })
    return next(e)
  })

  on('command.run', { command: 'namu' }, async ($, e) => {
    const flag = /^(?:-p|--pane)(?:\s+|$)/
    const args = e.args.trim()
    const inPane = flag.test(args)
    const title = args.replace(flag, '').replace(/^(["'])([\s\S]*)\1$/, '$2').trim()

    if (inPane) {
      const { isPlaced } = await $.ui
        .open({ id: PANE, title: '나무위키', focus: true, closeOnEscape: true })
        .catch(() => ({ isPlaced: false }))
      if (isPlaced) {
        if (title) void go($, title, 'push').catch(() => undefined)
        return {
          text: title ? `나무위키 “${title}” 문서를 pane에 엽니다.` : '나무위키 pane을 열었습니다.',
          isTextDisplayOnly: true,
        }
      }
      // No surface draws a pane here (claude -p, an SDK host): print it instead.
    }

    if (!title) return { text: '사용법: /namu "제목" (pane으로 열기: /namu -p "제목")' }
    const fetched = await fetchDoc($, title)
    if ('message' in fetched) return { text: fetched.message, isTextDisplayOnly: true }
    const { doc } = fetched
    return {
      text: `# ${doc.title}\n\n${doc.body}\n\n[나무위키 원문](<${doc.url}>)`,
      isTextDisplayOnly: true,
    }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Link, Markdown, Input } = $.ui.resolve(e)
    const v = await read($, view)
    const doc = v.doc
    const all = doc ? pages(doc.body) : []
    const page = Math.min(v.page, Math.max(0, all.length - 1))
    const content = all[page]
    const links = doc && content ? articleLinks(content.links, doc.title) : []
    const back = v.history[v.history.length - 1]

    const turn = async (to: number) => {
      await update($, view, s => ({ ...s, page: to }))
      await $.ui.scroll({ in: PANE, to: 'start' }).catch(() => undefined)
    }
    const toggleLinks = () => update($, view, s => ({ ...s, showLinks: !s.showLinks }))

    return (
      <Box flexDirection="column">
        <Box flexDirection="row" gap={1} flexWrap="wrap">
          {back && <Button key="back" hotkey="b" onPress={() => go($, back, 'back')}>{`← ${back}`}</Button>}
          {doc && <Text bold>{doc.title}</Text>}
          {all.length > 1 && (
            <Button key="prev" hotkey="," dimColor={page === 0} onPress={() => turn(Math.max(0, page - 1))}>이전</Button>
          )}
          {all.length > 1 && <Text dimColor>{`${page + 1}/${all.length}`}</Text>}
          {all.length > 1 && (
            <Button key="next" hotkey="." dimColor={page === all.length - 1} onPress={() => turn(Math.min(all.length - 1, page + 1))}>다음</Button>
          )}
          {doc && (
            <Button key="links" hotkey="l" onPress={toggleLinks}>{v.showLinks ? '본문' : `링크 ${links.length}`}</Button>
          )}
          {doc && !v.showLinks && (
            <Button key="inline-links" onPress={() => update($, view, s => ({ ...s, inlineLinks: !s.inlineLinks }))}>
              {v.inlineLinks ? '본문 링크 끄기' : '본문 링크 켜기'}
            </Button>
          )}
          {doc && (v.showLinks || v.inlineLinks) && <Text><Link href={doc.url}>원문</Link></Text>}
          {v.isLoading && <Text dimColor>불러오는 중…</Text>}
        </Box>
        <Box flexDirection="column" overflowY="scroll">
          {v.message && <Text color="red">{v.message}</Text>}
          {!doc && !v.message && !v.isLoading && <Text dimColor>아래 입력란에 문서 제목을 입력하세요.</Text>}
          {doc && v.showLinks && links.length === 0 && <Text dimColor>이 쪽에는 다른 문서 링크가 없습니다.</Text>}
          {doc && v.showLinks && links.map(link => (
            <Button key={`link:${link.href}`} plain onPress={() => go($, link.title, 'push')}>{link.title}</Button>
          ))}
          {content && !v.showLinks && !v.inlineLinks && <Markdown key="doc" text={content.reading} />}
          {content && !v.showLinks && v.inlineLinks && (
            <Markdown
              key="doc"
              text={content.markdown}
              pressableLinks={links.slice(0, MAX_LINKS).map(link => link.href)}
              onLinkPress={link => {
                const title = articleTitle(link.href)
                return title ? go($, title, 'push') : undefined
              }}
            />
          )}
        </Box>
        <Input key="go" placeholder="문서 제목으로 이동 (Enter)" submitLabel="이동" onSubmit={title => go($, title, 'push')} />
      </Box>
    )
  })
}

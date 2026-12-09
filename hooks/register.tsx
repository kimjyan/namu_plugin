import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { articleBody } from './article-body'
import type { BodyLink } from './article-body'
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
// Scroll events report the clamped destination. Let the last rows be seen
// before another wheel tick at that edge turns the page.
let edgeDirection = 0

type Fetched = { doc: Doc } | { message: string }

async function fetchDoc($: EngineInterface, title: string): Promise<Fetched> {
  try {
    const output = $.process.spawn({ argv: [
      'python3', '-I', $.plugin.root + '/scripts/namu.py', '--json', title,
    ] })
    const chunks: string[] = []
    for await (const chunk of output) {
      if (chunk.stream === 'stdout') chunks.push(chunk.text)
    }
    if ((await output.result).code === 0) {
      const data = JSON.parse(chunks.join(''))
      if (typeof data.body === 'string') return { doc: data as Doc }
      if (typeof data.message === 'string') return { message: data.message }
    }
  } catch {
    // The host can reject the process before it starts, or print no JSON.
  }
  return { message: '문서 조회기를 실행할 수 없습니다. Python 3 설치 및 플러그인 실행 권한을 확인하세요.' }
}

/** Loads a title into the pane: `push` keeps the current one in the history. */
async function go($: EngineInterface, title: string, mode: 'push' | 'back', fragment?: string) {
  const wanted = title.trim()
  if (!wanted) return
  edgeDirection = 0
  const request = ++latest
  const current = await read($, view)
  const same = fragment !== undefined && current.doc &&
    (wanted === current.doc.title || wanted === articleTitle(current.doc.url))
  let fetched: Fetched
  if (same && current.doc?.sections) {
    fetched = { doc: current.doc }
  } else {
    await update($, view, v => ({ ...v, isLoading: true, message: undefined }))
    fetched = await fetchDoc($, wanted)
  }
  if (request !== latest) return
  if ('message' in fetched) {
    const message = fetched.message
    await update($, view, v => ({ ...v, isLoading: false, message }))
    return
  }
  const doc = fetched.doc
  const target = fragment ? doc.sections?.find(section => section.ids.includes(fragment)) : undefined
  const missing = !!fragment && !target
  const page = target
    ? articlePages(doc).findIndex(part => part.start <= target.offset && target.offset < part.start + part.markdown.length)
    : same && missing ? current.page : 0
  await update($, view, v => {
    const history = mode === 'back' ? v.history.slice(0, -1)
      : v.doc && !same ? [...v.history, v.doc.title].slice(-HISTORY) : v.history
    return { history, doc, page: Math.max(0, page), isLoading: false, showLinks: false,
      message: missing ? '문서에서 해당 문단을 찾을 수 없습니다.' : undefined }
  })
  if (request === latest && !(same && missing)) {
    await $.ui.scroll({ in: PANE, to: target ? { key: `section-${target.offset}` } : 'start', block: 'start' })
      .catch(() => undefined)
  }
}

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

type PanePage = { start: number; markdown: string; links: BodyLink[] }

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
    result.push({ start, markdown: body.slice(start, end), links: pageLinks })
    start = body.startsWith('\n\n', end) ? end + 2 : end
  }
  return result
}

// Scrolling redraws the pane for every move. Index an article only once.
let indexed: { body: string; pages: PanePage[] } | undefined
function articlePages(doc: Doc) {
  if (indexed?.body !== doc.body) indexed = { body: doc.body, pages: pages(doc.body) }
  return indexed.pages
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

// Footnotes use the original site's footnote view. Section IDs may be numeric
// (s-2.1) or a percent-encoded heading name.
function sectionFragment(href: string) {
  const hash = href.indexOf('#')
  if (hash < 0) return undefined
  const raw = href.slice(hash + 1)
  try {
    const id = decodeURIComponent(raw)
    return /^(?:r?fn)-/.test(id) ? undefined : id
  } catch {
    return raw
  }
}

function sectionParts(page: PanePage, doc: Doc) {
  const end = page.start + page.markdown.length
  const starts = new Set([page.start])
  for (const section of doc.sections ?? []) {
    if (section.offset > page.start && section.offset < end) starts.add(section.offset)
  }
  const offsets = [...starts].sort((a, b) => a - b)
  return offsets.map((start, i) => {
    const stop = offsets[i + 1] ?? end
    return { start, markdown: doc.body.slice(start, stop).trimEnd(),
      links: page.links.filter(link => link.start >= start && link.end <= stop) }
  })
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
        .open({ id: PANE, title: '나무위키', ...(!title && { focus: true }) })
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

  on('ui.scroll', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    const direction = Math.sign(e.by)
    const bottom = Math.max(0, e.contentRows - e.bodyRows)
    if (e.origin.kind !== 'person' || !direction ||
        e.offset !== (direction > 0 ? bottom : 0)) {
      edgeDirection = 0
      return next(e)
    }
    if (bottom > 0 && edgeDirection !== direction) {
      edgeDirection = direction
      return next(e)
    }
    const current = await read($, view)
    const page = current.page + direction
    if (!current.doc || current.showLinks || current.isLoading ||
        page < 0 || page >= articlePages(current.doc).length) return next(e)
    edgeDirection = 0
    await update($, view, v => v.doc?.url === current.doc?.url && v.page === current.page && !v.isLoading && !v.showLinks
      ? { ...v, page } : v)
    return next({ ...e, offset: direction > 0 ? 0 : Number.MAX_SAFE_INTEGER })
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const elements = $.ui.resolve(e)
    const { Box, Text, Button, Link, Markdown, Input } = elements
    const v = await read($, view)
    const doc = v.doc
    const all = doc ? articlePages(doc) : []
    const page = Math.min(v.page, Math.max(0, all.length - 1))
    const content = all[page]
    const links = doc && content ? articleLinks(content.links, doc.title) : []
    const back = v.history[v.history.length - 1]

    const turn = async (to: number) => {
      edgeDirection = 0
      await update($, view, s => ({ ...s, page: to }))
      await $.ui.scroll({ in: PANE, to: 'start' }).catch(() => undefined)
    }
    const openLink = async (href: string) => {
      const title = articleTitle(href)
      const fragment = sectionFragment(href)
      if (title && (fragment !== undefined || title !== doc?.title)) {
        return go($, title, 'push', fragment)
      }
      // Only HTTP(S) destinations from bodyLinks reach this user-initiated action.
      try {
        const opened = await $.process.run(['python3', '-I', '-c',
          'import sys, webbrowser; sys.exit(0 if webbrowser.open_new_tab(sys.argv[1]) else 1)', href])
        if (opened.exitCode === 0) return
      } catch { /* Report the same failure if the host rejects the launch. */ }
      await update($, view, s => ({ ...s, message: '브라우저에서 링크를 열 수 없습니다.' }))
    }
    const toggleLinks = () => {
      edgeDirection = 0
      return update($, view, s => ({ ...s, showLinks: !s.showLinks }))
    }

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
          {doc && v.showLinks && <Text><Link href={doc.url}>원문</Link></Text>}
          {v.isLoading && <Text dimColor>불러오는 중…</Text>}
        </Box>
        <Box flexDirection="column" overflowY="scroll">
          {v.message && <Text color="red">{v.message}</Text>}
          {!doc && !v.message && !v.isLoading && <Text dimColor>아래 입력란에 문서 제목을 입력하세요.</Text>}
          {doc && v.showLinks && links.length === 0 && <Text dimColor>이 쪽에는 다른 문서 링크가 없습니다.</Text>}
          {doc && v.showLinks && links.map(link => (
            <Button key={`link:${link.href}`} plain onPress={() => openLink(link.href)}>{link.title}</Button>
          ))}
          {doc && content && !v.showLinks && sectionParts(content, doc).map((part, i) => (
            <Box key={`section-${part.start}`} flexDirection="column" marginTop={i ? 1 : 0}>
              {e.surface === 'terminal'
                ? articleBody(elements, part.markdown, part.links, part.start, openLink)
                : <Markdown
                    key={i === 0 ? 'doc' : `doc-${part.start}`}
                    text={part.markdown}
                    pressableLinks={[...new Set(part.links.map(link => link.href))].filter(href => {
                      const title = articleTitle(href)
                      return title && (title !== doc.title || sectionFragment(href) !== undefined)
                    }).slice(0, MAX_LINKS)}
                    onLinkPress={link => openLink(link.href)}
                  />}
            </Box>
          ))}
        </Box>
        <Input key="go" placeholder="문서 제목으로 이동 (Enter)" submitLabel="이동" onSubmit={title => go($, title, 'push')} />
      </Box>
    )
  })
}

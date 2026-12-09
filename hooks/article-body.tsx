import type { Elements, RenderElement } from 'claude-code'

export type BodyLink = { start: number; labelEnd: number; end: number; href: string }
type BodyElements = Pick<Elements['terminal'], 'Box' | 'Text' | 'Button' | 'Markdown'>

// namu.py strips control characters from source text. These temporary marks
// retain the link boundaries while splitting the Markdown into blocks and cells.
const MARK = '\x1e'

export function articleBody(
  { Box, Text, Button, Markdown }: BodyElements,
  markdown: string,
  links: BodyLink[],
  start: number,
  open: (href: string) => Promise<unknown>,
) {
  if (!links.length) return <Markdown text={markdown} />
  const edits = links.flatMap((link, i) => [
    { at: link.start - start, end: link.start + 1 - start, mark: MARK + i + ';' },
    { at: link.labelEnd - start, end: link.end - start, mark: MARK + '/;' },
  ]).sort((a, b) => a.at - b.at)
  let marked = ''
  let cursor = 0
  for (const edit of edits) {
    marked += markdown.slice(cursor, edit.at) + edit.mark
    cursor = edit.end
  }
  marked += markdown.slice(cursor)

  let key = 0
  const active: number[] = []
  function line(text: string, heading = false) {
    let bold = false
    let italic = false
    const parts: RenderElement[] = []
    // Consume literal code before interpreting emphasis or link markers.
    for (const match of text.matchAll(/(`+)(?!`)(.*?)\1(?!`)|\x1e(\d+|\/);|\*\*|\*|[^*`\x1e]+|./g)) {
      const token = match[0]
      if (match[3] !== undefined) {
        if (match[3] === '/') active.pop()
        else active.push(Number(match[3]))
        continue
      }
      if (token === '**' || token === '*') {
        const enabled = token === '**' ? bold : italic
        const next = match.index + token.length
        const opens = /\S/.test(text.charAt(next)) && text.indexOf(token, next) !== -1
        if (enabled || opens) {
          if (token === '**') bold = !bold
          else italic = !italic
          continue
        }
      }
      const literal = match[2] ?? token
      const id = active[active.length - 1]
      if (id !== undefined) {
        const href = links[id]!.href
        parts.push(
          <Button key={`body-link-${start}-${key++}`} plain onPress={() => open(href)}>
            <Text underline color="cyan" bold={bold || heading} italic={italic}>{literal}</Text>
          </Button>,
        )
      } else {
        // Word-sized flex items wrap around a link, including in narrow panes.
        for (const word of literal.match(/\S+\s*|\s+/g) ?? []) {
          parts.push(<Text bold={bold || heading} italic={italic} mono={match[1] !== undefined}>{word}</Text>)
        }
      }
    }
    return <Box flexDirection="row" flexWrap="wrap">{parts}</Box>
  }

  const blocks: RenderElement[] = []
  let plain: string[] = []
  function flushMarkdown() {
    if (plain.length) blocks.push(<Markdown text={plain.join('\n\n')} />)
    plain = []
  }
  for (const block of marked.split('\n\n')) {
    if (!block.includes(MARK) && !active.length) {
      plain.push(block)
      continue
    }
    flushMarkdown()
    const rows = block.split('\n')
    if (rows[1] && /^\|(?:\s*---\s*\|)+$/.test(rows[1])) {
      // The converter normalizes every row to the same number of cells.
      blocks.push(<Box flexDirection="column">{rows.filter((_, i) => i !== 1).map((row, i) => (
        <Box flexDirection="row">{row.slice(1, -1).split(/(?<!\\)\|/).map(cell => (
          <Box width={0} flexGrow={1} paddingRight={1}>{line(cell.trim().replace(/\\\|/g, '|'), i === 0)}</Box>
        ))}</Box>
      ))}</Box>)
    } else {
      blocks.push(<Box flexDirection="column">{rows.map(row => {
        const heading = /^#{1,6} /.exec(row)
        return line(heading ? row.slice(heading[0].length) : row.replace(/^(\s*)- /, '$1• '), !!heading)
      })}</Box>)
    }
  }
  flushMarkdown()
  return <Box flexDirection="column" gap={1}>{blocks}</Box>
}

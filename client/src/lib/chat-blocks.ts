// Special blocks the AI can put in a reply, and helpers for code blocks.
//
//   ```file:report.pdf      a file the user can download (pdf, docx, xlsx, pptx,
//   ...content...            zip, or any text format). See file-builders.ts.
//   ```
//
//   ```poll                 a question with 2-6 options, shown as a tap panel
//   {"question":"...","options":["...","..."]}
//   ```
//
// Everything else in the reply stays ordinary markdown. A block that has not
// closed yet (the reply is still streaming) comes back with `pending: true` so
// the screen can show "making the file…" instead of half a document.

export type Segment =
  | { type: 'text'; text: string }
  | { type: 'file'; name: string; content: string; pending: boolean }
  | { type: 'poll'; question: string; options: string[]; pending: boolean }

const FENCE_OPEN = /^\s*(`{3,}|~{3,})\s*(.*)$/

export function splitBlocks(src: string): Segment[] {
  const lines = src.split('\n')
  const out: Segment[] = []
  let text: string[] = []

  const flushText = () => {
    const joined = text.join('\n')
    if (joined.trim()) out.push({ type: 'text', text: joined })
    text = []
  }

  let i = 0
  while (i < lines.length) {
    const open = FENCE_OPEN.exec(lines[i])
    if (!open) {
      text.push(lines[i])
      i++
      continue
    }
    const marker = open[1]
    const info = open[2].trim()
    // Find the closing fence: same character, at least as long.
    let j = i + 1
    let closed = false
    while (j < lines.length) {
      const t = lines[j].trim()
      if (t.length >= marker.length && t[0] === marker[0] && /^[`~]+$/.test(t)) {
        closed = true
        break
      }
      j++
    }
    const body = lines.slice(i + 1, closed ? j : lines.length).join('\n')
    const rawBlock = lines.slice(i, closed ? j + 1 : lines.length).join('\n')

    const isFile = /^file:/i.test(info)
    const isPoll = /^poll$/i.test(info)

    if (isFile) {
      const name = cleanFileName(info.slice(5))
      if (name) {
        flushText()
        out.push({ type: 'file', name, content: body, pending: !closed })
      } else {
        text.push(rawBlock)
      }
    } else if (isPoll) {
      const poll = parsePoll(body)
      if (!closed) {
        flushText()
        out.push({ type: 'poll', question: '', options: [], pending: true })
      } else if (poll) {
        flushText()
        out.push({ type: 'poll', question: poll.question, options: poll.options, pending: false })
      } else {
        text.push(rawBlock)
      }
    } else {
      text.push(rawBlock)
    }
    i = closed ? j + 1 : lines.length
  }
  flushText()
  return out
}

export function cleanFileName(raw: string): string {
  const name = raw
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 80)
  return /\.[A-Za-z0-9]{1,6}$/.test(name) ? name : ''
}

export function parsePoll(body: string): { question: string; options: string[] } | null {
  const text = body.trim()
  if (!text) return null
  try {
    const data = JSON.parse(text) as { question?: unknown; options?: unknown }
    const question = typeof data.question === 'string' ? data.question.trim() : ''
    const options = Array.isArray(data.options)
      ? data.options.filter((o): o is string => typeof o === 'string' && o.trim() !== '').map(o => o.trim())
      : []
    if (question && options.length >= 2) return { question, options: options.slice(0, 6) }
  } catch {
    /* fall through to the plain-text form */
  }
  const rows = text.split('\n').map(l => l.trim()).filter(Boolean)
  const question = (rows[0] ?? '').replace(/^question:\s*/i, '')
  const options = rows.slice(1).map(l => l.replace(/^([-*•]|\d+[.)])\s*/, '').trim()).filter(Boolean)
  return question && options.length >= 2 ? { question, options: options.slice(0, 6) } : null
}

// ── Code blocks ─────────────────────────────────────────────────────────────

const EXT_BY_LANGUAGE: Record<string, string> = {
  javascript: 'js', js: 'js', jsx: 'jsx', typescript: 'ts', ts: 'ts', tsx: 'tsx', python: 'py', py: 'py',
  html: 'html', css: 'css', scss: 'scss', json: 'json', java: 'java', c: 'c', cpp: 'cpp', 'c++': 'cpp',
  csharp: 'cs', cs: 'cs', go: 'go', rust: 'rs', rs: 'rs', php: 'php', ruby: 'rb', rb: 'rb', bash: 'sh',
  sh: 'sh', shell: 'sh', zsh: 'sh', sql: 'sql', markdown: 'md', md: 'md', yaml: 'yml', yml: 'yml', xml: 'xml',
  svg: 'svg', kotlin: 'kt', swift: 'swift', dart: 'dart', csv: 'csv', powershell: 'ps1', ps1: 'ps1', r: 'r',
  lua: 'lua', toml: 'toml', ini: 'ini', dockerfile: 'dockerfile', text: 'txt', txt: 'txt', plaintext: 'txt',
}

export function extensionForLanguage(language: string): string {
  return EXT_BY_LANGUAGE[language.toLowerCase()] ?? 'txt'
}

export interface CodeBlockInfo {
  language: string
  code: string
}

/** Ordinary code fences of a reply, in order; file and poll blocks excluded. */
export function codeBlocksOf(markdown: string): CodeBlockInfo[] {
  const blocks: CodeBlockInfo[] = []
  const lines = markdown.split('\n')
  let i = 0
  while (i < lines.length) {
    const open = FENCE_OPEN.exec(lines[i])
    if (!open) {
      i++
      continue
    }
    const marker = open[1]
    const info = open[2].trim()
    let j = i + 1
    while (j < lines.length) {
      const t = lines[j].trim()
      if (t.length >= marker.length && t[0] === marker[0] && /^[`~]+$/.test(t)) break
      j++
    }
    const closed = j < lines.length
    const language = (info.split(/\s+/)[0] ?? '').toLowerCase()
    if (closed && !/^file:/i.test(info) && !/^poll$/i.test(info) && lines.slice(i + 1, j).join('\n').trim()) {
      blocks.push({ language, code: lines.slice(i + 1, j).join('\n') })
    }
    i = closed ? j + 1 : lines.length
  }
  return blocks
}

// A comment on the first line often names the file: "// app.js", "# main.py",
// "<!-- index.html -->", "/* style.css */".
const NAME_HINT = /^\s*(?:\/\/|#|--|\/\*|<!--)\s*(?:file(?:name)?\s*:\s*)?([\w./-]+\.[A-Za-z0-9]{1,6})\s*(?:\*\/|-->)?\s*$/i

export function guessCodeFileName(language: string, code: string, index: number, used: Set<string> = new Set()): string {
  const first = code.split('\n', 1)[0] ?? ''
  const hint = NAME_HINT.exec(first)?.[1]
  const base = hint ? (hint.split('/').pop() as string) : `code-${index + 1}.${extensionForLanguage(language)}`
  let name = cleanFileName(base) || `code-${index + 1}.txt`
  if (used.has(name)) {
    const dot = name.lastIndexOf('.')
    name = `${name.slice(0, dot)}-${index + 1}${name.slice(dot)}`
  }
  used.add(name)
  return name
}

/** Greeting for the home screen: "Good evening, Suman". */
export function greetingFor(date: Date, name: string): string {
  const h = date.getHours()
  const part = h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : h < 21 ? 'Good evening' : 'Good night'
  const who = name.trim()
  return who ? `${part}, ${who}` : part
}

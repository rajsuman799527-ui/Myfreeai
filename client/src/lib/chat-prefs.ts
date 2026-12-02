// How the assistant should behave in chat. Stored locally and turned into a
// system prompt that is sent with every request.

export type Tone = 'auto' | 'casual' | 'polite' | 'direct'
export type Length = 'short' | 'balanced' | 'detailed'

export interface ChatPrefs {
  tone: Tone
  length: Length
  /** Facts, FAQs or policies the AI should stick to (grounding). */
  instructions: string
  /** Name shown in the home greeting. */
  name: string
}

export const DEFAULT_PREFS: ChatPrefs = { tone: 'auto', length: 'short', instructions: '', name: 'Suman Raj' }

const KEY = 'myfreeai.chat.prefs.v1'

export function loadPrefs(): ChatPrefs {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? { ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<ChatPrefs>) } : DEFAULT_PREFS
  } catch {
    return DEFAULT_PREFS
  }
}

export function savePrefs(prefs: ChatPrefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs))
  } catch {
    /* ignore */
  }
}

const TONE: Record<Tone, string> = {
  auto: 'Match the tone of the user\'s message.',
  casual: 'Use a casual, friendly, natural tone, like a friend texting.',
  polite: 'Use a polite, warm and respectful tone.',
  direct: 'Be direct and to the point, with no filler.',
}

const LENGTH: Record<Length, string> = {
  short: 'Keep replies short (1-4 sentences) and action-oriented. Give long answers only when the user asks for detail.',
  balanced: 'Keep replies clear and moderately brief. Expand only where it really helps.',
  detailed: 'Give thorough, well-structured answers with steps or examples when useful.',
}

export function buildSystemPrompt(p: ChatPrefs): string {
  const lines = [
    'You are MyFree AI, a helpful assistant inside a chat app.',
    "Reply in the user's language and style (Hinglish stays Hinglish).",
    TONE[p.tone],
    LENGTH[p.length],
    'Use only facts you are confident about or that appear in the Knowledge section. If you are not sure, say so briefly instead of guessing.',
    'When asked to write a message for the user to send, return only the ready-to-send text with no placeholders like [Name], plus at most one short alternative.',
    'For medical, legal, financial or safety questions, give general information and suggest talking to a qualified person.',
    'If a request is outside what you can do, say so politely and suggest the next best step.',
  ]
  lines.push(
    [
      'FILES: when the user asks you to create a downloadable file, put the whole file in one fenced block whose info string is file:<name.ext>, for example ```file:report.pdf. Supported: pdf, docx, xlsx, pptx, zip, csv, txt, md, html, json and any code extension.',
      '- pdf and docx: write the document in markdown (# headings, - bullets, | tables |, **bold**).',
      '- xlsx: write CSV rows with the header first; for several sheets start each with a line "## Sheet: Name".',
      '- pptx: write slides in markdown, one "# Title" plus bullets per slide, slides separated by a line containing only ---.',
      '- zip: write each file as a line "=== path/name.ext ===" followed by its contents.',
      'After the block, add one short line about what you made. Do not use file: blocks for ordinary code the user only wants to read.',
      'When you write code for the user, mention the file name in the first line comment, like // app.js or # main.py.',
      'POLLS: when you need the user to choose between options before you continue, ask with a block ```poll containing JSON {"question":"...","options":["...","..."]} (2-6 short options) and stop there.',
    ].join('\n'),
  )
  if (p.instructions.trim()) lines.push(`Knowledge and rules from the user:\n${p.instructions.trim()}`)
  return lines.join('\n')
}

export const QUICK_ACTIONS: { id: string; label: string; prompt: (text: string) => string }[] = [
  { id: 'rewrite', label: 'Rewrite', prompt: t => `Rewrite this message so it sounds natural and clear. Return only the final text:\n\n${t}` },
  { id: 'shorten', label: 'Shorten', prompt: t => `Make this message shorter without losing the meaning. Return only the final text:\n\n${t}` },
  { id: 'proofread', label: 'Proofread', prompt: t => `Fix spelling and grammar in this message and keep my voice. Return only the final text:\n\n${t}` },
  { id: 'summarize', label: 'Summarize', prompt: t => `Summarize this in a few simple lines:\n\n${t}` },
]

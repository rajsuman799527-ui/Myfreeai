// How the assistant should behave in chat. Stored locally and turned into a
// system prompt that is sent with every request.

export type Tone = 'auto' | 'casual' | 'polite' | 'direct'
export type Length = 'short' | 'balanced' | 'detailed'

export interface ChatPrefs {
  tone: Tone
  length: Length
  /** Facts, FAQs or policies the AI should stick to (grounding). */
  instructions: string
}

export const DEFAULT_PREFS: ChatPrefs = { tone: 'auto', length: 'short', instructions: '' }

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
  if (p.instructions.trim()) lines.push(`Knowledge and rules from the user:\n${p.instructions.trim()}`)
  return lines.join('\n')
}

export const QUICK_ACTIONS: { id: string; label: string; prompt: (text: string) => string }[] = [
  { id: 'rewrite', label: 'Rewrite', prompt: t => `Rewrite this message so it sounds natural and clear. Return only the final text:\n\n${t}` },
  { id: 'shorten', label: 'Shorten', prompt: t => `Make this message shorter without losing the meaning. Return only the final text:\n\n${t}` },
  { id: 'proofread', label: 'Proofread', prompt: t => `Fix spelling and grammar in this message and keep my voice. Return only the final text:\n\n${t}` },
  { id: 'summarize', label: 'Summarize', prompt: t => `Summarize this in a few simple lines:\n\n${t}` },
]

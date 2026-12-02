// Local chat history for the MyFree AI chat screen. Everything stays in the
// browser (localStorage) so a conversation costs the server nothing.

export interface ChatMsg {
  id: string
  role: 'user' | 'assistant'
  content: string
  error?: boolean
  /** "provider/model" the router actually used, from the X-Routed-Via header. */
  via?: string
  /** Round-trip time in milliseconds. */
  ms?: number
  /** What the bubble shows when it differs from `content` (e.g. attached text files are hidden). */
  shown?: string
  /** Names of files attached to a user message. */
  attachNames?: string[]
  /** Attached images as data URIs. Kept in memory only, never written to storage. */
  images?: string[]
  /** The model's thinking text, when the provider sends it. */
  reasoning?: string
  /** True when a web search ran before this answer. */
  searched?: boolean
  /** Sources found by that web search. */
  sources?: { title: string; url: string }[]
  /** Milliseconds the web search took. */
  searchMs?: number
}

export interface Chat {
  id: string
  title: string
  model: string
  messages: ChatMsg[]
  updatedAt: number
  pinned?: boolean
}

const KEY = 'myfreeai.chats.v1'
const MODEL_KEY = 'myfreeai.chat.model'
const MAX_CHATS = 80

export function newId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36)
}

export function loadChats(): Chat[] {
  try {
    const raw = localStorage.getItem(KEY)
    const parsed = raw ? (JSON.parse(raw) as Chat[]) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function saveChats(chats: Chat[]): void {
  try {
    const trimmed = chats
      .filter(c => c.messages.length > 0)
      .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt)
      .slice(0, MAX_CHATS)
    const lean = trimmed.map(c => ({
      ...c,
      messages: c.messages.map(m => {
        if (!m.images) return m
        const { images: _images, ...rest } = m
        return rest
      }),
    }))
    localStorage.setItem(KEY, JSON.stringify(lean))
  } catch {
    /* storage full or unavailable: history is best-effort */
  }
}

export function loadModel(): string {
  try {
    return localStorage.getItem(MODEL_KEY) || 'auto'
  } catch {
    return 'auto'
  }
}

export function saveModel(model: string): void {
  try {
    localStorage.setItem(MODEL_KEY, model)
  } catch {
    /* ignore */
  }
}

export function titleFrom(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > 44 ? `${clean.slice(0, 44)}…` : clean || 'New chat'
}

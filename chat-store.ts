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
}

export interface Chat {
  id: string
  title: string
  model: string
  messages: ChatMsg[]
  updatedAt: number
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
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_CHATS)
    localStorage.setItem(KEY, JSON.stringify(trimmed))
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

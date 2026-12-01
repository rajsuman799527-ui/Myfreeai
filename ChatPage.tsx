import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  History,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { copyText } from '@/lib/clipboard'
import { readChatStream } from '@/lib/playground-stream'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import {
  loadChats,
  loadModel,
  newId,
  saveChats,
  saveModel,
  titleFrom,
  type Chat,
  type ChatMsg,
} from '@/lib/chat-store'
import { buildSystemPrompt, loadPrefs, QUICK_ACTIONS, savePrefs, type ChatPrefs, type Tone } from '@/lib/chat-prefs'
import type { FallbackEntry } from '@/lib/routing'
import type { ApiKey } from '../../../shared/types'
import { BrandLogo } from '@/components/brand-logo'
import { Markdown } from '@/components/markdown'

const SUGGESTIONS = [
  { emoji: '✨', title: 'Kuch creative likho', prompt: 'Ek chhoti, mazedaar kahani likho jo ek robot aur ek chidiya ke baare mein ho.' },
  { emoji: '💻', title: 'Code mein help', prompt: 'React mein ek premium animated login form ka code likho.' },
  { emoji: '🧠', title: 'Simple samjhao', prompt: 'Black holes ko ek 10 saal ke bacche ko samjhao, Hinglish mein.' },
  { emoji: '🚀', title: 'Plan banao', prompt: 'Mere liye ek 7 din ka productivity plan banao jo easily follow ho sake.' },
]

interface ModelOption {
  value: string
  label: string
  platform: string
}

function useModelOptions(): ModelOption[] {
  const { data = [] } = useQuery<FallbackEntry[]>({
    queryKey: ['fallback'],
    queryFn: () => apiFetch('/api/fallback'),
  })
  return useMemo(() => {
    const seen = new Set<string>()
    const out: ModelOption[] = []
    for (const e of data) {
      if (!e.enabled) continue
      const value = e.canonicalId ?? e.modelId
      if (seen.has(value)) continue
      seen.add(value)
      out.push({ value, label: e.displayName || e.modelId, platform: e.platform })
    }
    return out.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }))
  }, [data])
}

export default function ChatPage() {
  const [chats, setChats] = useState<Chat[]>(() => loadChats())
  const [activeId, setActiveId] = useState<string>(() => newId())
  const [model, setModel] = useState<string>(() => loadModel())
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [modelOpen, setModelOpen] = useState(false)
  const [modelQuery, setModelQuery] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [prefs, setPrefs] = useState<ChatPrefs>(() => loadPrefs())
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs

  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const followRef = useRef(true)
  const chatsRef = useRef(chats)
  chatsRef.current = chats

  const active = chats.find(c => c.id === activeId)
  const messages = active?.messages ?? []

  const { data: keyData } = useQuery<{ apiKey: string }>({
    queryKey: ['unified-key'],
    queryFn: () => apiFetch('/api/settings/api-key'),
  })
  const { data: keys } = useQuery<ApiKey[]>({
    queryKey: ['keys'],
    queryFn: () => apiFetch('/api/keys'),
  })
  const noProviders = keys !== undefined && keys.length === 0
  const modelOptions = useModelOptions()

  // ── persistence (only between answers, never on every streamed frame) ────
  useEffect(() => {
    if (!streaming) saveChats(chats)
  }, [chats, streaming])

  // ── follow the stream while the reader is parked at the bottom ───────────
  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollRef.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
  }, [])
  useEffect(() => {
    if (followRef.current) scrollToBottom(false)
  }, [messages, streaming, scrollToBottom])

  // ── composer auto-grow ────────────────────────────────────────────────────
  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [input])

  const patchChat = useCallback((id: string, fn: (c: Chat) => Chat) => {
    setChats(prev => prev.map(c => (c.id === id ? fn(c) : c)))
  }, [])

  // ── send / regenerate ─────────────────────────────────────────────────────
  const run = useCallback(
    async (chatId: string, history: ChatMsg[]) => {
      const assistantId = newId()
      const placeholder: ChatMsg = { id: assistantId, role: 'assistant', content: '' }
      patchChat(chatId, c => ({ ...c, messages: [...history, placeholder], updatedAt: Date.now() }))
      setStreaming(true)
      followRef.current = true

      const controller = new AbortController()
      abortRef.current?.abort()
      abortRef.current = controller

      const base = import.meta.env.BASE_URL.replace(/\/$/, '')
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (keyData?.apiKey) headers.Authorization = `Bearer ${keyData.apiKey}`

      const setAssistant = (patch: Partial<ChatMsg>) =>
        patchChat(chatId, c => ({
          ...c,
          messages: c.messages.map(m => (m.id === assistantId ? { ...m, ...patch } : m)),
        }))

      // Batch streamed deltas into one state update per animation frame.
      let acc = ''
      let raf = 0
      const flush = () => {
        raf = 0
        setAssistant({ content: acc })
      }

      const start = Date.now()
      try {
        const body: Record<string, unknown> = {
          messages: [
            { role: 'system', content: buildSystemPrompt(prefsRef.current) },
            ...history.map(m => ({ role: m.role, content: m.content })),
          ],
          stream: true,
        }
        if (model !== 'auto') body.model = model

        const res = await fetch(`${base}/v1/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: controller.signal,
        })
        const via = res.headers.get('X-Routed-Via') ?? undefined

        if (!res.ok) {
          const err = await res.json().catch(() => ({ error: { message: `HTTP ${res.status}` } }))
          setAssistant({
            error: true,
            content: err.error?.message ?? err.message ?? 'Kuch galat ho gaya. Dobara try karo.',
          })
          return
        }

        const isSse = (res.headers.get('Content-Type') ?? '').includes('text/event-stream')
        if (res.body && isSse) {
          await readChatStream(res.body, {
            onDelta: text => {
              acc += text
              if (!raf) raf = requestAnimationFrame(flush)
            },
            onError: message => setAssistant({ error: true, content: message }),
          })
          if (raf) cancelAnimationFrame(raf)
          if (acc) setAssistant({ content: acc, via, ms: Date.now() - start })
          else setAssistant({ via, ms: Date.now() - start })
        } else {
          const data = await res.json()
          setAssistant({
            content: data.choices?.[0]?.message?.content ?? JSON.stringify(data, null, 2),
            via: data._routed_via ? `${data._routed_via.platform}/${data._routed_via.model}` : via,
            ms: Date.now() - start,
          })
        }
      } catch (err) {
        if (raf) cancelAnimationFrame(raf)
        if ((err as Error).name === 'AbortError') {
          // Stopped by the user: keep whatever already streamed in.
          setAssistant({ content: acc || '*Roka gaya.*' })
        } else {
          setAssistant({ error: true, content: err instanceof Error ? err.message : 'Network error' })
        }
      } finally {
        setStreaming(false)
        abortRef.current = null
      }
    },
    [keyData?.apiKey, model, patchChat],
  )

  const send = useCallback(
    (raw?: string) => {
      const text = (raw ?? input).trim()
      if (!text || streaming) return
      const userMsg: ChatMsg = { id: newId(), role: 'user', content: text }
      const existing = chatsRef.current.find(c => c.id === activeId)
      let history: ChatMsg[]
      if (existing) {
        history = [...existing.messages, userMsg]
      } else {
        history = [userMsg]
        const fresh: Chat = { id: activeId, title: titleFrom(text), model, messages: history, updatedAt: Date.now() }
        setChats(prev => [fresh, ...prev])
      }
      setInput('')
      void run(activeId, history)
    },
    [activeId, input, model, run, streaming],
  )

  const regenerate = useCallback(() => {
    if (streaming) return
    const c = chatsRef.current.find(x => x.id === activeId)
    if (!c) return
    const msgs = [...c.messages]
    while (msgs.length && msgs[msgs.length - 1].role === 'assistant') msgs.pop()
    if (msgs.length === 0) return
    void run(activeId, msgs)
  }, [activeId, run, streaming])

  const stop = () => abortRef.current?.abort()

  // Put an earlier message back in the composer and drop everything after it,
  // so you can fix a message before sending it again.
  const editMessage = (id: string) => {
    if (streaming) return
    const c = chatsRef.current.find(x => x.id === activeId)
    const i = c ? c.messages.findIndex(m => m.id === id) : -1
    if (!c || i < 0) return
    setInput(c.messages[i].content)
    patchChat(activeId, ch => ({ ...ch, messages: ch.messages.slice(0, i) }))
    setTimeout(() => inputRef.current?.focus(), 30)
  }

  const setTone = (tone: Tone) => {
    const next = { ...prefs, tone }
    setPrefs(next)
    savePrefs(next)
  }

  const newChat = () => {
    abortRef.current?.abort()
    setActiveId(newId())
    setInput('')
    setHistoryOpen(false)
    followRef.current = true
    setTimeout(() => inputRef.current?.focus(), 50)
  }

  const openChat = (id: string) => {
    abortRef.current?.abort()
    setActiveId(id)
    setHistoryOpen(false)
    followRef.current = true
  }

  const deleteChat = (id: string) => {
    setChats(prev => prev.filter(c => c.id !== id))
    if (id === activeId) setActiveId(newId())
  }

  const pickModel = (value: string) => {
    setModel(value)
    saveModel(value)
    setModelOpen(false)
    setModelQuery('')
  }

  const copyMessage = async (m: ChatMsg) => {
    const ok = await copyText(m.content)
    if (!ok) return toast.error('Copy nahi ho paya')
    setCopiedId(m.id)
    setTimeout(() => setCopiedId(null), 1400)
  }

  const onScroll = () => {
    const el = scrollRef.current
    if (!el) return
    followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      send()
    }
  }

  const activeLabel =
    model === 'auto' ? 'Auto' : modelOptions.find(o => o.value === model)?.label ?? model

  const filteredModels = useMemo(() => {
    const q = modelQuery.trim().toLowerCase()
    const list = q
      ? modelOptions.filter(o => o.label.toLowerCase().includes(q) || o.platform.toLowerCase().includes(q))
      : modelOptions
    return list.slice(0, 80)
  }, [modelOptions, modelQuery])

  const sortedChats = useMemo(() => [...chats].sort((a, b) => b.updatedAt - a.updatedAt), [chats])

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden bg-white">
      {/* ── Header ───────────────────────────────────────────────────────── */}
      <header className="mf-glass safe-top z-30 flex shrink-0 items-center gap-2 border-b border-black/[0.05] px-3 py-2.5 sm:px-5">
        <button
          type="button"
          onClick={() => setHistoryOpen(true)}
          aria-label="Chat history"
          className="mf-press flex size-10 items-center justify-center rounded-2xl text-neutral-700 hover:bg-neutral-100"
        >
          <History className="size-[19px]" strokeWidth={1.75} />
        </button>

        <div className="flex min-w-0 flex-1 items-center justify-center">
          <button
            type="button"
            onClick={() => setModelOpen(true)}
            className="mf-press group flex max-w-full items-center gap-2 rounded-full border border-black/[0.07] bg-white py-1.5 pl-1.5 pr-3 shadow-[var(--shadow-soft)] hover:border-black/20"
          >
            <BrandLogo size={24} />
            <span className="truncate text-[13px] font-semibold tracking-tight text-neutral-900">{activeLabel}</span>
            <ChevronDown className="size-3.5 shrink-0 text-neutral-400 transition-transform group-hover:translate-y-0.5" />
          </button>
        </div>

        <button
          type="button"
          onClick={newChat}
          aria-label="New chat"
          className="mf-press flex size-10 items-center justify-center rounded-2xl text-neutral-700 hover:bg-neutral-100"
        >
          <Plus className="size-5" strokeWidth={1.75} />
        </button>
        <Link
          to="/settings"
          aria-label="Settings"
          className="mf-press flex size-10 items-center justify-center rounded-2xl text-neutral-700 hover:bg-neutral-100"
        >
          <Settings className="size-[19px]" strokeWidth={1.75} />
        </Link>
      </header>

      {/* ── Transcript ───────────────────────────────────────────────────── */}
      <div ref={scrollRef} onScroll={onScroll} className="premium-scroll min-h-0 flex-1 overflow-y-auto">
        {messages.length === 0 ? (
          <div className="mx-auto flex min-h-full max-w-2xl flex-col items-center justify-center px-5 pb-10 pt-8 text-center">
            <div className="mf-float mb-7">
              <BrandLogo size={84} aura />
            </div>
            <h1 className="mf-fade-up text-[28px] font-semibold tracking-tight text-neutral-950 sm:text-4xl">
              Aaj kya banate hain?
            </h1>
            <p className="mf-fade-up mt-2 max-w-sm text-[15px] text-neutral-500" style={{ animationDelay: '80ms' }}>
              Free AI models, ek hi jagah. Kuch bhi poocho — main sabse best model chun lunga.
            </p>

            <div className="mt-9 grid w-full grid-cols-1 gap-3 sm:grid-cols-2">
              {SUGGESTIONS.map((s, i) => (
                <button
                  key={s.title}
                  type="button"
                  onClick={() => send(s.prompt)}
                  className="mf-card mf-fade-up mf-press p-4 text-left"
                  style={{ animationDelay: `${160 + i * 70}ms` }}
                >
                  <div className="text-xl">{s.emoji}</div>
                  <div className="mt-2 text-sm font-semibold text-neutral-900">{s.title}</div>
                  <div className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-neutral-500">{s.prompt}</div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto w-full max-w-3xl space-y-7 px-4 pb-6 pt-6 sm:px-6">
            {messages.map((m, idx) => {
              const isLast = idx === messages.length - 1
              if (m.role === 'user') {
                return (
                  <div key={m.id} className="group flex items-center justify-end gap-1.5">
                    {!streaming && (
                      <button
                        type="button"
                        onClick={() => editMessage(m.id)}
                        aria-label="Edit message"
                        className="mf-press flex size-8 items-center justify-center rounded-full text-neutral-400 opacity-0 hover:bg-neutral-100 hover:text-neutral-800 group-hover:opacity-100 max-md:opacity-100"
                      >
                        <Pencil className="size-3.5" />
                      </button>
                    )}
                    <div className="mf-slide-right max-w-[86%] whitespace-pre-wrap break-words rounded-[1.6rem] rounded-br-lg bg-neutral-950 px-4 py-3 text-[15px] leading-relaxed text-white shadow-[var(--shadow-soft)]">
                      {m.content}
                    </div>
                  </div>
                )
              }
              const live = streaming && isLast
              return (
                <div key={m.id} className="mf-fade-up flex gap-3">
                  <BrandLogo size={30} className="mt-0.5" />
                  <div className="min-w-0 flex-1">
                    {live && m.content === '' ? (
                      <div className="mf-fade-in flex items-center gap-3 py-2">
                        <span className="mf-dots" aria-hidden>
                          <i />
                          <i />
                          <i />
                        </span>
                        <span className="mf-shimmer-text text-sm font-medium">Soch raha hoon…</span>
                      </div>
                    ) : m.error ? (
                      <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                        <p className="whitespace-pre-wrap break-words">{m.content}</p>
                        <Link to="/settings/providers" className="mt-2 inline-flex items-center gap-1 font-semibold underline underline-offset-2">
                          Providers kholo
                        </Link>
                      </div>
                    ) : (
                      <>
                        <Markdown className="text-[15px] leading-[1.75] text-neutral-900">{m.content}</Markdown>
                        {live && (
                          <div className="mt-2">
                            <span className="mf-live-dot" />
                          </div>
                        )}
                      </>
                    )}

                    {!live && !m.error && m.content && (
                      <div className="mf-fade-in mt-2.5 flex flex-wrap items-center gap-1.5 text-neutral-400">
                        <button
                          type="button"
                          onClick={() => copyMessage(m)}
                          className="mf-press flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium hover:bg-neutral-100 hover:text-neutral-800"
                        >
                          {copiedId === m.id ? <Check className="mf-pop size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
                          {copiedId === m.id ? 'Copied' : 'Copy'}
                        </button>
                        {isLast && (
                          <button
                            type="button"
                            onClick={regenerate}
                            className="mf-press flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium hover:bg-neutral-100 hover:text-neutral-800"
                          >
                            <RefreshCw className="size-3.5" />
                            Regenerate
                          </button>
                        )}
                        {m.via && (
                          <span className="ml-auto truncate rounded-full bg-neutral-100 px-2.5 py-1 text-[11px] font-medium text-neutral-500">
                            {m.via}
                            {m.ms ? ` · ${(m.ms / 1000).toFixed(1)}s` : ''}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* ── Composer ─────────────────────────────────────────────────────── */}
      <div className="safe-bottom relative shrink-0 bg-gradient-to-t from-white via-white to-white/0 px-3 pb-3 pt-2 sm:px-6">
        <div className="mx-auto w-full max-w-3xl">
          {noProviders && (
            <Link
              to="/settings/providers"
              className="mf-fade-up mb-2 flex items-center gap-2 rounded-2xl border border-black/[0.07] bg-neutral-50 px-4 py-2.5 text-[13px] text-neutral-700 hover:bg-neutral-100"
            >
              <Sparkles className="size-4" />
              <span className="flex-1">Abhi koi provider connected nahi hai — API key add karo.</span>
              <span className="font-semibold">Providers →</span>
            </Link>
          )}
          <div className="premium-scroll mb-2 flex items-center gap-2 overflow-x-auto pb-0.5">
            {input.trim() && !streaming
              ? QUICK_ACTIONS.map(a => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => send(a.prompt(input.trim()))}
                    className="mf-pop mf-press flex shrink-0 items-center gap-1.5 rounded-full border border-black/[0.08] bg-white px-3.5 py-1.5 text-xs font-semibold text-neutral-800 shadow-[var(--shadow-soft)] hover:border-neutral-900"
                  >
                    <Sparkles className="size-3" /> {a.label}
                  </button>
                ))
              : (['auto', 'casual', 'polite', 'direct'] as Tone[]).map(t => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTone(t)}
                    className={cn(
                      'mf-press shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold capitalize transition-colors',
                      prefs.tone === t ? 'bg-neutral-950 text-white' : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200',
                    )}
                  >
                    {t === 'auto' ? 'Auto tone' : t}
                  </button>
                ))}
          </div>
          <div className="mf-composer flex items-end gap-2 p-2 pl-4">
            <textarea
              ref={inputRef}
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={onKeyDown}
              rows={1}
              placeholder="Kuch bhi poocho…"
              className="max-h-[180px] min-h-[44px] flex-1 resize-none bg-transparent py-[11px] text-[15px] leading-snug text-neutral-950 outline-none placeholder:text-neutral-400"
            />
            <button
              type="button"
              onClick={streaming ? stop : () => send()}
              disabled={!streaming && !input.trim()}
              aria-label={streaming ? 'Stop' : 'Send'}
              className={cn('mf-send flex size-11 shrink-0 items-center justify-center rounded-full', streaming && 'is-stop')}
            >
              {streaming ? <Square className="mf-pop size-4 fill-current" /> : <ArrowUp className="size-5" strokeWidth={2.5} />}
            </button>
          </div>
          <p className="mt-2 text-center text-[11px] text-neutral-400">
            AI galti kar sakta hai — bhejne se pehle padh lo, zaroori baatein double-check karo.
          </p>
        </div>
      </div>

      {/* ── History drawer ───────────────────────────────────────────────── */}
      {historyOpen && (
        <div className="fixed inset-0 z-50">
          <button type="button" aria-label="Close" onClick={() => setHistoryOpen(false)} className="mf-fade-in absolute inset-0 bg-black/25 backdrop-blur-[2px]" />
          <aside className="mf-slide-left safe-top absolute inset-y-0 left-0 flex w-[88%] max-w-sm flex-col bg-white shadow-2xl">
            <div className="flex items-center gap-3 px-4 py-4">
              <BrandLogo size={34} />
              <div className="flex-1">
                <div className="text-[15px] font-semibold tracking-tight text-neutral-950">MyFree AI</div>
                <div className="text-xs text-neutral-500">Tumhari chats</div>
              </div>
              <button type="button" onClick={() => setHistoryOpen(false)} aria-label="Close" className="mf-press flex size-9 items-center justify-center rounded-xl hover:bg-neutral-100">
                <X className="size-[18px]" />
              </button>
            </div>
            <div className="px-4 pb-3">
              <button type="button" onClick={newChat} className="mf-press flex w-full items-center justify-center gap-2 rounded-2xl bg-neutral-950 py-3 text-sm font-semibold text-white">
                <Plus className="size-4" /> New chat
              </button>
            </div>
            <div className="premium-scroll min-h-0 flex-1 space-y-1 overflow-y-auto px-3 pb-6">
              {sortedChats.length === 0 && <p className="px-3 py-10 text-center text-sm text-neutral-400">Abhi koi chat nahi hai.</p>}
              {sortedChats.map((c, i) => (
                <div
                  key={c.id}
                  className={cn('group mf-fade-up flex items-center rounded-2xl pr-1 transition-colors', c.id === activeId ? 'bg-neutral-100' : 'hover:bg-neutral-50')}
                  style={{ animationDelay: `${Math.min(i, 10) * 25}ms` }}
                >
                  <button type="button" onClick={() => openChat(c.id)} className="min-w-0 flex-1 px-3 py-3 text-left">
                    <div className="truncate text-sm font-medium text-neutral-900">{c.title}</div>
                    <div className="mt-0.5 text-[11px] text-neutral-400">{new Date(c.updatedAt).toLocaleDateString()}</div>
                  </button>
                  <button type="button" onClick={() => deleteChat(c.id)} aria-label="Delete chat" className="mf-press flex size-8 items-center justify-center rounded-xl text-neutral-400 opacity-0 hover:bg-white hover:text-red-600 group-hover:opacity-100 max-md:opacity-100">
                    <Trash2 className="size-4" />
                  </button>
                </div>
              ))}
            </div>
            <Link to="/settings" className="mf-press mx-4 mb-4 flex items-center gap-3 rounded-2xl border border-black/[0.07] px-4 py-3 text-sm font-medium text-neutral-800 hover:bg-neutral-50">
              <Settings className="size-4" /> Settings
            </Link>
          </aside>
        </div>
      )}

      {/* ── Model picker sheet ───────────────────────────────────────────── */}
      {modelOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
          <button type="button" aria-label="Close" onClick={() => setModelOpen(false)} className="mf-fade-in absolute inset-0 bg-black/25 backdrop-blur-[2px]" />
          <div className="mf-sheet-up safe-bottom relative flex max-h-[78dvh] w-full max-w-md flex-col rounded-t-[2rem] bg-white shadow-2xl sm:rounded-[2rem]">
            <div className="flex items-center justify-between px-5 pb-2 pt-5">
              <h2 className="text-base font-semibold tracking-tight">AI model chuno</h2>
              <button type="button" onClick={() => setModelOpen(false)} aria-label="Close" className="mf-press flex size-8 items-center justify-center rounded-xl hover:bg-neutral-100">
                <X className="size-4" />
              </button>
            </div>
            <div className="px-5 pb-3">
              <div className="flex items-center gap-2 rounded-2xl bg-neutral-100 px-3.5 py-2.5">
                <Search className="size-4 text-neutral-400" />
                <input
                  autoFocus
                  value={modelQuery}
                  onChange={e => setModelQuery(e.target.value)}
                  placeholder="Model ya provider dhundo…"
                  className="flex-1 bg-transparent text-sm outline-none placeholder:text-neutral-400"
                />
              </div>
            </div>
            <div className="premium-scroll min-h-0 flex-1 space-y-1 overflow-y-auto px-3 pb-5">
              {!modelQuery && (
                <ModelRow
                  selected={model === 'auto'}
                  title="Auto"
                  sub="Sabse best available free model apne aap"
                  onClick={() => pickModel('auto')}
                  highlight
                />
              )}
              {filteredModels.map(o => (
                <ModelRow key={o.value} selected={model === o.value} title={o.label} sub={o.platform} onClick={() => pickModel(o.value)} />
              ))}
              {filteredModels.length === 0 && (
                <p className="px-3 py-8 text-center text-sm text-neutral-400">
                  {modelOptions.length === 0 ? 'Pehle Settings → Providers mein koi AI connect karo.' : 'Kuch nahi mila.'}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function ModelRow({
  title,
  sub,
  selected,
  highlight,
  onClick,
}: {
  title: string
  sub: string
  selected: boolean
  highlight?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn('mf-press flex w-full items-center gap-3 rounded-2xl px-3.5 py-3 text-left transition-colors', selected ? 'bg-neutral-950 text-white' : 'hover:bg-neutral-100')}
    >
      <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-xl', selected ? 'bg-white/15' : highlight ? 'bg-neutral-950 text-white' : 'bg-neutral-100 text-neutral-600')}>
        <Sparkles className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{title}</span>
        <span className={cn('block truncate text-xs', selected ? 'text-white/60' : 'text-neutral-500')}>{sub}</span>
      </span>
      {selected && <Check className="mf-pop size-4" />}
    </button>
  )
}

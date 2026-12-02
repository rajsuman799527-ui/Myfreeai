import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowUp,
  Camera,
  Check,
  ChevronDown,
  Copy,
  FileArchive,
  FileText,
  Globe,
  History,
  Image as ImageIcon,
  Paperclip,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
  Ghost,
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
import { buildSystemPrompt, loadPrefs, savePrefs, type ChatPrefs, type Length, type Tone } from '@/lib/chat-prefs'
import {
  attachedTextBytes,
  attachmentImages,
  classifyFile,
  composeText,
  dataUrlBytes,
  fileExtension,
  MAX_ATTACHMENTS,
  MAX_TOTAL_IMAGE_BYTES,
  readImageAttachment,
  readTextAttachment,
  toMessageContent,
  type Attachment,
  type AttachmentKind,
} from '@/lib/attachments'
import { searchContextMessage, type SearchResult } from '@/lib/search'
import { codeBlocksOf, greetingFor, guessCodeFileName, splitBlocks } from '@/lib/chat-blocks'
import { downloadBlob, zipTextFiles } from '@/lib/file-builders'
import type { FallbackEntry } from '@/lib/routing'
import type { ApiKey } from '../../../shared/types'
import { BrandLogo } from '@/components/brand-logo'
import { Markdown } from '@/components/markdown'
import { FileCard, PollPanel, ThinkingPanel } from '@/components/chat-extras'

const CODE_EXT = ['js', 'jsx', 'ts', 'tsx', 'py', 'html', 'css', 'java', 'c', 'cpp', 'go', 'rs', 'php', 'sh', 'sql', 'xml', 'yml', 'yaml', 'toml', 'ini', 'rb', 'kt', 'swift', 'dart']
const FILE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,.txt,.md,.markdown,.csv,.tsv,.json,.log,' + CODE_EXT.map(e => `.${e}`).join(',')
const SEARCH_KEY = 'myfreeai.chat.websearch'

function classify(file: File): AttachmentKind | null {
  return classifyFile(file) ?? (CODE_EXT.includes(fileExtension(file.name)) ? 'text' : null)
}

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

function plainText(content: string): string {
  return splitBlocks(content)
    .map(s => (s.type === 'text' ? s.text : s.type === 'file' ? '' : s.type === 'poll' ? s.question : ''))
    .join('\n')
    .replace(/[#*_`>|~-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export default function ChatPage() {
  const [chats, setChats] = useState<Chat[]>(() => loadChats())
  const [activeId, setActiveId] = useState<string>(() => newId())
  const [ghostIds, setGhostIds] = useState<string[]>([])
  const [model, setModel] = useState<string>(() => loadModel())
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyQuery, setHistoryQuery] = useState('')
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameText, setRenameText] = useState('')
  const [modelOpen, setModelOpen] = useState(false)
  const [modelQuery, setModelQuery] = useState('')
  const [plusOpen, setPlusOpen] = useState(false)
  const [customizeOpen, setCustomizeOpen] = useState(false)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [speakingId, setSpeakingId] = useState<string | null>(null)
  const [dismissedPoll, setDismissedPoll] = useState<string | null>(null)
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [webSearch, setWebSearch] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SEARCH_KEY) === '1'
    } catch {
      return false
    }
  })
  const [prefs, setPrefs] = useState<ChatPrefs>(() => loadPrefs())
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs
  const webSearchRef = useRef(webSearch)
  webSearchRef.current = webSearch

  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const cameraRef = useRef<HTMLInputElement>(null)
  const photoRef = useRef<HTMLInputElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const followRef = useRef(true)
  const chatsRef = useRef(chats)
  chatsRef.current = chats

  const active = chats.find(c => c.id === activeId)
  const messages = active?.messages ?? []
  const incognito = ghostIds.includes(activeId)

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

  // ── persistence (only between answers; incognito chats are never saved) ──
  useEffect(() => {
    if (!streaming) saveChats(chats.filter(c => !ghostIds.includes(c.id)))
  }, [chats, streaming, ghostIds])

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollRef.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
  }, [])
  useEffect(() => {
    if (followRef.current) scrollToBottom(false)
  }, [messages, streaming, scrollToBottom])

  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [input])

  useEffect(() => () => window.speechSynthesis?.cancel(), [])

  const patchChat = useCallback((id: string, fn: (c: Chat) => Chat) => {
    setChats(prev => prev.map(c => (c.id === id ? fn(c) : c)))
  }, [])

  const updatePrefs = (patch: Partial<ChatPrefs>) => {
    const next = { ...prefs, ...patch }
    setPrefs(next)
    savePrefs(next)
  }

  const toggleSearch = () => {
    const next = !webSearch
    setWebSearch(next)
    try {
      localStorage.setItem(SEARCH_KEY, next ? '1' : '0')
    } catch {
      /* ignore */
    }
  }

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

      let acc = ''
      let thought = ''
      let raf = 0
      const flush = () => {
        raf = 0
        setAssistant({ content: acc, ...(thought ? { reasoning: thought } : {}) })
      }

      const start = Date.now()
      try {
        // Web search first, when it is switched on. A failed search is
        // reported and the question is still answered without it.
        let searchContext: string | null = null
        if (webSearchRef.current) {
          const lastUser = [...history].reverse().find(m => m.role === 'user')
          const query = (lastUser?.shown ?? lastUser?.content ?? '').trim()
          if (query) {
            const searchStart = Date.now()
            try {
              const sres = await fetch(`${base}/v1/search`, {
                method: 'POST',
                headers,
                body: JSON.stringify({ query: query.slice(0, 400), max_results: 5 }),
                signal: controller.signal,
              })
              if (!sres.ok) throw new Error(`HTTP ${sres.status}`)
              const found = (await sres.json()) as SearchResult
              if (found.results.length > 0) {
                searchContext = searchContextMessage(found)
                setAssistant({
                  searched: true,
                  searchMs: Date.now() - searchStart,
                  sources: found.results.map(r => ({ title: r.title, url: r.url })),
                })
              }
            } catch (err) {
              if ((err as Error).name === 'AbortError') throw err
              toast.error('Web search nahi chala — bina search ke jawab de raha hoon')
            }
          }
        }

        const body: Record<string, unknown> = {
          messages: [
            { role: 'system', content: buildSystemPrompt(prefsRef.current) },
            ...(searchContext ? [{ role: 'system', content: searchContext }] : []),
            ...history
              .filter(m => !m.error && (m.content || m.images?.length))
              .map(m => ({
                role: m.role,
                content: m.role === 'user' ? toMessageContent(m.content, m.images) : m.content,
              })),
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
            onReasoning: text => {
              thought += text
              if (!raf) raf = requestAnimationFrame(flush)
            },
            onError: message => setAssistant({ error: true, content: message }),
          })
          if (raf) cancelAnimationFrame(raf)
          if (acc) setAssistant({ content: acc, via, ms: Date.now() - start, ...(thought ? { reasoning: thought } : {}) })
          else setAssistant({ via, ms: Date.now() - start, ...(thought ? { reasoning: thought } : {}) })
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
          setAssistant({ content: acc || '*Roka gaya.*', ...(thought ? { reasoning: thought } : {}) })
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
      const staged = raw === undefined ? attachments : []
      if ((!text && staged.length === 0) || streaming) return
      const userMsg: ChatMsg = {
        id: newId(),
        role: 'user',
        content: composeText(text, staged),
        ...(staged.length ? { shown: text, attachNames: staged.map(a => a.name) } : {}),
        ...(attachmentImages(staged).length ? { images: attachmentImages(staged) } : {}),
      }
      const existing = chatsRef.current.find(c => c.id === activeId)
      let history: ChatMsg[]
      if (existing) {
        history = [...existing.messages, userMsg]
      } else {
        history = [userMsg]
        const fresh: Chat = {
          id: activeId,
          title: titleFrom(text || staged[0]?.name || ''),
          model,
          messages: history,
          updatedAt: Date.now(),
        }
        setChats(prev => [fresh, ...prev])
      }
      setInput('')
      setAttachments([])
      void run(activeId, history)
    },
    [activeId, attachments, input, model, run, streaming],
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

  const editMessage = (id: string) => {
    if (streaming) return
    const c = chatsRef.current.find(x => x.id === activeId)
    const i = c ? c.messages.findIndex(m => m.id === id) : -1
    if (!c || i < 0) return
    setInput(c.messages[i].shown ?? c.messages[i].content)
    patchChat(activeId, ch => ({ ...ch, messages: ch.messages.slice(0, i) }))
    setTimeout(() => inputRef.current?.focus(), 30)
  }

  // ── attachments ───────────────────────────────────────────────────────────
  const addFiles = async (files: File[]) => {
    if (files.length === 0) return
    const room = MAX_ATTACHMENTS - attachments.length
    if (room <= 0) return toast.error(`Ek message mein sirf ${MAX_ATTACHMENTS} files`)
    const accepted: Attachment[] = []
    let imageBytes = attachments.reduce((s, a) => s + (a.dataUrl ? dataUrlBytes(a.dataUrl) : 0), 0)
    let textBytes = attachedTextBytes(attachments)
    for (const file of files.slice(0, room)) {
      const kind = classify(file)
      if (!kind) {
        toast.error(`${file.name}: ye file type abhi supported nahi hai`)
        continue
      }
      try {
        if (kind === 'image') {
          const dataUrl = await readImageAttachment(file)
          const bytes = dataUrlBytes(dataUrl)
          if (imageBytes + bytes > MAX_TOTAL_IMAGE_BYTES) {
            toast.error(`${file.name}: images ka total size zyada ho gaya`)
            continue
          }
          imageBytes += bytes
          accepted.push({ id: newId(), kind, name: file.name, dataUrl })
        } else {
          const text = await readTextAttachment(file, textBytes)
          textBytes += file.size
          accepted.push({ id: newId(), kind, name: file.name, text })
        }
      } catch {
        toast.error(`${file.name}: file bahut badi hai ya padh nahi payi`)
      }
    }
    if (files.length > room) toast.error(`Sirf ${room} file(s) jodi gayi`)
    if (accepted.length) setAttachments(prev => [...prev, ...accepted])
  }

  const onPicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = Array.from(e.target.files ?? [])
    e.target.value = ''
    setPlusOpen(false)
    void addFiles(list)
  }

  // ── chats ─────────────────────────────────────────────────────────────────
  const dropGhost = () => {
    if (ghostIds.includes(activeId)) {
      setChats(prev => prev.filter(c => c.id !== activeId))
      setGhostIds(prev => prev.filter(g => g !== activeId))
    }
  }

  const resetComposer = () => {
    setInput('')
    setAttachments([])
    setPlusOpen(false)
    followRef.current = true
    window.speechSynthesis?.cancel()
    setSpeakingId(null)
  }

  const newChat = (ghost = false) => {
    abortRef.current?.abort()
    dropGhost()
    const id = newId()
    setActiveId(id)
    if (ghost) setGhostIds(prev => [...prev, id])
    resetComposer()
    setHistoryOpen(false)
    setTimeout(() => inputRef.current?.focus(), 50)
  }

  const toggleIncognito = () => {
    if (incognito) return newChat(false)
    if (messages.length === 0) setGhostIds(prev => [...prev, activeId])
    else newChat(true)
  }

  const openChat = (id: string) => {
    abortRef.current?.abort()
    dropGhost()
    setActiveId(id)
    resetComposer()
    setHistoryOpen(false)
  }

  const deleteChat = (id: string) => {
    setChats(prev => prev.filter(c => c.id !== id))
    if (id === activeId) setActiveId(newId())
  }

  const togglePin = (id: string) => patchChat(id, c => ({ ...c, pinned: !c.pinned }))

  const commitRename = () => {
    if (renamingId && renameText.trim()) {
      const title = renameText.trim().slice(0, 80)
      patchChat(renamingId, c => ({ ...c, title }))
    }
    setRenamingId(null)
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

  const speak = (m: ChatMsg) => {
    const synth = window.speechSynthesis
    if (!synth) return toast.error('Is browser mein read aloud nahi hai')
    if (speakingId === m.id) {
      synth.cancel()
      setSpeakingId(null)
      return
    }
    synth.cancel()
    const u = new SpeechSynthesisUtterance(plainText(m.content).slice(0, 4000))
    u.onend = () => setSpeakingId(null)
    u.onerror = () => setSpeakingId(null)
    setSpeakingId(m.id)
    synth.speak(u)
  }

  const downloadAllCode = (m: ChatMsg) => {
    const used = new Set<string>()
    const files = codeBlocksOf(m.content).map((b, i) => ({
      name: guessCodeFileName(b.language, b.code, i, used),
      content: b.code.endsWith('\n') ? b.code : `${b.code}\n`,
    }))
    downloadBlob('code.zip', zipTextFiles(files))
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

  const activeLabel = model === 'auto' ? 'Auto' : modelOptions.find(o => o.value === model)?.label ?? model

  const filteredModels = useMemo(() => {
    const q = modelQuery.trim().toLowerCase()
    const list = q
      ? modelOptions.filter(o => o.label.toLowerCase().includes(q) || o.platform.toLowerCase().includes(q))
      : modelOptions
    return list.slice(0, 80)
  }, [modelOptions, modelQuery])

  const sortedChats = useMemo(() => {
    const q = historyQuery.trim().toLowerCase()
    return chats
      .filter(c => !ghostIds.includes(c.id))
      .filter(
        c =>
          !q ||
          c.title.toLowerCase().includes(q) ||
          c.messages.some(m => (m.shown ?? m.content).toLowerCase().includes(q)),
      )
      .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt)
  }, [chats, ghostIds, historyQuery])

  // A finished reply that ends with a poll turns the composer into the option panel.
  const lastMsg = messages[messages.length - 1]
  const pendingPoll = useMemo(() => {
    if (!lastMsg || lastMsg.role !== 'assistant' || lastMsg.error || streaming || dismissedPoll === lastMsg.id) return null
    if (!lastMsg.content.includes('poll')) return null
    const seg = splitBlocks(lastMsg.content).find(s => s.type === 'poll' && !s.pending)
    return seg && seg.type === 'poll' ? seg : null
  }, [lastMsg, streaming, dismissedPoll])

  const greeting = greetingFor(new Date(), prefs.name)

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
          onClick={toggleIncognito}
          aria-label={incognito ? 'Incognito chat band karo' : 'Incognito chat'}
          aria-pressed={incognito}
          className={cn(
            'mf-press flex size-10 items-center justify-center rounded-2xl',
            incognito ? 'bg-neutral-950 text-white' : 'text-neutral-700 hover:bg-neutral-100',
          )}
        >
          <Ghost className="size-[19px]" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          onClick={() => newChat(false)}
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
          <div className="mx-auto flex min-h-full max-w-2xl flex-col items-center justify-center px-5 pb-8 pt-8 text-center">
            {incognito ? (
              <>
                <span className="mf-float mb-5 flex size-16 items-center justify-center rounded-full bg-neutral-950 text-white">
                  <Ghost className="size-8" strokeWidth={1.5} />
                </span>
                <h1 className="mf-fade-up text-[26px] font-semibold tracking-tight text-neutral-950 sm:text-3xl">Incognito chat</h1>
                <p className="mf-fade-up mt-2 max-w-xs text-[15px] text-neutral-500" style={{ animationDelay: '80ms' }}>
                  Ye chat history mein save nahi hogi. Tab band karte hi gayab.
                </p>
              </>
            ) : (
              <>
                <div className="mf-float mb-5">
                  <BrandLogo size={56} aura />
                </div>
                <h1 className="mf-fade-up text-[28px] font-semibold tracking-tight text-neutral-950 sm:text-4xl">{greeting}</h1>
              </>
            )}
          </div>
        ) : (
          <div className="mx-auto w-full max-w-3xl space-y-7 px-4 pb-6 pt-6 sm:px-6">
            {messages.map((m, idx) => {
              const isLast = idx === messages.length - 1
              if (m.role === 'user') {
                const shown = m.shown ?? m.content
                return (
                  <div key={m.id} className="group flex flex-col items-end gap-1.5">
                    {!!(m.images?.length || m.attachNames?.length) && (
                      <div className="flex max-w-[86%] flex-wrap justify-end gap-1.5">
                        {m.images?.map((src, i) => (
                          <img key={i} src={src} alt="" className="mf-slide-right size-24 rounded-2xl border border-black/[0.06] object-cover" />
                        ))}
                        {(m.attachNames ?? [])
                          .filter(n => !m.images || !/\.(png|jpe?g|webp|gif)$/i.test(n))
                          .map(n => (
                            <span key={n} className="flex items-center gap-1.5 rounded-xl border border-black/[0.08] bg-neutral-50 px-2.5 py-1.5 text-xs text-neutral-700">
                              <FileText className="size-3.5" /> {n}
                            </span>
                          ))}
                      </div>
                    )}
                    {shown && (
                      <div className="flex items-center justify-end gap-1.5">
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
                          {shown}
                        </div>
                      </div>
                    )}
                  </div>
                )
              }

              const live = streaming && isLast
              const segments = /```|~~~/.test(m.content) ? splitBlocks(m.content) : [{ type: 'text' as const, text: m.content }]
              const codeCount = !live && !m.error ? codeBlocksOf(m.content).length : 0
              const nextUser = messages[idx + 1]
              return (
                <div key={m.id} className="mf-fade-up flex gap-3">
                  <BrandLogo size={30} className="mt-0.5" />
                  <div className="min-w-0 flex-1">
                    {!m.error && (
                      <ThinkingPanel
                        live={live}
                        empty={m.content === ''}
                        searched={m.searched}
                        sources={m.sources}
                        searchMs={m.searchMs}
                        reasoning={m.reasoning}
                        ms={m.ms}
                        via={m.via}
                      />
                    )}
                    {m.error ? (
                      <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                        <p className="whitespace-pre-wrap break-words">{m.content}</p>
                        <Link to="/settings/providers" className="mt-2 inline-flex items-center gap-1 font-semibold underline underline-offset-2">
                          Providers kholo
                        </Link>
                      </div>
                    ) : (
                      m.content !== '' && (
                        <>
                          {segments.map((s, i) => {
                            if (s.type === 'text') {
                              return (
                                <Markdown key={i} className="text-[15px] leading-[1.75] text-neutral-900">
                                  {s.text}
                                </Markdown>
                              )
                            }
                            if (s.type === 'file') return <FileCard key={i} name={s.name} content={s.content} pending={s.pending} />
                            if (s.pending) return <div key={i} className="my-2 text-sm text-neutral-500">Sawaal taiyaar ho raha hai…</div>
                            const answer = nextUser?.role === 'user' ? (nextUser.shown ?? nextUser.content) : undefined
                            return (
                              <div key={i} className="my-3 max-w-md rounded-2xl border border-black/[0.08] bg-neutral-50 px-4 py-3 text-sm">
                                <div className="font-semibold text-neutral-900">{s.question}</div>
                                <div className="mt-1 text-neutral-500">
                                  {answer && s.options.includes(answer) ? `Tumne chuna: ${answer}` : s.options.join(' · ')}
                                </div>
                              </div>
                            )
                          })}
                          {live && (
                            <div className="mt-2">
                              <span className="mf-live-dot" />
                            </div>
                          )}
                        </>
                      )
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
                        <button
                          type="button"
                          onClick={() => speak(m)}
                          aria-label="Read aloud"
                          className="mf-press flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium hover:bg-neutral-100 hover:text-neutral-800"
                        >
                          {speakingId === m.id ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5" />}
                          {speakingId === m.id ? 'Stop' : 'Sunao'}
                        </button>
                        {codeCount > 1 && (
                          <button
                            type="button"
                            onClick={() => downloadAllCode(m)}
                            className="mf-press flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium hover:bg-neutral-100 hover:text-neutral-800"
                          >
                            <FileArchive className="size-3.5" />
                            Saari code (.zip)
                          </button>
                        )}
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

          {pendingPoll ? (
            <div className="mf-sheet-up">
              <PollPanel
                question={pendingPoll.question}
                options={pendingPoll.options}
                pending={false}
                disabled={streaming}
                onPick={o => send(o)}
              />
              <button
                type="button"
                onClick={() => lastMsg && setDismissedPoll(lastMsg.id)}
                className="mf-press mb-1 rounded-full px-3 py-1.5 text-[13px] font-medium text-neutral-500 hover:bg-neutral-100"
              >
                Apna jawab type karo
              </button>
            </div>
          ) : (
            <div className="relative">
              {plusOpen && (
                <>
                  <button type="button" aria-label="Close menu" onClick={() => setPlusOpen(false)} className="fixed inset-0 z-30 cursor-default" />
                  <div className="mf-sheet-up absolute bottom-full left-0 z-40 mb-2 w-60 overflow-hidden rounded-2xl border border-black/[0.08] bg-white p-1.5 shadow-2xl">
                    <MenuItem icon={<Camera className="size-[18px]" />} label="Camera" onClick={() => cameraRef.current?.click()} />
                    <MenuItem icon={<ImageIcon className="size-[18px]" />} label="Photos" onClick={() => photoRef.current?.click()} />
                    <MenuItem icon={<Paperclip className="size-[18px]" />} label="Files" onClick={() => fileRef.current?.click()} />
                    <div className="my-1 h-px bg-black/[0.06]" />
                    <MenuItem
                      icon={<Globe className="size-[18px]" />}
                      label="Web search"
                      right={<span className={cn('h-5 w-9 rounded-full p-0.5 transition-colors', webSearch ? 'bg-neutral-950' : 'bg-neutral-200')}><span className={cn('block size-4 rounded-full bg-white transition-transform', webSearch && 'translate-x-4')} /></span>}
                      onClick={toggleSearch}
                    />
                    <MenuItem
                      icon={<SlidersHorizontal className="size-[18px]" />}
                      label="Customize"
                      onClick={() => {
                        setPlusOpen(false)
                        setCustomizeOpen(true)
                      }}
                    />
                  </div>
                </>
              )}

              {(attachments.length > 0 || webSearch) && (
                <div className="premium-scroll mb-2 flex items-center gap-2 overflow-x-auto">
                  {webSearch && (
                    <button
                      type="button"
                      onClick={toggleSearch}
                      className="mf-press flex shrink-0 items-center gap-1.5 rounded-full bg-neutral-950 px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      <Globe className="size-3.5" /> Web search <X className="size-3" />
                    </button>
                  )}
                  {attachments.map(a => (
                    <span key={a.id} className="mf-pop flex shrink-0 items-center gap-2 rounded-xl border border-black/[0.08] bg-white py-1 pl-1 pr-2 text-xs text-neutral-700">
                      {a.kind === 'image' && a.dataUrl ? (
                        <img src={a.dataUrl} alt="" className="size-8 rounded-lg object-cover" />
                      ) : (
                        <span className="flex size-8 items-center justify-center rounded-lg bg-neutral-100">
                          <FileText className="size-4" />
                        </span>
                      )}
                      <span className="max-w-[120px] truncate">{a.name}</span>
                      <button type="button" aria-label={`${a.name} hatao`} onClick={() => setAttachments(prev => prev.filter(x => x.id !== a.id))} className="text-neutral-400 hover:text-neutral-900">
                        <X className="size-3.5" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div className="mf-composer flex items-end gap-1 p-2 pl-2">
                <button
                  type="button"
                  onClick={() => setPlusOpen(o => !o)}
                  aria-label="Add"
                  aria-expanded={plusOpen}
                  className="mf-press flex size-11 shrink-0 items-center justify-center rounded-full text-neutral-700 hover:bg-neutral-100"
                >
                  <Plus className={cn('size-6 transition-transform', plusOpen && 'rotate-45')} strokeWidth={1.75} />
                </button>
                <textarea
                  ref={inputRef}
                  value={input}
                  onChange={e => setInput(e.target.value)}
                  onKeyDown={onKeyDown}
                  rows={1}
                  placeholder="Kuch bhi poocho…"
                  className="max-h-[180px] min-h-[44px] flex-1 resize-none bg-transparent px-1 py-[11px] text-[15px] leading-snug text-neutral-950 outline-none placeholder:text-neutral-400"
                />
                <button
                  type="button"
                  onClick={streaming ? stop : () => send()}
                  disabled={!streaming && !input.trim() && attachments.length === 0}
                  aria-label={streaming ? 'Stop' : 'Send'}
                  className={cn('mf-send flex size-11 shrink-0 items-center justify-center rounded-full', streaming && 'is-stop')}
                >
                  {streaming ? <Square className="mf-pop size-4 fill-current" /> : <ArrowUp className="size-5" strokeWidth={2.5} />}
                </button>
              </div>
            </div>
          )}

          <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={onPicked} />
          <input ref={photoRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden onChange={onPicked} />
          <input ref={fileRef} type="file" accept={FILE_ACCEPT} multiple hidden onChange={onPicked} />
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
            <div className="space-y-2 px-4 pb-3">
              <button type="button" onClick={() => newChat(false)} className="mf-press flex w-full items-center justify-center gap-2 rounded-2xl bg-neutral-950 py-3 text-sm font-semibold text-white">
                <Plus className="size-4" /> New chat
              </button>
              <div className="flex items-center gap-2 rounded-2xl bg-neutral-100 px-3.5 py-2.5">
                <Search className="size-4 text-neutral-400" />
                <input
                  value={historyQuery}
                  onChange={e => setHistoryQuery(e.target.value)}
                  placeholder="Chats mein dhundo…"
                  className="flex-1 bg-transparent text-sm outline-none placeholder:text-neutral-400"
                />
              </div>
            </div>
            <div className="premium-scroll min-h-0 flex-1 space-y-1 overflow-y-auto px-3 pb-6">
              {sortedChats.length === 0 && (
                <p className="px-3 py-10 text-center text-sm text-neutral-400">{historyQuery ? 'Kuch nahi mila.' : 'Abhi koi chat nahi hai.'}</p>
              )}
              {sortedChats.map((c, i) => (
                <div
                  key={c.id}
                  className={cn('group mf-fade-up flex items-center rounded-2xl pr-1 transition-colors', c.id === activeId ? 'bg-neutral-100' : 'hover:bg-neutral-50')}
                  style={{ animationDelay: `${Math.min(i, 10) * 25}ms` }}
                >
                  {renamingId === c.id ? (
                    <input
                      autoFocus
                      value={renameText}
                      onChange={e => setRenameText(e.target.value)}
                      onBlur={commitRename}
                      onKeyDown={e => {
                        if (e.key === 'Enter') commitRename()
                        if (e.key === 'Escape') setRenamingId(null)
                      }}
                      className="m-2 min-w-0 flex-1 rounded-xl border border-neutral-900 bg-white px-3 py-2 text-sm outline-none"
                    />
                  ) : (
                    <button type="button" onClick={() => openChat(c.id)} className="min-w-0 flex-1 px-3 py-3 text-left">
                      <div className="flex items-center gap-1.5">
                        {c.pinned && <Pin className="size-3 shrink-0 fill-current text-neutral-500" />}
                        <span className="truncate text-sm font-medium text-neutral-900">{c.title}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-neutral-400">{new Date(c.updatedAt).toLocaleDateString()}</div>
                    </button>
                  )}
                  {renamingId !== c.id && (
                    <div className="flex shrink-0 items-center opacity-0 group-hover:opacity-100 max-md:opacity-100">
                      <RowButton label={c.pinned ? 'Unpin' : 'Pin'} onClick={() => togglePin(c.id)}>
                        <Pin className={cn('size-4', c.pinned && 'fill-current')} />
                      </RowButton>
                      <RowButton
                        label="Rename"
                        onClick={() => {
                          setRenamingId(c.id)
                          setRenameText(c.title)
                        }}
                      >
                        <Pencil className="size-4" />
                      </RowButton>
                      <RowButton label="Delete chat" danger onClick={() => deleteChat(c.id)}>
                        <Trash2 className="size-4" />
                      </RowButton>
                    </div>
                  )}
                </div>
              ))}
            </div>
            <div className="mx-4 mb-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setHistoryOpen(false)
                  setCustomizeOpen(true)
                }}
                className="mf-press flex items-center justify-center gap-2 rounded-2xl border border-black/[0.07] px-3 py-3 text-sm font-medium text-neutral-800 hover:bg-neutral-50"
              >
                <SlidersHorizontal className="size-4" /> Customize
              </button>
              <Link to="/settings" className="mf-press flex items-center justify-center gap-2 rounded-2xl border border-black/[0.07] px-3 py-3 text-sm font-medium text-neutral-800 hover:bg-neutral-50">
                <Settings className="size-4" /> Settings
              </Link>
            </div>
          </aside>
        </div>
      )}

      {/* ── Customize sheet ──────────────────────────────────────────────── */}
      {customizeOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
          <button type="button" aria-label="Close" onClick={() => setCustomizeOpen(false)} className="mf-fade-in absolute inset-0 bg-black/25 backdrop-blur-[2px]" />
          <div className="mf-sheet-up safe-bottom relative flex max-h-[86dvh] w-full max-w-md flex-col rounded-t-[2rem] bg-white shadow-2xl sm:rounded-[2rem]">
            <div className="flex items-center justify-between px-5 pb-2 pt-5">
              <h2 className="text-base font-semibold tracking-tight">Customize</h2>
              <button type="button" onClick={() => setCustomizeOpen(false)} aria-label="Close" className="mf-press flex size-8 items-center justify-center rounded-xl hover:bg-neutral-100">
                <X className="size-4" />
              </button>
            </div>
            <div className="premium-scroll min-h-0 flex-1 space-y-5 overflow-y-auto px-5 pb-6 pt-2">
              <label className="block">
                <span className="mb-1.5 block text-[13px] font-semibold text-neutral-800">Tumhara naam</span>
                <input
                  value={prefs.name}
                  onChange={e => updatePrefs({ name: e.target.value.slice(0, 30) })}
                  placeholder="Suman"
                  className="w-full rounded-2xl bg-neutral-100 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-neutral-900"
                />
              </label>
              <div>
                <span className="mb-1.5 block text-[13px] font-semibold text-neutral-800">Bolne ka tareeka</span>
                <Chips
                  value={prefs.tone}
                  onChange={(v: Tone) => updatePrefs({ tone: v })}
                  options={[
                    ['auto', 'Auto'],
                    ['casual', 'Casual'],
                    ['polite', 'Polite'],
                    ['direct', 'Direct'],
                  ]}
                />
              </div>
              <div>
                <span className="mb-1.5 block text-[13px] font-semibold text-neutral-800">Jawab ki lambai</span>
                <Chips
                  value={prefs.length}
                  onChange={(v: Length) => updatePrefs({ length: v })}
                  options={[
                    ['short', 'Chhota'],
                    ['balanced', 'Balanced'],
                    ['detailed', 'Detail'],
                  ]}
                />
              </div>
              <label className="block">
                <span className="mb-1.5 block text-[13px] font-semibold text-neutral-800">Custom instructions</span>
                <textarea
                  value={prefs.instructions}
                  onChange={e => updatePrefs({ instructions: e.target.value.slice(0, 4000) })}
                  rows={5}
                  placeholder="Jaise: Hamesha Hinglish mein jawab do. Main ek student hoon."
                  className="w-full resize-none rounded-2xl bg-neutral-100 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-neutral-900"
                />
                <span className="mt-1 block text-xs text-neutral-400">Har naye message ke saath AI ko bheji jaati hain.</span>
              </label>
            </div>
          </div>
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
                <ModelRow selected={model === 'auto'} title="Auto" sub="Sabse best available free model apne aap" onClick={() => pickModel('auto')} highlight />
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

function MenuItem({ icon, label, right, onClick }: { icon: React.ReactNode; label: string; right?: React.ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="mf-press flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-neutral-800 hover:bg-neutral-100">
      <span className="text-neutral-600">{icon}</span>
      <span className="flex-1">{label}</span>
      {right}
    </button>
  )
}

function RowButton({ label, danger, onClick, children }: { label: string; danger?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={cn('mf-press flex size-8 items-center justify-center rounded-xl text-neutral-400 hover:bg-white', danger ? 'hover:text-red-600' : 'hover:text-neutral-900')}
    >
      {children}
    </button>
  )
}

function Chips<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map(([v, label]) => (
        <button
          key={v}
          type="button"
          onClick={() => onChange(v)}
          className={cn('mf-press rounded-full px-4 py-2 text-[13px] font-semibold transition-colors', value === v ? 'bg-neutral-950 text-white' : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200')}
        >
          {label}
        </button>
      ))}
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

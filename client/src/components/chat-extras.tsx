import { useState } from 'react'
import {
  Check,
  ChevronDown,
  Download,
  FileArchive,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Globe,
  Loader2,
  Presentation,
  Sparkles,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { toast } from '@/lib/toast'
import { RunningLogo } from '@/components/brand-logo'
import { approxSize, buildFile, downloadBlob, extOf, fileKind, type FileKind } from '@/lib/file-builders'

// ── Thinking / summary timeline ─────────────────────────────────────────────

interface ThinkingProps {
  /** The reply is still being written. */
  live: boolean
  /** The reply has no visible text yet. */
  empty: boolean
  searched?: boolean
  sources?: { title: string; url: string }[]
  searchMs?: number
  reasoning?: string
  ms?: number
  via?: string
}

function host(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

export function ThinkingPanel({ live, empty, searched, sources = [], searchMs, reasoning, ms, via }: ThinkingProps) {
  const [open, setOpen] = useState(false)
  const hasDetail = !!searched || !!reasoning
  const writing = live && !empty

  // Nothing to show once the reply is done and there was no search or reasoning.
  if (!live && !hasDetail) return null

  const steps: { label: string; detail?: string; state: 'done' | 'active' }[] = []
  steps.push({ label: 'Question samjha', state: 'done' })
  if (searched) {
    steps.push({
      label: `Web par search kiya${sources.length ? ` · ${sources.length} sources` : ''}`,
      detail: searchMs ? `${(searchMs / 1000).toFixed(1)}s` : undefined,
      state: 'done',
    })
  }
  if (reasoning) steps.push({ label: 'Soch-vichar', state: live && empty ? 'active' : 'done' })
  steps.push({ label: live ? 'Jawab likh raha hoon' : 'Jawab taiyaar', state: live ? 'active' : 'done' })

  const title = live ? (empty ? 'Soch raha hoon…' : 'Likh raha hoon…') : 'Summary'

  return (
    <div className="mf-fade-in mb-2">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        className="mf-press flex items-center gap-2 rounded-full border border-black/[0.07] bg-neutral-50 py-1.5 pl-2.5 pr-3 text-[13px] font-medium text-neutral-600 hover:bg-neutral-100"
      >
        {live && !writing ? <RunningLogo size={20} /> : <Sparkles className="size-3.5" />}
        <span className={cn(live && empty && 'mf-shimmer-text')}>{title}</span>
        {!live && ms ? <span className="text-neutral-400">· {(ms / 1000).toFixed(1)}s</span> : null}
        <ChevronDown className={cn('size-3.5 text-neutral-400 transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <div className="mf-fade-in mt-2 rounded-2xl border border-black/[0.06] bg-white p-3.5">
          <ol className="relative space-y-3 pl-5">
            <span aria-hidden className="absolute bottom-1 left-[5px] top-1 w-px bg-neutral-200" />
            {steps.map(s => (
              <li key={s.label} className="relative">
                <span
                  aria-hidden
                  className={cn(
                    'absolute -left-5 top-[5px] size-[11px] rounded-full border-2 border-white',
                    s.state === 'done' ? 'bg-neutral-900' : 'mf-live-dot !size-[11px] !border-2 !border-white',
                  )}
                />
                <div className="text-[13px] font-medium text-neutral-800">
                  {s.label}
                  {s.detail ? <span className="ml-1.5 font-normal text-neutral-400">{s.detail}</span> : null}
                </div>
              </li>
            ))}
          </ol>

          {sources.length > 0 && (
            <div className="mt-3 space-y-1.5 border-t border-black/[0.05] pt-3">
              {sources.map((s, i) => (
                <a
                  key={s.url}
                  href={s.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="flex items-center gap-2 rounded-xl px-2 py-1.5 text-[13px] text-neutral-700 hover:bg-neutral-50"
                >
                  <Globe className="size-3.5 shrink-0 text-neutral-400" />
                  <span className="min-w-0 flex-1 truncate">
                    [{i + 1}] {s.title || host(s.url)}
                  </span>
                  <span className="shrink-0 text-[11px] text-neutral-400">{host(s.url)}</span>
                </a>
              ))}
            </div>
          )}

          {reasoning && (
            <div className="premium-scroll mt-3 max-h-48 overflow-y-auto whitespace-pre-wrap break-words border-t border-black/[0.05] pt-3 text-[12.5px] leading-relaxed text-neutral-500">
              {reasoning}
            </div>
          )}
          {via && <div className="mt-3 text-[11px] text-neutral-400">Model: {via}</div>}
        </div>
      )}
    </div>
  )
}

// ── File card ───────────────────────────────────────────────────────────────

const KIND_META: Record<FileKind, { label: string; Icon: typeof FileText; tone: string }> = {
  pdf: { label: 'PDF', Icon: FileText, tone: 'bg-red-50 text-red-600' },
  word: { label: 'Word', Icon: FileText, tone: 'bg-blue-50 text-blue-600' },
  excel: { label: 'Excel', Icon: FileSpreadsheet, tone: 'bg-emerald-50 text-emerald-600' },
  powerpoint: { label: 'PowerPoint', Icon: Presentation, tone: 'bg-orange-50 text-orange-600' },
  zip: { label: 'ZIP', Icon: FileArchive, tone: 'bg-amber-50 text-amber-700' },
  code: { label: 'Code', Icon: FileCode2, tone: 'bg-violet-50 text-violet-600' },
  text: { label: 'Text', Icon: FileText, tone: 'bg-neutral-100 text-neutral-600' },
}

export function FileCard({ name, content, pending }: { name: string; content: string; pending: boolean }) {
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const kind = fileKind(name)
  const { label, Icon, tone } = KIND_META[kind]

  const download = async () => {
    if (busy || pending) return
    setBusy(true)
    try {
      const blob = await buildFile(name, content)
      downloadBlob(name, blob)
      setDone(true)
      setTimeout(() => setDone(false), 2200)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'File nahi ban payi')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mf-fade-up my-3 flex w-full max-w-md items-center gap-3 rounded-2xl border border-black/[0.08] bg-white p-3 shadow-[var(--shadow-soft)]">
      <span className={cn('flex size-12 shrink-0 items-center justify-center rounded-xl', tone)}>
        {pending ? <Loader2 className="size-5 animate-spin" /> : <Icon className="size-5" strokeWidth={1.75} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-neutral-900">{name}</span>
        <span className="block text-xs text-neutral-500">
          {pending ? 'Bana raha hoon…' : `${label} · .${extOf(name)} · ${approxSize(content)}`}
        </span>
      </span>
      <button
        type="button"
        onClick={download}
        disabled={pending || busy}
        className="mf-press flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-neutral-950 px-4 text-[13px] font-semibold text-white disabled:opacity-40"
      >
        {busy ? <Loader2 className="size-4 animate-spin" /> : done ? <Check className="mf-pop size-4" /> : <Download className="size-4" />}
        {done ? 'Saved' : 'Download'}
      </button>
    </div>
  )
}

// ── Poll panel ──────────────────────────────────────────────────────────────

export function PollPanel({
  question,
  options,
  pending,
  answered,
  disabled,
  onPick,
}: {
  question: string
  options: string[]
  pending: boolean
  /** The option the user already picked, when there is a later message. */
  answered?: string
  disabled: boolean
  onPick: (option: string) => void
}) {
  if (pending) {
    return (
      <div className="my-3 flex items-center gap-2 text-sm text-neutral-500">
        <Loader2 className="size-4 animate-spin" /> Sawaal taiyaar ho raha hai…
      </div>
    )
  }
  return (
    <div className="mf-fade-up my-3 w-full max-w-md rounded-2xl border border-black/[0.08] bg-white p-4 shadow-[var(--shadow-soft)]">
      <div className="mb-3 text-[15px] font-semibold leading-snug text-neutral-950">{question}</div>
      <div className="space-y-2">
        {options.map((o, i) => {
          const picked = answered === o
          return (
            <button
              key={o}
              type="button"
              disabled={disabled || !!answered}
              onClick={() => onPick(o)}
              className={cn(
                'mf-press flex w-full items-center gap-3 rounded-xl border px-3.5 py-3 text-left text-sm transition-colors',
                picked
                  ? 'border-neutral-950 bg-neutral-950 text-white'
                  : 'border-black/[0.08] text-neutral-800 hover:border-neutral-900 disabled:opacity-60 disabled:hover:border-black/[0.08]',
              )}
            >
              <span
                className={cn(
                  'flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                  picked ? 'bg-white/20' : 'bg-neutral-100 text-neutral-600',
                )}
              >
                {picked ? <Check className="size-3.5" /> : i + 1}
              </span>
              <span className="min-w-0 flex-1">{o}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

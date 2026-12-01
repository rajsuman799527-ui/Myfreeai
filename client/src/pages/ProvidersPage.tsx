import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowUpRight, Check, KeyRound, Plus, RefreshCw, Search, Settings2, Zap } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { cn } from '@/lib/utils'
import { invalidateSearchQueries } from '@/lib/search'
import { AddKeyDialog } from '@/components/keys/add-key-dialog'
import { LISTED_PLATFORMS } from '@/components/keys/shared'
import type { ApiKey, Platform } from '../../../shared/types'

type Filter = 'all' | 'connected' | 'nokey' | 'available'

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'Sab' },
  { id: 'connected', label: 'Connected' },
  { id: 'nokey', label: 'Bina key' },
  { id: 'available', label: 'Available' },
]

// "Speka ($1 shared monthly credits)" -> { name: "Speka", note: "$1 shared monthly credits" }
function splitLabel(label: string): { name: string; note: string } {
  const m = /^(.*?)\s*\((.*)\)\s*$/.exec(label)
  return m ? { name: m[1], note: m[2] } : { name: label, note: '' }
}

type Health = 'ok' | 'limited' | 'bad' | 'idle'

function healthOf(keys: ApiKey[]): Health {
  if (keys.length === 0) return 'idle'
  if (keys.some(k => k.status === 'healthy')) return 'ok'
  if (keys.some(k => k.status === 'rate_limited')) return 'limited'
  if (keys.every(k => k.status === 'invalid' || k.status === 'error')) return 'bad'
  return 'ok'
}

const HEALTH_UI: Record<Health, { label: string; dot: string; text: string }> = {
  ok: { label: 'Connected', dot: 'bg-emerald-500', text: 'text-emerald-700' },
  limited: { label: 'Limit hit', dot: 'bg-amber-500', text: 'text-amber-700' },
  bad: { label: 'Key check karo', dot: 'bg-red-500', text: 'text-red-700' },
  idle: { label: 'Not connected', dot: 'bg-neutral-300', text: 'text-neutral-400' },
}

export default function ProvidersPage() {
  const queryClient = useQueryClient()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [addOpen, setAddOpen] = useState(false)
  const [addPlatform, setAddPlatform] = useState<Platform | ''>('')

  const { data: keys = [], isLoading } = useQuery<ApiKey[]>({
    queryKey: ['keys'],
    queryFn: () => apiFetch('/api/keys'),
  })

  const checkAll = useMutation({
    mutationFn: () => apiFetch('/api/health/check-all', { method: 'POST' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['health'] })
      queryClient.invalidateQueries({ queryKey: ['keys'] })
      invalidateSearchQueries(queryClient)
    },
  })

  const byPlatform = useMemo(() => {
    const map = new Map<string, ApiKey[]>()
    for (const k of keys) map.set(k.platform, [...(map.get(k.platform) ?? []), k])
    return map
  }, [keys])

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return LISTED_PLATFORMS.map(p => {
      const mine = byPlatform.get(p.value) ?? []
      const { name, note } = splitLabel(p.label)
      return { p, name, note, mine, health: healthOf(mine) }
    })
      .filter(r => {
        if (q && !`${r.name} ${r.note} ${r.p.value}`.toLowerCase().includes(q)) return false
        if (filter === 'connected') return r.mine.length > 0
        if (filter === 'nokey') return Boolean(r.p.keyless)
        if (filter === 'available') return r.mine.length === 0
        return true
      })
      .sort((a, b) => {
        const ac = a.mine.length > 0 ? 0 : a.p.keyless ? 1 : 2
        const bc = b.mine.length > 0 ? 0 : b.p.keyless ? 1 : 2
        return ac - bc || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
      })
  }, [byPlatform, filter, query])

  const connectedCount = LISTED_PLATFORMS.filter(p => (byPlatform.get(p.value) ?? []).length > 0).length

  const openAdd = (platform: Platform | '' = '') => {
    setAddPlatform(platform)
    setAddOpen(true)
  }

  return (
    <div className="mx-auto w-full max-w-3xl">
      {/* Hero stats */}
      <div className="mf-fade-up relative overflow-hidden rounded-[2rem] bg-neutral-950 p-6 text-white shadow-[var(--shadow-lift)]">
        <div aria-hidden className="pointer-events-none absolute -right-10 -top-10 size-52 rounded-full bg-white/10 blur-2xl" />
        <div className="relative flex items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.14em] text-white/50">AI Providers</p>
            <p className="mt-2 text-5xl font-semibold tracking-tight">
              {connectedCount}
              <span className="text-2xl text-white/40"> / {LISTED_PLATFORMS.length}</span>
            </p>
            <p className="mt-1 text-sm text-white/60">providers connected</p>
          </div>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => openAdd()}
              className="mf-press flex items-center justify-center gap-2 rounded-2xl bg-white px-4 py-2.5 text-sm font-semibold text-neutral-950"
            >
              <Plus className="size-4" /> API key add
            </button>
            <button
              type="button"
              onClick={() => checkAll.mutate()}
              disabled={checkAll.isPending || keys.length === 0}
              className="mf-press flex items-center justify-center gap-2 rounded-2xl bg-white/10 px-4 py-2.5 text-sm font-medium text-white disabled:opacity-40"
            >
              <RefreshCw className={cn('size-4', checkAll.isPending && 'animate-spin')} />
              {checkAll.isPending ? 'Check ho raha…' : 'Check all'}
            </button>
          </div>
        </div>
      </div>

      {/* Search + filters */}
      <div className="sticky top-[57px] z-10 -mx-4 mt-5 bg-white/90 px-4 pb-3 pt-2 backdrop-blur-xl sm:mx-0 sm:px-0">
        <div className="flex items-center gap-2 rounded-2xl bg-neutral-100 px-4 py-3">
          <Search className="size-4 text-neutral-400" />
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Provider dhundo…"
            className="flex-1 bg-transparent text-[15px] outline-none placeholder:text-neutral-400"
          />
        </div>
        <div className="premium-scroll mt-3 flex gap-2 overflow-x-auto pb-1">
          {FILTERS.map(f => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={cn(
                'mf-press shrink-0 rounded-full px-4 py-1.5 text-[13px] font-medium transition-colors',
                filter === f.id ? 'bg-neutral-950 text-white' : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Provider list */}
      <div className="space-y-2.5 pb-10">
        {isLoading &&
          Array.from({ length: 6 }).map((_, i) => <div key={i} className="mf-skeleton h-[74px] rounded-3xl" />)}

        {!isLoading && rows.length === 0 && (
          <div className="py-16 text-center text-sm text-neutral-400">Koi provider nahi mila.</div>
        )}

        {rows.map((r, i) => {
          const ui = HEALTH_UI[r.health]
          const connected = r.mine.length > 0
          return (
            <div
              key={r.p.value}
              className="mf-card mf-fade-up flex items-center gap-3.5 p-3.5"
              style={{ animationDelay: `${Math.min(i, 12) * 35}ms` }}
            >
              <div
                className={cn(
                  'flex size-12 shrink-0 items-center justify-center rounded-2xl text-lg font-semibold',
                  connected ? 'bg-neutral-950 text-white' : 'bg-neutral-100 text-neutral-500',
                )}
              >
                {r.name.charAt(0).toUpperCase()}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-[15px] font-semibold tracking-tight text-neutral-950">{r.name}</span>
                  {r.p.keyless && (
                    <span className="flex shrink-0 items-center gap-1 rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] font-semibold text-neutral-600">
                      <Zap className="size-3" /> NO KEY
                    </span>
                  )}
                </div>
                <p className="mt-0.5 truncate text-xs text-neutral-500">{r.note || 'Free tier'}</p>
                {connected && r.mine.length > 1 && (
                  <p className="mt-0.5 text-[11px] text-neutral-400">{r.mine.length} keys</p>
                )}
              </div>

              {/* Side status + action */}
              <div className="flex shrink-0 flex-col items-end gap-1.5">
                <span className={cn('flex items-center gap-1.5 text-[11px] font-semibold', ui.text)}>
                  <span className="relative flex size-2">
                    {r.health === 'ok' && <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-60" />}
                    <span className={cn('relative inline-flex size-2 rounded-full', ui.dot)} />
                  </span>
                  {ui.label}
                </span>
                <div className="flex items-center gap-1.5">
                  {r.p.url && (
                    <a
                      href={r.p.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`${r.name} key page`}
                      className="mf-press flex size-8 items-center justify-center rounded-xl text-neutral-400 hover:bg-neutral-100 hover:text-neutral-800"
                    >
                      <ArrowUpRight className="size-4" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => openAdd(r.p.value)}
                    className={cn(
                      'mf-press flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold',
                      connected ? 'bg-neutral-100 text-neutral-800 hover:bg-neutral-200' : 'bg-neutral-950 text-white',
                    )}
                  >
                    {connected ? <Check className="size-3.5" /> : <KeyRound className="size-3.5" />}
                    {connected ? 'Add key' : 'Connect'}
                  </button>
                </div>
              </div>
            </div>
          )
        })}

        <Link
          to="/keys"
          className="mf-press mt-4 flex items-center justify-center gap-2 rounded-2xl border border-black/[0.07] py-3.5 text-sm font-medium text-neutral-700 hover:bg-neutral-50"
        >
          <Settings2 className="size-4" /> Advanced: quotas, router key, backups
        </Link>
      </div>

      <AddKeyDialog open={addOpen} onOpenChange={setAddOpen} initialPlatform={addPlatform || undefined} />
    </div>
  )
}

import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  BarChart3,
  Bot,
  ChevronRight,
  Crown,
  KeyRound,
  LayoutGrid,
  LogOut,
  Mail,
  MessagesSquare,
  Plug,
  RefreshCw,
  ScrollText,
  SlidersHorizontal,
  Wand2,
} from 'lucide-react'
import { apiFetch, logout } from '@/lib/api'
import { cn } from '@/lib/utils'
import { OPEN_UPDATES_EVENT } from '@/lib/updates'
import { usePremium } from '@/hooks/use-premium'
import { BrandLogo } from '@/components/brand-logo'
import { ChangeCredentialsModal, type AuthStatus } from '@/components/auth-gate'
import { SettingsDialog } from '@/components/settings-dialog'
import type { ApiKey } from '../../../shared/types'

interface RowProps {
  to?: string
  onClick?: () => void
  icon: ReactNode
  title: string
  sub?: string
  badge?: ReactNode
  danger?: boolean
  index: number
}

function Row({ to, onClick, icon, title, sub, badge, danger, index }: RowProps) {
  const inner = (
    <>
      <span
        className={cn(
          'flex size-11 shrink-0 items-center justify-center rounded-2xl',
          danger ? 'bg-red-50 text-red-600' : 'bg-neutral-100 text-neutral-800',
        )}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1 text-left">
        <span className={cn('block truncate text-[15px] font-semibold tracking-tight', danger ? 'text-red-600' : 'text-neutral-950')}>{title}</span>
        {sub && <span className="mt-0.5 block truncate text-xs text-neutral-500">{sub}</span>}
      </span>
      {badge}
      {!danger && <ChevronRight className="size-4 shrink-0 text-neutral-300" />}
    </>
  )
  const cls = 'mf-card mf-fade-up mf-press flex w-full items-center gap-3.5 p-3.5'
  const style = { animationDelay: `${index * 40}ms` }
  return to ? (
    <Link to={to} className={cls} style={style}>
      {inner}
    </Link>
  ) : (
    <button type="button" onClick={onClick} className={cls} style={style}>
      {inner}
    </button>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-7">
      <h2 className="mb-2.5 px-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-neutral-400">{title}</h2>
      <div className="space-y-2.5">{children}</div>
    </section>
  )
}

export default function SettingsPage() {
  const [prefsOpen, setPrefsOpen] = useState(false)
  const [credentialsMode, setCredentialsMode] = useState<'password' | 'email' | null>(null)

  const { data: keys = [] } = useQuery<ApiKey[]>({ queryKey: ['keys'], queryFn: () => apiFetch('/api/keys') })
  const { data: authStatus } = useQuery<AuthStatus>({
    queryKey: ['auth-status'],
    queryFn: () => apiFetch('/api/auth/status'),
    staleTime: 30_000,
  })
  const { licensed } = usePremium()

  const connected = new Set(keys.map(k => k.platform)).size
  const isDesktop = (window as Window & { __FREEAPI_DESKTOP__?: boolean }).__FREEAPI_DESKTOP__ === true
  const showLocalCredentials = authStatus?.hasLocalPassword !== false

  return (
    <div className="mx-auto w-full max-w-2xl pb-12">
      {/* Hero */}
      <div className="mf-fade-up relative overflow-hidden rounded-[2rem] border border-black/[0.06] bg-gradient-to-b from-neutral-50 to-white p-6 text-center shadow-[var(--shadow-soft)]">
        <div className="mf-float mx-auto mb-4 w-fit">
          <BrandLogo size={72} aura />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-neutral-950">MyFree AI</h1>
        <p className="mt-1 text-sm text-neutral-500">Saare free AI, ek premium jagah.</p>
        <Link
          to="/settings/providers"
          className="mf-press mt-4 inline-flex items-center gap-2 rounded-full bg-neutral-950 px-4 py-2 text-[13px] font-semibold text-white"
        >
          <span className="relative flex size-2">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-70" />
            <span className="relative inline-flex size-2 rounded-full bg-emerald-400" />
          </span>
          {connected} providers connected
        </Link>
      </div>

      <Section title="AI">
        <Row
          index={0}
          to="/settings/providers"
          icon={<Plug className="size-5" strokeWidth={1.75} />}
          title="Providers"
          sub="Free AI connect karo aur API key add karo"
          badge={<span className="rounded-full bg-neutral-950 px-2.5 py-1 text-[11px] font-semibold text-white">{connected}</span>}
        />
        <Row index={1} to="/settings/behavior" icon={<Wand2 className="size-5" strokeWidth={1.75} />} title="AI Behavior" sub="Tone, jawab ki length aur apni knowledge/rules" />
        <Row index={1} to="/models/chat" icon={<LayoutGrid className="size-5" strokeWidth={1.75} />} title="Models" sub="Chat, image, video, audio aur embedding models" />
        <Row index={2} to="/keys" icon={<KeyRound className="size-5" strokeWidth={1.75} />} title="API & Router key" sub="Unified key, quotas, backups, proxy" />
        <Row index={3} to="/agents" icon={<Bot className="size-5" strokeWidth={1.75} />} title="Agents" sub="Coding agents aur CLI tools connect karo" />
      </Section>

      <Section title="Insights">
        <Row index={4} to="/analytics" icon={<BarChart3 className="size-5" strokeWidth={1.75} />} title="Analytics" sub="Usage, tokens aur latency" />
        <Row index={5} to="/logs" icon={<ScrollText className="size-5" strokeWidth={1.75} />} title="Logs" sub="Har request ki history" />
        <Row index={6} to="/models/fusion" icon={<MessagesSquare className="size-5" strokeWidth={1.75} />} title="Fusion" sub="Kai models ka combined jawab" />
      </Section>

      <Section title="App">
        <Row index={7} onClick={() => setPrefsOpen(true)} icon={<SlidersHorizontal className="size-5" strokeWidth={1.75} />} title="Preferences" sub="Language aur app options" />
        <Row
          index={8}
          to="/premium"
          icon={<Crown className="size-5" strokeWidth={1.75} />}
          title="Premium"
          sub={licensed ? 'Active hai' : 'Live catalog unlock karo'}
        />
        <Row
          index={9}
          onClick={() => window.dispatchEvent(new Event(OPEN_UPDATES_EVENT))}
          icon={<RefreshCw className="size-5" strokeWidth={1.75} />}
          title="Updates"
          sub="Nayi version check karo"
        />
      </Section>

      {!isDesktop && (
        <Section title="Account">
          {showLocalCredentials && (
            <>
              <Row index={10} onClick={() => setCredentialsMode('email')} icon={<Mail className="size-5" strokeWidth={1.75} />} title="Email badlo" />
              <Row index={11} onClick={() => setCredentialsMode('password')} icon={<KeyRound className="size-5" strokeWidth={1.75} />} title="Password badlo" />
            </>
          )}
          <Row index={12} onClick={() => logout()} icon={<LogOut className="size-5" strokeWidth={1.75} />} title="Sign out" danger />
        </Section>
      )}

      <SettingsDialog open={prefsOpen} onOpenChange={setPrefsOpen} />
      {credentialsMode && <ChangeCredentialsModal mode={credentialsMode} onClose={() => setCredentialsMode(null)} />}
    </div>
  )
}

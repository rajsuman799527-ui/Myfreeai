import { Suspense, lazy, useEffect, useState, type ReactNode } from 'react'
import { BrowserRouter, Routes, Route, Navigate, Link, useLocation } from 'react-router-dom'
import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ArrowLeft } from 'lucide-react'
import { ErrorBoundary } from '@/components/error-boundary'
import { AuthGate } from '@/components/auth-gate'
import { CommandPalette } from '@/components/command-palette'
import { UpdatesDialog } from '@/components/updates-dialog'
import { OPEN_UPDATES_EVENT } from '@/lib/updates'
import { Toaster } from '@/components/toaster'
import { UpdateReminder } from '@/components/update-reminder'
import { NewBuildPrompt } from '@/components/new-build-prompt'
import { BrandLogo } from '@/components/brand-logo'
import { I18nProvider } from '@/i18n'
import { toast } from '@/lib/toast'
import { ThemeProvider } from '@/theme'

// Every page is code-split. The chat screen is the home screen, so it is the
// only one most visits ever download; Settings and everything behind it load
// on first navigation.
const ChatPage = lazy(() => import('@/pages/ChatPage'))
const SettingsPage = lazy(() => import('@/pages/SettingsPage'))
const BehaviorPage = lazy(() => import('@/pages/BehaviorPage'))
const ProvidersPage = lazy(() => import('@/pages/ProvidersPage'))
const KeysPage = lazy(() => import('@/pages/KeysPage'))
const FallbackPage = lazy(() => import('@/pages/FallbackPage'))
const ModelDetailPage = lazy(() => import('@/pages/ModelDetailPage'))
const FusionPage = lazy(() => import('@/pages/FusionPage'))
const EmbeddingsPage = lazy(() => import('@/pages/EmbeddingsPage'))
const ImagePage = lazy(() => import('@/pages/ImagePage'))
const VideoPage = lazy(() => import('@/pages/VideoPage'))
const AudioPage = lazy(() => import('@/pages/AudioPage'))
const SearchPage = lazy(() => import('@/pages/SearchPage'))
const DecisionPage = lazy(() => import('@/pages/DecisionPage'))
const MediaDetailPage = lazy(() => import('@/pages/MediaDetailPage'))
const EmbeddingDetailPage = lazy(() => import('@/pages/EmbeddingDetailPage'))
const AnalyticsPage = lazy(() => import('@/pages/AnalyticsPage'))
const LogsPage = lazy(() => import('@/pages/LogsPage'))
const PremiumPage = lazy(() => import('@/pages/PremiumPage'))
const NotFoundPage = lazy(() => import('@/pages/NotFoundPage'))
const AgentsPage = lazy(() => import('@/pages/AgentsPage'))

// Every failed mutation surfaces as an error toast, so no action fails
// silently. A page that already shows the failure inline can opt out with
// `meta: { silenceToast: true }` on the mutation.
const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000 } },
  mutationCache: new MutationCache({
    onError: (error, _variables, _context, mutation) => {
      if (mutation.meta?.silenceToast) return
      toast.error(error instanceof Error ? error.message : String(error))
    },
  }),
})

// True when the dashboard runs inside the desktop shell (Electron preload sets
// this). The window then needs the desktop classes the CSS keys off.
const isDesktopApp =
  typeof window !== 'undefined' &&
  (window as Window & { __FREEAPI_DESKTOP__?: boolean }).__FREEAPI_DESKTOP__ === true
if (isDesktopApp) document.documentElement.classList.add('desktop')

// Title shown in the settings frame header, by route prefix (first match wins).
const FRAME_TITLES: [string, string][] = [
  ['/settings/providers', 'Providers'],
  ['/settings/behavior', 'AI Behavior'],
  ['/settings', 'Settings'],
  ['/models', 'Models'],
  ['/keys', 'API & Keys'],
  ['/agents', 'Agents'],
  ['/analytics', 'Analytics'],
  ['/logs', 'Logs'],
  ['/premium', 'Premium'],
]

function RouteFallback() {
  return (
    <div className="flex min-h-[50vh] items-center justify-center" role="status" aria-busy="true">
      <div className="mf-float">
        <BrandLogo size={44} aura />
      </div>
    </div>
  )
}

// Keyed by pathname so navigating away from a crashed page resets the boundary.
function PageBoundary({ children }: { children: ReactNode }) {
  const location = useLocation()
  return <ErrorBoundary key={location.pathname}>{children}</ErrorBoundary>
}

// Frame for every screen except the chat: a slim glass header with a back
// arrow and the page title. There is no top navbar and no bottom navigation;
// Settings is the only door to these pages.
function SettingsFrame({ children }: { children: ReactNode }) {
  const location = useLocation()
  const title = FRAME_TITLES.find(([prefix]) => location.pathname.startsWith(prefix))?.[1] ?? ''
  // One level up: nested settings pages go back to Settings, Settings goes home.
  const back = location.pathname === '/settings' ? '/' : '/settings'
  return (
    <div className="min-h-dvh bg-white">
      <header className="mf-glass safe-top sticky top-0 z-30 border-b border-black/[0.05]">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-3 py-2.5 sm:px-6">
          <Link
            to={back}
            aria-label="Back"
            className="mf-press flex size-10 items-center justify-center rounded-2xl text-neutral-800 hover:bg-neutral-100"
          >
            <ArrowLeft className="size-5" strokeWidth={1.75} />
          </Link>
          <h1 className="flex-1 truncate text-[17px] font-semibold tracking-tight text-neutral-950">{title}</h1>
          <BrandLogo size={30} />
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6">
        <PageBoundary>{children}</PageBoundary>
      </main>
    </div>
  )
}

const frame = (node: ReactNode) => <SettingsFrame>{node}</SettingsFrame>

// The update pill (UpdateReminder) lives outside any page and asks for this
// dialog by event, so the listener has to sit at the app level.
function UpdatesHost() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const show = () => setOpen(true)
    window.addEventListener(OPEN_UPDATES_EVENT, show)
    return () => window.removeEventListener(OPEN_UPDATES_EVENT, show)
  }, [])
  return <UpdatesDialog open={open} onOpenChange={setOpen} />
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <I18nProvider>
          <BrowserRouter basename={import.meta.env.BASE_URL}>
            <AuthGate>
              <div className="min-h-dvh bg-white">
                <Suspense fallback={<RouteFallback />}>
                  <Routes>
                    {/* Home: the chat, full screen, no navigation chrome. */}
                    <Route
                      path="/"
                      element={
                        <ErrorBoundary>
                          <ChatPage />
                        </ErrorBoundary>
                      }
                    />
                    <Route path="/chat" element={<Navigate to="/" replace />} />
                    <Route path="/playground" element={<Navigate to="/" replace />} />
                    <Route path="/test" element={<Navigate to="/" replace />} />

                    {/* Settings and everything that used to sit in the navbar. */}
                    <Route path="/settings" element={frame(<SettingsPage />)} />
                    <Route path="/settings/providers" element={frame(<ProvidersPage />)} />
                    <Route path="/settings/behavior" element={frame(<BehaviorPage />)} />
                    <Route path="/models" element={<Navigate to="/models/chat" replace />} />
                    <Route path="/models/chat" element={frame(<FallbackPage />)} />
                    <Route path="/models/chat/:id" element={frame(<ModelDetailPage />)} />
                    <Route path="/models/fusion" element={frame(<FusionPage />)} />
                    <Route path="/models/embeddings" element={frame(<EmbeddingsPage />)} />
                    <Route path="/models/embeddings/:id" element={frame(<EmbeddingDetailPage />)} />
                    <Route path="/models/image" element={frame(<ImagePage />)} />
                    <Route path="/models/image/:id" element={frame(<MediaDetailPage modality="image" />)} />
                    <Route path="/models/video" element={frame(<VideoPage />)} />
                    <Route path="/models/video/:id" element={frame(<MediaDetailPage modality="video" />)} />
                    <Route path="/models/audio" element={frame(<AudioPage />)} />
                    <Route path="/models/audio/:id" element={frame(<MediaDetailPage modality="audio" />)} />
                    <Route path="/models/transcription/:id" element={frame(<MediaDetailPage modality="transcription" />)} />
                    <Route path="/models/search" element={frame(<SearchPage />)} />
                    <Route path="/models/decision" element={frame(<DecisionPage />)} />
                    <Route path="/keys" element={frame(<KeysPage />)} />
                    <Route path="/agents" element={frame(<AgentsPage />)} />
                    <Route path="/fallback" element={<Navigate to="/models/chat" replace />} />
                    <Route path="/analytics" element={frame(<AnalyticsPage />)} />
                    <Route path="/logs" element={frame(<LogsPage />)} />
                    <Route path="/premium" element={frame(<PremiumPage />)} />
                    <Route path="/health" element={<Navigate to="/settings/providers" replace />} />
                    <Route path="*" element={frame(<NotFoundPage />)} />
                  </Routes>
                </Suspense>
              </div>
              <Toaster />
              <CommandPalette />
              <UpdateReminder />
              <NewBuildPrompt />
              <UpdatesHost />
            </AuthGate>
          </BrowserRouter>
        </I18nProvider>
      </ThemeProvider>
    </QueryClientProvider>
  )
}

export default App

import { useEffect, useMemo, type ReactNode } from 'react'
import { ThemeContext } from '@/theme-context'

// MyFree AI ships a single, always-white theme. The provider keeps the same
// context shape the rest of the app expects (theme / setTheme / resolvedDark),
// but the value never leaves "light".
export function ThemeProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    const root = document.documentElement
    root.classList.remove('dark')
    root.style.colorScheme = 'light'
    root.dataset.themeChoice = 'light'
    try {
      window.localStorage.setItem('theme', 'light')
    } catch {
      /* storage unavailable: nothing to persist */
    }
  }, [])

  const value = useMemo(
    () => ({ theme: 'light' as const, setTheme: () => {}, resolvedDark: false }),
    [],
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The chat is a full-viewport screen: its transcript only scrolls inside its
// own pane when the page root has a definite height (h-dvh) and clips overflow.
// The shell no longer has a navbar or bottom navigation, so every other screen
// must be reachable through Settings.
const here = path.dirname(fileURLToPath(import.meta.url))
const app = readFileSync(path.join(here, 'App.tsx'), 'utf8')
const chat = readFileSync(path.join(here, 'pages/ChatPage.tsx'), 'utf8')
const settings = readFileSync(path.join(here, 'pages/SettingsPage.tsx'), 'utf8')

describe('app shell', () => {
  it('pins the chat to the viewport so only the transcript scrolls', () => {
    expect(chat).toMatch(/h-dvh flex-col overflow-hidden/)
    expect(chat).toMatch(/premium-scroll min-h-0 flex-1 overflow-y-auto/)
  })

  it('has no navbar: the chat is the home route', () => {
    expect(app).not.toMatch(/function Navbar/)
    expect(app).toMatch(/path="\/" *\n?\s*element=/)
  })

  it('links every former nav destination from Settings', () => {
    for (const to of ['/settings/providers', '/models/chat', '/keys', '/agents', '/analytics', '/logs', '/premium']) {
      expect(settings).toContain(`to="${to}"`)
    }
  })
})

import { useEffect, useState } from 'react'

// The app opens on the assistant: its robot fills the screen in LinkMisr's blue, its antenna light blinks in the
// logo's red, it winks and smiles over "AI-powered", and the whole of it lifts away to the page — 2.4 s, played by
// CSS alone (.ai-splash in index.css). Once a tab has played it, or any tab in the last ten minutes, it is not drawn
// again (opening a few tabs at once, a reload). A click or a key skips it; with reduced motion, and on paper, it
// never shows.
const SPLASH_KEY = 'ai-splash'
const SPLASH_AGAIN_MS = 10 * 60 * 1000

/** Whether the splash has played already: in this tab, or in any tab a short while ago. */
export function splashPlayed(session: Pick<Storage, 'getItem'>, local: Pick<Storage, 'getItem'>, now = Date.now()): boolean {
  if (session.getItem(SPLASH_KEY)) return true
  const last = Number(local.getItem(SPLASH_KEY)) || 0
  return now - last < SPLASH_AGAIN_MS
}

function playedAlready(): boolean {
  try {
    return splashPlayed(sessionStorage, localStorage)
  } catch {
    // storage refused: better not shown than shown on every page
    return true
  }
}

export function AiSplash() {
  const [gone, setGone] = useState(playedAlready)

  useEffect(() => {
    if (gone) return
    try {
      sessionStorage.setItem(SPLASH_KEY, '1')
      localStorage.setItem(SPLASH_KEY, String(Date.now()))
    } catch {
      // storage refused: it plays again next time, nothing worse
    }
    const skip = () => setGone(true)
    window.addEventListener('keydown', skip, { once: true })
    return () => window.removeEventListener('keydown', skip)
    // once, as the app opens: `gone` is read as it first was
  }, [])

  if (gone) return null
  return (
    <div
      className="ai-splash print:hidden"
      aria-hidden
      onClick={() => setGone(true)}
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget) setGone(true)
      }}
    >
      <div className="ai-splash-stage">
        <svg className="ai-splash-bot" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 8V4H8" />
          <circle className="ai-splash-light" cx="8" cy="4" r="0.9" stroke="none" />
          <rect width="16" height="12" x="4" y="8" rx="2" />
          <path d="M2 14h2" />
          <path d="M20 14h2" />
          <path d="M9 13v2" />
          <path className="ai-splash-eye-open" d="M15 13v2" />
          <path className="ai-splash-eye-shut" d="M13.9 14.4q1.1-1 2.2 0" />
          <path className="ai-splash-smile" d="M10 17.2q2 1.3 4 0" />
        </svg>
        <p className="ai-splash-tag">AI-powered</p>
      </div>
    </div>
  )
}

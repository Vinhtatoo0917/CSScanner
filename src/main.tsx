import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)

let checkingUpdate = false

async function checkAndApplyUpdate() {
  if (!import.meta.env.PROD || checkingUpdate || !navigator.onLine) return
  checkingUpdate = true
  try {
    const res = await fetch(`./version.json?t=${Date.now()}`, {
      cache: 'no-store',
    })
    if (!res.ok) return
    const remote = (await res.json()) as { version?: string; buildTime?: string }
    if (!remote.version) return

    const isNewer =
      remote.version !== __APP_VERSION__ ||
      (remote.buildTime && remote.buildTime !== __BUILD_TIME__)

    if (!isNewer) return

    const reloadKey = `${remote.version}@${remote.buildTime ?? ''}`
    try {
      if (sessionStorage.getItem('csscanner-updated-to') === reloadKey) {
        return
      }
      sessionStorage.setItem('csscanner-updated-to', reloadKey)
    } catch {
      // Ignore private-mode sessionStorage errors
    }

    // Clear stale PWA caches and update Service Worker before reloading
    if ('caches' in window) {
      const keys = await caches.keys()
      await Promise.all(keys.map((k) => caches.delete(k)))
    }
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations()
      await Promise.all(regs.map((r) => r.update().catch(() => {})))
    }

    window.location.reload()
  } catch {
    // Offline or network hiccup — stay safely on cached version
  } finally {
    checkingUpdate = false
  }
}

if (import.meta.env.PROD) {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('./sw.js', { updateViaCache: 'none' })
        .then((reg) => {
          void reg.update()
        })
        .catch(() => {})
    })
  }

  // Check immediately on app open and every time user returns to the app
  void checkAndApplyUpdate()
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void checkAndApplyUpdate()
    }
  })
}

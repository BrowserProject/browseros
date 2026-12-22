import { working } from '../system/files.ts'
import { apps, type Desk } from './model.tsx'
const key = 'updated'
/** Whether loading again would cost somebody something, even with drafts and restored windows. */
const busy = (os: Desk) =>
  working() ||
  !!os.work ||
  !!os.busy ||
  os.questions.length > 0 ||
  // Store apps, web pages and the terminal lose where they were
  os.processes.some((p) => p.dirty || !apps[p.app] || ['browser', 'capture', 'terminal'].includes(p.app)) ||
  // Something typed that no draft keeps
  !!document.querySelector('[data-busy]') ||
  [...document.querySelectorAll<HTMLMediaElement>('video,audio')].some((m) => !m.paused)
/** The server has a newer desktop than this tab: it loads again while nobody looks, otherwise it says so. */
export function watchUpdate(os: Desk) {
  const own = Array.from(document.scripts, (s) => s.src && new URL(s.src).pathname)
  let told = '',
    timer = 0,
    stopped = false
  function look() {
    const { version } = os.state.config
    if (!version || own.includes(version)) return
    if (document.hidden) {
      // Not all tabs in the same moment
      timer ||= window.setTimeout(
        async () => {
          // Without the server, for example after sleep, there would be an error page instead of the desktop
          const there =
            os.online &&
            navigator.onLine &&
            (await fetch('/', { cache: 'no-store' }).then(
              (r) => r.ok,
              () => false,
            ))
          timer = 0
          if (stopped || !document.hidden) return
          if (!there || busy(os)) return look()
          try {
            // Once per version: a proxy may go on delivering the old page
            if (sessionStorage.getItem(key) === version) return
            sessionStorage.setItem(key, version)
          } catch {
            return
          }
          location.reload()
        },
        5000 + Math.random() * 25000,
      )
    } else if (told !== version) {
      told = version
      os.put({ update: true, logs: ['BrowserOS wurde aktualisiert', ...os.logs].slice(0, 50) })
    }
  }
  look()
  const stop = os.watch(look)
  document.addEventListener('visibilitychange', look)
  return () => {
    stopped = true
    clearTimeout(timer)
    stop()
    document.removeEventListener('visibilitychange', look)
  }
}

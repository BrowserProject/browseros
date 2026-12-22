/**
 * Opens context menus after a long press. iOS sends no contextmenu event for it, Android sends its own one:
 * whichever comes first counts and the other is dropped. `opened` tells whether a menu came up, only then the
 * click at the end of the press is swallowed.
 */
export function longPress(root: HTMLElement, opened: () => boolean) {
  let timer = 0,
    x = 0,
    y = 0,
    own = false,
    done = false,
    swallow = false,
    source: HTMLElement | null = null
  const stop = () => {
    clearTimeout(timer)
    timer = 0
    source?.setAttribute('draggable', 'true')
    source = null
  }
  const down = (e: PointerEvent) => {
    stop()
    done = swallow = false
    if (e.pointerType === 'mouse' || !e.isPrimary) return
    const target = e.target as HTMLElement
    if (target.closest('input,textarea,select,dialog,.menu')) return
    x = e.clientX
    y = e.clientY
    // A long press on a draggable element would start a drag instead.
    source = target.closest('[draggable=true]')
    source?.setAttribute('draggable', 'false')
    timer = window.setTimeout(() => {
      own = true
      target.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }),
      )
      own = false
      done = true
      swallow = opened()
    }, 480)
  }
  const move = (e: PointerEvent) => {
    if (timer && Math.hypot(e.clientX - x, e.clientY - y) > 10) stop()
  }
  const native = (e: Event) => {
    if (own) return
    if (done) {
      e.preventDefault()
      e.stopPropagation()
    } else if (timer) {
      stop()
      done = true
      setTimeout(() => {
        swallow = opened()
      })
    }
  }
  const click = (e: Event) => {
    if (!swallow) return
    swallow = false
    e.preventDefault()
    e.stopPropagation()
  }
  const up = () => {
    stop()
    // The click follows at once or not at all.
    setTimeout(() => {
      done = swallow = false
    }, 300)
  }
  const on: [string, (e: never) => void][] = [
    ['pointerdown', down],
    ['pointermove', move],
    ['pointerup', up],
    ['pointercancel', stop],
    ['contextmenu', native],
    ['click', click],
  ]
  for (const [name, f] of on) root.addEventListener(name, f as EventListener, true)
  return () => {
    stop()
    for (const [name, f] of on) root.removeEventListener(name, f as EventListener, true)
  }
}

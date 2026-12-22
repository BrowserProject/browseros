import { useLayoutEffect, useRef } from 'react'
/** In narrow windows the side bar is a strip to swipe. Keeps its current entry in sight. */
export function useStrip<T extends HTMLElement>(key: string) {
  const ref = useRef<T>(null)
  useLayoutEffect(() => {
    const strip = ref.current,
      now = strip?.querySelector<HTMLElement>('[aria-current]')
    if (strip && now && strip.scrollWidth > strip.clientWidth)
      strip.scrollLeft = now.offsetLeft - (strip.clientWidth - now.offsetWidth) / 2
  }, [key])
  return ref
}

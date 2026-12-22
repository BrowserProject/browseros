import { useEffect, useRef, useState } from 'react'
import { Delete } from 'lucide-react'
import { coarse } from './files.ts'
import { empty, german, press } from './calc.ts'
const spoken: Record<string, string> = {
  '%': 'Prozent',
  C: 'Alles löschen',
  '⌫': 'Letzte Ziffer löschen',
  '÷': 'geteilt durch',
  '×': 'mal',
  '−': 'minus',
  '+': 'plus',
  '±': 'Vorzeichen wechseln',
  '.': 'Komma',
  '=': 'ist gleich',
}
const typed: Record<string, string> = {
  '*': '×',
  '/': '÷',
  '-': '−',
  ',': '.',
  Enter: '=',
  Backspace: '⌫',
  Delete: 'C',
  Escape: 'C',
  c: 'C',
}
const keys = [...'%C⌫÷789×456−123+±0.=']
export function Calculator() {
  const [sum, set] = useState(empty)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!coarse()) box.current?.focus()
  }, [])
  return (
    <div
      className="calculator"
      role="group"
      aria-label="Rechner"
      ref={box}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return
        const key = typed[e.key] || e.key
        if (keys.includes(key)) {
          e.preventDefault()
          set((s) => press(s, key))
        }
      }}
    >
      <small>{sum.left === undefined ? '\u00a0' : german(sum.left) + ' ' + sum.op}</small>
      <output>{german(sum.shown)}</output>
      <div>
        {keys.map((k) => (
          <button
            className={k === '=' ? 'primary' : ''}
            key={k}
            aria-label={spoken[k]}
            onClick={() => set((s) => press(s, k))}
          >
            {k === '.' ? ',' : k === '⌫' ? <Delete /> : k}
          </button>
        ))}
      </div>
    </div>
  )
}

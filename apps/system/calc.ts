/** `shown` is being typed or is a result, `left` waits for the second operand of `op`. */
export type Sum = { shown: string; left?: number; op: string; fresh: boolean }
export const empty: Sum = { shown: '0', op: '', fresh: true }
const limit = 15
const round = (n: number) => (Number.isFinite(n) ? String(+n.toPrecision(12)) : 'Fehler')
function solve(a: number, op: string, b: number) {
  return op === '+' ? a + b : op === '−' ? a - b : op === '×' ? a * b : op === '÷' ? a / b : b
}
export function press(s: Sum, key: string): Sum {
  if (key === 'C' || (s.shown === 'Fehler' && !/^\d$/.test(key))) return empty
  if (s.shown === 'Fehler') s = empty
  const value = Number(s.shown)
  if (key === '⌫') {
    if (s.fresh) return s
    const rest = s.shown.slice(0, -1)
    return { ...s, shown: /\d/.test(rest) ? rest : '0' }
  }
  if (key === '±')
    return { ...s, shown: s.shown.startsWith('-') ? s.shown.slice(1) : value ? '-' + s.shown : s.shown }
  // Like every desk calculator: 200 + 10 % are 220, 200 × 10 % are 20
  if (key === '%') {
    const base = s.left !== undefined && ['+', '−'].includes(s.op) ? s.left : 1
    return { ...s, shown: round((base * value) / 100), fresh: false }
  }
  if (key === '.' || /^\d$/.test(key)) {
    const old = s.fresh || s.shown.includes('e') ? '0' : s.shown
    if (key === '.') return { ...s, shown: old.includes('.') ? old : old + '.', fresh: false }
    if (old.replace(/\D/g, '').length >= limit) return s
    return { ...s, shown: old === '0' ? key : old === '-0' ? '-' + key : old + key, fresh: false }
  }
  // A second operator in a row replaces the first one
  if (s.fresh && s.op && key !== '=') return { ...s, op: key }
  const shown = round(s.left === undefined ? value : solve(s.left, s.op, value))
  if (shown === 'Fehler' || key === '=') return { ...empty, shown }
  return { shown, left: Number(shown), op: key, fresh: true }
}
export const german = (n: string | number) => String(n).replace('.', ',').replace('-', '−')

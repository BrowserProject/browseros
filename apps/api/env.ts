import type { Env } from './db.ts'
/** A mistake in the configuration: the start ends with this text and without a stack. */
export class SetupError extends Error {}
export function demand(ok: unknown, message: string): asserts ok {
  if (!ok) throw new SetupError(message)
}
/** A number from the settings. Without the check a typo would become NaN and refuse or allow everything. */
export function number(env: Env, name: string, fallback: number, least = 1) {
  const text = env[name]?.trim()
  if (!text) return fallback
  const value = Number(text)
  demand(
    Number.isFinite(value) && value >= least,
    name + ': eine Zahl ab ' + least + ' erwartet, nicht „' + text + '“',
  )
  return value
}

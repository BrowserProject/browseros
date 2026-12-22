import type { Env, Log } from './db.ts'
const levels = ['debug', 'info', 'warn', 'error', 'silent']
/** One JSON object per line. Callers pass technical data only: no names, addresses, file names or tokens. */
export function logger(env: Env): Log {
  const known = levels.indexOf(env.LOG_LEVEL || ''),
    min = known < 0 ? levels.indexOf('info') : known
  return (level, event, data) => {
    if (levels.indexOf(level) >= min)
      console.log(JSON.stringify({ time: new Date().toISOString(), level, event, ...data }))
  }
}
/** Name, code and position of an error with its causes. */
export function describe(e: unknown): object {
  const { name, message, code, stack, cause } = (e || {}) as Error & { code?: string }
  return {
    error: name,
    code,
    message: String(message).slice(0, 300),
    at: stack
      ?.split('\n')
      .slice(1, 4)
      .map((line) => line.trim()),
    cause: cause ? describe(cause) : undefined,
  }
}

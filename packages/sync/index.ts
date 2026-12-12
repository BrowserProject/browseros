import { set, del, entries } from 'idb-keyval'
import type { Action, State, Result } from '../contracts/index.ts'
export const root = '/api/v1/'
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
  }
}
export async function api<T = unknown>(
  path: string,
  data?: unknown,
  extra: Record<string, string> = {},
): Promise<T> {
  const binary = data instanceof Blob
  const response = await fetch(
    root + path,
    data === undefined
      ? {}
      : {
          method: 'POST',
          headers: {
            'Content-Type': binary ? 'application/octet-stream' : 'application/json',
            'X-BrowserOS': '1',
            ...extra,
          },
          body: binary ? data : JSON.stringify(data),
        },
  )
  if (!response.ok) throw new ApiError((await response.json()).error, response.status)
  return response.json()
}
export const readState = () => api<State>('state')
export async function readFile(id: string, rev?: number) {
  const response = await fetch(root + 'file/' + id + (rev ? '?rev=' + rev : ''))
  if (!response.ok) throw Error('Datei konnte nicht geladen werden')
  return response.blob()
}
type Job = { cmd: Action; body?: Blob; op: string; when: number }
function send(user: string, { cmd, body, op }: Job) {
  return api<Result>('action', body || cmd, {
    'X-Request-ID': op,
    'X-Account-ID': user,
    ...(body ? { 'X-Command': encodeURIComponent(JSON.stringify(cmd)) } : {}),
  })
}
export const queue = (user: string) => 'browseros:' + user + ':'
export async function pending(user: string) {
  return (await entries<string, Job>())
    .filter(([k]) => k.startsWith(queue(user)))
    .sort((a, b) => a[1].when - b[1].when)
}
export async function retry(user: string) {
  let count = 0
  for (const [key, job] of await pending(user)) {
    const r = await send(user, job)
    if (r.conflict) count++
    await del(key)
  }
  return count
}
export async function change(user: string, cmd: Action, body?: Blob) {
  const job = { cmd, body, op: crypto.randomUUID(), when: Date.now() }
  try {
    return await send(user, job)
  } catch (e) {
    if (e instanceof ApiError || !body) throw e
    await set(queue(user) + job.op, job)
    throw Error('Lokal vorgemerkt. Die Datei wird bei Verbindung erneut gesendet.')
  }
}

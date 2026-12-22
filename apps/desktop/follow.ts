import { subscribe } from '../../packages/sync/index.ts'
import type { Desk } from './model.tsx'
/** Keeps the account and the connection status of the desktop up to date. */
export const follow = (os: Desk) =>
  subscribe(os.state.id, os.refresh, ({ online, conflicts, error }) => {
    os.put({ online })
    if (conflicts) os.notify('Konfliktkopien in Dokumente abgelegt')
    if (error) os.notify(error)
  })

import { release, forget } from './store.js'
import { on, send } from './host.js'
// After the sign-out. A window that just closed lets go of its files a moment later.
on('clear', async () => {
  release()
  for (let i = 0; i < 20; i++) {
    if (await forget().catch(() => false)) return send('cleared')
    await new Promise((r) => setTimeout(r, 500))
  }
  send('failed')
})
send('ready')

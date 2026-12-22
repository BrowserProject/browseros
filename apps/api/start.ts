import { build } from './server.ts'
import { setTimeout as delay } from 'node:timers/promises'
import { describe, logger } from './log.ts'
import { SetupError } from './env.ts'
const { env } = process,
  host = env.BIND || '127.0.0.1'
function fail(message: string): never {
  console.error('BrowserOS startet nicht. ' + message)
  process.exit(1)
}
/** Waits for database and object store: after a reboot everything starts at the same time. */
async function start() {
  for (let wait = 1000; ; wait = Math.min(wait * 2, 10000))
    try {
      return await build(env)
    } catch (e) {
      if (e instanceof SetupError) fail(e.message)
      if ((e as { statusCode?: number }).statusCode !== 503) throw e
      logger(env)('warn', 'waiting', describe(e))
      await delay(wait)
    }
}
const system = await start()
// After a restart all devices reconnect at the same time; the default of 511 would drop connections.
const backlog = 4096
try {
  await system.packages.server.listen({ host, port: system.port + 1, backlog })
  await system.net.listen(host, system.port + 2)
  await system.app.listen({ host, port: system.port, backlog })
} catch (e) {
  const { code, port } = e as { code?: string; port?: number }
  if (code === 'EADDRINUSE') fail('Port ' + port + ' ist schon belegt. PORT nennt den ersten von vieren.')
  throw e
}
console.log('BrowserOS', env.ORIGIN || 'http://localhost:' + system.port)
let stopping = false
for (const signal of ['SIGTERM', 'SIGINT'])
  process.on(signal, async () => {
    if (stopping) return process.exit(1)
    stopping = true
    setTimeout(() => process.exit(1), 15000).unref()
    await system.close()
    process.exit(0)
  })
for (const event of ['uncaughtException', 'unhandledRejection'])
  process.on(event, (e) => {
    system.log('error', event, describe(e))
    // The state of the process is unknown after an exception; the container starts it again.
    if (event === 'uncaughtException') process.exit(1)
  })

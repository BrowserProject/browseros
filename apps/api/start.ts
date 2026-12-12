import { build } from './server.ts'
const system = await build(process.env),
  host = process.env.BIND || '127.0.0.1'
await system.packages.server.listen({ host, port: system.port + 1 })
await system.net.listen(host, system.port + 2)
await system.app.listen({ host, port: system.port })
console.log('BrowserOS', process.env.ORIGIN || 'http://localhost:' + system.port)
for (const signal of ['SIGTERM', 'SIGINT'])
  process.on(signal, async () => {
    await system.close()
    process.exit(0)
  })

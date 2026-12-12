import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { WebSocket } from 'ws'
import { build } from '../apps/api/server.ts'
import { network } from '../apps/api/network.ts'
import type { Account } from '../packages/contracts/index.ts'
import Fastify from 'fastify'
test(
  'Private Verbindungen binden Sitzung, Konto und Dienst und enden bei Trennung',
  { skip: !existsSync('.vendor/browser/engine/engine.wasm'), timeout: 15000 },
  async (t) => {
    const dir = await mkdtemp(tmpdir() + '/bos-net-')
    const server = await build({ DATA_DIR: dir, ENGINE: 'off' })
    const gateway = createServer()
    gateway.on('connect', (req, stream) => {
      assert.equal(req.url, 'wiki')
      assert.equal(req.headers.authorization, 'Bearer internal')
      stream.write('HTTP/1.1 200 OK\r\n\r\n')
      stream.pipe(stream)
    })
    gateway.listen(0, '127.0.0.1')
    await once(gateway, 'listening')
    const host = gateway.address()
    if (!host || typeof host === 'string') throw Error()
    const user = { id: crypto.randomUUID(), session: crypto.randomUUID(), login: 'demo' }
    const db = server.db
    await db.insert('session', user.session, { expires: Date.now() + 100000 })
    await db.insert('account', user.id, { installed: { browser: 'system', private: 'system' } })
    const api = Fastify()
    const origin = 'http://localhost:5473',
      privateBrowser = 'http://localhost:5476'
    const net = await network(
      api,
      {
        GATEWAY: 'http://127.0.0.1:' + host.port,
        GATEWAY_SECRET: 'internal',
        SERVICES: JSON.stringify([{ name: 'wiki', users: [user.id], url: 'https://wiki.example.test' }]),
      },
      {
        apps: 'http://localhost:5474',
        browser: 'http://localhost:5475',
        privateBrowser,
        registration: true,
        oidc: false,
        engine: true,
        mode: 'dev',
      },
      origin,
      db,
      async () => user,
    )
    t.after(async () => {
      await net.close()
      gateway.close()
      await api.close()
      await server.close()
      await rm(dir, { recursive: true, force: true })
    })
    await net.listen('127.0.0.1', 5475)
    const pid = crypto.randomUUID()
    const ticket = (service: string) =>
      api.inject({ method: 'POST', url: '/api/v1/ticket', payload: { pid, service } })
    assert.deepEqual(net.names('other'), [])
    assert.equal((await ticket('other')).statusCode, 403)
    await db.change<Account, void>('account', user.id, (a) => {
      delete a.installed.private
    })
    assert.equal((await ticket('wiki')).statusCode, 403)
    await db.change<Account, void>('account', user.id, (a) => {
      a.installed.private = 'system'
    })
    const grant = await ticket('wiki')
    assert.equal(grant.statusCode, 200)
    const ws = new WebSocket('ws://127.0.0.1:5476/private/', ['bos', 'ticket.' + grant.json().token], {
      origin: privateBrowser,
    })
    await once(ws, 'open')
    ws.send('private data')
    assert.equal((await once(ws, 'message'))[0].toString(), 'private data')
    const closed = once(ws, 'close')
    await api.inject({ method: 'POST', url: '/api/v1/disconnect', payload: { pid } })
    await closed
  },
)

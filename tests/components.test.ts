import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { build } from '../apps/api/server.ts'

test('Desktop-Komponenten mit Test-DOM und echter Fastify-API', async (t) => {
  const data = await mkdtemp(tmpdir() + '/bos-dom-')
  const server = await build({ ENGINE: 'off', DATA_DIR: data })
  const origin = 'http://localhost:5173'
  const dom = new JSDOM('<html><body><div id="root"></div></body></html>', {
    url: origin,
    pretendToBeVisual: true,
  })
  const win = dom.window
  for (const attr of [
    'window',
    'document',
    'navigator',
    'localStorage',
    'location',
    'HTMLDialogElement',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLTextAreaElement',
    'Node',
    'MutationObserver',
    'FormData',
    'Event',
    'CustomEvent',
    'getComputedStyle',
    'innerWidth',
    'innerHeight',
  ]) {
    Object.defineProperty(globalThis, attr, { configurable: true, value: win[attr as keyof typeof win] })
  }
  Object.defineProperties(win.HTMLElement.prototype, {
    clientWidth: { get: () => 1200 },
    clientHeight: { get: () => 768 },
  })
  win.HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  Object.assign(globalThis, {
    EventSource: class {
      close() {}
    },
    matchMedia: () => ({ matches: false }),
  })
  let cookie = ''
  globalThis.fetch = async (path, options) => {
    const body = options?.body
    const res = await server.app.inject({
      url: String(path),
      method: options?.method === 'POST' ? 'POST' : 'GET',
      headers: { origin, cookie, ...(options?.headers as Record<string, string>) },
      payload: body instanceof Blob ? Buffer.from(await body.arrayBuffer()) : body?.toString(),
    })
    if (res.headers['set-cookie']) cookie = String(res.headers['set-cookie']).split(';')[0]
    return new Response(res.rawPayload.toString(), { status: res.statusCode })
  }
  t.after(async () => {
    tree.unmount()
    win.close()
    await server.close()
    await rm(data, { recursive: true, force: true })
  })
  const { screen, fireEvent, within, waitFor, render, configure } = await import('@testing-library/react')
  // Apps are loaded when they are opened, here through the TypeScript loader.
  configure({ asyncUtilTimeout: 15000 })
  const { createElement } = await import('react')
  const { Boot } = await import('../apps/desktop/app.tsx')
  const tree = render(createElement(Boot))

  const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }))
  await click('Explorer')
  assert.ok(await screen.findByText('Geräte und Laufwerke'))
  await click('Neu')
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Neuer Ordner' }))
  const modal = await screen.findByRole('dialog')
  fireEvent.change(within(modal).getByRole('textbox'), { target: { value: 'Projekte' } })
  await click('Erstellen')
  assert.ok(await screen.findByText('Projekte'))
  await click('Maximieren')
  await click('Wiederherstellen')
  await click('Schließen')
  await click('Editor')
  const textbox = await screen.findByRole('textbox', { name: 'Dokument' })
  fireEvent.change(textbox, { target: { value: 'Meine Notiz' } })
  await click('Speichern')
  const d = await screen.findByRole('dialog')
  fireEvent.click(within(d).getByText('Speichern'))
  await waitFor(() => assert.ok(screen.queryByText(/Version 2/)))
  await click('Schließen')
  const store = await screen.findAllByRole('button', { name: 'App Store' })
  fireEvent.click(store.at(-1)!)
  const notes = await screen.findByText('Notizen')
  const article = notes.closest('.storeitem') as HTMLElement
  fireEvent.click(within(article).getByText('Installieren'))
  const dialog = await screen.findByRole('dialog')
  fireEvent.click(within(dialog).getByText('Installieren'))
  assert.ok(await within(article).findByText('Öffnen'))
  fireEvent.click(within(article).getByText('Öffnen'))
  const frame = await waitFor(() => {
    const found = screen.getAllByTitle('Notizen').find((f) => f.tagName === 'IFRAME')
    assert.ok(found)
    return found
  })
  assert.equal(frame.getAttribute('sandbox'), 'allow-scripts')
  await waitFor(() => assert.match(frame.getAttribute('src') || '', /^http:\/\/localhost:5174/))
  const state = (await server.app.inject({ url: '/api/v1/state', headers: { cookie } })).json()
  assert.equal(state.items.find((i: { name: string }) => i.name === 'Dokument.txt').size, 11)
  assert.ok(state.installed['org.browserproject.notes'])
})

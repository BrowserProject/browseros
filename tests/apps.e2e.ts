import { test, expect, devices, type Page, type Browser } from '@playwright/test'
import { zipSync, strToU8 } from 'fflate'
import sharp from 'sharp'
type Entry = { name: string; parent?: string; folder?: boolean; data?: string | Uint8Array }
// The server limits requests per address. With TRUST_PROXY=true every test counts for itself.
let client = 0
const address = () => ({
  'x-forwarded-for': '10.' + (process.pid % 250) + '.' + Math.floor(++client / 250) + '.' + (client % 250),
})
async function boot(page: Page, entries: Entry[] = []) {
  await page.context().setExtraHTTPHeaders(address())
  await page.goto('/')
  await expect(page.locator('.bar')).toBeVisible()
  return page.evaluate(
    async (list) => {
      const ids: string[] = []
      for (const { name, parent, folder, data } of list) {
        const cmd = data === undefined ? { type: 'create', name, folder: !!folder } : { type: 'write', name }
        const text = JSON.stringify({ ...cmd, parent: parent ?? 'documents' })
        const body = data !== undefined && Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
        const res = await fetch('/api/v1/action', {
          method: 'POST',
          body: body || text,
          headers: {
            'Content-Type': body ? 'application/octet-stream' : 'application/json',
            'X-BrowserOS': '1',
            'X-Request-ID': crypto.randomUUID(),
            ...(body ? { 'X-Command': encodeURIComponent(text) } : {}),
          },
        })
        ids.push((await res.json()).id)
      }
      return ids
    },
    entries.map((e) => ({
      ...e,
      data: e.data === undefined ? undefined : Buffer.from(e.data).toString('base64'),
    })),
  )
}
const state = (page: Page) =>
  page.evaluate(async () => (await fetch('/api/v1/state')).json()) as Promise<{
    items: { id: string; name: string; parent: string; trash?: boolean; size: number }[]
  }>
async function launch(page: Page, name: string) {
  await page.locator('.bar').getByRole('button', { name: 'Start', exact: true }).click()
  await page.locator('.appgrid button').filter({ hasText: name }).first().click()
  const win = page.locator('.window.active')
  await expect(win).toBeVisible()
  return win
}
async function documents(page: Page) {
  const win = await launch(page, 'Explorer')
  await win.locator('aside').getByText('Dokumente').click()
  await expect(win.getByRole('listbox', { name: 'Dokumente' })).toBeAttached()
  return win
}
const file = (page: Page, name: string) =>
  page.locator('.window.active').getByRole('option', { name, exact: true })
const phone = { ...devices['Pixel 7'], viewport: { width: 360, height: 640 }, defaultBrowserType: undefined }
const phonePage = async (browser: Browser, baseURL?: string, viewport = phone.viewport) =>
  (await browser.newContext({ ...phone, viewport, baseURL })).newPage()

test('Explorer mit der Tastatur: auswählen, umbenennen, löschen, zurückholen', async ({ page }) => {
  await boot(page, [
    { name: 'Alpha.txt', data: 'a' },
    { name: 'Beta.txt', data: 'b' },
    { name: 'Gamma "alt".txt'.replaceAll('"', '„'), data: 'c' },
    { name: 'Übung 🎉.txt', data: 'd' },
  ])
  const win = await documents(page),
    list = win.getByRole('listbox')
  await expect(file(page, 'Alpha.txt')).toBeVisible()
  await list.press('Home')
  await expect(file(page, 'Alpha.txt')).toHaveAttribute('aria-selected', 'true')
  await list.press('Shift+ArrowRight')
  await expect(win.locator('footer')).toContainText('2 ausgewählt')
  await list.press('g')
  await expect(win.locator('[aria-selected=true]')).toHaveText(/Gamma/)
  await page.waitForTimeout(900)
  await list.dispatchEvent('keydown', { key: 'ü' }) // Playwright has no such key
  await expect(file(page, 'Übung 🎉.txt')).toHaveAttribute('aria-selected', 'true')
  await list.press('F2')
  const dialog = page.locator('dialog')
  await dialog.locator('input').fill('Neu/alt.txt')
  await dialog.locator('.primary').click()
  await expect(dialog).toContainText('keines dieser Zeichen')
  await expect(dialog.locator('input')).toHaveValue('Neu/alt.txt')
  await dialog.locator('input').fill('Zuletzt.txt')
  await dialog.locator('.primary').click()
  await expect(file(page, 'Zuletzt.txt')).toBeVisible()
  await expect(list).toBeFocused()
  await list.press('Home')
  await list.press('Delete')
  await expect(file(page, 'Alpha.txt')).toHaveCount(0)
  await expect(list).toBeFocused()
  await list.press('Control+z')
  await expect(file(page, 'Alpha.txt')).toBeVisible()
  await list.press('Control+a')
  await expect(win.locator('footer')).toContainText('4 ausgewählt')
  await list.press('b')
  await list.press('Enter')
  await expect(page.locator('.window.active textarea')).toHaveValue('b')
})
test('Explorer mit 5000 Dateien bleibt klein und findet schnell', async ({ page }) => {
  await page.route('**/api/v1/state', async (route) => {
    const res = await route.fetch()
    if (!res.ok()) return route.fulfill({ response: res })
    const json = await res.json().catch(() => null)
    if (!json) return
    for (let i = 1; i <= 4990; i++)
      json.items.push({
        id: 'x' + i,
        parent: 'documents',
        name: 'Datei ' + i + '.txt',
        folder: false,
        rev: 1,
        size: i,
        time: 1e12,
        history: [],
        hash: 'h' + i,
        trash: i > 4980,
      })
    await route.fulfill({ json })
  })
  await boot(page)
  const win = await documents(page),
    list = win.getByRole('listbox')
  await expect(win.locator('footer')).toHaveText('4980 Elemente')
  expect(await win.getByRole('option').count()).toBeLessThan(200)
  await list.press('End')
  await expect(file(page, 'Datei 4980.txt')).toBeInViewport()
  await win.locator('.search input').fill('datei 497')
  await expect(win.locator('footer')).toHaveText('11 Elemente')
  await win.getByTitle('Ansicht ändern').click()
  await expect(win.getByRole('option', { name: 'Datei 497.txt, ' })).toBeInViewport()
})
test('Hochladen: ungültige Namen, zu große Dateien und ohne Verbindung', async ({ page, context }) => {
  await boot(page)
  const win = await documents(page)
  const upload = async (files: { name: string; size: number }[]) => {
    const chooser = page.waitForEvent('filechooser')
    await win.getByTitle('Hochladen').click()
    await (
      await chooser
    ).setFiles(files.map((f) => ({ name: f.name, mimeType: 'text/plain', buffer: Buffer.alloc(f.size, 97) })))
  }
  await upload([
    { name: 'Was: "neu"?.txt', size: 5 },
    { name: 'riesig.txt', size: 16 * 1024 * 1024 + 1 },
    { name: 'leer.txt', size: 0 },
  ])
  await expect(page.locator('.toast')).toContainText('riesig.txt · größer als 16,0 MB')
  await expect(win.locator('[role=option]')).toHaveText(['leer.txt', 'Was_ _neu__.txt'])
  await context.setOffline(true)
  await upload([{ name: 'später.txt', size: 5 }])
  await expect(page.locator('.toast')).toContainText('sobald wieder Verbindung besteht')
  await context.setOffline(false)
  await expect(file(page, 'später.txt')).toBeVisible({ timeout: 20000 })
})
test('Explorer auf dem Telefon: Tippen öffnet, mehrere lassen sich auswählen', async ({
  browser,
  baseURL,
}) => {
  const page = await phonePage(browser, baseURL)
  const [folder] = await boot(page, [{ name: 'Projekt', folder: true }])
  await boot(page, [
    { name: 'Eins.txt', parent: folder, data: 'eins' },
    { name: 'Zwei.txt', parent: folder, data: 'zwei' },
    { name: 'Drei.txt', parent: folder, data: 'drei' },
  ])
  const win = await launch(page, 'Explorer')
  await win.getByRole('option', { name: /^Dokumente/ }).tap()
  await expect(win.getByRole('listbox', { name: 'Dokumente' })).toBeVisible()
  await page.waitForTimeout(350) // a double tap must not open what appears under the finger
  await win.getByRole('option', { name: /^Projekt/ }).tap()
  await expect(file(page, 'Eins.txt')).toBeVisible()
  await win.getByTitle('Weitere Aktionen').tap()
  await page.locator('.menu').getByText('Mehrere auswählen').tap()
  await file(page, 'Eins.txt').tap()
  await file(page, 'Drei.txt').tap()
  await expect(win.getByText('2 ausgewählt', { exact: true })).toBeVisible()
  await win.getByTitle('Löschen').tap()
  await expect(win.locator('[role=option]')).toHaveCount(1)
  await win.getByText('Fertig').tap()
  await win.getByTitle('Suchen').tap()
  await win.getByRole('searchbox').fill('zw')
  await page.waitForTimeout(350)
  await file(page, 'Zwei.txt').tap()
  await expect(page.locator('.window.active textarea')).toHaveValue('zwei')
  await page.context().close()
})
test('Explorer: Werkzeuge passen auch mit Auswahl und Zwischenablage auf schmale Telefone', async ({
  browser,
  baseURL,
}) => {
  const page = await phonePage(browser, baseURL, { width: 320, height: 568 })
  await boot(page, [{ name: 'a.txt', data: 'a' }])
  const win = await documents(page)
  const action = async (name: string) => {
    await file(page, 'a.txt').click({ button: 'right' })
    await page.getByRole('menuitem', { name }).tap()
  }
  await action('Kopieren')
  await action('Mehrere auswählen')
  await expect(win.getByTitle('Einfügen')).toBeVisible()
  await expect(win.getByTitle('Löschen')).toBeVisible()
  const tools = win.getByRole('toolbar', { name: 'Dateiaktionen' })
  expect(await tools.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  await page.context().close()
})
test('Jede App passt auf Telefon und in das kleinste Fenster', async ({ browser, baseURL }) => {
  test.slow()
  const page = await phonePage(browser, baseURL)
  await boot(page, [
    { name: 'Ein sehr langer Dateiname ohne Ende ' + 'Donaudampfschifffahrt'.repeat(4) + '.txt', data: 'x' },
  ])
  const apps = ['Explorer', 'App Store', 'Editor', 'Task-Manager', 'Einstellungen', 'Rechner', 'Fotos']
  apps.push('Terminal', 'Medienplayer', 'Arbeitsbereiche', 'Aufnahme', 'ZIP-Archiv')
  for (const app of apps) {
    const win = await launch(page, app)
    const pages = app === 'Einstellungen' ? await win.locator('aside button').allTextContents() : ['']
    for (const name of pages) {
      if (name) await win.locator('aside').getByText(name, { exact: true }).tap()
      const wrong = await win.locator('.content').evaluate((content) => {
        const found: string[] = [],
          room = content.getBoundingClientRect()
        for (const el of content.querySelectorAll<HTMLElement>('*')) {
          const box = el.getBoundingClientRect(),
            style = getComputedStyle(el),
            what = el.tagName + ' ' + (el.title || el.ariaLabel || el.textContent || '').slice(0, 30)
          if (!box.width || el.closest('svg')) continue
          const swipe = el.closest('nav, aside, .tools, .calculator output')
          if (!swipe && box.right > room.right + 1) found.push('ragt heraus: ' + what)
          if (el.matches('button, select, input')) {
            const target = (el.closest('label') || el).getBoundingClientRect()
            if (target.width < 43.5 || target.height < 43.5) found.push('zu klein: ' + what)
            if (el.matches('select, input') && parseFloat(style.fontSize) < 16) found.push('Schrift: ' + what)
          }
        }
        return found
      })
      expect(wrong, app + ' ' + name).toEqual([])
    }
    await win.getByLabel('Schließen', { exact: true }).first().tap()
  }
  await page.context().close()
})
test('Editor: Tippen beim Speichern, neuere Fassung, fremde Zeilenenden, Binärdatei', async ({ page }) => {
  const [id] = await boot(page, [
    { name: 'Brief.txt', data: 'eins\r\nzwei' },
    { name: 'Programm.bin', data: new Uint8Array([1, 0, 2, 0]) },
  ])
  const win = await documents(page)
  await file(page, 'Brief.txt').dblclick()
  const editor = page.locator('.window.active'),
    text = editor.locator('textarea')
  await expect(text).toHaveValue('eins\nzwei')
  let release = () => {}
  const held = new Promise<void>((done) => (release = done))
  await page.route('**/api/v1/action', async (route) => {
    if (route.request().headers()['x-command']) await held
    await route.continue()
  })
  await text.press('Control+End')
  await text.pressSequentially('!')
  await text.press('Control+s')
  await text.pressSequentially('?')
  release()
  await expect(editor.locator('footer')).toContainText('Ungespeichert')
  await expect(text).toHaveValue('eins\nzwei!?')
  expect(await page.evaluate(async (id) => (await fetch('/api/v1/file/' + id)).text(), id)).toBe(
    'eins\r\nzwei!',
  )
  await page.unroute('**/api/v1/action')
  await text.press('Control+s')
  await expect(editor.locator('footer')).toContainText('Version 4')
  // Somebody else saves while there are unsaved changes here
  await text.pressSequentially('+')
  await page.evaluate(async (id) => {
    const cmd = encodeURIComponent(JSON.stringify({ type: 'write', id, rev: 4 }))
    await fetch('/api/v1/action', {
      method: 'POST',
      body: new Blob(['von anderswo']),
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-BrowserOS': '1',
        'X-Request-ID': crypto.randomUUID(),
        'X-Command': cmd,
      },
    })
  }, id)
  await expect(editor.getByRole('alert')).toContainText('neuere Version')
  await editor.getByText('Neu laden').click()
  await page.locator('dialog').getByText('Neu laden', { exact: true }).click()
  await expect(text).toHaveValue('von anderswo')
  await editor.getByLabel('Schließen', { exact: true }).click()
  await file(page, 'Programm.bin').dblclick()
  await expect(page.locator('.window.active')).toContainText('enthält keinen Text')
  await expect(win).toBeVisible()
})
test('Editor: offline Gespeichertes kommt an, ohne Konfliktkopie', async ({ page, context }) => {
  await boot(page)
  const win = await launch(page, 'Editor'),
    text = win.locator('textarea')
  const save = async () => {
    await text.press('Control+s')
    const dialog = page.locator('dialog')
    if (await dialog.count()) await dialog.locator('.primary').click()
  }
  await text.fill('Entwurf 1')
  await context.setOffline(true)
  await text.press('Control+s')
  await page.locator('dialog .primary').click()
  await expect(win.locator('footer')).toContainText('Offline vorgemerkt')
  await text.fill('Entwurf 2')
  await save()
  await expect(win.locator('footer')).toContainText('Offline vorgemerkt')
  await context.setOffline(false)
  await expect(win.locator('footer')).toContainText('Version 2', { timeout: 20000 })
  await text.fill('Entwurf 3')
  await save()
  await expect(win.locator('footer')).toContainText('Version 3')
  const files = (await state(page)).items.filter((i) => i.parent === 'documents')
  expect(files.map((i) => i.name)).toEqual(['Dokument.txt'])
  await expect(text).toHaveValue('Entwurf 3')
})
test('Editor: großes Dokument tippen, umbrechen und speichern', async ({ page }) => {
  const [id] = await boot(page, [{ name: 'Lang.txt', data: 'Zeile mit Text\r\n'.repeat(70000) }])
  await documents(page)
  await file(page, 'Lang.txt').dblclick()
  const win = page.locator('.window.active'),
    text = win.getByRole('textbox', { name: 'Dokument' })
  await expect(win.locator('footer')).toContainText('70.001 Zeilen')
  await text.click()
  await text.press('Control+Home')
  await text.pressSequentially('Anfang ')
  await win.getByTitle('Zeilenumbruch').click()
  await text.press('Control+s')
  await expect(win.locator('footer')).toContainText('Version 3')
  const saved = await page.evaluate(async (id) => (await fetch('/api/v1/file/' + id)).text(), id)
  expect(saved.length).toBe('Zeile mit Text\r\n'.length * 70000 + 7)
  expect(saved.startsWith('Anfang Zeile mit Text\r\n')).toBe(true)
})
function wav(seconds: number) {
  const rate = 8000,
    b = Buffer.alloc(44 + rate * seconds)
  b.write('RIFF')
  b.writeUInt32LE(b.length - 8, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(rate, 24)
  b.writeUInt32LE(rate, 28)
  b.writeUInt16LE(1, 32)
  b.writeUInt16LE(8, 34)
  b.write('data', 36)
  b.writeUInt32LE(rate * seconds, 40)
  return b.fill(128, 44)
}
test('Fotos und Medienplayer: abspielen, beschädigte Dateien, Vorschaubilder', async ({
  page,
  browserName,
}) => {
  await page.addInitScript(() => {
    const made = URL.createObjectURL,
      freed = URL.revokeObjectURL
    const open = ((window as unknown as { links: Set<string> }).links = new Set<string>())
    URL.createObjectURL = (o) => {
      const url = made.call(URL, o)
      if ((o as Blob).type.startsWith('audio')) open.add(url)
      return url
    }
    URL.revokeObjectURL = (url) => {
      open.delete(url)
      freed.call(URL, url)
    }
  })
  const png = await sharp({ create: { width: 2, height: 1, channels: 3, background: '#d04' } })
    .png()
    .toBuffer()
  await boot(page, [
    { name: 'Ton.wav', data: wav(2) },
    { name: 'Kaputt.mp4', data: 'kein Video' },
    { name: 'Kaputt.png', data: 'kein Bild' },
    { name: 'Punkt.png', data: png },
  ])
  await documents(page)
  await expect(file(page, 'Punkt.png').locator('img')).toHaveAttribute('src', /^blob:/)
  await file(page, 'Ton.wav').dblclick()
  const sound = page.locator('.window.active audio')
  await expect.poll(() => sound.evaluate((a: HTMLAudioElement) => a.duration)).toBe(2)
  // Firefox does not start without a sound device
  if (browserName !== 'firefox') {
    await sound.evaluate((a: HTMLAudioElement) => a.play())
    await expect.poll(() => sound.evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(0)
  }
  const close = () => page.locator('.window.active').getByLabel('Schließen', { exact: true }).click()
  await close()
  expect(await page.evaluate(() => (window as unknown as { links: Set<string> }).links.size)).toBe(0)
  for (const name of ['Kaputt.mp4', 'Kaputt.png']) {
    await file(page, name).dblclick()
    await expect(page.locator('.window.active').getByRole('alert')).toContainText('beschädigt')
    await close()
  }
  await file(page, 'Punkt.png').dblclick()
  const win = page.locator('.window.active')
  await expect(win.getByRole('img', { name: 'Punkt.png' })).toBeVisible()
  await win.getByTitle('Vergrößern').click()
  await expect(win.getByTitle('Einpassen')).toHaveText('125 %')
  await win.getByTitle('Drehen').click()
  await expect.poll(async () => (await win.locator('.media > div').boundingBox())!.height).toBeCloseTo(2.5, 0)
})
test('ZIP: 100 Dateien entpacken, beschädigtes Archiv, gleiche Namen packen', async ({ page }) => {
  test.setTimeout(150000)
  const files = Object.fromEntries(
    Array.from({ length: 100 }, (_, i) => ['Text ' + i + '.txt', strToU8('Inhalt ' + i)]),
  )
  const zip = zipSync(files)
  const [, a, b] = await boot(page, [
    { name: 'Hundert.zip', data: zip },
    { name: 'A', folder: true },
    { name: 'B', folder: true },
    { name: 'Halb.zip', data: zip.slice(0, 3000) },
  ])
  await boot(page, [
    { name: 'Notiz.txt', parent: a, data: 'aus A' },
    { name: 'Notiz.txt', parent: b, data: 'aus B' },
  ])
  const win = await documents(page)
  await win.locator('.search input').fill('notiz')
  await expect(win.locator('[role=option]')).toHaveCount(2)
  await win.getByRole('listbox').press('Control+a')
  await win.locator('[role=option]').first().click({ button: 'right' })
  await page.locator('.menu').getByText('Als ZIP komprimieren').click()
  await expect.poll(async () => (await state(page)).items.some((i) => i.name === 'Archiv.zip')).toBe(true)
  await win.locator('.search input').fill('archiv.zip')
  await file(page, 'Archiv.zip').dblclick()
  await expect(page.locator('.window.active .card')).toHaveText([/Notiz\.txt/, /Notiz \(2\)\.txt/])
  await page.locator('.window.active').getByLabel('Schließen', { exact: true }).click()
  await win.locator('.search input').fill('.zip')
  await file(page, 'Halb.zip').dblclick()
  await expect(page.locator('.window.active').getByRole('alert')).toHaveText('Das Archiv ist beschädigt.')
  await page.locator('.window.active').getByLabel('Schließen', { exact: true }).click()
  await file(page, 'Hundert.zip').dblclick()
  await page.getByText('Alle extrahieren').click()
  await expect(page.locator('.window.active footer')).toHaveText('100 Elemente', { timeout: 120000 })
  await expect(page.locator('dialog')).toHaveCount(0)
})
test('Aufnahme: ohne API, abgelehnt und gespeichert', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'Der Testbrowser hat keinen MediaRecorder')
  await page.addInitScript(() => {
    const own = window as unknown as { mode: string; tracks: MediaStreamTrack[] }
    own.mode = 'deny'
    own.tracks = []
    navigator.mediaDevices.getDisplayMedia = async () => {
      if (own.mode === 'deny') throw new DOMException('Permission denied', 'NotAllowedError')
      const canvas = document.createElement('canvas'),
        pen = canvas.getContext('2d')!
      setInterval(() => pen.fillRect(Math.random() * 300, 0, 9, 9), 40)
      const stream = canvas.captureStream(25)
      own.tracks = stream.getTracks()
      return stream
    }
  })
  await boot(page)
  const win = await launch(page, 'Aufnahme')
  await win.getByText('Aufnahme starten').click()
  await expect(win.getByRole('alert')).toContainText('keine Freigabe')
  await page.evaluate(() => ((window as unknown as { mode: string }).mode = 'allow'))
  await win.getByText('Aufnahme starten').click()
  await expect(win.getByRole('timer')).toContainText('0:01')
  await win.getByText('Stopp').click()
  await win.getByText('in Videos speichern').click()
  await expect(win.getByText('Aufnahme starten')).toBeVisible()
  const saved = (await state(page)).items.find((i) => i.parent === 'videos')!
  expect(saved.name).toMatch(/^Aufnahme \d{4}-\d\d-\d\d \d\d\.\d\d\.(webm|mp4)$/)
  expect(saved.size).toBeGreaterThan(0)
  await win.getByText('Aufnahme starten').click()
  await expect(win.getByText('Stopp')).toBeVisible()
  await win.getByLabel('Schließen', { exact: true }).click()
  await page.locator('dialog .danger').click()
  await expect(win).toHaveCount(0)
  expect(
    await page.evaluate(() =>
      (window as unknown as { tracks: MediaStreamTrack[] }).tracks.map((t) => t.readyState),
    ),
  ).toEqual(['ended'])
  await page.evaluate(() =>
    Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', { value: undefined }),
  )
  await expect(await launch(page, 'Aufnahme')).toContainText('kann den Bildschirm nicht aufnehmen')
})
test('Einstellungen und Store auf dem Telefon', async ({ browser, baseURL }) => {
  const page = await phonePage(browser, baseURL)
  await boot(page)
  const win = await launch(page, 'Einstellungen')
  await win.locator('aside').getByText('Barrierefreiheit').tap()
  await expect(win.getByRole('heading')).toHaveText('Barrierefreiheit')
  await win.getByText('Hoher Kontrast').tap()
  await expect(page.locator('main')).toHaveClass(/contrast/)
  await win.locator('aside').getByText('Konto').tap()
  const wait = page.waitForEvent('download')
  await win.getByText('Exportieren').tap()
  expect((await wait).suggestedFilename()).toBe('BrowserOS.zip')
  await win.getByLabel('Schließen', { exact: true }).tap()
  const store = await launch(page, 'App Store')
  await store.locator('aside').getByText('Bibliothek').tap()
  await expect(store).toContainText('Noch keine Apps installiert.')
  await store.locator('aside').getByText('Entdecken').tap()
  await store.locator('.info').filter({ hasText: 'Notizen' }).tap()
  await expect(store).toContainText('Berechtigungen')
  await store.getByTitle('Zurück').tap()
  await store.getByLabel('Apps suchen').fill('gibt es nicht')
  await expect(store).toContainText('Keine Apps gefunden')
  await page.context().close()
})
test('Rechner, Terminal, Task-Manager und Arbeitsbereiche', async ({ page }) => {
  await boot(page, [{ name: 'Mit Leerzeichen.txt', data: 'Inhalt der Datei' }])
  const calc = await launch(page, 'Rechner')
  await expect(calc.getByRole('group', { name: 'Rechner' })).toBeFocused()
  await page.keyboard.type('12,5+7,5')
  await page.keyboard.press('Enter')
  await expect(calc.locator('output')).toHaveText('20')
  await calc.getByRole('button', { name: 'geteilt durch' }).click()
  await calc.getByRole('button', { name: '0', exact: true }).click()
  await calc.getByRole('button', { name: 'ist gleich' }).click()
  await expect(calc.locator('output')).toHaveText('Fehler')
  await calc.getByLabel('Schließen', { exact: true }).click()
  const terminal = await launch(page, 'Terminal')
  for (const line of ['cd dokumente', 'cat Mit Leerzeichen.txt', 'cat fehlt.txt', 'mkdir a/b']) {
    await page.keyboard.type(line)
    await page.keyboard.press('Enter')
    await expect(terminal.getByRole('log')).toContainText('> ' + line)
  }
  await expect(terminal.getByRole('log')).toContainText('Inhalt der Datei')
  await expect(terminal.getByRole('log')).toContainText('Datei nicht gefunden: fehlt.txt')
  await expect(terminal.getByRole('log')).toContainText('Dieser Name ist nicht möglich.')
  await page.keyboard.press('ArrowUp')
  await expect(terminal.getByLabel('Befehl')).toHaveValue('mkdir a/b')
  const editor = await launch(page, 'Editor')
  await editor.locator('textarea').fill('ungespeichert')
  const spaces = await launch(page, 'Arbeitsbereiche')
  await spaces.getByText('Aktuellen Desktop speichern').click()
  await page.locator('dialog .primary').click()
  await expect(spaces.locator('.card')).toContainText('2 Fenster')
  const tasks = await launch(page, 'Task-Manager')
  await tasks.locator('.card').filter({ hasText: 'Editor' }).getByText('Beenden', { exact: true }).click()
  await page.locator('dialog').getByText('Abbrechen').click()
  await expect(page.locator('.window textarea')).toHaveValue('ungespeichert')
})
test('Explorer: eine eingefügte Kopie ist ausgewählt, beim Umbenennen bleibt die Endung', async ({
  page,
}) => {
  await boot(page, [{ name: 'Liste.txt', data: 'a' }])
  const win = await documents(page)
  await file(page, 'Liste.txt').click()
  await page.keyboard.press('Control+c')
  await page.keyboard.press('Control+v')
  await expect(win.locator('[role=option]')).toHaveCount(2)
  await expect(win.locator('[role=option][aria-selected=true]')).toHaveText(/Liste.*2.*\.txt/)
  await page.keyboard.press('F2')
  await page.locator('dialog input').press('Z')
  await page.locator('dialog input').press('Enter')
  await expect(win.locator('[role=option]')).toHaveText(['Liste.txt', 'Z.txt'])
  // Also when somebody types the ending again
  await page.keyboard.press('F2')
  await page.keyboard.type('Neu.txt')
  await page.keyboard.press('Enter')
  await expect(win.locator('[role=option]')).toHaveText(['Liste.txt', 'Neu.txt'])
})

import { test, expect, devices, type Browser, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { existsSync } from 'node:fs'
const { defaultBrowserType, ...iphone } = devices['iPhone 15'],
  // With more pixels Playwright misses what it taps in the frame of Browser Lite
  phone = { ...iphone, userAgent: undefined, deviceScaleFactor: 1 }
const inDock = (page: Page, name: string) => page.locator('.bar').getByRole('button', { name, exact: true })
const win = (page: Page) => page.locator('.window.active')
async function boot(page: Page) {
  await page.goto('/')
  await expect(page.locator('.bar')).toBeVisible()
}
/** A change through the API, with `data` as the content of a file. */
const send = (page: Page, cmd: object, data?: Uint8Array): Promise<{ id: string }> =>
  page.evaluate(
    async ([cmd, data]) => {
      const res = await fetch('/api/v1/action', {
        method: 'POST',
        body: data ? Uint8Array.from(data) : cmd,
        headers: {
          'Content-Type': data ? 'application/octet-stream' : 'application/json',
          'X-BrowserOS': '1',
          'X-Request-ID': crypto.randomUUID(),
          ...(data && { 'X-Command': encodeURIComponent(cmd) }),
        },
      })
      if (!res.ok) throw Error(await res.text())
      return res.json()
    },
    [JSON.stringify(cmd), data && [...data]] as const,
  )
const names = (page: Page) =>
  page.evaluate(async () =>
    (await (await fetch('/api/v1/state')).json()).items.map((i: { name: string }) => i.name),
  ) as Promise<string[]>
/** The server says that it has a newer desktop. */
async function update(page: Page) {
  const config = (json: { config?: { version: string } }) => {
    if (json?.config) json.config.version = '/assets/index-neu.js'
  }
  await page.route('**/api/v1/state*', async (r) => {
    const response = await r.fetch({ url: r.request().url().split('?')[0] }),
      json = await response.json()
    config(json)
    await r.fulfill({ response, json })
  })
  await page.route('**/api/v1/action', async (r) => {
    if (r.request().headers()['x-command']) await new Promise((done) => setTimeout(done, 400))
    const response = await r.fetch(),
      json = await response.json()
    config(json.state)
    await r.fulfill({ response, json })
  })
  await send(page, { type: 'create', name: 'Anlass.txt', folder: false, parent: 'desktop' })
  await expect(page.locator('.toast')).toContainText('BrowserOS wurde aktualisiert', { timeout: 15000 })
}
/** Nobody looks at the desktop any more. Its long waits become short. */
const hide = (page: Page) =>
  page.evaluate(() => {
    const wait = window.setTimeout
    window.setTimeout = ((f: () => void, ms: number) => wait(f, Math.min(ms, 100))) as never
    Object.assign(window, { same: true })
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
const same = (page: Page) => page.evaluate(() => 'same' in window)
/** Slow answers for files that are sent, as on a bad connection. */
const slow = (page: Page) =>
  page.route('**/api/v1/action', async (r) => {
    if (r.request().headers()['x-command']) await new Promise((done) => setTimeout(done, 400))
    await r.continue().catch(() => {})
  })
async function installNotes(page: Page) {
  await inDock(page, 'App Store').click()
  const item = page.locator('.storeitem').filter({ hasText: 'Notizen' })
  await item.getByText('Installieren', { exact: true }).click()
  await page.getByRole('dialog').getByText('Installieren', { exact: true }).click()
  await item.getByText('Öffnen', { exact: true }).click()
  const frame = page.frameLocator('.window.active iframe[title=Notizen]')
  await expect(frame.locator('footer')).toHaveText('Bereit')
  return frame
}
/** A desktop on a phone, with another page before it in the history of the tab. */
async function onPhone(browser: Browser, baseURL?: string) {
  const page = await (await browser.newContext({ ...phone, baseURL })).newPage()
  // To the page evaluate() counts as an action of the user, which would hide entries that a browser skips
  await page.addInitScript(() => {
    let last = -Infinity
    // An action in a frame counts for the pages around it as well
    addEventListener('pointerup', (e) => e.isTrusted && top!.postMessage('used', '*'), true)
    addEventListener('message', (e) => e.data === 'used' && (last = performance.now()), true)
    Object.defineProperty(navigator, 'userActivation', {
      value: {
        get isActive() {
          return performance.now() - last < 1000
        },
      },
    })
  })
  await page.goto('/health')
  await boot(page)
  return page
}
// goBack() waits for a page that loads, and there is none. Later, because the answer is lost when the page goes away.
const back = (page: Page) => page.evaluate(() => void setTimeout(() => history.back()))
test.describe('Zurück auf Telefonen', () => {
  test.beforeEach(({ browserName }) => test.skip(browserName === 'firefox', 'Firefox kennt isMobile nicht'))
  test('schließt Menü, Dialog und Leiste, geht im Explorer zurück und fragt erst dann', async ({
    browser,
    baseURL,
  }) => {
    const page = await onPhone(browser, baseURL)
    await inDock(page, 'Explorer').tap()
    await win(page)
      .getByRole('option', { name: /^Dokumente/ })
      .tap()
    await expect(win(page).getByRole('listbox', { name: 'Dokumente' })).toBeAttached()
    await win(page).getByText('Neu', { exact: true }).tap()
    await expect(page.getByRole('menu')).toBeVisible()
    await back(page)
    await expect(page.getByRole('menu')).toHaveCount(0)
    await win(page).getByText('Neu', { exact: true }).tap()
    await page.getByRole('menuitem', { name: 'Neuer Ordner' }).tap()
    await expect(page.locator('dialog')).toBeVisible()
    await back(page)
    await expect(page.locator('dialog')).toHaveCount(0)
    await inDock(page, 'Start').tap()
    await expect(page.locator('.start')).toBeVisible()
    await back(page)
    await expect(page.locator('.start')).toHaveCount(0)
    await expect(win(page).getByRole('listbox', { name: 'Dokumente' })).toBeAttached()
    // Without a touch in between
    await page.waitForTimeout(1100)
    await back(page)
    await expect(win(page)).toContainText('Geräte und Laufwerke')
    await back(page)
    await expect(page.locator('.window:not([hidden])')).toHaveCount(0)
    await expect(page.locator('.toast')).toHaveCount(0)
    await back(page)
    await expect(page.locator('.toast')).toHaveText('Zum Verlassen erneut zurück')
    await expect(page).toHaveURL('/')
    await back(page)
    await expect(page).toHaveURL(/health$/)
    await page.context().close()
  })
  test('fragt nach jeder Benutzung von Neuem und hält niemanden fest', async ({ browser, baseURL }) => {
    const page = await onPhone(browser, baseURL),
      toast = page.locator('.toast')
    // Many entries that are not needed any more
    for (let i = 0; i < 4; i++) {
      await inDock(page, 'Start').tap()
      await expect(page.locator('.start')).toBeVisible()
      await inDock(page, 'Start').tap()
      await expect(page.locator('.start')).toHaveCount(0)
    }
    for (let i = 0; i < 2; i++) {
      await back(page)
      await expect(toast).toHaveText('Zum Verlassen erneut zurück')
      await toast.tap()
      await expect(toast).toHaveCount(0)
    }
    await page.reload()
    await expect(page.locator('.bar')).toBeVisible()
    await back(page)
    await expect(toast).toHaveText('Zum Verlassen erneut zurück')
    await back(page)
    await expect(page).toHaveURL(/health$/)
    await page.context().close()
  })
  test('lässt nach dem Abmelden nichts zurück', async ({ browser, baseURL }) => {
    const page = await onPhone(browser, baseURL)
    await inDock(page, 'Explorer').tap()
    await expect(win(page)).toContainText('Geräte und Laufwerke')
    await inDock(page, 'Start').tap()
    await page.getByLabel('Ein- oder abmelden').tap()
    await page.getByRole('menuitem', { name: /^Anmelden/ }).tap()
    await page.locator('dialog').getByText('Fortfahren').tap()
    // The page may load once more on the way
    await expect(async () => {
      await expect(page.getByLabel('Benutzername')).toBeVisible()
      expect(await page.evaluate(() => history.state)).toBeNull()
    }).toPass()
    await back(page)
    await expect(page).toHaveURL(/health$/)
    await page.context().close()
  })
  test('blättert in Browser Lite, schließt sein Menü und verlässt es dann', async ({ browser, baseURL }) => {
    test.skip(!existsSync('.vendor/browser/release') || process.env.TEST_LITE !== '1', 'Nur mit Engine')
    const page = await onPhone(browser, baseURL)
    await send(page, { type: 'install', id: 'browser', hash: 'system' })
    await inDock(page, 'Start').tap()
    await page.locator('.appgrid').getByText('Browser Lite').tap()
    const f = page.frameLocator('iframe[title="Browser Lite"]'),
      title = f.locator('.tab[aria-selected=true] > span')
    for (const name of ['eins', 'zwei']) {
      await f.locator('#address').fill('data:text/html,<title>' + name + '</title>')
      await f.locator('#address').press('Enter')
      await expect(title).toHaveText(name, { timeout: 60000 })
    }
    await f.locator('#menu').tap()
    const menu = f.getByRole('menu')
    await expect(menu).toBeVisible()
    await page.waitForTimeout(1100)
    await back(page)
    await expect(menu).toHaveCount(0)
    await expect(title).toHaveText('zwei')
    await back(page)
    await expect(title).toHaveText('eins')
    await back(page)
    await expect(title).toHaveText('Neuer Tab')
    await back(page)
    await expect(page.locator('.window:not([hidden])')).toHaveCount(0)
    await back(page)
    await expect(page.locator('.toast')).toHaveText('Zum Verlassen erneut zurück')
    await back(page)
    await expect(page).toHaveURL(/health$/)
    await page.context().close()
  })
})
test('Zurück mit der Maus verlässt den Desktop wie jede Seite', async ({ page }) => {
  await page.goto('/health')
  await boot(page)
  await inDock(page, 'Explorer').click()
  await expect(win(page)).toContainText('Geräte und Laufwerke')
  await back(page)
  await expect(page).toHaveURL(/health$/)
})
test('Neuladen nach einem Update wartet auf Entpacken, Eingaben und das Terminal', async ({ page }) => {
  await boot(page)
  const files = Array.from({ length: 12 }, (_, i) => ['Teil ' + i + '.txt', new Uint8Array(9)] as const)
  await send(page, { type: 'write', name: 'Viel.zip', parent: 'desktop' }, zipSync(Object.fromEntries(files)))
  await update(page)
  await page.locator('.shortcut').filter({ hasText: 'Viel.zip' }).dblclick()
  await win(page).getByText('Alle extrahieren').click()
  await expect(win(page).getByRole('status')).toContainText(/\d+ von 12/)
  await hide(page)
  // Loads by itself afterwards
  await expect(async () => expect(await same(page)).toBe(false)).toPass({ timeout: 20000 })
  await expect(page.locator('.bar')).toBeVisible()
  expect((await names(page)).filter((n) => n.startsWith('Teil '))).toHaveLength(12)
  await page.evaluate(() => sessionStorage.clear())

  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await page.reload()
  await inDock(page, 'Start').click()
  await page.locator('.appgrid').getByText('Terminal').click()
  await expect(win(page).locator('input')).toBeVisible()
  await update(page)
  await hide(page)
  await page.waitForTimeout(1500)
  expect(await same(page)).toBe(true)
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})
test('Neuladen nach einem Update lässt einen Text zum Einreichen und einen Tab ohne Netz in Ruhe', async ({
  page,
  context,
}) => {
  await page.addInitScript(() => localStorage.setItem('signedOut', '1'))
  await page.goto('/')
  await page.getByText('Neues Konto erstellen').click()
  await page.getByLabel('Benutzername').fill('Update' + Date.now())
  await page.getByLabel('Passwort').fill(crypto.randomUUID())
  await page.getByText('Konto erstellen', { exact: true }).click()
  await inDock(page, 'App Store').click()
  await win(page).getByText('Einreichen', { exact: true }).click()
  const text = win(page).getByLabel('Beschreibung')
  await text.fill('Meine App')
  await update(page)
  await hide(page)
  await page.waitForTimeout(1500)
  expect(await same(page)).toBe(true)
  await expect(text).toHaveValue('Meine App')
  // The server is away, and the desktop has not noticed yet
  await page.route(/:\d+\/$/, (r) => r.abort())
  await text.fill('')
  await page.waitForTimeout(1500)
  expect(await same(page)).toBe(true)
  await context.setOffline(true)
  await page.unroute(/:\d+\/$/)
  await page.waitForTimeout(1500)
  expect(await same(page)).toBe(true)
  await context.setOffline(false)
  await expect(async () => expect(await same(page)).toBe(false)).toPass({ timeout: 20000 })
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})
test('Abmelden beendet das Hochladen, ohne Rückfrage des Browsers und ohne Reste', async ({ page }) => {
  await boot(page)
  await slow(page)
  let asked = 0
  page.on('dialog', (d) => {
    asked++
    void d.dismiss()
  })
  const chooser = page.waitForEvent('filechooser')
  await page.locator('.icons').click({ button: 'right', position: { x: 600, y: 200 } })
  await page.getByText('Dateien hochladen').click()
  const file = (i: number) => ({
    name: 'Foto ' + i + '.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.alloc(9),
  })
  await (await chooser).setFiles(Array.from({ length: 40 }, (_, i) => file(i)))
  await expect(page.locator('.toast')).toContainText(/Hochladen · \d+ von 40/)
  await inDock(page, 'Start').click()
  await page.getByLabel('Ein- oder abmelden').click()
  await page.getByRole('menuitem', { name: /^Anmelden/ }).click()
  await page.locator('dialog').getByText('Abbrechen und abmelden').click()
  await page.locator('dialog').getByText('Fortfahren').click()
  await expect(page.getByLabel('Benutzername')).toBeVisible()
  await page.waitForTimeout(1000)
  expect(asked).toBe(0)
  const waiting = () =>
    page.evaluate(
      () =>
        new Promise((resolve) => {
          const open = indexedDB.open('keyval-store')
          open.onupgradeneeded = () => open.result.createObjectStore('keyval')
          open.onsuccess = () => {
            const all = open.result.transaction('keyval').objectStore('keyval').count()
            all.onsuccess = () => resolve(all.result)
          }
        }),
    )
  expect(await waiting()).toBe(0)
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})
test('Ein abgebrochener Export lässt sich neu beginnen', async ({ page }) => {
  await boot(page)
  await send(page, { type: 'create', name: 'Datei.txt', folder: false, parent: 'desktop' })
  await inDock(page, 'Einstellungen').click()
  await win(page).getByText('Konto', { exact: true }).first().click()
  // Cancelled while the worker still packs
  await page.evaluate(() => (Worker.prototype.postMessage = () => {}))
  await win(page).getByText('Exportieren').click()
  await win(page).getByText('Abbrechen').click()
  await expect(win(page).getByText('Exportieren')).toBeVisible()
})
test('Notizen bekommen schon die ersten Buchstaben nach dem Öffnen', async ({ page }) => {
  await boot(page)
  const frame = await installNotes(page)
  await expect.poll(() => frame.locator('body').evaluate(() => document.hasFocus())).toBe(true)
  await page.waitForTimeout(500)
  await page.keyboard.type('Notiz')
  await expect(frame.getByRole('textbox')).toHaveValue('Notiz')
})
test('Aktive Anwendungen: lange Titel werden gekürzt', async ({ page }) => {
  await boot(page)
  const { id } = await send(
    page,
    { type: 'write', name: 'Ein sehr langer Name '.repeat(7) + '.txt', parent: 'desktop' },
    new Uint8Array([97]),
  )
  await page.locator('.shortcut[data-id="' + id + '"]').dblclick()
  await expect(win(page).locator('textarea')).toHaveValue('a')
  await inDock(page, 'Aktive Anwendungen').click()
  const panel = page.locator('.overview')
  await expect(panel.locator('.line')).toContainText('Ein sehr langer Name')
  expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
})
test('Die Lizenzen der enthaltenen Pakete und Schriften liegen bei', async ({ page, context }) => {
  await boot(page)
  await inDock(page, 'Einstellungen').click()
  await win(page).getByRole('button', { name: 'System', exact: true }).click()
  const opened = context.waitForEvent('page')
  await win(page).getByText('Anzeigen', { exact: true }).click()
  const text = await (await opened).evaluate(() => document.body.textContent)
  for (const name of ['react 19', 'zod ', 'fflate ', '@codemirror/view ', 'SIL OPEN FONT LICENSE'])
    expect(text).toContain(name)
})

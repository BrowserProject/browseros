import { test, expect, type Browser, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
const phone = { viewport: { width: 393, height: 695 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
async function boot(page: Page) {
  await page.goto('/')
  await expect(page.locator('.bar')).toBeVisible()
}
const inDock = (page: Page, name: string) => page.locator('.bar').getByRole('button', { name, exact: true })
const win = (page: Page) => page.locator('.window.active')
async function send(page: Page, cmd: object, text?: string): Promise<{ id: string; rev: number }> {
  return page.evaluate(
    async ([cmd, text]) => {
      const res = await fetch('/api/v1/action', {
        method: 'POST',
        body: text === undefined ? cmd : new Blob([text]),
        headers: {
          'Content-Type': text === undefined ? 'application/json' : 'application/octet-stream',
          'X-BrowserOS': '1',
          'X-Request-ID': crypto.randomUUID(),
          ...(text === undefined ? {} : { 'X-Command': encodeURIComponent(cmd!) }),
        },
      })
      return res.json()
    },
    [JSON.stringify(cmd), text] as const,
  )
}
type State = { items: { id: string; name: string; parent: string; trash?: boolean; rev: number }[] }
const state = (page: Page) =>
  page.evaluate(async () => (await fetch('/api/v1/state')).json()) as Promise<State>
/** What this browser keeps of unsaved text, of all accounts. */
const drafts = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ user: string; text: string }[]>((resolve, reject) => {
        const open = indexedDB.open('browseros-drafts')
        open.onerror = () => reject(open.error)
        open.onupgradeneeded = () => open.result.createObjectStore('drafts')
        open.onsuccess = () => {
          const all = open.result.transaction('drafts').objectStore('drafts').getAll()
          all.onsuccess = () => {
            open.result.close()
            resolve(all.result)
          }
        }
      }),
  )
const texts = async (page: Page) => (await drafts(page)).map((d) => d.text)
/** Ends the page as a crash or a discarded tab does: nothing in it can react any more. */
async function crash(page: Page) {
  const next = await page.context().newPage()
  await page.close({ runBeforeUnload: false })
  return next
}
async function register(page: Page, name: string, password: string) {
  await page.getByText('Neues Konto erstellen').click()
  await page.getByLabel('Benutzername').fill(name)
  await page.getByLabel('Passwort').fill(password)
  await page.getByText('Konto erstellen', { exact: true }).click()
  await expect(page.locator('.bar')).toBeVisible()
}
/** The session runs out or is ended on another device. */
async function endSession(page: Page) {
  await page.context().clearCookies()
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
}
/** Starts without an account. */
const atLogin = (page: Page) =>
  page.addInitScript(() => {
    if (!sessionStorage.getItem('ran')) localStorage.setItem('signedOut', '1')
    sessionStorage.setItem('ran', '1')
  })
async function signOut(page: Page) {
  await inDock(page, 'Start').click()
  await page.getByLabel('Ein- oder abmelden').click()
  await page.getByRole('menuitem', { name: /^(Abmelden|Anmelden)/ }).click()
  const loaded = page.waitForEvent('load')
  await page.locator('dialog').getByText('Fortfahren').click()
  await loaded
  await expect(page.getByLabel('Benutzername')).toBeVisible()
}
async function install(page: Page) {
  await inDock(page, 'App Store').click()
  const item = page.locator('.storeitem').filter({ hasText: 'Notizen' })
  await item.getByText('Installieren', { exact: true }).click()
  await page.getByRole('dialog').getByText('Installieren', { exact: true }).click()
  await expect(item.getByText('Öffnen', { exact: true })).toBeVisible()
  await win(page).getByLabel('Schließen', { exact: true }).click()
}
/** Until the open windows are written down, `drafts` of them with unsaved text. */
const kept = (page: Page, drafts: number) =>
  expect
    .poll(async () => {
      const open = await page.locator('.window').count()
      return page.evaluate((open) => {
        const key = Object.keys(localStorage).find((k) => k.startsWith('layout:')),
          { windows } = JSON.parse((key && localStorage.getItem(key)) || '{"windows":[]}')
        return windows.length === open && windows.filter((w: { draft?: string }) => w.draft).length
      }, open)
    })
    .toBe(drafts)
const notes = (page: Page) => page.frameLocator('.window.active iframe[title=Notizen]')

test('Editor: nicht gespeicherter Text übersteht einen Absturz und verschwindet beim Speichern', async ({
  page,
}) => {
  await boot(page)
  const { id } = await send(page, { type: 'write', name: 'Brief.txt', parent: 'desktop' }, 'eins\r\nzwei')
  await page.locator('.shortcut').filter({ hasText: 'Brief.txt' }).dblclick()
  await expect(win(page).locator('textarea')).toHaveValue('eins\nzwei')
  await win(page).locator('textarea').press('Control+End')
  await win(page).locator('textarea').pressSequentially(' drei')
  await inDock(page, 'Editor').click({ modifiers: ['Shift'] })
  await win(page).locator('textarea').fill('ganz neu')
  await expect.poll(() => texts(page)).toHaveLength(2)
  await expect.poll(async () => (await texts(page)).sort()).toEqual(['eins\nzwei drei', 'ganz neu'])
  await kept(page, 2)

  let next = await crash(page)
  await boot(next)
  await expect(next.locator('.window')).toHaveCount(2)
  await expect(win(next).locator('textarea')).toHaveValue('ganz neu')
  await expect(win(next).locator('footer')).toContainText('Ungespeichert')
  const brief = next.locator('.window[aria-label^=Brief]')
  await expect(brief.locator('textarea')).toHaveValue('eins\nzwei drei')
  await expect(brief.getByRole('alert')).toHaveCount(0)

  // Not touched, and still there after the next one
  next = await crash(next)
  await boot(next)
  await expect(next.locator('.window textarea').first()).toBeVisible()
  await next.locator('.window[aria-label^=Unbenannt]').getByLabel('Schließen').dispatchEvent('click')
  await next.locator('dialog').getByText('Verwerfen', { exact: true }).click()
  await expect.poll(() => texts(next)).toEqual(['eins\nzwei drei'])
  await win(next).locator('textarea').press('Control+s')
  await expect(win(next).locator('footer')).toContainText('Version 3')
  await expect.poll(() => texts(next)).toEqual([])
  expect(await next.evaluate(async (id) => (await fetch('/api/v1/file/' + id)).text(), id)).toBe(
    'eins\r\nzwei drei',
  )
})
test('Editor: nach dem Neuladen fällt eine neuere Fassung auf', async ({ page }) => {
  await boot(page)
  const { id, rev } = await send(page, { type: 'write', name: 'Plan.txt', parent: 'desktop' }, 'alt')
  await page.locator('.shortcut').filter({ hasText: 'Plan.txt' }).dblclick()
  await win(page).locator('textarea').fill('meins')
  await expect.poll(() => texts(page)).toEqual(['meins'])
  const next = await crash(page)
  await next.goto('/health')
  await send(next, { type: 'write', id, rev }, 'von anderswo')
  await boot(next)
  await expect(win(next).locator('textarea')).toHaveValue('meins')
  await expect(win(next).getByRole('alert')).toContainText('neuere Version')
  await win(next).getByText('Neu laden').click()
  await next.locator('dialog').getByText('Neu laden', { exact: true }).click()
  await expect(win(next).locator('textarea')).toHaveValue('von anderswo')
  await expect.poll(() => texts(next)).toEqual([])
})
test('Entwürfe: anderes Konto, Abmelden und Ende einer Gastsitzung', async ({ page }) => {
  await atLogin(page)
  await page.goto('/')
  const password = crypto.randomUUID(),
    name = 'Entwurf' + Date.now()
  await register(page, name, password)
  await inDock(page, 'Editor').click()
  await win(page).locator('textarea').fill('Geheimnis von A')
  await expect.poll(() => texts(page)).toEqual(['Geheimnis von A'])
  const signIn = async () => {
    await page.getByLabel('Benutzername').fill(name)
    await page.getByLabel('Passwort').fill(password)
    await page.getByText('Anmelden', { exact: true }).click()
    await expect(win(page).locator('textarea')).toHaveValue('Geheimnis von A')
  }
  // The session ends without anybody signing out: the text waits, but only for its owner.
  await endSession(page)
  await page.locator('dialog').getByText('Anderes Konto').click()
  await signIn()
  await page.context().clearCookies()
  await page.evaluate(() => localStorage.setItem('signedOut', '1'))
  await page.reload()
  await register(page, name + 'b', password)
  await expect(page.locator('.window')).toHaveCount(0)
  await inDock(page, 'Editor').click()
  await win(page).locator('textarea').fill('Text von B')
  await expect.poll(async () => (await texts(page)).sort()).toEqual(['Geheimnis von A', 'Text von B'])
  await signOut(page)
  await expect.poll(() => texts(page)).toEqual(['Geheimnis von A'])
  await signIn()
  const second = await page.context().newPage()
  await boot(second)
  await inDock(second, 'Editor').click()
  await win(second).locator('textarea').fill('im anderen Tab')
  await expect.poll(async () => (await texts(page)).length).toBe(2)
  await signOut(page)
  await expect(second.getByLabel('Benutzername')).toBeVisible()
  await second.waitForTimeout(500)
  expect(await texts(page)).toEqual([])
  await second.close()

  await page.getByText('Als Gast fortfahren').click()
  await inDock(page, 'Editor').click()
  await win(page).locator('textarea').fill('Text vom Gast')
  await expect.poll(() => texts(page)).toEqual(['Text vom Gast'])
  await page.context().clearCookies()
  await page.reload()
  await expect.poll(() => texts(page)).toEqual([])
})
test('Ein Entwurf erscheint nicht in zwei Tabs, geht mit seinem Fenster aber nicht verloren', async ({
  page,
}) => {
  await boot(page)
  await inDock(page, 'Editor').click()
  await win(page).locator('textarea').fill('nur einmal')
  await expect.poll(() => texts(page)).toEqual(['nur einmal'])
  await kept(page, 1)
  const second = await page.context().newPage()
  await boot(second)
  // It overwrites the layout with its own
  await inDock(second, 'Explorer').click()
  await expect(second.locator('.window')).toHaveCount(1)
  await kept(second, 0)
  await second.close()
  await page.evaluate((k) => localStorage.removeItem(k), 'layout:' + (await drafts(page))[0].user)
  const next = await crash(page)
  await next.addInitScript(() => localStorage.clear())
  await boot(next)
  await expect(win(next).locator('textarea')).toHaveValue('nur einmal')
})
test('Entwurf eines Textes von 1 MB kostet beim Tippen nichts', async ({ page }) => {
  await boot(page)
  await send(page, { type: 'write', name: 'Lang.txt', parent: 'desktop' }, 'Zeile mit Text\n'.repeat(70000))
  await page.locator('.shortcut').filter({ hasText: 'Lang.txt' }).dblclick()
  const text = win(page).getByRole('textbox', { name: 'Dokument' })
  await expect(win(page).locator('footer')).toContainText('70.001 Zeilen')
  await page.evaluate(() => {
    const own = window as unknown as { puts: number }
    own.puts = 0
    const { put } = IDBObjectStore.prototype
    IDBObjectStore.prototype.put = function (...a) {
      own.puts++
      return put.apply(this, a)
    }
  })
  const puts = () => page.evaluate(() => (window as unknown as { puts: number }).puts)
  await text.click()
  await text.press('Control+Home')
  await text.pressSequentially('a')
  await expect.poll(puts).toBe(1)
  await text.pressSequentially('Hallo Welt, wie geht es', { delay: 60 })
  expect(await puts()).toBe(1)
  await expect.poll(puts).toBe(2)
  const next = await crash(page)
  await boot(next)
  await expect(win(next).locator('footer')).toContainText('70.001 Zeilen')
  await expect(win(next).locator('.cm-line').first()).toHaveText('aHallo Welt, wie geht esZeile mit Text')
})
test('Notizen: Entwurf mit Datei nach dem Neuladen, Rechte gelten weiter nur zum Lesen', async ({ page }) => {
  await boot(page)
  await install(page)
  const { id } = await send(page, { type: 'write', name: 'Notiz.txt', parent: 'desktop' }, 'alt')
  const icon = page.locator('.shortcut').filter({ hasText: 'Notiz.txt' })
  await icon.click({ button: 'right' })
  await page.getByText('Öffnen mit …').click()
  await page.locator('dialog select').selectOption({ label: 'Notizen' })
  await page.locator('dialog .primary').click()
  await expect(page.locator('dialog')).toContainText('zum Lesen freigeben?')
  await page.locator('dialog').getByText('Erlauben', { exact: true }).click()
  await expect(notes(page).getByRole('textbox')).toHaveValue('alt')
  await notes(page).getByRole('textbox').fill('neu geschrieben')
  await expect
    .poll(async () => (await texts(page)).map((t) => JSON.parse(t).text))
    .toEqual(['neu geschrieben'])
  await kept(page, 1)

  const next = await crash(page)
  await boot(next)
  await expect(notes(next).getByRole('textbox')).toHaveValue('neu geschrieben')
  await expect(win(next).locator('header')).toContainText('● Notizen · Notiz.txt')
  await expect(next.locator('dialog')).toHaveCount(0)
  await notes(next).getByText('Speichern', { exact: true }).click()
  await expect(next.locator('dialog')).toContainText('Änderungen an „Notiz.txt“ erlauben?')
  await next.locator('dialog').getByText('Erlauben', { exact: true }).click()
  await expect(notes(next).locator('footer')).toHaveText('Gespeichert')
  await expect.poll(() => texts(next)).toEqual([])
  expect(await next.evaluate(async (id) => (await fetch('/api/v1/file/' + id)).text(), id)).toBe(
    'neu geschrieben',
  )
  // Another window of the same app
  await inDock(next, 'Notizen').click({ modifiers: ['Shift'] })
  await expect(notes(next).locator('footer')).toHaveText('Bereit')
  await expect(notes(next).getByRole('textbox')).toHaveValue('')
  // Going to the background does not wait for the next pause, which never comes here
  await notes(next)
    .locator('body')
    .evaluate(() => Object.assign(window, { setTimeout: () => 0 }))
  await notes(next).getByRole('textbox').fill('schnell weg')
  await next.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect.poll(() => texts(next)).toHaveLength(1)
})
test('Wiederherstellen: Freigabe erst im Vordergrund, entfernte Apps und private Dienste bleiben weg', async ({
  page,
}) => {
  await boot(page)
  await install(page)
  await send(page, { type: 'write', name: 'Notiz.txt', parent: 'desktop' }, 'alt')
  await page.locator('.shortcut').filter({ hasText: 'Notiz.txt' }).click({ button: 'right' })
  await page.getByText('Öffnen mit …').click()
  await page.locator('dialog select').selectOption({ label: 'Notizen' })
  await page.locator('dialog .primary').click()
  await page.locator('dialog').getByText('Erlauben', { exact: true }).click()
  await expect(notes(page).getByRole('textbox')).toHaveValue('alt')
  await inDock(page, 'Explorer').click()
  await page.waitForTimeout(400)
  await page.reload()
  await expect(page.locator('.window')).toHaveCount(2)
  await expect(page.frameLocator('iframe[title=Notizen]').getByRole('textbox')).toBeVisible()
  await page.waitForTimeout(500)
  await expect(page.locator('dialog')).toHaveCount(0)
  await inDock(page, 'Notizen').click()
  await expect(page.locator('dialog')).toContainText('„Notiz.txt“ zum Lesen freigeben?')
  await expect(notes(page).getByRole('textbox')).toHaveValue('')
  await page.locator('dialog').getByText('Erlauben', { exact: true }).click()
  await expect(notes(page).getByRole('textbox')).toHaveValue('alt')

  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith('layout:'))!
    addEventListener('pagehide', () => {
      const box = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }
      const saved = JSON.parse(localStorage.getItem(key)!)
      saved.windows.push({ app: 'browser', service: 'Wiki', ...box }, { app: 'org.example.fehlt', ...box })
      localStorage.setItem(key, JSON.stringify(saved))
    })
  })
  await page.reload()
  await expect(page.locator('.window')).toHaveCount(2)
  await page.waitForTimeout(500)
  await page.locator('dialog').getByText('Abbrechen').click()
  await notes(page).getByRole('textbox').fill('Rest')
  await expect.poll(() => texts(page)).toHaveLength(1)
  await send(page, { type: 'remove', id: 'org.browserproject.notes', clear: true })
  await expect(page.locator('iframe')).toHaveCount(0)
  await expect.poll(() => texts(page)).toEqual([])
  await page.reload()
  await expect(win(page)).toContainText('Geräte und Laufwerke')
  await expect(page.locator('.window')).toHaveCount(1)
})
test('Desktop: hochladen, benennen und mehrere Dateien ziehen', async ({ page }) => {
  await boot(page)
  await page.locator('.icons').click({ button: 'right', position: { x: 600, y: 200 } })
  await page.getByText('Neuer Ordner').click()
  const field = page.locator('dialog input')
  await field.fill('a/b')
  await page.locator('dialog .primary').click()
  await expect(page.locator('dialog')).toContainText('keines dieser Zeichen')
  await expect(field).toHaveValue('a/b')
  await field.fill('Ablage')
  await page.locator('dialog .primary').click()
  const icon = (name: string) => page.locator('.shortcut').filter({ hasText: name })
  await expect(icon('Ablage')).toBeVisible()

  await send(page, { type: 'settings', patch: { mute: true } })
  await page.evaluate(() => {
    const seen: string[] = []
    Object.assign(window, { seen })
    new MutationObserver(() => {
      const text = document.querySelector('.toast')?.textContent
      if (text && seen.at(-1) !== text) seen.push(text)
    }).observe(document.querySelector('main')!, { subtree: true, childList: true, characterData: true })
  })
  const chooser = page.waitForEvent('filechooser')
  await page.locator('.icons').click({ button: 'right', position: { x: 600, y: 200 } })
  await page.getByText('Dateien hochladen').click()
  const files = Array.from({ length: 12 }, (_, i) => ({ name: 'Datei ' + i + '.txt', size: 4 }))
  await (
    await chooser
  ).setFiles(
    [...files, { name: 'riesig.txt', size: 16 * 1024 * 1024 + 1 }].map((f) => ({
      name: f.name,
      mimeType: 'text/plain',
      buffer: Buffer.alloc(f.size, 97),
    })),
  )
  await expect(page.locator('.toast')).toContainText('Nicht hochgeladen: riesig.txt · größer als 16,0 MB')
  await expect(page.locator('.shortcut')).toHaveCount(17)
  expect(
    await page.evaluate(
      () => (window as unknown as { seen: string[] }).seen.filter((t) => /von 13/.test(t)).length,
    ),
  ).toBeGreaterThan(5)

  await inDock(page, 'Explorer').click()
  await win(page).locator('aside').getByText('Desktop').click()
  await win(page).getByRole('option', { name: 'Datei 0.txt' }).click()
  await win(page)
    .getByRole('option', { name: 'Datei 3.txt' })
    .click({ modifiers: ['Shift'] })
  await expect(win(page).locator('footer')).toContainText('4 ausgewählt')
  const parent = async (name: string) => (await state(page)).items.find((i) => i.name === name)?.parent
  const folder = (await state(page)).items.find((i) => i.name === 'Ablage')!.id
  await win(page)
    .getByRole('option', { name: 'Datei 1.txt' })
    .dragTo(win(page).locator('aside').getByText('Bilder'))
  await expect
    .poll(async () => [await parent('Datei 0.txt'), await parent('Datei 3.txt')])
    .toEqual(['pictures', 'pictures'])
  await win(page).locator('aside').getByText('Bilder').click()
  await win(page).getByRole('listbox', { name: 'Bilder' }).press('Control+a')
  await expect(win(page).locator('footer')).toContainText('4 ausgewählt')
  await win(page)
    .getByRole('option', { name: 'Datei 1.txt' })
    .dragTo(page.locator('.icons'), { targetPosition: { x: 1200, y: 40 } })
  await expect(icon('Datei 3.txt')).toBeVisible()
  await expect(win(page).locator('footer')).toHaveText('0 Elemente')
  await win(page).getByLabel('Schließen').click()

  // Several icons into a folder on the desktop, then one to another place
  await icon('Datei 4.txt').click()
  await icon('Datei 5.txt').click({ modifiers: ['Control'] })
  await icon('Datei 5.txt').dragTo(icon('Ablage'))
  await expect
    .poll(async () => [await parent('Datei 4.txt'), await parent('Datei 5.txt')])
    .toEqual([folder, folder])
  await icon('Datei 6.txt').dragTo(page.locator('.icons'), { targetPosition: { x: 1200, y: 400 } })
  await expect(icon('Datei 6.txt')).toHaveCSS('left', 10 + 13 * 92 + 'px')
  await expect(icon('Datei 6.txt')).toHaveCSS('top', 14 + 4 * 98 + 'px')
})
test('Symbole lassen sich nach langem Drücken mit dem Finger verschieben', async ({
  browser,
  browserName,
  baseURL,
}) => {
  const { isMobile, ...plain } = phone
  const page = await (await browser.newContext({ ...plain, baseURL })).newPage()
  await boot(page)
  const icon = page.locator('.shortcut').filter({ hasText: 'App Store' }),
    box = (await icon.boundingBox())!
  const c = browserName === 'chromium' ? await page.context().newCDPSession(page) : undefined
  let last = [0, 0]
  /** Real touches where that is possible, otherwise the events that a browser makes of them. */
  const finger = async (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number, y?: number) => {
    if (c)
      return void (await c.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: x === undefined ? [] : [{ x, y: y! }],
      }))
    last = x === undefined ? last : [x, y!]
    const names = { touchStart: 'pointerdown', touchMove: 'pointermove', touchEnd: 'pointerup' }
    await icon.dispatchEvent(names[type], {
      pointerType: 'touch',
      isPrimary: true,
      clientX: last[0],
      clientY: last[1],
    })
  }
  const [x, y] = [box.x + 40, box.y + 30]
  await finger('touchStart', x, y)
  await expect(page.getByRole('menu')).toBeVisible()
  for (let i = 1; i <= 10; i++) await finger('touchMove', x + i * 19, y + i * 10)
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(icon).toHaveClass(/moving/)
  await finger('touchEnd')
  await expect(icon).toHaveCSS('left', 10 + 2 * 92 + 'px')
  await expect(icon).toHaveCSS('top', 14 + 3 * 98 + 'px')
  await expect(icon).not.toHaveClass(/moving/)
  await page.waitForTimeout(400)
  await expect(page.locator('.window')).toHaveCount(0)
  await icon.tap()
  await expect(win(page)).toHaveAttribute('aria-label', 'App Store')
  await page.context().close()
})
test('Fenster bekommen nach einem kleinen Bildschirm ihre Größe zurück', async ({ page }) => {
  await boot(page)
  await inDock(page, 'Explorer').click()
  await page.waitForTimeout(300)
  const start = (await win(page).boundingBox())!
  await page.mouse.move(start.x + start.width, start.y + start.height)
  await page.mouse.down()
  await page.mouse.move(start.x + start.width + 160, start.y + start.height + 60, { steps: 5 })
  await page.mouse.up()
  const own = (await win(page).boundingBox())!
  expect(own.width).toBeCloseTo(start.width + 160, 0)
  await inDock(page, 'Editor').click()
  await expect(win(page).getByRole('textbox')).toBeVisible()
  await win(page).locator('header').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Rechts andocken' }).click()
  const explorer = page.locator('.window').filter({ hasText: 'Geräte und Laufwerke' }),
    editor = page.locator('.window[aria-label*=Editor]')
  await expect(editor).toHaveCSS('left', '683px')
  for (const size of [
    { width: 820, height: 600 },
    { width: 393, height: 695 },
  ]) {
    await page.setViewportSize(size)
    await expect.poll(async () => (await explorer.boundingBox())!.width).toBeLessThanOrEqual(size.width)
  }
  await page.setViewportSize({ width: 820, height: 600 })
  await expect(editor).toHaveCSS('left', '410px')
  await expect(editor).toHaveCSS('width', '410px')
  await page.waitForTimeout(400)
  await page.reload()
  await page.setViewportSize({ width: 1366, height: 820 })
  await expect(editor).toHaveCSS('left', '683px')
  await expect.poll(async () => Math.round((await explorer.boundingBox())!.width)).toBe(Math.round(own.width))
  expect((await explorer.boundingBox())!.x).toBeCloseTo(own.x, 0)
  // Dragged away from the edge it has its own size again
  await page.mouse.move(1000, 15)
  await page.mouse.down()
  await page.mouse.move(900, 200, { steps: 6 })
  await page.mouse.up()
  expect((await editor.boundingBox())!.width).toBeCloseTo(760, 0)
})
test('Eingabetaste in der Suche schreibt nichts in den neuen Editor', async ({ page }) => {
  await boot(page)
  await inDock(page, 'Editor').click()
  await win(page).getByLabel('Schließen').click()
  await inDock(page, 'Suchen').click()
  await page.keyboard.type('edi')
  await page.keyboard.press('Enter')
  await expect(win(page).locator('textarea')).toBeFocused()
  await expect(win(page).locator('textarea')).toHaveValue('')
  await expect(win(page).locator('footer')).toHaveText('1 Zeile · 0 Zeichen · Neu')
})
test('Abgelaufene Sitzung: Fenster bleiben, dasselbe Konto macht weiter, ein anderes sieht nichts', async ({
  page,
}) => {
  await atLogin(page)
  await page.goto('/')
  const password = crypto.randomUUID(),
    name = 'Ablauf' + Date.now()
  await register(page, name, password)
  await inDock(page, 'Editor').click()
  const text = win(page).locator('textarea')
  await text.fill('noch nicht gespeichert')
  await page.evaluate(() => Object.assign(window, { same: true }))
  await endSession(page)
  const dialog = page.locator('dialog')
  await expect(dialog).toContainText('Sitzung abgelaufen')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  // What lies behind is not for whoever sits here now
  expect(await dialog.evaluate((el) => getComputedStyle(el, '::backdrop').backgroundColor)).toBe(
    'rgb(20, 61, 175)',
  )
  await dialog.getByLabel('Passwort').fill('falsches Passwort')
  await dialog.getByText('Anmelden', { exact: true }).click()
  await expect(dialog.getByRole('alert')).toHaveText('Anmeldedaten falsch')
  await dialog.getByLabel('Passwort').fill(password)
  await dialog.getByText('Anmelden', { exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(await page.evaluate(() => 'same' in window)).toBe(true)
  await expect(text).toHaveValue('noch nicht gespeichert')
  // Live again
  await send(page, { type: 'create', name: 'Von anderswo.txt', folder: false, parent: 'desktop' })
  await expect(page.locator('.shortcut').filter({ hasText: 'Von anderswo.txt' })).toBeVisible()

  await endSession(page)
  await expect(dialog).toContainText('Sitzung abgelaufen')
  const other = await page.context().newPage()
  await atLogin(other)
  await other.goto('/')
  await register(other, name + 'b', password)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.window')).toHaveCount(0)
  await inDock(page, 'Start').click()
  await expect(page.locator('.start footer')).toContainText(name + 'b')
  expect(await texts(page)).toEqual(['noch nicht gespeichert'])
  await other.close()
})
test('Fenster wachsen beim Neuladen nicht, auch mit Skalierung und Rand des Geräts', async ({
  page,
  browserName,
}) => {
  await boot(page)
  if (browserName === 'chromium')
    await (
      await page.context().newCDPSession(page)
    ).send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 24, bottom: 21 } })
  const { id } = await page.evaluate(async () => (await fetch('/api/v1/state')).json())
  for (const zoom of ['100', '125']) {
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), ['zoom:' + id, zoom])
    await page.reload()
    await inDock(page, 'Einstellungen').click()
    await expect(win(page).locator('aside')).toBeVisible()
    await page.waitForTimeout(400)
    const box = () =>
      win(page).evaluate((el: HTMLElement) => [el.style.left, el.style.top, el.style.width, el.style.height])
    const first = await box()
    for (let i = 0; i < 3; i++) {
      await page.reload()
      await expect(win(page).locator('aside')).toBeVisible()
      await page.waitForTimeout(400)
    }
    expect(await box()).toEqual(first)
    await win(page).getByLabel('Schließen', { exact: true }).click()
    await page.waitForTimeout(400)
  }
})
test('Ein zu alter Browser bekommt eine klare Meldung', async ({ page }) => {
  await page.addInitScript('delete Array.prototype.toSorted; delete AbortSignal.timeout')
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('Dieser Browser ist zu alt für BrowserOS.')
  await expect(page.getByRole('alert')).toContainText('Safari 16, Chrome oder Edge 110 oder Firefox 121')
  await expect(page.locator('.login, .desktop')).toHaveCount(0)
})
test('Notizen fragen, bevor eine andere Datei den Text ersetzt', async ({ page }) => {
  await boot(page)
  await install(page)
  await send(page, { type: 'write', name: 'Andere.txt', parent: 'documents' }, 'anderer Text')
  await inDock(page, 'Start').click()
  await page.locator('.appgrid').getByText('Notizen').click()
  const text = notes(page).getByRole('textbox')
  await expect(notes(page).locator('footer')).toHaveText('Bereit')
  await text.fill('meiner')
  const open = async () => {
    await notes(page).getByText('Öffnen', { exact: true }).click()
    await page.locator('dialog').getByText('Öffnen', { exact: true }).click()
    await expect(notes(page).locator('dialog')).toContainText('noch nicht gespeichert')
  }
  await open()
  await notes(page).getByText('Abbrechen').click()
  await expect(text).toHaveValue('meiner')
  await open()
  await notes(page).locator('dialog').getByText('Verwerfen').click()
  await expect(text).toHaveValue('anderer Text')
})
test('Taskleiste: nur ganze Symbole, auch nach dem Drehen ist die benutzte App zu sehen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 393, height: 695 })
  await boot(page)
  for (const app of ['Terminal', 'Rechner', 'Aufnahme']) {
    await inDock(page, 'Start').click()
    await page.locator('.appgrid').getByText(app).click()
    await expect(win(page).locator('.content > *').first()).toBeVisible()
  }
  const wrong = () =>
    page.locator('.apps').evaluate((el) => {
      const { left, right } = el.getBoundingClientRect(),
        seen = [...el.children]
          .map((b) => b.getBoundingClientRect())
          .filter((b) => b.right > left + 1 && b.left < right - 1)
      const on = el.querySelector('.on')!.getBoundingClientRect()
      return [
        seen.some((b) => b.left < left - 1 || b.right > right + 1),
        on.left < left - 1 || on.right > right + 1,
      ]
    })
  await expect.poll(wrong).toEqual([false, false])
  await page.setViewportSize({ width: 844, height: 340 })
  await page.setViewportSize({ width: 393, height: 695 })
  await expect.poll(wrong).toEqual([false, false])
})
test('Viele Dateien auf einmal: wenige Anfragen mit Fortschritt, eine abgelehnte hält die anderen nicht auf', async ({
  page,
}) => {
  await boot(page)
  let ids = [(await send(page, { type: 'write', name: 'n.txt', parent: 'documents' }, 'n')).id]
  const list = async () => (await state(page)).items.filter((i) => i.name.endsWith('.txt'))
  while (ids.length < 1024) {
    await send(page, { type: 'file', op: 'copy', ids: ids.slice(0, 500), parent: 'documents' })
    ids = (await list()).map((i) => i.id)
  }
  const all = ids.length,
    bad = ids[700]
  const asked: number[] = []
  await page.route('**/api/v1/action', async (r) => {
    const cmd = r.request().postDataJSON() as { type: string; ids?: string[]; id?: string }
    if (cmd.type !== 'file') return r.continue()
    asked.push(cmd.ids?.length || 1)
    if (cmd.ids?.includes(bad) || cmd.id === bad)
      return r.fulfill({ status: 409, json: { error: 'Gesperrt' } })
    await r.continue()
  })
  await page.evaluate(() => {
    const seen: string[] = ((window as unknown as { seen: string[] }).seen = [])
    new MutationObserver(() => {
      const text = document.querySelector('.toast')?.textContent
      if (text && seen.at(-1) !== text) seen.push(text)
    }).observe(document.body, { childList: true, subtree: true, characterData: true })
  })
  await inDock(page, 'Explorer').click()
  await win(page).locator('aside').getByText('Dokumente').click()
  await expect(win(page).locator('footer')).toContainText(all + ' Elemente')
  await win(page).getByRole('listbox').press('Control+a')
  await page.keyboard.press('Delete')
  await expect(win(page).locator('footer')).toContainText('1 Element', { timeout: 20000 })
  const gone = await list()
  expect(gone.filter((i) => !i.trash).map((i) => i.id)).toEqual([bad])
  expect(asked.length).toBeLessThan(30)
  const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen)
  expect(seen).toContain('Löschen · 500 von ' + all.toLocaleString('de'))
  expect(seen.at(-1)).toMatch(/^Nicht ausgeführt: n.*\.txt · Gesperrt$/)
})
test('Abmelden mit einer Datei, die der Server ablehnt: herunterladen oder verwerfen', async ({ page }) => {
  await atLogin(page)
  await page.goto('/')
  await register(page, 'Rest' + Date.now(), crypto.randomUUID())
  await page.route('**/api/v1/action', (r) => r.abort())
  await inDock(page, 'Editor').click()
  await win(page).locator('textarea').fill('nur hier')
  await win(page).locator('textarea').press('Control+s')
  await page.locator('dialog input').fill('Rest.txt')
  await page.locator('dialog .primary').click()
  await expect(win(page).locator('footer')).toContainText('Offline vorgemerkt')
  await win(page).getByLabel('Schließen', { exact: true }).click()
  const leave = async () => {
    await inDock(page, 'Start').click()
    await page.getByLabel('Ein- oder abmelden').click()
    await page.getByRole('menuitem', { name: 'Abmelden' }).click()
  }
  await leave()
  await expect(page.locator('.toast')).toContainText('noch nicht gesendet')
  // Now the server answers, and refuses it for good
  await page.unroute('**/api/v1/action')
  await page.route('**/api/v1/action', (r) => r.fulfill({ status: 413, json: { error: 'Speicher voll' } }))
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(page.locator('.toast')).toContainText('Speicher voll', { timeout: 20000 })
  await leave()
  const dialog = page.locator('dialog')
  await expect(dialog).toContainText('Rest.txt · Speicher voll')
  const download = page.waitForEvent('download')
  await dialog.getByText('Weiter', { exact: true }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('Rest.txt')
  expect(readFileSync(await file.path(), 'utf8')).toBe('nur hier')
  await expect(dialog).toContainText('Download angekommen?')
  await dialog.getByText('Abbrechen').click()
  await leave()
  await dialog.locator('select').selectOption({ label: 'Verwerfen und abmelden' })
  await dialog.getByText('Weiter', { exact: true }).click()
  await expect(page.getByLabel('Benutzername')).toBeVisible()
})
test('Nach einer zurückgespielten Sicherung zeigt ein offener Tab den alten Stand', async ({ page }) => {
  await boot(page)
  await send(page, { type: 'create', name: 'Neu.txt', folder: false, parent: 'desktop' })
  const icon = page.locator('.shortcut').filter({ hasText: 'Neu.txt' })
  await expect(icon).toBeVisible()
  await page.route('**/api/v1/events', (r) => r.abort())
  await page.route('**/api/v1/state*', async (r) => {
    const { revision, ...old } = await (await r.fetch({ url: r.request().url().split('?')[0] })).json()
    const items = old.items.filter((i: { name: string }) => i.name !== 'Neu.txt')
    await r.fulfill({ json: { ...old, items, rev: 1, epoch: 'Sicherung', revision: 'Sicherung' } })
  })
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(icon).toHaveCount(0)
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})
test('Viele Fotos hochladen: warten, wenn der Server bremst, und jederzeit abbrechen', async ({ page }) => {
  await boot(page)
  await inDock(page, 'Explorer').click()
  await win(page).locator('aside').getByText('Dokumente').click()
  const footer = win(page).locator('footer')
  let arrived = 0,
    refused = 0
  await page.route('**/api/v1/action', async (r) => {
    // As the limit does after some of them
    if (arrived === 4 && refused++ < 2)
      return r.fulfill({
        status: 429,
        headers: { 'Retry-After': '1' },
        json: { error: 'Zu viele Anfragen. Bitte kurz warten.' },
      })
    arrived++
    await r.continue()
  })
  const upload = async (count: number, size = 1000) => {
    const chooser = page.waitForEvent('filechooser')
    await win(page).getByTitle('Hochladen').click()
    await (
      await chooser
    ).setFiles(
      Array.from({ length: count }, (_, i) => ({
        name: `Foto ${count}-${i}.jpg`,
        mimeType: 'image/jpeg',
        buffer: Buffer.alloc(size, i),
      })),
    )
  }
  await upload(12)
  await expect(footer).toContainText('Hochladen · 5 von 12 · wartet kurz')
  await expect(footer).toContainText('12 Elemente', { timeout: 20000 })
  expect(refused).toBeGreaterThan(1)
  // Nothing went into the queue of the browser meanwhile
  expect(
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          const open = indexedDB.open('keyval-store')
          open.onsuccess = () => {
            const { result: db } = open
            if (!db.objectStoreNames.length) return resolve(0)
            const all = db.transaction('keyval').objectStore('keyval').count()
            all.onsuccess = () => resolve(all.result)
          }
        }),
    ),
  ).toBe(0)
  await page.unroute('**/api/v1/action')
  await page.route('**/api/v1/action', async (r) => {
    await new Promise((done) => setTimeout(done, 500))
    await r.continue()
  })
  await upload(40)
  await expect(footer).toContainText(/Hochladen · \d+ von 40/)
  await footer.getByText('Abbrechen').click()
  await expect(page.locator('.toast')).toContainText(/Abgebrochen\. \d+ von 40 Dateien sind da/)
  const count = Number(/(\d+) von/.exec((await page.locator('.toast').textContent())!)![1])
  expect(count).toBeLessThan(40)
  await expect(footer).toContainText(12 + count + ' Elemente')
  // The rest goes on without the window it was started in
  await upload(9)
  await expect(footer).toContainText(/Hochladen · \d von 9/)
  await win(page).getByLabel('Schließen', { exact: true }).click()
  await expect(page.locator('.toast')).toContainText(/Hochladen · \d von 9/)
  await expect(page.locator('.toast')).toHaveCount(0, { timeout: 20000 })
  expect((await state(page)).items.filter((i) => i.name.startsWith('Foto 9-'))).toHaveLength(9)
})
test('Konto löschen: nennt das Konto, fragt zweimal und trifft nie ein anderes', async ({
  page,
  context,
}) => {
  await atLogin(page)
  await page.goto('/')
  const [first, second] = ['Erste', 'Zweite'].map((n) => n + Date.now()),
    password = crypto.randomUUID()
  await register(page, first, password)
  const open = async (page: Page) => {
    await inDock(page, 'Einstellungen').click()
    await win(page).getByText('Konto', { exact: true }).first().click()
    await win(page).getByText('Löschen', { exact: true }).click()
  }
  const dialog = page.locator('dialog')
  await open(page)
  await expect(dialog).toContainText('Konto „' + first + '“ löschen?')
  await dialog.getByText('Weiter', { exact: true }).click()
  await dialog.locator('input').fill(second)
  await dialog.getByText('Konto löschen', { exact: true }).click()
  await expect(page.locator('.toast')).toContainText('Es wurde nichts gelöscht')

  // Somebody else signs in in another tab, and this one has not heard of it yet
  await page.route('**/api/v1/{state,events}*', () => {})
  await win(page).getByText('Löschen', { exact: true }).click()
  await dialog.getByText('Weiter', { exact: true }).click()
  await dialog.locator('input').fill(first)
  await context.request.post('/api/v1/session', {
    headers: { 'X-BrowserOS': '1', origin: new URL(page.url()).origin },
    data: { type: 'register', name: second, password },
  })
  const answer = page.waitForResponse('**/api/v1/delete')
  await dialog.getByText('Konto löschen', { exact: true }).click()
  expect((await answer).status()).toBe(409)
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  // The desktop of the first account goes away
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(page.locator('.window')).toHaveCount(0)
  await inDock(page, 'Start').click()
  await expect(page.locator('.start footer')).toContainText(second)
  await page.keyboard.press('Escape')
  await open(page)
  await dialog.getByText('Weiter', { exact: true }).click()
  await dialog.locator('input').fill(second)
  await dialog.getByText('Konto löschen', { exact: true }).click()
  await expect(page.getByLabel('Benutzername')).toBeVisible()
  const login = (name: string) =>
    context.request.post('/api/v1/session', {
      headers: { 'X-BrowserOS': '1', origin: new URL(page.url()).origin },
      data: { type: 'login', name, password },
    })
  expect((await login(second)).status()).toBe(401)
  expect((await login(first)).status()).toBe(200)
})
test('Fehler fremder Skripte und Tasten ohne Namen stören niemanden', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await boot(page)
  await inDock(page, 'Editor').click()
  await inDock(page, 'Explorer').click()
  await page.evaluate(() => {
    // Autofill and automation send these
    for (const el of [document.body, ...document.querySelectorAll('.window, .window [role=listbox]')]) {
      const e = new KeyboardEvent('keydown', { bubbles: true })
      Object.defineProperty(e, 'key', { value: undefined })
      el.dispatchEvent(e)
    }
    const script = document.createElement('script')
    script.textContent = 'Promise.reject(new TypeError("undefined is not an object"))'
    document.head.append(script)
  })
  await page.waitForTimeout(300)
  await expect(page.locator('.toast')).toHaveCount(0)
  expect(errors.filter((e) => !e.includes('undefined is not an object'))).toEqual([])
})
test('Telefon: nach dem Schließen sieht nichts gedrückt aus', async ({ browser }) => {
  test.skip(browser.browserType().name() === 'firefox', 'Firefox kennt isMobile nicht')
  const context = await browser.newContext(phone)
  const page = await context.newPage()
  await boot(page)
  await inDock(page, 'Editor').tap()
  await expect(win(page)).toBeVisible()
  await inDock(page, 'Explorer').tap()
  await expect(page.locator('.window')).toHaveCount(2)
  const color = () =>
    win(page)
      .locator('.close')
      .evaluate((el) => getComputedStyle(el).backgroundColor)
  const plain = await color()
  await win(page).locator('.close').tap()
  await expect(page.locator('.window')).toHaveCount(1)
  await page.waitForTimeout(300)
  expect(await color()).toBe(plain)
  await context.close()
})
test('Nach einem Update des Servers: Hinweis im benutzten Tab, Neuladen im ruhenden', async ({ page }) => {
  await boot(page)
  await page.waitForTimeout(500)
  await page.route('**/api/v1/state*', async (r) => {
    const response = await r.fetch({ url: r.request().url().split('?')[0] }),
      state = await response.json()
    state.config.version = '/assets/index-neu.js'
    await r.fulfill({ json: state })
  })
  await send(page, { type: 'create', name: 'Anlass.txt', folder: false, parent: 'desktop' })
  const toast = page.locator('.toast')
  await expect(toast).toContainText('BrowserOS wurde aktualisiert')
  await toast.getByText('Später').click()
  await expect(toast).toHaveCount(0)
  // Out of sight it loads again by itself, but only once for the same version
  const hide = () =>
    page.evaluate(() => {
      const wait = window.setTimeout
      window.setTimeout = ((f: () => void, ms: number) => wait(f, Math.min(ms, 100))) as never
      Object.defineProperty(document, 'hidden', { value: true, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
  const loaded = page.waitForEvent('load')
  await hide()
  await loaded
  await expect(toast).toContainText('BrowserOS wurde aktualisiert')
  let again = false
  page.on('load', () => (again = true))
  await hide()
  await page.waitForTimeout(1000)
  expect(again).toBe(false)
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

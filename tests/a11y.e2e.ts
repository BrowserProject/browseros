import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
const action = (page: Page, cmd: object) =>
  page.evaluate(async (cmd) => {
    const r = await fetch('/api/v1/action', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-browseros': '1',
        'x-request-id': crypto.randomUUID(),
      },
      body: JSON.stringify(cmd),
    })
    if (!r.ok) throw Error(await r.text())
  }, cmd)
const state = (page: Page) => page.evaluate(async () => (await fetch('/api/v1/state')).json())
const win = (page: Page) => page.locator('.window.active')
async function boot(page: Page) {
  await page.goto('/')
  await expect(page.locator('.bar')).toBeVisible()
}
async function start(page: Page, name: string) {
  await page.locator('.bar [title=Start]').click()
  await page.locator('.appgrid button').filter({ hasText: name }).first().click()
  await expect(win(page).locator('.content > *:not(.loading)').first()).toBeAttached()
}
/** What WCAG A and AA forbid, in the desktop and in every visible frame. */
async function faults(page: Page) {
  const found: string[] = []
  for (const frame of page.frames()) {
    if (frame !== page.mainFrame() && !(await (await frame.frameElement()).isVisible())) continue
    found.push(
      ...(await frame.evaluate(async (source) => {
        type Axe = {
          run: (
            at: Document,
            options: object,
          ) => Promise<{ violations: { id: string; nodes: { html: string }[] }[] }>
        }
        const scope = window as unknown as { axe?: Axe }
        if (!scope.axe) (0, eval)(source)
        const { violations } = await scope.axe!.run(document, {
          resultTypes: ['violations'],
          runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
          rules: { 'label-content-name-mismatch': { enabled: true } },
        })
        return violations.flatMap((v) => v.nodes.map((n) => v.id + ': ' + n.html.slice(0, 160)))
      }, axe)),
    )
  }
  return found
}
for (const [look, patch] of [
  ['hell', {}],
  ['dunkel', { theme: 'dark' }],
  ['mit hohem Kontrast', { contrast: true }],
] as const)
  test('Barrierefreiheit aller Apps, ' + look, async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Ein Browser genügt')
    test.setTimeout(150000)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await boot(page)
    const { catalog } = await state(page)
    const { hash, manifest } = catalog.find(
      (r: { manifest: { name: string } }) => r.manifest.name === 'Notizen',
    )
    await action(page, { type: 'install', id: manifest.id, hash })
    await action(page, { type: 'create', name: 'Datei.txt', folder: false, parent: 'documents' })
    await action(page, { type: 'create', name: 'Ordner', folder: true, parent: 'documents' })
    await action(page, { type: 'settings', patch: { view: 'list', ...patch } })
    const check = async (place: string) => expect(await faults(page), place).toEqual([])
    await page.locator('.bar .time').click()
    await check('Uhr')
    await start(page, 'Explorer')
    await win(page).locator('aside').getByText('Dokumente').click()
    await win(page).locator('.file').first().click()
    await check('Explorer')
    await win(page).locator('.file').first().click({ button: 'right' })
    await check('Menü')
    await page.getByRole('menuitem', { name: 'Umbenennen' }).click()
    await check('Dialog')
    await page.locator('dialog').getByText('Abbrechen').click()
    const apps = ['App Store', 'Editor', 'Task-Manager', 'Rechner', 'Fotos', 'Terminal', 'Medienplayer']
    apps.push('Arbeitsbereiche', 'Aufnahme', 'ZIP-Archiv', 'Notizen')
    for (const name of apps) {
      await start(page, name)
      if (name === 'Notizen')
        await expect(page.frameLocator('iframe').locator('html[data-theme]')).toBeAttached()
      await check(name)
      await win(page).getByLabel('Schließen', { exact: true }).click()
    }
    await start(page, 'Einstellungen')
    for (const name of await win(page).locator('aside button').allTextContents()) {
      await win(page).locator('aside').getByText(name, { exact: true }).click()
      await check(name)
    }
  })
test('Die wichtigsten Wege nur mit der Tastatur', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Safari lässt Schaltflächen mit Tab aus')
  await boot(page)
  const { keyboard } = page
  /** Moves on with Tab until the element with this name has the focus. */
  const tabTo = async (name: string | RegExp, key = 'Tab') => {
    for (let i = 0; i < 60; i++) {
      await keyboard.press(key)
      const now = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement
        return (el.ariaLabel || el.textContent || el.title || '').trim()
      })
      if (typeof name === 'string' ? now === name : name.test(now)) return
    }
    throw Error('Nicht mit Tab erreichbar: ' + name)
  }
  const launch = async (name: string) => {
    await keyboard.press('Control+Escape')
    await keyboard.type(name)
    await keyboard.press('Enter')
    await expect(win(page)).toHaveAttribute('aria-label', new RegExp(name === 'edi' ? 'Editor' : name, 'i'))
  }
  // Explorer: folder, new document, rename, trash and back
  await launch('explorer').catch(() => {})
  await expect(win(page).getByRole('listbox')).toBeFocused()
  await keyboard.type('dok')
  await keyboard.press('Enter')
  await expect(win(page).getByRole('listbox', { name: 'Dokumente' })).toBeFocused()
  await keyboard.press('Shift+F10')
  await keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: 'Neues Textdokument' })).toBeFocused()
  await keyboard.press('Enter')
  await keyboard.type('Brief.txt')
  await keyboard.press('Enter')
  const file = (name: string) => win(page).getByRole('option', { name })
  await expect(file('Brief.txt')).toHaveAttribute('aria-selected', 'true')
  await keyboard.press('F2')
  await expect(page.locator('dialog input')).toBeFocused()
  await keyboard.press('Control+a')
  await keyboard.type('Plan.txt')
  await keyboard.press('Enter')
  await expect(file('Plan.txt')).toBeVisible()
  await expect(win(page).getByRole('listbox')).toBeFocused()
  await keyboard.press('Delete')
  await expect(file('Plan.txt')).toHaveCount(0)
  await expect(win(page).getByRole('listbox')).toBeFocused()
  await keyboard.press('Control+z')
  await expect(file('Plan.txt')).toBeVisible()
  // Editor: write and save
  await keyboard.press('Home')
  await keyboard.press('Enter')
  await expect(win(page).locator('textarea')).toBeFocused()
  await expect(win(page).locator('footer')).toContainText('Version 1')
  await keyboard.type('Zeile eins')
  await keyboard.press('Control+s')
  await expect(win(page).locator('footer')).toContainText('Version 2')
  // Switch the window and close both
  await keyboard.press('Alt+F4')
  await expect(page.locator('.window')).toHaveCount(1)
  await expect(win(page).getByRole('listbox')).toBeFocused()
  await keyboard.press('Home')
  await keyboard.press('Enter')
  await expect(win(page).locator('textarea')).toHaveValue('Zeile eins')
  await keyboard.press('Control+Escape')
  await keyboard.press('Escape')
  await expect(win(page).locator('textarea')).toBeFocused()
  // Tab goes on into the window behind, which comes to the front for it
  await tabTo('Aktualisieren')
  await expect(win(page)).toHaveAttribute('aria-label', 'Dokumente')
  await keyboard.press('Alt+q')
  await expect(page.getByRole('region', { name: 'Aktive Anwendungen' })).toBeFocused()
  await tabTo(/Editor/)
  await keyboard.press('Enter')
  await expect(win(page)).toHaveAttribute('aria-label', /Editor/)
  await tabTo('Speichern')
  await keyboard.press('Alt+q')
  await expect(page.getByRole('region', { name: 'Aktive Anwendungen' })).toBeFocused()
  await expect(page.getByRole('region', { name: 'Aktive Anwendungen' })).toBeFocused()
  await tabTo('Dokumente')
  await keyboard.press('Enter')
  await expect(win(page).getByRole('listbox', { name: 'Dokumente' })).toBeVisible()
  await expect(win(page).locator(':focus')).toHaveCount(1)
  // Also when the window is in front already
  await keyboard.press('Alt+q')
  await expect(page.getByRole('region', { name: 'Aktive Anwendungen' })).toBeFocused()
  await tabTo('Dokumente')
  await keyboard.press('Enter')
  await expect(win(page).locator(':focus')).toHaveCount(1)
  await tabTo('Schließen', 'Shift+Tab')
  await keyboard.press('Enter')
  await expect(page.locator('.window')).toHaveCount(1)
  await expect(win(page)).toHaveAttribute('aria-label', /Editor/)
  // App Store: install
  await launch('app store')
  await tabTo(/Notizen/)
  await tabTo('Installieren')
  await keyboard.press('Enter')
  await expect(page.locator('dialog')).toContainText('Notizen')
  await keyboard.press('Enter')
  await expect(page.locator('.storeitem').filter({ hasText: 'Notizen' }).getByText('Öffnen')).toBeVisible()
  await expect(page.locator('dialog')).toHaveCount(0)
  // The same button goes on, with the keyboard
  await expect(win(page).locator('button:focus')).toHaveText('Öffnen')
})

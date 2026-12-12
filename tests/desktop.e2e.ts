import { test, expect, type Page } from '@playwright/test'
import { existsSync } from 'node:fs'
async function boot(page: Page) {
  await page.goto('/')
  await expect(page.locator('.bar')).toBeVisible()
}
async function launch(page: Page, name: string) {
  await page.locator('.bar').getByRole('button', { name, exact: true }).click()
}
async function install(page: Page, name: string) {
  await launch(page, 'App Store')
  const item = page.locator('.storeitem').filter({ hasText: name }).first()
  await item.getByText('Installieren', { exact: true }).click()
  await page.getByRole('dialog').getByText('Installieren', { exact: true }).click()
  await item.getByText('Öffnen', { exact: true }).click()
}
test('Fenster, Andocken, Einstellungen und gesetzter Hintergrund', async ({ page }) => {
  await boot(page)
  await launch(page, 'Explorer')
  const win = page.locator('.window.active')
  await expect(win).toContainText('Geräte und Laufwerke')
  await win.getByLabel('Maximieren').click()
  await expect(win).toHaveClass(/max/)
  await win.getByLabel('Wiederherstellen').click()
  await page.waitForTimeout(200)
  const box = (await win.boundingBox())!
  await page.mouse.move(box.x + 100, box.y + 20)
  await page.mouse.down()
  await page.mouse.move(3, 300, { steps: 8 })
  await page.mouse.up()
  await expect(win).toHaveCSS('left', '0px')
  await win.getByLabel('Minimieren').click()
  await launch(page, 'Einstellungen')
  await win.getByRole('combobox').first().selectOption('dark')
  await win.getByTitle('mint').click()
  await expect(page.locator('main')).toHaveClass(/dark/)
  await expect(page.locator('main')).toHaveCSS('background-image', /linear-gradient/)
  await page.reload()
  await expect(page.locator('main')).toHaveClass(/dark/)
  await expect(page.locator('main')).toHaveCSS('background-image', /linear-gradient/)
})
test('Store-App speichert, übersteht Fokuswechsel und lässt sich beenden', async ({ page }) => {
  await boot(page)
  await install(page, 'Notizen')
  const notes = page.frameLocator('iframe[title="Notizen"]')
  await notes.getByRole('textbox').fill('Text im isolierten Fenster')
  await launch(page, 'Explorer')
  await launch(page, 'Notizen')
  await expect(notes.getByRole('textbox')).toHaveValue('Text im isolierten Fenster')
  await notes.getByText('Speichern', { exact: true }).click()
  await page.locator('dialog').getByText('Speichern', { exact: true }).click()
  await expect(notes.locator('footer')).toHaveText('Notiz.txt')
  await launch(page, 'Task-Manager')
  await page.locator('.card').filter({ hasText: 'Notizen' }).getByText('Beenden', { exact: true }).click()
  await expect(page.locator('iframe')).toHaveCount(0)
  await launch(page, 'Explorer')
  await page.locator('.window.active aside').getByText('Dokumente').click()
  await page.getByText('Notiz.txt', { exact: true }).dblclick()
  await expect(page.locator('textarea')).toHaveValue('Text im isolierten Fenster')
})
test('Zwei angemeldete Geräte synchronisieren Dokumente und Installation', async ({ browser }) => {
  const u = 'Tester' + Date.now(),
    password = crypto.randomUUID()
  const a = await browser.newPage(),
    b = await browser.newPage()
  for (const [i, page] of [a, b].entries()) {
    await page.addInitScript(() => localStorage.setItem('signedOut', '1'))
    await page.goto('/')
    if (!i) await page.getByText('Neues Konto erstellen').click()
    await page.getByLabel('Benutzername').fill(u)
    await page.getByLabel('Passwort').fill(password)
    await page.getByText(i ? 'Anmelden' : 'Konto erstellen', { exact: true }).click()
    await expect(page.locator('.bar')).toBeVisible()
  }
  await launch(b, 'Explorer')
  await b.locator('aside').getByText('Dokumente').click()
  await launch(a, 'Editor')
  await a.locator('textarea').fill('Gerät A')
  await a.getByText('Speichern', { exact: true }).click()
  await a.locator('dialog').getByText('Speichern', { exact: true }).click()
  await expect(b.getByText('Dokument.txt', { exact: true })).toBeVisible()
  await install(a, 'Notizen')
  await b.locator('.bar [title=Start]').click()
  await expect(b.locator('.appgrid').getByText('Notizen')).toBeVisible()
  await a.close()
  await b.close()
})
test('WebKit im isolierten Browserfenster', async ({ page }) => {
  test.skip(
    !existsSync('.vendor/browser/engine/engine.wasm') || process.env.TEST_LITE !== '1',
    'Engine und Internetzugriff erforderlich',
  )
  await boot(page)
  await install(page, 'Browser Lite')
  const frame = page.frameLocator('iframe[title="Browser Lite"]')
  await expect(frame.locator('canvas').first()).toBeVisible({ timeout: 25000 })
  await expect(frame.locator('nav')).toContainText('Example Domain', { timeout: 30000 })
  expect(
    await page
      .frames()
      .find((f) => f.url().startsWith('http://localhost:5415'))!
      .evaluate(() => crossOriginIsolated),
  ).toBe(true)
})

test('Desktop-Upload, ZIP und Papierkorb erhalten den Dateiinhalt', async ({ page }) => {
  await boot(page)
  const background = page.locator('.work')
  await background.click({ button: 'right', position: { x: 300, y: 200 } })
  const chooser = page.waitForEvent('filechooser')
  await page.getByText('Dateien hochladen', { exact: true }).click()
  await (
    await chooser
  ).setFiles({ name: 'Beispiel.txt', mimeType: 'text/plain', buffer: Buffer.from('BrowserOS') })
  const original = page.locator('.shortcut').filter({ hasText: 'Beispiel.txt' })
  await original.click({ button: 'right' })
  await page.getByText('Als ZIP komprimieren').click()
  await page.getByText('Archiv.zip', { exact: true }).dblclick()
  await page.getByText('Alle extrahieren').click()
  await page.locator('.window.active .files').getByText('Beispiel.txt').dblclick()
  await expect(page.locator('textarea')).toHaveValue('BrowserOS')
  await original.click({ button: 'right' })
  await page.getByText('Löschen', { exact: true }).click()
  await expect(original).toHaveCount(0)
  await page.locator('.shortcut').getByText('Papierkorb').dblclick()
  await page.locator('.window.active .files').getByText('Beispiel.txt').click()
  await page.locator('.window.active').getByText('Wiederherstellen', { exact: true }).click()
  await expect(original).toHaveCount(1)
})

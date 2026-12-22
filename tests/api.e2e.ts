import { test, expect, type Browser, type Page } from '@playwright/test'
async function open(browser: Browser, name: string, password: string, create: boolean) {
  const page = await browser.newPage()
  await page.addInitScript(() => localStorage.setItem('signedOut', '1'))
  await page.goto('/')
  if (create) await page.getByText('Neues Konto erstellen').click()
  await page.getByLabel('Benutzername').fill(name)
  await page.getByLabel('Passwort').fill(password)
  await page.getByText(create ? 'Konto erstellen' : 'Anmelden', { exact: true }).click()
  await expect(page.locator('.bar')).toBeVisible()
  return page
}
/** Switches the design through the same API the settings use. */
const theme = (page: Page, value: string) =>
  page.evaluate(async (theme) => {
    const r = await fetch('/api/v1/action', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-browseros': '1',
        'x-request-id': crypto.randomUUID(),
      },
      body: JSON.stringify({ type: 'settings', patch: { theme } }),
    })
    if (!r.ok) throw Error(await r.text())
  }, value)
test('Zweiter Aufruf lädt keine Dateien der Anwendung erneut', async ({
  page: fresh,
  browserName,
  playwright,
  baseURL,
}) => {
  // Without a profile WebKit has no cache on disk, and COOP gives every visit a new process with an empty memory
  const kept = browserName === 'webkit' && (await playwright.webkit.launchPersistentContext('', { baseURL })),
    page = kept ? await kept.newPage() : fresh
  await page.goto('/')
  await expect(page.locator('.bar')).toBeVisible()
  const assets = () =>
    page.evaluate(() =>
      (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
        .filter((r) => r.name.includes('/assets/') && r.responseEnd)
        .map((r): [string, number] => [r.name, r.transferSize]),
    )
  const first = new Set((await assets()).map(([name]) => name))
  await page.goto('about:blank')
  await page.goto('/')
  await expect(page.locator('.bar')).toBeVisible()
  // Apps are fetched when nothing else happens: the first visit may have ended before some of them
  const again = (await assets()).filter(([name]) => first.has(name))
  expect(again.length).toBeGreaterThan(0)
  // WebKit counts 300 bytes for the headers of an answer from the cache
  expect(again.filter(([, size]) => size > 300)).toEqual([])
  if (kept) await kept.close()
})
test('Änderungen erreichen das zweite Gerät auch ohne Ereignisstrom', async ({ browser }) => {
  const name = 'Strom' + Date.now(),
    password = crypto.randomUUID()
  const a = await open(browser, name, password, true),
    b = await browser.newContext()
  // Like a proxy that never passes the stream on.
  await b.route('**/api/v1/events', () => {})
  const page = await b.newPage()
  await page.addInitScript(() => localStorage.setItem('signedOut', '1'))
  await page.goto('/')
  await page.getByLabel('Benutzername').fill(name)
  await page.getByLabel('Passwort').fill(password)
  await page.getByText('Anmelden', { exact: true }).click()
  await expect(page.locator('main')).not.toHaveClass(/dark/)
  await page.waitForRequest(/state\?.*since=.*wait=25/, { timeout: 30000 })
  // Sooner than the 25 seconds after which the server answers in any case
  await theme(a, 'dark')
  await expect(page.locator('main')).toHaveClass(/dark/)
  await theme(a, 'light')
  await expect(page.locator('main')).not.toHaveClass(/dark/)
  await a.close()
  await b.close()
})
test('Meldet sich in einem anderen Tab jemand an, zeigt dieser Tab nicht länger das alte Konto', async ({
  browser,
}) => {
  const context = await browser.newContext(),
    password = crypto.randomUUID(),
    names = ['Anna', 'Bert'].map((n) => n + Date.now())
  const tabs = await Promise.all(
    names.map(async () => {
      const page = await context.newPage()
      await page.addInitScript(() => localStorage.setItem('signedOut', '1'))
      await page.goto('/')
      await page.getByText('Neues Konto erstellen').click()
      return page
    }),
  )
  for (const [i, page] of tabs.entries()) {
    await page.getByLabel('Benutzername').fill(names[i])
    await page.getByLabel('Passwort').fill(password)
    await page.getByText('Konto erstellen', { exact: true }).click()
    await expect(page.locator('.bar')).toBeVisible()
  }
  const [first] = tabs,
    open = () => first.locator('.bar').getByRole('button', { name: 'Einstellungen', exact: true })
  await expect(async () => {
    if (!(await first.locator('.window').count())) await open().click()
    await expect(first.locator('.window')).toContainText(names[1], { timeout: 1000 })
  }).toPass({ timeout: 30000 })
  await context.close()
})

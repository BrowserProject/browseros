import { test, expect, chromium, firefox, webkit, type Page } from '@playwright/test'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import sharp from 'sharp'
const port = Number(process.env.E2E_PORT || 5413)
const browserOrigin = 'http://localhost:' + (port + 2)
const installed = existsSync('.vendor/browser/release')
const engine = installed && process.env.TEST_LITE === '1'
async function boot(page: Page) {
  await page.goto('/')
  await expect(page.locator('.bar')).toBeVisible()
}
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
async function start(page: Page, name = 'Browser Lite') {
  await page.locator('.bar [title=Start]').click()
  await page.locator('.appgrid').getByText(name).click()
}
/** A desktop with Browser Lite installed and open. */
async function lite(page: Page) {
  await boot(page)
  await action(page, { type: 'install', id: 'browser', hash: 'system' })
  await start(page)
  return page.frameLocator('iframe[title="Browser Lite"]')
}
type Lite = Awaited<ReturnType<typeof lite>>
async function go(f: Lite, url: string) {
  await f.locator('#address').fill(url)
  await f.locator('#address').press('Enter')
}
/** A page of its own without a server. Its title tells what happened in it. */
const html = (body: string) =>
  'data:text/html,' + encodeURIComponent('<!doctype html><title>bereit</title>' + body)
async function close(page: Page) {
  await page.locator('.window.active .close').first().click()
  await expect(page.locator('.window iframe')).toHaveCount(0)
}
const front = (f: Lite) => f.locator('.tab[aria-selected=true] > span')
const frame = (page: Page) => page.frames().find((f) => f.url().startsWith(browserOrigin))!
const state = (page: Page) => page.evaluate(async () => (await fetch('/api/v1/state')).json())

test.describe('Browser Lite ohne Engine', () => {
  test.skip(!installed, 'npm run browser-lite')
  test('Alte Browser und fehlende Isolation bekommen eine Erklärung', async ({ browser }) => {
    for (const [script, text] of [
      ['delete window.SharedArrayBuffer', 'SharedArrayBuffer'],
      ['delete window.WebAssembly', 'aktuelle Version'],
      ["Object.defineProperty(navigator, 'deviceMemory', { value: 1 })", 'Arbeitsspeicher'],
      [
        "Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1' })",
        'iOS',
      ],
    ]) {
      const page = await browser.newPage()
      await page.addInitScript(script)
      await page.goto(browserOrigin)
      await expect(page.locator('#message')).toContainText(text)
      await page.close()
    }
  })
  test('Ein Browserfenster, das nicht lädt, lässt sich neu laden', async ({ page }) => {
    test.setTimeout(70000)
    await page.route(browserOrigin + '/', (r) => r.abort())
    await lite(page)
    await expect(page.locator('.window [role=alert]')).toContainText('lädt nicht', { timeout: 30000 })
    await page.unroute(browserOrigin + '/')
    await page.locator('.window').getByText('Neu laden').click()
    await expect(page.frameLocator('iframe[title="Browser Lite"]').locator('#address')).toBeVisible()
  })
  for (const engine of [chromium, firefox, webkit])
    test('Keine Taste geht auf dem Weg in das Adressfeld verloren: ' + engine.name(), async ({ baseURL }) => {
      test.skip(!existsSync(engine.executablePath()), engine.name() + ' nicht installiert')
      test.setTimeout(90000)
      const browser = await engine.launch()
      const page = await browser.newPage({ baseURL })
      // Slow enough that all of it is typed before there is a field
      await page.route('**/main.js', async (r) => {
        await new Promise((done) => setTimeout(done, 1500))
        await r.continue()
      })
      const f = await lite(page)
      await expect(page.locator('.window.active')).toBeVisible()
      await page.keyboard.type('de.wikipedix')
      await page.keyboard.press('Backspace')
      await expect(f.locator('#address')).toHaveValue('de.wikipedi', { timeout: 20000 })
      await page.keyboard.type('a.org')
      await expect(f.locator('#address')).toHaveValue('de.wikipedia.org')
      await page.unroute('**/main.js')
      // Back from another window, in the middle of the address
      await page.locator('.bar').getByRole('button', { name: 'Explorer', exact: true }).click()
      await expect(page.locator('.window.active')).toContainText('Geräte und Laufwerke')
      await page.locator('.bar').getByRole('button', { name: 'Browser Lite', exact: true }).click()
      await page.keyboard.type('/wiki')
      await expect(f.locator('#address')).toHaveValue('de.wikipedia.org/wiki')
      // Firefox with a running engine takes up to seven seconds for it on a busy machine. Nothing here depends on it.
      void browser.close().catch(() => {})
    })
  test('Tasten vom Desktop, vor den Skripten und danach kommen in ihrer Reihenfolge an', async ({ page }) => {
    let answer = () => {}
    const held = new Promise<void>((done) => (answer = done))
    await page.route('**/main.js', async (r) => {
      await held
      await r.continue()
    })
    await boot(page)
    await action(page, { type: 'install', id: 'browser', hash: 'system' })
    await start(page)
    const f = page.frameLocator('iframe[title="Browser Lite"]'),
      field = f.locator('#address')
    await expect(field).toBeVisible()
    // The frame gets nothing before its scripts are there
    await page.keyboard.type('de.')
    await field.click()
    await page.keyboard.type('wiki')
    await field.evaluate((el: HTMLElement) => el.blur())
    await page.keyboard.type('pedia')
    // Also with the field in front again: what waits comes first
    await field.focus()
    await page.keyboard.type('.orx')
    await page.keyboard.press('Backspace')
    await page.keyboard.type('g')
    answer()
    await expect(field).toHaveValue('de.wikipedia.org', { timeout: 20000 })
    await page.keyboard.type('/wiki')
    await expect(field).toHaveValue('de.wikipedia.org/wiki')
  })
  test('Tasten im Browser warten auf die, die der Desktop noch hat', async ({ page }) => {
    // The desktop is late with the first key
    await page.addInitScript(() => {
      if (parent === window) return
      addEventListener('message', (e) => {
        if (e.data?.type !== 'keys' || e.data.late || !Reflect.get(window, 'slow')) return
        e.stopImmediatePropagation()
        const { source, origin } = e,
          data = { type: 'keys', late: true, list: [{ key: 'a', code: 'KeyA', keyCode: 65 }] }
        setTimeout(() => dispatchEvent(new MessageEvent('message', { source, origin, data })), 300)
      })
    })
    const f = await lite(page),
      field = f.locator('#address')
    await expect(f.locator('#start')).toBeVisible()
    await field.focus()
    await expect(field).toBeFocused()
    await page.waitForTimeout(200)
    await field.evaluate(() => {
      Reflect.set(window, 'slow', true)
      dispatchEvent(new Event('focus'))
    })
    await page.keyboard.type('bc')
    await expect(field).toHaveValue('abc')
    await page.keyboard.type('d')
    await expect(field).toHaveValue('abcd')
  })
  test('Fehlt eine Datei, lädt der Browser einmal selbst neu und bietet es dann an', async ({ page }) => {
    let broken = false
    await page.route('**/tabs.js', (r) =>
      broken || !r.request().frame().url().endsWith('?neu') ? r.abort() : r.continue(),
    )
    const f = await lite(page)
    await expect(f.locator('#start')).toBeVisible({ timeout: 20000 })
    await expect(f.locator('#message')).toBeHidden()
    broken = true
    await page.reload()
    await expect(f.locator('#message')).toContainText('nicht geladen', { timeout: 20000 })
    broken = false
    await f.getByText('Erneut versuchen').click()
    await expect(f.locator('#start')).toBeVisible({ timeout: 20000 })
    await expect(f.locator('#message')).toBeHidden()
  })
  test('Safari: das Adressfeld sieht schon vor der ersten Taste benutzt aus', async ({ baseURL }) => {
    test.skip(!existsSync(webkit.executablePath()), 'webkit nicht installiert')
    const browser = await webkit.launch()
    const page = await browser.newPage({ baseURL })
    const f = await lite(page),
      ring = () => f.locator('#toolbar form').evaluate((el) => getComputedStyle(el).boxShadow)
    // It often does not let the field take the focus
    await expect.poll(ring).toContain('0px 2px inset')
    await page.keyboard.type('abc')
    await expect(f.locator('#address')).toHaveValue('abc')
    expect(await ring()).toContain('0px 2px inset')
    await page.locator('.bar').getByRole('button', { name: 'Explorer', exact: true }).click()
    await expect.poll(ring).toContain('0px 1px inset')
    await browser.close()
  })
  test('Ein Tipp in das Adressfeld wählt die ganze Adresse, auch wenn die Marke spät kommt', async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({
      baseURL,
      hasTouch: true,
      isMobile: true,
      viewport: { width: 393, height: 695 },
    })
    const page = await context.newPage()
    const f = await lite(page),
      field = f.locator('#address')
    await expect(f.locator('#start')).toBeVisible()
    await go(f, 'example.com/seite')
    await expect(field).toHaveValue('example.com/seite')
    await field.tap()
    const marked = () => field.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])
    // As iOS and some Android keyboards do
    await field.evaluate((el: HTMLInputElement) => setTimeout(() => el.setSelectionRange(4, 4), 400))
    await page.waitForTimeout(600)
    const length = (await field.inputValue()).length
    expect(await marked()).toEqual([0, length])
    // The keyboard moves the caret to the end just before the first letter
    await field.evaluate((el: HTMLInputElement) => {
      el.addEventListener('keydown', () => el.setSelectionRange(el.value.length, el.value.length), {
        once: true,
      })
    })
    await field.pressSequentially('neu')
    await expect(field).toHaveValue('neu')
    await go(f, 'example.com/seite')
    await field.tap()
    // The second tap puts the caret where the finger is
    await expect
      .poll(async () => {
        await field.tap()
        return (await marked())[0]
      })
      .toBeGreaterThan(0)
    await context.close()
  })
})

test.describe('Browser Lite mit Engine', () => {
  test.skip(!engine, 'TEST_LITE=1 und Engine erforderlich')
  test.setTimeout(120000)
  test('Adresse vor dem Start der Engine, Suche, Fehlerseite und Verlauf', async ({ page }) => {
    const f = await lite(page)
    await go(f, 'example.com')
    await expect(front(f)).toHaveText('Example Domain', { timeout: 60000 })
    await expect(f.locator('#address')).toHaveValue('example.com')
    await expect(page.locator('.window.active header')).toContainText('Example Domain')
    await go(f, 'gibt-es-nicht.example.com')
    await expect(f.locator('#site')).toHaveAttribute('data-shown', 'warning', { timeout: 20000 })
    await expect(front(f)).toContainText('gibt-es-nicht', { timeout: 20000 })
    await f.locator('#back').click()
    await expect(front(f)).toHaveText('Example Domain', { timeout: 20000 })
    await f.locator('#back').click()
    await expect(f.locator('#start')).toBeVisible()
    await f.locator('#forward').click()
    await expect(f.locator('#start')).toBeHidden()
    await go(f, 'zwei wörter')
    await expect(f.locator('#address')).toHaveValue(/bing\.com\/search\?q=zwei/)
  })
  test('Tabs kommen nach dem Schließen des Fensters zurück, Lesezeichen lassen sich entfernen', async ({
    page,
  }) => {
    const f = await lite(page)
    await go(f, 'example.com')
    await expect(front(f)).toHaveText('Example Domain', { timeout: 60000 })
    await f.locator('#star').click()
    await expect.poll(async () => (await state(page)).settings.bookmarks).toEqual(['https://example.com/'])
    await f.locator('#add').click()
    await expect(f.locator('.tab')).toHaveCount(2)
    await f.locator('#tiles button').click({ button: 'right' })
    await f.getByText('Lesezeichen entfernen').click()
    await expect.poll(async () => (await state(page)).settings.bookmarks).toEqual([])
    await go(f, 'www.iana.org/help/example-domains')
    await expect(front(f)).toHaveText('Example Domains', { timeout: 40000 })
    await page.waitForTimeout(600)
    await close(page)
    await start(page)
    await expect(f.locator('.tab')).toHaveCount(2)
    await expect(f.locator('.tab').first()).toContainText('Example Domain')
    await expect(front(f)).toHaveText('Example Domains', { timeout: 60000 })
  })
  test('Dialoge, Auswahllisten, Dateien und Downloads', async ({ page }) => {
    const f = await lite(page)
    const pages = f.locator('#pages')
    await go(
      f,
      html(`<style>*{margin:0}body>*{position:absolute;left:0;width:300px;height:60px;font-size:20px}</style>
<button style="top:0" onclick="document.title=confirm('Frage')?'ja':'nein'">A</button>
<select style="top:80px" onchange="document.title=this.value"><option>eins<option>zwei</select>
<input type="file" style="top:160px" onchange="this.files[0].text().then(t=>document.title=this.files[0].name+':'+t)">
<button style="top:240px" onclick="const a=document.createElement('a');a.href=window.URL.createObjectURL(new Blob(['Inhalt']));a.download='seite.txt';a.click()">D</button>
<button style="top:320px" onclick="open('data:text/html,<title>Fenster</title>')">O</button>`),
    )
    await expect(front(f)).toHaveText('bereit', { timeout: 60000 })
    const click = (y: number) => pages.click({ position: { x: 100, y } })
    await click(30)
    await expect(f.locator('.bl-page-dialog')).toContainText('Frage')
    await f.locator('.bl-page-dialog .bl-ok').click()
    await expect(front(f)).toHaveText('ja')
    await click(110)
    // The engine asks for the list again while the button is down
    await f.locator('.bl-select-popup').getByText('zwei').click({ delay: 150 })
    await expect(front(f)).toHaveText('zwei')
    await click(270)
    await expect(f.locator('#toast')).toContainText('seite.txt ist in Downloads')
    const saved = (await state(page)).items.find((i: { name: string }) => i.name === 'seite.txt')
    expect(saved.parent).toBe('downloads')
    await click(190)
    await f.getByText('Aus BrowserOS').click()
    await page.locator('dialog').getByText('Hochladen', { exact: true }).click()
    await expect(front(f)).toHaveText('seite.txt:Inhalt')
    await click(190)
    const chooser = page.waitForEvent('filechooser')
    await f.getByText('Von diesem Gerät').click()
    await (await chooser).setFiles({ name: 'gerät.txt', mimeType: 'text/plain', buffer: Buffer.from('x') })
    await expect(front(f)).toHaveText('gerät.txt:x')
  })
  test('Suche auf der Seite, Zoom, Kontextmenü und Farbschema', async ({ page }) => {
    const f = await lite(page)
    await go(
      f,
      html(
        `<body style="font-size:30px">Haus Haus Garten<script>const m=matchMedia('(prefers-color-scheme:dark)'),t=()=>document.title=m.matches?'dunkel':'hell';t();m.onchange=t</script>`,
      ),
    )
    await expect(front(f)).toHaveText('hell', { timeout: 60000 })
    await f.locator('#pages').click({ position: { x: 200, y: 200 } })
    await page.keyboard.press('Control+f')
    await f.locator('#find input').fill('Haus')
    await expect(f.locator('#find span')).toHaveText('1 von 2')
    await page.keyboard.press('Enter')
    await expect(f.locator('#find span')).toHaveText('2 von 2')
    await page.keyboard.press('Escape')
    await expect(f.locator('#find')).toBeHidden()
    await f.locator('#menu').click()
    await f.getByText('Vergrößern').click()
    await f.locator('#menu').click()
    await expect(f.getByText('Zoom zurücksetzen (110 %)')).toBeVisible()
    await page.keyboard.press('Escape')
    await f.locator('#pages').click({ button: 'right', position: { x: 300, y: 300 } })
    await expect(f.locator('.bl-context-menu')).toContainText('Seitenquelltext anzeigen')
    await page.keyboard.press('Escape')
    await action(page, { type: 'settings', patch: { theme: 'dark' } })
    await expect(front(f)).toHaveText('dunkel')
    await expect(f.locator('html')).toHaveAttribute('data-theme', 'dark')
  })
  test('Nach einem Absturz kommen die Tabs zurück', async ({ page }) => {
    const f = await lite(page)
    await go(f, 'example.com')
    await expect(front(f)).toHaveText('Example Domain', { timeout: 60000 })
    await frame(page).evaluate(() => {
      const filename = document.querySelector<HTMLScriptElement>('script[src*="engine.js"]')!.src
      const error = new WebAssembly.RuntimeError('unreachable')
      error.stack = 'Error at ' + filename
      window.dispatchEvent(new ErrorEvent('error', { filename, error, message: error.message }))
    })
    // Until the engine runs again there is something to read
    await expect(f.locator('#message')).toContainText('startet neu')
    await expect(f.locator('#message')).toBeHidden({ timeout: 60000 })
    await expect(front(f)).toHaveText('Example Domain', { timeout: 30000 })
    await expect(f.locator('#pages canvas').first()).toBeVisible({ timeout: 30000 })
  })
  /** What the desktop does without a window: the frame of packages/runtime/lite.ts. */
  const helper = (page: Page, path: string) =>
    page.evaluate(
      ([origin, path]) =>
        new Promise<string>((resolve) => {
          const frame = document.createElement('iframe')
          frame.hidden = true
          frame.src = origin + path
          window.addEventListener('message', (e) => {
            if (e.source !== frame.contentWindow) return
            if (e.data.type === 'ready') return frame.contentWindow!.postMessage({ type: 'clear' }, origin)
            frame.remove()
            resolve(e.data.type)
          })
          document.body.append(frame)
        }),
      [browserOrigin, path],
    )
  test('Vorab geladen startet der Browser ohne Download, die Abmeldung löscht seine Daten', async ({
    playwright,
    browserName,
    baseURL,
  }, info) => {
    // A private window keeps no file of this size
    const context = await playwright[browserName].launchPersistentContext(info.outputPath('profil'), {
      baseURL,
      channel: browserName === 'chromium' ? 'chromium' : undefined,
    })
    const page = await context.newPage()
    await boot(page)
    expect(await helper(page, '/preload')).toBe('preloaded')
    const f = await lite(page)
    await go(f, html(''))
    await expect(front(f)).toHaveText('bereit', { timeout: 60000 })
    const loaded = await frame(page).evaluate(() =>
      performance
        .getEntriesByType('resource')
        .filter((e) => /\/engine\.(js|wasm|data)$/.test(e.name))
        .map((e) => (e as PerformanceResourceTiming).transferSize),
    )
    expect(loaded.length).toBeGreaterThan(2)
    expect(loaded.every((size) => !size)).toBe(true)
    const names = () =>
      frame(page).evaluate(async () => {
        const root = (await navigator.storage.getDirectory()) as unknown as { keys(): AsyncIterable<string> }
        const names: string[] = []
        for await (const name of root.keys()) names.push(name)
        return names.length + Object.keys(localStorage).filter((k) => k.startsWith('lite:')).length
      })
    expect(await names()).toBeGreaterThan(0)
    await close(page)
    // Also the engine that waits for the next window lets go
    expect(await helper(page, '/clear')).toBe('cleared')
    await expect(page.locator('iframe')).toHaveCount(0)
    await start(page)
    await f.locator('#start').waitFor()
    await expect(f.locator('.tab')).toHaveText('Neuer Tab')
    await context.close()
  })
  test('Die Engine überlebt ihr Fenster und dient dem nächsten', async ({ page }) => {
    const f = await lite(page)
    await go(f, html('<script>setInterval(() => document.title += "x", 100)</script>'))
    await expect(front(f)).toContainText('bereitx', { timeout: 60000 })
    await frame(page).evaluate(() => Object.assign(window, { mark: 1 }))
    await close(page)
    await expect(page.locator('#lite iframe')).toHaveCount(1)
    expect(await frame(page).evaluate(() => document.querySelectorAll('#pages canvas, .tab').length)).toBe(0)
    await start(page)
    await expect(page.locator('.window iframe')).toHaveCount(1)
    expect(await frame(page).evaluate(() => (window as unknown as { mark: number }).mark)).toBe(1)
    // In Firefox the engine loads only a few data: addresses in a row
    await go(f, 'example.com')
    await expect(front(f)).toHaveText('Example Domain', { timeout: 20000 })
    await expect(f.locator('#pages canvas')).toBeVisible()
    // The second window runs without the saved data and is of no use to the next one
    await start(page)
    await expect(page.locator('.window iframe')).toHaveCount(2)
    const second = page.locator('.window.active').frameLocator('iframe')
    await expect(second.locator('#toast')).toContainText('Ein weiteres Browserfenster', { timeout: 2000 })
    await page.locator('.window.active .close').first().click()
    await expect(page.locator('.window iframe')).toHaveCount(1)
    await expect(page.locator('#lite iframe')).toHaveCount(0)
  })
  test('Auf kleinen Geräten endet die Engine mit ihrem Fenster', async ({ page }) => {
    await page.addInitScript("Object.defineProperty(navigator, 'deviceMemory', { value: 2 })")
    const f = await lite(page)
    await go(f, html(''))
    await expect(front(f)).toHaveText('bereit', { timeout: 60000 })
    await close(page)
    await expect(page.locator('iframe')).toHaveCount(0)
    await expect.poll(() => page.workers().length).toBe(0)
  })
  test('Eine wartende Engine überlässt die Daten einem anderen Tab', async ({ page, context }) => {
    const f = await lite(page)
    await go(f, html(''))
    await expect(front(f)).toHaveText('bereit', { timeout: 60000 })
    await close(page)
    await expect(page.locator('#lite iframe')).toHaveCount(1)
    // The desktop remembers a moment later that no window is open
    await page.waitForTimeout(500)
    const other = await context.newPage()
    await boot(other)
    await start(other)
    const g = other.frameLocator('iframe[title="Browser Lite"]')
    await go(g, html(''))
    await expect(front(g)).toHaveText('bereit', { timeout: 60000 })
    await expect(g.locator('#toast')).toBeHidden()
    await expect(page.locator('iframe')).toHaveCount(0)
  })
  test('Der Zeiger auf dem Symbol startet die Engine vor dem Klick', async ({ page }) => {
    const f = await lite(page)
    await f.locator('#start').waitFor()
    await close(page)
    await page.waitForTimeout(400)
    await page.reload()
    await expect(page.locator('.bar')).toBeVisible()
    await expect(page.locator('iframe')).toHaveCount(0)
    await page.locator('.bar [title=Start]').click()
    await page.locator('.appgrid').getByText('Browser Lite').hover()
    await expect(page.locator('#lite iframe')).toHaveCount(1)
    await page.waitForTimeout(500)
    await page.locator('.appgrid').getByText('Browser Lite').click()
    await expect(page.locator('.window iframe')).toHaveCount(1)
    await expect(page.locator('#lite iframe')).toHaveCount(0)
    await go(f, html(''))
    await expect(front(f)).toHaveText('bereit', { timeout: 60000 })
  })
  test('Das Aufwärmen läuft in Ruhe und übergibt seine Engine', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Nur dort hilft es')
    await boot(page)
    await action(page, { type: 'install', id: 'browser', hash: 'system' })
    const round = () =>
      page
        .locator('#lite iframe')
        .count()
        .then((n) =>
          n
            ? (frame(page)?.evaluate(() => Number(localStorage.getItem('warming')?.split('\n')[1] || 0)) ?? 0)
            : 0,
        )
    await expect.poll(round, { timeout: 90000 }).toBeGreaterThan(0)
    await start(page)
    await expect(page.locator('.window iframe')).toHaveCount(1)
    const f = page.frameLocator('iframe[title="Browser Lite"]')
    await go(f, html(''))
    await expect(front(f)).toHaveText('bereit', { timeout: 5000 })
    await expect(f.locator('#pages canvas')).toHaveCount(1)
  })
  test('Ein beschäftigter Browser hält den Desktop nicht auf', async ({
    playwright,
    browserName,
    baseURL,
  }) => {
    test.skip(browserName !== 'chromium', 'Eigene Prozesse je Origin gibt es dort nicht auf Wunsch')
    const browser = await playwright.chromium.launch({ channel: 'chromium' })
    const page = await browser.newPage({ baseURL })
    const f = await lite(page)
    await f.locator('#start').waitFor()
    const busy = frame(page).evaluate(() => {
      const end = performance.now() + 2000
      while (performance.now() < end);
    })
    const took = await page.evaluate(async () => {
      const start = performance.now()
      for (let i = 0; i < 10; i++) await new Promise(requestAnimationFrame)
      return performance.now() - start
    })
    expect(took).toBeLessThan(1500)
    await busy
    await browser.close()
  })
  test('Eine Adresse, die vor den Skripten da ist, geht nicht verloren', async ({ page }) => {
    await page.route('**/main.js', async (r) => {
      await new Promise((done) => setTimeout(done, 1500))
      await r.continue()
    })
    const f = await lite(page)
    await go(f, html(''))
    await expect(front(f)).toHaveText('bereit', { timeout: 60000 })
  })
  test('Eine Seite, deren Adresse vor dem Start der Engine da war, bekommt die Tastatur', async ({
    page,
  }) => {
    const f = await lite(page)
    await go(f, html('<input autofocus oninput="document.title=this.value">'))
    await expect(front(f)).toHaveText('bereit', { timeout: 60000 })
    await page.keyboard.type('getippt')
    await expect(front(f)).toHaveText('getippt')
  })
  test('Nur wo jemand geschrieben hat, fragt der Desktop vor dem Schließen', async ({ page }) => {
    const f = await lite(page)
    await go(
      f,
      html(
        `<textarea autofocus style="width:300px;height:200px"></textarea><script>onbeforeunload=(e)=>e.preventDefault();onclick=()=>document.title='geklickt'</script>`,
      ),
    )
    await expect(front(f)).toHaveText('bereit', { timeout: 60000 })
    await f.locator('#pages').click({ position: { x: 100, y: 100 } })
    await expect(front(f)).toHaveText('geklickt')
    await expect(page.locator('.window.active header')).not.toContainText('●')
    await page.keyboard.type('Text')
    await expect(page.locator('.window.active header')).toContainText('●')
  })
  test('Nach dem Ruhezustand prüft der Browser seine Verbindung', async ({ page }) => {
    let asked = 0
    page.on('websocket', (ws) =>
      ws.on('framesent', ({ payload }) => {
        // CONNECT without a host: the question whether anybody is there
        if (payload instanceof Buffer && payload[0] === 1 && payload.length === 8) asked++
      }),
    )
    const f = await lite(page)
    await go(f, 'example.com')
    await expect(front(f)).toHaveText('Example Domain', { timeout: 60000 })
    expect(asked).toBe(0)
    await frame(page).evaluate(() => {
      const now = Date.now
      Date.now = () => now() + 600000
    })
    await expect.poll(() => asked, { timeout: 8000 }).toBeGreaterThan(0)
    await go(f, 'www.iana.org/help/example-domains')
    await expect(front(f)).toHaveText('Example Domains', { timeout: 20000 })
  })
  test('Ein Klick in den Browser holt sein Fenster nach vorn', async ({ page }) => {
    const f = await lite(page)
    await f.locator('#start').waitFor()
    await page.locator('.bar').getByRole('button', { name: 'Explorer', exact: true }).click()
    await expect(page.locator('.window.active')).toContainText('Geräte und Laufwerke')
    const box = (await page
      .locator('.window')
      .filter({ has: page.locator('iframe') })
      .boundingBox())!
    await page.mouse.click(box.x + 20, box.y + box.height - 12)
    await expect(page.locator('.window.active iframe')).toHaveCount(1)
    // Another window takes the focus back in the moment of the click: the desktop never lost it
    await page.locator('.bar').getByRole('button', { name: 'Explorer', exact: true }).click()
    await expect(page.locator('.window.active')).toContainText('Geräte und Laufwerke')
    await frame(page).evaluate(() => {
      document.hasFocus = () => true
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    })
    await expect(page.locator('.window.active iframe')).toHaveCount(1)
  })
  test('Ein Browserfenster, das noch lädt, nimmt dem Startmenü nicht die Tastatur', async ({ page }) => {
    const f = await lite(page)
    await page.locator('.bar [title=Start]').click()
    const search = page.getByPlaceholder('Apps und Dateien suchen')
    await search.fill('rech')
    await f.locator('#start').waitFor()
    await page.waitForTimeout(1500)
    await expect(search).toBeFocused()
    await expect(search).toHaveValue('rech')
    // Afterwards a click gives it to the browser
    await page.keyboard.press('Escape')
    await f.locator('#start').click({ position: { x: 20, y: 400 } })
    await page.keyboard.type('ex')
    await expect(f.locator('#address')).toHaveValue('ex')
  })
  test('Browserdaten gehören einem Konto und enden mit der Abmeldung', async ({ page }) => {
    const f = await lite(page)
    await go(f, 'example.com')
    await expect(front(f)).toHaveText('Example Domain', { timeout: 60000 })
    const stored = () =>
      frame(page).evaluate(async () => {
        const names: string[] = []
        for await (const name of (
          (await navigator.storage.getDirectory()) as unknown as { keys(): AsyncIterable<string> }
        ).keys())
          names.push(name)
        return { names, keys: Object.keys(localStorage).filter((k) => k.startsWith('lite:')) }
      })
    const { id } = await state(page)
    const own = id.replaceAll('-', '')
    await page.waitForTimeout(600)
    expect((await stored()).names).toEqual([own])
    expect((await stored()).keys).toContain('lite:' + own + ':tabs')
    // Another account in the same browser, without a sign-out in between
    await page.evaluate(() =>
      fetch('/api/v1/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-browseros': '1' },
        body: '{"type":"guest"}',
      }),
    )
    const next = await lite(page)
    await expect(next.locator('#start')).toBeVisible()
    await expect(next.locator('.tab')).toHaveCount(1)
    const other = (await state(page)).id.replaceAll('-', '')
    expect(other).not.toBe(own)
    await expect.poll(async () => (await stored()).names, { timeout: 40000 }).toEqual([other])
    expect((await stored()).keys.filter((k) => k.includes(own))).toEqual([])
  })
})

test.describe('Browser Lite in besonderen Browsern', () => {
  test.skip(!engine, 'TEST_LITE=1 und Engine erforderlich')
  test.setTimeout(120000)
  test('Ohne jeden Speicher startet der Browser trotzdem und sagt es', async ({ page }) => {
    // What browsers do with a frame of another website when they block its data
    await page.addInitScript(() => {
      if (parent === window) return
      const refuse = () => {
        throw new DOMException('The operation is insecure.', 'SecurityError')
      }
      for (const name of ['localStorage', 'sessionStorage', 'indexedDB', 'caches'])
        Object.defineProperty(window, name, { get: refuse })
      window.BroadcastChannel = refuse as never
      LockManager.prototype.query = LockManager.prototype.request = async () => refuse()
      StorageManager.prototype.getDirectory = async () => refuse()
      ServiceWorkerContainer.prototype.register = async () => refuse()
    })
    const f = await lite(page)
    await expect(f.locator('#toast')).toContainText('speichert hier keine Websitedaten', { timeout: 20000 })
    await go(f, html(''))
    await expect(front(f)).toHaveText('bereit', { timeout: 60000 })
    await expect(f.locator('#message')).toBeHidden()
    await close(page)
    await start(page)
    await expect(f.locator('#start')).toBeVisible()
  })
  // A frame of another website, with all its cookies blocked or, like Firefox does by default, kept apart
  for (const behaviour of [1, 5])
    test('Firefox: Browser Lite als fremde Website, cookieBehavior ' + behaviour, async ({}, info) => {
      test.skip(!existsSync(firefox.executablePath()), 'Firefox nicht installiert')
      const own = port + 100 + behaviour * 4,
        origin = 'http://localhost:' + own
      const server = spawn(process.execPath, ['apps/api/start.ts'], {
        env: {
          ...process.env,
          PORT: String(own),
          DATA_DIR: info.outputPath('daten'),
          MODE: 'dev',
          ORIGIN: origin,
          BROWSER_ORIGIN: 'http://127.0.0.1:' + (own + 2),
        },
      })
      const browser = await firefox.launch({
        firefoxUserPrefs: { 'network.cookie.cookieBehavior': behaviour },
      })
      try {
        await expect
          .poll(
            () =>
              fetch(origin + '/health').then(
                (r) => r.ok,
                () => false,
              ),
            { timeout: 20000 },
          )
          .toBe(true)
        const page = await browser.newPage({ baseURL: origin })
        await lite(page)
        // Playwright does not reach into this frame, but the desktop passes on the keys and shows the title
        await expect(async () => {
          await page.keyboard.type('example.com')
          await page.keyboard.press('Enter')
          await expect(page.locator('.window.active header')).toContainText('Example Domain', {
            timeout: 15000,
          })
        }).toPass({ timeout: 90000 })
      } finally {
        await browser.close()
        server.kill()
      }
    })
  test('Samsung Internet: Seiten für das Handy und keine Reste der vorigen Seite', async ({
    playwright,
    browserName,
    baseURL,
  }) => {
    test.skip(browserName !== 'chromium', 'Ein Abkömmling von Chromium')
    // Its pen makes it claim that the device can hover (primaryHoverType=2)
    const browser = await playwright.chromium.launch({
      args: [
        '--force-device-scale-factor=3',
        '--window-size=360,690',
        '--blink-settings=primaryPointerType=2,availablePointerTypes=2,primaryHoverType=2,availableHoverTypes=2',
      ],
    })
    const context = await browser.newContext({
      baseURL,
      viewport: null,
      userAgent:
        'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36',
    })
    // What the pictures of the device look like: a canvas the engine has emptied goes on showing its last frame
    await context.route('**/engine.js', async (r) => {
      const response = await r.fetch()
      await r.fulfill({
        response,
        body:
          'if(self.ImageBitmapRenderingContext){const P=ImageBitmapRenderingContext.prototype,f=P.transferFromImageBitmap;P.transferFromImageBitmap=function(b){if(!b||b.width!==1)f.call(this,b)}}\n' +
          (await response.text()),
      })
    })
    const page = await context.newPage()
    const f = await lite(page),
      title = f.locator('.tab > span')
    const show = async (body: string, name: string) => {
      await go(f, 'data:text/html,' + encodeURIComponent('<!doctype html><title>' + name + '</title>' + body))
      await expect(title).toHaveText(name, { timeout: 60000 })
    }
    await go(f, html('<script>document.title=navigator.userAgent</script>'))
    await expect(title).toContainText('Mobile', { timeout: 60000 })
    /** Pixels of the page that are not green. */
    const foreign = async () => {
      const box = (await page.locator('iframe').boundingBox())!
      const { data, info } = await sharp(await page.screenshot())
        .extract({
          left: Math.round(box.x * 3),
          top: Math.round(box.y * 3) + 200,
          width: Math.round(box.width * 3) - 60,
          height: Math.round(box.height * 3) - 240,
        })
        .raw()
        .toBuffer({ resolveWithObject: true })
      let count = 0
      for (let i = 0; i < data.length; i += info.channels)
        if (data[i] > 20 || Math.abs(data[i + 1] - 170) > 12) count++
      return count
    }
    for (const n of [1, 2, 3]) {
      await show(
        `<style>i{position:absolute;left:${n * 70}px;top:${n * 90}px;width:40px;height:40px;background:red;animation:a 1s linear infinite}@keyframes a{to{transform:rotate(1turn)}}b{position:absolute;left:${n * 60}px;top:${n * 70 + 80}px;width:50px;height:50px;background:blue;animation:o .8s infinite alternate}@keyframes o{to{opacity:.2}}</style><p>Text</p><i></i><b></b>`,
        'dreht ' + n,
      )
      await page.waitForTimeout(1200)
      await show('<style>html{background:#0a0}</style>', 'leer ' + n)
      await expect.poll(foreign, { timeout: 8000 }).toBe(0)
    }
    await browser.close()
  })
  test('Nach dem Neuladen hat jedes Fenster seine eigene Seite, im dunklen Design auch die Website', async ({
    page,
  }) => {
    const pages = { 'example.com': 'Example Domain', 'www.iana.org/help/example-domains': 'Example Domains' }
    await lite(page)
    await action(page, { type: 'settings', patch: { theme: 'dark' } })
    const windows = page.locator('.window'),
      titles = async () =>
        (await windows.evaluateAll((all) => all.map((w) => w.getAttribute('aria-label')))).sort()
    for (const [url, title] of Object.entries(pages)) {
      if (title === 'Example Domains') await start(page)
      const f = page.locator('.window.active').frameLocator('iframe')
      await expect(f.locator('#start')).toBeVisible()
      await go(f, url)
      await expect(front(f)).toHaveText(title, { timeout: 60000 })
    }
    const all = Object.values(pages).map((title) => title + ' – Browser Lite')
    await expect.poll(titles).toEqual(all)
    await page.waitForTimeout(800)
    await page.reload()
    await expect(windows).toHaveCount(2)
    await expect.poll(titles, { timeout: 60000 }).toEqual(all)
    const f = page.locator('.window.active').frameLocator('iframe')
    await go(
      f,
      html(
        `<script>document.title=matchMedia('(prefers-color-scheme:dark)').matches?'dunkel':'hell'</script>`,
      ),
    )
    await expect(front(f)).toHaveText('dunkel', { timeout: 60000 })
    // A later window goes on with the tabs of the last one
    await page.locator('.window.active .close').first().click()
    await page.locator('.window .close').first().click()
    await expect(windows).toHaveCount(0)
    await start(page)
    await expect.poll(titles, { timeout: 60000 }).toEqual([expect.stringMatching(/^Example Domain/)])
  })
  test('Nach einem Absturz startet der Browser einmal selbst, beim zweiten Mal fragt er', async ({
    page,
  }) => {
    const f = await lite(page)
    await go(f, html('<p>Text'))
    await expect(front(f)).toHaveText('bereit', { timeout: 60000 })
    await go(f, 'example.com')
    await expect(front(f)).toHaveText('Example Domain', { timeout: 60000 })
    const crash = () =>
      frame(page).evaluate(async () => {
        const { state } = await import(
          document.querySelector<HTMLScriptElement>('script[type=module]')!.src.replace('main.js', 'tabs.js')
        )
        state.browser.crashed('Test')
      })
    await crash()
    await expect(f.locator('#toast')).toContainText('neu gestartet', { timeout: 30000 })
    await expect(f.locator('#message')).toBeHidden()
    await expect(f.locator('#pages canvas').first()).toBeVisible({ timeout: 30000 })
    await crash()
    await expect(f.locator('#message')).toContainText('wieder unerwartet beendet')
    await f.getByText('Neu starten').click()
    await expect(f.locator('#message')).toContainText('Die Seite wurde angehalten', { timeout: 30000 })
    await f.getByText('Seite laden').click()
    await expect(f.locator('#pages canvas').first()).toBeVisible({ timeout: 30000 })
  })
  test('Mehr Browserfenster, als das Gerät verträgt, warten auf ihren Platz', async ({ page }) => {
    await page.addInitScript(
      "Object.defineProperty(navigator, 'deviceMemory', { value: 2, configurable: true })",
    )
    const f = await lite(page)
    await expect(f.locator('#start')).toBeVisible()
    // The app opens the window that is there
    await start(page)
    await expect(page.locator('.window')).toHaveCount(1)
    // Two windows from a time when the limit was higher
    await page.waitForTimeout(500)
    await page.evaluate(async () => {
      const key = Object.keys(localStorage).find((k) => k.startsWith('layout:'))!,
        old = JSON.parse(localStorage.getItem(key)!)
      const more = { ...old, windows: [{ ...old.windows[0], pid: crypto.randomUUID() }, ...old.windows] }
      addEventListener('pagehide', () => localStorage.setItem(key, JSON.stringify(more)))
    })
    await page.reload()
    await expect(page.locator('.window')).toHaveCount(2)
    await expect(page.locator('.window iframe')).toHaveCount(1)
    await expect(page.locator('.window.active iframe')).toHaveCount(1)
    const waiting = page.locator('.window').filter({ hasText: 'immer nur ein Browserfenster' })
    // Nobody loses what is typed in the other one without a question
    const used = page.locator('.window').filter({ has: page.locator('iframe') })
    await expect(f.locator('#start')).toBeVisible()
    await frame(page).evaluate(() => parent.postMessage({ type: 'dirty', value: true }, '*'))
    await expect(used.locator('header')).toContainText('●')
    await waiting.getByText('Hier weitermachen').dispatchEvent('click')
    const question = page.locator('dialog[open]')
    await expect(question).toContainText('Das andere Browserfenster beenden?')
    await question.getByText('Abbrechen').click()
    await expect(used.locator('header')).toContainText('●')
    await waiting.getByText('Hier weitermachen').dispatchEvent('click')
    await question.getByText('Hier weitermachen').click()
    await expect(page.locator('.window header').filter({ hasText: '●' })).toHaveCount(0)
    await expect(page.locator('.window.active [role=alert]')).toContainText('immer nur ein Browserfenster')
    await expect(page.locator('.window iframe')).toHaveCount(1)
    // A closed window makes room
    await page.locator('.window:not(.active) .close').dispatchEvent('click')
    await expect(page.locator('.window.active iframe')).toHaveCount(1)
    await expect(page.locator('.window [role=alert]')).toHaveCount(0)
  })
})

test.describe('Store-Apps', () => {
  async function notes(page: Page) {
    const { catalog } = await state(page)
    const { hash, manifest } = catalog.find(
      (r: { manifest: { name: string } }) => r.manifest.name === 'Notizen',
    )
    await action(page, { type: 'install', id: manifest.id, hash })
    await start(page, 'Notizen')
    return page.frameLocator('iframe[title="Notizen"]')
  }
  test('Eine langsame App lädt hinter der Rückfrage weiter', async ({ page }) => {
    await boot(page)
    await page.route('**/sdk.js', async (r) => {
      await new Promise((done) => setTimeout(done, 15000))
      await r.continue()
    })
    const f = await notes(page)
    await expect(page.locator('.window [role=alert]')).toContainText('Notizen antwortet nicht', {
      timeout: 20000,
    })
    await expect(f.locator('html')).toHaveAttribute('data-theme', 'light', { timeout: 20000 })
    await expect(page.locator('.window [role=alert]')).toHaveCount(0)
    await expect(f.getByRole('textbox')).toBeVisible()
  })
  test('Notizen bekommen die Tastatur, wenn ihr Fenster aufgeht oder nach vorn kommt', async ({
    playwright,
    browserName,
    baseURL,
  }) => {
    // Only the full browser gives the app a process of its own, where the focus arrives later than the messages
    const browser = await playwright[browserName].launch({
      channel: browserName === 'chromium' ? 'chromium' : undefined,
    })
    const page = await browser.newPage({ baseURL })
    await boot(page)
    const f = await notes(page),
      text = f.getByRole('textbox')
    // Safari gives a field the focus only with the first key, until then the page has it
    const ready = async () => {
      if (browserName !== 'webkit') return expect(text).toBeFocused()
      await expect.poll(() => text.evaluate(() => document.hasFocus())).toBe(true)
    }
    await ready()
    await page.keyboard.type('sofort')
    await expect(text).toHaveValue('sofort')
    await start(page, 'Rechner')
    await page.locator('.bar').getByRole('button', { name: 'Notizen', exact: true }).click()
    await page.keyboard.type(' weiter')
    await expect(text).toHaveValue('sofort weiter')
    // The shortcuts of the desktop work from in there
    await page.keyboard.press('Control+Space')
    await expect(page.getByPlaceholder('Apps und Dateien suchen')).toBeFocused()
    await page.keyboard.press('Escape')
    // The process of the app learns about the focus a moment later
    await ready()
    await page.keyboard.type('!')
    await expect(text).toHaveValue('sofort weiter!')
    // Closing the window in front with the keyboard gives it to the app behind
    await start(page, 'Rechner')
    await page.keyboard.press('Alt+F4')
    await expect(page.locator('.window')).toHaveCount(2)
    await ready()
    await page.keyboard.type('?')
    await expect(text).toHaveValue('sofort weiter!?')
    await browser.close()
  })
  test('Design und Fokus einer App', async ({ page }) => {
    await boot(page)
    const f = await notes(page)
    await f.getByRole('textbox').fill('Text')
    await action(page, { type: 'settings', patch: { theme: 'dark' } })
    await expect(f.locator('html')).toHaveAttribute('data-theme', 'dark')
    await start(page, 'Rechner')
    await expect(page.locator('.window.active iframe')).toHaveCount(0)
    const box = (await page
      .locator('.window')
      .filter({ has: page.locator('iframe') })
      .boundingBox())!
    await page.mouse.click(box.x + 14, box.y + box.height - 60)
    await expect(page.locator('.window.active iframe')).toHaveCount(1)
  })
  test('Eine hängende App lässt sich neu starten', async ({ playwright, browserName, baseURL }) => {
    test.skip(browserName !== 'chromium', 'Der Desktop teilt sich hier einen Prozess mit der App')
    test.setTimeout(80000)
    // Only the full browser gives a sandboxed frame its own process
    const browser = await playwright.chromium.launch({ channel: 'chromium' })
    const page = await browser.newPage({ baseURL })
    await boot(page)
    const f = await notes(page)
    await f.getByRole('textbox').fill('weg')
    await f.locator('body').evaluate(
      () =>
        void setTimeout(() => {
          for (;;);
        }, 100),
    )
    await expect(page.locator('.window [role=alert]')).toContainText('antwortet nicht', { timeout: 40000 })
    await page.locator('.window [role=alert]').getByText('Neu starten').click()
    await expect(f.getByRole('textbox')).toHaveValue('', { timeout: 20000 })
    await browser.close()
  })
})

import {
  test,
  expect,
  firefox,
  webkit,
  type Browser,
  type BrowserContextOptions,
  type Page,
} from '@playwright/test'
import { existsSync } from 'node:fs'
const phone = { viewport: { width: 393, height: 695 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
const tablet = { ...phone, viewport: { width: 820, height: 1106 } }
async function boot(page: Page) {
  await page.goto('/')
  await expect(page.locator('.bar')).toBeVisible()
}
async function device(browser: Browser, options: BrowserContextOptions) {
  const page = await (
    await browser.newContext({ baseURL: test.info().project.use.baseURL, ...options })
  ).newPage()
  await boot(page)
  return page
}
const inDock = (page: Page, name: string) => page.locator('.bar').getByRole('button', { name, exact: true })
const win = (page: Page) => page.locator('.window.active')
/** Windows and menus move by a few pixels while they appear. */
const still = (page: Page) =>
  page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'))
/** Touch input on the level of the browser, with its own detection of long presses and scrolling. */
async function touch(page: Page) {
  test.skip(
    page.context().browser()?.browserType().name() !== 'chromium',
    'Nur dort gibt es echte Berührungen',
  )
  const c = await page.context().newCDPSession(page)
  const send = (type: string, points: { x: number; y: number }[]) =>
    c.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: points })
  return {
    down: (x: number, y: number) => send('touchStart', [{ x, y }]),
    move: (x: number, y: number) => send('touchMove', [{ x, y }]),
    up: () => send('touchEnd', []),
  }
}
/** Counts the React components that render inside the content of each window, read from the fiber tree. */
async function countRenders(page: Page) {
  await page.addInitScript(() => {
    type Fiber = {
      child: Fiber | null
      sibling: Fiber | null
      flags: number
      type: unknown
      stateNode: unknown
    }
    const counts: Record<string, number> = {}
    let before = new Set<Fiber>()
    Object.assign(window, {
      renders: counts,
      __REACT_DEVTOOLS_GLOBAL_HOOK__: {
        supportsFiber: true,
        inject: () => 1,
        onCommitFiberUnmount() {},
        onPostCommitFiberRoot() {},
        onCommitFiberRoot(_: number, root: { current: Fiber; containerInfo: Element }) {
          // Not the rehearsal of the start menu
          if (root.containerInfo.id !== 'root') return
          const now = new Set<Fiber>()
          const walk = (f: Fiber | null, place: string) => {
            for (; f; f = f.sibling) {
              now.add(f)
              const el = f.stateNode instanceof HTMLElement ? f.stateNode : undefined
              const inside = el?.matches('.content')
                ? 'App ' + el.closest<HTMLElement>('.window')!.dataset.pid
                : el?.matches('.window')
                  ? 'Rahmen'
                  : place
              const child = f.child?.stateNode
              const name = child instanceof HTMLElement && child.matches('.window') ? 'Fenster' : place
              if (typeof f.type === 'function' && f.flags & 1 && !before.has(f))
                counts[name] = (counts[name] || 0) + 1
              walk(f.child, inside)
            }
          }
          walk(root.current.child, 'Desktop')
          before = now
        },
      },
    })
  })
}
const renders = (page: Page) =>
  page.evaluate(() => {
    const { renders } = window as unknown as { renders: Record<string, number> }
    const copy = { ...renders }
    for (const k in renders) delete renders[k]
    return copy
  })
const appRenders = (r: Record<string, number>) => Object.entries(r).filter(([k]) => k.startsWith('App '))

test('Verschieben, Fokus, Uhr, Menü und Meldung rendern keine App neu', async ({ page }) => {
  await countRenders(page)
  await page.clock.install()
  await boot(page)
  for (const name of ['Explorer', 'Editor', 'Einstellungen']) await inDock(page, name).click()
  await expect(win(page)).toContainText('Personalisierung')
  await page.clock.runFor(2000)
  expect(appRenders(await renders(page)).length).toBe(3)

  await still(page)
  const box = (await win(page).boundingBox())!
  await page.mouse.move(box.x + 200, box.y + 15)
  await page.mouse.down()
  await page.mouse.move(box.x + 210, box.y + 25)
  await renders(page)
  const others = await page.evaluate(() => {
    const seen: string[] = []
    new MutationObserver((l) => {
      for (const m of l)
        if (!(m.target as Element).closest('.window.active, .time'))
          seen.push((m.target as Element).className)
    }).observe(document.querySelector('main')!, { subtree: true, attributes: true, childList: true })
    Object.assign(window, { seen })
    return seen.length
  })
  expect(others).toBe(0)
  await page.mouse.move(box.x + 260, box.y + 30, { steps: 20 })
  await page.clock.runFor(50)
  const moved = (await win(page).boundingBox())!
  expect(moved.x - box.x).toBeCloseTo(60, 0)
  expect(moved.y - box.y).toBeCloseTo(15, 0)
  // At most the taskbar may have shown a new time or status meanwhile.
  expect(Object.keys(await renders(page)).filter((k) => k !== 'Desktop')).toEqual([])
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([])
  await page.mouse.up()
  await expect(win(page)).toHaveCSS('transform', 'none')
  expect((await win(page).boundingBox())!.x).toBeCloseTo(box.x + 60, 0)

  const edge = (await win(page).boundingBox())!
  await page.mouse.move(edge.x + edge.width, edge.y + 200)
  await page.mouse.down()
  await page.mouse.move(edge.x + edge.width - 90, edge.y + 200, { steps: 10 })
  await page.mouse.up()
  expect((await win(page).boundingBox())!.width).toBeCloseTo(edge.width - 90, 0)

  await inDock(page, 'Editor').click()
  await expect(page.locator('.window[aria-label*=Editor]')).toHaveClass(/active/)
  await page.clock.fastForward(61000)
  await page.locator('.window.active header').click({ button: 'right' })
  await expect(page.getByRole('menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await inDock(page, 'Start').click()
  await expect(page.locator('.start')).toBeVisible()
  await page.keyboard.press('Escape')
  expect(appRenders(await renders(page))).toEqual([])
})

test('Fensterinhalt bleibt beim Stapeln, Öffnen und Schließen erhalten', async ({ page }) => {
  await boot(page)
  await inDock(page, 'App Store').click()
  const item = page.locator('.storeitem').filter({ hasText: 'Notizen' })
  await item.getByText('Installieren', { exact: true }).click()
  await page.getByRole('dialog').getByText('Installieren', { exact: true }).click()
  await item.getByText('Öffnen', { exact: true }).click()
  const notes = page.frameLocator('iframe[title=Notizen]')
  await notes.getByRole('textbox').fill('bleibt')
  await page.evaluate(() => {
    const w = window as unknown as { loads: number; moves: number }
    w.loads = w.moves = 0
    document.querySelector('iframe')!.addEventListener('load', () => w.loads++)
    new MutationObserver((l) => {
      for (const m of l)
        for (const n of m.removedNodes) if ((n as Element).querySelector?.('iframe')) w.moves++
    }).observe(document.querySelector('.work')!, { childList: true })
  })
  for (const name of ['Explorer', 'Editor', 'Einstellungen']) await inDock(page, name).click()
  await expect(win(page)).toContainText('Personalisierung')
  for (const name of ['Explorer', 'Notizen', 'Editor', 'Notizen']) {
    await inDock(page, name).click()
    await expect(inDock(page, name)).toHaveClass(/on/)
  }
  await page
    .locator('.window')
    .filter({ hasText: 'Personalisierung' })
    .getByLabel('Schließen')
    .dispatchEvent('click')
  await expect(page.locator('.window')).toHaveCount(4)
  await expect(notes.getByRole('textbox')).toHaveValue('bleibt')
  // A click into the app reaches the desktop only through the focus.
  await inDock(page, 'App Store').click()
  await win(page)
    .locator('header')
    .dblclick({ position: { x: 200, y: 15 } })
  await page.keyboard.press('Alt+ArrowRight')
  await inDock(page, 'Notizen').click()
  await win(page)
    .locator('header')
    .click({ button: 'right', position: { x: 200, y: 15 } })
  await page.getByRole('menuitem', { name: 'Links andocken' }).click()
  await inDock(page, 'App Store').click()
  await notes.getByRole('textbox').click()
  await expect(inDock(page, 'Notizen')).toHaveClass(/on/)
  expect(await page.evaluate(() => [(window as never)['loads'], (window as never)['moves']])).toEqual([0, 0])
})

test('Maximiertes Fenster löst sich beim Ziehen, auch mit Skalierung', async ({ page }) => {
  await boot(page)
  await dragOut(page)
})
for (const engine of [firefox, webkit])
  test('Ziehen und Skalierung in ' + engine.name(), async ({ baseURL }) => {
    test.skip(!existsSync(engine.executablePath()), engine.name() + ' nicht installiert')
    const browser = await engine.launch()
    const page = await browser.newPage({ baseURL, viewport: { width: 1366, height: 820 } })
    await boot(page)
    await dragOut(page)
    await browser.close()
  })
test('Langes Drücken in WebKit, das selbst kein Kontextmenü meldet', async () => {
  test.skip(!existsSync(webkit.executablePath()), 'WebKit nicht installiert')
  const browser = await webkit.launch()
  const page = await device(browser, phone)
  await page.waitForLoadState('load')
  await page
    .locator('.shortcut')
    .filter({ hasText: 'App Store' })
    .evaluate(async (icon) => {
      const send = (type: string) =>
        icon.dispatchEvent(
          new PointerEvent(type, {
            pointerType: 'touch',
            isPrimary: true,
            clientX: 50,
            clientY: 230,
            detail: 1,
            bubbles: true,
          }),
        )
      send('pointerdown')
      await new Promise((r) => setTimeout(r, 700))
      send('pointerup')
      send('click')
    })
  await expect(page.getByRole('menuitem', { name: 'Verknüpfung entfernen' })).toBeVisible()
  await expect(page.locator('.window')).toHaveCount(0)
  await browser.close()
})
async function dragOut(page: Page) {
  await inDock(page, 'Einstellungen').click()
  await win(page).getByText('Barrierefreiheit').click()
  await win(page).getByRole('combobox').selectOption('125')
  await expect(page.locator('html')).toHaveCSS('zoom', '1.25')
  await inDock(page, 'Start').click()
  await page.locator('.appgrid').getByText('Rechner').click()
  await expect(win(page)).toHaveAttribute('aria-label', 'Rechner')
  await win(page).getByLabel('Maximieren').click()
  await expect(win(page)).toHaveClass(/max/)
  await still(page)
  const full = (await win(page).boundingBox())!
  expect(full.width).toBeCloseTo(1366, -1)
  await page.mouse.move(700, 15)
  await page.mouse.down()
  await page.mouse.move(702, 16)
  await expect(win(page)).toHaveClass(/max/)
  await page.mouse.move(720, 95, { steps: 5 })
  await page.mouse.up()
  await expect(win(page)).not.toHaveClass(/max/)
  const box = (await win(page).boundingBox())!
  expect(box.width).toBeLessThan(1300)
  // The header stays under the pointer.
  expect(box.x).toBeLessThan(720)
  expect(box.x + box.width).toBeGreaterThan(720)
  expect(box.y).toBeCloseTo(80, -1)
  await page.mouse.move(box.x + 60, box.y + 15)
  await page.mouse.down()
  await page.mouse.move(1363, 400, { steps: 6 })
  await expect(page.locator('.snap')).toBeVisible()
  await page.mouse.up()
  await expect(page.locator('.snap')).toHaveCount(0)
  const right = (await win(page).boundingBox())!
  expect(right.x).toBeCloseTo(683, -1)
  expect(right.width).toBeCloseTo(683, -1)
  await page.mouse.click(1355, 700, { button: 'right' })
  await page.mouse.click(640, 790, { button: 'right' })
  await expect
    .poll(async () => {
      const menu = (await page.getByRole('menu').boundingBox())!
      return menu.y + menu.height
    })
    .toBeLessThanOrEqual(820)
}

test('Handy: Fenster füllen den Bildschirm, Start bleibt erreichbar', async ({ browser }) => {
  const page = await device(browser, phone)
  await page.locator('.shortcut').getByText('Dieser PC').tap()
  await expect(win(page)).toContainText('Geräte und Laufwerke')
  await expect(page.locator('.window')).toHaveCount(1)
  for (const name of ['Rechner', 'Terminal', 'Fotos', 'Medienplayer']) {
    await inDock(page, 'Start').tap()
    // Start does not bring up the on-screen keyboard.
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('DIV')
    await page.locator('.appgrid').getByText(name).tap()
    await expect(win(page)).toHaveAttribute('aria-label', name)
  }
  await still(page)
  const box = (await win(page).boundingBox())!
  expect([box.x, box.y, box.width]).toEqual([0, 0, 393])
  expect(box.height).toBe(695 - 52)
  await expect(page.locator('.handle')).toHaveCount(0)
  for (const name of ['Start', 'Medienplayer']) {
    await expect(inDock(page, name)).toBeInViewport({ ratio: 0.95 })
    const b = (await inDock(page, name).boundingBox())!
    expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(44)
  }
  const time = (await page.locator('.time').boundingBox())!
  expect(time.x + time.width).toBeLessThanOrEqual(393)
  await page.locator('.time').tap()
  const panel = page.locator('.panel')
  for (const name of ['Dunkles Design', 'Ton ausschalten', 'Desktop anzeigen', 'Verbunden'])
    await expect(panel.getByRole('button', { name })).toBeVisible()
  await panel.getByRole('button', { name: 'Desktop anzeigen' }).tap()
  await expect(page.locator('.window:visible')).toHaveCount(0)
  // Rotated: still a phone, no bar cut off, no page to scroll.
  await page.setViewportSize({ width: 695, height: 340 })
  await inDock(page, 'Rechner').tap()
  await still(page)
  expect((await win(page).boundingBox())!.width).toBe(695)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(695)
})

test('Langes Drücken öffnet genau ein Menü, Scrollen und kurzes Tippen nicht', async ({ browser }) => {
  const page = await device(browser, phone)
  const finger = await touch(page)
  await page.evaluate(() => {
    const w = window as unknown as { menus: number }
    w.menus = 0
    new MutationObserver((l) => {
      for (const m of l) for (const n of m.addedNodes) if ((n as Element).matches?.('.menu')) w.menus++
    }).observe(document.querySelector('main')!, { childList: true })
  })
  const count = () => page.evaluate(() => (window as unknown as { menus: number }).menus)
  const icon = (await page.locator('.shortcut').filter({ hasText: 'App Store' }).boundingBox())!
  const x = icon.x + 40,
    y = icon.y + 30
  await finger.down(x, y)
  await page.waitForTimeout(900)
  await finger.up()
  await page.waitForTimeout(400)
  await expect(page.getByRole('menuitem', { name: 'Verknüpfung entfernen' })).toBeVisible()
  await still(page)
  expect(await count()).toBe(1)
  await expect(page.locator('.window')).toHaveCount(0)
  for (const b of await page.getByRole('menuitem').all())
    expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await page.touchscreen.tap(300, 500)
  await expect(page.getByRole('menu')).toHaveCount(0)

  await finger.down(300, 500)
  await page.waitForTimeout(700)
  await finger.up()
  await expect(page.getByRole('menuitem', { name: 'Neuer Ordner' })).toBeVisible()
  await page.touchscreen.tap(200, 620)

  await finger.down(x, y)
  for (let i = 1; i < 6; i++) await finger.move(x, y + i * 8)
  await page.waitForTimeout(700)
  await finger.up()
  expect(await count()).toBe(2)
  await expect(page.getByRole('menu')).toHaveCount(0)
})

test('Tablet: Fenster lassen sich mit dem Finger ziehen', async ({ browser }) => {
  const page = await device(browser, tablet)
  await inDock(page, 'Editor').tap()
  await expect(win(page).getByRole('textbox')).toBeVisible()
  await still(page)
  const box = (await win(page).boundingBox())!,
    finger = await touch(page)
  await finger.down(box.x + 200, box.y + 20)
  for (let i = 1; i <= 10; i++) await finger.move(box.x + 200, box.y + 20 + i * 12)
  await finger.up()
  await expect.poll(async () => (await win(page).boundingBox())!.y).toBeCloseTo(box.y + 120, 0)
  for (const b of await win(page).locator('header button').all())
    expect((await b.boundingBox())!.width).toBeGreaterThanOrEqual(44)
  // iOS zooms into fields with smaller text.
  expect(
    await win(page)
      .getByRole('textbox')
      .evaluate((e) => parseFloat(getComputedStyle(e).fontSize)),
  ).toBe(16)
})

test('Menü und Dialog mit der Tastatur, Fokus kehrt zurück', async ({ page }) => {
  await boot(page)
  await page.locator('.icons').click({ button: 'right', position: { x: 1360, y: 760 } })
  const menu = page.getByRole('menu')
  await still(page)
  const box = (await menu.boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(1366)
  expect(box.y + box.height).toBeLessThanOrEqual(820)
  await expect(page.getByRole('menuitem', { name: 'Neuer Ordner' })).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(page.getByRole('menuitem', { name: 'Einstellungen' })).toBeFocused()
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: 'Neues Textdokument' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)

  await inDock(page, 'Explorer').click()
  const create = win(page).getByRole('button', { name: 'Neu', exact: true })
  await create.focus()
  await page.keyboard.press('Enter')
  const at = (await create.boundingBox())!
  await expect(menu).toBeVisible()
  expect(Math.abs((await menu.boundingBox())!.x - at.x)).toBeLessThan(120)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: 'Neuer Ordner' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(create).toBeFocused()

  await inDock(page, 'Editor').click()
  const text = win(page).getByRole('textbox')
  await expect(text).toBeFocused()
  await text.fill('nicht gespeichert')
  await page.keyboard.press('Alt+d')
  await page.keyboard.press('Alt+q')
  await expect(text).toBeVisible()
  await expect(page.locator('.panel')).toHaveCount(0)
  await win(page).getByLabel('Schließen').click()
  // The harmless answer has the focus.
  await expect(page.getByRole('dialog').getByText('Abbrechen')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(text).toHaveValue('nicht gespeichert')
  await win(page).getByLabel('Schließen').click()
  await page.getByText('Verwerfen', { exact: true }).click()
  await expect(win(page)).toContainText('Geräte und Laufwerke')
  await expect.poll(() => win(page).evaluate((e) => e.contains(document.activeElement))).toBe(true)
  await page.keyboard.press('Alt+d')
  await expect(page.locator('.window:visible')).toHaveCount(0)
})

test('Fenster kommen nach dem Neuladen an ihren Platz zurück', async ({ page }) => {
  await boot(page)
  await inDock(page, 'Explorer').click()
  await still(page)
  const box = (await win(page).boundingBox())!
  await win(page).getByLabel('Maximieren').click()
  await inDock(page, 'Aktive Anwendungen').click()
  await page.getByRole('button', { name: 'Desktop 2' }).click()
  await inDock(page, 'Editor').click()
  await expect(win(page).getByRole('textbox')).toBeVisible()
  await page.reload()
  await expect(win(page)).toHaveClass(/max/)
  await expect(page.locator('.window')).toHaveCount(2)
  await win(page).getByLabel('Wiederherstellen').click()
  await still(page)
  const back = (await win(page).boundingBox())!
  expect(back.width).toBeCloseTo(box.width, 0)
  expect(back.x).toBeCloseTo(box.x, 0)
})

test('Design „System“ folgt dem Gerät', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await boot(page)
  await inDock(page, 'Einstellungen').click()
  await win(page).getByRole('combobox').first().selectOption('auto')
  await expect(page.locator('main')).not.toHaveClass(/dark/)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('main')).toHaveClass(/dark/)
})

test('Fehler beim Start zeigen einen Ausweg statt einer leeren Seite', async ({ page }) => {
  await page.route('**/api/v1/state', (r) => r.fulfill({ status: 500, json: { error: 'Serverfehler' } }))
  await page.goto('/')
  await expect(page.getByRole('alert')).toHaveText('Serverfehler')
  await page.unroute('**/api/v1/state')
  await page.getByText('Erneut versuchen').click()
  await expect(page.locator('.bar')).toBeVisible()
  await page.route('**/assets/*.js', (r) => r.abort())
  await page.goto('/?neu')
  await expect(page.getByText('BrowserOS konnte nicht geladen werden.')).toBeVisible({ timeout: 20000 })
})

test('App, deren Code nicht lädt, lässt sich neu starten', async ({ page }) => {
  await page.route('**/assets/capture*.js', (r) => r.abort())
  await boot(page)
  await inDock(page, 'Start').click()
  await page.locator('.appgrid').getByText('Aufnahme').click()
  await expect(win(page).getByRole('alert')).toContainText('App konnte nicht geladen werden')
  await page.unroute('**/assets/capture*.js')
  await win(page).getByText('Neu starten').click()
  await expect(win(page)).toContainText('Bildschirmaufnahme')
})

test('Verbindungsabbruch und zweiter Tab', async ({ page, context }) => {
  await boot(page)
  const second = await context.newPage()
  await boot(second)
  await inDock(page, 'Einstellungen').click()
  await context.setOffline(true)
  await win(page).getByTitle('mint').click()
  await expect(page.locator('.toast')).toContainText('Keine Verbindung')
  // The setting falls back because it was not saved.
  await expect(page.locator('main')).not.toHaveCSS('background-image', /linear-gradient/)
  await context.setOffline(false)
  await win(page).getByTitle('mint').click()
  await expect(page.locator('main')).toHaveCSS('background-image', /linear-gradient/)
  await expect(second.locator('main')).toHaveCSS('background-image', /linear-gradient/, { timeout: 15000 })
  await expect(page.locator('.sync')).toContainText('Synchronisiert')
})

test('Ohne Live-Ereignisse holt der Desktop Änderungen selbst ab', async ({ page, context }) => {
  const second = await context.newPage()
  await second.route('**/api/v1/events', () => {})
  await second.clock.install()
  await boot(page)
  await boot(second)
  await inDock(page, 'Einstellungen').click()
  await win(page).getByTitle('mint').click()
  await expect(page.locator('main')).toHaveCSS('background-image', /linear-gradient/)
  await second.clock.runFor(61000)
  await expect(second.locator('main')).toHaveCSS('background-image', /linear-gradient/)
})

test('Schaltflächen haben Namen, Symbole und Manifest sind vorhanden', async ({ page, request }) => {
  await boot(page)
  const nameless = () =>
    page
      .locator('.bar button, .panel button, .panel input, .window > header button')
      .evaluateAll((l) =>
        l.filter((e) => !e.textContent && !e.ariaLabel && !(e as HTMLElement).title).map((e) => e.outerHTML),
      )
  await inDock(page, 'Explorer').click()
  for (const name of ['Start', 'Aktive Anwendungen', 'Schnelleinstellungen', 'Weitere Symbole']) {
    await inDock(page, name).click()
    await expect(page.locator('.panel')).toBeVisible()
    expect(await nameless()).toEqual([])
  }
  await page.locator('.time').click()
  expect(await nameless()).toEqual([])
  const manifest = await (await request.get('/manifest.webmanifest')).json()
  const png = manifest.icons.filter((i: { type: string }) => i.type === 'image/png')
  expect(png.map((i: { sizes: string }) => i.sizes)).toEqual(['192x192', '512x512', '512x512'])
  for (const { src, sizes } of [...png, { src: '/apple-touch-icon.png', sizes: '180x180' }]) {
    const file = await (await request.get(src)).body()
    expect(file.readUInt32BE(16) + 'x' + file.readUInt32BE(20)).toBe(sizes)
  }
})

/** Emulation has no on-screen keyboard: reports the smaller visible area the way phones do. */
async function keyboard(page: Page, height?: number) {
  await page.evaluate((height) => {
    const view = window.visualViewport!
    if (height) Object.defineProperty(view, 'height', { configurable: true, value: height })
    else delete (view as unknown as { height?: number }).height
    view.dispatchEvent(new Event('resize'))
  }, height)
}
test('Bildschirmtastatur verdeckt das benutzte Feld nicht', async ({ browser }) => {
  for (const [options, visible] of [
    [phone, 380],
    [tablet, 700],
  ] as const) {
    const page = await device(browser, options)
    await inDock(page, 'Start').tap()
    await page.locator('.appgrid').getByText('Terminal').tap()
    const field = win(page).getByRole('textbox')
    for (let i = 0; i < 14; i++) await field.fill('help').then(() => field.press('Enter'))
    if (options === tablet) {
      // At the bottom edge of the screen.
      await win(page).getByLabel('Maximieren').tap()
    }
    await field.focus()
    await keyboard(page, visible)
    await still(page)
    const box = (await field.boundingBox())!
    expect(box.y).toBeGreaterThan(0)
    expect(box.y + box.height).toBeLessThanOrEqual(visible + 1)
    await keyboard(page)
    await expect(page.locator('main')).not.toHaveAttribute('data-keyboard')
    expect((await page.locator('main').boundingBox())!.height).toBe(options.viewport.height)
    await page.context().close()
  }
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { keepTime, mayPreload, mayWarm, mostEngines } from '../packages/runtime/lite.ts'
test('Vorarbeit achtet auf Datensparen, kleine Geräte, langsame Netze und den Akku', async () => {
  Object.assign(globalThis, {
    window: { crossOriginIsolated: true },
    screen: { width: 1920, height: 1080 },
  })
  const device = { onLine: true, hardwareConcurrency: 8, deviceMemory: 8 } as unknown as Navigator
  const may = (change: object) => mayPreload({ ...device, ...change } as Navigator)
  assert.equal(may({}), true)
  assert.equal(may({ deviceMemory: undefined }), true)
  assert.equal(may({ deviceMemory: 2 }), false)
  assert.equal(may({ hardwareConcurrency: 2 }), false)
  assert.equal(may({ onLine: false }), false)
  assert.equal(may({ connection: { saveData: true } }), false)
  assert.equal(may({ connection: { effectiveType: '3g' } }), false)
  const warm = (change: object) => mayWarm({ ...device, userAgentData: {}, ...change } as Navigator)
  assert.equal(await mayWarm(device), false)
  const battery = (charging: boolean) => ({ getBattery: async () => ({ charging }) })
  assert.equal(await warm({}), true)
  assert.equal(await warm(battery(true)), true)
  assert.equal(await warm(battery(false)), false)
  assert.equal(await warm({ deviceMemory: 4 }), false)
  assert.equal(await warm({ hardwareConcurrency: 4 }), false)
  assert.equal(await warm({ connection: { saveData: true } }), false)
  const keep = (deviceMemory?: number) => keepTime({ ...device, deviceMemory } as Navigator)
  assert.ok(keep(8) > keep(4))
  assert.ok(keep(4) > 0)
  assert.equal(keep(2), 0)
  const most = (deviceMemory?: number, userAgent = 'Safari') =>
    mostEngines({ ...device, deviceMemory, userAgent } as Navigator)
  assert.deepEqual([most(8), most(4), most(2), most(), most(undefined, 'Firefox/162')], [4, 2, 1, 2, 4])
  Object.assign(globalThis, { screen: { width: 390, height: 844 } })
  assert.equal(most(8), 1)
  assert.equal(may({}), false)
  assert.equal(keep(8), 0)
})
const safari =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1'
test('Zeitgeber warten, solange die Engine auf eine Datei wartet', async () => {
  // A worker of Safari: timers run in the middle of a synchronous request
  let id = 0,
    during = () => {}
  const timers = new Map<number, () => void>()
  class WorkerGlobalScope {}
  class XMLHttpRequest {
    open(...args: unknown[]) {
      void args
    }
    send() {
      during()
      for (const [n, run] of [...timers]) if (timers.delete(n)) run()
    }
  }
  const set = (run: (...args: unknown[]) => void, _ms?: number, ...args: unknown[]) => {
    timers.set(++id, () => run(...args))
    return id
  }
  const clear = (n: number) => void timers.delete(n)
  const self = Object.assign(new WorkerGlobalScope(), {
    setTimeout: set,
    clearTimeout: clear,
    setInterval: set,
    clearInterval: clear,
    requestAnimationFrame: set,
    cancelAnimationFrame: clear,
  })
  const load = (userAgent: string) =>
    vm.runInNewContext(readFileSync('apps/browser-lite/engine/safari.js', 'utf8'), {
      self,
      WorkerGlobalScope,
      XMLHttpRequest,
      WebAssembly,
      Uint8Array,
      navigator: { userAgent },
    })
  load(
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36',
  )
  assert.equal(self.setTimeout, set)
  load(safari)
  assert.notEqual(self.setTimeout, set)
  const seen: string[] = []
  const wait = (async = false) => {
    const request = new XMLHttpRequest()
    request.open('GET', '/schrift', async)
    request.send()
  }
  self.setTimeout((name) => seen.push(String(name)), 0, 'erster')
  self.requestAnimationFrame(() => {
    seen.push('Bild')
    // The next wait begins while others are still held
    wait()
    seen.push('Bild fertig')
  })
  const gone = self.setTimeout(() => seen.push('abgebrochen'))
  self.setTimeout(() => seen.push('letzter'))
  during = () => assert.equal(seen.length, seen.includes('Bild') ? 2 : 0)
  wait()
  assert.equal(seen.length, 0)
  self.clearTimeout(gone)
  for (let i = 0; i < 9; i++) for (const [n, run] of [...timers]) if (timers.delete(n)) run()
  assert.deepEqual(seen, ['erster', 'Bild', 'Bild fertig', 'letzter'])
  during = () => {}
  self.setTimeout(() => seen.push('gleich'))
  wait(true)
  assert.equal(seen.at(-1), 'gleich')
})
test('Die Probe für den Stapel misst seine Bytes, auch wenn der Browser sie optimiert', () => {
  class WorkerGlobalScope {}
  class XMLHttpRequest {}
  const self = Object.assign(new WorkerGlobalScope(), { setTimeout }) as unknown as {
    blMachineStack: { recursion: (frames: number) => unknown; frame: null }
  }
  vm.runInNewContext(readFileSync('apps/browser-lite/engine/safari.js', 'utf8'), {
    self,
    WorkerGlobalScope,
    XMLHttpRequest,
    WebAssembly,
    Uint8Array,
    navigator: { userAgent: safari },
  })
  /** Most KB the probe finds. The engine asks in frames of 313 bytes. */
  const room = () => {
    let least = 0,
      most = 4096
    while (most - least > 1) {
      const kb = (least + most) >> 1
      try {
        self.blMachineStack.recursion(Math.ceil((kb * 1024) / 313))
        least = kb
      } catch {
        most = kb
      }
    }
    return least
  }
  // Node has 984 KB
  const cold = room()
  assert.ok(cold > 700 && cold < 1000, cold + ' KB')
  for (let i = 0; i < 20000; i++) self.blMachineStack.recursion(300)
  const warm = room()
  assert.ok(Math.abs(warm - cold) < 100, `${cold} and ${warm} KB`)
  const deep = (levels: number): number => (levels ? deep(levels - 1) : room())
  assert.ok(deep(3000) < warm - 100)
})

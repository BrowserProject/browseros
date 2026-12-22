import { test } from 'node:test'
import assert from 'node:assert/strict'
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

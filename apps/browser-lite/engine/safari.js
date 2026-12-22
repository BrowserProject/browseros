// Stands in front of engine.js (tools/browser-lite.sh) and helps the threads of the engine in Safari. Both faults end
// the engine in the middle of a page. An engine without them makes this file superfluous.
if (
  typeof WorkerGlobalScope !== 'undefined' &&
  self instanceof WorkerGlobalScope &&
  /AppleWebKit/.test(navigator.userAgent) &&
  !/Chrom/.test(navigator.userAgent)
) {
  // 1. The engine loads a font or a part of its code with a synchronous request, in the middle of a layout too. Safari
  // runs timers and animation frames of the worker during that wait (measured on iOS 27), other browsers do not. The
  // timers of the page then change what the layout works on. Here they wait until the request is over.
  ;(() => {
    const held = new Map()
    const { setTimeout } = self
    const { open, send } = XMLHttpRequest.prototype
    const blocking = new WeakSet()
    let waiting = false
    // One call per task, like the browser. It may start the next request.
    function run() {
      if (waiting || !held.size) return
      const [[key, call]] = held
      held.delete(key)
      if (held.size) setTimeout(run)
      call()
    }
    XMLHttpRequest.prototype.open = function (...args) {
      if (args.length > 2 && !args[2]) blocking.add(this)
      else blocking.delete(this)
      return open.apply(this, args)
    }
    XMLHttpRequest.prototype.send = function (...args) {
      if (!blocking.has(this)) return send.apply(this, args)
      waiting = true
      try {
        return send.apply(this, args)
      } finally {
        waiting = false
        if (held.size) setTimeout(run)
      }
    }
    for (const [set, clear, kind] of [
      ['setTimeout', 'clearTimeout', 't'],
      ['setInterval', 'clearInterval', 't'],
      ['requestAnimationFrame', 'cancelAnimationFrame', 'f'],
    ]) {
      const start = self[set],
        stop = self[clear]
      if (!start) continue
      self[set] = (call, ...rest) => {
        const id = start(
          (...args) => {
            if (waiting) held.set(kind + id, () => call(...args))
            else call(...args)
          },
          ...rest,
        )
        return id
      }
      self[clear] = (id) => {
        held.delete(kind + id)
        stop(id)
      }
    }
  })()
  // 2. Before a deep recursion the engine looks whether the stack of the thread, some 500 KB, has room for it
  // (probeMachineStack in its engine/jit/MachineStack.cpp). Its probe is a recursion whose frames it takes for 313 bytes
  // each. Safari's optimizer makes them 84 bytes: the probe then finds room where there is none, and the stack overflows
  // instead of the script getting its error. This probe has frames of a known size in every tier, because the values
  // it loads have to outlive a call that could change the memory.
  ;(() => {
    const frame = 32768
    const leb = (n) => (n < 128 ? [n] : [(n & 127) | 128, ...leb(n >>> 7)])
    const loads = [],
      adds = []
    for (let at = 0; at < frame; at += 16) {
      loads.push(0x41, 0, 0xfd, 0, 4, ...leb(at)) // i32.const 0, v128.load
      adds.push(0xfd, 0x6e) // i8x16.add
    }
    // (func $a (param i32) (result i32): 1 without a level left, else the vectors around the call of the next level
    const body = [0, 0x20, 0, 0x45, 0x04, 0x7f, 0x41, 1, 0x05].concat(
      loads,
      [0x20, 0, 0x41, 1, 0x6b, 0x10, 0, 0xfd, 0x11],
      adds,
      [0xfd, 0x1b, 0, 0x0b, 0x0b],
    )
    const section = (id, bytes) => [id, ...leb(bytes.length)].concat(bytes)
    const module = [0, 0x61, 0x73, 0x6d, 1, 0, 0, 0].concat(
      section(1, [1, 0x60, 1, 0x7f, 1, 0x7f]),
      section(3, [1, 0]),
      section(5, [1, 0, 1]),
      section(7, [1, 1, 0x61, 0, 0]),
      section(10, [1, ...leb(body.length)].concat(body)),
    )
    const { a: levels } = new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array(module))).exports
    self.blMachineStack = {
      recursion: (frames) => levels(Math.ceil((frames * 313) / frame) - 1),
      frame: null,
      instance: null,
      calibrationMs: null,
    }
  })()
}

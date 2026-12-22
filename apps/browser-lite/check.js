// Runs before the modules and in old syntax, so that a browser that cannot read them says why.
;(function () {
  var missing = []
  var ios =
    /iP(hone|ad|od)/.test(navigator.userAgent) ||
    (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1)
  var version = /Version\/(\d+)/.exec(navigator.userAgent)
  function show(title, text, again) {
    window.liteUnsupported = title
    function draw() {
      var box = document.getElementById('message')
      box.hidden = false
      box.innerHTML = '<div><h2></h2><p></p></div>'
      box.querySelector('h2').textContent = title
      box.querySelector('p').textContent = text
      if (again) {
        var button = document.createElement('button')
        button.className = 'primary'
        button.textContent = 'Erneut versuchen'
        button.onclick = function () {
          location.reload()
        }
        box.firstChild.appendChild(button)
      }
      document.getElementById('boot').hidden = true
      document.getElementById('start').hidden = true
      document.getElementById('chrome').hidden = true
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', draw)
    else draw()
    // The desktop must not wait for an answer that never comes
    window.parent.postMessage({ type: 'unsupported' }, document.documentElement.getAttribute('data-parent'))
  }
  if (
    typeof WebAssembly === 'undefined' ||
    typeof Worker === 'undefined' ||
    typeof ResizeObserver === 'undefined'
  )
    missing.push('WebAssembly')
  else {
    if (!WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 1, 123, 0])))
      missing.push('WebAssembly SIMD')
    if (typeof OffscreenCanvas === 'undefined' || typeof Array.prototype.at === 'undefined')
      missing.push('OffscreenCanvas')
  }
  if (
    (ios || /Safari/.test(navigator.userAgent)) &&
    version &&
    !/Chrom/.test(navigator.userAgent) &&
    +version[1] < 17
  )
    return show(
      'Dieser Browser ist zu alt',
      ios
        ? 'Browser Lite benötigt iOS oder iPadOS 17 oder neuer. Aktualisiere das Gerät unter Einstellungen → Allgemein → Softwareupdate. Alle anderen Apps funktionieren weiter.'
        : 'Browser Lite benötigt Safari 17 oder neuer. Alle anderen Apps funktionieren weiter.',
    )
  if (missing.length)
    return show(
      'Dieser Browser kann Browser Lite nicht ausführen',
      'Es fehlt: ' +
        missing.join(', ') +
        '. Verwende eine aktuelle Version von Chrome, Edge, Firefox oder Safari.',
    )
  if (!window.crossOriginIsolated || typeof SharedArrayBuffer === 'undefined')
    return show(
      'Browser Lite ist hier gesperrt',
      window.isSecureContext
        ? 'Dieser Browser gibt den gemeinsamen Speicher (SharedArrayBuffer) für das Fenster nicht frei. Verwende eine aktuelle Version von Chrome, Edge, Firefox oder Safari ohne privaten Modus. Bleibt die Meldung, entfernt ein Proxy die Sicherheitsheader des Servers.'
        : 'Browser Lite benötigt eine verschlüsselte Verbindung (HTTPS).',
    )
  if (navigator.deviceMemory && navigator.deviceMemory < 2)
    return show(
      'Zu wenig Arbeitsspeicher',
      'Browser Lite benötigt mindestens 2 GB Arbeitsspeicher. Alle anderen Apps funktionieren weiter.',
    )
  // Whoever is faster than the modules: main.js takes the address and the keys as soon as it runs. The only place in
  // here where keys wait, see settle() there.
  var keys = (window.liteKeys = [])
  window.addEventListener(
    'keydown',
    function (e) {
      if (keys.settled || !e.isTrusted || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return
      if (!e.key || (e.key.length > 1 && e.key !== 'Enter' && e.key !== 'Backspace')) return
      // Into the field right away as long as nothing waits
      var at = document.activeElement
      if (!window.liteReady && !keys.length && at && at.id === 'address') return
      e.preventDefault()
      e.stopImmediatePropagation()
      keys.push({ key: e.key, code: e.code, keyCode: e.keyCode, shiftKey: e.shiftKey })
    },
    true,
  )
  document.addEventListener('submit', function (e) {
    if (window.liteReady) return
    e.preventDefault()
    window.liteSubmitted = true
  })
  window.addEventListener(
    'error',
    function (e) {
      if (!window.liteReady && e.target && e.target.tagName === 'SCRIPT') {
        // Often just one of the files is missing: once more by itself
        if (!location.search) location.replace('/?neu')
        else show('Browser Lite konnte nicht geladen werden', 'Prüfe die Internetverbindung.', true)
      }
      if (!window.liteReady && e.error instanceof SyntaxError)
        show(
          'Dieser Browser ist zu alt',
          'Verwende eine aktuelle Version von Chrome, Edge, Firefox oder Safari.',
        )
    },
    true,
  )
  setTimeout(function () {
    if (window.liteReady || window.liteUnsupported) return
    var boot = document.getElementById('boot')
    boot.firstChild.textContent = 'Browser wird geladen …'
    boot.hidden = false
  }, 3000)
})()

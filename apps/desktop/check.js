// Runs before everything else and in old syntax, so that a browser that is too old says so. The versions stand for
// what the desktop uses: container queries and AbortSignal.timeout (Safari 16), toSorted (Chrome 110), :has (Firefox 121).
;(function () {
  var agent = navigator.userAgent
  var ios = /iP(hone|ad|od)/.test(agent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1)
  function show(lines) {
    window.tooOld = true
    var boot = document.getElementById('boot')
    if (!boot) return
    var first = document.getElementById('first')
    if (first) first.parentNode.removeChild(first)
    boot.style.animation = 'none'
    boot.setAttribute('role', 'alert')
    boot.innerHTML = ''
    for (var i = 0; i < lines.length; i++) {
      var line = document.createElement(i ? 'span' : 'strong')
      line.textContent = lines[i]
      line.style.maxWidth = '440px'
      boot.appendChild(line)
    }
  }
  function old() {
    show([
      'Dieser Browser ist zu alt für BrowserOS.',
      ios
        ? 'Nötig ist mindestens iOS oder iPadOS 16. Aktualisiere das Gerät unter Einstellungen → Allgemein → Softwareupdate.'
        : 'Nötig ist mindestens Safari 16, Chrome oder Edge 110 oder Firefox 121. Aktualisiere den Browser und öffne diese Seite erneut.',
    ])
  }
  var css = window.CSS && window.CSS.supports
  if (window.isSecureContext === false)
    show(['BrowserOS benötigt eine verschlüsselte Verbindung.', 'Die Adresse muss mit https:// beginnen.'])
  else if (
    !css ||
    !CSS.supports('container-type', 'size') ||
    !CSS.supports('selector(:has(a))') ||
    !Array.prototype.toSorted ||
    !window.AbortSignal ||
    !AbortSignal.timeout
  )
    old()
  // Syntax that the browser cannot read
  else
    window.addEventListener('error', function (e) {
      if (e.error instanceof SyntaxError && /\/assets\//.test(e.filename)) old()
    })
})()

// What the engine must not learn from some browsers. Runs before it: the first import of main.js.
const agent = navigator.userAgent
// Samsung's browser claims a phone without a pen or mouse can hover. The engine then takes it for a computer and
// the websites send their wide pages.
if (/Android/.test(agent) && matchMedia('(pointer: coarse)').matches) {
  const original = window.matchMedia
  window.matchMedia = (query) => original.call(window, query.replace('(hover: none)', '(pointer: coarse)'))
}
// The engine draws small changes into canvases of their own above the page and empties them later.
// Samsung's browser goes on showing some of them (seen on a Galaxy S25), so pieces of an earlier page lie on the
// next one.
// Without these canvases every change shows as a whole frame.
if (/SamsungBrowser/.test(agent)) {
  const { postMessage } = Worker.prototype
  Worker.prototype.postMessage = function (message, ...rest) {
    if (!message?.blTile) postMessage.call(this, message, ...rest)
  }
}

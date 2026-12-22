/**
 * The host browser keeps the compiled code of the engine, but only of the parts that ran often enough. A page of
 * our own does what pages do, in short steps, so that the first real page finds that code. It needs no network.
 */
const key = () => document.documentElement.dataset.engine + navigator.userAgent
/** Remembers that this engine ran long enough in this browser. */
export const warmed = () => localStorage.setItem('warm', key())
/** Runs inside the engine and says in the title how many rounds are done. */
function page(first, rounds) {
  const root = document.getElementById('root')
  const words =
    'Die Seite lädt schnell and the quick brown fox jumps über den Zaun mit 1.234,50 € am 24. Dezember für alle'.split(
      ' ',
    )
  const text = (n, seed) =>
    Array.from({ length: n }, (_, i) => words[(i * 7 + seed * 3) % words.length]).join(' ')
  let picture = 'data:,'
  const range = (n, make) => Array.from({ length: n }, (_, i) => make(i))
  let round = first,
    n = first * 1000
  const article = (i) =>
    `<article class="card c${i % 9} ${i % 2 ? 'odd' : 'even'}" data-id="${i}" id="a${n}-${i}"><header><h2 class="title"><a href="/news/${i}?q=1&amp;r=2" title="${text(3, i)}">${text(6, i)}</a></h2><time datetime="2026-12-0${(i % 9) + 1}">${i} min</time></header><p class="lead">${text(24, i)} <b>${text(3, n)}</b> <em>&auml;&mdash;&nbsp;x</em></p><ul class="tags"><li><a href="#">${text(1, i)}</a><li><a href="#">${text(1, i + 1)}</a></ul><svg width="16" height="16" viewBox="0 0 24 24"><path d="M4 12l6 6L20 6" fill="none" stroke="currentColor" stroke-width="2"/></svg><button type="button" aria-label="mehr" disabled>…</button></article>`
  const sheet = () =>
    range(
      60,
      (i) =>
        `.s${n} .c${i % 9}>header .title a:not(.x${i}):hover,.s${n} .card:nth-child(${i + 2}n+1) .lead{color:rgb(${i} ${i * 2} 90/.9);margin:${i % 5}px calc(1em + ${i % 7}px);transition:opacity .2s ease-in-out}@media (min-width:${300 + i * 20}px) and (hover){.s${n} .t${i}{display:flex;transform:translate(${i}px,0) scale(1.01);background:linear-gradient(90deg,#fff,#${100 + i})}}`,
    ).join('') +
    `.s${n}{--gap:${n % 9}px;--ink:#234}.s${n} .card{padding:var(--gap);color:var(--ink)}.s${n}:has(.odd) .even{border-radius:6px}`
  const code = (many) =>
    range(
      many,
      (i) =>
        `var o${i}={a:${i},b:"k${n}",list:[1,2,${i}],get v(){return this.a+1}};function f${i}(a,b){let c=a?.x${i}??{};for(const k in c)if(Object.hasOwn(c,k))b.push(c[k]+\`s\${k}\`);try{return b.map(z=>z*${i}+(c.q||0)).filter(Boolean)}catch(e){return[]}finally{o${i}.a++}}class C${i} extends Object{#p=${i};static s=1;m(x=1,...r){switch(x){case 1:return this.#p;default:return r.length}}}o${i}.c=f${i}({x${i}:{q:2}},[1,2,3]).length+new C${i}().m();`,
    ).join('') + `/*${n}*/`
  const pause = (ms) => new Promise((r) => setTimeout(r, ms))
  const steps = {
    html() {
      const box = document.createElement('section')
      box.innerHTML = range(24, article).join('')
      root.append(box)
      while (root.children.length > 6) root.firstElementChild.remove()
    },
    css() {
      const style = document.createElement('style')
      style.textContent = sheet()
      document.head.append(style)
      root.className = 's' + n
      const all = document.head.querySelectorAll('style')
      if (all.length > 5) all[1].remove()
      return root.offsetHeight
    },
    layout() {
      root.style.width = 480 + (n % 5) * 90 + 'px'
      root.style.fontSize = 13 + (n % 4) + 'px'
      let sum = root.offsetHeight
      for (const el of root.querySelectorAll('.lead')) sum += el.getBoundingClientRect().top
      return sum
    },
    style() {
      document.body.classList.toggle('dark')
      let out = ''
      for (const el of root.querySelectorAll('.card > header a')) out += getComputedStyle(el).color
      return out.length + root.offsetHeight
    },
    script() {
      return new Function(code(40))()
    },
    element() {
      const el = document.createElement('script')
      el.textContent = `(()=>{${code(20)}})()`
      document.head.append(el)
      el.remove()
    },
    modern() {
      const map = new Map(),
        set = new Set()
      for (let i = 0; i < 1500; i++) {
        const key = 'k' + (i % 200)
        map.set(key, [...(map.get(key) || []).slice(-3), { i, key }])
        set.add(Symbol.for(key))
      }
      function* walk() {
        for (const [k, v] of map) yield { k, ...v[0] }
      }
      const { length } = [...walk()].sort((a, b) => a.k.localeCompare(b.k)).filter(({ i }) => i % 2)
      return Promise.all(range(60, async (i) => (await null, length + i)))
    },
    data() {
      const json = JSON.stringify(
        range(500, (i) => ({ id: i + n, name: text(4, i), tags: ['a', 'b' + i], at: { x: i / 3, y: null } })),
      )
      return JSON.stringify(JSON.parse(json).map((o) => ({ ...o, id: String(o.id) }))).length
    },
    strings() {
      let out = 0
      const long = text(400, n)
      for (const re of [/(\w+)\s(\w+)/g, /[äöü]+/gi, /\b(?:fox|quick)\b/g, /^(\d{1,3})(?:\.\d+)*,?/m])
        out += long.replace(re, (m) => m.toUpperCase()).length
      for (const w of long.split(/\s+/))
        out += encodeURIComponent(w).length + w.trim().toLowerCase().indexOf('e')
      return out + new URL('/a/../b?c=' + n, 'https://example.org/x/').searchParams.get('c').length
    },
    nodes() {
      const list = document.createElement('ul'),
        off = new AbortController()
      for (let i = 0; i < 300; i++) {
        const li = document.createElement('li')
        li.className = 'item i' + i
        li.dataset.n = i
        li.setAttribute('role', 'option')
        li.append(document.createTextNode('Eintrag ' + i))
        li.addEventListener('click', (e) => (e.currentTarget.hidden = false), { signal: off.signal })
        list.insertBefore(li, i % 3 ? list.firstChild : null)
      }
      root.append(list)
      for (const li of list.querySelectorAll('.item:nth-child(4n)')) {
        li.click()
        li.classList.add('on')
        li.closest('ul').contains(li.parentNode)
      }
      const height = list.offsetHeight
      off.abort()
      list.remove()
      return height
    },
    boxes() {
      const box = document.createElement('div')
      box.innerHTML = `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(90px,1fr));gap:4px">${range(40, (i) => `<div style="display:flex;justify-content:space-between;align-items:center"><span>${text(2, i)}</span><i style="flex:1">${i}</i></div>`).join('')}</div><table>${range(15, (i) => `<tr>${range(5, (k) => `<td>${i * k}</td>`).join('')}`).join('')}</table><div><img style="float:left" width=40 height=30 alt><p>${text(60, n)}</p><input value="${n}"><select><option>a<option>b</select><textarea>x</textarea></div>`
      root.append(box)
      const height = box.scrollHeight
      box.remove()
      return height
    },
    part() {
      customElements.get('warm-part') ||
        customElements.define(
          'warm-part',
          class extends HTMLElement {
            connectedCallback() {
              this.shadowRoot ||
                (this.attachShadow({ mode: 'open' }).innerHTML =
                  '<style>:host{display:block}p{margin:2px}</style><p><slot></slot></p>')
            }
          },
        )
      const box = document.createElement('div')
      box.innerHTML = range(60, (i) => `<warm-part>${text(3, i)}</warm-part>`).join('')
      root.append(box)
      const height = box.offsetHeight
      box.remove()
      return height
    },
    async picture() {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 160
      const g = canvas.getContext('2d')
      for (let i = 0; i < 60; i++) {
        g.fillStyle = `hsl(${i * 6} 80% 50%)`
        g.fillRect((i % 8) * 20, i * 2, 18, 40)
        g.fillText(text(2, i), 4, i * 3)
      }
      const type = ['image/png', 'image/jpeg', 'image/webp'][n % 3]
      const blob = await new Promise((r) => canvas.toBlob(r, type))
      const reader = new FileReader()
      reader.onload = () => (picture = reader.result)
      reader.readAsDataURL(blob)
      const img = new Image()
      img.src = URL.createObjectURL(blob)
      await img.decode().catch(() => {})
      root.append(img)
      setTimeout(() => {
        img.remove()
        URL.revokeObjectURL(img.src)
      }, 300)
    },
    async load() {
      const answer = await fetch('data:application/json,' + encodeURIComponent('{"n":[1,2,3]}'))
      await answer.json()
      localStorage.setItem('n', n)
      localStorage.removeItem('n')
      document.cookie = 'n=' + n + ';max-age=5'
      new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(n)
      new Date().toLocaleString('de-DE', { dateStyle: 'medium' })
    },
    /** A whole document with files of its own, like after a click on a link. */
    async document() {
      const url = (type, text) => 'data:' + type + ',' + encodeURIComponent(text)
      const css = `@import url("data:text/css,.z{color:red}");:root{--a:${n % 7}px;color-scheme:light dark}*{box-sizing:border-box}@font-face{font-family:x;src:local("Noto Sans")}body{font:15px/1.4 x,Arial,sans-serif;margin:0}.top{position:sticky;top:0;backdrop-filter:blur(4px);background:rgb(255 255 255/.8)}.hero{height:120px;background:url("${url('image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><defs><linearGradient id="g"><stop stop-color="#0af"/><stop offset="1" stop-color="#fa0"/></linearGradient></defs><g transform="rotate(10)"><circle cx="20" cy="20" r="15" fill="url(#g)"/><path d="M3 3q10 9 20 0t9 9a4 4 0 0 1 3 3z"/></g></svg>').replaceAll('"', '%22')}") center/cover no-repeat,radial-gradient(circle,#fff,#abc)}.cols{columns:3;column-gap:1rem}.spin{animation:spin 1s linear infinite alternate;will-change:transform}@keyframes spin{from{transform:none;opacity:.4}50%{filter:blur(1px)}to{transform:rotate(1turn) scale(1.1);opacity:1}}.box{overflow:auto;height:90px;scroll-snap-type:y mandatory;border-radius:12px;clip-path:inset(0 round 8px)}.box>p{scroll-snap-align:start;transition:color .1s,translate .1s}.box>p:hover{color:red}@supports (display:grid){.g{display:grid;grid:auto-flow/1fr min(20vw,90px) max-content;gap:clamp(2px,1vw,9px)}}.g>:is(a,b)::before{content:counter(c) " – ";counter-increment:c}li::marker{color:red}@media (prefers-reduced-motion:reduce){.spin{animation:none}}@container (min-width:10px){.x{color:blue}}`
      const script = `const $=(s,e=document)=>[...e.querySelectorAll(s)];addEventListener('DOMContentLoaded',()=>{const m=matchMedia('(min-width:300px)');m.addEventListener('change',()=>{});$('.box>p').forEach((p,i)=>{p.style.setProperty('--i',i);p.style.color=m.matches?'#123':'#321';p.ontransitionend=()=>{}});document.querySelector('form').addEventListener('submit',e=>e.preventDefault());const f=new FormData(document.querySelector('form'));new URLSearchParams(f).toString();history.replaceState({n:1},'');const t=document.querySelector('template').content.cloneNode(true);document.body.append(t);document.querySelector('.hero').animate([{opacity:0},{opacity:1}],{duration:200,easing:'ease-out'});performance.mark('a');performance.measure('b','a');performance.getEntriesByType('resource').length;new PerformanceObserver(()=>{}).observe({entryTypes:['mark']});structuredClone({a:[1,new Date,new Map([[1,2]])]});document.querySelector('details').open=true;document.cookie;navigator.sendBeacon;$('.box')[0].scrollTo({top:60,behavior:'smooth'});const c=new BroadcastChannel('w');c.postMessage(1);c.close()});addEventListener('load',()=>{getSelection().selectAllChildren(document.body);getSelection().removeAllRanges();new XMLSerializer().serializeToString(document.body.firstElementChild);new DOMParser().parseFromString('<a>x</a>','text/xml');parent.postMessage({n:${n}},'*')})`
      const module = `import{x}from"${url('text/javascript', 'export const x=1;export default class{}')}";const p=new Proxy({},{get:(t,k)=>Reflect.get(t,k)??x});globalThis.y=p.z;const l=await import("${url('text/javascript', 'export const q=2')}");globalThis.w=new WeakMap([[p,l.q]]);10n**20n`
      const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src * data: blob: 'unsafe-inline'; img-src * data:"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${text(4, n)}</title><link rel="stylesheet" href="${url('text/css', css)}"><link rel="preload" as="script" href="${url('text/javascript', script)}"><script defer src="${url('text/javascript', script)}"></script><script type="module" src="${url('text/javascript', module)}"></script><script type="application/ld+json">{"a":1}</script><style>.z{color:var(--b,#111)}</style></head><body><div class="top"><nav><ul><li><a href="#a">${text(2, n)}</a><li><a href="/b" rel="nofollow">${text(2, 1)}</a></ul></nav><form action="/s" method="get"><label for="q">Suche</label><input id="q" type="search" name="q" placeholder="Suchen" autocomplete="off" required><input type="hidden" name="h" value="1"><input type="checkbox" checked><input type="radio" name="r"><input type="range"><input type="email"><input type="password"><input type="number" value="3"><input type="date"><select name="s"><optgroup label="x"><option value="1" selected>eins<option>zwei</optgroup></select><button>Los</button><fieldset disabled><legend>x</legend><input type="file"></fieldset></form></div><div class="hero"><picture><source media="(min-width:1px)" srcset="${picture} 1x"><img src="${picture}" width="90" height="60" loading="lazy" decoding="async" alt="x"></picture><div class="spin">◌</div></div><main class="cols"><h1>${text(5, n)}</h1>${range(6, article).join('')}</main><table border="1"><caption>x</caption><thead><tr><th colspan="2">a<th rowspan="2">b</thead><tbody>${range(12, (i) => `<tr><td>${i}<td>${text(3, i)}<td align="right">${i * n}`).join('')}</tbody></table><div class="box">${range(12, (i) => `<p>${text(9, i)}</p>`).join('')}</div><div class="g"><a>x</a><b>y</b><ol><li>1<li>2</ol></div><details><summary>mehr</summary><p>${text(9, 2)}</p></details><template><div class="x"><slot name="a"></slot><video muted playsinline preload="none"></video></div></template><dialog>x</dialog><noscript>x</noscript><iframe src="about:blank" hidden></iframe><!-- x --><p dir="rtl">${text(3, 1)}</p><pre>a\n b</pre></body></html>`
      const frame = document.createElement('iframe')
      frame.style.cssText = 'width:700px;height:500px;border:0'
      const loaded = new Promise((r) => (frame.onload = r))
      frame.srcdoc = html
      root.prepend(frame)
      await Promise.race([loaded, pause(1500)])
      await pause(200)
      frame.contentWindow?.scrollTo(0, 200)
      await pause(100)
      frame.remove()
    },
    scroll() {
      scrollTo(0, (n * 90) % 900)
      root.style.opacity = n % 2 ? 1 : 0.98
    },
  }
  // The names of the languages many sites list. Their fonts come one by one, now they are in the cache.
  if (!first)
    document.getElementById('names').textContent =
      'العربية Հայերեն বাংলা 中文 日本語 한국어 ქართული Ελληνικά ગુજરાતી עברית हिन्दी ಕನ್ನಡ ខ្មែរ ລາວ മലയാളം မြန်မာဘာသာ ਪੰਜਾਬੀ Русский සිංහල தமிழ் తెలుగు ไทย አማርኛ → ✓ ★ ● 😀 👍 ❤️'
  new MutationObserver((list) => list.length).observe(root, { childList: true, subtree: true })
  new ResizeObserver((list) => list.length).observe(root)
  const seen = new IntersectionObserver((list) => list.length)
  const awake = () =>
    document.hidden && new Promise((r) => document.addEventListener('visibilitychange', r, { once: true }))
  void (async () => {
    while (round < rounds) {
      for (let k = 0; k < 12; k++)
        for (const step of Object.values(steps)) {
          await awake()
          const start = performance.now()
          n++
          await Promise.resolve(step()).catch?.(() => {})
          // Half of one processor at most, and room for a window that opens now
          await pause(Math.max(8, Math.min(120, performance.now() - start)))
        }
      if (root.firstElementChild) seen.observe(root.firstElementChild)
      document.title = String(++round)
    }
  })()
}
// Some 20 seconds. Three and six rounds made the first pages no faster than one.
const rounds = 2
/** Starts or continues the warm-up. */
export function warm(browser, container) {
  const [last, done] = (localStorage.getItem('warming') || '').split('\n')
  const first = last === key() ? Number(done) || 0 : 0
  const code = String(page).replaceAll('</script', '<\\/script')
  const html = `<!doctype html><html lang="de"><meta charset="utf-8"><title>${first}</title><style>body{font:15px/1.5 system-ui,sans-serif;margin:16px}.dark{background:#123;color:#eee}.card{box-shadow:0 2px 8px #0003;border:1px solid #ccc}</style><body><p id="names"></p><div id="root"></div><script>(${code})(${first},${rounds})</script>`
  const view = browser.createView({ container, html: { html, baseURL: 'https://browser-lite.invalid/' } })
  const stop = () => void view.close({ force: true })
  view.on('title', ({ title }) => {
    localStorage.setItem('warming', key() + '\n' + title)
    if (Number(title) < rounds) return
    warmed()
    localStorage.removeItem('warming')
    stop()
  })
  return { stop, pause: (value) => view.setVisible(!value) }
}

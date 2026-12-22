/** One connection per stream through the gateway, only to the host of the approved service. */
export class PrivateTransport extends EventTarget {
  connected = true
  constructor(url, ticket) {
    super()
    this.url = new URL(url)
    this.ticket = ticket
  }
  openTCP(host, port) {
    let ws,
      closed = false
    const close = (reason) => {
      if (closed) return
      closed = true
      ws?.close()
      stream.onclose?.(reason)
    }
    const stream = {
      send(data) {
        if (ws?.readyState !== 1) return close('reset')
        ws.send(data)
        const check = () => {
          if (closed) return
          if (ws.bufferedAmount > 262144) setTimeout(check, 20)
          else stream.onsent?.(data.byteLength)
        }
        queueMicrotask(check)
      },
      close: () => close('closed'),
    }
    queueMicrotask(async () => {
      if (
        this.url.hostname !== host ||
        Number(this.url.port || (this.url.protocol === 'https:' ? 443 : 80)) !== port
      )
        return close('blocked')
      try {
        const grant = await this.ticket()
        if (closed) return
        ws = new WebSocket(location.origin.replace(/^http/, 'ws') + '/private/', [
          'bos',
          'ticket.' + grant.token,
        ])
        ws.binaryType = 'arraybuffer'
        ws.onopen = () => stream.onopen?.()
        ws.onmessage = (e) => stream.ondata?.(new Uint8Array(e.data))
        ws.onclose = () => close('closed')
        ws.onerror = () => close('unreachable')
      } catch {
        close('blocked')
      }
    })
    return stream
  }
  close() {}
}

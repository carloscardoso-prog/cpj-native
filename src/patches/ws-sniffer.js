/**
 * Debug patch: logs socket.io wire payloads.
 * engine.io may stay on polling (upgrades:[]), so sniff XHR and fetch too.
 */
(() => {
  const NativeWebSocket = window.WebSocket;
  class LoggingWebSocket extends NativeWebSocket {
    constructor(...args) {
      super(...args);
      console.log('[ws-sniffer] open', args[0]);
      this.addEventListener('message', (e) => {
        if (typeof e.data === 'string') console.log('[ws-sniffer] recv', e.data.slice(0, 300));
      });
      const nativeSend = this.send.bind(this);
      this.send = (data) => {
        if (typeof data === 'string') console.log('[ws-sniffer] send', data.slice(0, 300));
        nativeSend(data);
      };
    }
  }
  window.WebSocket = LoggingWebSocket;

  const nativeOpen = XMLHttpRequest.prototype.open;
  const nativeSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__url = url;
    return nativeOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (body) {
    if (this.__url && this.__url.includes('/world/')) {
      console.log('[ws-sniffer] xhr send', this.__url, typeof body === 'string' ? body.slice(0, 300) : body);
      this.addEventListener('load', () => {
        console.log('[ws-sniffer] xhr recv', String(this.responseText).slice(0, 400));
      });
    }
    return nativeSend.call(this, body);
  };

  const nativeFetch = window.fetch;
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : input.url;
    if (url && url.includes('/world/')) {
      console.log('[ws-sniffer] fetch send', url, init && init.body ? String(init.body).slice(0, 300) : '');
    }
    return nativeFetch.apply(this, arguments);
  };
})();
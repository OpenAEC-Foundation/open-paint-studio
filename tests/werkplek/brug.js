// The bridge of the fake workplace, inside Paint's frame: `window.openaecHost` over postMessage to the page around it
// (gast.js). The frame has an opaque origin, so that page cannot set the host from outside; the host inserts this script
// before the bundle (server.mjs). Protocol after the werkplek-sandbox of Open Calc Studio:
//   request  { werkplek: 1, id, soort, ...fields }    answer { werkplek: 1, antwoord: id, ok, waarde | fout, code? }
//   to the page: open, opslaan, opslaan_als, lijst, versies; from the page: app.tools, app.definities, app.run, voorkeuren.
// It also reports CSP violations and uncaught errors in the frame (soort csp / fout), so the test can count them.
(function () {
  'use strict';
  if (window.parent === window) return;
  var params = new URLSearchParams(location.hash.replace(/^#/, ''));
  var ouder = params.get('ouder');
  if (!ouder) return;
  var next = 1, waiting = new Map();
  function send(message, transfer) { message.werkplek = 1; window.parent.postMessage(message, ouder, transfer || []); }
  function request(soort, fields, transfer) {
    return new Promise(function (resolve, reject) {
      var id = next++;
      waiting.set(id, { resolve: resolve, reject: reject });
      var message = { id: id, soort: soort };
      for (var key in fields) if (fields[key] !== undefined) message[key] = fields[key];
      send(message, transfer);
    });
  }
  function ownBuffer(bytes) {
    if (bytes instanceof ArrayBuffer) return bytes.slice(0);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  }
  var host = {
    taal: params.get('taal') || undefined,
    thema: params.get('thema') || undefined,
    initialFileId: params.get('bestand') || undefined,
    open: function (id, version) {
      return request('open', { bestand: id, versie: version }).then(function (v) { return { id: v.bestand, name: v.naam, version: v.versie, readOnly: v.alleen_lezen, bytes: v.bytes }; });
    },
    save: function (bytes, options) {
      var buffer = ownBuffer(bytes);
      var answer = options.id
        ? request('opslaan', { bestand: options.id, verwachte_versie: options.expectedVersion, bytes: buffer }, [buffer])
        : request('opslaan_als', { naam: options.name, bytes: buffer }, [buffer]);
      return answer.then(function (v) { return { id: v.bestand, name: v.naam, version: v.versie }; });
    },
    list: function () { return request('lijst', {}); },
    versions: function (id) { return request('versies', { bestand: id }); },
  };
  window.openaecHost = host;

  window.addEventListener('message', function (event) {
    if (event.source !== window.parent || event.origin !== ouder) return;
    var d = event.data;
    if (!d || d.werkplek !== 1) return;
    if (typeof d.antwoord === 'number') {
      var w = waiting.get(d.antwoord);
      if (!w) return;
      waiting.delete(d.antwoord);
      if (d.ok) w.resolve(d.waarde);
      else { var error = new Error(d.fout); if (d.code) error.code = d.code; w.reject(error); }
      return;
    }
    if (d.soort === 'voorkeuren') {
      host.taal = d.taal; host.thema = d.thema;
      window.dispatchEvent(new Event('openaec-host-preferences'));
      return;
    }
    if (typeof d.soort === 'string' && d.soort.indexOf('app.') === 0) {
      Promise.resolve().then(function () {
        var app = window.__OPDS_APP__;
        if (!app) throw new Error('geen_app');
        if (d.soort === 'app.tools') return app.tools();
        if (d.soort === 'app.definities') return app.definitions();
        return app.run(d.naam, d.argumenten || {});
      }).then(function (waarde) { send({ antwoord: d.id, ok: true, waarde: waarde }); },
        function (error) { send({ antwoord: d.id, ok: false, fout: error && error.message ? error.message : String(error) }); });
    }
  });
  document.addEventListener('securitypolicyviolation', function (e) { send({ soort: 'csp', richtlijn: e.violatedDirective, adres: e.blockedURI }); });
  window.addEventListener('error', function (e) { send({ soort: 'fout', melding: String(e.message) }); });
  window.addEventListener('unhandledrejection', function (e) { send({ soort: 'fout', melding: String(e.reason && e.reason.message || e.reason) }); });
  send({ soort: 'hallo' });
})();


(function () {
  'use strict';
  window.__homolog = { logs: [] };
  var _log = console.error.bind(console);
  console.error = function () {
    try { window.__homolog.logs.push(Array.prototype.slice.call(arguments).join(' ')); } catch (e) {}
    return _log.apply(null, arguments);
  };
  window.__log = function (m) { window.__homolog.logs.push(String(m)); };

  // envelopa CDSinhoRenderer.criar no momento em que o UMD o define
  (function () {
    var _r;
    Object.defineProperty(window, 'CDSinhoRenderer', {
      configurable: true,
      get: function () { return _r; },
      set: function (v) {
        try {
          if (v && v.criar && !v.__wrapped) {
            var origCriar = v.criar;
            v.criar = function (container, opcoes) {
              try {
                if (window.THREE && THREE.WebGLRenderer && !THREE.WebGLRenderer.__cdsWrapped) {
                  var OrigWR = THREE.WebGLRenderer;
                  var Wrapped = function (opts) {
                    var r = new OrigWR(opts);
                    var origRender = r.render;
                    r.render = function () {
                      var t0 = performance.now();
                      var ret = origRender.apply(this, arguments);
                      var ms = performance.now() - t0;
                      var s = window.__renderStats;
                      s.count++; s.totalMs += ms; if (ms > s.maxMs) s.maxMs = ms;
                      var sz = this.domElement.width + 'x' + this.domElement.height;
                      s.perSize = s.perSize || {};
                      s.perSize[sz] = (s.perSize[sz] || 0) + 1;
                      if ((s.perSize[sz] % 12) === 0) {
                        try {
                          window.__frames = window.__frames || [];
                          window.__frames.push({
                            t: Math.round(performance.now()),
                            w: this.domElement.width, h: this.domElement.height,
                            url: this.domElement.toDataURL('image/png')
                          });
                          if (window.__frames.length > 300) window.__frames.splice(0, window.__frames.length - 300);
                        } catch (e) { /* noop */ }
                      }
                      return ret;
                    };
                    return r;
                  };
                  Wrapped.prototype = OrigWR.prototype;
                  THREE.WebGLRenderer = Wrapped;
                  THREE.WebGLRenderer.__cdsWrapped = true;
                  window.__renderStats = { count: 0, totalMs: 0, maxMs: 0, perSize: {} };
                  window.__log('render instrumentado');
                }
              } catch (e) { window.__log('patch render erro: ' + e.message); }
              return origCriar(container, opcoes);
            };
            v.__wrapped = true;
            window.__log('CDSinhoRenderer.criar envolvido');
          }
        } catch (e) { window.__log('wrap renderer erro: ' + e.message); }
        _r = v;
      }
    });
  })();

  window.__diagCanvas = {};
  window.__diag = function () {
    try {
      if (!window.__diagCanvas.c) window.__diagCanvas.c = document.createElement('canvas');
      var gl = window.__diagCanvas.gl || (window.__diagCanvas.gl = window.__diagCanvas.c.getContext('webgl'));
      var fab = document.getElementById('cdsCopilotoFab');
      var fb = fab && fab.querySelector('.fab-fallback');
      var slot = fab && fab.querySelector('.cdsinho-3d-slot');
      var wrap = slot && slot.querySelector('.cdsinho-3d');
      var canvas = wrap && wrap.querySelector('canvas');
      var inst = (window.CDSinho3D && CDSinho3D._instancias) ? CDSinho3D._instancias() : [];
      var vivo = fab && fab._cdsinhoVivo ? fab._cdsinhoVivo : null;
      var nfce = document.querySelector('#cdsinhoNfceSlot .cdsinho-3d canvas');
      var empresa = null;
      try { empresa = localStorage.getItem('cds_empresa_id'); } catch (e) {}
      return {
        url: location.pathname,
        webgl: !!gl,
        glRenderer: gl ? gl.getParameter(gl.RENDERER) : null,
        docHidden: document.hidden,
        fabExiste: !!fab,
        fallbackDisplay: fb ? getComputedStyle(fb).display : null,
        slotIndisponivel: slot ? slot.classList.contains('cdsinho-3d--indisponivel') : null,
        slotPronto: slot ? slot.classList.contains('cdsinho-3d--pronto') : null,
        canvasExiste: !!canvas,
        canvasSize: canvas ? (canvas.width + 'x' + canvas.height) : null,
        instancias: inst.length,
        renderStats: window.__renderStats ? {
          count: window.__renderStats.count,
          avgMs: window.__renderStats.count ? +(window.__renderStats.totalMs / window.__renderStats.count).toFixed(3) : null,
          perSize: window.__renderStats.perSize || {}
        } : null,
        vivo: vivo ? { interno: vivo.estadoInterno(), ocupado: vivo.ocupado() } : null,
        nfceCanvas: !!nfce,
        empresaId: empresa,
        title: document.title
      };
    } catch (e) { return { erro: String(e) }; }
  };

  window.__vivoTimeline = [];
  setInterval(function () {
    try {
      var fab = document.getElementById('cdsCopilotoFab');
      var v = fab && fab._cdsinhoVivo;
      if (!v) return;
      var est = v.estadoInterno();
      var ult = window.__vivoTimeline[window.__vivoTimeline.length - 1];
      if (!ult || ult.estado !== est) {
        window.__vivoTimeline.push({ t: Math.round(performance.now()), estado: est });
      }
    } catch (e) { /* noop */ }
  }, 250);

  window.__rafCount = 0;
  (function rafProbe() { window.__rafCount++; requestAnimationFrame(rafProbe); })();
})();

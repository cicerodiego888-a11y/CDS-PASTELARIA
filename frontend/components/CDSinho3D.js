/**
 * CDSinho3D — fachada do mascote 3D do CDS Sistemas.
 *
 * Carrega three.js/GLTFLoader/SkeletonUtils sob demanda (uma vez).
 * Suporta MÚLTIPLAS instâncias independentes (ex.: FAB vivo + alerta NFC-e)
 * — cada exibir() retorna um api próprio com destruir() escopado.
 * definirEstado()/estadoAtual() atuam na instância mais recente (destaque).
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CDSinho3D = api;
}(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  const LIBS = [
    '/lib/three/three.min.js?v=cdsinho-20261212-01',
    '/lib/three/GLTFLoader.js?v=cdsinho-20261212-01',
    '/lib/three/SkeletonUtils.js?v=cdsinho-20261212-01',
    '/components/cdsinho3d/CDSinhoAnimationController.js?v=cdsinho-20261212-01',
    '/components/cdsinho3d/CDSinhoRenderer.js?v=cdsinho-20261212-01',
    '/components/cdsinho3d/CDSinhoVivo.js?v=cdsinho-20261212-01'
  ];

  let carregamento = null;
  const instancias = new Set(); // {el, api, container, marcador}

  function carregarScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = false;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('Falha ao carregar ' + src));
      document.head.appendChild(s);
    });
  }

  function garantirBibliotecas() {
    if (root.THREE && root.THREE.GLTFLoader && root.CDSinhoRenderer) {
      return Promise.resolve();
    }
    if (!carregamento) {
      carregamento = LIBS.reduce((p, src) => p.then(() => carregarScript(src)), Promise.resolve())
        .catch((e) => { carregamento = null; throw e; });
    }
    return carregamento;
  }

  function disponivel() {
    return !!(root.THREE && root.CDSinhoRenderer);
  }

  function instanciaDestaque() {
    // última criada ainda viva
    let ultima = null;
    instancias.forEach((i) => { ultima = i; });
    return ultima;
  }

  function removerInstancia(inst) {
    if (!inst || !instancias.has(inst)) return;
    instancias.delete(inst);
    try { if (inst.api && inst.api.destruir) inst.api.destruir(); } catch (_e) { /* noop */ }
    if (inst.marcador && inst.marcador.parentNode) inst.marcador.parentNode.removeChild(inst.marcador);
  }

  /**
   * Exibe o CDSinho animado dentro de `container` (nova instância).
   * opcoes: { estado?, altura?, urlModelo?, transicao?, aoPronto?, aoErro? }
   * Retorna api { definirEstado, estado, pronto, destruir }.
   */
  function exibir(container, opcoes) {
    const cfg = opcoes || {};
    if (!container) return null;

    const marcador = document.createElement('div');
    marcador.className = 'cdsinho-3d-slot';
    marcador.style.width = '100%';
    marcador.style.height = cfg.altura || '120px';
    container.appendChild(marcador);

    const registro = { el: marcador, marcador, api: null, container };
    instancias.add(registro);

    const apiLocal = {
      el: marcador,
      definirEstado(estado) {
        if (registro.api && registro.api.definirEstado) registro.api.definirEstado(estado);
      },
      estado() {
        return registro.api && registro.api.estado ? registro.api.estado() : 'carregando';
      },
      controller() { return registro.api && registro.api.controller ? registro.api.controller() : null; },
      pronto: null,
      destruir() { removerInstancia(registro); }
    };

    garantirBibliotecas().then(() => {
      if (!instancias.has(registro)) return; // destruída antes de carregar
      const inst = root.CDSinhoRenderer.criar(marcador, {
        urlModelo: cfg.urlModelo,
        altura: cfg.altura,
        estadoInicial: cfg.estado || 'idle',
        transicao: cfg.transicao,
        transicoes: cfg.transicoes,
        aoPronto: cfg.aoPronto,
        aoErro: (err) => {
          marcador.classList.add('cdsinho-3d--indisponivel');
          if (cfg.aoErro) cfg.aoErro(err);
        }
      });
      if (!inst) {
        console.error('[CDSinho3D] Renderizador indisponível (CDSinhoRenderer.criar retornou null).');
        marcador.classList.add('cdsinho-3d--indisponivel');
        instancias.delete(registro);
        if (cfg.aoErro) cfg.aoErro(new Error('Renderizador indisponível.'));
        return;
      }
      registro.api = inst;
      apiLocal.pronto = inst.pronto;
      inst.pronto.then((ctrl) => {
        if (ctrl && instancias.has(registro)) marcador.classList.add('cdsinho-3d--pronto');
      }).catch(() => {});
    }).catch((err) => {
      console.error('[CDSinho3D] Falha ao carregar bibliotecas do mascote:', err && err.message ? err.message : err);
      marcador.classList.add('cdsinho-3d--indisponivel');
      instancias.delete(registro);
      if (cfg.aoErro) cfg.aoErro(err);
    });

    return apiLocal;
  }

  /** Destrói a instância mais recente (destaque) — compat. */
  function destruirInstanciaAlvo(alvo) {
    if (alvo && instancias.has(alvo)) { removerInstancia(alvo); return; }
    const d = instanciaDestaque();
    if (d) removerInstancia(d);
  }

  function destruirTudo() {
    instancias.forEach((i) => removerInstancia(i));
    instancias.clear();
  }

  /** Atalho: define estado na instância mais recente. */
  function definirEstado(estado) {
    const d = instanciaDestaque();
    if (d && d.api && d.api.definirEstado) {
      d.api.definirEstado(estado);
      return true;
    }
    return false;
  }

  function estadoAtual() {
    const d = instanciaDestaque();
    return d && d.api ? d.api.estado() : null;
  }

  function _resetParaTeste() {
    destruirTudo();
    carregamento = null;
  }

  return {
    exibir,
    destruir: destruirTudo,
    destruirInstancia: destruirInstanciaAlvo,
    definirEstado,
    estadoAtual,
    disponivel,
    garantirBibliotecas,
    _resetParaTeste,
    _instancias: () => Array.from(instancias)
  };
}));

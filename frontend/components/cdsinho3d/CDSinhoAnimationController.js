/**
 * CDSinhoAnimationController — máquina de estados das animações do CDSinho.
 *
 * UMD: funciona no browser (window.CDSinhoAnimationController) e em
 * Node (module.exports) para testes. Não depende de THREE diretamente —
 * opera sobre "actions" no formato THREE.AnimationAction (duck typing):
 * fadeIn/fadeOut/play/stop/reset/setLoop/clampWhenFinished.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CDSinhoAnimationController = api;
}(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const TRANSICAO_PADRAO = 0.28; // segundos de crossfade
  const LOOP_REPEAT = 2201;
  const LOOP_ONCE = 2200;

  const ESTADOS_VALIDOS = ['idle', 'waiting', 'success', 'error', 'sleeping', 'waking'];
  const APELIDOS = {
    ocioso: 'idle', idle: 'idle',
    aguardando: 'waiting', waiting: 'waiting', espera: 'waiting',
    sucesso: 'success', success: 'success', autorizado: 'success', autorizada: 'success',
    erro: 'error', error: 'error', rejeitado: 'error', rejeitada: 'error',
    nao_confirmado: 'error', unconfirmed: 'error', timeout: 'error',
    dormindo: 'sleeping', sleeping: 'sleeping', sono: 'sleeping', dorme: 'sleeping',
    despertando: 'waking', waking: 'waking', acordando: 'waking', acordar: 'waking'
  };
  // Estados one-shot que retornam ao idle ao concluir
  const ESTADOS_FINAIS = { success: true, error: true, waking: true };
  // Transições mais lentas para poses distantes (deitar/levantar)
  const TRANSICOES_PADRAO = { sleeping: 1.4, waking: 0.7 };

  function normalizarEstado(estado) {
    const chave = String(estado || '').trim().toLowerCase();
    return APELIDOS[chave] || null;
  }

  /**
   * @param {Object} acoes  { idle, waiting, success, error } → action-like
   * @param {Object} opcoes { transicao?, loopOnceAutomatico?, onEstado? }
   */
  function criarControlador(acoes, opcoes) {
    const cfg = opcoes || {};
    const transicaoBase = Number.isFinite(cfg.transicao) ? cfg.transicao : TRANSICAO_PADRAO;
    const transicoes = Object.assign({}, TRANSICOES_PADRAO, cfg.transicoes || {});
    const voltarAoIdle = cfg.voltarAoIdle !== false;

    function duracaoTransicao(estado) {
      const d = Number(transicoes[estado]);
      return Number.isFinite(d) && d >= 0 ? d : transicaoBase;
    }

    let atual = null;          // { nome, acao }
    let estadoEfetivo = 'idle';
    let destruido = false;
    const ouvintes = {};

    function emitir(nome, payload) {
      (ouvintes[nome] || []).slice().forEach((fn) => {
        try { fn(payload); } catch (_e) { /* listener não derruba o controlador */ }
      });
    }

    function safe(fn) { try { if (typeof fn === 'function') fn(); } catch (_e) { /* noop */ } }

    function configurarLoop(acao, estado) {
      if (!acao || typeof acao.setLoop !== 'function') return;
      const final = !!ESTADOS_FINAIS[estado];
      safe(() => acao.setLoop(final ? LOOP_ONCE : LOOP_REPEAT, final ? 1 : Infinity));
      if ('clampWhenFinished' in acao) acao.clampWhenFinished = final;
    }

    function tocar(estado) {
      const alvo = acoes[estado];
      if (!alvo || !alvo.play) return false;
      const anterior = atual;
      if (anterior && anterior.acao === alvo) return true;

      const fade = duracaoTransicao(estado);
      configurarLoop(alvo, estado);
      safe(() => alvo.reset && alvo.reset());
      safe(() => alvo.fadeIn && alvo.fadeIn(fade));
      safe(() => alvo.play());
      if (anterior && anterior.acao && anterior.acao !== alvo) {
        safe(() => anterior.acao.fadeOut && anterior.acao.fadeOut(fade));
      }
      atual = { nome: estado, acao: alvo };
      estadoEfetivo = estado;
      emitir('estado', { estado, anterior: anterior ? anterior.nome : null });
      return true;
    }

    function definirEstado(estado) {
      if (destruido) return { ok: false, motivo: 'controlador_destruido' };
      const alvo = normalizarEstado(estado);
      if (!alvo) return { ok: false, motivo: 'estado_invalido', estado: String(estado || '') };
      if (alvo === estadoEfetivo && atual) return { ok: true, alterado: false, estado: alvo };
      const mudou = tocar(alvo);
      return { ok: mudou !== false, alterado: true, estado: alvo };
    }

    /**
     * Chamado quando uma action avisa 'finished' (via mixer).
     * Estados finais (success/error) retornam para idle automaticamente.
     */
    function notificarConcluida(acao) {
      if (!atual || atual.acao !== acao) return { tratado: false };
      const nome = atual.nome;
      if (ESTADOS_FINAIS[nome] && voltarAoIdle) {
        tocar('idle');
        return { tratado: true, estado: 'idle', apos: nome };
      }
      return { tratado: false, estado: nome };
    }

    function estado() { return estadoEfetivo; }

    function pausarTudo() {
      Object.keys(acoes || {}).forEach((k) => safe(() => acoes[k].stop && acoes[k].stop()));
      atual = null;
    }

    function destruir() {
      destruido = true;
      pausarTudo();
      Object.keys(ouvintes).forEach((k) => { ouvintes[k] = []; });
    }

    function on(nome, fn) {
      if (typeof fn !== 'function') return;
      ouvintes[nome] = ouvintes[nome] || [];
      ouvintes[nome].push(fn);
    }

    return {
      definirEstado,
      estado,
      notificarConcluida,
      pausarTudo,
      destruir,
      on,
      ESTADOS_VALIDOS,
      _interno: { normalizarEstado, transicao: transicaoBase, duracaoTransicao, ESTADOS_FINAIS }
    };
  }

  return { criarControlador, normalizarEstado, ESTADOS_VALIDOS, TRANSICAO_PADRAO };
}));

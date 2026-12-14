/**
 * CDSinhoVivo — comportamento "sempre vivo" do mascote flutuante.
 *
 * Máquina de estados:
 *   acordado --(10s sem interação)--> dormindo --(toque)--> despertando --> acordado
 *
 * Regras:
 * - Interações válidas: clique, toque, tecla, rolagem, interação com controles.
 *   Movimento simples do mouse NÃO conta.
 * - Estados especiais (waiting/success/error) têm prioridade: o sono não
 *   inicia enquanto a animação especial estiver ativa; ao terminar, o
 *   controle de inatividade recomeça do zero.
 * - Documento oculto: temporizador suspenso; sono nunca inicia oculto.
 * - Um único temporizador; listeners removidos no destruir().
 *
 * UMD + injeção de dependências para testes em Node (agendar/cancelar/visivel).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CDSinhoVivo = api;
}(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const INACTIVIDADE_PADRAO_MS = 10000;
  const ESTADOS_ESPECIAIS = { waiting: true, success: true, error: true };
  const DURACAO_DESPERTAR_MS = 3400; // waking = 3.0s + margem

  /**
   * @param {Object} opcoes
   *   api: { definirEstado(estado), estado() } — instância CDSinho3D
   *   inatividadeMs: tempo sem interação até dormir (default 10000)
   *   agendar(fn,ms)/cancelar(id): scheduler injetável (default setTimeout)
   *   visivel(): () => bool — default document.hidden inverso
   *   escutar?: função(opcoes) que registra listeners reais e retorna unbind
   */
  function criarVivo(opcoes) {
    const cfg = opcoes || {};
    const apiInst = cfg.api || null;
    const ms = Number.isFinite(cfg.inatividadeMs) ? cfg.inatividadeMs : INACTIVIDADE_PADRAO_MS;
    const agendar = cfg.agendar || ((fn, t) => setTimeout(fn, t));
    const cancelar = cfg.cancelar || ((id) => clearTimeout(id));
    const visivelFn = cfg.visivel || (() => (typeof document === 'undefined' ? true : !document.hidden));

    let timerSono = null;
    let timerDespertar = null;
    let syncRetries = 0;
    let interno = 'acordado'; // 'acordado' | 'dormindo' | 'despertando'
    let morto = false;
    let unbind = null;
    const ouvintes = {};

    function emitir(nome, payload) {
      (ouvintes[nome] || []).slice().forEach((fn) => { try { fn(payload); } catch (_e) { /* noop */ } });
    }

    function estadoApi() {
      try { return apiInst && apiInst.estado ? apiInst.estado() : null; } catch (_e) { return null; }
    }

    function ocupado() {
      return !!ESTADOS_ESPECIAIS[estadoApi()];
    }

    function limparTimers() {
      if (timerSono != null) { cancelar(timerSono); timerSono = null; }
      if (timerDespertar != null) { cancelar(timerDespertar); timerDespertar = null; }
    }

    function agendarSono() {
      if (timerSono != null) cancelar(timerSono);
      timerSono = agendar(() => {
        timerSono = null;
        tickSono();
      }, ms);
    }

    function tickSono() {
      if (morto) return;
      // nunca dormir oculto, durante animação especial ou antes do modelo carregar
      if (!visivelFn()) return;
      const e = estadoApi();
      if (e === 'carregando') { agendarSono(); return; }
      if (ocupado()) { agendarSono(); return; }
      if (interno !== 'acordado') return;
      interno = 'dormindo';
      try { apiInst.definirEstado && apiInst.definirEstado('sleeping'); } catch (_e) { /* noop */ }
      emitir('dormindo');
    }

    function dormir() { tickSono(); }

    function acordar() {
      if (interno !== 'dormindo') return false;
      interno = 'despertando';
      syncRetries = 0;
      try { apiInst.definirEstado && apiInst.definirEstado('waking'); } catch (_e) { /* noop */ }
      emitir('despertando');
      // fim do clipe waking → volta ao controle normal
      if (timerDespertar != null) cancelar(timerDespertar);
      timerDespertar = agendar(() => {
        timerDespertar = null;
        sincronizar();
      }, DURACAO_DESPERTAR_MS);
      return true;
    }

    function sincronizar() {
      if (morto) return;
      const e = estadoApi();
      // despertando: volta ao normal quando o clipe waking concluir (idle/sleeping).
      // Se ainda estiver 'waking', re-tenta — sem isso o ciclo trava para sempre.
      if (interno === 'despertando') {
        if (e === 'idle' || e === 'sleeping') {
          interno = 'acordado';
          emitir('acordado');
        } else if (syncRetries < 40) {
          syncRetries++;
          if (timerDespertar != null) cancelar(timerDespertar);
          timerDespertar = agendar(sincronizar, 400);
          return;
        } else {
          // desiste após ~16s: não deixa o mascote preso em 'despertando'
          interno = 'acordado';
          emitir('acordado');
        }
      }
      // dormindo mas animação não pegou (fallback): tenta de novo uma vez
      if (interno === 'dormindo' && e === 'idle') {
        interno = 'acordado';
        emitir('acordado');
      }
      if (interno === 'acordado' && visivelFn() && !ocupado()) agendarSono();
    }

    /**
     * Interação válida do usuário (clique/toque/tecla/rolagem/controle).
     * NÃO usar para mousemove.
     */
    function interacao() {
      if (morto) return { tratado: false };
      if (ocupado()) return { tratado: false, ocupado: true };
      if (interno === 'dormindo') {
        acordar();
        return { tratado: true, acordou: true };
      }
      if (interno === 'acordado') {
        agendarSono();
        return { tratado: true, dormiu: false };
      }
      // despertando: apenas registra atividade; não duplica despertar
      agendarSono();
      return { tratado: true };
    }

    function aoVisibilidade() {
      if (morto) return;
      if (!visivelFn()) {
        limparTimers(); // suspenso: sono não inicia oculto
      } else {
        sincronizar();
      }
    }

    function iniciar() {
      if (morto || timerSono != null || interno !== 'acordado') return;
      agendarSono();
    }

    function destruir() {
      if (morto) return;
      morto = true;
      limparTimers();
      if (unbind) { try { unbind(); } catch (_e) { /* noop */ } unbind = null; }
      Object.keys(ouvintes).forEach((k) => { ouvintes[k] = []; });
    }

    function on(nome, fn) {
      if (typeof fn !== 'function') return;
      ouvintes[nome] = ouvintes[nome] || [];
      ouvintes[nome].push(fn);
    }

    // estado interno exposto para testes/diagnóstico
    function estadoInterno() { return interno; }

    // vincularEventos registra aqui o cleanup real dos listeners do DOM
    function definirUnbind(fn) { unbind = typeof fn === 'function' ? fn : null; }

    return {
      interacao,
      dormir,
      acordar,
      sincronizar,
      iniciar,
      aoVisibilidade,
      estadoInterno,
      ocupado,
      destruir,
      on,
      _definirUnbind: definirUnbind,
      _interno: { ms, DURACAO_DESPERTAR_MS }
    };
  }

  /**
   * Versão browser: vincula listeners reais.
   * alvos: { elemento (clique/toque no mascote), documento?, janela? }
   * Não registra mousemove (movimento simples não conta como interação).
   */
  function vincularEventos(vivo, alvos) {
    const a = alvos || {};
    const doc = a.documento || (typeof document !== 'undefined' ? document : null);
    const win = a.janela || (typeof window !== 'undefined' ? window : null);
    const el = a.elemento || null;
    if (!doc && !el) return null;

    const handlerInteracao = () => vivo.interacao();
    const handlerVis = () => vivo.aoVisibilidade();

    const limpos = [];
    const ouvir = (alvo, tipo, fn, opcoes) => {
      if (!alvo || !alvo.addEventListener) return;
      alvo.addEventListener(tipo, fn, opcoes || false);
      limpos.push(() => alvo.removeEventListener(tipo, fn, opcoes || false));
    };

    if (el) {
      ouvir(el, 'pointerdown', handlerInteracao);
      ouvir(el, 'click', handlerInteracao);
      ouvir(el, 'touchstart', handlerInteracao, { passive: true });
    }
    if (doc) {
      ouvir(doc, 'click', handlerInteracao, true);
      ouvir(doc, 'keydown', handlerInteracao, true);
      ouvir(doc, 'touchstart', handlerInteracao, { passive: true, capture: true });
      ouvir(doc, 'scroll', handlerInteracao, { passive: true, capture: true });
      ouvir(doc, 'visibilitychange', handlerVis);
    }
    if (win) {
      ouvir(win, 'focus', handlerInteracao);
    }

    vivo.iniciar();
    const unbind = () => limpos.forEach((fn) => fn());
    // garante que destruir() remova os listeners do DOM
    if (vivo && typeof vivo._definirUnbind === 'function') vivo._definirUnbind(unbind);
    return unbind;
  }

  return { criarVivo, vincularEventos, INACTIVIDADE_PADRAO_MS, ESTADOS_ESPECIAIS };
}));

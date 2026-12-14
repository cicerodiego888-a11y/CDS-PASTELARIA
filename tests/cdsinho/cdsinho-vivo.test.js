'use strict';

/**
 * CDSinhoVivo — máquina de estados de vida do mascote flutuante.
 * Sono após 10s sem interação; despertar ao toque; prioridade de estados
 * especiais (waiting/success/error); suspensão quando oculto.
 * Sem WebGL, sem banco, sem DOM real — scheduler e api injetados.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
global.self = global;
global.window = global;
const Vivo = require(path.join(ROOT, 'frontend/components/cdsinho3d/CDSinhoVivo.js'));

// ---------- Fakes ----------

function schedulerFake() {
  let agora = 0, proximo = 1;
  const timers = new Map();
  return {
    agendar(fn, ms) { const id = proximo++; timers.set(id, { fn, vence: agora + ms }); return id; },
    cancelar(id) { timers.delete(id); },
    avancar(ms) {
      const fim = agora + ms;
      for (;;) {
        let alvo = null;
        timers.forEach((t, id) => {
          if (t.vence <= fim && (!alvo || t.vence < alvo.t.vence)) alvo = { id, t };
        });
        if (!alvo) break;
        agora = alvo.t.vence;
        timers.delete(alvo.id);
        alvo.t.fn();
      }
      agora = fim;
    },
    get tamanho() { return timers.size; }
  };
}

function apiFake(estadoInicial = 'idle') {
  let estado = estadoInicial;
  const chamadas = [];
  return {
    chamadas,
    definirEstado(e) { chamadas.push('definir:' + e); estado = e; },
    estado() { return estado; },
    _setEstado(e) { estado = e; },
    destruir() { chamadas.push('destruir'); }
  };
}

function elementoFake() {
  const ouvintes = {};
  return {
    ouvintes,
    addEventListener(t, fn) { (ouvintes[t] = ouvintes[t] || []).push(fn); },
    removeEventListener(t, fn) {
      ouvintes[t] = (ouvintes[t] || []).filter(f => f !== fn);
    },
    disparar(t, ev) { (ouvintes[t] || []).forEach(f => f(ev || {})); }
  };
}

function documentoFake() {
  const ouvintes = {};
  return {
    ouvintes,
    addEventListener(t, fn) { (ouvintes[t] = ouvintes[t] || []).push(fn); },
    removeEventListener(t, fn) {
      ouvintes[t] = (ouvintes[t] || []).filter(f => f !== fn);
    },
    disparar(t, ev) { (ouvintes[t] || []).forEach(f => f(ev || {})); }
  };
}

function montar(opts) {
  opts = opts || {};
  const api = opts.api || apiFake();
  const sched = opts.scheduler || schedulerFake();
  const elemento = opts.elemento !== undefined ? opts.elemento : elementoFake();
  const documento = opts.documento !== undefined ? opts.documento : documentoFake();
  const vivo = Vivo.criarVivo({
    api,
    inatividadeMs: opts.inatividadeMs,
    agendar: sched.agendar,
    cancelar: sched.cancelar,
    visivel: opts.visivel
  });
  Vivo.vincularEventos(vivo, { elemento, documento, janela: null });
  return { vivo, api, sched, elemento, documento };
}

const sleeps = (api) => api.chamadas.filter(c => c === 'definir:sleeping').length;
const wakings = (api) => api.chamadas.filter(c => c === 'definir:waking').length;

// ---------- Testes ----------

describe('CDSinhoVivo — máquina de estados', () => {
  it('inicia acordado com um único timer de inatividade', () => {
    const { vivo, sched } = montar();
    assert.equal(vivo.estadoInterno(), 'acordado');
    assert.equal(sched.tamanho, 1, 'um timer de inatividade');
    vivo.destruir();
  });

  it('dorme após exatamente 10s sem interação e toca sleeping', () => {
    const { vivo, api, sched } = montar();
    sched.avancar(9999);
    assert.equal(sleeps(api), 0);
    sched.avancar(1);
    assert.equal(sleeps(api), 1);
    assert.equal(vivo.estadoInterno(), 'dormindo');
    vivo.destruir();
  });

  it('clique reinicia o temporizador (não dorme aos 10s originais)', () => {
    const { vivo, api, sched, documento } = montar();
    sched.avancar(8000);
    documento.disparar('click');
    sched.avancar(8000);
    assert.equal(sleeps(api), 0);
    sched.avancar(2000);
    assert.equal(sleeps(api), 1);
    vivo.destruir();
  });

  it('toque (touchstart) também reinicia o temporizador', () => {
    const { vivo, api, sched, documento } = montar();
    sched.avancar(8000);
    documento.disparar('touchstart');
    sched.avancar(8000);
    assert.equal(sleeps(api), 0);
    vivo.destruir();
  });

  it('keydown e scroll reiniciam o temporizador', () => {
    for (const tipo of ['keydown', 'scroll']) {
      const { vivo, api, sched, documento } = montar();
      sched.avancar(9000);
      documento.disparar(tipo);
      sched.avancar(9000);
      assert.equal(sleeps(api), 0, tipo);
      vivo.destruir();
    }
  });

  it('pointerdown no próprio elemento conta como interação', () => {
    const { vivo, api, sched, elemento } = montar();
    sched.avancar(9000);
    elemento.disparar('pointerdown');
    sched.avancar(9000);
    assert.equal(sleeps(api), 0);
    vivo.destruir();
  });

  it('toque no mascote dormindo → waking → idle → novo ciclo de sono', () => {
    const { vivo, api, sched, elemento } = montar();
    sched.avancar(10000);
    assert.equal(vivo.estadoInterno(), 'dormindo');
    elemento.disparar('pointerdown');
    assert.equal(wakings(api), 1);
    assert.equal(vivo.estadoInterno(), 'despertando');
    // clique repetido durante o despertar não duplica animação
    elemento.disparar('click');
    assert.equal(wakings(api), 1);
    // clipe termina → controller volta a idle; timer do despertar sincroniza
    api._setEstado('idle');
    sched.avancar(3400);
    assert.equal(vivo.estadoInterno(), 'acordado');
    sched.avancar(10000);
    assert.equal(sleeps(api), 2);
    vivo.destruir();
  });

  it('nunca dorme durante animação especial (waiting/success/error)', () => {
    for (const especial of ['waiting', 'success', 'error']) {
      const api = apiFake('idle');
      const { vivo, sched } = montar({ api });
      api._setEstado(especial);
      sched.avancar(60000);
      assert.equal(sleeps(api), 0, especial);
      assert.equal(vivo.estadoInterno(), 'acordado');
      // ao voltar ao idle, o controle de inatividade recomeça
      api._setEstado('idle');
      sched.avancar(11000);
      assert.equal(sleeps(api), 1, especial);
      vivo.destruir();
    }
  });

  it('não dorme enquanto a janela está oculta; retoma ao voltar', () => {
    let visivel = true;
    const { vivo, api, sched, documento } = montar({ visivel: () => visivel });
    visivel = false;
    sched.avancar(60000);
    assert.equal(sleeps(api), 0);
    assert.equal(vivo.estadoInterno(), 'acordado');
    visivel = true;
    documento.disparar('visibilitychange');
    sched.avancar(10000);
    assert.equal(sleeps(api), 1);
    vivo.destruir();
  });

  it('não dorme antes do modelo carregar (carregando)', () => {
    const api = apiFake('carregando');
    const { vivo, sched } = montar({ api });
    sched.avancar(60000);
    assert.equal(sleeps(api), 0);
    api._setEstado('idle');
    sched.avancar(11000);
    assert.equal(sleeps(api), 1);
    vivo.destruir();
  });

  it('dormir() e acordar() manuais funcionam', () => {
    const { vivo, api } = montar();
    vivo.dormir();
    assert.equal(vivo.estadoInterno(), 'dormindo');
    vivo.acordar();
    assert.equal(vivo.estadoInterno(), 'despertando');
    assert.equal(wakings(api), 1);
    vivo.destruir();
  });

  it('sem timers/listeners duplicados após múltiplas interações; destroy limpa tudo', () => {
    const { vivo, sched, documento, elemento } = montar();
    for (let i = 0; i < 5; i++) { documento.disparar('click'); elemento.disparar('pointerdown'); }
    assert.equal(sched.tamanho, 1, 'apenas um timer ativo');
    assert.ok((documento.ouvintes.click || []).length >= 1);
    assert.ok((elemento.ouvintes.pointerdown || []).length >= 1);
    vivo.destruir();
    assert.equal(sched.tamanho, 0, 'timer cancelado no destroy');
    assert.equal((documento.ouvintes.click || []).length, 0, 'listeners de doc removidos');
    assert.equal((documento.ouvintes.scroll || []).length, 0);
    assert.equal((elemento.ouvintes.pointerdown || []).length, 0, 'listeners do elemento removidos');
    documento.disparar('click');
    assert.equal(sched.tamanho, 0, 'interação pós-destroy não recria timer');
  });
});

'use strict';

/**
 * Calculadora arrastável do PDV — lógica pura de posição/limites/persistência.
 * Cobre arraste para os 4 lados, contenção na tela, redimensionamento
 * (novos limites) e restauração de posição salva válida/inválida.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const Pos = require(path.join(__dirname, '../../frontend/pdv/js/pdv-calc-posicao.js'));

const VIEW = { larguraViewport: 1280, alturaViewport: 800 };
const EL = { largura: 280, altura: 320 };

function lim() {
  return Pos.limitesCalculadora({ ...EL, ...VIEW });
}

describe('Calculadora PDV arrastável — posição', () => {

  it('limites garantem 80px horizontal e 48px vertical visíveis', () => {
    const l = lim();
    assert.equal(l.minX, -(280 - 80));   // -200
    assert.equal(l.maxX, 1280 - 80);      // 1200
    assert.equal(l.minY, 0);
    assert.equal(l.maxY, 800 - 48);       // 752
  });

  it('arrastar para a esquerda para no limite (não some da tela)', () => {
    const p = Pos.clampPosicao(-9999, 300, lim());
    assert.equal(p.x, -200);
    assert.equal(p.y, 300);
  });

  it('arrastar para a direita para no limite', () => {
    const p = Pos.clampPosicao(9999, 300, lim());
    assert.equal(p.x, 1200);
  });

  it('arrastar para cima não passa de y=0', () => {
    const p = Pos.clampPosicao(100, -500, lim());
    assert.equal(p.y, 0);
  });

  it('arrastar para baixo para no limite inferior', () => {
    const p = Pos.clampPosicao(100, 99999, lim());
    assert.equal(p.y, 752);
  });

  it('posição dentro da tela permanece inalterada', () => {
    const p = Pos.clampPosicao(640, 400, lim());
    assert.deepEqual(p, { x: 640, y: 400 });
  });

  it('janela redimensionada menor: posição salva é reclampada', () => {
    const limPequena = Pos.limitesCalculadora({
      largura: 280, altura: 320, larguraViewport: 800, alturaViewport: 600
    });
    const p = Pos.clampPosicao(1200, 752, limPequena);
    assert.equal(p.x, 720);   // 800 - 80
    assert.equal(p.y, 552);   // 600 - 48
  });

  it('lerPosicaoSalva: JSON válido retorna posição clampada', () => {
    const p = Pos.lerPosicaoSalva(JSON.stringify({ x: 5000, y: -10 }), lim());
    assert.deepEqual(p, { x: 1200, y: 0 });
  });

  it('lerPosicaoSalva: string inválida ou campos não numéricos → null', () => {
    assert.equal(Pos.lerPosicaoSalva('não-json', lim()), null);
    assert.equal(Pos.lerPosicaoSalva(null, lim()), null);
    assert.equal(Pos.lerPosicaoSalva(JSON.stringify({ x: 'a', y: 1 }), lim()), null);
    assert.equal(Pos.lerPosicaoSalva(JSON.stringify({ x: NaN, y: 1 }), lim()), null);
    assert.equal(Pos.lerPosicaoSalva(42, lim()), null);
  });

  it('fechar e reabrir: mesma posição salva é restaurada', () => {
    const salvo = { x: 300, y: 250 };
    const lido = Pos.lerPosicaoSalva(JSON.stringify(salvo), lim());
    assert.deepEqual(lido, salvo);
  });

  it('viewport degenerada (mínima) ainda mantém limites coerentes', () => {
    const l = Pos.limitesCalculadora({ larguraViewport: 50, alturaViewport: 30 });
    assert.equal(l.maxX, 0);
    assert.equal(l.maxY, 0);
    const p = Pos.clampPosicao(999, 999, l);
    assert.deepEqual(p, { x: 0, y: 0 });
  });
});

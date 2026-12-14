/**
 * Posição da calculadora flutuante do PDV.
 * Funções puras: limites visíveis, clamp, leitura/escrita da preferência
 * local (localStorage). Não toca no DOM — testável em Node.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.PdvCalcPosicao = api;
}(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const LARGURA_MINIMA_VISIVEL = 80;   // px que devem permanecer na horizontal
  const ALTURA_MINIMA_VISIVEL = 48;    // px que devem permanecer na vertical (header)
  const LARGURA_PADRAO = 280;
  const ALTURA_PADRAO = 320;

  function numeroOuPadrao(valor, padrao) {
    const n = Number(valor);
    return Number.isFinite(n) ? n : padrao;
  }

  /**
   * Limites permitidos para o canto superior esquerdo da janela,
   * garantindo que ao menos LARGURA/ALTURA_MINIMA permaneçam visíveis.
   */
  function limitesCalculadora(opts) {
    const o = opts || {};
    const w = numeroOuPadrao(o.largura, LARGURA_PADRAO);
    const h = numeroOuPadrao(o.altura, ALTURA_PADRAO);
    const vw = numeroOuPadrao(o.larguraViewport, 1024);
    const vh = numeroOuPadrao(o.alturaViewport, 768);
    return {
      minX: -(w - LARGURA_MINIMA_VISIVEL),
      maxX: Math.max(0, vw - LARGURA_MINIMA_VISIVEL),
      minY: 0,
      maxY: Math.max(0, vh - ALTURA_MINIMA_VISIVEL)
    };
  }

  function clampPosicao(x, y, limites) {
    const lim = limites || limitesCalculadora();
    const px = numeroOuPadrao(x, 0);
    const py = numeroOuPadrao(y, 0);
    return {
      x: Math.min(Math.max(px, lim.minX), lim.maxX),
      y: Math.min(Math.max(py, lim.minY), lim.maxY)
    };
  }

  /**
   * Lê a posição salva. Retorna {x,y} somente se ambos forem números
   * finitos E a posição couber (após clamp) na área visível informada.
   * Posição gravada fora da tela é reclampada — nunca descartada às cegas.
   */
  function lerPosicaoSalva(bruto, limites) {
    if (bruto == null) return null;
    let obj = bruto;
    if (typeof bruto === 'string') {
      try { obj = JSON.parse(bruto); } catch (_e) { return null; }
    }
    if (!obj || typeof obj !== 'object') return null;
    if (typeof obj.x !== 'number' || typeof obj.y !== 'number') return null;
    if (!Number.isFinite(obj.x) || !Number.isFinite(obj.y)) return null;
    return clampPosicao(obj.x, obj.y, limites);
  }

  return {
    LARGURA_MINIMA_VISIVEL,
    ALTURA_MINIMA_VISIVEL,
    LARGURA_PADRAO,
    ALTURA_PADRAO,
    limitesCalculadora,
    clampPosicao,
    lerPosicaoSalva
  };
}));

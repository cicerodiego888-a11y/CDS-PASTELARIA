'use strict';

const TTL_PADRAO_MS = 45 * 1000;

function criarCacheLicenca(opcoes = {}) {
  let valor = null;
  let expiraEm = 0;
  let promessa = null;
  let consultadas = 0;
  let atendidasCache = 0;
  const ttlMs = Math.max(1000, Number(opcoes.ttlMs) || TTL_PADRAO_MS);
  const agora = opcoes.agora || (() => Date.now());

  function estaValido() {
    return valor != null && expiraEm > agora();
  }

  function invalidar() {
    valor = null;
    expiraEm = 0;
    promessa = null;
  }

  async function obter(carregador) {
    if (estaValido()) {
      atendidasCache += 1;
      return valor;
    }
    if (promessa) return promessa;

    consultadas += 1;
    promessa = Promise.resolve().then(() => carregador())
      .then((novoValor) => {
        valor = novoValor || null;
        expiraEm = agora() + ttlMs;
        promessa = null;
        return novoValor;
      })
      .catch((erro) => {
        promessa = null;
        throw erro;
      });
    return promessa;
  }

  function definir(novoValor) {
    valor = novoValor || null;
    expiraEm = agora() + ttlMs;
  }

  function metricas() {
    return {
      ttlMs,
      consultadas,
      atendidasCache,
      cacheAtivo: estaValido()
    };
  }

  return { obter, invalidar, definir, metricas };
}

module.exports = { TTL_PADRAO_MS, criarCacheLicenca };

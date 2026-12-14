/**
 * Setores operacionais do salão (COZINHA / BAR) e cadastro (NENHUM).
 * Preferência: setor_destino snapshotted/cadastrado; fallback BAR-01 via tipo_item.
 */
'use strict';

const SETORES = Object.freeze({
  COZINHA: 'COZINHA',
  BAR: 'BAR'
});

const SETORES_DESTINO_CADASTRO = Object.freeze({
  COZINHA: 'COZINHA',
  BAR: 'BAR',
  NENHUM: 'NENHUM'
});

const TIPOS_POR_SETOR = Object.freeze({
  COZINHA: Object.freeze(['PASTEL', 'OUTRO']),
  BAR: Object.freeze(['BEBIDA'])
});

function normalizarSetor(raw) {
  const valor = String(raw == null ? '' : raw).trim().toUpperCase();
  if (valor === SETORES.BAR) return SETORES.BAR;
  if (valor === SETORES.COZINHA) return SETORES.COZINHA;
  return null;
}

function exigirSetor(raw) {
  const setor = normalizarSetor(raw);
  if (!setor) {
    const err = new Error('Setor inválido. Use COZINHA ou BAR.');
    err.statusCode = 400;
    err.codigo = 'SETOR_INVALIDO';
    throw err;
  }
  return setor;
}

/**
 * Setor de destino do cadastro: COZINHA | BAR | NENHUM.
 * Vazio/null = não definido (fallback operacional por tipo_item).
 */
function normalizarSetorDestinoCadastro(raw) {
  if (raw == null) return null;
  const valor = String(raw).trim().toUpperCase();
  if (!valor) return null;
  if (valor === SETORES_DESTINO_CADASTRO.BAR) return SETORES_DESTINO_CADASTRO.BAR;
  if (valor === SETORES_DESTINO_CADASTRO.COZINHA) return SETORES_DESTINO_CADASTRO.COZINHA;
  if (valor === SETORES_DESTINO_CADASTRO.NENHUM) return SETORES_DESTINO_CADASTRO.NENHUM;
  const err = new Error('Setor de destino inválido. Use COZINHA, BAR ou NENHUM.');
  err.statusCode = 400;
  err.codigo = 'SETOR_DESTINO_INVALIDO';
  throw err;
}

/** Tipos de item visíveis no painel/fila do setor (fallback legado). */
function tiposDoSetor(setor) {
  const normalizado = normalizarSetor(setor);
  if (!normalizado) return null;
  return TIPOS_POR_SETOR[normalizado];
}

function setorDoTipoItem(tipoItem) {
  const tipo = String(tipoItem == null ? '' : tipoItem).trim().toUpperCase();
  if (tipo === 'BEBIDA') return SETORES.BAR;
  if (tipo === 'PASTEL' || tipo === 'OUTRO') return SETORES.COZINHA;
  return null;
}

/**
 * Resolve destino efetivo do item (cadastro/snapshot tem prioridade).
 * NENHUM → null (não vai ao BAR nem à COZINHA).
 */
function resolverSetorDestinoItem(item) {
  const bruto = item && (
    item.setor_destino != null ? item.setor_destino
      : (item.setorDestino != null ? item.setorDestino
        : (item.setor != null ? item.setor
          : (item.destino_setor != null ? item.destino_setor : item.destino)))
  );
  if (bruto != null && String(bruto).trim() !== '') {
    const valor = String(bruto).trim().toUpperCase();
    if (valor === SETORES_DESTINO_CADASTRO.NENHUM) return null;
    if (valor === SETORES.BAR) return SETORES.BAR;
    if (valor === SETORES.COZINHA) return SETORES.COZINHA;
  }
  return setorDoTipoItem(item && (item.tipo_item || item.tipo || item.tipo_cozinha));
}

function itemPertenceAoSetor(item, setor) {
  const alvo = normalizarSetor(setor);
  if (!alvo) return true;
  const destino = resolverSetorDestinoItem(item || {});
  return destino === alvo;
}

/**
 * Sugere setor a partir do código da unidade (ex.: BAR-01 → BAR).
 * Não cria unidade nova — só facilita a seleção no KDS.
 */
function sugerirSetorPorCodigoUnidade(codigo) {
  const texto = String(codigo == null ? '' : codigo).trim().toUpperCase();
  if (!texto) return SETORES.COZINHA;
  if (/(^|[^A-Z])BAR([^A-Z]|$)/.test(texto) || texto.includes('BEBIDA')) {
    return SETORES.BAR;
  }
  return SETORES.COZINHA;
}

module.exports = {
  SETORES,
  SETORES_DESTINO_CADASTRO,
  TIPOS_POR_SETOR,
  normalizarSetor,
  exigirSetor,
  normalizarSetorDestinoCadastro,
  tiposDoSetor,
  setorDoTipoItem,
  resolverSetorDestinoItem,
  itemPertenceAoSetor,
  sugerirSetorPorCodigoUnidade
};

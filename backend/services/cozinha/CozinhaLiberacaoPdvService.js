'use strict';

const { decimalParaMilessimos } = require('./cozinhaQuantidade');

function erroLiberacao(pendencias) {
  const err = new Error(
    'Não é possível gerar a venda deste pedido: há itens comerciais ausentes, inválidos ou divergentes da empresa.'
  );
  err.statusCode = 409;
  err.codigo = 'PEDIDO_ITENS_INVALIDOS';
  err.pendencias = pendencias;
  return err;
}

function sqliteGet(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
  });
}

function sqliteAll(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
  });
}

function inteiroPositivo(valor) {
  const numero = Number(valor);
  return Number.isInteger(numero) && numero > 0 ? numero : null;
}

function conn(opts) {
  return (opts && opts.db) || require('../../database');
}

async function tabelaExiste(db, nome) {
  const row = await sqliteGet(
    db,
    "SELECT 1 AS existe FROM sqlite_master WHERE type='table' AND name=?",
    [nome]
  );
  return !!row;
}

async function colunaExiste(db, tabela, coluna) {
  const colunas = await sqliteAll(
    db,
    `PRAGMA table_info("${String(tabela).replace(/"/g, '""')}")`
  );
  return colunas.some((entrada) => String(entrada.name) === coluna);
}

/**
 * Liberação do Pedido para geração de venda no PDV.
 *
 * Regra vigente (PEDIDOS-02): a geração de venda depende apenas da
 * validade comercial do pedido — existência, empresa, não cancelamento e
 * itens comerciais íntegros. O estágio de preparação, a retirada pelo
 * garçom, o ledger da cozinha e eventos de retirada NÃO bloqueiam mais
 * a venda; a cozinha continua operando de forma independente.
 */
async function validarLiberacaoPdv({ pedidoId, empresaId } = {}, opts = {}) {
  const pedido = inteiroPositivo(pedidoId);
  const empresa = inteiroPositivo(empresaId);
  if (!pedido || !empresa) {
    const err = new Error('Pedido e empresa são obrigatórios para validar a liberação da cozinha.');
    err.statusCode = 400;
    err.codigo = 'COZINHA_LIBERACAO_CONTEXTO_INVALIDO';
    throw err;
  }

  const db = conn(opts);

  if (!await tabelaExiste(db, 'pedidos')) {
    const err = new Error('Não foi possível comprovar o pedido comercial.');
    err.statusCode = 503;
    err.codigo = 'PEDIDOS_INDISPONIVEIS';
    throw err;
  }
  const pedidoRow = await sqliteGet(db, `
    SELECT id, empresa_id, status,
           ${await colunaExiste(db, 'pedidos', 'observacao') ? 'observacao' : 'NULL AS observacao'}
    FROM pedidos
    WHERE id = ?
  `, [pedido]);
  if (!pedidoRow || Number(pedidoRow.empresa_id) !== empresa) {
    const err = new Error('Pedido não encontrado na empresa informada.');
    err.statusCode = 404;
    err.codigo = 'PEDIDO_NAO_ENCONTRADO';
    throw err;
  }
  if (String(pedidoRow.status || '').trim().toUpperCase() === 'CANCELADO') {
    const err = new Error('Pedido comercial cancelado não pode ser liberado para venda.');
    err.statusCode = 409;
    err.codigo = 'PEDIDO_CANCELADO';
    throw err;
  }

  // Venda por valor é um fluxo comercial independente da cozinha.
  // A origem persistida identifica o pedido antes de qualquer validação de itens.
  if (String(pedidoRow.observacao || '').trim().toUpperCase() === 'VENDA_POR_VALOR_PASTEIS') {
    return { liberado: true, pendencias: [], origem: 'VENDA_POR_VALOR_PASTEIS' };
  }

  if (!await tabelaExiste(db, 'pedidos_itens')) {
    const err = new Error('Não foi possível comprovar os itens comerciais do pedido.');
    err.statusCode = 503;
    err.codigo = 'PEDIDO_ITENS_INDISPONIVEIS';
    throw err;
  }

  const pedidoItensTemEmpresa = await colunaExiste(db, 'pedidos_itens', 'empresa_id');
  const pedidoItensRows = await sqliteAll(
    db,
    'SELECT * FROM pedidos_itens WHERE pedido_id = ?',
    [pedido]
  );

  const pendencias = [];
  let itensValidos = 0;

  for (const pi of pedidoItensRows) {
    const pedidoItemId = Number(pi.id);

    if (pedidoItensTemEmpresa && pi.empresa_id == null) {
      pendencias.push({
        pedido_id: pedido,
        pedido_item_id: pedidoItemId,
        motivo: 'EMPRESA_PEDIDO_ITEM_AUSENTE',
        descricao: 'O item comercial não possui empresa confirmada.'
      });
      continue;
    }
    if (pedidoItensTemEmpresa && Number(pi.empresa_id) !== empresa) {
      pendencias.push({
        pedido_id: pedido,
        pedido_item_id: pedidoItemId,
        motivo: 'EMPRESA_PEDIDO_ITEM_DIVERGENTE',
        descricao: 'O item comercial pertence a outra empresa.'
      });
      continue;
    }

    try {
      const exigivelComercial = decimalParaMilessimos(pi.quantidade);
      if (exigivelComercial <= 0) throw new Error('Quantidade deve ser maior que zero.');
    } catch (_err) {
      pendencias.push({
        pedido_id: pedido,
        pedido_item_id: pedidoItemId,
        motivo: 'QUANTIDADE_COMERCIAL_INVALIDA',
        descricao: 'Não foi possível converter a quantidade comercial.'
      });
      continue;
    }

    itensValidos += 1;
  }

  if (!pedidoItensRows.length || itensValidos === 0) {
    pendencias.push({
      pedido_id: pedido,
      motivo: 'PEDIDO_SEM_ITENS_COMERCIAIS',
      descricao: 'Pedido sem itens comerciais válidos não pode gerar venda.'
    });
  }

  if (pendencias.length) throw erroLiberacao(pendencias);
  return { liberado: true, pendencias: [] };
}

module.exports = {
  validarLiberacaoPdv,
  erroLiberacao
};

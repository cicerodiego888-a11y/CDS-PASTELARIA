/**
 * Feed de itens PRONTOS para o garçom no mobile.
 * Não exige unidade no JWT: usa a unidade do próprio item/rodada.
 * Reutiliza o ledger oficial de retirada.
 * Bebida: no KDS a entrega é registrada antes da retirada; no mobile
 * o garçom confirma em um passo (entrega pendente + retirada).
 *
 * Exclusividade: o operador que lançou o pedido tem PRIORIDADE_MS para retirar.
 * Depois disso o item aparece para os demais garçons. Quem confirmar a
 * retirada é gravado no ledger (operador_id) e em cozinha_rodadas.retirada_por.
 */
'use strict';

const CozinhaRetiradaLedger = require('./CozinhaRetiradaLedgerService');
const CozinhaPreparacao = require('./CozinhaPreparacaoService');

/** Tempo exclusivo do garçom que fez o pedido, a partir de pronto_em. */
const PRIORIDADE_MS = 60 * 1000;

function erro(mensagem, statusCode, codigo, extras = {}) {
  const err = new Error(mensagem);
  err.statusCode = statusCode;
  err.codigo = codigo;
  Object.assign(err, extras);
  return err;
}

function conn(opts) {
  return (opts && opts.db) || require('../../database');
}

function all(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
  });
}

function get(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
  });
}

function inteiroPositivo(valor, mensagem, codigo) {
  const n = Number(valor);
  if (!Number.isInteger(n) || n <= 0) throw erro(mensagem, 400, codigo);
  return n;
}

function inteiroOpcional(valor) {
  const n = Number(valor);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function millisParaTexto(millis) {
  const n = Number(millis);
  if (!Number.isFinite(n) || n <= 0) return '0';
  const q = n / 1000;
  return Number.isInteger(q) ? String(q) : String(q).replace('.', ',');
}

function parseInstanteMs(valor) {
  if (valor == null || valor === '') return null;
  const texto = String(valor).trim();
  if (!texto) return null;
  const comZ = /Z$/i.test(texto) || /[+-]\d{2}:\d{2}$/.test(texto)
    ? texto
    : `${texto.replace(' ', 'T')}Z`;
  const ms = Date.parse(comZ);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Exclusividade de 60s só para pedidos lançados no MOBILE pelo próprio garçom.
 * Pedidos do PC/admin/EQUIPE (ou sem canal) liberam a equipe na hora — o dono
 * do operador_id no ERP não está com o celular do salão.
 * Schema sem origem_canal: mantém exclusividade legada por operador_id.
 */
function origemTemExclusividadeGarcom(origemCanal, { colunaDisponivel } = {}) {
  if (colunaDisponivel === false) return true;
  return String(origemCanal == null ? '' : origemCanal).trim().toUpperCase() === 'MOBILE';
}

/**
 * Janela de prioridade do garçom do pedido.
 * Sem operador / origem não-MOBILE → liberado para a equipe imediatamente.
 */
function avaliarPrioridade({
  operadorPedidoId,
  prontoEm,
  agoraMs,
  operadorSessaoId,
  origemCanal,
  origemCanalDisponivel
} = {}) {
  const donoId = inteiroOpcional(operadorPedidoId);
  const prontoMs = parseInstanteMs(prontoEm);
  const agora = Number.isFinite(agoraMs) ? agoraMs : Date.now();
  const canalNorm = origemCanal != null ? String(origemCanal).trim().toUpperCase() || null : null;
  const liberarEquipe = !donoId || !origemTemExclusividadeGarcom(origemCanal, {
    colunaDisponivel: origemCanalDisponivel
  });
  if (liberarEquipe) {
    return {
      dono_id: donoId,
      exclusivo: false,
      liberado_equipe: true,
      exclusivo_ate: null,
      segundos_restantes: 0,
      visivel: true,
      eh_dono: donoId != null && Number(operadorSessaoId) === donoId,
      origem_canal: canalNorm
    };
  }
  const inicio = prontoMs != null ? prontoMs : agora;
  const exclusivoAte = inicio + PRIORIDADE_MS;
  const restanteMs = exclusivoAte - agora;
  const exclusivo = restanteMs > 0;
  const ehDono = Number(operadorSessaoId) === donoId;
  return {
    dono_id: donoId,
    exclusivo,
    liberado_equipe: !exclusivo,
    exclusivo_ate: new Date(exclusivoAte).toISOString(),
    segundos_restantes: exclusivo ? Math.ceil(restanteMs / 1000) : 0,
    visivel: ehDono || !exclusivo,
    eh_dono: ehDono,
    origem_canal: 'MOBILE'
  };
}

/**
 * Lista itens PRONTOS com saldo pendente de retirada na empresa,
 * filtrados pela prioridade do garçom do pedido.
 */
async function listarProntosGarcom(entrada = {}, opts = {}) {
  const empresaId = inteiroPositivo(
    entrada.empresaId,
    'Empresa do contexto é obrigatória.',
    'EMPRESA_CONTEXT_REQUIRED'
  );
  const operadorSessaoId = inteiroOpcional(entrada.operadorId);
  const agoraMs = entrada.agoraMs != null ? Number(entrada.agoraMs) : Date.now();
  const db = conn(opts);
  const colsPedidos = await all(db, 'PRAGMA table_info(pedidos)');
  const temOrigemCanal = (colsPedidos || []).some((c) => String(c.name) === 'origem_canal');
  const colOrigemCanal = temOrigemCanal ? 'p.origem_canal' : 'NULL';

  const retiradaLiquida = `
    COALESCE((
      SELECT SUM(CASE
        WHEN e.tipo_evento IN ('RETIRADA_CONFIRMADA', 'AJUSTE_CREDITO') THEN e.qty_millis
        WHEN e.tipo_evento IN ('RETIRADA_ESTORNADA', 'AJUSTE_DEBITO') THEN -e.qty_millis
        ELSE 0
      END)
      FROM cozinha_retirada_itens e
      WHERE e.empresa_id = i.empresa_id
        AND e.unidade_id = i.unidade_id
        AND e.cozinha_item_id = i.id
        AND e.rodada_id = i.rodada_id
    ), 0)
  `;
  const cancelamentoLiquido = `
    COALESCE((
      SELECT SUM(CASE
        WHEN c.tipo_evento = 'CANCELAMENTO_CONFIRMADO' THEN c.qty_millis
        WHEN c.tipo_evento = 'CANCELAMENTO_ESTORNADO' THEN -c.qty_millis
        ELSE 0
      END)
      FROM cozinha_cancelamento_itens c
      WHERE c.empresa_id = i.empresa_id
        AND c.unidade_id = i.unidade_id
        AND c.cozinha_item_id = i.id
        AND c.rodada_id = i.rodada_id
    ), 0)
  `;
  const entregaBebida = `
    COALESCE((
      SELECT SUM(b.qty_entregue_millis)
      FROM cozinha_bebida_entregas b
      WHERE b.empresa_id = i.empresa_id
        AND b.cozinha_item_id = i.id
        AND b.rodada_id = i.rodada_id
    ), 0)
  `;
  // Pastel: saldo = exigível − retirada.
  // Bebida: no mobile o garçom pode confirmar entrega+retirada juntos,
  // então o pendente visual é o ainda não retirado (exigível − retirada).
  const pendenteMillis = `(i.qty_solicitada_millis - (${cancelamentoLiquido}) - (${retiradaLiquida}))`;

  const rows = await all(db, `
    SELECT
      i.id AS item_id,
      i.empresa_id,
      i.unidade_id,
      i.rodada_id,
      i.pedido_id,
      i.pedido_item_id,
      i.tipo_item,
      i.produto_nome_snapshot AS produto_nome,
      i.observacoes_snapshot AS observacao,
      i.qty_solicitada_millis,
      i.pronto_em,
      (${retiradaLiquida}) AS qty_retirada_liquida_millis,
      (${cancelamentoLiquido}) AS qty_cancelamento_liquido_millis,
      (${entregaBebida}) AS qty_entregue_millis,
      ${pendenteMillis} AS qty_pendente_millis,
      r.numero_rodada,
      r.enviada_em,
      r.estado_preparacao AS rodada_estado,
      m.numero AS mesa_numero,
      m.id AS mesa_id,
      c.numero_comanda,
      p.codigo AS pedido_codigo,
      p.operador_id AS pedido_operador_id,
      ${colOrigemCanal} AS pedido_origem_canal
    FROM cozinha_itens i
    INNER JOIN cozinha_rodadas r
      ON r.id = i.rodada_id AND r.empresa_id = i.empresa_id AND r.unidade_id = i.unidade_id
    LEFT JOIN mesas m ON m.id = r.mesa_id AND m.empresa_id = r.empresa_id
    LEFT JOIN cozinha_comandas c ON c.id = i.comanda_id AND c.empresa_id = i.empresa_id
    LEFT JOIN pedidos p ON p.id = i.pedido_id AND p.empresa_id = i.empresa_id
    WHERE i.empresa_id = ?
      AND i.estado_preparacao = 'PRONTO'
      AND r.estado_preparacao IN ('PRONTA', 'EM_PREPARACAO')
      AND COALESCE(p.status, '') <> 'CANCELADO'
      AND ${pendenteMillis} > 0
    ORDER BY r.enviada_em ASC, r.id ASC, i.id ASC
  `, [empresaId]);

  const itens = [];
  for (const row of rows || []) {
    const prioridade = avaliarPrioridade({
      operadorPedidoId: row.pedido_operador_id,
      prontoEm: row.pronto_em,
      agoraMs,
      operadorSessaoId,
      origemCanal: row.pedido_origem_canal,
      origemCanalDisponivel: temOrigemCanal
    });
    if (!prioridade.visivel) continue;

    const tipo = String(row.tipo_item || '').toUpperCase();
    const bebida = tipo === 'BEBIDA';
    const entregue = Number(row.qty_entregue_millis) || 0;
    const retirada = Number(row.qty_retirada_liquida_millis) || 0;
    const pendente = Number(row.qty_pendente_millis) || 0;
    const precisaEntrega = bebida && entregue <= retirada;
    itens.push({
      id: Number(row.item_id),
      empresa_id: Number(row.empresa_id),
      unidade_id: Number(row.unidade_id),
      rodada_id: Number(row.rodada_id),
      pedido_id: row.pedido_id != null ? Number(row.pedido_id) : null,
      pedido_codigo: row.pedido_codigo || null,
      pedido_operador_id: prioridade.dono_id,
      mesa_id: row.mesa_id != null ? Number(row.mesa_id) : null,
      mesa_numero: row.mesa_numero != null ? String(row.mesa_numero) : null,
      numero_comanda: row.numero_comanda != null ? String(row.numero_comanda) : null,
      numero_rodada: row.numero_rodada != null ? Number(row.numero_rodada) : null,
      tipo_item: row.tipo_item || null,
      produto_nome: row.produto_nome || 'Produto',
      observacao: row.observacao || null,
      qty_pendente: millisParaTexto(pendente),
      qty_pendente_millis: pendente,
      bebida,
      precisa_entrega_bebida: precisaEntrega,
      enviada_em: row.enviada_em || null,
      pronto_em: row.pronto_em || null,
      rodada_estado: row.rodada_estado || null,
      origem_canal: prioridade.origem_canal,
      prioridade_garcom: {
        exclusivo: prioridade.exclusivo,
        liberado_equipe: prioridade.liberado_equipe,
        exclusivo_ate: prioridade.exclusivo_ate,
        segundos_restantes: prioridade.segundos_restantes,
        eh_dono: prioridade.eh_dono
      }
    });
  }

  return {
    success: true,
    gerado_em: new Date(agoraMs).toISOString(),
    prioridade_ms: PRIORIDADE_MS,
    total: itens.length,
    itens
  };
}

function chaveDerivada(base, sufixo) {
  const chave = String(base == null ? '' : base).trim();
  if (!chave) {
    throw erro('Idempotency-Key é obrigatória para a retirada do garçom.', 400, 'IDEMPOTENCY_KEY_OBRIGATORIA');
  }
  return `${chave}:${sufixo}`;
}

/**
 * Impede que outro garçom retire durante a janela exclusiva do dono do pedido.
 */
async function garantirPrioridadeRetirada(db, { empresaId, itemId, operadorId, agoraMs }) {
  const colsPedidos = await all(db, 'PRAGMA table_info(pedidos)');
  const temOrigemCanal = (colsPedidos || []).some((c) => String(c.name) === 'origem_canal');
  const colOrigemCanal = temOrigemCanal ? 'p.origem_canal' : 'NULL';
  const row = await get(db, `
    SELECT i.id, i.pronto_em, p.operador_id AS pedido_operador_id,
           ${colOrigemCanal} AS pedido_origem_canal
    FROM cozinha_itens i
    LEFT JOIN pedidos p ON p.id = i.pedido_id AND p.empresa_id = i.empresa_id
    WHERE i.id = ? AND i.empresa_id = ?
  `, [itemId, empresaId]);
  if (!row) {
    throw erro('Item de cozinha não encontrado.', 404, 'ITEM_NAO_ENCONTRADO');
  }
  const prioridade = avaliarPrioridade({
    operadorPedidoId: row.pedido_operador_id,
    prontoEm: row.pronto_em,
    agoraMs: agoraMs != null ? agoraMs : Date.now(),
    operadorSessaoId: operadorId,
    origemCanal: row.pedido_origem_canal,
    origemCanalDisponivel: temOrigemCanal
  });
  if (prioridade.exclusivo && !prioridade.eh_dono) {
    throw erro(
      `Aguarde ${prioridade.segundos_restantes}s: este pedido ainda está exclusivo do garçom que lançou.`,
      409,
      'RETIRADA_PRIORIDADE_DONO',
      {
        segundos_restantes: prioridade.segundos_restantes,
        exclusivo_ate: prioridade.exclusivo_ate,
        pedido_operador_id: prioridade.dono_id
      }
    );
  }
  return prioridade;
}

/**
 * Confirma retirada do item usando a unidade gravada no próprio item.
 * Bebida: registra entrega pendente (mesmo critério do KDS) e em seguida a retirada.
 * Sempre grava o operador da sessão como garçom da retirada (ledger + rodada).
 */
async function retirarItemGarcom(entrada = {}, opts = {}) {
  const empresaId = inteiroPositivo(
    entrada.empresaId,
    'Empresa do contexto é obrigatória.',
    'EMPRESA_CONTEXT_REQUIRED'
  );
  const operadorId = inteiroPositivo(
    entrada.operadorId,
    'Sessão sem operador.',
    'SESSAO_INVALIDA'
  );
  const itemId = inteiroPositivo(entrada.itemId, 'item_id inválido.', 'ITEM_INVALIDO');
  const db = conn(opts);
  const chaveBase = entrada.idempotencyKey;
  const agoraMs = entrada.agoraMs != null ? Number(entrada.agoraMs) : Date.now();

  const prioridade = await garantirPrioridadeRetirada(db, {
    empresaId,
    itemId,
    operadorId,
    agoraMs
  });

  const item = await get(db, `
    SELECT id, empresa_id, unidade_id, estado_preparacao, tipo_item, rodada_id,
           qty_solicitada_millis, pedido_id
    FROM cozinha_itens
    WHERE id = ? AND empresa_id = ?
  `, [itemId, empresaId]);
  if (!item) {
    throw erro('Item de cozinha não encontrado.', 404, 'ITEM_NAO_ENCONTRADO');
  }
  if (String(item.estado_preparacao || '') !== 'PRONTO') {
    throw erro('O item precisa estar PRONTO para registrar a retirada.', 409, 'ITEM_NAO_PRONTO');
  }

  const unidadeId = inteiroPositivo(
    item.unidade_id,
    'Item sem unidade operacional.',
    'UNIDADE_CONTEXT_REQUIRED'
  );

  const ehBebida = String(item.tipo_item || '').toUpperCase() === 'BEBIDA';
  let entrega = null;
  if (ehBebida) {
    const entregue = await get(db, `
      SELECT COALESCE(SUM(qty_entregue_millis), 0) AS total
      FROM cozinha_bebida_entregas
      WHERE empresa_id = ? AND cozinha_item_id = ? AND rodada_id = ?
    `, [empresaId, itemId, item.rodada_id]);
    const retirada = await get(db, `
      SELECT COALESCE(SUM(CASE
        WHEN tipo_evento IN ('RETIRADA_CONFIRMADA', 'AJUSTE_CREDITO') THEN qty_millis
        WHEN tipo_evento IN ('RETIRADA_ESTORNADA', 'AJUSTE_DEBITO') THEN -qty_millis
        ELSE 0
      END), 0) AS total
      FROM cozinha_retirada_itens
      WHERE empresa_id = ? AND cozinha_item_id = ? AND rodada_id = ?
    `, [empresaId, itemId, item.rodada_id]);
    const qtyEntregue = Number(entregue && entregue.total) || 0;
    const qtyRetirada = Number(retirada && retirada.total) || 0;
    // Sem entrega registrada (ou ainda aquém da retirada), espelha o KDS: entrega primeiro.
    if (qtyEntregue <= qtyRetirada) {
      try {
        entrega = await CozinhaPreparacao.entregarBebida({
          empresaId,
          operadorId,
          itemId,
          unidade_id: unidadeId,
          usar_saldo_pendente: true,
          idempotencyKey: chaveDerivada(chaveBase, 'bebida-entrega')
        }, { db });
      } catch (errEntrega) {
        if (errEntrega && errEntrega.codigo === 'QTY_ENTREGA_SEM_PENDENCIA') {
          // Já estava entregue por corrida; segue para a retirada.
          entrega = { success: true, repetida: true, codigo: errEntrega.codigo };
        } else {
          throw errEntrega;
        }
      }
    }
  }

  const retiradaOut = await CozinhaRetiradaLedger.retirarItem({
    empresaId,
    unidade_id: unidadeId,
    operadorId,
    itemId,
    usar_saldo_pendente: true,
    idempotencyKey: chaveDerivada(chaveBase, 'retirada')
  }, { db });

  return {
    ...retiradaOut,
    bebida: ehBebida,
    entrega_bebida: entrega,
    // Garçom que efetivamente confirmou a retirada (ledger + rodada.retirada_por).
    garcom_retirada_id: operadorId,
    pedido_operador_id: prioridade.dono_id,
    retirou_apos_liberacao: prioridade.liberado_equipe === true && prioridade.dono_id != null
      && Number(operadorId) !== Number(prioridade.dono_id),
    prioridade_garcom: {
      exclusivo: prioridade.exclusivo,
      liberado_equipe: prioridade.liberado_equipe,
      eh_dono: prioridade.eh_dono
    }
  };
}

module.exports = {
  PRIORIDADE_MS,
  origemTemExclusividadeGarcom,
  avaliarPrioridade,
  listarProntosGarcom,
  retirarItemGarcom
};

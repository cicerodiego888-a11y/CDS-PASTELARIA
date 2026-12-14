/**
 * Métricas de tempo da cozinha em tempo real (empresa / turnos abertos).
 * Usado pelo Dashboard · Saúde da plataforma — sem exigir claim de unidade no JWT.
 */
'use strict';

function erro(mensagem, statusCode, codigo) {
  const err = new Error(mensagem);
  err.statusCode = statusCode;
  err.codigo = codigo;
  return err;
}

function conn(opts) {
  return (opts && opts.db) || require('../../database');
}

function cozinhaOperacional(opts) {
  if (opts && opts.cozinhaOperacional === true) return true;
  if (opts && opts.cozinhaOperacional === false) return false;
  const { isCozinhaOperacional } = require('../../utils/cozinhaSchema');
  return isCozinhaOperacional();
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

function round1(n) {
  if (n == null || !Number.isFinite(Number(n))) return null;
  return Math.round(Number(n) * 10) / 10;
}

function inteiro(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v < 0) return 0;
  return Math.trunc(v);
}

function tabelaExiste(db, nome) {
  return get(db, `
    SELECT 1 AS ok FROM sqlite_master
    WHERE type = 'table' AND name = ?
    LIMIT 1
  `, [nome]).then((row) => !!(row && row.ok));
}

/**
 * @param {{ empresaId: number }} entrada
 * @returns {Promise<object>}
 */
async function obterMetricasTempoEmpresa({ empresaId }, opts = {}) {
  const emp = Number(empresaId);
  if (!Number.isInteger(emp) || emp <= 0) {
    throw erro('Empresa inválida.', 400, 'EMPRESA_INVALIDA');
  }

  const db = conn(opts);
  const temTurnos = await tabelaExiste(db, 'cozinha_turnos');
  const temItens = await tabelaExiste(db, 'cozinha_itens');
  if (!temTurnos || !temItens) {
    return {
      success: true,
      disponivel: false,
      motivo: 'COZINHA_NAO_OPERACIONAL',
      empresa_id: emp,
      estado: 'INDISPONIVEL',
      em_preparacao: 0,
      aguardando: 0,
      prontos_aguardando: 0,
      setores: {
        COZINHA: { aguardando: 0, em_preparacao: 0, prontos_aguardando: 0 },
        BAR: { aguardando: 0, em_preparacao: 0, prontos_aguardando: 0 }
      },
      gerado_em: new Date().toISOString()
    };
  }
  // Se o flag global ainda não subiu no boot, tenta ler mesmo assim (tabelas existem).
  if (!cozinhaOperacional(opts)) {
    /* segue: leitura somente — dashboard não pode zerar a fila no boot */
  }

  const turnosAbertos = await all(db, `
    SELECT t.id, t.unidade_id, t.abertura_em,
           t.meta_preparo_minutos_snapshot, t.meta_espera_minutos_snapshot,
           u.codigo AS unidade_codigo
    FROM cozinha_turnos t
    LEFT JOIN cozinha_unidades u ON u.id = t.unidade_id AND u.empresa_id = t.empresa_id
    WHERE t.empresa_id = ?
      AND t.estado = 'ABERTA'
    ORDER BY t.id DESC
  `, [emp]);

  if (!turnosAbertos.length) {
    return {
      success: true,
      disponivel: true,
      empresa_id: emp,
      estado: 'FECHADA',
      turnos_abertos: 0,
      unidades: [],
      preparo_medio_minutos: null,
      espera_media_minutos: null,
      pronto_retirada_medio_minutos: null,
      maior_preparo_minutos: null,
      em_preparacao: 0,
      aguardando: 0,
      prontos_aguardando: 0,
      atrasados: 0,
      meta_preparo_minutos: null,
      meta_espera_minutos: null,
      preparo_mais_antigo_em: null,
      setores: {
        COZINHA: { aguardando: 0, em_preparacao: 0, prontos_aguardando: 0 },
        BAR: { aguardando: 0, em_preparacao: 0, prontos_aguardando: 0 }
      },
      gerado_em: new Date().toISOString()
    };
  }

  const turnoIds = turnosAbertos.map((t) => Number(t.id));
  const placeholders = turnoIds.map(() => '?').join(',');
  // Mesma regra do KDS: pedido comercial CANCELADO não conta na fila ativa.
  const sqlPedidoAtivo = `(p.id IS NULL OR UPPER(COALESCE(p.status, '')) <> 'CANCELADO')`;

  const tempos = await get(db, `
    SELECT
      AVG(CASE WHEN i.preparo_iniciado_em IS NOT NULL AND i.pronto_em IS NOT NULL
        THEN (julianday(i.pronto_em)-julianday(i.preparo_iniciado_em))*1440 END) AS preparo_medio,
      MAX(CASE WHEN i.preparo_iniciado_em IS NOT NULL AND i.pronto_em IS NOT NULL
        THEN (julianday(i.pronto_em)-julianday(i.preparo_iniciado_em))*1440 END) AS maior_preparo,
      AVG(CASE WHEN r.enviada_em IS NOT NULL AND i.pronto_em IS NOT NULL
        THEN (julianday(i.pronto_em)-julianday(r.enviada_em))*1440 END) AS espera_media,
      AVG(CASE WHEN i.pronto_em IS NOT NULL AND r.retirada_em IS NOT NULL
        THEN (julianday(r.retirada_em)-julianday(i.pronto_em))*1440 END) AS pronto_retirada
    FROM cozinha_itens i
    JOIN cozinha_rodadas r ON r.id = i.rodada_id AND r.empresa_id = i.empresa_id
    LEFT JOIN pedidos p ON p.id = i.pedido_id AND p.empresa_id = i.empresa_id
    WHERE i.empresa_id = ?
      AND i.turno_id IN (${placeholders})
      AND ${sqlPedidoAtivo}
  `, [emp, ...turnoIds]);

  // Mesma resolução de setor do KDS (snapshot/cadastro → tipo_item).
  const sqlSetorItem = `
    CASE
      WHEN UPPER(TRIM(COALESCE(i.setor_destino, ''))) = 'NENHUM' THEN NULL
      WHEN UPPER(TRIM(COALESCE(i.setor_destino, ''))) IN ('COZINHA', 'BAR')
        THEN UPPER(TRIM(i.setor_destino))
      WHEN UPPER(COALESCE(i.tipo_item, '')) = 'BEBIDA' THEN 'BAR'
      WHEN UPPER(COALESCE(i.tipo_item, '')) IN ('PASTEL', 'OUTRO') THEN 'COZINHA'
      ELSE NULL
    END
  `;

  // Conta só o que o KDS mostra na fila ativa (exclui pedido comercial cancelado).
  const filas = await get(db, `
    SELECT
      COUNT(CASE WHEN UPPER(TRIM(i.estado_preparacao)) = 'EM_PREPARACAO' THEN 1 END) AS em_preparacao,
      COUNT(CASE WHEN UPPER(TRIM(i.estado_preparacao)) = 'AGUARDANDO' THEN 1 END) AS aguardando,
      COUNT(CASE WHEN UPPER(TRIM(i.estado_preparacao)) = 'PRONTO'
        AND UPPER(TRIM(COALESCE(r.retirada_estado,''))) <> 'RETIRADA' THEN 1 END) AS prontos_aguardando,
      MIN(CASE WHEN UPPER(TRIM(i.estado_preparacao)) = 'EM_PREPARACAO'
        THEN i.preparo_iniciado_em END) AS preparo_mais_antigo_em,
      COUNT(CASE WHEN (${sqlSetorItem}) = 'COZINHA'
        AND UPPER(TRIM(i.estado_preparacao)) = 'AGUARDANDO' THEN 1 END) AS cozinha_aguardando,
      COUNT(CASE WHEN (${sqlSetorItem}) = 'COZINHA'
        AND UPPER(TRIM(i.estado_preparacao)) = 'EM_PREPARACAO' THEN 1 END) AS cozinha_em_preparacao,
      COUNT(CASE WHEN (${sqlSetorItem}) = 'COZINHA'
        AND UPPER(TRIM(i.estado_preparacao)) = 'PRONTO'
        AND UPPER(TRIM(COALESCE(r.retirada_estado,''))) <> 'RETIRADA' THEN 1 END) AS cozinha_prontos,
      COUNT(CASE WHEN (${sqlSetorItem}) = 'BAR'
        AND UPPER(TRIM(i.estado_preparacao)) = 'AGUARDANDO' THEN 1 END) AS bar_aguardando,
      COUNT(CASE WHEN (${sqlSetorItem}) = 'BAR'
        AND UPPER(TRIM(i.estado_preparacao)) = 'EM_PREPARACAO' THEN 1 END) AS bar_em_preparacao,
      COUNT(CASE WHEN (${sqlSetorItem}) = 'BAR'
        AND UPPER(TRIM(i.estado_preparacao)) = 'PRONTO'
        AND UPPER(TRIM(COALESCE(r.retirada_estado,''))) <> 'RETIRADA' THEN 1 END) AS bar_prontos
    FROM cozinha_itens i
    LEFT JOIN cozinha_rodadas r
      ON r.id = i.rodada_id AND r.empresa_id = i.empresa_id
    LEFT JOIN pedidos p ON p.id = i.pedido_id AND p.empresa_id = i.empresa_id
    WHERE i.empresa_id = ?
      AND i.turno_id IN (${placeholders})
      AND ${sqlPedidoAtivo}
  `, [emp, ...turnoIds]);

  const metaEspera = turnosAbertos
    .map((t) => (t.meta_espera_minutos_snapshot != null ? Number(t.meta_espera_minutos_snapshot) : null))
    .find((n) => Number.isFinite(n) && n > 0) || null;
  const metaPreparo = turnosAbertos
    .map((t) => (t.meta_preparo_minutos_snapshot != null ? Number(t.meta_preparo_minutos_snapshot) : null))
    .find((n) => Number.isFinite(n) && n > 0) || null;

  let atrasados = 0;
  if (metaEspera != null) {
    const rowAtraso = await get(db, `
      SELECT COUNT(*) AS total
      FROM cozinha_itens i
      JOIN cozinha_rodadas r ON r.id = i.rodada_id AND r.empresa_id = i.empresa_id
      LEFT JOIN pedidos p ON p.id = i.pedido_id AND p.empresa_id = i.empresa_id
      WHERE i.empresa_id = ?
        AND i.turno_id IN (${placeholders})
        AND ${sqlPedidoAtivo}
        AND i.estado_preparacao IN ('AGUARDANDO','EM_PREPARACAO','PRONTO')
        AND COALESCE(r.retirada_estado,'') <> 'RETIRADA'
        AND r.enviada_em IS NOT NULL
        AND (julianday('now') - julianday(r.enviada_em)) * 1440 > ?
    `, [emp, ...turnoIds, metaEspera]);
    atrasados = inteiro(rowAtraso && rowAtraso.total);
  }

  const preparoMedio = round1(tempos && tempos.preparo_medio);
  const esperaMedia = round1(tempos && tempos.espera_media);
  const acimaMetaPreparo = metaPreparo != null && preparoMedio != null && preparoMedio > metaPreparo;
  const acimaMetaEspera = metaEspera != null && esperaMedia != null && esperaMedia > metaEspera;
  const tom = (atrasados > 0 || acimaMetaPreparo || acimaMetaEspera)
    ? 'warn'
    : 'ok';

  return {
    success: true,
    disponivel: true,
    empresa_id: emp,
    estado: 'ABERTA',
    turnos_abertos: turnosAbertos.length,
    unidades: turnosAbertos.map((t) => ({
      id: Number(t.unidade_id),
      codigo: t.unidade_codigo || null,
      turno_id: Number(t.id)
    })),
    preparo_medio_minutos: preparoMedio,
    espera_media_minutos: esperaMedia,
    pronto_retirada_medio_minutos: round1(tempos && tempos.pronto_retirada),
    maior_preparo_minutos: round1(tempos && tempos.maior_preparo),
    em_preparacao: inteiro(filas && filas.em_preparacao),
    aguardando: inteiro(filas && filas.aguardando),
    prontos_aguardando: inteiro(filas && filas.prontos_aguardando),
    atrasados,
    meta_preparo_minutos: metaPreparo,
    meta_espera_minutos: metaEspera,
    preparo_mais_antigo_em: (filas && filas.preparo_mais_antigo_em) || null,
    setores: {
      COZINHA: {
        aguardando: inteiro(filas && filas.cozinha_aguardando),
        em_preparacao: inteiro(filas && filas.cozinha_em_preparacao),
        prontos_aguardando: inteiro(filas && filas.cozinha_prontos)
      },
      BAR: {
        aguardando: inteiro(filas && filas.bar_aguardando),
        em_preparacao: inteiro(filas && filas.bar_em_preparacao),
        prontos_aguardando: inteiro(filas && filas.bar_prontos)
      }
    },
    tom,
    gerado_em: new Date().toISOString()
  };
}

module.exports = {
  obterMetricasTempoEmpresa
};

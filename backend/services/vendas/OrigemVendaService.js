/**
 * Origens da venda — cadastro e resolução para PDV / cupom interno.
 * Não participa do XML NF-e/NFC-e nem de infCpl.
 */
'use strict';

const {
  ORIGENS_PADRAO,
  garantirSchemaOrigensVendaAsync,
  semearOrigensPadrao
} = require('./origensVendaSchema');

const CODIGO_LOJA_FISICA = '01';

function erroOrigem(code, message, statusCode = 400) {
  const err = new Error(message);
  err.code = code;
  err.codigo = code;
  err.statusCode = statusCode;
  return err;
}

function prometer(db, metodo, sql, params) {
  return new Promise((resolve, reject) => {
    db[metodo](sql, params || [], function onDone(err, rows) {
      if (err) reject(err);
      else if (metodo === 'run') resolve({ lastID: this.lastID, changes: this.changes });
      else resolve(rows);
    });
  });
}

function agora() {
  return new Date().toISOString();
}

function exigirEmpresaId(empresaId) {
  const id = Number(empresaId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw erroOrigem('EMPRESA_OBRIGATORIA', 'empresaId é obrigatório.', 400);
  }
  return id;
}

/** Aceita "1", "01", 1 → "01". */
function normalizarCodigoOrigem(valor) {
  const bruto = String(valor == null ? '' : valor).trim();
  if (!bruto) {
    throw erroOrigem('ORIGEM_CODIGO_INVALIDO', 'Informe o código da origem.');
  }
  if (!/^\d{1,4}$/.test(bruto)) {
    throw erroOrigem(
      'ORIGEM_CODIGO_INVALIDO',
      'O código da origem deve ser numérico (ex.: 01, 02).'
    );
  }
  const n = Number(bruto);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw erroOrigem('ORIGEM_CODIGO_INVALIDO', 'O código da origem é inválido.');
  }
  return String(n).padStart(2, '0');
}

function normalizarNome(valor) {
  const nome = String(valor == null ? '' : valor).trim().replace(/\s+/g, ' ');
  if (!nome) throw erroOrigem('ORIGEM_NOME_INVALIDO', 'Informe o nome da origem.');
  if (nome.length > 80) {
    throw erroOrigem('ORIGEM_NOME_INVALIDO', 'O nome da origem deve ter no máximo 80 caracteres.');
  }
  return nome.toUpperCase();
}

function mapearOrigem(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    empresa_id: Number(row.empresa_id),
    codigo: String(row.codigo),
    nome: String(row.nome),
    ativo: Number(row.ativo) === 1,
    sistema: Number(row.sistema) === 1,
    criado_em: row.criado_em || null,
    atualizado_em: row.atualizado_em || null
  };
}

async function garantirCatalogoEmpresa(db, empresaId) {
  await garantirSchemaOrigensVendaAsync(db);
  await semearOrigensPadrao(db, empresaId, agora());
}

async function listarOrigens(db, empresaId, { somenteAtivas = false } = {}) {
  const emp = exigirEmpresaId(empresaId);
  await garantirCatalogoEmpresa(db, emp);
  const sql = somenteAtivas
    ? `SELECT * FROM origens_venda WHERE empresa_id = ? AND ativo = 1 ORDER BY codigo COLLATE NOCASE`
    : `SELECT * FROM origens_venda WHERE empresa_id = ? ORDER BY codigo COLLATE NOCASE`;
  const rows = await prometer(db, 'all', sql, [emp]);
  return (rows || []).map(mapearOrigem);
}

async function obterPorCodigo(db, empresaId, codigoRaw, { exigirAtiva = false } = {}) {
  const emp = exigirEmpresaId(empresaId);
  await garantirCatalogoEmpresa(db, emp);
  const codigo = normalizarCodigoOrigem(codigoRaw);
  const row = await prometer(
    db,
    'get',
    `SELECT * FROM origens_venda WHERE empresa_id = ? AND codigo = ?`,
    [emp, codigo]
  );
  if (!row) {
    throw erroOrigem(
      'ORIGEM_NAO_ENCONTRADA',
      'Origem não encontrada. Verifique o código informado.',
      404
    );
  }
  if (exigirAtiva && Number(row.ativo) !== 1) {
    throw erroOrigem(
      'ORIGEM_INATIVA',
      'Origem não encontrada. Verifique o código informado.',
      409
    );
  }
  return mapearOrigem(row);
}

async function resolverOrigemLojaFisica(db, empresaId) {
  return obterPorCodigo(db, empresaId, CODIGO_LOJA_FISICA, { exigirAtiva: true });
}

/**
 * Resolve origem para persistência na venda.
 * - codigo informado → valida ativo
 * - omitido → LOJA FÍSICA (01)
 * - exigirCodigo=true → obriga código (venda por valor)
 */
async function resolverOrigemParaVenda(db, empresaId, codigoRaw, { exigirCodigo = false } = {}) {
  const informado = codigoRaw != null && String(codigoRaw).trim() !== '';
  if (exigirCodigo && !informado) {
    throw erroOrigem('ORIGEM_CODIGO_OBRIGATORIO', 'Informe o código da origem.');
  }
  if (!informado) {
    return resolverOrigemLojaFisica(db, empresaId);
  }
  return obterPorCodigo(db, empresaId, codigoRaw, { exigirAtiva: true });
}

function snapshotOrigemVenda(origem) {
  if (!origem) return { origem_venda_id: null, origem_venda_codigo: null, origem_venda_nome: null };
  return {
    origem_venda_id: Number(origem.id) || null,
    origem_venda_codigo: String(origem.codigo || ''),
    origem_venda_nome: String(origem.nome || '')
  };
}

async function cadastrarOrigem(db, empresaId, entrada = {}) {
  const emp = exigirEmpresaId(empresaId);
  await garantirCatalogoEmpresa(db, emp);
  const codigo = normalizarCodigoOrigem(entrada.codigo);
  const nome = normalizarNome(entrada.nome);
  const ativo = entrada.ativo === false || entrada.ativo === 0 || entrada.ativo === '0' ? 0 : 1;
  const ts = agora();
  try {
    const r = await prometer(
      db,
      'run',
      `INSERT INTO origens_venda
        (empresa_id, codigo, nome, ativo, sistema, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 0, ?, ?)`,
      [emp, codigo, nome, ativo, ts, ts]
    );
    return obterPorId(db, emp, r.lastID);
  } catch (err) {
    if (/UNIQUE/i.test(String(err && err.message))) {
      throw erroOrigem('ORIGEM_CODIGO_DUPLICADO', `Já existe origem com o código ${codigo}.`, 409);
    }
    throw err;
  }
}

async function obterPorId(db, empresaId, id) {
  const emp = exigirEmpresaId(empresaId);
  const origemId = Number(id);
  if (!Number.isSafeInteger(origemId) || origemId <= 0) {
    throw erroOrigem('ORIGEM_ID_INVALIDO', 'Identificador da origem inválido.');
  }
  await garantirCatalogoEmpresa(db, emp);
  const row = await prometer(
    db,
    'get',
    `SELECT * FROM origens_venda WHERE id = ? AND empresa_id = ?`,
    [origemId, emp]
  );
  if (!row) throw erroOrigem('ORIGEM_NAO_ENCONTRADA', 'Origem não encontrada.', 404);
  return mapearOrigem(row);
}

async function atualizarOrigem(db, empresaId, id, entrada = {}) {
  const atual = await obterPorId(db, empresaId, id);
  const nome = entrada.nome != null ? normalizarNome(entrada.nome) : atual.nome;
  let ativo = atual.ativo ? 1 : 0;
  if (entrada.ativo !== undefined) {
    ativo = entrada.ativo === false || entrada.ativo === 0 || entrada.ativo === '0' ? 0 : 1;
  }
  // Código imutável após cadastro (evita quebrar reimpressões históricas por confusão).
  if (entrada.codigo != null && normalizarCodigoOrigem(entrada.codigo) !== atual.codigo) {
    throw erroOrigem(
      'ORIGEM_CODIGO_IMUTAVEL',
      'O código da origem não pode ser alterado. Inative e cadastre outro se necessário.',
      409
    );
  }
  const ts = agora();
  await prometer(
    db,
    'run',
    `UPDATE origens_venda
        SET nome = ?, ativo = ?, atualizado_em = ?
      WHERE id = ? AND empresa_id = ?`,
    [nome, ativo, ts, atual.id, atual.empresa_id]
  );
  return obterPorId(db, empresaId, atual.id);
}

async function inativarOrigem(db, empresaId, id) {
  return atualizarOrigem(db, empresaId, id, { ativo: false });
}

module.exports = {
  CODIGO_LOJA_FISICA,
  ORIGENS_PADRAO,
  normalizarCodigoOrigem,
  listarOrigens,
  obterPorCodigo,
  obterPorId,
  resolverOrigemLojaFisica,
  resolverOrigemParaVenda,
  snapshotOrigemVenda,
  cadastrarOrigem,
  atualizarOrigem,
  inativarOrigem,
  garantirCatalogoEmpresa
};

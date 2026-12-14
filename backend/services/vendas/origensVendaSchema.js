/**
 * Cadastro de origens da venda (controle interno / cupom).
 * Evolução aditiva: CREATE IF NOT EXISTS + ALTER ADD COLUMN.
 * Não altera XML fiscal nem Motor Fiscal.
 */
'use strict';

const ORIGENS_PADRAO = Object.freeze([
  { codigo: '01', nome: 'LOJA FÍSICA' },
  { codigo: '02', nome: 'IFOOD' },
  { codigo: '03', nome: 'CARDÁPIO ONLINE' },
  { codigo: '04', nome: 'WHATSAPP' },
  { codigo: '05', nome: 'DELIVERY PRÓPRIO' }
]);

const COLUNAS_VENDAS_ORIGEM = Object.freeze([
  ['origem_venda_id', 'INTEGER'],
  ['origem_venda_codigo', 'TEXT'],
  ['origem_venda_nome', 'TEXT']
]);

function prometer(db, metodo, sql, params) {
  return new Promise((resolve, reject) => {
    db[metodo](sql, params || [], function onDone(err, rows) {
      if (err) reject(err);
      else if (metodo === 'run') resolve({ lastID: this.lastID, changes: this.changes });
      else resolve(rows);
    });
  });
}

async function colunasDe(db, tabela) {
  const rows = await prometer(db, 'all', `PRAGMA table_info(${tabela})`);
  return new Set((rows || []).map((row) => row.name));
}

async function acrescentarColunas(db, tabela, definicoes) {
  const existentes = await colunasDe(db, tabela);
  if (!existentes.size) return;
  for (const [nome, tipo] of definicoes) {
    if (existentes.has(nome)) continue;
    await prometer(db, 'run', `ALTER TABLE ${tabela} ADD COLUMN ${nome} ${tipo}`);
  }
}

async function garantirTabelaOrigensVenda(db) {
  await prometer(db, 'run', `
    CREATE TABLE IF NOT EXISTS origens_venda (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      empresa_id INTEGER NOT NULL,
      codigo TEXT NOT NULL,
      nome TEXT NOT NULL,
      ativo INTEGER NOT NULL DEFAULT 1,
      sistema INTEGER NOT NULL DEFAULT 0,
      criado_em TEXT NOT NULL,
      atualizado_em TEXT NOT NULL,
      UNIQUE(empresa_id, codigo)
    )
  `);
  await prometer(
    db,
    'run',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_origens_venda_empresa_codigo ON origens_venda(empresa_id, codigo)'
  );
  await prometer(
    db,
    'run',
    'CREATE INDEX IF NOT EXISTS idx_origens_venda_empresa_ativo ON origens_venda(empresa_id, ativo)'
  );
}

async function garantirColunasVendaOrigem(db) {
  await acrescentarColunas(db, 'vendas', COLUNAS_VENDAS_ORIGEM);
}

async function semearOrigensPadrao(db, empresaId, agoraIso) {
  const emp = Number(empresaId);
  if (!Number.isSafeInteger(emp) || emp <= 0) return;
  for (const seed of ORIGENS_PADRAO) {
    await prometer(
      db,
      'run',
      `INSERT OR IGNORE INTO origens_venda
        (empresa_id, codigo, nome, ativo, sistema, criado_em, atualizado_em)
       VALUES (?, ?, ?, 1, 1, ?, ?)`,
      [emp, seed.codigo, seed.nome, agoraIso, agoraIso]
    );
  }
}

async function semearOrigensParaEmpresasExistentes(db) {
  const agora = new Date().toISOString();
  const empresas = await prometer(db, 'all', 'SELECT id FROM empresas WHERE id IS NOT NULL');
  for (const row of empresas || []) {
    await semearOrigensPadrao(db, row.id, agora);
  }
}

async function garantirSchemaOrigensVendaAsync(db) {
  if (!db) return;
  await garantirTabelaOrigensVenda(db);
  await garantirColunasVendaOrigem(db);
  try {
    await semearOrigensParaEmpresasExistentes(db);
  } catch (err) {
    // Empresas podem ainda não existir no bootstrap; seed sob demanda no serviço.
    if (!/no such table:\s*empresas/i.test(String(err && err.message))) throw err;
  }
}

function garantirSchemaOrigensVenda(db, callback) {
  const done = typeof callback === 'function' ? callback : () => {};
  garantirSchemaOrigensVendaAsync(db).then(() => done(null)).catch(done);
}

module.exports = {
  ORIGENS_PADRAO,
  COLUNAS_VENDAS_ORIGEM,
  garantirSchemaOrigensVenda,
  garantirSchemaOrigensVendaAsync,
  garantirTabelaOrigensVenda,
  garantirColunasVendaOrigem,
  semearOrigensPadrao
};

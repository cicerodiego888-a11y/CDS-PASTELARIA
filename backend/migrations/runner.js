/**
 * Runner central de migrations versionadas do CDS Sistemas.
 *
 * Tabela de controle: schema_migrations
 *   id, versao, nome_arquivo, checksum_sha256, aplicada_em, resultado,
 *   versao_sistema, detalhes_json
 *
 * Garantias:
 *  - Execução duplicada impedida (id PK + status APLICADA/BASELINE_ADOTADA).
 *  - Checksum SHA-256 do arquivo detecta alteração indevida pós-aplicação
 *    (status DIVERGENTE).
 *  - NUNCA aplica automaticamente: `aplicar` exige chamada explícita.
 *  - `verificar` é somente leitura (não cria schema_migrations).
 *  - `adotarBaseline` registra migrations já aplicadas manualmente, somente
 *    quando toda a estrutura esperada existe — sem executar DDL.
 *
 * CLI:
 *   node backend/migrations/runner.js verificar [--db <caminho>]
 *   node backend/migrations/runner.js aplicar <id...> --db <caminho>
 *   node backend/migrations/runner.js baseline <id...> --db <caminho>
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MIGRATIONS_DIR = __dirname;
const { MIGRATIONS } = require('./manifest');

const RESULTADOS = Object.freeze({
  APLICADA: 'APLICADA',
  BASELINE_ADOTADA: 'BASELINE_ADOTADA',
  ERRO: 'ERRO'
});

const STATUS_AVALIACAO = Object.freeze({
  APLICADA: 'APLICADA',
  PENDENTE: 'PENDENTE',
  PARCIAL: 'PARCIAL',
  DIVERGENTE: 'DIVERGENTE',
  NAO_REGISTRADA: 'NAO_REGISTRADA'
});

function dbRun(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function cb(err) {
      if (err) return reject(err);
      resolve(this);
    });
  });
}

function dbGet(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
  });
}

function dbAll(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
  });
}

function dbExec(db, sql) {
  return new Promise((resolve, reject) => {
    db.exec(sql, (err) => (err ? reject(err) : resolve()));
  });
}

function versaoSistema() {
  try {
    return String(require('../../package.json').version || 'desconhecida');
  } catch (_) {
    return 'desconhecida';
  }
}

function caminhoArquivo(migracao) {
  return path.join(MIGRATIONS_DIR, migracao.arquivo);
}

function checksumArquivo(migracao) {
  const conteudo = fs.readFileSync(caminhoArquivo(migracao));
  return crypto.createHash('sha256').update(conteudo).digest('hex');
}

function carregarManifesto() {
  return MIGRATIONS.map((m) => ({
    ...m,
    caminho: caminhoArquivo(m),
    checksum: checksumArquivo(m),
    sql: fs.readFileSync(caminhoArquivo(m), 'utf8')
  }));
}

async function tabelaSchemaMigrationsExiste(db) {
  const row = await dbGet(db, `
    SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'
  `);
  return !!(row && row.name);
}

/** Cria a tabela de controle. Somente escrita — chamada por aplicar/baseline. */
async function garantirTabelaSchemaMigrations(db) {
  await dbRun(db, `
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY NOT NULL,
      versao INTEGER NOT NULL,
      nome_arquivo TEXT NOT NULL,
      checksum_sha256 TEXT NOT NULL,
      aplicada_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      resultado TEXT NOT NULL,
      versao_sistema TEXT,
      detalhes_json TEXT
    )
  `);
  await dbRun(db, `
    CREATE INDEX IF NOT EXISTS idx_schema_migrations_versao
      ON schema_migrations(versao)
  `);
}

async function lerRegistro(db, id) {
  if (!(await tabelaSchemaMigrationsExiste(db))) return null;
  return dbGet(db, 'SELECT * FROM schema_migrations WHERE id = ?', [id]);
}

const TIPO_SQLITE = Object.freeze({
  tabela: 'table',
  indice: 'index',
  trigger: 'trigger',
  view: 'view'
});

async function verificarObjeto(db, objeto) {
  if (objeto.tipo === 'coluna') {
    const cols = await dbAll(db, `PRAGMA table_info(${objeto.tabela})`);
    return (cols || []).some((c) => String(c.name) === String(objeto.nome));
  }
  const tipoSql = TIPO_SQLITE[objeto.tipo];
  if (!tipoSql) return false;
  const row = await dbGet(db, `
    SELECT name FROM sqlite_master WHERE type = ? AND name = ?
  `, [tipoSql, objeto.nome]);
  return !!(row && row.name);
}

async function avaliarEstrutura(db, migracao) {
  const presentes = [];
  const ausentes = [];
  for (const objeto of migracao.objetos || []) {
    const ok = await verificarObjeto(db, objeto);
    (ok ? presentes : ausentes).push(
      objeto.tipo === 'coluna' ? `${objeto.tabela}.${objeto.nome}` : objeto.nome
    );
  }
  return { presentes, ausentes, completo: ausentes.length === 0 };
}

function descreverObjeto(objeto) {
  return objeto.tipo === 'coluna' ? `${objeto.tabela}.${objeto.nome}` : objeto.nome;
}

/**
 * Avalia uma migration contra o banco.
 * @returns {Promise<object>} status + evidências
 */
async function avaliarMigracao(db, migracao) {
  const registro = await lerRegistro(db, migracao.id);
  const estrutura = await avaliarEstrutura(db, migracao);

  if (registro) {
    const checksumOk = String(registro.checksum_sha256) === migracao.checksum;
    if (!checksumOk) {
      return {
        ...resumoMigracao(migracao, registro),
        status: STATUS_AVALIACAO.DIVERGENTE,
        estrutura,
        motivo: 'checksum do arquivo difere do registrado — migration alterada após aplicação'
      };
    }
    if (!estrutura.completo) {
      return {
        ...resumoMigracao(migracao, registro),
        status: STATUS_AVALIACAO.PARCIAL,
        estrutura,
        motivo: `registrada como ${registro.resultado}, mas estrutura incompleta: ${estrutura.ausentes.join(', ')}`
      };
    }
    return {
      ...resumoMigracao(migracao, registro),
      status: STATUS_AVALIACAO.APLICADA,
      estrutura
    };
  }

  if (estrutura.completo) {
    return {
      ...resumoMigracao(migracao, null),
      status: STATUS_AVALIACAO.NAO_REGISTRADA,
      estrutura,
      motivo: 'estrutura presente sem registro em schema_migrations — candidata a baseline'
    };
  }
  if (estrutura.presentes.length > 0) {
    return {
      ...resumoMigracao(migracao, null),
      status: STATUS_AVALIACAO.PARCIAL,
      estrutura,
      motivo: `aplicação parcial: ausentes ${estrutura.ausentes.join(', ')}`
    };
  }
  return {
    ...resumoMigracao(migracao, null),
    status: STATUS_AVALIACAO.PENDENTE,
    estrutura
  };
}

function resumoMigracao(migracao, registro) {
  return {
    id: migracao.id,
    versao: migracao.versao,
    nome_arquivo: migracao.arquivo,
    descricao: migracao.descricao,
    checksum_sha256: migracao.checksum,
    registrada: !!registro,
    resultado_registrado: registro ? registro.resultado : null,
    aplicada_em: registro ? registro.aplicada_em : null,
    versao_sistema: registro ? registro.versao_sistema : null
  };
}

/**
 * Verificação de compatibilidade — SOMENTE LEITURA.
 * Não cria schema_migrations. Nunca aplica DDL.
 */
async function verificarCompatibilidade(db, opts = {}) {
  const manifesto = opts.manifesto || carregarManifesto();
  const migracoes = [];
  for (const mig of manifesto) {
    migracoes.push(await avaliarMigracao(db, mig));
  }
  const pendentes = migracoes.filter((m) => m.status === STATUS_AVALIACAO.PENDENTE);
  const parciais = migracoes.filter((m) => m.status === STATUS_AVALIACAO.PARCIAL);
  const divergentes = migracoes.filter((m) => m.status === STATUS_AVALIACAO.DIVERGENTE);
  const naoRegistradas = migracoes.filter((m) => m.status === STATUS_AVALIACAO.NAO_REGISTRADA);
  return {
    ok: pendentes.length === 0 && parciais.length === 0 && divergentes.length === 0,
    resumo: {
      total: migracoes.length,
      aplicadas: migracoes.filter((m) => m.status === STATUS_AVALIACAO.APLICADA).length,
      pendentes: pendentes.map((m) => m.id),
      parciais: parciais.map((m) => ({ id: m.id, ausentes: m.estrutura.ausentes })),
      divergentes: divergentes.map((m) => m.id),
      nao_registradas: naoRegistradas.map((m) => m.id)
    },
    migracoes
  };
}

async function registrarMigracao(db, migracao, resultado, detalhes = {}) {
  await garantirTabelaSchemaMigrations(db);
  await dbRun(db, `
    INSERT INTO schema_migrations (
      id, versao, nome_arquivo, checksum_sha256, aplicada_em, resultado, versao_sistema, detalhes_json
    ) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, ?, ?, ?)
  `, [
    migracao.id,
    migracao.versao,
    migracao.arquivo,
    migracao.checksum,
    resultado,
    versaoSistema(),
    JSON.stringify(detalhes)
  ]);
}

/**
 * Aplica migrations PENDENTES explicitamente informadas.
 * Recusa: já registradas, divergentes, parciais ou com estrutura parcial.
 * @param {object} db conexão sqlite3
 * @param {string[]} ids ids do manifesto
 */
async function aplicarMigracoes(db, ids, opts = {}) {
  const manifesto = opts.manifesto || carregarManifesto();
  const porId = new Map(manifesto.map((m) => [m.id, m]));
  const resultados = [];

  for (const id of ids) {
    const migracao = porId.get(id);
    if (!migracao) {
      resultados.push({ id, status: 'ERRO', motivo: 'migration desconhecida no manifesto' });
      continue;
    }
    const avaliacao = await avaliarMigracao(db, migracao);
    if (avaliacao.status === STATUS_AVALIACAO.APLICADA) {
      resultados.push({ id, status: 'IGNORADA', motivo: 'já aplicada e registrada' });
      continue;
    }
    if (avaliacao.status === STATUS_AVALIACAO.DIVERGENTE) {
      resultados.push({ id, status: 'RECUSADA', motivo: avaliacao.motivo });
      continue;
    }
    if (avaliacao.status !== STATUS_AVALIACAO.PENDENTE) {
      resultados.push({
        id,
        status: 'RECUSADA',
        motivo: `aplicação automática só é permitida em PENDENTE (atual: ${avaliacao.status})`
      });
      continue;
    }

    let sql = migracao.sql;
    // Atomicidade: arquivos sem transação explícita rodam dentro de BEGIN/COMMIT.
    if (!/\bBEGIN\b/i.test(sql)) {
      sql = `BEGIN IMMEDIATE;\n${sql}\nCOMMIT;`;
    }
    try {
      await dbExec(db, sql);
    } catch (err) {
      try { await dbExec(db, 'ROLLBACK;'); } catch (_) { /* sem transação aberta */ }
      resultados.push({ id, status: 'ERRO', motivo: `falha na execução: ${err.message}` });
      continue;
    }

    const pos = await avaliarEstrutura(db, migracao);
    if (!pos.completo) {
      resultados.push({
        id,
        status: 'ERRO_VERIFICACAO',
        motivo: `estrutura incompleta após DDL: ${pos.ausentes.map(descreverObjeto).join(', ')}`
      });
      continue;
    }
    await registrarMigracao(db, migracao, RESULTADOS.APLICADA, { objetos: pos.presentes.length });
    resultados.push({ id, status: 'APLICADA', motivo: null });
  }
  return resultados;
}

/**
 * Adota como baseline migrations cuja estrutura já existe (aplicadas antes do
 * controle). Não executa DDL — apenas registra com checksum atual.
 */
async function adotarBaseline(db, ids, opts = {}) {
  const manifesto = opts.manifesto || carregarManifesto();
  const porId = new Map(manifesto.map((m) => [m.id, m]));
  const resultados = [];

  for (const id of ids) {
    const migracao = porId.get(id);
    if (!migracao) {
      resultados.push({ id, status: 'ERRO', motivo: 'migration desconhecida no manifesto' });
      continue;
    }
    const avaliacao = await avaliarMigracao(db, migracao);
    if (avaliacao.registrada) {
      resultados.push({ id, status: 'IGNORADA', motivo: 'já registrada' });
      continue;
    }
    if (avaliacao.status !== STATUS_AVALIACAO.NAO_REGISTRADA) {
      resultados.push({
        id,
        status: 'RECUSADA',
        motivo: `baseline só é permitida com estrutura completa (atual: ${avaliacao.status})`
      });
      continue;
    }
    await registrarMigracao(db, migracao, RESULTADOS.BASELINE_ADOTADA, {
      objetos: avaliacao.estrutura.presentes.length,
      nota: 'estrutura pré-existente adotada sem reexecução de DDL'
    });
    resultados.push({ id, status: 'BASELINE_ADOTADA', motivo: null });
  }
  return resultados;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const args = { comando: null, ids: [], db: null };
  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--db') { args.db = argv[++i]; continue; }
    if (!args.comando && !a.startsWith('--')) { args.comando = a; continue; }
    if (!a.startsWith('--')) args.ids.push(a);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv);
  const { resolverCaminhoBancoOperacional } = require('../lib/sqliteOfficialGuard');
  const dbPath = args.db
    ? path.resolve(args.db)
    : resolverCaminhoBancoOperacional();

  const sqlite3 = require('sqlite3').verbose();
  // Blindagem napi_throw: este script roda fora de backend/database.js.
  require('../lib/sqliteOfficialGuard').instalarBlindagemErroNativoSqlite3(sqlite3);
  const db = await new Promise((resolve, reject) => {
    const conn = new sqlite3.Database(dbPath, (err) => (err ? reject(err) : resolve(conn)));
  });
  try {
    await dbRun(db, 'PRAGMA busy_timeout = 30000');

    if (args.comando === 'verificar' || !args.comando) {
      const rel = await verificarCompatibilidade(db);
      console.log(JSON.stringify(rel.resumo, null, 2));
      for (const m of rel.migracoes) {
        console.log(`- ${m.id} v${m.versao}: ${m.status}${m.motivo ? ` (${m.motivo})` : ''}`);
      }
      process.exitCode = rel.ok ? 0 : 2;
      return;
    }
    if (args.comando === 'aplicar') {
      if (!args.ids.length) throw new Error('informe ao menos um id de migration');
      const out = await aplicarMigracoes(db, args.ids);
      console.log(JSON.stringify(out, null, 2));
      process.exitCode = out.every((r) => r.status === 'APLICADA' || r.status === 'IGNORADA') ? 0 : 2;
      return;
    }
    if (args.comando === 'baseline') {
      if (!args.ids.length) throw new Error('informe ao menos um id de migration');
      const out = await adotarBaseline(db, args.ids);
      console.log(JSON.stringify(out, null, 2));
      process.exitCode = out.every((r) => r.status === 'BASELINE_ADOTADA' || r.status === 'IGNORADA') ? 0 : 2;
      return;
    }
    throw new Error(`comando desconhecido: ${args.comando}`);
  } finally {
    await new Promise((resolve) => db.close(() => resolve()));
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[MIGRATIONS] erro fatal:', err && err.message ? err.message : err);
    process.exit(1);
  });
}

module.exports = {
  RESULTADOS,
  STATUS_AVALIACAO,
  carregarManifesto,
  garantirTabelaSchemaMigrations,
  verificarCompatibilidade,
  avaliarMigracao,
  aplicarMigracoes,
  adotarBaseline,
  versaoSistema
};

'use strict';

/**
 * P0 — NFC-e matriz × filial: UF do emitente em minúsculas ('ce')
 * causava rejeição SEFAZ 225 (schema). Cobre normalização/validação
 * da UF e isolamento da configuração fiscal por empresa_id.
 * SQLite :memory:, sem transmissão, sem banco real.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const sqlite3 = require('sqlite3').verbose();

const { normalizarUfSigla, erroUfInvalida, UFS_BRASIL } = require('../../backend/services/fiscal/utils');
const {
  garantirSchemaFiscalEmpresaAsync,
  carregarConfiguracaoFiscalEmpresa,
  montarConfigEmpresa
} = require('../../backend/services/fiscal/empresasConfiguracaoFiscal');

function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function cb(err) { if (err) reject(err); else resolve(this); });
  });
}
function open() {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(':memory:', (err) => (err ? reject(err) : resolve(db)));
  });
}
function close(db) { return new Promise((r) => db.close(() => r())); }

async function base() {
  const db = await open();
  await run(db, `CREATE TABLE empresas (
    id INTEGER PRIMARY KEY, cnpj TEXT, razao_social TEXT, nome_fantasia TEXT,
    inscricao_estadual TEXT, inscricao_municipal TEXT, ativo INTEGER DEFAULT 1)`);
  await run(db, `INSERT INTO empresas (id, cnpj, razao_social, nome_fantasia, inscricao_estadual) VALUES
    (1,'38204469000115','MATRIZ LTDA','MATRIZ','012345670001'),
    (2,'38204469000204','FILIAL LTDA','FILIAL','012345670002'),
    (3,'38204469000387','FILIAL3 LTDA','FILIAL3','012345670003')`);
  await garantirSchemaFiscalEmpresaAsync(db);
  return db;
}

async function inserirCfg(db, empresaId, uf, ie = '123') {
  await run(db, `INSERT INTO empresas_configuracao_fiscal
    (empresa_id, ambiente, uf, codigo_uf, serie, numero_atual, crt, ie,
     municipio_codigo, municipio_nome)
    VALUES (?, 1, ?, '23', 1, 1, '1', ?, '2307304', 'JUAZEIRO DO NORTE')`,
    [empresaId, uf, ie]);
}

describe('P0 — UF do emitente NFC-e (rejeição 225)', { concurrency: false }, () => {

  it('normalizarUfSigla: ce→CE, CE→CE, espaços→trim, inválida→null', () => {
    assert.equal(normalizarUfSigla('ce'), 'CE');
    assert.equal(normalizarUfSigla('CE'), 'CE');
    assert.equal(normalizarUfSigla('  ce  '), 'CE');
    assert.equal(normalizarUfSigla('sp'), 'SP');
    assert.equal(normalizarUfSigla('XX'), null);
    assert.equal(normalizarUfSigla(''), null);
    assert.equal(normalizarUfSigla(null), null);
    assert.ok(UFS_BRASIL.includes('CE') && UFS_BRASIL.length === 27);
    const err = erroUfInvalida('XX');
    assert.equal(err.code, 'UF_INVALIDA');
  });

  it('matriz (uf=CE) e filial (uf=ce) geram config com UF normalizada CE', async () => {
    const db = await base();
    try {
      await inserirCfg(db, 1, 'CE');
      await inserirCfg(db, 2, 'ce'); // reproduz o cadastro real da filial
      const { row: row1, empresa: emp1 } = await carregarConfiguracaoFiscalEmpresa(1, db);
      const { row: row2, empresa: emp2 } = await carregarConfiguracaoFiscalEmpresa(2, db);
      const cfg1 = montarConfigEmpresa({ empresa: emp1, row: row1, validarUrls: false });
      const cfg2 = montarConfigEmpresa({ empresa: emp2, row: row2, validarUrls: false });
      assert.equal(cfg1.uf, 'CE');
      assert.equal(cfg2.uf, 'CE', 'uf=ce deve ser normalizada para CE');
      // isolamento: cada config pertence à própria empresa/CNPJ
      assert.equal(cfg1.empresaId, 1);
      assert.equal(cfg2.empresaId, 2);
      assert.equal(cfg1.cnpj, '38204469000115');
      assert.equal(cfg2.cnpj, '38204469000204');
      assert.notEqual(cfg1.cnpj, cfg2.cnpj);
    } finally { await close(db); }
  });

  it('UF inválida bloqueia a configuração fiscal (não assume CE)', async () => {
    const db = await base();
    try {
      await inserirCfg(db, 1, 'XX');
      const { row, empresa } = await carregarConfiguracaoFiscalEmpresa(1, db);
      assert.throws(
        () => montarConfigEmpresa({ empresa, row, validarUrls: false }),
        (e) => e.code === 'UF_INVALIDA'
      );
    } finally { await close(db); }
  });

  it('matriz, filial 2 e filial 3: cada config usa CNPJ/IE/UF da própria empresa', async () => {
    const db = await base();
    try {
      // reproduz o cadastro real: IE da filial 3 gravada igual à da matriz
      await run(db, `UPDATE empresas SET inscricao_estadual='061672793' WHERE id IN (1,3)`);
      await run(db, `UPDATE empresas SET inscricao_estadual='072405309' WHERE id=2`);
      await inserirCfg(db, 1, 'CE', null);
      await inserirCfg(db, 2, 'ce', null);
      await inserirCfg(db, 3, 'CE', null);
      const cfgs = {};
      for (const id of [1, 2, 3]) {
        const { row, empresa } = await carregarConfiguracaoFiscalEmpresa(id, db);
        cfgs[id] = montarConfigEmpresa({ empresa, row, validarUrls: false });
      }
      assert.equal(cfgs[1].cnpj, '38204469000115');
      assert.equal(cfgs[2].cnpj, '38204469000204');
      assert.equal(cfgs[3].cnpj, '38204469000387');
      assert.equal(cfgs[1].ie, '061672793');
      assert.equal(cfgs[2].ie, '072405309');
      assert.equal(cfgs[3].ie, '061672793'); // reflete o cadastro — IE é dado da empresa, não do código
      for (const id of [1, 2, 3]) assert.equal(cfgs[id].uf, 'CE');
      assert.equal(cfgs[1].empresaId, 1);
      assert.equal(cfgs[2].empresaId, 2);
      assert.equal(cfgs[3].empresaId, 3);
    } finally { await close(db); }
  });

  it('troca matriz→filial não reaproveita config (empresaId distinto, sem cache)', async () => {
    const db = await base();
    try {
      await inserirCfg(db, 1, 'CE');
      await inserirCfg(db, 2, 'ce');
      const c1 = montarConfigEmpresa({ ...(await carregarConfiguracaoFiscalEmpresa(1, db)), validarUrls: false });
      const c2 = montarConfigEmpresa({ ...(await carregarConfiguracaoFiscalEmpresa(2, db)), validarUrls: false });
      assert.equal(c1.fonte, 'EMPRESA');
      assert.equal(c2.fonte, 'EMPRESA');
      assert.equal(c1.empresaId, 1);
      assert.equal(c2.empresaId, 2);
      assert.equal(c1.uf, 'CE');
      assert.equal(c2.uf, 'CE');
      // CNPJ/emitente nunca misturados: cada config carrega o CNPJ da própria empresa
      assert.equal(c1.cnpj, '38204469000115');
      assert.equal(c2.cnpj, '38204469000204');
    } finally { await close(db); }
  });
});

'use strict';

/**
 * PDV MULTIEMPRESA — escopo=estabelecimento das mesas.
 * Mesas físicas visíveis para todas as empresas autorizadas do operador,
 * com atendimentos isolados por empresa. SQLite :memory:, sem banco real.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const sqlite3 = require('sqlite3').verbose();

const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cds-mesas-escopo-'));
process.env.DB_DIR = dbDir;
process.env.CDS_TEST_ISOLATION = '1';
process.env.CDS_BLOQUEAR_BANCO_OFICIAL = '1';
process.env.CDS_FORCAR_LOCAL = '1';
delete process.env.CDS_ALLOW_OFFICIAL_DB;

const { garantirSchemaMesas } = require('../../backend/utils/mesasSchema');
const MesaService = require('../../backend/services/pedido/MesaService');
const Atendimento = require('../../backend/services/pedido/MesaAtendimentoService');

function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function cb(err) {
      if (err) reject(err); else resolve(this);
    });
  });
}

function open() {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(':memory:', (err) => (err ? reject(err) : resolve(db)));
  });
}

function close(db) {
  return new Promise((resolve) => db.close(() => resolve()));
}

const OPERADOR = { id: 9 };
// Operador vinculado às empresas 1 e 2 (mesmo escopo do seletor de empresa).
const UsuarioEmpresaFake = {
  async listarEmpresasPermitidas() {
    return [{ id: 1, nome_fantasia: 'Matriz' }, { id: 2, nome_fantasia: 'Filial Centro' }];
  }
};

async function base() {
  const db = await open();
  await run(db, `CREATE TABLE empresas (id INTEGER PRIMARY KEY, razao_social TEXT, nome_fantasia TEXT, cnpj TEXT, ativo INTEGER DEFAULT 1)`);
  await run(db, `INSERT INTO empresas (id, razao_social, nome_fantasia) VALUES (1,'Matriz LTDA','Matriz'),(2,'Filial LTDA','Filial Centro')`);
  await run(db, `CREATE TABLE clientes (id INTEGER PRIMARY KEY, nome TEXT)`);
  await run(db, `CREATE TABLE pedidos (id INTEGER PRIMARY KEY AUTOINCREMENT, empresa_id INTEGER, mesa_id INTEGER, mesa_atendimento_id INTEGER, status TEXT, venda_id INTEGER)`);
  await run(db, `CREATE TABLE vendas (id INTEGER PRIMARY KEY, empresa_id INTEGER, status TEXT, status_pagamento TEXT)`);
  await garantirSchemaMesas(db);
  return db;
}

describe('escopo=estabelecimento', () => {
  it('mantém mesas de todas as empresas autorizadas visíveis e isoladas', async () => {
    const db = await base();
    try {
      const mesa1 = (await MesaService.criar(1, { numero: 1 }, { db })).mesa;
      const mesa2 = (await MesaService.criar(2, { numero: 1 }, { db })).mesa;
      assert.notEqual(mesa1.id, mesa2.id, 'mesas de empresas diferentes não podem compartilhar id');

      // Contexto = empresa 1: enxerga as duas mesas, cada uma com seu dono.
      const visao1 = await Atendimento.listarSituacaoEstabelecimento(1, {
        db, usuario: OPERADOR, UsuarioEmpresaService: UsuarioEmpresaFake
      });
      assert.equal(visao1.escopo, 'estabelecimento');
      assert.equal(visao1.itens.length, 2);
      const item1 = visao1.itens.find((i) => i.id === mesa1.id);
      const item2 = visao1.itens.find((i) => i.id === mesa2.id);
      assert.equal(item1.empresa_contexto, true);
      assert.equal(item2.empresa_contexto, false);
      assert.equal(item2.empresa_rotulo, 'Filial Centro');
      assert.equal(item1.situacao, 'LIVRE');
      assert.equal(item2.situacao, 'LIVRE');

      // Empresa 2 abre atendimento na SUA mesa; empresa 1 não pode assumir.
      const att2 = await Atendimento.abrir(2, mesa2.id, { operadorId: OPERADOR.id }, { db });
      assert.ok(att2.atendimento || att2.id, 'atendimento da empresa 2 aberto');

      // Isolamento: empresa 1 não enxerga atendimento ativo da mesa da empresa 2
      // (a mesa é resolvida dentro do escopo da empresa — 404, sem vazar dados).
      await assert.rejects(
        Atendimento.consultarAtivo(1, mesa2.id, { db }),
        (err) => err && err.statusCode === 404,
        'empresa 1 não deve consultar atendimento de mesa da empresa 2'
      );
      await assert.rejects(
        Atendimento.abrir(1, mesa2.id, { operadorId: OPERADOR.id }, { db }),
        (err) => err && (err.statusCode === 404 || err.codigo),
        'empresa 1 não pode abrir atendimento em mesa da empresa 2'
      );

      // Visão do estabelecimento: mesa 2 aparece OCUPADA para a empresa 1,
      // marcada como de outra empresa — sem misturar atendimentos.
      const visaoDepois = await Atendimento.listarSituacaoEstabelecimento(1, {
        db, usuario: OPERADOR, UsuarioEmpresaService: UsuarioEmpresaFake
      });
      const item2Depois = visaoDepois.itens.find((i) => i.id === mesa2.id);
      assert.equal(item2Depois.situacao, 'OCUPADA');
      assert.equal(item2Depois.empresa_contexto, false);
      assert.equal(item2Depois.atendimento.empresa_id ?? item2Depois.atendimento.empresaId, 2);

      // Troca de contexto para empresa 2: a mesma mesa passa a ser do contexto.
      const visao2 = await Atendimento.listarSituacaoEstabelecimento(2, {
        db, usuario: OPERADOR, UsuarioEmpresaService: UsuarioEmpresaFake
      });
      const item2NaEmpresa2 = visao2.itens.find((i) => i.id === mesa2.id);
      assert.equal(item2NaEmpresa2.empresa_contexto, true);
      assert.equal(item2NaEmpresa2.situacao, 'OCUPADA');
      // IDs originais preservados: nenhuma mesa duplicada ou apagada.
      assert.equal(visao2.itens.length, 2);
      assert.ok(visao2.itens.every((i) => [mesa1.id, mesa2.id].includes(i.id)));
    } finally {
      await close(db);
    }
  });

  it('operador sem vínculo ampliado cai na empresa do contexto', async () => {
    const db = await base();
    try {
      await MesaService.criar(1, { numero: 1 }, { db });
      await MesaService.criar(2, { numero: 1 }, { db });
      // Sem usuário/serviço de permissão: escopo restrito à empresa do contexto.
      const visao = await Atendimento.listarSituacaoEstabelecimento(1, { db });
      assert.equal(visao.itens.length, 1);
      assert.equal(visao.itens[0].empresa_id, 1);
    } finally {
      await close(db);
    }
  });
});

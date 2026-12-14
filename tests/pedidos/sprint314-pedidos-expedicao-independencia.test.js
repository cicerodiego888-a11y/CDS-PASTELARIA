'use strict';

const { after, before, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

describe('Sprint 3.14 — autorização independente de Pedidos e Expedição', () => {
  let tempDir;
  let db;
  let configService;
  let PedidoOperacional;
  let FaturamentoService;

  function runDb(sql, params = []) {
    return new Promise((resolve, reject) => {
      db.run(sql, params, function onRun(err) {
        if (err) return reject(err);
        resolve({ lastID: this.lastID, changes: this.changes });
      });
    });
  }

  function aplicarMudancaLicenciamento(chave, ativo) {
    const plano = configService.montarPlanoMudancaModulo(chave, ativo);
    assert.equal(
      typeof plano.modulo_solicitado === 'object',
      true,
      'Plano recursivo não foi gerado.'
    );
    return configService.aplicarPlanoMudancaModulo(chave, ativo, true);
  }

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cds-sprint314-'));
    process.env.DB_DIR = tempDir;

    configService = require('../../backend/services/configuracaoService');
    db = require('../../backend/database');
    await new Promise((resolve) => db.whenReady(resolve));

    PedidoOperacional = require('../../backend/services/pedido/PedidoOperacionalService');
    FaturamentoService = require('../../backend/services/faturamento/FaturamentoService');

    configService.saveConfig({
      tipoImplantacao: 'ERP_SEM_FISCAL',
      modoOperacao: 'LOCAL'
    });
    aplicarMudancaLicenciamento('habilitar_expedicao', true);
    aplicarMudancaLicenciamento('modulo_pedidos', true);
  });

  after(async () => {
    if (db) {
      await new Promise((resolve, reject) => {
        db.close((err) => (err ? reject(err) : resolve()));
      });
    }
    delete process.env.DB_DIR;
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('permite listar quando Pedidos e Expedição estão habilitados', async () => {
    const recursos = configService.getRecursos().recursos;
    assert.equal(recursos.pedidos, true);
    assert.equal(recursos.expedicao, true);

    const resultado = await PedidoOperacional.listar({ empresaId: 1 });
    assert.equal(resultado.success, true);
    assert.deepEqual(resultado.itens, []);
  });

  it('bloqueia a listagem quando Pedidos está desligado', async () => {
    aplicarMudancaLicenciamento('modulo_pedidos', false);

    const recursos = configService.getRecursos().recursos;
    assert.equal(recursos.pedidos, false);
    assert.equal(recursos.expedicao, true);

    await assert.rejects(
      PedidoOperacional.listar({ empresaId: 1 }),
      (err) => err.statusCode === 403 && err.codigo === 'MODULO_NAO_LICENCIADO'
    );
  });

  it('mantém Pedidos e Expedição habilitados e prova que não existe faturamento independente', async () => {
    aplicarMudancaLicenciamento('habilitar_expedicao', true);
    aplicarMudancaLicenciamento('modulo_pedidos', true);

    const recursos = configService.getRecursos().recursos;
    const atual = configService.readConfig();
    const catalogo = configService.CATALOGO_MODULOS_LICENCIADOS;
    assert.equal(recursos.pedidos, true);
    assert.equal(recursos.expedicao, true);
    assert.equal(atual.habilitar_expedicao, true);
    assert.equal(atual.habilitar_faturamento, true);
    assert.equal(
      catalogo.some((item) =>
        item.recurso === 'faturamento' ||
        item.chave === 'habilitar_faturamento'
      ),
      false,
      'não pode existir módulo licenciável independente de faturamento'
    );

    const pedido = await runDb(
      `INSERT INTO pedidos (codigo, data_pedido, total, status, empresa_id)
       VALUES (?, '2026-12-12', 10, 'ORCAMENTO', 1)`,
      ['ORC-S314-TEST']
    );

    await assert.rejects(
      PedidoOperacional.enviarParaFaturamento(
        pedido.lastID,
        {},
        null,
        { empresaId: 1, db }
      ),
      (err) => err.statusCode === 400 && err.codigo === 'ORCAMENTO_NAO_FATURAVEL'
    );
  });

  it('preserva Pedidos e Expedição habilitados simultaneamente', async () => {
    aplicarMudancaLicenciamento('habilitar_expedicao', true);
    aplicarMudancaLicenciamento('modulo_pedidos', true);

    const recursos = configService.getRecursos().recursos;
    assert.equal(recursos.pedidos, true);
    assert.equal(recursos.expedicao, true);
    assert.equal((await PedidoOperacional.listar({ empresaId: 1 })).success, true);

    await assert.rejects(
      FaturamentoService.faturarPedido(0),
      (err) => err.statusCode === 400 && err.message === 'Pedido inválido.'
    );
  });
});

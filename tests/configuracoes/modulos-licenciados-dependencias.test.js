'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cds-modulos-03-'));
process.env.DB_DIR = dbDir;
const service = require('../../backend/services/configuracaoService');

test('catálogo recursivo define dependências diretas e indiretas sem ciclos', () => {
  assert.equal(service.CATALOGO_MODULOS_LICENCIADOS.length, 44);
  assert.equal(service.detectarCicloDependenciasCatalogo(), null);
  const plano = service.montarPlanoMudancaModulo('modulo_mesas', true);
  assert.equal(plano.modulo_solicitado.recurso, 'mesas');
  assert.ok(plano.dependencias_a_habilitar.includes('Pedidos'));
  assert.ok(plano.dependencias_a_habilitar.includes('Expedição'));
});

test('desativação em cadeia inclui dependentes recursivos', () => {
  const cfg = Object.assign({}, service.readConfig(), {
    habilitar_expedicao: true,
    modulo_pedidos: true,
    modulo_mesas: true,
    modulo_cozinha_kds: true,
    habilitar_vendas_entrega: true,
    modulo_central_faturamento: true
  });
  const plano = service.montarPlanoMudancaModulo('habilitar_expedicao', false, cfg);
  assert.ok(plano.modulo_e_dependentes_afetados.includes('Controle de Mesas'));
  assert.ok(plano.modulo_e_dependentes_afetados.includes('Cozinha (KDS)'));
  assert.ok(plano.modulo_e_dependentes_afetados.includes('Entregas'));
});

test('cancelamento não altera estado e aplicação exige confirmação', () => {
  const antes = service.readConfig();
  assert.throws(
    () => service.aplicarPlanoMudancaModulo('modulo_mesas', true, false),
    (err) => err.code === 'MODULOS_MUDANCA_SEM_CONFIRMACAO'
  );
  assert.deepEqual(service.readConfig(), antes);
});

test('persistência temporária reinicia com estado global aplicado', () => {
  const primeiro = service.aplicarPlanoMudancaModulo('modulo_mesas', true, true);
  assert.equal(primeiro.config.modulo_mesas, true);
  assert.equal(service.recursoHabilitado('mesas'), true);
  service.reloadGlobalConfig();
  assert.equal(service.recursoHabilitado('mesas'), true);
  assert.ok(fs.existsSync(service.getConfigPath()));
});

test('POST genérico não pode salvar estados de módulos licenciados', () => {
  assert.throws(
    () => service.saveConfig(Object.assign({}, service.readConfig(), { modulo_pdv: false })),
    (err) => err.code === 'MODULOS_BYPASS_ENDPOINT_BLOQUEADO'
  );
  assert.throws(
    () => service.saveConfig(Object.assign({}, service.readConfig(), { habilitar_expedicao: false })),
    (err) => err.code === 'MODULOS_BYPASS_ENDPOINT_BLOQUEADO'
  );
});

test('configurações comuns continuam salváveis pelo método genérico', () => {
  const salvo = service.saveConfig({ porta: 3012 });
  assert.equal(salvo.porta, 3012);
});

test('objeto interno completo não altera módulos quando os estados permanecem iguais', () => {
  const atual = service.readConfig();
  const salvo = service.saveConfig(Object.assign({}, atual, { porta: 3013 }));
  assert.equal(salvo.porta, 3013);
  assert.equal(salvo.modulo_pdv, atual.modulo_pdv);
});

test('pré-requisito fiscal bloqueia módulos fiscais sem alterar configuração fiscal', () => {
  const cfgSemFiscal = Object.assign({}, service.readConfig(), { tipoImplantacao: 'ERP_SEM_FISCAL' });
  assert.throws(
    () => service.montarPlanoMudancaModulo('modulo_nfe', true, cfgSemFiscal),
    (err) => err.code === 'MODULO_PREREQUISITO_FISCAL_NAO_ATENDIDO'
  );
  assert.equal(cfgSemFiscal.tipoImplantacao, 'ERP_SEM_FISCAL');
  assert.equal(service.CATALOGO_MODULOS_LICENCIADOS.length, 44);

  const cfgFiscal = Object.assign({}, service.readConfig(), { tipoImplantacao: 'ERP_FISCAL' });
  const plano = service.montarPlanoMudancaModulo('modulo_nfe', true, cfgFiscal);
  assert.equal(plano.prerequisito_fiscal_disponivel, true);
  assert.deepEqual(plano.prerequisitos_fiscais, ['NF-e']);
});

test('todos os módulos com dependência fiscal são validados sem criar módulo Fiscal', () => {
  const semFiscal = Object.assign({}, service.readConfig(), { tipoImplantacao: 'ERP_SEM_FISCAL' });
  for (const chave of [
    'modulo_nfe',
    'modulo_nfce',
    'modulo_monitoramento',
    'modulo_central_entradas',
    'modulo_central_contabil',
    'modulo_central_diagnostico',
    'modulo_dfe_auditoria'
  ]) {
    assert.throws(
      () => service.montarPlanoMudancaModulo(chave, true, semFiscal),
      (err) => err.code === 'MODULO_PREREQUISITO_FISCAL_NAO_ATENDIDO',
      `pre-requisito fiscal não aplicado: ${chave}`
    );
  }
  assert.equal(semFiscal.tipoImplantacao, 'ERP_SEM_FISCAL');
  assert.equal(service.CATALOGO_MODULOS_LICENCIADOS.length, 44);
});

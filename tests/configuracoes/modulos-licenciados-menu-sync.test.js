'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const service = require('../../backend/services/configuracaoService');

test('catálogo único contém módulos independentes do menu lateral', () => {
  const catalogo = service.CATALOGO_MODULOS_LICENCIADOS;
  assert.equal(catalogo.length, 44);
  const recursos = new Set(catalogo.map((item) => item.recurso));
  for (const recurso of [
    'pdv', 'historicoVendas', 'pedidos', 'mesas', 'cozinhaKds',
    'expedicao', 'centralFaturamento', 'caixa', 'produtos', 'insumos',
    'categorias', 'compras', 'centralEntradas', 'contagemEstoque',
    'financeiro', 'contasBancarias', 'multiCaixa', 'clientes',
    'fornecedores', 'nfe', 'nfce', 'centralContabil', 'usuarios',
    'licenca', 'auditoria', 'observabilidade', 'centralEquipamentos'
  ]) {
    assert.ok(recursos.has(recurso), `recurso ausente do catálogo: ${recurso}`);
  }
  assert.equal(new Set(catalogo.map((item) => item.chave)).size, catalogo.length);
});

test('UI gera checkboxes a partir do catálogo sem lista fixa paralela', () => {
  const ui = fs.readFileSync(path.join(ROOT, 'frontend/erp/js/cds-centro-configuracoes.js'), 'utf8');
  assert.match(ui, /catalogoLicenciavel/);
  assert.match(ui, /data-modulo-chave/);
  assert.match(ui, /data-modulo-catalogo/);
  assert.doesNotMatch(ui, /Marketplace.*CRM.*Compra Fácil/);
});

test('menu ERP usa recursos licenciáveis nos módulos independentes', () => {
  const menu = fs.readFileSync(path.join(ROOT, 'frontend/erp/index.html'), 'utf8');
  const recursos = [
    'pdv', 'historicoVendas', 'pedidos', 'mesas', 'cozinhaKds',
    'centralFaturamento', 'caixa', 'produtos', 'insumos', 'categorias',
    'compras', 'centralEntradas', 'contagemEstoque', 'financeiro',
    'contasBancarias', 'multiCaixa', 'clientes', 'fornecedores',
    'usuarios', 'licenca', 'auditoria', 'observabilidade',
    'centralEquipamentos', 'laboratorioEquipamentos', 'configuracoesAvancadas'
  ];
  for (const recurso of recursos) {
    assert.match(menu, new RegExp(`data-recurso="${recurso}"`), `menu sem recurso: ${recurso}`);
  }
});

test('salvamento genérico não envia chaves de módulos licenciados', () => {
  const save = fs.readFileSync(path.join(ROOT, 'frontend/erp/js/configuracoes.js'), 'utf8');
  assert.doesNotMatch(save, /modulo_pdv:\s*\$/);
  assert.doesNotMatch(save, /Object\.fromEntries\(Array\.from\(document\.querySelectorAll\('\[data-modulo-chave\]'\)/);
});

test('APIs críticas continuam protegidas por recursos', () => {
  const server = fs.readFileSync(path.join(ROOT, 'backend/server.js'), 'utf8');
  assert.match(server, /exigirRecurso\('produtos'\)/);
  assert.match(server, /exigirRecurso\('clientes'\)/);
  assert.match(server, /exigirRecurso\('compras'\)/);
  assert.match(server, /exigirRecurso\('financeiro'\)/);
  assert.match(server, /exigirRecurso\('contasBancarias'\)/);
  assert.match(server, /exigirRecurso\('centralEntradas'\)/);
  assert.match(server, /exigirRecurso\('auditoria'\)/);
  assert.match(server, /exigirRecurso\('dashboard'\)/);
  assert.match(server, /exigirRecurso\('mis'\)/);
  assert.match(server, /exigirRecurso\('mesas'\)/);
  assert.match(server, /exigirRecurso\('cozinhaKds'\)/);
  assert.match(server, /exigirRecurso\('caixa'\)/);
  assert.match(server, /exigirRecurso\('configuracoesAvancadas'\)/);
});

test('API avançada entrega o catálogo único ao frontend', () => {
  const rota = fs.readFileSync(path.join(ROOT, 'backend/rotas/configuracoes_avancadas.js'), 'utf8');
  assert.match(rota, /CATALOGO_MODULOS_LICENCIADOS/);
  assert.match(rota, /modulos_catalogo/);
});

test('licenciamento permanece global por instalação e não cria isolamento por empresa', () => {
  const serviceSrc = fs.readFileSync(path.join(ROOT, 'backend/services/configuracaoService.js'), 'utf8');
  const rotaSrc = fs.readFileSync(path.join(ROOT, 'backend/rotas/configuracoes_avancadas.js'), 'utf8');
  assert.match(serviceSrc, /getConfigPath/);
  assert.doesNotMatch(serviceSrc + rotaSrc, /modulo_[a-z_]*.*empresa_id|empresa_id.*modulo_/i);
  assert.doesNotMatch(rotaSrc, /req\.(query|body)\.empresa_id|req\.empresaId/);
});

test('NF-e e NFC-e aparecem independentemente da fiscalUi', () => {
  const ui = fs.readFileSync(path.join(ROOT, 'frontend/erp/js/cds-centro-configuracoes.js'), 'utf8');
  const trecho = ui.slice(ui.indexOf('cfgModuloNfe'), ui.indexOf('cfgModuloNfce') + 400);
  assert.match(trecho, /cfgModuloNfe/);
  assert.match(trecho, /cfgModuloNfce/);
  assert.doesNotMatch(trecho, /^\s*`\s*\$\{fiscalUi/);
});

test('proteção cobre módulos adicionais identificados na auditoria', () => {
  const server = fs.readFileSync(path.join(ROOT, 'backend/server.js'), 'utf8');
  for (const recurso of [
    'categorias',
    'mibAnalytics',
    'enterpriseSearch',
    'knowledgeCenter',
    'cipInsights',
    'cdsCopiloto',
    'historicoVendas',
    'vendasEntrega'
  ]) {
    const presente = server.includes(`exigirRecurso('${recurso}')`)
      || fs.readFileSync(path.join(ROOT, 'backend/rotas/search.js'), 'utf8').includes(recurso)
      || fs.readFileSync(path.join(ROOT, 'backend/rotas/vendas.js'), 'utf8').includes(recurso)
      || fs.readFileSync(path.join(ROOT, 'backend/rotas/entregas.js'), 'utf8').includes(recurso);
    assert.equal(presente, true, `proteção ausente: ${recurso}`);
  }
});

test('rotas pendentes recebem classificação e proteção comprovável', () => {
  const server = fs.readFileSync(path.join(ROOT, 'backend/server.js'), 'utf8');
  assert.match(server, /condicoes-pagamento.*exigirRecurso\('compras'\)/s);
  assert.match(server, /mie.*exigirQualquerRecurso\(\['compras', 'produtos'\]\)/);

  const fiscal = fs.readFileSync(path.join(ROOT, 'backend/rotas/fiscal.js'), 'utf8');
  assert.match(fiscal, /exportar-contabilidade.*exigirRecurso\('centralContabil'\)/s);

  const centralContabil = fs.readFileSync(path.join(ROOT, 'frontend/erp/js/central-contabil.js'), 'utf8');
  assert.match(centralContabil, /fiscal\/exportar-contabilidade/);
});

test('POST genérico rejeita bypass e UI não envia estados licenciados', () => {
  const rota = fs.readFileSync(path.join(ROOT, 'backend/rotas/configuracoes_avancadas.js'), 'utf8');
  assert.match(rota, /MODULOS_BYPASS_ENDPOINT_BLOQUEADO/);
  assert.match(rota, /chavesLicenciamentoPayload/);

  const service = fs.readFileSync(path.join(ROOT, 'backend/services/configuracaoService.js'), 'utf8');
  assert.match(service, /alteracaoLicenciamentoAutorizada/);
  assert.match(service, /MODULOS_BYPASS_ENDPOINT_BLOQUEADO/);

  const ui = fs.readFileSync(path.join(ROOT, 'frontend/erp/js/configuracoes.js'), 'utf8');
  assert.doesNotMatch(ui, /modulo_pdv:\s*\$|modulo_historico_vendas:\s*\$|modulo_pedidos:\s*\$/);
});

test('pré-requisito fiscal não cria módulo Fiscal no catálogo', () => {
  const service = fs.readFileSync(path.join(ROOT, 'backend/services/configuracaoService.js'), 'utf8');
  assert.match(service, /MODULO_PREREQUISITO_FISCAL_NAO_ATENDIDO/);
  assert.match(service, /capacidadeFiscalDisponivel/);
  assert.doesNotMatch(service, /recurso:\s*['"]fiscal['"]/);
});

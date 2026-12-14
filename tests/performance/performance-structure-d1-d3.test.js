'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const pdvIndex = fs.readFileSync(path.join(ROOT, 'frontend/pdv/index.html'), 'utf8');
const pdvApp = fs.readFileSync(path.join(ROOT, 'frontend/pdv/js/app.js'), 'utf8');
const core = fs.readFileSync(path.join(ROOT, 'frontend/shared/js/core.js'), 'utf8');

test('D1: módulos secundários do PDV deixam o índice inicial', () => {
  assert.doesNotMatch(pdvIndex, /<script src="\/pdv\/js\/caixa\.js"/);
  assert.doesNotMatch(pdvIndex, /<script src="\/pdv\/js\/clientes\.js"/);
  assert.doesNotMatch(pdvIndex, /<script src="\/pdv\/js\/vendas\.js"/);
  assert.doesNotMatch(pdvIndex, /<script src="\/pdv\/js\/entregas\.js"/);
  assert.match(pdvApp, /CDS_PDV_LAZY_SCRIPTS/);
  assert.match(pdvApp, /caixa:\s*'\/pdv\/js\/caixa\.js'/);
  assert.match(pdvApp, /clientes:\s*'\/pdv\/js\/clientes\.js'/);
  assert.match(pdvApp, /reimpressao:\s*'\/pdv\/js\/vendas\.js'/);
  assert.match(pdvApp, /entregas:\s*'\/pdv\/js\/entregas\.js'/);
});

test('D1: módulos críticos de venda permanecem no índice', () => {
  for (const src of [
    '/pdv/js/pdv.js',
    '/pdv/js/pagamentoSequencial.js',
    '/pdv/js/interacaoPagamentoMisto.js',
    '/pdv/js/valorMonetarioPdv.js'
  ]) {
    assert.match(pdvIndex, new RegExp(src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
});

test('D2: shell paraleliza somente modo fiscal e contexto empresarial', () => {
  assert.match(core, /await\s+Promise\.all\(\s*\[/s);
  assert.match(core, /carregarModoFiscalInicial\(\)/);
  assert.match(core, /CdsEmpresaContexto\.inicializar\(\)/);
  assert.ok(core.indexOf('await Promise.all') > core.indexOf('carregarConfiguracaoImplantacao().finally'));
});

test('D2: autenticação permanece antes da configuração e liberação da página', () => {
  assert.match(core, /\/auth\/verificar/);
  assert.match(core, /success:\s*function/s);
  assert.match(core, /carregarConfiguracaoImplantacao\(\)/);
  assert.match(core, /loadPage\(defaultPage\)/);
});

test('D3: backend compartilhado permanece somente diagnóstico', () => {
  const eletron = fs.readFileSync(path.join(ROOT, 'electron.js'), 'utf8');
  assert.doesNotMatch(eletron, /backend-compartilhado|compartilhar backend/i);
  assert.match(electronCommonPresente(), /backend\/server/);
});

function electronCommonPresente() {
  return fs.readFileSync(path.join(ROOT, 'electron-common.js'), 'utf8');
}

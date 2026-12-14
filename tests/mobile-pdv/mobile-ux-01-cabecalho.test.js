'use strict';

const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..', '..');
const html = fs.readFileSync(path.join(ROOT, 'frontend/mobile/index.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'frontend/mobile-pedido/mobile-pedido.css'), 'utf8');
const js = fs.readFileSync(path.join(ROOT, 'frontend/mobile/mobile-inicio.js'), 'utf8');

test('MOBILE-UX-01: cabeçalho mantém somente a logo visualmente', () => {
  assert.match(html, /class="mp-logo"[^>]*width="36"[^>]*height="36"/);
  assert.match(html, /class="mp-topo-texto"[^>]*hidden/);
  assert.doesNotMatch(html, /<h1>\s*Operação\s*<\/h1>/);
});

test('MOBILE-UX-01: mensagens descontinuadas ficam ocultas no HTML', () => {
  for (const id of ['mi-sessao', 'mi-licenca', 'mi-pedido-estado', 'mi-pdv-estado']) {
    assert.match(html, new RegExp(`id="${id}"[^>]*hidden`));
  }
  assert.match(css, /\.mi-info-interna\s*\{[^}]*display:\s*none\s*!important/);
});

test('MOBILE-UX-01: lógica interna permanece ativa', () => {
  assert.match(js, /exigirSessao/);
  assert.match(js, /consultarLicenca/);
  assert.match(js, /listarDisponiveis/);
  assert.match(js, /lerPedido/);
  assert.match(js, /lerPdv/);
  assert.match(js, /mi-sessao.*Sessão autenticada neste navegador/);
  assert.match(js, /mi-licenca.*Licença aceita para consultar as empresas/);
  assert.match(js, /Nenhum pedido em andamento/);
  assert.match(js, /Nenhum pagamento pendente/);
});

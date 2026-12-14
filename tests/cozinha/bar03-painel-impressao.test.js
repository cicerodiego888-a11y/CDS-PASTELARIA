'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  htmlComandas,
  setoresDaComanda,
  setorDoItem
} = require('../../backend/services/cozinha/CozinhaComandaRenderer');
const { criarImpressaoComanda } = require('../../electron-comanda-kds');

const ROOT = path.join(__dirname, '../..');

function snapshotMisto() {
  return {
    estabelecimento_nome: 'CDS',
    pedido_codigo: 'PED-M',
    numero_rodada: 1,
    garcom: 'Equipe',
    enviada_em: '2026-12-14T03:00:00Z',
    mesa_numero: 4,
    itens: [
      { nome: 'Pastel', tipo_item: 'PASTEL', setor_destino: 'COZINHA', qty_solicitada_millis: 1000 },
      { nome: 'Refri', tipo_item: 'BEBIDA', setor_destino: 'BAR', qty_solicitada_millis: 1000 }
    ]
  };
}

test('pedido misto gera duas comandas sem duplicar itens', () => {
  const snap = snapshotMisto();
  assert.deepEqual(setoresDaComanda(snap), ['COZINHA', 'BAR']);
  const docs = htmlComandas(snap, { largura_mm: 80 });
  assert.equal(docs.length, 2);
  assert.deepEqual(docs.map((d) => d.setor), ['COZINHA', 'BAR']);
  assert.match(docs[0].html, /COMANDA DA COZINHA/);
  assert.match(docs[0].html, /Pastel/);
  assert.doesNotMatch(docs[0].html, /Refri/);
  assert.match(docs[1].html, /COMANDA DO BAR/);
  assert.match(docs[1].html, /Refri/);
  assert.doesNotMatch(docs[1].html, /Pastel/);
  assert.equal(setorDoItem(snap.itens[0]), 'COZINHA');
  assert.equal(setorDoItem(snap.itens[1]), 'BAR');
});

test('somente BAR ou somente COZINHA imprime uma comanda', () => {
  const soBar = htmlComandas({
    ...snapshotMisto(),
    itens: [{ nome: 'Suco', tipo_item: 'BEBIDA', setor_destino: 'BAR', qty_solicitada_millis: 1000 }]
  });
  assert.equal(soBar.length, 1);
  assert.equal(soBar[0].setor, 'BAR');

  const soCozinha = htmlComandas({
    ...snapshotMisto(),
    itens: [{ nome: 'Pastel', tipo_item: 'PASTEL', setor_destino: 'COZINHA', qty_solicitada_millis: 1000 }]
  });
  assert.equal(soCozinha.length, 1);
  assert.equal(soCozinha[0].setor, 'COZINHA');
});

test('spooler tenta imprimir as duas comandas mesmo se a primeira falhar', async () => {
  const impressos = [];
  const imprimir = async (html) => {
    impressos.push(html);
    if (impressos.length === 1) throw new Error('falha falsa na primeira');
  };
  const requisitarBackend = async (caminho, _sessao, method) => {
    if (String(caminho).endsWith('/tentativas') && method === 'POST') {
      return { tentativa_id: 7, snapshot: snapshotMisto() };
    }
    if (String(caminho).includes('/configuracoes/impressora_cupom')) {
      return { caminho: 'POS-80', largura_papel_mm: 80 };
    }
    if (String(caminho).includes('/tentativas/7') && method === 'POST') {
      return { ok: true };
    }
    throw new Error(`rota inesperada ${caminho}`);
  };
  const imprimirSnapshot = criarImpressaoComanda({ requisitarBackend, imprimir });
  const out = await imprimirSnapshot(11, { token: 't', empresaId: 1 });
  assert.equal(impressos.length, 2);
  assert.equal(out.estado, 'FALHA');
  assert.match(out.detalhe || '', /Impressão incompleta|COZINHA/);
});

test('spooler misto imprime as duas quando ambas ok', async () => {
  const impressos = [];
  const imprimirSnapshot = criarImpressaoComanda({
    requisitarBackend: async (caminho, _s, method) => {
      if (String(caminho).endsWith('/tentativas') && method === 'POST') {
        return { tentativa_id: 8, snapshot: snapshotMisto() };
      }
      if (String(caminho).includes('impressora_cupom')) return { caminho: 'POS-80', largura_papel_mm: 80 };
      return { ok: true };
    },
    imprimir: async (html) => { impressos.push(html); }
  });
  const out = await imprimirSnapshot(12, { token: 't', empresaId: 1 });
  assert.equal(impressos.length, 2);
  assert.equal(out.estado, 'ACEITA_PELO_SPOOLER');
});

test('menu e router expõem painel exclusivo bar-kds', () => {
  const index = fs.readFileSync(path.join(ROOT, 'frontend/erp/index.html'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'frontend/erp/js/app.js'), 'utf8');
  const kds = fs.readFileSync(path.join(ROOT, 'frontend/erp/js/cozinha-kds.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'frontend/css/cozinha-kds.css'), 'utf8');
  const access = fs.readFileSync(path.join(ROOT, 'frontend/shared/js/access-control.js'), 'utf8');
  const core = fs.readFileSync(path.join(ROOT, 'frontend/shared/js/core.js'), 'utf8');
  const rota = fs.readFileSync(path.join(ROOT, 'backend/rotas/cozinha.js'), 'utf8');
  const unidade = fs.readFileSync(path.join(ROOT, 'backend/services/cozinha/cozinhaUnidadeOperacional.js'), 'utf8');
  assert.match(index, /data-page="bar-kds"/);
  assert.match(index, /Bar \(KDS\)/);
  assert.match(app, /'bar-kds'/);
  assert.match(app, /setorFixo:\s*'BAR'/);
  assert.match(kds, /setorFixo/);
  assert.match(kds, /kds-painel--bar/);
  assert.match(kds, /lerSetorKdsDoToken/);
  assert.match(kds, /sufixoQuerySetorKds/);
  assert.doesNotMatch(kds, /setorCompativel/);
  assert.match(unidade, /resolverSetorKdsReq/);
  assert.match(rota, /resolverSetorKdsReq/);
  assert.match(css, /\.kds-painel--bar/);
  assert.match(access, /'bar-kds'/);
  assert.match(core, /bar-kds/);
});

test('BAR e COZINHA usam a mesma unidade: query do painel manda no setor', () => {
  const kds = require('../../frontend/erp/js/cozinha-kds.js');
  const {
    resolverSetorKdsReq
  } = require('../../backend/services/cozinha/cozinhaUnidadeOperacional');
  assert.equal(kds.sufixoQuerySetorKds({ setorFixo: 'BAR', setorKds: 'COZINHA' }), '&setor_kds=BAR');
  assert.equal(kds.sufixoQuerySetorKds({ setorFixo: 'COZINHA' }), '&setor_kds=COZINHA');
  assert.equal(
    resolverSetorKdsReq({ query: { setor_kds: 'BAR' }, user: { setor_kds: 'COZINHA' } }),
    'BAR'
  );
  assert.equal(
    resolverSetorKdsReq({ query: { setor_kds: 'COZINHA' }, user: { setor_kds: 'BAR' } }),
    'COZINHA'
  );
  assert.equal(
    resolverSetorKdsReq({ query: {}, user: { setor_kds: 'BAR' } }),
    'BAR'
  );
});

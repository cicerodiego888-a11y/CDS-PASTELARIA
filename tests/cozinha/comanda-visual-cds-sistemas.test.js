'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  htmlComanda,
  htmlComandas,
  setoresDaComanda,
  setorDoItem
} = require('../../backend/services/cozinha/CozinhaComandaRenderer');

test('comanda moderniza cabeçalho e hierarquia térmica em preto e branco', () => {
  const html = htmlComanda({
    estabelecimento_nome: 'PASTELARIA DO CHEFF - MATRIZ',
    mesa_numero: '08',
    pedido_codigo: 'PED-1797090000',
    numero_rodada: 2,
    garcom: 'Administrador',
    enviada_em: '2026-12-12T16:27:15Z',
    itens: [{
      nome: 'Pastel do Chef',
      tipo_item: 'PASTEL',
      qty_solicitada_millis: 1000,
      numero_comanda: '001',
      observacao: 'Sem cebola.',
      ingredientes: [
        { nome: 'Queijo', selecionado: 1, classificacao: 'OPCIONAL', quantidade_snapshot_millis: 50, unidade: 'g' },
        { nome: 'Catupiry', selecionado: 1, classificacao: 'OPCIONAL_COM_ADICIONAL', quantidade_snapshot_millis: 1000, unidade: 'g' }
      ]
    }]
  }, { setor: 'COZINHA', largura_mm: 80 });

  assert.match(html, /class="marca">PASTELARIA DO CHEFF - MATRIZ</);
  assert.match(html, /marca-rodape">CDS Sistemas®/);
  assert.match(html, /PLATAFORMA INTELIGENTE DE GESTÃO/);
  assert.match(html, /COMANDA DA COZINHA/);
  assert.match(html, /faixa-titulo/);
  assert.match(html, /Mesa/);
  assert.match(html, /08/);
  assert.match(html, /Qtde/);
  assert.match(html, /Produto/);
  assert.match(html, /Pastel do Chef/);
  assert.match(html, /Ingredientes:/);
  assert.match(html, /Adicionais/);
  assert.match(html, /Catupiry/);
  assert.match(html, /Obs\./);
  assert.match(html, /Preparar com atenção/i);
  assert.match(html, /80mm/);
  assert.doesNotMatch(html, /\b(?:rgb|rgba|hsl|hsla)\s*\(/i);
  assert.doesNotMatch(html, /(?:red|blue|green|yellow|orange|purple|gradient)\s*:/i);
});

test('pedido misto gera documentos separados por Cozinha e Bar', () => {
  const snapshot = {
    mesa_numero: '08',
    pedido_codigo: 'PED-1797090000',
    numero_rodada: 1,
    garcom: 'Garçom',
    enviada_em: '2026-12-12T16:27:15Z',
    itens: [
      { nome: 'Pastel', tipo_item: 'PASTEL', qty_solicitada_millis: 1000, numero_comanda: '001' },
      { nome: 'Refrigerante', tipo_item: 'BEBIDA', qty_solicitada_millis: 2000, numero_comanda: '001' }
    ]
  };

  assert.deepEqual(setoresDaComanda(snapshot), ['COZINHA', 'BAR']);
  const documentos = htmlComandas(snapshot, { largura_mm: 80 });
  assert.equal(documentos.length, 2);
  assert.equal(documentos[0].setor, 'COZINHA');
  assert.equal(documentos[1].setor, 'BAR');
  assert.match(documentos[0].html, /Pastel/);
  assert.doesNotMatch(documentos[0].html, /Refrigerante/);
  assert.match(documentos[1].html, /Refrigerante/);
  assert.doesNotMatch(documentos[1].html, />Pastel/);
});

test('somente bebidas gera apenas Bar e somente alimentos gera apenas Cozinha', () => {
  const bebidas = {
    mesa_numero: '08',
    itens: [{ nome: 'Suco', tipo_item: 'BEBIDA', qty_solicitada_millis: 1000, numero_comanda: '001' }]
  };
  const alimentos = {
    mesa_numero: '08',
    itens: [{ nome: 'Pastel', tipo_item: 'PASTEL', qty_solicitada_millis: 1000, numero_comanda: '001' }]
  };
  assert.deepEqual(setoresDaComanda(bebidas), ['BAR']);
  assert.deepEqual(setoresDaComanda(alimentos), ['COZINHA']);
});

test('OUTRO sem setor_destino cadastrado vai para COZINHA; NENHUM fica fora', () => {
  const outro = { nome: 'Produto sem ficha', tipo_item: 'OUTRO', qty_solicitada_millis: 1000 };
  assert.equal(setorDoItem(outro), 'COZINHA');
  assert.deepEqual(setoresDaComanda({ itens: [outro] }), ['COZINHA']);
  const nenhum = {
    nome: 'Sem painel',
    tipo_item: 'BEBIDA',
    setor_destino: 'NENHUM',
    qty_solicitada_millis: 1000
  };
  assert.equal(setorDoItem(nenhum), null);
  assert.deepEqual(setoresDaComanda({ itens: [nenhum] }), []);
});

test('pedido misto OUTRO+BEBIDA imprime COZINHA e BAR', () => {
  const docs = htmlComandas({
    estabelecimento_nome: 'CDS',
    pedido_codigo: 'PED-X',
    numero_rodada: 1,
    garcom: 'Equipe',
    enviada_em: '2026-12-14T03:00:00Z',
    mesa_numero: 1,
    itens: [
      { nome: 'Pastel do Cheff', tipo_item: 'OUTRO', qty_solicitada_millis: 1000 },
      { nome: 'Coca', tipo_item: 'BEBIDA', setor_destino: 'BAR', qty_solicitada_millis: 1000 }
    ]
  });
  assert.deepEqual(docs.map((d) => d.setor), ['COZINHA', 'BAR']);
  assert.match(docs[0].html, /Pastel do Cheff/);
  assert.match(docs[1].html, /Coca/);
});

test('nomes, ingredientes e observações longos quebram sem cortes em vários produtos', () => {
  const itens = Array.from({ length: 8 }, (_, i) => ({
    nome: `Produto com nome extremamente longo ${i + 1} para verificar quebra de linha`,
    tipo_item: i % 2 ? 'BEBIDA' : 'PASTEL',
    qty_solicitada_millis: (i + 1) * 1000,
    numero_comanda: '001',
    observacao: `Observação extensa ${i + 1}: ` + 'A'.repeat(180),
    ingredientes: [{
      nome: 'Ingrediente com descrição longa ' + 'B'.repeat(100),
      selecionado: 1,
      classificacao: 'OPCIONAL',
      quantidade_snapshot_millis: 100,
      unidade: 'g'
    }]
  }));
  const html = htmlComanda({ mesa_numero: '08', itens }, { largura_mm: 58 });
  assert.match(html, /overflow-wrap:anywhere/);
  assert.match(html, /break-inside:avoid/);
  assert.equal((html.match(/<article class="item">/g) || []).length, 8);
  assert.match(html, /Observação extensa/);
  assert.match(html, /Ingrediente com descrição longa/);
});

test('58 mm usa largura adaptada sem impedir 80 mm', () => {
  const html58 = htmlComanda({
    mesa_numero: '08',
    itens: [{ nome: 'Pastel', tipo_item: 'PASTEL', qty_solicitada_millis: 1000, numero_comanda: '001' }]
  }, { setor: 'COZINHA', largura_mm: 58 });
  assert.match(html58, /58mm/);
  assert.match(html58, /Pastel/);
});

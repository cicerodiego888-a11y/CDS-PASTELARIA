'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const rendererSrc = fs.readFileSync(path.join(ROOT, 'backend/services/cozinha/CozinhaComandaRenderer.js'), 'utf8');
const classificacaoSrc = fs.readFileSync(path.join(ROOT, 'backend/services/cozinha/cozinhaClassificacaoItem.js'), 'utf8');
const produtoDbSrc = fs.readFileSync(path.join(ROOT, 'backend/database.js'), 'utf8');
const snapshotSrc = fs.readFileSync(path.join(ROOT, 'backend/services/cozinha/CozinhaComandaSnapshotService.js'), 'utf8');
const turnoSrc = fs.readFileSync(path.join(ROOT, 'backend/services/cozinha/CozinhaTurnoService.js'), 'utf8');
const gerencialSrc = fs.readFileSync(path.join(ROOT, 'frontend/erp/js/cozinha-gerencial.js'), 'utf8');
const electronSrc = fs.readFileSync(path.join(ROOT, 'electron-comanda-kds.js'), 'utf8');

test('destino é categoria/ficha operacional, não inferido pelo nome', () => {
  assert.match(classificacaoSrc, /utiliza_ficha_tecnica/);
  assert.match(classificacaoSrc, /evidenciaBebidaPorCategoria/);
  assert.doesNotMatch(classificacaoSrc, /includes\([^)]*(bebida|pastel)|indexOf\([^)]*(bebida|pastel)/i);
  assert.match(rendererSrc, /tipo_item === 'BEBIDA'|tipo === 'BEBIDA'/);
});

test('cadastro expõe setor_destino COZINHA/BAR/NENHUM (BAR-02)', () => {
  const cadastro = fs.readFileSync(path.join(ROOT, 'frontend/erp/js/produtos.js'), 'utf8');
  assert.match(cadastro, /setor_destino/);
  assert.match(cadastro, /COZINHA/);
  assert.match(cadastro, /NENHUM/);
  assert.match(produtoDbSrc, /setor_destino/);
});

test('snapshot preserva classificação do item ao montar a comanda', () => {
  assert.match(snapshotSrc, /i\.tipo_item/);
  assert.match(snapshotSrc, /conteudo_json/);
  assert.match(snapshotSrc, /pedido_id, rodada_id/);
  assert.match(snapshotSrc, /estabelecimento_nome/);
  assert.match(snapshotSrc, /nome_fantasia/);
});

test('itens NENHUM/sem destino conhecido não chegam ao spooler; OUTRO vai à COZINHA', () => {
  assert.match(rendererSrc, /setorDoItem/);
  assert.match(rendererSrc, /OUTRO/);
  assert.match(rendererSrc, /tipo === 'PASTEL' \|\| tipo === 'OUTRO'|PASTEL' \|\| tipo === 'OUTRO/);
  assert.match(electronSrc, /Nenhum produto possui destino COZINHA\/BAR/);
  assert.doesNotMatch(electronSrc, /fallback.*COZINHA|documentos\s*= \[\{ setor: 'COZINHA'/);
});

test('fechamento normal bloqueia pendências e exige gerente', () => {
  assert.match(turnoSrc, /FECHAMENTO_NORMAL_BLOQUEADO/);
  assert.match(turnoSrc, /JUSTIFICATIVA_FECHAMENTO_OBRIGATORIA/);
  assert.match(turnoSrc, /perfilPodeAcessarGestao/);
  assert.match(turnoSrc, /cozinha_turno_relatorios/);
  assert.match(turnoSrc, /snapshot_sha256/);
  assert.match(turnoSrc, /snapshot_persistido/);
});

test('fechamento persistiu reimpressão histórica e UI de relatório', () => {
  assert.match(turnoSrc, /snapshot_persistido/);
  assert.match(turnoSrc, /hashCalculado !== snapshot\.snapshot_sha256/);
  assert.match(gerencialSrc, /\/cozinha\/gerencial\/turnos\//);
  assert.match(gerencialSrc, /imprimir-relatorio/);
  assert.match(gerencialSrc, /exportar-pdf/);
});

test('exportar PDF usa diálogo de impressão, não um exportador dedicado', () => {
  assert.match(gerencialSrc, /data-acao="exportar-pdf".*\n.*global\.print/s);
  assert.match(gerencialSrc, /data-acao="imprimir-relatorio".*\n.*global\.print/s);
});

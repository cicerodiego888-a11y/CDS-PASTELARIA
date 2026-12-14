'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();

const {
  obterMetricasTempoEmpresa
} = require('../../backend/services/cozinha/CozinhaMetricasTempoService');

const ROOT = path.join(__dirname, '../..');

function openMem() {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(':memory:', (err) => (err ? reject(err) : resolve(db)));
  });
}

function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function onRun(err) {
      if (err) reject(err);
      else resolve(this);
    });
  });
}

function fechar(db) {
  return new Promise((resolve, reject) => {
    db.close((err) => (err ? reject(err) : resolve()));
  });
}

async function preparar() {
  const db = await openMem();
  await run(db, `
    CREATE TABLE cozinha_unidades (
      id INTEGER PRIMARY KEY, empresa_id INTEGER, codigo TEXT, ativo INTEGER DEFAULT 1
    )`);
  await run(db, `
    CREATE TABLE cozinha_turnos (
      id INTEGER PRIMARY KEY, empresa_id INTEGER, unidade_id INTEGER, estado TEXT,
      abertura_em TEXT, meta_preparo_minutos_snapshot REAL, meta_espera_minutos_snapshot REAL,
      abertura_operador_id INTEGER, fechamento_operador_id INTEGER, fechamento_em TEXT
    )`);
  await run(db, `
    CREATE TABLE cozinha_rodadas (
      id INTEGER PRIMARY KEY, empresa_id INTEGER, unidade_id INTEGER, turno_id INTEGER,
      enviada_em TEXT, retirada_em TEXT, retirada_estado TEXT, estado_preparacao TEXT
    )`);
  await run(db, `
    CREATE TABLE pedidos (
      id INTEGER PRIMARY KEY, empresa_id INTEGER, status TEXT
    )`);
  await run(db, `
    CREATE TABLE cozinha_itens (
      id INTEGER PRIMARY KEY, empresa_id INTEGER, unidade_id INTEGER, turno_id INTEGER,
      rodada_id INTEGER, pedido_id INTEGER, estado_preparacao TEXT,
      tipo_item TEXT, setor_destino TEXT,
      preparo_iniciado_em TEXT, pronto_em TEXT
    )`);
  await run(db, `INSERT INTO cozinha_unidades (id, empresa_id, codigo) VALUES (1, 10, 'COZ-01')`);
  await run(db, `
    INSERT INTO cozinha_turnos
      (id, empresa_id, unidade_id, estado, abertura_em,
       meta_preparo_minutos_snapshot, meta_espera_minutos_snapshot)
    VALUES (5, 10, 1, 'ABERTA', '2026-12-14 10:00:00', 8, 15)`);
  await run(db, `INSERT INTO pedidos (id, empresa_id, status) VALUES (1, 10, 'ABERTO'), (2, 10, 'CANCELADO')`);
  await run(db, `
    INSERT INTO cozinha_rodadas
      (id, empresa_id, unidade_id, turno_id, enviada_em, retirada_em, retirada_estado, estado_preparacao)
    VALUES
      (1, 10, 1, 5, '2026-12-14 10:00:00', '2026-12-14 10:12:00', 'RETIRADA', 'PRONTA'),
      (2, 10, 1, 5, '2026-12-14 11:00:00', NULL, 'PENDENTE', 'EM_PREPARACAO'),
      (3, 10, 1, 5, '2026-12-14 11:05:00', NULL, 'PENDENTE', 'EM_PREPARACAO')`);
  await run(db, `
    INSERT INTO cozinha_itens
      (id, empresa_id, unidade_id, turno_id, rodada_id, pedido_id, estado_preparacao,
       tipo_item, setor_destino, preparo_iniciado_em, pronto_em)
    VALUES
      (1, 10, 1, 5, 1, 1, 'RETIRADO', 'OUTRO', 'COZINHA', '2026-12-14 10:01:00', '2026-12-14 10:07:00'),
      (2, 10, 1, 5, 2, 1, 'EM_PREPARACAO', 'OUTRO', 'COZINHA', '2026-12-14 11:01:00', NULL),
      (3, 10, 1, 5, 3, 2, 'EM_PREPARACAO', 'BEBIDA', 'BAR', '2026-12-14 11:06:00', NULL),
      (4, 10, 1, 5, 2, 1, 'AGUARDANDO', 'BEBIDA', 'BAR', NULL, NULL)`);
  return db;
}

test('contrato: dashboard e command center expõem métricas de tempo da cozinha', () => {
  const dashRota = fs.readFileSync(path.join(ROOT, 'backend/rotas/dashboard.js'), 'utf8');
  const svc = fs.readFileSync(path.join(ROOT, 'backend/services/cozinha/CozinhaMetricasTempoService.js'), 'utf8');
  const cmd = fs.readFileSync(path.join(ROOT, 'frontend/erp/js/dashboard-command.js'), 'utf8');
  const page = fs.readFileSync(path.join(ROOT, 'frontend/erp/pages/dashboard.html'), 'utf8');
  const js = fs.readFileSync(path.join(ROOT, 'frontend/erp/js/dashboard.js'), 'utf8');
  assert.match(svc, /obterMetricasTempoEmpresa/);
  assert.match(dashRota, /cozinha_tempos/);
  assert.match(dashRota, /\/cozinha-tempos/);
  assert.match(cmd, /DashboardCozinhaMetricas/);
  assert.match(cmd, /DashboardCozinhaGrafico/);
  assert.match(cmd, /atualizarCommandCenterCozinhaTempos/);
  assert.match(page, /ccCozinhaMetricas/);
  assert.match(page, /ccCozinhaChart/);
  assert.match(page, /cc-lower-split--cozinha-bar/);
  assert.match(page, /Cozinha e Bar/);
  assert.doesNotMatch(page, /Saúde da plataforma|ccHealthGrid/);
  assert.match(js, /iniciarPollingCozinhaTemposDashboard/);
  assert.match(cmd, /htmlSetorFila|setores\.COZINHA|fa-glass-martini/);
  assert.match(svc, /cozinha_aguardando|bar_aguardando/);
});

test('métricas ao vivo: turno aberto calcula preparo médio e fila', async () => {
  const db = await preparar();
  try {
    const out = await obterMetricasTempoEmpresa({ empresaId: 10 }, { db, cozinhaOperacional: true });
    assert.equal(out.disponivel, true);
    assert.equal(out.estado, 'ABERTA');
    // Item do pedido CANCELADO não entra na fila (igual KDS).
    assert.equal(out.em_preparacao, 1);
    assert.equal(out.aguardando, 1);
    assert.equal(out.preparo_medio_minutos, 6);
    assert.equal(out.setores.COZINHA.em_preparacao, 1);
    assert.equal(out.setores.BAR.aguardando, 1);
    assert.equal(out.setores.BAR.em_preparacao, 0);
    assert.ok(out.unidades.length >= 1);
    assert.ok(out.tom === 'ok' || out.tom === 'warn');
  } finally {
    await fechar(db);
  }
});

test('métricas ao vivo: pedido CANCELADO não conta em preparo', async () => {
  const db = await preparar();
  try {
    const out = await obterMetricasTempoEmpresa({ empresaId: 10 }, { db, cozinhaOperacional: true });
    assert.equal(out.em_preparacao, 1);
    assert.equal(out.setores.BAR.em_preparacao, 0);
    assert.notEqual(out.preparo_mais_antigo_em, '2026-12-14 11:06:00');
  } finally {
    await fechar(db);
  }
});

test('métricas ao vivo: sem turno aberto → FECHADA', async () => {
  const db = await openMem();
  await run(db, `
    CREATE TABLE cozinha_unidades (id INTEGER PRIMARY KEY, empresa_id INTEGER, codigo TEXT)`);
  await run(db, `
    CREATE TABLE cozinha_turnos (
      id INTEGER PRIMARY KEY, empresa_id INTEGER, unidade_id INTEGER, estado TEXT,
      abertura_em TEXT, meta_preparo_minutos_snapshot REAL, meta_espera_minutos_snapshot REAL
    )`);
  await run(db, `
    CREATE TABLE cozinha_itens (
      id INTEGER PRIMARY KEY, empresa_id INTEGER, unidade_id INTEGER, turno_id INTEGER,
      rodada_id INTEGER, estado_preparacao TEXT
    )`);
  try {
    const out = await obterMetricasTempoEmpresa({ empresaId: 10 }, { db, cozinhaOperacional: true });
    assert.equal(out.estado, 'FECHADA');
    assert.equal(out.em_preparacao, 0);
    assert.equal(out.preparo_medio_minutos, null);
  } finally {
    await fechar(db);
  }
});

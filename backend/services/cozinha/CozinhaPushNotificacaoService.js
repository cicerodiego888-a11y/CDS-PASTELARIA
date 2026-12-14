/**
 * Web Push para o KDS (Android/PWA) — avisos com tela apagada.
 * Reutiliza cozinha_notificacoes.evento_chave para deduplicar envios.
 * Não altera despacho/filas/PDV; falhas de push não quebram o fluxo operacional.
 */
'use strict';

const { normalizarSetor } = require('./cozinhaSetores');

const CHAVE_VAPID_PUBLICA = 'cozinha_push_vapid_public';
const CHAVE_VAPID_PRIVADA = 'cozinha_push_vapid_private';
const CHAVE_VAPID_SUBJECT = 'cozinha_push_vapid_subject';

/** web-push 4.x é ESM-only; carregar via import() dinâmico a partir de CJS. */
let webpushModPromise = null;
function carregarWebPush() {
  if (!webpushModPromise) {
    webpushModPromise = import('web-push').then((m) => m.default || m);
  }
  return webpushModPromise;
}

function erro(mensagem, statusCode, codigo, extras = {}) {
  const err = new Error(mensagem);
  err.statusCode = statusCode;
  err.codigo = codigo;
  Object.assign(err, extras);
  return err;
}

function conn(opts) {
  return (opts && opts.db) || require('../../database');
}

function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function cb(err) {
      if (err) return reject(err);
      resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

function get(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
  });
}

function all(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
  });
}

function inteiroPositivo(valor, mensagem, codigo) {
  const n = Number(valor);
  if (!Number.isInteger(n) || n <= 0) throw erro(mensagem, 400, codigo);
  return n;
}

async function garantirSchemaPush(db) {
  await run(db, `
    CREATE TABLE IF NOT EXISTS cozinha_push_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      empresa_id INTEGER NOT NULL,
      unidade_id INTEGER NOT NULL,
      setor_kds TEXT,
      operador_id INTEGER,
      endpoint TEXT NOT NULL,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      user_agent TEXT,
      ativo INTEGER NOT NULL DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT,
      UNIQUE(endpoint)
    )
  `);
  await run(db, `
    CREATE INDEX IF NOT EXISTS idx_cozinha_push_empresa_unidade_ativo
    ON cozinha_push_subscriptions(empresa_id, unidade_id, ativo)
  `);
}

async function lerConfig(db, chave) {
  const row = await get(db, `
    SELECT valor FROM configuracoes WHERE chave = ? LIMIT 1
  `, [chave]);
  return row && row.valor != null ? String(row.valor) : null;
}

async function gravarConfig(db, chave, valor, descricao) {
  await run(db, `
    INSERT INTO configuracoes (chave, valor, tipo, descricao)
    VALUES (?, ?, 'text', ?)
    ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor
  `, [chave, String(valor), descricao || chave]);
}

async function garantirVapid(db) {
  const webpush = await carregarWebPush();
  let publica = await lerConfig(db, CHAVE_VAPID_PUBLICA);
  let privada = await lerConfig(db, CHAVE_VAPID_PRIVADA);
  let subject = await lerConfig(db, CHAVE_VAPID_SUBJECT);
  if (!publica || !privada) {
    const geradas = webpush.generateVAPIDKeys();
    publica = geradas.publicKey;
    privada = geradas.privateKey;
    await gravarConfig(db, CHAVE_VAPID_PUBLICA, publica, 'VAPID pública Web Push KDS');
    await gravarConfig(db, CHAVE_VAPID_PRIVADA, privada, 'VAPID privada Web Push KDS');
  }
  if (!subject) {
    subject = 'mailto:kds@cds-sistemas.local';
    await gravarConfig(db, CHAVE_VAPID_SUBJECT, subject, 'VAPID subject Web Push KDS');
  }
  webpush.setVapidDetails(subject, publica, privada);
  return { publicKey: publica, privateKey: privada, subject };
}

async function obterChavePublica(opts = {}) {
  const db = conn(opts);
  await garantirSchemaPush(db);
  const vapid = await garantirVapid(db);
  return { success: true, publicKey: vapid.publicKey };
}

function normalizarSubscription(body) {
  const sub = body && body.subscription ? body.subscription : body;
  if (!sub || typeof sub !== 'object') {
    throw erro('Subscription Push inválida.', 400, 'PUSH_SUBSCRIPTION_INVALIDA');
  }
  const endpoint = String(sub.endpoint || '').trim();
  const p256dh = String((sub.keys && sub.keys.p256dh) || '').trim();
  const auth = String((sub.keys && sub.keys.auth) || '').trim();
  if (!endpoint || !p256dh || !auth) {
    throw erro('Subscription Push incompleta.', 400, 'PUSH_SUBSCRIPTION_INVALIDA');
  }
  return { endpoint, p256dh, auth };
}

async function registrarSubscription(entrada = {}, opts = {}) {
  const db = conn(opts);
  await garantirSchemaPush(db);
  await garantirVapid(db);
  const empresaId = inteiroPositivo(entrada.empresaId, 'Empresa obrigatória.', 'EMPRESA_CONTEXT_REQUIRED');
  const unidadeId = inteiroPositivo(entrada.unidadeId, 'Unidade obrigatória.', 'UNIDADE_OBRIGATORIA');
  const operadorId = entrada.operadorId != null
    ? inteiroPositivo(entrada.operadorId, 'Operador inválido.', 'SESSAO_INVALIDA')
    : null;
  const setor = normalizarSetor(entrada.setor_kds != null ? entrada.setor_kds : entrada.setorKds);
  const { endpoint, p256dh, auth } = normalizarSubscription(entrada);
  const ua = entrada.userAgent != null ? String(entrada.userAgent).slice(0, 400) : null;

  await run(db, `
    INSERT INTO cozinha_push_subscriptions (
      empresa_id, unidade_id, setor_kds, operador_id,
      endpoint, p256dh, auth, user_agent, ativo, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, datetime('now'))
    ON CONFLICT(endpoint) DO UPDATE SET
      empresa_id = excluded.empresa_id,
      unidade_id = excluded.unidade_id,
      setor_kds = excluded.setor_kds,
      operador_id = excluded.operador_id,
      p256dh = excluded.p256dh,
      auth = excluded.auth,
      user_agent = excluded.user_agent,
      ativo = 1,
      updated_at = datetime('now')
  `, [empresaId, unidadeId, setor, operadorId, endpoint, p256dh, auth, ua]);

  return { success: true, endpoint };
}

async function removerSubscription(entrada = {}, opts = {}) {
  const db = conn(opts);
  await garantirSchemaPush(db);
  const endpoint = String((entrada.endpoint || (entrada.subscription && entrada.subscription.endpoint) || '')).trim();
  if (!endpoint) throw erro('Endpoint obrigatório.', 400, 'PUSH_ENDPOINT_OBRIGATORIO');
  await run(db, `
    UPDATE cozinha_push_subscriptions
    SET ativo = 0, updated_at = datetime('now')
    WHERE endpoint = ?
  `, [endpoint]);
  return { success: true };
}

function chaveEventoDespacho(empresaId, rodadaId) {
  return `PUSH:DESPACHO:${Number(empresaId)}:${Number(rodadaId)}`;
}

/**
 * Reserva evento único em cozinha_notificacoes. Retorna false se já enviado.
 */
async function reservarEventoPush(db, { empresaId, unidadeId, rodadaId }) {
  const chave = chaveEventoDespacho(empresaId, rodadaId);
  try {
    const ins = await run(db, `
      INSERT INTO cozinha_notificacoes (
        empresa_id, unidade_id, rodada_id, evento_chave, modo, broadcast, estado, updated_at
      ) VALUES (?, ?, ?, ?, 'SIMULTANEA', 1, 'DISPONIBILIZADA', datetime('now'))
    `, [empresaId, unidadeId, rodadaId, chave]);
    return ins.changes > 0;
  } catch (err) {
    if (/UNIQUE|constraint/i.test(String(err && err.message))) return false;
    throw err;
  }
}

async function listarAssinaturasAtivas(db, { empresaId, unidadeId }) {
  return all(db, `
    SELECT id, endpoint, p256dh, auth, setor_kds
    FROM cozinha_push_subscriptions
    WHERE empresa_id = ? AND unidade_id = ? AND ativo = 1
  `, [empresaId, unidadeId]);
}

async function desativarEndpoint(db, endpoint) {
  await run(db, `
    UPDATE cozinha_push_subscriptions
    SET ativo = 0, updated_at = datetime('now')
    WHERE endpoint = ?
  `, [endpoint]);
}

/**
 * Notifica terminais KDS da unidade sobre nova rodada.
 * Idempotente por rodada (cozinha_notificacoes.evento_chave).
 */
async function notificarNovoDespacho(entrada = {}, opts = {}) {
  const empresaId = Number(entrada.empresaId);
  const unidadeId = Number(entrada.unidadeId);
  const rodadaId = Number(entrada.rodadaId);
  const pedidoId = entrada.pedidoId != null ? Number(entrada.pedidoId) : null;
  if (!Number.isInteger(empresaId) || empresaId <= 0) return { success: false, codigo: 'EMPRESA_INVALIDA' };
  if (!Number.isInteger(unidadeId) || unidadeId <= 0) return { success: false, codigo: 'UNIDADE_INVALIDA' };
  if (!Number.isInteger(rodadaId) || rodadaId <= 0) return { success: false, codigo: 'RODADA_INVALIDA' };

  const db = conn(opts);
  await garantirSchemaPush(db);
  await garantirVapid(db);

  const reservado = await reservarEventoPush(db, { empresaId, unidadeId, rodadaId });
  if (!reservado) {
    return { success: true, duplicada: true, enviados: 0 };
  }

  const mesa = entrada.mesa != null ? String(entrada.mesa) : null;
  const titulo = 'Novo pedido na cozinha';
  const corpo = [
    mesa ? `Mesa ${mesa}` : null,
    pedidoId ? `Pedido #${pedidoId}` : null,
    `Rodada ${rodadaId}`
  ].filter(Boolean).join(' · ') || `Rodada ${rodadaId}`;

  const payload = JSON.stringify({
    tipo: 'NOVO_PEDIDO_KDS',
    empresa_id: empresaId,
    unidade_id: unidadeId,
    rodada_id: rodadaId,
    pedido_id: pedidoId,
    mesa,
    titulo,
    corpo,
    tag: `kds-rodada-${rodadaId}`,
    url: '/erp/',
    page: 'cozinha-kds',
    ts: Date.now()
  });

  const webpush = await carregarWebPush();
  const assinaturas = await listarAssinaturasAtivas(db, { empresaId, unidadeId });
  let enviados = 0;
  for (const row of assinaturas) {
    try {
      await webpush.sendNotification({
        endpoint: row.endpoint,
        keys: { p256dh: row.p256dh, auth: row.auth }
      }, payload, { TTL: 3600, urgency: 'high' });
      enviados += 1;
    } catch (err) {
      const status = err && (err.statusCode || err.status);
      if (status === 404 || status === 410) {
        await desativarEndpoint(db, row.endpoint);
      }
    }
  }

  return { success: true, duplicada: false, enviados, total_assinaturas: assinaturas.length };
}

/**
 * Disparo seguro pós-despacho (nunca propaga erro ao fluxo KDS).
 */
function dispararAposDespacho(resultado, opts = {}) {
  try {
    if (!resultado || resultado.success !== true) return;
    if (String(resultado.status || '') !== 'CONCLUIDO') return;
    if (resultado.repetida === true) return;
    const rodadaId = Number(resultado.rodada_id);
    const empresaId = Number(resultado.empresa_id);
    const unidadeId = Number(resultado.unidade_id);
    if (!Number.isInteger(rodadaId) || rodadaId <= 0) return;
    Promise.resolve()
      .then(() => notificarNovoDespacho({
        empresaId,
        unidadeId,
        rodadaId,
        pedidoId: resultado.pedido_id,
        mesa: resultado.mesa_numero || resultado.mesa || null
      }, opts))
      .catch(() => { /* push não bloqueia despacho */ });
  } catch (_e) { /* ignore */ }
}

function urlBase64ParaUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = Buffer.from(base64, 'base64');
  return Array.from(raw);
}

module.exports = {
  obterChavePublica,
  registrarSubscription,
  removerSubscription,
  notificarNovoDespacho,
  dispararAposDespacho,
  chaveEventoDespacho,
  urlBase64ParaUint8Array,
  garantirSchemaPush
};

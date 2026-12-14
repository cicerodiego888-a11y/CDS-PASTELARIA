'use strict';
// Configuração persistente KDS: canal LOJA → unidade COZ-01 (empresa 1).
// Idempotente: INSERT OR IGNORE + verificação pós-escrita. Sem fallback COZINHA_PADRAO.
const sqlite3 = require('sqlite3').verbose();
const DB = 'C:/ProgramData/MercantilFiscal/dados/mercadao.db';

const db = new sqlite3.Database(DB);
function run(sql, p = []) { return new Promise((res, rej) => db.run(sql, p, function (e) { e ? rej(e) : res(this); })); }
function get(sql, p = []) { return new Promise((res, rej) => db.get(sql, p, (e, r) => (e ? rej(e) : res(r || null)))); }
function all(sql, p = []) { return new Promise((res, rej) => db.all(sql, p, (e, r) => (e ? rej(e) : res(r || [])))); }

(async () => {
  // Pré-checagens
  const emp = await get('SELECT id, razao_social FROM empresas WHERE id = 1');
  const unidade = await get('SELECT id, empresa_id, codigo, ativo FROM cozinha_unidades WHERE id = 1');
  console.log('empresa:', JSON.stringify(emp));
  console.log('unidade:', JSON.stringify(unidade));
  if (!emp || !unidade || Number(unidade.empresa_id) !== 1 || Number(unidade.ativo) !== 1) {
    throw new Error('pré-condição falhou: empresa/unidade inválida');
  }

  const canalExistente = await get(
    "SELECT id, empresa_id, codigo, ativo FROM cozinha_canais WHERE empresa_id = 1 AND codigo = 'LOJA'"
  );
  console.log('canal LOJA existente:', JSON.stringify(canalExistente));

  if (!canalExistente) {
    await run(
      `INSERT INTO cozinha_canais (empresa_id, codigo, nome, origem_tipo, ativo)
       VALUES (1, 'LOJA', 'Loja / Salão', 'SISTEMA', 1)`
    );
    console.log('canal LOJA inserido');
  } else if (Number(canalExistente.ativo) !== 1) {
    throw new Error('canal LOJA existe mas está inativo — intervenção manual necessária');
  }

  const canal = await get(
    "SELECT id FROM cozinha_canais WHERE empresa_id = 1 AND codigo = 'LOJA'"
  );

  const destinoExistente = await get(
    'SELECT id, unidade_cozinha_id FROM cozinha_canal_destinos WHERE empresa_id = 1 AND canal_id = ?',
    [canal.id]
  );
  console.log('destino existente:', JSON.stringify(destinoExistente));

  if (!destinoExistente) {
    await run(
      'INSERT INTO cozinha_canal_destinos (empresa_id, canal_id, unidade_cozinha_id) VALUES (1, ?, 1)',
      [canal.id]
    );
    console.log('vínculo canal→unidade inserido');
  } else if (Number(destinoExistente.unidade_cozinha_id) !== 1) {
    throw new Error(`destino divergente: unidade ${destinoExistente.unidade_cozinha_id} ≠ 1`);
  }

  // Verificação pós-escrita
  const check = await all(`
    SELECT c.id AS canal_id, c.codigo, c.ativo AS canal_ativo,
           d.unidade_cozinha_id, u.codigo AS unidade_codigo, u.ativo AS unidade_ativa
    FROM cozinha_canais c
    JOIN cozinha_canal_destinos d ON d.canal_id = c.id AND d.empresa_id = c.empresa_id
    JOIN cozinha_unidades u ON u.id = d.unidade_cozinha_id AND u.empresa_id = d.empresa_id
    WHERE c.empresa_id = 1 AND c.codigo = 'LOJA'
  `);
  console.log('VERIFICAÇÃO:', JSON.stringify(check));
  if (check.length !== 1 || Number(check[0].unidade_cozinha_id) !== 1
      || Number(check[0].canal_ativo) !== 1 || Number(check[0].unidade_ativa) !== 1) {
    throw new Error('verificação pós-configuração falhou');
  }

  // Simula a resolução real do serviço (somente leitura)
  const Resolucao = require('../backend/services/cozinha/CozinhaResolucaoDestinoService');
  const res = await Resolucao.resolverDestinoPedido(
    { empresaId: 1, canalCodigo: 'EQUIPE' }, { db }
  );
  console.log('RESOLUÇÃO EQUIPE→LOJA:', JSON.stringify({
    status: res.status, canal: res.canal_codigo, destino: res.destino
  }));
  if (res.status !== 'RESOLVIDO' || !res.destino || Number(res.destino.unidade_id) !== 1) {
    throw new Error('resolução não retornou RESOLVIDO→unidade 1');
  }
  console.log('CONFIGURAÇÃO KDS OK');
  db.close();
})().catch((e) => { console.error('FALHA:', e.message); process.exit(1); });

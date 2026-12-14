/**
 * Sprint PERFORMANCE-01 / Sprint A — Blindagem FATAL `napi_throw` do node-sqlite3.
 *
 * Causa raiz comprovada no fonte (node-sqlite3 5.1.6 + node-addon-api 4.3.0,
 * build sem NAPI_CPP_EXCEPTIONS e sem NODE_API_SWALLOW_UNTHROWABLE_EXCEPTIONS):
 * qualquer exceção lançada dentro de um callback JS invocado pelo código
 * nativo (run/get/all/each/exec/close/serialize/finalize/bind/emit...) faz
 * napi_call_function retornar napi_pending_exception e
 * Error::ThrowAsJavaScriptException() chamar napi_throw com exceção já
 * pendente → napi_fatal_error → "FATAL ERROR: napi_throw" → processo morre.
 *
 * Estes testes usam APENAS :memory: — nenhum arquivo de banco é tocado.
 *
 * Execução: node tests/database/napi-throw-sqlite3-callbacks.test.js
 */
'use strict';

const assert = require('assert');
const path = require('path');
const { spawnSync } = require('child_process');

const RAIZ = path.join(__dirname, '../..');

let passou = 0;
let falhou = 0;

function test(nome, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passou += 1;
      console.log(`  OK  ${nome}`);
    })
    .catch((error) => {
      falhou += 1;
      console.error(`  FALHOU  ${nome}`);
      console.error(`         ${error.message}`);
    });
}

function spawnNode(codigo) {
  return spawnSync(process.execPath, ['-e', codigo], {
    cwd: RAIZ,
    env: { ...process.env },
    encoding: 'utf8',
    timeout: 30000
  });
}

function saida(r) {
  return `${r.stdout || ''}\n${r.stderr || ''}`;
}

// ---------------------------------------------------------------------------
// Cenário filho COM blindagem: todos os pontos de entrada com callback que
// lança exceção. O processo DEVE sobreviver e logar [SQLITE3].
// ---------------------------------------------------------------------------
const CENARIO_COM_BLINDAGEM = `
const sqlite3 = require('sqlite3').verbose();
require('./backend/lib/sqliteOfficialGuard').instalarBlindagemErroNativoSqlite3(sqlite3);
const db = new sqlite3.Database(':memory:');

db.serialize(() => {
  db.run('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)');
  db.run("INSERT INTO t (v) VALUES ('a'),('b'),('c')");
});

setTimeout(() => {
  // each: row callback lança na 2ª linha — deve continuar e completar
  db.each('SELECT * FROM t ORDER BY id', (err, row) => {
    if (row && row.id === 2) throw new Error('BOOM-EACH-ROW');
  }, (err, n) => {
    console.log('EACH_DONE rows=' + n);
  });

  // get/all/run/exec: callback de conclusão lança
  db.get('SELECT * FROM t WHERE id = 1', (err, row) => {
    if (row) throw new Error('BOOM-GET');
  });
  db.all('SELECT * FROM t', (err, rows) => {
    throw new Error('BOOM-ALL rows=' + (rows && rows.length));
  });
  db.run('UPDATE t SET v = ? WHERE id = ?', ['x', 1], (err) => {
    throw new Error('BOOM-RUN');
  });
  db.exec('SELECT 1', (err) => {
    throw new Error('BOOM-EXEC');
  });

  // serialize/parallelize: função síncrona lança dentro do callback nativo
  db.serialize(() => { throw new Error('BOOM-SERIALIZE'); });
  db.parallelize(() => { throw new Error('BOOM-PARALLELIZE'); });

  // Statement direto: bind/get/run/all/each/reset/finalize com callbacks que lançam
  const stmt = db.prepare('SELECT * FROM t WHERE id = ?');
  stmt.get(1, (err, row) => { throw new Error('BOOM-STMT-GET'); });
  stmt.all([1], (err, rows) => { throw new Error('BOOM-STMT-ALL'); });
  stmt.run(1, (err) => { throw new Error('BOOM-STMT-RUN'); });
  stmt.each(1, (err, row) => { throw new Error('BOOM-STMT-EACH-ROW'); }, (err, n) => {
    console.log('STMT_EACH_DONE n=' + n);
  });
  stmt.bind(1, () => { throw new Error('BOOM-STMT-BIND'); });
  stmt.reset(() => { throw new Error('BOOM-STMT-RESET'); });
  stmt.finalize(() => { throw new Error('BOOM-STMT-FINALIZE'); });

  // emit: listener que lança (trace/profile/change/open/close/error usam EMIT_EVENT)
  db.on('error', () => { throw new Error('BOOM-EMIT-ERROR'); });
  db.emit('error', new Error('erro-simulado'));

  // operação normal DEPOIS de todos os throws — prova que a conexão segue viva
  db.get('SELECT v FROM t WHERE id = 3', (err, row) => {
    console.log('GET_POS_THROW v=' + (row && row.v));
    db.close((closeErr) => {
      throw new Error('BOOM-CLOSE');
    });
  });
}, 400);

setTimeout(() => {
  console.log('SOBREVIVEU');
  process.exit(0);
}, 4000);
`;

// ---------------------------------------------------------------------------
// Cenário filho SEM blindagem: prova que o defeito existia (reprodução).
// ---------------------------------------------------------------------------
const CENARIO_SEM_BLINDAGEM = `
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database(':memory:');
db.run('CREATE TABLE t (id INTEGER)', () => {
  db.get('SELECT 1 AS id', (err, row) => {
    throw new Error('BOOM-SEM-BLINDAGEM');
  });
});
setTimeout(() => { console.log('NAO_CRASHOU'); process.exit(0); }, 3000);
`;

// ---------------------------------------------------------------------------
// Cenário filho COM blindagem: funcionalidade preservada (dados corretos).
// ---------------------------------------------------------------------------
const CENARIO_FUNCIONAL = `
const sqlite3 = require('sqlite3').verbose();
require('./backend/lib/sqliteOfficialGuard').instalarBlindagemErroNativoSqlite3(sqlite3);
const db = new sqlite3.Database(':memory:');
db.serialize(() => {
  db.run('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)');
  db.run("INSERT INTO t (v) VALUES ('a'),('b'),('c')");
});
setTimeout(() => {
  db.all('SELECT * FROM t ORDER BY id', (err, rows) => {
    console.log('ALL=' + JSON.stringify(rows));
    db.get('SELECT COUNT(*) AS n FROM t', (e2, row) => {
      console.log('COUNT=' + row.n);
      db.close(() => { console.log('FUNCIONAL_OK'); process.exit(0); });
    });
  });
}, 400);
setTimeout(() => { console.log('TIMEOUT_FUNCIONAL'); process.exit(2); }, 8000);
`;

async function main() {
  console.log('\n=== Sprint A — Blindagem FATAL napi_throw (node-sqlite3) ===\n');

  await test('1. Reprodução: sem blindagem, throw em callback mata o processo', () => {
    const r = spawnNode(CENARIO_SEM_BLINDAGEM);
    const out = saida(r);
    // No Node 26 a exceção cruza a fronteira N-API e vira uncaughtException
    // (morte do processo); no Node do Electron o mesmo defeito se manifesta
    // como FATAL napi_throw / napi_fatal_error. Ambos = processo morto.
    assert.notStrictEqual(r.status, 0, `processo deveria morrer\n${out}`);
    assert.ok(
      /napi_throw|napi_fatal_error|FATAL ERROR|BOOM-SEM-BLINDAGEM/i.test(out),
      `esperado morte do processo pela exceção do callback\n${out}`
    );
    assert.ok(!/NAO_CRASHOU/.test(out), 'processo não deveria ter sobrevivido');
  });

  await test('2. Com blindagem: throws em todos os callbacks são contidos e logados', () => {
    const r = spawnNode(CENARIO_COM_BLINDAGEM);
    const out = saida(r);
    assert.strictEqual(r.status, 0, `processo deveria sobreviver\n${out}`);
    assert.ok(/SOBREVIVEU/.test(out), `marcador final ausente\n${out}`);
    const ocorrencias = (out.match(/\[SQLITE3\]\[CALLBACK\]/g) || []).length;
    assert.ok(ocorrencias >= 10, `esperado >=10 logs [SQLITE3][CALLBACK], veio ${ocorrencias}\n${out}`);
    assert.ok(/EACH_DONE rows=3/.test(out), `each deveria completar as 3 linhas\n${out}`);
    assert.ok(/STMT_EACH_DONE n=1/.test(out), `stmt.each deveria completar\n${out}`);
    assert.ok(/GET_POS_THROW v=c/.test(out), `conexão deveria seguir funcional\n${out}`);
    assert.ok(/\[SQLITE3\]\[Database\] exceção em listener/.test(out), `emit error listener deveria ser contido\n${out}`);
  });

  await test('3. Funcionalidade preservada: consultas retornam dados corretos', () => {
    const r = spawnNode(CENARIO_FUNCIONAL);
    const out = saida(r);
    assert.strictEqual(r.status, 0, `processo deveria sair 0\n${out}`);
    assert.ok(/FUNCIONAL_OK/.test(out), `saída funcional ausente\n${out}`);
    assert.ok(/"v":"a"/.test(out) && /"v":"c"/.test(out), `linhas incorretas\n${out}`);
    assert.ok(/COUNT=3/.test(out), `count incorreto\n${out}`);
  });

  console.log(`\n=== Resultado: ${passou} passaram, ${falhou} falharam ===\n`);
  process.exit(falhou ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

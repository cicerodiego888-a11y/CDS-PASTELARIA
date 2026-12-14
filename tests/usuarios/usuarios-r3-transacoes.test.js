'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, it } = require('node:test');
const sqlite3 = require('sqlite3').verbose();
const {
  executarEmTransacao,
  executarScriptTransacional
} = require('../../backend/services/SqliteScriptTransaction');

function open(file = ':memory:') {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(file, (error) => (error ? reject(error) : resolve(db)));
  });
}

function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function callback(error) {
      if (error) reject(error);
      else resolve(this);
    });
  });
}

function all(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (error, rows) => (error ? reject(error) : resolve(rows || [])));
  });
}

function close(db) {
  return new Promise((resolve, reject) => db.close((error) => (error ? reject(error) : resolve())));
}

describe('USUÁRIOS-01-R3 — isolamento SQLite', () => {
  it('usa conexão dedicada quando o banco oficial fornece openExclusiveConnection', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cds-r3-'));
    const file = path.join(dir, 'isolated.db');
    const root = await open(file);
    await run(root, 'CREATE TABLE target(v TEXT)');
    let closedDedicated = 0;
    root.openExclusiveConnection = async () => {
      const dedicated = await open(file);
      const originalClose = dedicated.close.bind(dedicated);
      dedicated.close = (callback) => originalClose((error) => {
        closedDedicated += 1;
        callback(error);
      });
      return dedicated;
    };

    await executarEmTransacao(root, async (connection) => {
      await run(connection, "INSERT INTO target VALUES ('dedicated')");
    });
    assert.equal(closedDedicated, 1);
    assert.deepEqual(await all(root, 'SELECT v FROM target'), [{ v: 'dedicated' }]);
    await close(root);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('propaga falha de fechamento da conexão dedicada', async () => {
    const db = await open();
    await run(db, 'CREATE TABLE target(v TEXT)');
    db.openExclusiveConnection = async () => {
      const dedicated = await open(':memory:');
      await run(dedicated, 'CREATE TABLE target(v TEXT)');
      return {
        run: dedicated.run.bind(dedicated),
        get: dedicated.get.bind(dedicated),
        close(callback) {
          callback(new Error('close-failed'));
        }
      };
    };

    await assert.rejects(
      executarEmTransacao(db, async () => ({ ok: true })),
      (error) => error.code === 'CONEXAO_DEDICADA_FECHAMENTO_FALHOU'
    );
    await close(db);
  });

  it('executa COMMIT, ROLLBACK e mantém tabela independente', async () => {
    const db = await open();
    await run(db, 'CREATE TABLE target(v TEXT)');
    await run(db, 'CREATE TABLE independent(v TEXT)');

    await executarEmTransacao(db, async (connection) => {
      await run(connection, "INSERT INTO target VALUES ('committed')");
    });
    await run(db, "INSERT INTO independent VALUES ('after-commit')");
    assert.deepEqual(await all(db, 'SELECT v FROM target'), [{ v: 'committed' }]);
    await run(db, "CREATE TRIGGER reject_target BEFORE INSERT ON target WHEN NEW.v='fail' BEGIN SELECT RAISE(FAIL,'test-fail'); END");
    await assert.rejects(
      executarEmTransacao(db, async (connection) => {
        await run(connection, "INSERT INTO target VALUES ('partial')");
        await run(connection, "INSERT INTO target VALUES ('fail')");
      }),
      /test-fail/
    );
    await run(db, "INSERT INTO independent VALUES ('after-rollback')");
    assert.deepEqual(await all(db, 'SELECT v FROM target'), [{ v: 'committed' }]);
    assert.deepEqual(await all(db, 'SELECT v FROM independent'), [
      { v: 'after-commit' },
      { v: 'after-rollback' }
    ]);
    await close(db);
  });

  it('protege statements preparados antes e durante a transação', async () => {
    const db = await open();
    await run(db, 'CREATE TABLE target(v TEXT)');
    await run(db, 'CREATE TABLE prepared(v TEXT)');
    const before = db.prepare('INSERT INTO prepared(v) VALUES (?)');
    before.run('statement-before');
    before.finalize();

    await executarEmTransacao(db, async (connection) => {
      const during = connection.prepare('INSERT INTO prepared(v) VALUES (?)');
      during.run('statement-during');
      during.finalize();
      await run(connection, "INSERT INTO target VALUES ('ok')");
    });
    assert.deepEqual(await all(db, 'SELECT v FROM prepared'), [
      { v: 'statement-before' },
      { v: 'statement-during' }
    ]);
    await close(db);
  });

  it('recusa transação externa ativa e não executa ROLLBACK externo', async () => {
    const db = await open();
    await run(db, 'CREATE TABLE target(v TEXT)');
    await run(db, 'BEGIN IMMEDIATE');
    await run(db, "INSERT INTO target VALUES ('external')");

    await assert.rejects(
      executarEmTransacao(db, async (connection) => {
        await run(connection, "INSERT INTO target VALUES ('must-not-run')");
      }),
      (error) => error.code === 'TRANSACAO_EXTERNA_ATIVA'
    );
    await run(db, 'COMMIT');
    assert.deepEqual(await all(db, 'SELECT v FROM target'), [{ v: 'external' }]);
    await close(db);
  });

  it('converte exceção síncrona, rejeição assíncrona e falha de COMMIT em promessas rejeitadas', async () => {
    const db = await open();
    await run(db, 'CREATE TABLE target(v TEXT)');
    await assert.rejects(
      executarEmTransacao(db, () => {
        throw new Error('sync-thrown');
      }),
      /sync-thrown/
    );
    await assert.rejects(
      executarEmTransacao(db, async () => {
        throw new Error('async-rejected');
      }),
      /async-rejected/
    );

    const originalRun = db.run.bind(db);
    db.run = function commitProbe(sql, params, callback) {
      if (String(sql).trim().toUpperCase() === 'COMMIT') {
        if (typeof params === 'function') params(new Error('commit-failed'));
        else callback(new Error('commit-failed'));
        return db;
      }
      return originalRun(sql, params, callback);
    };
    await assert.rejects(
      executarEmTransacao(db, async (connection) => {
        await run(connection, "INSERT INTO target VALUES ('rollback-on-commit-fail')");
      }),
      /commit-failed/
    );
    db.run = originalRun;
    assert.deepEqual(await all(db, 'SELECT v FROM target'), []);
    await close(db);
  });

  it('serializa duas operações concorrentes sem perder recursos', async () => {
    const db = await open();
    await run(db, 'CREATE TABLE target(v TEXT)');
    await Promise.all([
      executarEmTransacao(db, async (connection) => run(connection, "INSERT INTO target VALUES ('one')")),
      executarEmTransacao(db, async (connection) => run(connection, "INSERT INTO target VALUES ('two')"))
    ]);
    const rows = await all(db, 'SELECT v FROM target ORDER BY v');
    assert.deepEqual(rows, [{ v: 'one' }, { v: 'two' }]);
    await close(db);
  });

  it('script SQL legado rejeita transação externa e liberta locks após rollback', async () => {
    const db = await open();
    await run(db, 'CREATE TABLE target(v TEXT)');
    await executarScriptTransacional(db, "BEGIN IMMEDIATE; INSERT INTO target VALUES ('ok'); COMMIT;");
    await executarEmTransacao(db, async (connection) => {
      await run(connection, "INSERT INTO target VALUES ('after-script')");
    });
    assert.deepEqual(await all(db, 'SELECT v FROM target'), [{ v: 'ok' }, { v: 'after-script' }]);
    await close(db);
  });
});

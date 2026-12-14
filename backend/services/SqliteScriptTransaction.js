'use strict';

const filasPorConexao = new WeakMap();

function quoteSqliteText(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function dbRun(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function onRun(error) {
      if (error) reject(error);
      else resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

function dbExec(db, sql) {
  return new Promise((resolve, reject) => {
    db.exec(sql, (error) => (error ? reject(error) : resolve()));
  });
}

function dbClose(db) {
  return new Promise((resolve, reject) => {
    db.close((error) => (error ? reject(error) : resolve()));
  });
}

function erroTransacao(code, message, status = 409) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  return error;
}

function transacaoEmUso(error) {
  const message = String(error && error.message || '');
  return /within a transaction|cannot start a transaction/i.test(message);
}

async function adquirirConexao(db) {
  if (db && typeof db.openExclusiveConnection === 'function') {
    return {
      connection: await db.openExclusiveConnection(),
      dedicada: true
    };
  }

  return { connection: db, dedicada: false };
}

async function executarEmTransacao(db, work, options = {}) {
  if (!db || typeof db !== 'object') {
    throw new TypeError('A conexão SQLite é obrigatória.');
  }
  if (typeof work !== 'function') {
    throw new TypeError('A operação transacional é obrigatória.');
  }

  const anterior = filasPorConexao.get(db) || Promise.resolve();
  const atual = anterior.catch(() => {}).then(async () => {
    let adquirida = null;
    let connection = null;
    let transacaoPropria = false;
    let resultadoPrincipal;
    let erroPrincipal;

    try {
      adquirida = await adquirirConexao(db);
      connection = adquirida.connection;

      try {
        await dbRun(connection, 'BEGIN IMMEDIATE');
        transacaoPropria = true;
      } catch (error) {
        if (transacaoEmUso(error)) {
          throw erroTransacao(
            'TRANSACAO_EXTERNA_ATIVA',
            'A conexão já possui uma transação ativa. Esta operação foi recusada sem alterar ou reverter o estado externo.',
            409
          );
        }
        if (error && (error.code === 'SQLITE_BUSY' || /database is locked|busy/i.test(String(error.message)))) {
          throw erroTransacao(
            'BANCO_OCUPADO',
            'O banco está ocupado por outra operação. Tente novamente.',
            503
          );
        }
        throw error;
      }

      try {
        const result = await work(connection);
        await dbRun(connection, 'COMMIT');
        transacaoPropria = false;
        resultadoPrincipal = result;
      } catch (error) {
        if (transacaoPropria) {
          try {
            await dbRun(connection, 'ROLLBACK');
            transacaoPropria = false;
          } catch (rollbackError) {
            error.rollbackError = rollbackError;
          }
        }
        erroPrincipal = error;
      }
    } catch (error) {
      if (transacaoPropria) {
        try {
          await dbRun(connection, 'ROLLBACK');
          transacaoPropria = false;
        } catch (rollbackError) {
          error.rollbackError = rollbackError;
        }
      }
      erroPrincipal = error;
    } finally {
      if (adquirida && adquirida.dedicada && connection) {
        try {
          await dbClose(connection);
        } catch (closeError) {
          closeError.code = closeError.code || 'CONEXAO_DEDICADA_FECHAMENTO_FALHOU';
          closeError.status = 500;
          if (options && typeof options.onCloseError === 'function') {
            options.onCloseError(closeError);
          }
          if (erroPrincipal) {
            erroPrincipal.closeError = closeError;
          } else {
            erroPrincipal = closeError;
          }
        }
      }
    }

    if (erroPrincipal) throw erroPrincipal;
    return resultadoPrincipal;
  });

  filasPorConexao.set(db, atual);
  return atual.finally(() => {
    if (filasPorConexao.get(db) === atual) {
      filasPorConexao.delete(db);
    }
  });
}

async function executarScriptTransacional(db, sql) {
  if (typeof sql !== 'string' || !sql.trim()) {
    throw new TypeError('O script da transação é obrigatório.');
  }
  return executarEmTransacao(db, async (connection) => {
    const limpo = sql
      .replace(/^\s*BEGIN\s+(?:IMMEDIATE|DEFERRED|EXCLUSIVE)\s*;\s*/i, '')
      .replace(/\s*COMMIT\s*;\s*$/i, '')
      .replace(/\s*END\s*;\s*$/i, '')
      .trim();
    if (!limpo) return;
    await dbExec(connection, limpo);
  });
}

module.exports = {
  quoteSqliteText,
  dbRun,
  dbExec,
  executarEmTransacao,
  executarScriptTransacional
};

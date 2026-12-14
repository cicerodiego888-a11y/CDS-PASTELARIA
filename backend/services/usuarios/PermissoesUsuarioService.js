'use strict';

const {
  DEFINICOES_EFETIVAS,
  DEFINICOES_PREPARADAS,
  DEFINICOES_NAO_INTEGRADAS
} = require('./catalogoPermissoesUsuarios');
const {
  quoteSqliteText,
  executarEmTransacao
} = require('../SqliteScriptTransaction');

const PERMISSOES_SELECIONAVEIS = new Set([
  ...DEFINICOES_EFETIVAS.map((permissao) => permissao.id),
  ...DEFINICOES_PREPARADAS.map((permissao) => permissao.id),
  ...DEFINICOES_NAO_INTEGRADAS.map((permissao) => permissao.id)
]);
function erroPermissao(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function all(db, sql, params) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
  });
}

function validarPermissoesSelecionadas(selecionadas, permissoesDisponiveis) {
  if (!Array.isArray(permissoesDisponiveis)) {
    throw new TypeError('A lista de permissões disponíveis deve ser um array.');
  }
  if (!Array.isArray(selecionadas)) {
    throw erroPermissao('PERMISSOES_INVALIDAS', 'A lista de permissões deve ser um array.');
  }

  const permitidas = new Set(permissoesDisponiveis);
  const unicas = [];
  const vistas = new Set();
  for (const permissao of selecionadas) {
    if (typeof permissao !== 'string' || !permitidas.has(permissao)) {
      throw erroPermissao(
        'PERMISSAO_DESCONHECIDA',
        `Identificador de permissão desconhecido: ${String(permissao)}.`
      );
    }
    if (!vistas.has(permissao)) {
      vistas.add(permissao);
      unicas.push(permissao);
    }
  }
  return unicas;
}

async function listarPermissoes(db, usuarioId) {
  const id = Number(usuarioId);
  if (!Number.isInteger(id) || id <= 0) {
    throw new TypeError('O ID do usuário deve ser um inteiro positivo.');
  }
  const rows = await all(
    db,
    'SELECT permissao FROM usuario_permissoes WHERE usuario_id = ? AND permitido = 1',
    [id]
  );
  return [...new Set(rows.map((row) => row.permissao).filter(Boolean))];
}

async function validarPermissoesParaUsuario(db, usuarioId, selecionadas, permissoesDisponiveis) {
  void db;
  void usuarioId;
  return validarPermissoesSelecionadas(selecionadas, permissoesDisponiveis);
}

async function salvarPermissoes(db, usuarioId, selecionadas, permissoesDisponiveis) {
  const id = Number(usuarioId);
  if (!Number.isInteger(id) || id <= 0) {
    throw new TypeError('O ID do usuário deve ser um inteiro positivo.');
  }
  if (!db || typeof db !== 'object') {
    throw new TypeError('A conexão com o banco de dados é obrigatória.');
  }

  const selecionadasUnicas = validarPermissoesSelecionadas(selecionadas, permissoesDisponiveis);
  return executarEmTransacao(db, async (connection) => {
    const idsSelecionaveis = [...PERMISSOES_SELECIONAVEIS];
    await new Promise((resolve, reject) => {
      connection.run(
        `DELETE FROM usuario_permissoes
          WHERE usuario_id = ? AND permissao IN (${idsSelecionaveis.map(() => '?').join(', ')})`,
        [id, ...idsSelecionaveis],
        (error) => (error ? reject(error) : resolve())
      );
    });
    for (const permissao of selecionadasUnicas) {
      await new Promise((resolve, reject) => {
        connection.run(
          'INSERT INTO usuario_permissoes (usuario_id, permissao, permitido) VALUES (?, ?, 1)',
          [id, permissao],
          (error) => (error ? reject(error) : resolve())
        );
      });
    }
    return listarPermissoes(connection, id);
  });
}

module.exports = {
  salvarPermissoes,
  listarPermissoes,
  validarPermissoesSelecionadas,
  validarPermissoesParaUsuario
};

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { describe, it } = require('node:test');
const sqlite3 = require('sqlite3').verbose();
const {
  DEFINICOES_EFETIVAS,
  DEFINICOES_PREPARADAS,
  DEFINICOES_NAO_INTEGRADAS,
  criarCatalogo
} = require('../../backend/services/usuarios/catalogoPermissoesUsuarios');
const { salvarPermissoes } = require('../../backend/services/usuarios/PermissoesUsuarioService');

const raiz = path.resolve(__dirname, '../..');

function listarCodigosCanônicos() {
  const fonte = fs.readFileSync(
    path.join(raiz, 'backend/middleware/auth.js'),
    'utf8'
  );
  const bloco = fonte.match(/const PERMISSOES_DISPONIVEIS = \[([\s\S]*?)\];/);
  assert.ok(bloco, 'a lista canônica de permissões deve continuar presente');
  return [...bloco[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
}

function abrirBanco() {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(':memory:', (err) => {
      if (err) reject(err);
      else resolve(db);
    });
  });
}

function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function callback(err) {
      if (err) reject(err);
      else resolve(this);
    });
  });
}

function all(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
  });
}

function close(db) {
  return new Promise((resolve, reject) => {
    db.close((err) => (err ? reject(err) : resolve()));
  });
}

describe('USUÁRIOS-01-R1 — catálogo de permissões', () => {
  it('mantém os IDs antigos, marca 44 efetivos, 9 preparados e 6 não integrados sem duplicidade', () => {
    const canonicas = listarCodigosCanônicos();
    const catalogo = criarCatalogo(canonicas);
    const ids = catalogo.permissoes.map((permissao) => permissao.id);
    const efetivas = catalogo.permissoes.filter(
      (permissao) => permissao.estado_integracao === 'efetiva'
    );
    const preparadas = catalogo.permissoes.filter(
      (permissao) => permissao.estado_integracao === 'preparada'
    );
    const naoIntegradas = catalogo.permissoes.filter(
      (permissao) => permissao.estado_integracao === 'nao_integrada'
    );

    assert.equal(new Set(canonicas).size, 59);
    assert.equal(ids.length, 59);
    assert.equal(new Set(ids).size, 59);
    assert.equal(efetivas.length, 44);
    assert.equal(preparadas.length, 9);
    assert.equal(naoIntegradas.length, 6);
    assert.deepEqual(
      efetivas.map((permissao) => permissao.id).sort(),
      DEFINICOES_EFETIVAS.map((permissao) => permissao.id).sort()
    );
    assert.deepEqual(
      preparadas.map((permissao) => permissao.id).sort(),
      DEFINICOES_PREPARADAS.map((permissao) => permissao.id).sort()
    );
    assert.deepEqual(
      naoIntegradas.map((permissao) => permissao.id).sort(),
      DEFINICOES_NAO_INTEGRADAS.map((permissao) => permissao.id).sort()
    );
    assert.ok(naoIntegradas.every((permissao) =>
      permissao.selecionavel === true && /selecionável.*registro|registro selecionável/i.test(permissao.descricao)
    ));
    assert.ok(catalogo.permissoes.every((permissao) =>
      permissoesTemMetadadosObrigatorios(permissao)
    ));
  });

  it('organiza todos os grupos e mantém as permissões operacionais da Cozinha', () => {
    const catalogo = criarCatalogo(listarCodigosCanônicos());
    assert.deepEqual(
      catalogo.grupos.map((grupo) => grupo.id),
      ['comercial', 'cozinha', 'estoque', 'financeiro_caixa', 'fiscal', 'administracao']
    );
    const cozinha = catalogo.grupos.find((grupo) => grupo.id === 'cozinha');
    assert.ok(cozinha.permissoes.some((permissao) => permissao.id === 'cozinha_visualizar'));
    assert.ok(cozinha.permissoes.some((permissao) => permissao.id === 'cozinha_confirmar_retirada'));
  });

  it('falha claramente se o catálogo divergir da lista canônica ou tiver IDs duplicados', () => {
    const canonicas = listarCodigosCanônicos();
    assert.throws(() => criarCatalogo([...canonicas, 'id_desconhecido']), /sem metadados/);
    assert.throws(() => criarCatalogo([...canonicas, canonicas[0]]), /duplicados/);
    assert.throws(
      () => criarCatalogo(canonicas, ['nfe_emitir']),
      /não corresponde à lista V4/
    );
  });
});

describe('USUÁRIOS-01 — persistência e compatibilidade', () => {
  it('persiste seleções efetivas e preserva permissões preparadas e legadas não integradas', async () => {
    const db = await abrirBanco();
    try {
      await run(db, `CREATE TABLE usuario_permissoes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        usuario_id INTEGER NOT NULL,
        permissao TEXT NOT NULL,
        permitido INTEGER NOT NULL DEFAULT 1,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(usuario_id, permissao)
      )`);
      const canonicas = listarCodigosCanônicos();
      const criadas = await salvarPermissoes(
        db, 21, ['pdv', 'vendas'], canonicas
      );
      assert.deepEqual(criadas.sort(), ['pdv', 'vendas']);

      await run(
        db,
        'INSERT INTO usuario_permissoes (usuario_id, permissao, permitido) VALUES (?, ?, ?)',
        [21, 'nfe_emitir', 1]
      );
      await run(
        db,
        'INSERT INTO usuario_permissoes (usuario_id, permissao, permitido) VALUES (?, ?, ?)',
        [21, 'entrega_visualizar', 1]
      );
      const protectedRowsBefore = await all(
        db,
        'SELECT permissao, permitido, created_at FROM usuario_permissoes WHERE usuario_id = 21 AND permissao IN (?, ?) ORDER BY permissao',
        ['entrega_visualizar', 'nfe_emitir']
      );
      const editadas = await salvarPermissoes(
        db, 21, ['vendas', 'entrega_visualizar', 'nfe_emitir'], canonicas
      );
      assert.deepEqual(editadas.sort(), ['entrega_visualizar', 'nfe_emitir', 'vendas']);
      assert.deepEqual(
        (await all(db, 'SELECT permissao FROM usuario_permissoes WHERE usuario_id = ? ORDER BY permissao', [21]))
          .map((linha) => linha.permissao),
        ['entrega_visualizar', 'nfe_emitir', 'vendas']
      );
      assert.deepEqual(
        await all(
          db,
          'SELECT permissao, permitido, created_at FROM usuario_permissoes WHERE usuario_id = 21 AND permissao IN (?, ?) ORDER BY permissao',
          ['entrega_visualizar', 'nfe_emitir']
        ),
        protectedRowsBefore
      );
      const todas = [...new Set([...canonicas])];
      const todasSalvas = await salvarPermissoes(db, 21, todas, canonicas);
      assert.equal(todasSalvas.length, canonicas.length);
      assert.ok(todas.every((permissao) => todasSalvas.includes(permissao)));
      const nenhuma = await salvarPermissoes(db, 21, [], canonicas);
      assert.deepEqual(nenhuma, []);
      await assert.rejects(
        salvarPermissoes(db, 21, ['id_desconhecido'], canonicas),
        (err) => err.code === 'PERMISSAO_DESCONHECIDA'
      );
    } finally {
      await close(db);
    }
  });

  it('faz rollback e mantém todas as permissões anteriores se uma inserção falhar', async () => {
    const db = await abrirBanco();
    try {
      await run(db, `CREATE TABLE usuario_permissoes (
        usuario_id INTEGER NOT NULL,
        permissao TEXT NOT NULL,
        permitido INTEGER NOT NULL DEFAULT 1,
        UNIQUE(usuario_id, permissao)
      )`);
      await run(db, 'INSERT INTO usuario_permissoes (usuario_id, permissao, permitido) VALUES (21, ?, 1)', ['pdv']);
      await run(db, `CREATE TRIGGER rejeitar_produtos
        BEFORE INSERT ON usuario_permissoes
        WHEN NEW.permissao = 'produtos'
        BEGIN SELECT RAISE(FAIL, 'falha simulada de inserção'); END`);

      await assert.rejects(
        salvarPermissoes(db, 21, ['vendas', 'produtos'], listarCodigosCanônicos()),
        /falha simulada de inserção/
      );
      assert.deepEqual(
        await all(db, 'SELECT permissao, permitido FROM usuario_permissoes WHERE usuario_id = 21'),
        [{ permissao: 'pdv', permitido: 1 }]
      );
    } finally {
      await close(db);
    }
  });

  it('isola rollback de uma gravação concorrente não relacionada na mesma conexão SQLite', async () => {
    const db = await abrirBanco();
    try {
      await run(db, `CREATE TABLE usuario_permissoes (
        usuario_id INTEGER NOT NULL,
        permissao TEXT NOT NULL,
        permitido INTEGER NOT NULL DEFAULT 1,
        UNIQUE(usuario_id, permissao)
      )`);
      await run(db, 'CREATE TABLE auditoria_independente (acao TEXT NOT NULL)');
      await run(db, 'INSERT INTO usuario_permissoes (usuario_id, permissao, permitido) VALUES (21, ?, 1)', ['pdv']);
      await run(db, `CREATE TRIGGER rejeitar_produtos
        BEFORE INSERT ON usuario_permissoes
        WHEN NEW.permissao = 'produtos'
        BEGIN SELECT RAISE(FAIL, 'falha concorrente simulada'); END`);

      await assert.rejects(
        salvarPermissoes(db, 21, ['vendas', 'produtos'], listarCodigosCanônicos()),
        /falha concorrente simulada/
      );
      await run(db, 'INSERT INTO auditoria_independente (acao) VALUES (?)', ['apos-rollback']);
      assert.deepEqual(
        await all(db, 'SELECT usuario_id, permissao FROM usuario_permissoes ORDER BY usuario_id'),
        [
          { usuario_id: 21, permissao: 'pdv' }
        ]
      );
      assert.deepEqual(
        await all(db, 'SELECT acao FROM auditoria_independente'),
        [{ acao: 'apos-rollback' }]
      );
    } finally {
      await close(db);
    }
  });

  it('serializa substituições simultâneas sem misturar permissões de usuários', async () => {
    const db = await abrirBanco();
    try {
      await run(db, `CREATE TABLE usuario_permissoes (
        usuario_id INTEGER NOT NULL,
        permissao TEXT NOT NULL,
        permitido INTEGER NOT NULL DEFAULT 1,
        UNIQUE(usuario_id, permissao)
      )`);
      const canonicas = listarCodigosCanônicos();
      await Promise.all([
        salvarPermissoes(db, 21, ['pdv'], canonicas),
        salvarPermissoes(db, 22, ['vendas'], canonicas)
      ]);
      assert.deepEqual(
        await all(db, 'SELECT usuario_id, permissao FROM usuario_permissoes ORDER BY usuario_id'),
        [
          { usuario_id: 21, permissao: 'pdv' },
          { usuario_id: 22, permissao: 'vendas' }
        ]
      );
    } finally {
      await close(db);
    }
  });

  it('rejeita IDs de usuário inválidos e propaga falha de persistência', async () => {
    const db = await abrirBanco();
    try {
      await assert.rejects(salvarPermissoes(db, 0, [], listarCodigosCanônicos()), /inteiro positivo/);
      await assert.rejects(
        salvarPermissoes(db, 21, ['pdv'], listarCodigosCanônicos()),
        /no such table/
      );
    } finally {
      await close(db);
    }
  });

  it('preserva proteções SUPER_ADMIN, perfil/role independentes e abrangência empresarial', () => {
    const fonte = fs.readFileSync(path.join(raiz, 'backend/rotas/auth.js'), 'utf8');
    assert.match(fonte, /perfil === 'SUPER_ADMIN' && perfilLogado !== 'SUPER_ADMIN'/);
    assert.match(fonte, /String\(usuario\.perfil \|\| ''\)\.toUpperCase\(\) === 'SUPER_ADMIN'/);
    assert.match(fonte, /perfil auxiliar só pode ser preservado/i);
    assert.match(fonte, /: await listarPermissoesUsuario\(db, id\)/);
    assert.match(fonte, /UsuarioEmpresaService\.normalizarAbrangencia/);
  });
});

describe('USUÁRIOS-01 — interface', () => {
  it('renderiza todas as permissões agrupadas e permite selecionar preparadas e não integradas', () => {
    const fonte = fs.readFileSync(path.join(raiz, 'frontend/erp/js/usuarios.js'), 'utf8');
    const sandbox = {
      window: {},
      document: {
        addEventListener() {},
        createElement() {
          let text = '';
          return {
            set textContent(value) { text = String(value); },
            get innerHTML() {
              return text.replace(/&/g, '&amp;').replace(/</g, '&lt;')
                .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
            }
          };
        }
      }
    };
    vm.createContext(sandbox);
    vm.runInContext(`${fonte}\nthis.renderCatalogo = renderBlocosPermissoesUsuario;`, sandbox);

    const catalogo = criarCatalogo(listarCodigosCanônicos());
    const html = sandbox.renderCatalogo(catalogo, ['vendas', 'nfe_emitir']);
    assert.match(html, /Comercial/);
    assert.match(html, /Cozinha/);
    assert.match(html, /value="vendas"[^>]*checked/);
    assert.match(html, /value="nfe_emitir"[^>]*checked/);
    assert.doesNotMatch(html, /value="nfe_emitir"[^>]*disabled/);
    assert.doesNotMatch(html, /Não pode ser concedida nesta sprint/);

    const novoUsuario = sandbox.renderCatalogo(catalogo, []);
    assert.doesNotMatch(novoUsuario, /value="pdv"[^>]*checked/);
    assert.match(novoUsuario, /Registro selecionável; autorização operacional ainda não integrada/);
    assert.match(fonte, /function togglePermissoesUsuario\(\)[\s\S]*?\$\(\'#avisoPermissoesRole\'\)\.text\(aviso\)/);
    assert.doesNotMatch(fonte, /#boxPermissoesUsuario'\)\.hide\(\)/);

    const selecionadas = [
      { permissionName: 'Vendas' },
      { permissionName: 'Consultar clientes' }
    ];
    let resumo = '';
    let avisoRole = '';
    sandbox.$ = (seletor) => {
      if (seletor === '.permissao-usuario:checked') {
        return {
          map(callback) {
            return {
              get() {
                return selecionadas.map((item) => callback.call(item));
              }
            };
          }
        };
      }
      if (seletor === '#resumoPermissoesUsuario') {
        return { text(value) { resumo = value; } };
      }
      if (seletor === '#novo_usuario_role') {
        return { val() { return 'admin'; } };
      }
      if (seletor === '#avisoPermissoesRole') {
        return { text(value) { avisoRole = value; } };
      }
      if (seletor === selecionadas[0] || seletor === selecionadas[1]) {
        return { data() { return seletor.permissionName; } };
      }
      return {};
    };
    sandbox.atualizarResumoPermissoesUsuario();
    sandbox.togglePermissoesUsuario();
    assert.equal(resumo, 'Selecionadas (2): Vendas, Consultar clientes');
    assert.match(avisoRole, /role Administrador mantém os privilégios/i);
  });
});

function permissoesTemMetadadosObrigatorios(permissao) {
  return Boolean(
    permissao.id &&
    permissao.nome &&
    permissao.descricao &&
    permissao.grupo &&
    permissao.modulo &&
    permissao.operacao &&
    ['efetiva', 'preparada', 'nao_integrada'].includes(permissao.estado_integracao)
  );
}

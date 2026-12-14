'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const { after, before, beforeEach, describe, it } = require('node:test');
const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const sqlite3 = require('sqlite3').verbose();

const jwtSecretAnterior = process.env.JWT_SECRET;
process.env.JWT_SECRET = 'users-r1-isolated-test-secret';
const JWT_SECRET = process.env.JWT_SECRET;
const db = new sqlite3.Database(':memory:');
const projectRoot = path.resolve(__dirname, '../..');
const databasePath = path.join(projectRoot, 'backend', 'database.js');
let app;
let server;
let baseUrl;
let serviceFailure = null;
let contextFailure = null;

const usuarioEmpresaStub = {
  ABRANGENCIAS_EMPRESA: ['TODAS', 'ESPECIFICAS'],
  normalizarAbrangencia(value) {
    const normalized = String(value || '').trim().toUpperCase();
    return this.ABRANGENCIAS_EMPRESA.includes(normalized) ? normalized : 'ESPECIFICAS';
  },
  administradorOperacional({ role, perfil }) {
    return role === 'admin' || ['ADMIN', 'SUPER_ADMIN'].includes(String(perfil || '').toUpperCase());
  },
  async definirAbrangenciaEmpresa(usuarioId, modo) {
    if (serviceFailure === 'abrangencia-write') throw Object.assign(new Error('Falha simulada de abrangência.'), { status: 503, code: 'EMPRESA_TEST_ERROR' });
    return { usuario_id: Number(usuarioId), modo: this.normalizarAbrangencia(modo) };
  },
  async obterAbrangenciaEmpresa(usuarioId) {
    if (serviceFailure === 'abrangencia-read') throw Object.assign(new Error('Falha simulada na leitura empresarial.'), { status: 503, code: 'EMPRESA_TEST_ERROR' });
    return { usuario_id: Number(usuarioId), modo: 'ESPECIFICAS' };
  },
  async listarVinculosDoUsuario() {
    return [];
  },
  async vincularUsuarioEmpresa() {
    return {};
  },
  async inativarVinculo() {
    return {};
  },
  async listarPermissoesEmpresa() {
    if (serviceFailure === 'permission-read') throw Object.assign(new Error('Falha simulada ao ler permissões da empresa.'), { status: 503, code: 'EMPRESA_TEST_ERROR' });
    return { permissoes: { vendas: 1 } };
  },
  async definirPermissaoEmpresa(usuarioId, empresaFonte, permissao, permitido) {
    if (serviceFailure === 'permission-write') throw Object.assign(new Error('Falha simulada ao gravar permissão da empresa.'), { status: 503, code: 'EMPRESA_TEST_ERROR' });
    if (permitido !== 0 && permitido !== 1 && permitido !== false && permitido !== true) {
      throw Object.assign(new Error('permitido deve ser 0, 1, false ou true.'), { status: 400, code: 'PERMISSAO_EMPRESA_VALOR_INVALIDO' });
    }
    if (!['pdv', 'vendas', 'clientes', 'produtos', 'compras', 'caixa', 'financeiro', 'fiscal', 'usuarios'].includes(permissao)) {
      throw Object.assign(new Error(`Permissão empresarial desconhecida: ${permissao}.`), { status: 400, code: 'PERMISSAO_EMPRESA_DESCONHECIDA' });
    }
    return { salvo: true };
  },
  async definirPermissoesEmpresa(usuarioId, empresaFonte, permissoes) {
    if (serviceFailure === 'permission-write') throw Object.assign(new Error('Falha simulada ao gravar permissões da empresa.'), { status: 503, code: 'EMPRESA_TEST_ERROR' });
    return {
      usuario_id: Number(usuarioId),
      empresa_id: Number(empresaFonte.empresaId),
      itens: Array.isArray(permissoes) ? permissoes.length : 0
    };
  },
  async definirLotePermissoesEmpresa(usuarioId, empresas) {
    if (serviceFailure === 'permission-write') throw Object.assign(new Error('Falha simulada ao gravar lote empresarial.'), { status: 503, code: 'EMPRESA_TEST_ERROR' });
    return {
      usuario_id: Number(usuarioId),
      empresas: Array.isArray(empresas) ? empresas.map((item) => Number(item.empresaId)) : [],
      gravadas: true
    };
  }
};

const stubs = new Map([
  [path.resolve(projectRoot, 'backend/services/auditoria.js'), { gravarAuditoria: async () => ({}) }],
  [path.resolve(projectRoot, 'backend/services/empresas/UsuarioEmpresaService.js'), usuarioEmpresaStub],
  [path.resolve(projectRoot, 'backend/services/fiscalNaoFiscal/empresaContexto.js'), {
    criarMiddlewareContextoEmpresa() {
      return (req, res, next) => {
        if (contextFailure) return res.status(403).json({ error: 'Contexto empresarial inválido.' });
        req.empresaId = 1;
        next();
      };
    },
    exigirEmpresaAlvoDoContexto(contextId, targetId) {
      if (Number(contextId) !== Number(targetId)) {
        throw Object.assign(new Error('Empresa fora do contexto.'), { status: 403, code: 'EMPRESA_NAO_AUTORIZADA' });
      }
      return Number(targetId);
    }
  }],
  [path.resolve(projectRoot, 'backend/services/cozinha/cozinhaAuthUnidade.js'), {
    validarUnidadeCozinhaNoLogin: async () => ({ valida: true })
  }],
  [path.resolve(projectRoot, 'backend/middleware/validarRecursoImplantacao.js'), {
    exigirRecurso() {
      return (req, res, next) => next();
    }
  }],
  [path.resolve(projectRoot, 'backend/services/usuarioRelatorioService.js'), {
    obterRelatorioUsuario: async () => ({})
  }]
]);

const originalLoad = Module._load;
Module._load = function interceptLoads(request, parent, isMain) {
  let resolved;
  try {
    resolved = Module._resolveFilename(request, parent, isMain);
  } catch (_) {
    return originalLoad.apply(this, arguments);
  }
  if (resolved === databasePath) return db;
  if (stubs.has(resolved)) return stubs.get(resolved);
  return originalLoad.apply(this, arguments);
};

let router;
try {
  router = require('../../backend/rotas/auth').router;
} finally {
  Module._load = originalLoad;
}

function run(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function callback(err) {
      if (err) reject(err);
      else resolve(this);
    });
  });
}

function all(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
  });
}

function tokenFor(id, role = 'admin', perfil = 'ADMIN') {
  return jwt.sign({ id, role, perfil }, JWT_SECRET, { expiresIn: '10m' });
}

async function request(method, route, token, body) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await response.json() : await response.text();
  return { status: response.status, data };
}

async function resetDatabase() {
  serviceFailure = null;
  contextFailure = null;
  await run('DELETE FROM usuario_permissoes');
  await run('DELETE FROM usuarios');
  await run(
    `INSERT INTO usuarios
      (id, username, password_hash, role, nome, perfil, pode_alterar_senhas, ativo, empresa_abrangencia)
     VALUES (1, 'admin', 'hash', 'admin', 'Admin Teste', 'ADMIN', 1, 1, 'TODAS')`
  );
  await run(
    `INSERT INTO usuarios
      (id, username, password_hash, role, nome, perfil, pode_alterar_senhas, ativo, empresa_abrangencia)
     VALUES (2, 'operador', 'hash', 'operador', 'Operador Teste', 'USUARIO', 0, 1, 'ESPECIFICAS')`
  );
}

before(async () => {
  await new Promise((resolve, reject) => {
    db.exec(
      `CREATE TABLE usuarios (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL,
        nome TEXT,
        perfil TEXT,
        pode_alterar_senhas INTEGER DEFAULT 0,
        ativo INTEGER DEFAULT 1,
        empresa_abrangencia TEXT DEFAULT 'ESPECIFICAS',
        troca_senha_obrigatoria INTEGER DEFAULT 1,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE usuario_permissoes (
        usuario_id INTEGER NOT NULL,
        permissao TEXT NOT NULL,
        permitido INTEGER NOT NULL DEFAULT 1,
        UNIQUE(usuario_id, permissao)
      );`,
      (err) => (err ? reject(err) : resolve())
    );
  });
  app = express();
  app.use(express.json());
  app.use('/api/auth', router);
  server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

beforeEach(resetDatabase);

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await new Promise((resolve, reject) => db.close((err) => (err ? reject(err) : resolve())));
  if (jwtSecretAnterior == null) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = jwtSecretAnterior;
});

describe('USUÁRIOS-01-R1 — rotas reais em SQLite :memory:', () => {
  it('protege o catálogo, preserva a rota antiga e retorna metadados novos', async () => {
    const semToken = await request('GET', '/api/auth/usuarios/catalogo-permissoes');
    assert.equal(semToken.status, 401);

    const semAdmin = await request(
      'GET', '/api/auth/usuarios/catalogo-permissoes', tokenFor(2, 'operador', 'USUARIO')
    );
    assert.equal(semAdmin.status, 403);

    const catalogo = await request('GET', '/api/auth/usuarios/catalogo-permissoes', tokenFor(1));
    assert.equal(catalogo.status, 200);
    assert.equal(catalogo.data.permissoes.filter((item) => item.estado_integracao === 'efetiva').length, 44);
    assert.equal(catalogo.data.permissoes.filter((item) => item.estado_integracao === 'nao_integrada').length, 6);

    const antigo = await request('GET', '/api/auth/permissoes-disponiveis', tokenFor(1));
    assert.equal(antigo.status, 200);
    assert.ok(antigo.data.includes('entrega_visualizar'));
    assert.ok(antigo.data.includes('nfe_emitir'));
  });

  it('cria usuário pelas rotas e persiste as permissões para role admin', async () => {
    const criado = await request('POST', '/api/auth/usuarios', tokenFor(1), {
      username: 'admin_novo',
      nome: 'Admin Novo',
      password: 'senha123',
      role: 'admin',
      perfil: 'USUARIO',
      permissoes: ['pdv', 'vendas'],
      empresa_abrangencia: 'TODAS'
    });
    assert.equal(criado.status, 200, JSON.stringify(criado.data));
    const usuario = (await all('SELECT role, perfil FROM usuarios WHERE id = ?', [criado.data.id]))[0];
    assert.deepEqual(usuario, { role: 'admin', perfil: 'USUARIO' });
    assert.deepEqual(
      (await all('SELECT permissao FROM usuario_permissoes WHERE usuario_id = ? ORDER BY permissao', [criado.data.id]))
        .map((row) => row.permissao),
      ['pdv', 'vendas']
    );
    assert.equal(criado.data.role, 'admin');
    const senhaCriada = (await all(
      'SELECT password_hash, troca_senha_obrigatoria FROM usuarios WHERE id = ?',
      [criado.data.id]
    ))[0];
    assert.equal(await bcrypt.compare('senha123', senhaCriada.password_hash), true);
    assert.equal(senhaCriada.troca_senha_obrigatoria, 1);

    const semSelecoes = await request('POST', '/api/auth/usuarios', tokenFor(1), {
      username: 'sem_permissoes',
      password: 'senha123'
    });
    assert.equal(semSelecoes.status, 200);
    assert.equal(
      (await all('SELECT permissao FROM usuario_permissoes WHERE usuario_id = ?', [semSelecoes.data.id])).length,
      0
    );
  });

  it('não cria perfil auxiliar novo nem aceita permissão desconhecida', async () => {
    const perfil = await request('POST', '/api/auth/usuarios', tokenFor(1), {
      username: 'novo_suporte',
      password: 'senha123',
      perfil: 'SUPORTE'
    });
    assert.equal(perfil.status, 400);

    const permissao = await request('POST', '/api/auth/usuarios', tokenFor(1), {
      username: 'permissao_invalida',
      password: 'senha123',
      permissoes: ['nao_existe']
    });
    assert.equal(permissao.status, 400);
    assert.equal((await all('SELECT id FROM usuarios WHERE username = ?', ['permissao_invalida'])).length, 0);
  });

  it('salva preparadas e não integradas como seleções individuais sem aplicar consumidor', async () => {
    const criado = await request('POST', '/api/auth/usuarios', tokenFor(1), {
      username: 'todas_selecoes',
      password: 'senha123',
      permissoes: ['vendas', 'nfe_emitir', 'entrega_visualizar']
    });
    assert.equal(criado.status, 200, JSON.stringify(criado.data));
    assert.deepEqual(
      (await all(
        'SELECT permissao FROM usuario_permissoes WHERE usuario_id = ? ORDER BY permissao',
        [criado.data.id]
      )).map((row) => row.permissao),
      ['entrega_visualizar', 'nfe_emitir', 'vendas']
    );

    const editado = await request('PUT', `/api/auth/usuarios/${criado.data.id}`, tokenFor(1), {
      permissoes: []
    });
    assert.equal(editado.status, 200);
    assert.equal(
      (await all('SELECT permissao FROM usuario_permissoes WHERE usuario_id = ?', [criado.data.id])).length,
      0
    );
  });

  it('preserva perfis e roles existentes, senha habilitada, escopo e permissões se omitidos na edição', async () => {
    const perfis = [
      ['SUPER_ADMIN', 'admin'],
      ['ADMIN', 'admin'],
      ['USUARIO', 'operador'],
      ['SUPORTE', 'operador'],
      ['SUPERVISOR', 'supervisor'],
      ['GERENTE', 'gerente']
    ];
    for (let index = 0; index < perfis.length; index += 1) {
      const [perfil, role] = perfis[index];
      await run(
        `INSERT INTO usuarios
          (id, username, password_hash, role, nome, perfil, pode_alterar_senhas, ativo, empresa_abrangencia)
         VALUES (?, ?, 'hash', ?, ?, ?, 1, 1, 'TODAS')`,
        [10 + index, `target_${index}`, role, `Target ${index}`, perfil]
      );
      await run(
        'INSERT INTO usuario_permissoes (usuario_id, permissao, permitido) VALUES (?, ?, 1)',
        [10 + index, 'vendas']
      );
    }
    const superAdminToken = tokenFor(1, 'admin', 'SUPER_ADMIN');
    await run('UPDATE usuarios SET perfil = ? WHERE id = 1', ['SUPER_ADMIN']);

    for (let index = 0; index < perfis.length; index += 1) {
      const resultado = await request(
        'PUT',
        `/api/auth/usuarios/${10 + index}`,
        superAdminToken,
        { nome: `Atualizado ${index}` }
      );
      assert.equal(resultado.status, 200, JSON.stringify(resultado.data));
      const salvo = (await all('SELECT role, perfil, pode_alterar_senhas, empresa_abrangencia FROM usuarios WHERE id = ?', [10 + index]))[0];
      assert.deepEqual(salvo, {
        role: perfis[index][1],
        perfil: perfis[index][0],
        pode_alterar_senhas: 1,
        empresa_abrangencia: 'TODAS'
      });
      assert.deepEqual(
        (await all('SELECT permissao FROM usuario_permissoes WHERE usuario_id = ?', [10 + index]))
          .map((row) => row.permissao),
        ['vendas']
      );
    }
  });

  it('bloqueia mudança de perfil auxiliar para usuário sem ele e preserva proteção SUPER_ADMIN', async () => {
    const semEscalada = await request('PUT', '/api/auth/usuarios/2', tokenFor(1), {
      perfil: 'GERENTE'
    });
    assert.equal(semEscalada.status, 400);

    await run(
      `INSERT INTO usuarios
        (id, username, password_hash, role, nome, perfil, ativo)
       VALUES (20, 'super', 'hash', 'admin', 'Super', 'SUPER_ADMIN', 1)`
    );
    const adminNaoSuper = await request('PUT', '/api/auth/usuarios/20', tokenFor(1), {
      nome: 'Tentativa'
    });
    assert.equal(adminNaoSuper.status, 403);
  });

  it('não substitui permissões se o campo é omitido e rejeita identificadores inválidos antes da atualização', async () => {
    await run(
      'INSERT INTO usuario_permissoes (usuario_id, permissao, permitido) VALUES (2, ?, 1)',
      ['pdv']
    );
    const omitted = await request('PUT', '/api/auth/usuarios/2', tokenFor(1), { nome: 'Novo nome' });
    assert.equal(omitted.status, 200);
    assert.deepEqual(
      (await all('SELECT permissao FROM usuario_permissoes WHERE usuario_id = 2')).map((row) => row.permissao),
      ['pdv']
    );

    const invalid = await request('PUT', '/api/auth/usuarios/2', tokenFor(1), {
      nome: 'Não aplicar',
      permissoes: ['desconhecida']
    });
    assert.equal(invalid.status, 400);
    assert.equal((await all('SELECT nome FROM usuarios WHERE id = 2'))[0].nome, 'Novo nome');
  });

  it('não cria permissões individuais automaticamente ao alterar role ou perfil', async () => {
    await run(
      `INSERT INTO usuarios
        (id, username, password_hash, role, nome, perfil, ativo)
       VALUES (4, 'sem_permissoes', 'hash', 'operador', 'Sem permissões', 'USUARIO', 1)`
    );
    const resultado = await request('PUT', '/api/auth/usuarios/4', tokenFor(1), {
      role: 'admin',
      perfil: 'ADMIN'
    });
    assert.equal(resultado.status, 200);
    assert.equal(
      (await all('SELECT permissao FROM usuario_permissoes WHERE usuario_id = 4')).length,
      0
    );
  });

  it('retorna erro real em falhas de leitura e gravação das permissões empresariais', async () => {
    const logOriginal = console.error;
    console.error = () => {};
    try {
      serviceFailure = 'permission-read';
      const leitura = await request('GET', '/api/auth/usuarios/2/empresas/1/permissoes', tokenFor(1));
      assert.equal(leitura.status, 503);
      assert.match(leitura.data.error, /Falha simulada ao ler permissões/);

      serviceFailure = 'permission-write';
      const gravacao = await request('PUT', '/api/auth/usuarios/2/empresas/1/permissoes/vendas', tokenFor(1), {
        permitido: 1
      });
      assert.equal(gravacao.status, 503);
      assert.match(gravacao.data.error, /Falha simulada ao gravar permissão/);

      const lote = await request('PUT', '/api/auth/usuarios/2/empresas/1/permissoes', tokenFor(1), {
        permissoes: [{ permissao: 'vendas', estado: 'HERDAR' }]
      });
      assert.equal(lote.status, 503);
      assert.match(lote.data.error, /Falha simulada ao gravar permissões/);
    } finally {
      console.error = logOriginal;
    }
  });

  it('protege o endpoint de lote pelo contexto e mantém o contrato HERDAR/PERMITIR/NEGAR', async () => {
    const estados = [
      { permissao: 'vendas', estado: 'HERDAR' },
      { permissao: 'pdv', estado: 'PERMITIR' },
      { permissao: 'produtos', estado: 'NEGAR' }
    ];
    const gravado = await request(
      'PUT',
      '/api/auth/usuarios/2/empresas/1/permissoes',
      tokenFor(1),
      { permissoes: estados }
    );
    assert.equal(gravado.status, 200);
    assert.deepEqual(gravado.data, { usuario_id: 2, empresa_id: 1, itens: 3 });

    const semAdmin = await request(
      'PUT',
      '/api/auth/usuarios/2/empresas/1/permissoes',
      tokenFor(2, 'operador', 'USUARIO'),
      { permissoes: estados }
    );
    assert.equal(semAdmin.status, 403);

    contextFailure = true;
    const semContexto = await request(
      'PUT',
      '/api/auth/usuarios/2/empresas/1/permissoes',
      tokenFor(1),
      { permissoes: estados }
    );
    assert.equal(semContexto.status, 403);
  });

  it('retorna erro de leitura de abrangência em vez de uma configuração empresarial vazia', async () => {
    const logOriginal = console.error;
    console.error = () => {};
    try {
      serviceFailure = 'abrangencia-read';
      const resposta = await request('GET', '/api/auth/usuarios/2/abrangencia-empresa', tokenFor(1));
      assert.equal(resposta.status, 503);
      assert.match(resposta.data.error, /Falha simulada na leitura empresarial/);
    } finally {
      console.error = logOriginal;
    }
  });

  it('aceita apenas 0,1,false,true no endpoint legado e rejeita valores inválidos', async () => {
    for (const permitido of [0, 1, false, true]) {
      const resposta = await request(
        'PUT',
        `/api/auth/usuarios/2/empresas/1/permissoes/vendas`,
        tokenFor(1),
        { permitido }
      );
      assert.equal(resposta.status, 200);
    }
    for (const ativo of [0, 1, false, true]) {
      const resposta = await request(
        'PUT',
        `/api/auth/usuarios/2/empresas/1/permissoes/vendas`,
        tokenFor(1),
        { ativo }
      );
      assert.equal(resposta.status, 200);
    }
    for (const permitido of [null, 'garbage', 2, -1, {}, []]) {
      const resposta = await request(
        'PUT',
        `/api/auth/usuarios/2/empresas/1/permissoes/vendas`,
        tokenFor(1),
        { permitido }
      );
      assert.equal(resposta.status, 400);
    }
    const ambigua = await request(
      'PUT',
      `/api/auth/usuarios/2/empresas/1/permissoes/vendas`,
      tokenFor(1),
      { permitido: null, ativo: 1 }
    );
    assert.equal(ambigua.status, 400);
    assert.equal(ambigua.data.code, 'PERMISSAO_EMPRESA_VALOR_AMBIGUO');
  });

  it('grava o lote empresarial em uma única requisição protegida', async () => {
    const lote = [
      { empresaId: 1, permissoes: [{ permissao: 'vendas', estado: 'HERDAR' }] }
    ];
    const resposta = await request(
      'PUT',
      '/api/auth/usuarios/2/empresas/permissoes',
      tokenFor(1),
      { empresas: lote }
    );
    assert.equal(resposta.status, 200);
    assert.deepEqual(resposta.data.empresas, [1]);
    assert.equal(resposta.data.gravadas, true);

    const foraDoContexto = await request(
      'PUT',
      '/api/auth/usuarios/2/empresas/permissoes',
      tokenFor(1),
      {
        empresas: [
          { empresaId: 1, permissoes: [{ permissao: 'vendas', estado: 'HERDAR' }] },
          { empresaId: 2, permissoes: [{ permissao: 'vendas', estado: 'PERMITIR' }] }
        ]
      }
    );
    assert.equal(foraDoContexto.status, 403);
    assert.equal(foraDoContexto.data.code, 'EMPRESA_NAO_AUTORIZADA');
  });
});

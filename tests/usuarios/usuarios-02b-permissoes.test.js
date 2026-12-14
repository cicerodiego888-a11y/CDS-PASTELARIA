'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { describe, it } = require('node:test');
const express = require('express');
const jwt = require('jsonwebtoken');
const sqlite3 = require('sqlite3').verbose();
const vm = require('node:vm');
const { salvarPermissoes, listarPermissoes } = require('../../backend/services/usuarios/PermissoesUsuarioService');

const raiz = path.resolve(__dirname, '../..');
const databasePath = path.resolve(raiz, 'backend/database.js');
const secretAnterior = process.env.JWT_SECRET;
process.env.JWT_SECRET = 'usuarios-02b-isolated-secret';

let permissoesPorUsuario = new Map();
let usuariosPorId = new Map();
let falhaLeituraPermissoes = false;
const dbFake = {
  all(sql, params, callback) {
    if (!/usuario_permissoes/.test(sql)) return callback(new Error('consulta inesperada'));
    if (falhaLeituraPermissoes) return callback(new Error('falha simulada ao carregar permissões'));
    const usuarioId = Number(params && params[0]);
    const itens = permissoesPorUsuario.get(usuarioId) || [];
    callback(null, itens.map((permissao) => ({ permissao })));
  },
  get(sql, params, callback) {
    if (!/FROM usuarios WHERE id = \?/.test(sql)) return callback(new Error('consulta inesperada'));
    callback(null, usuariosPorId.get(Number(params && params[0])) || null);
  }
};

const originalLoad = Module._load;
const interceptLoads = function (request, parent, isMain) {
  let resolved;
  try {
    resolved = Module._resolveFilename(request, parent, isMain);
  } catch (_) {
    return originalLoad.apply(this, arguments);
  }
  if (resolved === databasePath) return dbFake;
  return originalLoad.apply(this, arguments);
};
Module._load = interceptLoads;

let verificarPermissaoEspecifica;
let verificarQualquerPermissaoEspecifica;
let exigirPerfilAjusteEstoque;
let PERMISSOES_DISPONIVEIS;
let authRouter;
try {
  ({
    verificarPermissaoEspecifica,
    verificarQualquerPermissaoEspecifica,
    exigirPerfilAjusteEstoque,
    PERMISSOES_DISPONIVEIS
  } =
    require('../../backend/middleware/auth'));
  Module._load = interceptLoads;
  ({ router: authRouter } = require('../../backend/rotas/auth'));
} finally {
  Module._load = originalLoad;
}

function token(usuario) {
  return jwt.sign(usuario, process.env.JWT_SECRET, { expiresIn: '10m' });
}

async function executarMiddleware(middleware, usuario, permissoes, falha = false) {
  const app = express();
  falhaLeituraPermissoes = falha;
  permissoesPorUsuario = new Map([[Number(usuario.id), permissoes || []]]);
  app.get('/protegido', middleware, (_req, res) => res.json({ ok: true }));
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  try {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/protegido`,
      { headers: { Authorization: `Bearer ${token(usuario)}` } }
    );
    const data = await response.json();
    return { status: response.status, data };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function executarRotaSessao(usuario, permissoes, opcoes = {}) {
  const app = express();
  falhaLeituraPermissoes = !!opcoes.falha;
  usuariosPorId = usuario ? new Map([[Number(usuario.id), usuario]]) : new Map();
  permissoesPorUsuario = new Map(usuario ? [[Number(usuario.id), permissoes || []]] : []);
  app.use('/api/auth', authRouter);
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  try {
    const headers = opcoes.token === false
      ? {}
      : { Authorization: `Bearer ${opcoes.rawToken || token(opcoes.jwtUser || usuario || { id: 1 })}` };
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/auth/sessao`, { headers });
    return { status: response.status, data: await response.json() };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function armazenamentoInicial(valores = {}) {
  const dados = new Map(Object.entries(valores));
  return {
    getItem: (chave) => dados.has(chave) ? dados.get(chave) : null,
    setItem: (chave, valor) => dados.set(chave, String(valor)),
    removeItem: (chave) => dados.delete(chave),
    dados
  };
}

describe('USUÁRIOS-02B — permissões individuais de pedidos, mesas e cozinha', () => {
  it('persiste e recupera todas as novas permissões sem concessão automática', async () => {
    const db = await new Promise((resolve, reject) => {
      const connection = new sqlite3.Database(':memory:', (error) =>
        error ? reject(error) : resolve(connection)
      );
    });
    await new Promise((resolve, reject) => {
      db.exec(`CREATE TABLE usuario_permissoes (
        usuario_id INTEGER NOT NULL,
        permissao TEXT NOT NULL,
        permitido INTEGER NOT NULL DEFAULT 1,
        UNIQUE(usuario_id, permissao)
      )`, (error) => (error ? reject(error) : resolve()));
    });
    const novas = [
      'pedidos_visualizar','mesas_acessar','pedidos_enviar_cozinha',
      'cozinha_visualizar','cozinha_iniciar_preparacao','cozinha_marcar_pronto',
      'cozinha_confirmar_retirada','pedidos_criar','pedidos_editar','pedidos_cancelar',
      'mesas_abrir_atendimento','mesas_encerrar_atendimento','mesas_transferir_atendimento',
      'mesas_administrar','cozinha_voltar_aguardando','cozinha_concluir_preparacao',
      'cozinha_cancelar_item','cozinha_cancelar_rodada','cozinha_gerenciar_turno',
      'cozinha_gerenciar_configuracoes','cozinha_gerenciar_estrutura','cozinha_gerenciar_impressao'
    ];
    const salvas = await salvarPermissoes(db, 51, novas, PERMISSOES_DISPONIVEIS);
    assert.deepEqual(salvas.sort(), novas.sort());
    assert.deepEqual((await listarPermissoes(db, 51)).sort(), novas.sort());
    await new Promise((resolve, reject) => db.close((error) => (error ? reject(error) : resolve())));
  });

  it('cadastra exatamente as sete novas permissões efetivas e não substitui vendas', () => {
    const fonteCatalogo = fs.readFileSync(
      path.join(raiz, 'backend/services/usuarios/catalogoPermissoesUsuarios.js'),
      'utf8'
    );
    const ids = [
      'pedidos_visualizar',
      'mesas_acessar',
      'pedidos_enviar_cozinha',
      'cozinha_visualizar',
      'cozinha_iniciar_preparacao',
      'cozinha_marcar_pronto',
      'cozinha_confirmar_retirada'
    ];
    for (const id of ids) {
      assert.match(fonteCatalogo, new RegExp(`\\['${id}',`));
    }
    assert.match(fonteCatalogo, /\['vendas',/);
  });

  it('protege as oito rotas prioritárias com a permissão correspondente', () => {
    const pedidos = fs.readFileSync(path.join(raiz, 'backend/rotas/pedidos.js'), 'utf8');
    const mesas = fs.readFileSync(path.join(raiz, 'backend/rotas/mesas.js'), 'utf8');
    const cozinha = fs.readFileSync(path.join(raiz, 'backend/rotas/cozinha.js'), 'utf8');

    assert.match(pedidos, /router\.get\('\/', verificarPermissaoEspecifica\('pedidos_visualizar'\)/);
    assert.match(pedidos, /router\.post\('\/:id\/preparacao\/enviar', verificarPermissaoEspecifica\('pedidos_enviar_cozinha'\)/);
    assert.match(mesas, /router\.get\('\/situacao', verificarPermissaoEspecifica\('mesas_acessar'\)/);
    assert.match(mesas, /router\.get\('\/:id\/atendimento\/pedidos', verificarQualquerPermissaoEspecifica\(/);
    assert.match(mesas, /router\.get\('\/', verificarPermissaoEspecifica\('mesas_acessar'\)/);
    assert.match(mesas, /router\.get\('\/operacoes\/abertura', verificarPermissaoEspecifica\('mesas_abrir_atendimento'\)/);
    assert.match(mesas, /router\.get\('\/operacoes\/transferencia\/destinos', verificarPermissaoEspecifica\('mesas_transferir_atendimento'\)/);
    assert.match(mesas, /router\.get\('\/operacoes\/pedido', verificarPermissaoEspecifica\('pedidos_criar'\)/);
    assert.match(mesas, /router\.get\('\/operacoes\/encerramento', verificarPermissaoEspecifica\('mesas_encerrar_atendimento'\)/);
    assert.match(cozinha, /router\.get\('\/preparacao\/painel', verificarPermissaoEspecifica\('cozinha_visualizar'\)/);
    assert.match(cozinha, /router\.post\('\/itens\/:id\/iniciar', verificarPermissaoEspecifica\('cozinha_iniciar_preparacao'\)/);
    assert.match(cozinha, /router\.post\('\/itens\/:id\/pronto', verificarPermissaoEspecifica\('cozinha_marcar_pronto'\)/);
    assert.match(cozinha, /router\.post\('\/rodadas\/:id\/retirada', verificarPermissaoEspecifica\('cozinha_confirmar_retirada'\)/);
    assert.match(cozinha, /router\.post\('\/itens\/:id\/retirada-ledger', verificarPermissaoEspecifica\('cozinha_confirmar_retirada'\)/);
  });

  it('separa consultas das mutações adicionais de pedidos, mesas e cozinha', async () => {
    const pedidos = fs.readFileSync(path.join(raiz, 'backend/rotas/pedidos.js'), 'utf8');
    const mesas = fs.readFileSync(path.join(raiz, 'backend/rotas/mesas.js'), 'utf8');
    const cozinha = fs.readFileSync(path.join(raiz, 'backend/rotas/cozinha.js'), 'utf8');

    assert.match(pedidos, /router\.post\('\/', verificarPermissaoEspecifica\('pedidos_criar'\)/);
    assert.match(pedidos, /router\.put\('\/:id', verificarPermissaoEspecifica\('pedidos_editar'\)/);
    assert.match(pedidos, /router\.post\('\/:id\/cancelar', verificarPermissaoEspecifica\('pedidos_cancelar'\)/);
    assert.match(mesas, /router\.post\('\/:id\/atendimento', verificarPermissaoEspecifica\('mesas_abrir_atendimento'\)/);
    assert.match(mesas, /router\.post\('\/:id\/atendimento\/encerrar', verificarPermissaoEspecifica\('mesas_encerrar_atendimento'\)/);
    assert.match(mesas, /router\.post\('\/:id\/atendimento\/transferir', verificarPermissaoEspecifica\('mesas_transferir_atendimento'\)/);
    assert.match(cozinha, /router\.post\('\/itens\/:id\/aguardando', verificarPermissaoEspecifica\('cozinha_voltar_aguardando'\)/);
    assert.match(cozinha, /router\.post\('\/itens\/:id\/cancelar', verificarPermissaoEspecifica\('cozinha_cancelar_item'\)/);
    assert.match(cozinha, /router\.post\('\/rodadas\/:id\/cancelar', verificarPermissaoEspecifica\('cozinha_cancelar_rodada'\)/);
    assert.match(pedidos, /router\.post\('\/:id\/preparacao\/concluir', verificarPermissaoEspecifica\('cozinha_concluir_preparacao'\)/);

    const consultaSomente = await executarMiddleware(
      verificarPermissaoEspecifica('pedidos_visualizar'),
      { id: 45, role: 'operador', perfil: 'USUARIO' },
      ['pedidos_visualizar']
    );
    assert.equal(consultaSomente.status, 200);
  });

  it('bloqueia funcionário sem permissão e libera apenas a permissão correspondente', async () => {
    const sem = await executarMiddleware(
      verificarPermissaoEspecifica('pedidos_visualizar'),
      { id: 41, role: 'operador', perfil: 'USUARIO' },
      ['mesas_acessar']
    );
    assert.equal(sem.status, 403);
    const criarNaoConsulta = await executarMiddleware(
      verificarPermissaoEspecifica('pedidos_visualizar'),
      { id: 40, role: 'operador', perfil: 'USUARIO' },
      ['pedidos_criar']
    );
    assert.equal(criarNaoConsulta.status, 403);
    const criarPermitido = await executarMiddleware(
      verificarPermissaoEspecifica('pedidos_criar'),
      { id: 39, role: 'operador', perfil: 'USUARIO' },
      ['pedidos_criar']
    );
    assert.equal(criarPermitido.status, 200);

    const comPedidos = await executarMiddleware(
      verificarPermissaoEspecifica('pedidos_visualizar'),
      { id: 42, role: 'operador', perfil: 'USUARIO' },
      ['pedidos_visualizar']
    );
    assert.equal(comPedidos.status, 200);

    const escritaSomenteLeitura = await executarMiddleware(
      verificarPermissaoEspecifica('pedidos_editar'),
      { id: 46, role: 'operador', perfil: 'USUARIO' },
      ['pedidos_visualizar']
    );
    assert.equal(escritaSomenteLeitura.status, 403);

    const escritaEspecifica = await executarMiddleware(
      verificarPermissaoEspecifica('pedidos_editar'),
      { id: 47, role: 'operador', perfil: 'USUARIO' },
      ['pedidos_editar']
    );
    assert.equal(escritaEspecifica.status, 200);

    const opMesasSemConsulta = await executarMiddleware(
      verificarQualquerPermissaoEspecifica([
        'mesas_acessar', 'mesas_abrir_atendimento', 'mesas_encerrar_atendimento',
        'mesas_transferir_atendimento', 'mesas_administrar', 'pedidos_criar'
      ]),
      { id: 49, role: 'operador', perfil: 'USUARIO' },
      ['mesas_abrir_atendimento']
    );
    assert.equal(opMesasSemConsulta.status, 200);
    const consultaGeralMesas = await executarMiddleware(
      verificarPermissaoEspecifica('mesas_acessar'),
      { id: 50, role: 'operador', perfil: 'USUARIO' },
      ['mesas_abrir_atendimento']
    );
    assert.equal(consultaGeralMesas.status, 403);
  });

  it('sessão Mobile recarrega permissões do banco e bloqueia falhas ou usuário inativo', async () => {
    const funcionario = {
      id: 61, username: 'operador-mobile', nome: 'Operador Mobile',
      role: 'operador', perfil: 'USUARIO'
    };
    const permissoes = [
      'pedidos_criar', 'pedidos_editar', 'pedidos_cancelar',
      'pedidos_enviar_cozinha', 'cozinha_confirmar_retirada',
      'mesas_abrir_atendimento', 'mesas_encerrar_atendimento',
      'mesas_transferir_atendimento', 'mesas_administrar'
    ];
    const sessao = await executarRotaSessao(funcionario, permissoes);
    assert.equal(sessao.status, 200);
    assert.deepEqual(sessao.data.usuario.permissoes, permissoes);
    for (const proibida of ['pdv', 'vendas', 'pedidos_visualizar', 'mesas_acessar']) {
      assert.equal(sessao.data.usuario.permissoes.includes(proibida), false);
    }

    const semToken = await executarRotaSessao(funcionario, permissoes, { token: false });
    assert.equal(semToken.status, 401);
    const tokenInvalido = await executarRotaSessao(funcionario, permissoes, { rawToken: 'invalid.jwt.token' });
    assert.equal(tokenInvalido.status, 403);
    const usuarioInativo = await executarRotaSessao(null, permissoes, {
      jwtUser: { id: funcionario.id }
    });
    assert.equal(usuarioInativo.status, 401);
    const falhaPermissoes = await executarRotaSessao(funcionario, permissoes, { falha: true });
    assert.equal(falhaPermissoes.status, 500);

    const admin = await executarRotaSessao(
      { id: 62, username: 'admin', role: 'operador', perfil: 'ADMIN' },
      ['pedidos_criar']
    );
    assert.equal(admin.status, 200);
    assert.deepEqual(admin.data.usuario.permissoes, PERMISSOES_DISPONIVEIS);
  });

  it('páginas mobile diretas e Contagem Física mantêm gates específicos', async () => {
    const server = fs.readFileSync(path.join(raiz, 'backend/server.js'), 'utf8');
    assert.match(server, /app\.get\(\['\/mobile-pedido',[\s\S]*?verificarQualquerPermissaoEspecifica/);
    assert.match(server, /app\.get\(\['\/mobile-mesas',[\s\S]*?verificarQualquerPermissaoEspecifica/);
    assert.match(server, /app\.get\(\['\/mobile-pdv',[\s\S]*?verificarPermissaoEspecifica\('pdv'\)/);
    assert.match(server, /app\.get\(\['\/mobile-contagem',[\s\S]*?exigirPerfilAjusteEstoque\(\)/);
    const inicioMobile = fs.readFileSync(path.join(raiz, 'frontend/mobile/mobile-inicio.js'), 'utf8');
    assert.match(inicioMobile, /temPermissaoIndividual\('pdv'\)/);
    assert.match(inicioMobile, /podeAjustarEstoqueLocal/);

    const semPdv = await executarMiddleware(
      verificarPermissaoEspecifica('pdv'),
      { id: 63, role: 'operador', perfil: 'USUARIO' },
      ['vendas']
    );
    assert.equal(semPdv.status, 403);
    const comPdv = await executarMiddleware(
      verificarPermissaoEspecifica('pdv'),
      { id: 64, role: 'operador', perfil: 'USUARIO' },
      ['pdv']
    );
    assert.equal(comPdv.status, 200);
    const semContagem = await executarMiddleware(
      exigirPerfilAjusteEstoque(),
      { id: 65, role: 'operador', perfil: 'USUARIO' },
      ['pdv', 'vendas']
    );
    assert.equal(semContagem.status, 403);
    for (const admin of [
      { id: 66, role: 'admin', perfil: 'USUARIO' },
      { id: 67, role: 'operador', perfil: 'ADMIN' },
      { id: 68, role: 'operador', perfil: 'SUPER_ADMIN' }
    ]) {
      const resultado = await executarMiddleware(exigirPerfilAjusteEstoque(), admin, []);
      assert.equal(resultado.status, 200);
    }
  });

  it('frontend substitui cache antigo por sessão verificada e limpa falhas', async () => {
    const codigo = fs.readFileSync(path.join(raiz, 'frontend/shared/js/access-control.js'), 'utf8');
    const storage = armazenamentoInicial({
      token: 'token-operador-b',
      user: JSON.stringify({ id: 10, permissoes: ['pdv'] })
    });
    const eventos = [];
    let limpezas = 0;
    const janela = {
      localStorage: storage,
      fetch: async (url, opcoes) => {
        assert.equal(url, '/api/auth/sessao');
        assert.equal(opcoes.headers.Authorization, 'Bearer token-operador-b');
        return {
          ok: true,
          json: async () => ({
            sucesso: true,
            usuario: {
              id: 11,
              role: 'operador',
              perfil: 'USUARIO',
              permissoes: ['pedidos_criar']
            }
          })
        };
      },
      CdsEmpresaContexto: { limpar() { limpezas += 1; } },
      dispatchEvent(evento) { eventos.push(evento); },
      CustomEvent: class {
        constructor(type, init) { this.type = type; this.detail = init.detail; }
      }
    };
    const contexto = { window: janela, localStorage: storage, fetch: janela.fetch, CustomEvent: janela.CustomEvent };
    vm.runInNewContext(codigo, contexto);
    const usuario = await janela.carregarSessaoVerificada();
    assert.equal(usuario.id, 11);
    assert.deepEqual(JSON.parse(storage.getItem('user')).permissoes, ['pedidos_criar']);
    assert.equal(eventos[0].type, 'cds-sessao-permissoes-recarregadas');
    assert.equal(limpezas, 0);
    assert.equal(janela.temPermissaoIndividual('pedidos_criar'), true);
    assert.equal(janela.temPermissaoIndividual('pedidos_visualizar'), false);
    assert.equal(janela.temPermissaoIndividual('pdv'), false);
    assert.equal(janela.temPermissaoIndividual('mesas_acessar'), false);

    contexto.fetch = async () => ({ ok: false, status: 403 });
    const invalida = await janela.carregarSessaoVerificada();
    assert.equal(invalida, null);
    assert.equal(storage.getItem('token'), null);
    assert.equal(storage.getItem('user'), null);
    assert.equal(limpezas, 1);

    storage.setItem('user', JSON.stringify({ id: 12, permissoes: ['pdv'] }));
    const semToken = await janela.carregarSessaoVerificada();
    assert.equal(semToken, null);
    assert.equal(storage.getItem('user'), null);

    const login = fs.readFileSync(path.join(raiz, 'frontend/shared/js/login.js'), 'utf8');
    const sucessoLogin = login.slice(login.indexOf('success: function (data)'));
    assert.ok(sucessoLogin.indexOf("localStorage.removeItem('token')") < sucessoLogin.indexOf("localStorage.setItem('token', data.token)"));
    assert.ok(sucessoLogin.indexOf("localStorage.removeItem('user')") < sucessoLogin.indexOf("localStorage.setItem('user', JSON.stringify(data.user))"));
    const mobileInicioLogout = fs.readFileSync(path.join(raiz, 'frontend/mobile/mobile-inicio.js'), 'utf8');
    assert.match(mobileInicioLogout, /removeItem\('token'\)[\s\S]*?removeItem\('user'\)/);
  });

  it('preserva bypass administrativo aprovado sem conceder outras permissões', async () => {
    const admin = await executarMiddleware(
      verificarPermissaoEspecifica('cozinha_confirmar_retirada'),
      { id: 43, role: 'admin', perfil: 'USUARIO' },
      []
    );
    assert.equal(admin.status, 200);

    const superAdmin = await executarMiddleware(
      verificarPermissaoEspecifica('cozinha_iniciar_preparacao'),
      { id: 44, role: 'operador', perfil: 'SUPER_ADMIN' },
      []
    );
    assert.equal(superAdmin.status, 200);
  });

  it('falha ao carregar permissões bloqueia a operação', async () => {
    const resultado = await executarMiddleware(
      verificarPermissaoEspecifica('pedidos_criar'),
      { id: 48, role: 'operador', perfil: 'USUARIO' },
      ['pedidos_criar'],
      true
    );
    assert.equal(resultado.status, 500);
  });

  it('Desktop e Mobile usam os mesmos identificadores individuais', () => {
    const acesso = fs.readFileSync(
      path.join(raiz, 'frontend/shared/js/access-control.js'),
      'utf8'
    );
    const mobileMesas = fs.readFileSync(
      path.join(raiz, 'frontend/mobile-mesas/mobile-mesas.js'),
      'utf8'
    );
    assert.match(acesso, /pedidos:\s*'pedidos_visualizar'/);
    assert.match(acesso, /mesas:\s*'mesas_acessar'/);
    assert.match(acesso, /'cozinha-kds':\s*'cozinha_visualizar'/);
    assert.match(mobileMesas, /temPermissaoMobile\('pedidos_enviar_cozinha'\)/);
  });
});

process.once('beforeExit', () => {
  if (secretAnterior == null) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = secretAnterior;
});

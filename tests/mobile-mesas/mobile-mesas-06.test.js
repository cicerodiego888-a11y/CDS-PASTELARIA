const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const express = require('express');
const jwt = require('jsonwebtoken');
const sqlite3 = require('sqlite3').verbose();

const RAIZ = path.join(__dirname, '../..');
const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');

require('../../frontend/erp/js/mesas-painel.js');
require('../../frontend/erp/js/mesas-conferencia.js');
const MobileMesas = require('../../frontend/mobile-mesas/mobile-mesas.js');

const permissoesOperacionais = new Set([
  'pedidos_criar',
  'pedidos_editar',
  'pedidos_enviar_cozinha',
  'mesas_abrir_atendimento',
  'mesas_transferir_atendimento'
]);
globalThis.temPermissaoIndividual = (permissao) => permissoesOperacionais.has(permissao);

const itens = [
  { id: 1, numero: 1, ativo: true, situacao: 'LIVRE', atendimento: null },
  { id: 2, numero: 2, ativo: true, situacao: 'OCUPADA', atendimento: { id: 9, aberto_em: '2026-01-01 10:00:00', operador_abertura_id: 3 } },
  { id: 3, numero: 3, ativo: true, situacao: 'FECHAMENTO', atendimento: { id: 10, aberto_em: '2026-01-01 10:00:00', operador_abertura_id: 3 } }
];

test('MESAS-06 acesso pelo menu e rota mobile', () => {
  assert.match(ler('frontend/mobile/index.html'), /href="\/mobile-mesas\/"/);
  assert.match(ler('backend/server.js'), /'\/mobile-mesas'/);
  assert.ok(fs.existsSync(path.join(RAIZ, 'frontend/mobile-mesas/index.html')));
  assert.match(ler('frontend/shared/js/pdv-acesso-oficial.js'), /'\/mobile-mesas'/);
});

test('MESAS-06 lista: cartões com número, estado e área de toque', () => {
  permissoesOperacionais.add('mesas_acessar');
  const html = MobileMesas.htmlLista({ itens, aviso: '', sucesso: '' }, {});
  permissoesOperacionais.delete('mesas_acessar');
  assert.equal((html.match(/data-acao="abrir-mesa"/g) || []).length, 3);
  assert.match(html, /Livre/);
  assert.match(html, /Ocupada/);
  assert.match(html, /echamento/);
  assert.match(html, /Permanência/);
});

test('MESAS-06 lista vazia aguarda conexão em vez de afirmar ausência de mesas', () => {
  permissoesOperacionais.add('mesas_acessar');
  const html = MobileMesas.htmlLista({ itens: [] }, { rede: true });
  permissoesOperacionais.delete('mesas_acessar');
  assert.match(html, /Aguardando a conexão/);
});

test('R5 Mobile sem mesas_acessar apresenta apenas os fluxos autorizados', () => {
  const estado = {
    aviso: '',
    sucesso: '',
    mesasAbertura: [{ id: 21, numero: 4 }],
    numeroPedido: '',
    numeroOrigem: '',
    destinoId: '',
    transferencia: null,
    numeroEncerramento: '',
    encerramento: null
  };
  const abrir = MobileMesas.htmlOperacoesRestritas(estado, { abrir: true });
  assert.match(abrir, /Mesa 04/);
  assert.match(abrir, /data-acao="operacional-abrir"/);
  assert.doesNotMatch(abrir, /mm-contadores|Ocupada|FECHAMENTO|Transferir atendimento|Lançar pedido/);

  const pedido = MobileMesas.htmlOperacoesRestritas(estado, { pedido: true });
  assert.match(pedido, /Lançar pedido/);
  assert.doesNotMatch(pedido, /data-acao="operacional-abrir"|mm-contadores|Ocupada/);
  assert.match(ler('frontend/mobile-mesas/mobile-mesas.js'), /if \(!temPermissaoMobile\('mesas_acessar'\)\)\s*\{\s*return iniciarOperacoesRestritas/);
});

test('MESAS-06 detalhe: livre abre atendimento; ocupada lança e consulta; fechamento é leitura', () => {
  assert.equal(permissoesOperacionais.has('mesas_acessar'), false);
  const livre = MobileMesas.htmlDetalhe({ itens, mesaSelecionadaId: 1, detalhe: null, pedidos: [] }, {});
  assert.match(livre, /data-acao="abrir"/);
  assert.doesNotMatch(livre, /data-acao="lancar"/);

  const ocupada = MobileMesas.htmlDetalhe({
    itens, mesaSelecionadaId: 2, detalhe: { situacao: 'OCUPADA', numero: 2, atendimento: itens[1].atendimento },
    pedidos: [{ id: 5, codigo: 'PED-5', status: 'PEDIDO', preparacao: { estado: 'NAO_ENVIADO' } }]
  }, {});
  assert.match(ocupada, /data-acao="lancar"/);
  assert.match(ocupada, /data-acao="pedido"/);
  assert.match(ocupada, /PED-5/);

  const fech = MobileMesas.htmlDetalhe({
    itens, mesaSelecionadaId: 3, detalhe: { situacao: 'FECHAMENTO', numero: 3, atendimento: itens[2].atendimento },
    pedidos: [{ id: 6, codigo: 'PED-6', status: 'PEDIDO', preparacao: { estado: 'NAO_ENVIADO' } }]
  }, {});
  assert.doesNotMatch(fech, /data-acao="lancar"/);
  assert.doesNotMatch(fech, /data-acao="pedido"/);
  assert.match(fech, /somente leitura/);
});

test('MESAS-06 detalhe esconde cada operação que não está autorizada', () => {
  permissoesOperacionais.delete('mesas_abrir_atendimento');
  const livre = MobileMesas.htmlDetalhe({ itens, mesaSelecionadaId: 1, detalhe: null, pedidos: [] }, {});
  assert.doesNotMatch(livre, /data-acao="abrir"/);
  permissoesOperacionais.add('mesas_abrir_atendimento');
  permissoesOperacionais.delete('pedidos_criar');
  permissoesOperacionais.delete('mesas_transferir_atendimento');
  const ocupada = MobileMesas.htmlDetalhe({
    itens, mesaSelecionadaId: 2, detalhe: { situacao: 'OCUPADA', numero: 2, atendimento: itens[1].atendimento },
    pedidos: []
  }, {});
  assert.doesNotMatch(ocupada, /data-acao="lancar"/);
  assert.doesNotMatch(ocupada, /data-acao="transferir"/);
  permissoesOperacionais.add('pedidos_criar');
  permissoesOperacionais.add('mesas_transferir_atendimento');
});

test('MESAS-06 rede: falha não confirma a operação e se recupera sozinha', async () => {
  const mudancas = [];
  let falha = true;
  const global = {
    location: { origin: 'http://x' },
    fetch: async () => {
      if (falha) throw new TypeError('Failed to fetch');
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
  };
  const rede = MobileMesas.criarRede(global, (offline) => mudancas.push(offline));
  await assert.rejects(rede.requisitar('POST', '/mesas/1/atendimento', {}, 'k1'), (e) => e.rede === true && e.message === MobileMesas.MSG_REDE);
  assert.equal(rede.estado.offline, true);
  assert.match(MobileMesas.MSG_REDE, /não foi confirmada/);
  falha = false;
  await rede.requisitar('GET', '/mesas/operacoes/abertura');
  assert.equal(rede.estado.offline, false);
  assert.deepEqual(mudancas, [true, false]);
});

test('MESAS-06 rede: 401 é sinalizado e a chave de idempotência segue no cabeçalho', async () => {
  let cabecalhos;
  const global = {
    location: { origin: 'http://x' },
    CdsEmpresaContexto: { headersJson: () => ({ Authorization: 'Bearer t', 'X-Empresa-Id': '1' }) },
    fetch: async (_u, opcoes) => { cabecalhos = opcoes.headers; return { ok: false, status: 401, json: async () => ({ mensagem: 'Sessão expirada.' }) }; }
  };
  const rede = MobileMesas.criarRede(global);
  await assert.rejects(rede.requisitar('POST', '/x', {}, 'chave-1'), (e) => e.autenticacao === true);
  assert.equal(cabecalhos['Idempotency-Key'], 'chave-1');
  assert.equal(cabecalhos['X-Empresa-Id'], '1');
});

test('MESAS-06 sessão inválida: 401 e 403 SESSAO_INVALIDA levam ao login; outros 403 não', async () => {
  assert.equal(MobileMesas.sessaoInvalida({ status: 401 }), true);
  assert.equal(MobileMesas.sessaoInvalida({ status: 403, code: 'SESSAO_INVALIDA' }), true);
  assert.equal(MobileMesas.sessaoInvalida({ status: 403, codigo: 'SESSAO_INVALIDA' }), true);
  assert.equal(MobileMesas.sessaoInvalida({ status: 403, code: 'RECURSO_NAO_LICENCIADO' }), false);
  assert.equal(MobileMesas.sessaoInvalida(null), false);
  const global = {
    location: { origin: 'http://x' },
    fetch: async () => ({ ok: false, status: 403, json: async () => ({ error: 'Token inválido ou expirado', code: 'SESSAO_INVALIDA' }) })
  };
  const rede = MobileMesas.criarRede(global);
  await assert.rejects(rede.requisitar('GET', '/mesas/operacoes/abertura'), (e) => e.autenticacao === true);
});

test('MESAS-06 atualização da tela: o estado vem da URL, sem criar atendimento ou pedido', () => {
  const global = { URLSearchParams, location: { search: '?mesa=4&pedido=12' } };
  assert.deepEqual(MobileMesas.parametrosDaUrl(global), { mesa: 4, pedido: 12 });
  assert.deepEqual(MobileMesas.parametrosDaUrl({ URLSearchParams, location: { search: '?mesa=abc' } }), { mesa: null, pedido: null });
  assert.match(ler('frontend/mobile-mesas/mobile-mesas.js'), /replaceState/);
});

test('MESAS-06 o cliente nunca envia empresa, operador ou atendimento como autoridade', () => {
  for (const rel of ['frontend/mobile-mesas/mobile-mesas.js', 'frontend/mobile-pedido/mobile-pedido.js']) {
    const fonte = ler(rel);
    assert.doesNotMatch(fonte, /(^|[{,]\s*)mesa_atendimento_id\s*:/m, rel);
    assert.doesNotMatch(fonte, /\boperador_id\s*:/, rel);
    assert.doesNotMatch(fonte, /\bempresa_id\s*:/, rel);
  }
  assert.match(ler('frontend/mobile-pedido/mobile-pedido.js'), /mesa_id: estado\.mesaId \? Number\(estado\.mesaId\) : null/);
});

test('MESAS-06 mobile-pedido em modo mesa: valida atendimento, bloqueia e guarda rascunho separado', () => {
  const mp = ler('frontend/mobile-pedido/mobile-pedido.js');
  assert.match(mp, /mesaBloqueada/);
  assert.match(mp, /ATENDIMENTO_EM_FECHAMENTO/);
  assert.match(mp, /ATENDIMENTO_NAO_ABERTO/);
  assert.match(mp, /consultarMesa/);
  assert.match(ler('frontend/shared/js/cds-mobile-operacao.js'), /':mesa:'/);
});

test('MESAS-06 o shell reutiliza o controlador e a conferência do desktop sem duplicar APIs', () => {
  const fonte = ler('frontend/mobile-mesas/mobile-mesas.js');
  assert.match(fonte, /criarControlador/);
  assert.match(fonte, /criarConferencia/);
  assert.doesNotMatch(fonte, /venda-consolidada/);
  const html = ler('frontend/mobile-mesas/index.html');
  assert.match(html, /mesas-painel\.js/);
  assert.match(html, /mesas-conferencia\.js/);
  assert.match(html, /viewport-fit=cover/);
  const css = ler('frontend/mobile-mesas/mobile-mesas.css');
  assert.match(css, /safe-area-inset/);
  assert.match(css, /overflow-x:\s*hidden/);
});

test('R5 APIs de consulta exigem acesso ou devolvem somente dados da operação', async () => {
  const raiz = path.resolve(__dirname, '../..');
  const databasePath = path.join(raiz, 'backend/database.js');
  const authPath = path.join(raiz, 'backend/middleware/auth.js');
  const mesasPath = path.join(raiz, 'backend/rotas/mesas.js');
  const licencaPath = path.join(raiz, 'backend/middleware/validarRecursoImplantacao.js');
  const empresaContextoPath = path.join(raiz, 'backend/services/fiscalNaoFiscal/empresaContexto.js');
  const servicePaths = [
    databasePath,
    authPath,
    mesasPath,
    licencaPath,
    empresaContextoPath,
    path.join(raiz, 'backend/services/pedido/MesaService.js'),
    path.join(raiz, 'backend/services/pedido/MesaAtendimentoService.js'),
    path.join(raiz, 'backend/services/pedido/PedidoPreparacaoService.js')
  ];
  const cacheAnterior = new Map(servicePaths.map((arquivo) => [arquivo, require.cache[arquivo]]));
  const segredoAnterior = process.env.JWT_SECRET;
  const db = new sqlite3.Database(':memory:');
  const dbModule = new Module(databasePath);
  let falharPermissoes = false;
  let server;
  const run = (sql, params = []) => new Promise((resolve, reject) => {
    db.run(sql, params, function callback(err) {
      if (err) reject(err);
      else resolve(this);
    });
  });
  const originalAll = db.all.bind(db);
  db.all = function all(sql, params, callback) {
    if (falharPermissoes && /usuario_permissoes/.test(sql)) {
      callback(new Error('falha simulada ao consultar permissões'));
      return this;
    }
    return originalAll(sql, params, callback);
  };
  const originalLoad = Module._load;
  process.env.JWT_SECRET = 'mobile-mesas-r5-api-test-secret';
  dbModule.filename = databasePath;
  dbModule.loaded = true;
  dbModule.exports = db;
  require.cache[databasePath] = dbModule;

  try {
    await require('../../backend/utils/mesasSchema').garantirSchemaMesas(db);
    await run('CREATE TABLE clientes (id INTEGER PRIMARY KEY, nome TEXT)');
    await run(`CREATE TABLE usuario_permissoes (
      usuario_id INTEGER NOT NULL,
      permissao TEXT NOT NULL,
      permitido INTEGER NOT NULL DEFAULT 1
    )`);
    const auth = require('../../backend/middleware/auth');
    Module._load = function load(request, parent, isMain) {
      let resolvido;
      try { resolvido = Module._resolveFilename(request, parent, isMain); } catch (_err) {}
      if (resolvido === licencaPath) {
        return { exigirRecurso: () => (_req, _res, next) => next() };
      }
      if (resolvido === empresaContextoPath) {
        return {
          criarMiddlewareContextoEmpresa: () => (req, res, next) => {
            auth.verificarToken(req, res, () => {
              const empresaId = Number(req.get('X-Empresa-Id'));
              if (!empresaId || empresaId !== 1) {
                return res.status(403).json({ error: 'Empresa não autorizada.' });
              }
              req.empresaId = empresaId;
              next();
            });
          }
        };
      }
      return originalLoad.apply(this, arguments);
    };
    const router = require('../../backend/rotas/mesas');
    Module._load = originalLoad;

    const MesaService = require('../../backend/services/pedido/MesaService');
    const Atendimento = require('../../backend/services/pedido/MesaAtendimentoService');
    const mesaLivre = await MesaService.criar(1, { numero: 1 });
    const mesaOcupada = await MesaService.criar(1, { numero: 2 });
    const mesaInativa = await MesaService.criar(1, { numero: 3 });
    await MesaService.atualizar(1, mesaInativa.mesa.id, { ativo: false });
    const mesaOutraEmpresa = await MesaService.criar(2, { numero: 1 });
    await Atendimento.abrir(1, mesaOcupada.mesa.id, { operadorId: 20 });

    const app = express();
    app.use(express.json());
    app.use('/api/mesas', router);
    server = await new Promise((resolve) => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    const requisitar = async (usuarioId, permissoes, rota, empresaId = 1) => {
      await run('DELETE FROM usuario_permissoes WHERE usuario_id = ?', [usuarioId]);
      for (const permissao of permissoes) {
        await run('INSERT INTO usuario_permissoes (usuario_id, permissao, permitido) VALUES (?, ?, 1)', [usuarioId, permissao]);
      }
      const accessToken = jwt.sign(
        { id: usuarioId, role: 'operador', perfil: 'USUARIO' },
        process.env.JWT_SECRET
      );
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/mesas${rota}`, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'X-Empresa-Id': String(empresaId)
        }
      });
      return { status: response.status, data: await response.json() };
    };

    assert.equal((await requisitar(10, ['mesas_abrir_atendimento'], '/situacao')).status, 403);
    assert.equal((await requisitar(11, ['pedidos_criar'], '/situacao')).status, 403);
    assert.equal((await requisitar(15, ['mesas_administrar'], '/situacao')).status, 403);
    assert.equal((await requisitar(11, ['pedidos_criar'], '/')).status, 403);
    const geral = await requisitar(12, ['mesas_acessar'], '/situacao');
    assert.equal(geral.status, 200);
    assert.equal(geral.data.itens.length, 3);
    assert.equal(geral.data.itens.some((mesa) => mesa.id === mesaOutraEmpresa.mesa.id), false);
    assert.equal((await requisitar(12, ['mesas_acessar'], '/')).status, 200);
    assert.equal((await requisitar(12, ['mesas_acessar'], `/${mesaOcupada.mesa.id}/atendimento`)).status, 200);

    const aberturas = await requisitar(10, ['mesas_abrir_atendimento'], '/operacoes/abertura');
    assert.equal(aberturas.status, 200);
    assert.deepEqual(aberturas.data.itens, [{ id: mesaLivre.mesa.id, numero: 1 }]);
    assert.deepEqual(Object.keys(aberturas.data.itens[0]).sort(), ['id', 'numero']);
    assert.equal((await requisitar(11, ['pedidos_criar'], '/operacoes/abertura')).status, 403);

    const destinos = await requisitar(
      13,
      ['mesas_transferir_atendimento'],
      '/operacoes/transferencia/destinos?numero=2'
    );
    assert.equal(destinos.status, 200);
    assert.deepEqual(destinos.data.mesa_origem, { id: mesaOcupada.mesa.id, numero: 2 });
    assert.deepEqual(destinos.data.destinos, [{ id: mesaLivre.mesa.id, numero: 1 }]);
    assert.equal((await requisitar(10, ['mesas_abrir_atendimento'], '/operacoes/transferencia/destinos?numero=2')).status, 403);
    assert.equal((await requisitar(13, ['mesas_transferir_atendimento'], '/operacoes/transferencia/destinos?numero=1', 2)).status, 403);

    const pedido = await requisitar(11, ['pedidos_criar'], '/operacoes/pedido?numero=2');
    assert.equal(pedido.status, 200);
    assert.deepEqual(pedido.data, {
      success: true,
      id: mesaOcupada.mesa.id,
      numero: 2,
      situacao: 'OCUPADA',
      atendimento: { id: pedido.data.atendimento.id, estado: 'OCUPADA' }
    });
    assert.equal(Object.keys(pedido.data).includes('empresa_id'), false);
    assert.equal((await requisitar(10, ['mesas_abrir_atendimento'], '/operacoes/pedido?numero=2')).status, 403);

    const encerramento = await requisitar(14, ['mesas_encerrar_atendimento'], '/operacoes/encerramento?numero=2');
    assert.equal(encerramento.status, 200);
    assert.deepEqual(Object.keys(encerramento.data).sort(), ['atendimento', 'ativo', 'id', 'numero', 'situacao', 'success']);
    assert.deepEqual(Object.keys(encerramento.data.atendimento).sort(), ['estado', 'id']);
    assert.equal((await requisitar(10, ['mesas_abrir_atendimento'], '/operacoes/encerramento?numero=2')).status, 403);

    assert.equal((await requisitar(10, ['mesas_abrir_atendimento'], `/${mesaOcupada.mesa.id}/atendimento`)).status, 403);
    assert.equal((await requisitar(10, ['mesas_abrir_atendimento'], `/${mesaOcupada.mesa.id}/atendimento/pedidos`)).status, 403);
    assert.equal((await requisitar(11, ['pedidos_criar'], `/${mesaOcupada.mesa.id}/atendimento/pedidos`)).status, 403);
    falharPermissoes = true;
    assert.equal((await requisitar(10, ['mesas_abrir_atendimento'], '/situacao')).status, 500);
  } finally {
    Module._load = originalLoad;
    for (const arquivo of servicePaths) {
      if (cacheAnterior.get(arquivo)) require.cache[arquivo] = cacheAnterior.get(arquivo);
      else delete require.cache[arquivo];
    }
    if (segredoAnterior == null) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = segredoAnterior;
    if (server) await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => db.close(resolve));
  }
});

'use strict';

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const {
  renderLinhaUsuario,
  opcoesPerfilUsuario,
  opcoesRoleUsuario,
  carregarPermissoesPorEmpresa,
  salvarPermissoesPorEmpresa,
  estadoPermissaoEmpresa,
  renderBlocoPermissoesEmpresa
} = require('../../frontend/erp/js/usuarios');

global.API_URL = 'http://erp.test/api';
global.localStorage = { getItem: () => 'isolated-test-token' };
global.podeGerenciarUsuariosSistema = () => true;
global.obterUsuarioLogado = () => ({ username: 'admin' });

function response(status, data) {
  return {
    status,
    ok: status >= 200 && status < 300,
    async json() {
      if (data instanceof Error) throw data;
      return data;
    }
  };
}

describe('USUÁRIOS-01-R1 — interface e permissões empresariais', () => {
  it('escapa nomes hostis e usa ações delegadas com ID numérico, sem serializar o usuário em onclick', () => {
    const nome = `O'Connor "duplo" <img src=x onerror="alert(1)"> & </script><script>alert('x')</script>`;
    const html = renderLinhaUsuario({
      id: 42,
      username: 'usuario" onclick="alert(1)',
      nome,
      perfil: 'SUPORTE',
      permissoes: []
    });

    assert.match(html, /O&#39;Connor &quot;duplo&quot; &lt;img/);
    assert.match(html, /&lt;\/script&gt;&lt;script&gt;alert\(&#39;x&#39;\)&lt;\/script&gt;/);
    assert.doesNotMatch(html, /<(?:img|script)|<(?:button|td)[^>]*onclick=/i);
    assert.match(html, /data-user-action="edit" data-user-id="42"/);
    assert.match(html, /SUPORTE/);
  });

  it('preserva perfis e roles auxiliares existentes sem oferecer outros perfis auxiliares', () => {
    const perfis = opcoesPerfilUsuario({ perfil: 'GERENTE' });
    const roles = opcoesRoleUsuario({ role: 'gerente' });
    assert.match(perfis, /value="GERENTE" selected/);
    assert.doesNotMatch(perfis, /value="SUPORTE"/);
    assert.match(roles, /value="gerente" selected/);
  });

  it('rejeita leitura empresarial com HTTP falho ou conteúdo incompleto', async () => {
    await assert.rejects(
      carregarPermissoesPorEmpresa(15, [1, 2], async (_url, options) => {
        assert.match(options.headers.Authorization, /^Bearer /);
        return _url.includes('/2/')
          ? response(503, { error: 'Leitura negada.' })
          : response(200, { permissoes: { vendas: 1 } });
      }),
      /Leitura negada/
    );
    await assert.rejects(
      carregarPermissoesPorEmpresa(15, [1], async () => response(200, {})),
      /Resposta incompleta/
    );
  });

  it('distingue HERDAR, PERMITIR e NEGAR sem tornar permissões não integradas editáveis', () => {
    assert.equal(estadoPermissaoEmpresa({}, 'vendas'), 'HERDAR');
    assert.equal(estadoPermissaoEmpresa({ vendas: 1 }, 'vendas'), 'PERMITIR');
    assert.equal(estadoPermissaoEmpresa({ vendas: 0 }, 'vendas'), 'NEGAR');

    const html = renderBlocoPermissoesEmpresa({
      permissoes: [
        { id: 'vendas', nome: 'Vendas', descricao: 'Operar vendas.', estado_integracao: 'efetiva', selecionavel: true },
        { id: 'nfe_emitir', nome: 'Emitir NF-e', descricao: 'Preparada.', estado_integracao: 'preparada', selecionavel: true }
      ]
    }, 2, { vendas: 0, nfe_emitir: 1 });
    assert.match(html, /value="HERDAR"[^>]*>Herdar permissão global/);
    assert.match(html, /value="NEGAR" selected/);
    assert.match(html, /data-permissao="vendas"/);
    assert.match(html, /Estado empresarial não aplicado/);
    assert.doesNotMatch(html, /data-permissao="nfe_emitir"/);
  });

  it('grava um lote de estados por empresa e propaga a falha real', async () => {
    let chamadas = 0;
    await assert.rejects(
      salvarPermissoesPorEmpresa(15, [
        {
          empresaId: 1,
          permissoes: [
            { permissao: 'vendas', estado: 'HERDAR' },
            { permissao: 'pdv', estado: 'NEGAR' }
          ]
        }
      ], async (url) => {
        chamadas += 1;
        assert.equal(url, 'http://erp.test/api/auth/usuarios/15/empresas/permissoes');
        assert.match(url, /\/empresas\/permissoes$/);
        return response(503, { error: 'Gravação bloqueada.' });
      }),
      /Gravação bloqueada/
    );
    assert.equal(chamadas, 1);
  });

  it('rejeita lote incompleto ou com estado inválido antes de enviar', async () => {
    let chamadas = 0;
    await assert.rejects(
      salvarPermissoesPorEmpresa(15, [{
        empresaId: 1,
        permissoes: [{ permissao: 'vendas', estado: 'ALLOW' }]
      }], async () => {
        chamadas += 1;
        return response(200, {});
      }),
      /estado.*inválido/i
    );
    assert.equal(chamadas, 0);
  });
});

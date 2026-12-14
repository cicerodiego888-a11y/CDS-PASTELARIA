'use strict';

/**
 * PDV MULTIEMPRESA — seleção manual da empresa da venda.
 * Cobre: seleção manual no motor de capacidade, trava de divergência
 * preview/finalização e autorização formal no backend.
 * Mocks puros — sem banco real, sem venda, sem fiscal.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  selecionarEmpresaManual,
  CODIGOS_BLOQUEIO
} = require('../../backend/motores/muv/capacidade/selecionarEmpresaCapacidade');
const {
  resolverSelecaoManualEmpresa,
  exigirAutorizacaoEmpresaManual
} = require('../../backend/services/vendas/SelecaoEmpresaVendaPdvService');

const MATRIZ = 1;
const FILIAL = 2;

function rowEmpresa(id, extra = {}) {
  return {
    empresaId: id,
    elegivel: true,
    atendeIntegralmente: true,
    gargalos: [],
    motivosInelegibilidade: [],
    ...extra
  };
}

test('motor manual: escolhe a empresa indicada mesmo não sendo a matriz', () => {
  const r = selecionarEmpresaManual({
    empresaId: FILIAL,
    porEmpresa: [rowEmpresa(MATRIZ), rowEmpresa(FILIAL)]
  });
  assert.equal(r.selecionada.empresaId, FILIAL);
  assert.equal(r.selecionada.justificativa, 'SELECAO_MANUAL_OPERADOR');
  assert.equal(r.bloqueio, null);
});

test('motor manual: empresa sem capacidade bloqueia SEM fallback silencioso', () => {
  const r = selecionarEmpresaManual({
    empresaId: FILIAL,
    porEmpresa: [
      rowEmpresa(MATRIZ),
      rowEmpresa(FILIAL, {
        atendeIntegralmente: false,
        gargalos: [{ codigo: 'SEM_ESTOQUE', mensagem: 'sem estoque' }]
      })
    ]
  });
  assert.equal(r.selecionada, null);
  assert.equal(r.bloqueio.codigo, CODIGOS_BLOQUEIO.EMPRESA_SEM_CAPACIDADE);
  assert.equal(r.bloqueio.empresa_id, FILIAL);
  assert.equal(r.bloqueio.gargalos.length, 1);
});

test('motor manual: empresa inelegível bloqueia com código próprio', () => {
  const r = selecionarEmpresaManual({
    empresaId: FILIAL,
    porEmpresa: [
      rowEmpresa(MATRIZ),
      rowEmpresa(FILIAL, { elegivel: false, motivosInelegibilidade: ['SEM_VINCULO'] })
    ]
  });
  assert.equal(r.bloqueio.codigo, CODIGOS_BLOQUEIO.EMPRESA_NAO_ELEGIVEL);
});

test('motor manual: empresa fora da lista de avaliadas bloqueia como não autorizada', () => {
  const r = selecionarEmpresaManual({
    empresaId: 99,
    porEmpresa: [rowEmpresa(MATRIZ)]
  });
  assert.equal(r.bloqueio.codigo, CODIGOS_BLOQUEIO.EMPRESA_NAO_AUTORIZADA);
});

test('resolverSelecaoManualEmpresa: empresa_venda_id e selecao_empresa_id iguais ok', () => {
  const r = resolverSelecaoManualEmpresa({ empresa_venda_id: 2, selecao_empresa_id: 2 });
  assert.equal(r.bloqueio, null);
  assert.equal(r.manualId, 2);
});

test('resolverSelecaoManualEmpresa: divergência preview x finalização bloqueia', () => {
  const r = resolverSelecaoManualEmpresa({ empresa_venda_id: 3, selecao_empresa_id: 2 });
  assert.equal(r.bloqueio.codigo, 'EMPRESA_SELECAO_DIVERGENTE');
  assert.equal(r.bloqueio.statusCode, 409);
});

test('resolverSelecaoManualEmpresa: valor inválido bloqueia', () => {
  const r = resolverSelecaoManualEmpresa({ empresa_venda_id: 'abc' });
  assert.equal(r.bloqueio.codigo, 'SELECAO_EMPRESA_INVALIDA');
});

test('exigirAutorizacaoEmpresaManual: nega empresa fora do vínculo do operador', async () => {
  const UsuarioEmpresaServiceFake = {
    async exigirEmpresaAutorizada(sujeito, empresaId) {
      if (Number(empresaId) !== 2) {
        const err = new Error('Operador sem empresa autorizada.');
        err.code = 'EMPRESA_NAO_AUTORIZADA';
        err.status = 403;
        throw err;
      }
      return { empresa_id: 2 };
    }
  };
  const negada = await exigirAutorizacaoEmpresaManual(
    { id: 7 }, 7, 99, { UsuarioEmpresaService: UsuarioEmpresaServiceFake }
  );
  assert.equal(negada.codigo, 'EMPRESA_NAO_AUTORIZADA');
  assert.equal(negada.statusCode, 403);
  const ok = await exigirAutorizacaoEmpresaManual(
    { id: 7 }, 7, 2, { UsuarioEmpresaService: UsuarioEmpresaServiceFake }
  );
  assert.equal(ok, null);
});

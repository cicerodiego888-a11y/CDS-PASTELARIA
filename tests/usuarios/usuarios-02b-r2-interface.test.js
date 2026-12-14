'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');
const vm = require('node:vm');

const raiz = path.resolve(__dirname, '../..');

function loadAccessControl() {
  const source = fs.readFileSync(
    path.join(raiz, 'frontend/shared/js/access-control.js'),
    'utf8'
  );
  const sandbox = {
    localStorage: {
      _values: {},
      getItem(key) { return this._values[key] ?? null; },
      setItem(key, value) { this._values[key] = String(value); },
      removeItem(key) { delete this._values[key]; }
    },
    window: {},
    document: {},
    URLSearchParams,
    console
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return sandbox;
}

describe('USUÁRIOS-02B-R2 — sincronização Desktop/Mobile', () => {
  it('oculta criação, edição e cancelamento por permissões específicas', () => {
    const pedidos = fs.readFileSync(
      path.join(raiz, 'frontend/erp/js/pedidos.js'),
      'utf8'
    );
    assert.match(pedidos, /pedidos_criar/);
    assert.match(pedidos, /pedidos_editar/);
    assert.match(pedidos, /pedidos_cancelar/);
    const mesasConferencia = fs.readFileSync(
      path.join(raiz, 'frontend/erp/js/mesas-conferencia.js'),
      'utf8'
    );
    assert.match(mesasConferencia, /pedidos_enviar_cozinha/);
  });

  it('Mobile Pedido usa criação e edição específicas', () => {
    const mobile = fs.readFileSync(
      path.join(raiz, 'frontend/mobile-pedido/mobile-pedido.js'),
      'utf8'
    );
    assert.match(mobile, /pedidos_criar/);
    assert.match(mobile, /pedidos_editar/);
  });

  it('Mesas Desktop e Mobile usam cada operação específica', () => {
    const desktop = fs.readFileSync(
      path.join(raiz, 'frontend/erp/js/mesas-painel.js'),
      'utf8'
    );
    const mobile = fs.readFileSync(
      path.join(raiz, 'frontend/mobile-mesas/mobile-mesas.js'),
      'utf8'
    );
    const pedidos = fs.readFileSync(
      path.join(raiz, 'frontend/erp/js/pedidos.js'),
      'utf8'
    );
    for (const permission of [
      'mesas_acessar',
      'mesas_abrir_atendimento',
      'mesas_encerrar_atendimento',
      'mesas_transferir_atendimento',
      'mesas_administrar'
    ]) {
      assert.ok(desktop.includes(permission) || mobile.includes(permission) || pedidos.includes(permission), permission);
    }
  });

  it('Cozinha Desktop separa iniciar, pronto, aguardando, cancelar, retirada e rodada', () => {
    const cozinha = fs.readFileSync(
      path.join(raiz, 'frontend/erp/js/cozinha-kds.js'),
      'utf8'
    );
    const shared = fs.readFileSync(
      path.join(raiz, 'frontend/shared/js/access-control.js'),
      'utf8'
    );
    for (const permission of [
      'cozinha_visualizar',
      'cozinha_iniciar_preparacao',
      'cozinha_voltar_aguardando',
      'cozinha_marcar_pronto',
      'cozinha_confirmar_retirada',
      'cozinha_cancelar_item',
      'cozinha_cancelar_rodada',
      'cozinha_concluir_preparacao'
    ]) {
      assert.ok(cozinha.includes(permission) || shared.includes(permission), permission);
    }
  });

  it('Unidades, roteamento, canais e turnos usam permissões administrativas específicas', () => {
    const units = fs.readFileSync(
      path.join(raiz, 'frontend/erp/js/cozinha-unidades.js'),
      'utf8'
    );
    const routing = fs.readFileSync(
      path.join(raiz, 'frontend/erp/js/cozinha-roteamento.js'),
      'utf8'
    );
    const kds = fs.readFileSync(
      path.join(raiz, 'frontend/erp/js/cozinha-kds.js'),
      'utf8'
    );
    const gerencial = fs.readFileSync(
      path.join(raiz, 'frontend/erp/js/cozinha-gerencial.js'),
      'utf8'
    );

    assert.match(units, /cozinha_gerenciar_estrutura/);
    assert.match(routing, /cozinha_gerenciar_estrutura/);
    assert.match(kds, /cozinha_gerenciar_turno/);
    assert.match(kds, /cozinha_gerenciar_estrutura/);
    assert.match(gerencial, /cozinha_gerenciar_turno/);
  });

  it('mecanismo compartilhado admite somente permissões individuais sem perfil automático', () => {
    const sandbox = loadAccessControl();
    sandbox.localStorage.setItem('user', JSON.stringify({
      role: 'operador',
      perfil: 'USUARIO',
      permissoes: ['pedidos_visualizar']
    }));
    assert.equal(sandbox.temPermissaoIndividual('pedidos_visualizar'), true);
    assert.equal(sandbox.temPermissaoIndividual('pedidos_criar'), false);
    assert.equal(sandbox.temPermissaoIndividual('pedidos_cancelar'), false);

    sandbox.localStorage.setItem('user', JSON.stringify({
      role: 'operador',
      perfil: 'USUARIO',
      permissoes: ['pedidos_criar', 'mesas_abrir_atendimento']
    }));
    assert.equal(sandbox.temPermissaoIndividual('pedidos_criar'), true);
    assert.equal(sandbox.temPermissaoIndividual('mesas_abrir_atendimento'), true);
  });

  it('administrador mantém bypass existente', () => {
    const sandbox = loadAccessControl();
    sandbox.localStorage.setItem('user', JSON.stringify({
      role: 'admin',
      perfil: 'ADMIN',
      permissoes: []
    }));
    assert.equal(sandbox.temPermissaoIndividual('pedidos_criar'), true);
    assert.equal(sandbox.temPermissaoIndividual('cozinha_cancelar_rodada'), true);
  });
});

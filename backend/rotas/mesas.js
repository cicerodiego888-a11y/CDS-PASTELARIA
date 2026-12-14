/**
 * Rotas — Mesas (cadastro por empresa). Contexto de empresa via req.empresaId.
 * Não há exclusão: mesas são desativadas para preservar o histórico dos pedidos.
 */
'use strict';

const express = require('express');
const router = express.Router();
const db = require('../database');
const { exigirRecurso } = require('../middleware/validarRecursoImplantacao');
const { criarMiddlewareContextoEmpresa } = require('../services/fiscalNaoFiscal/empresaContexto');
const { empresaIdDoReqPedido } = require('../services/pedido/empresaIdDoReqPedido');
const MesaService = require('../services/pedido/MesaService');
const MesaAtendimentoService = require('../services/pedido/MesaAtendimentoService');
const PedidoPreparacaoService = require('../services/pedido/PedidoPreparacaoService');
const { verificarPermissaoEspecifica, verificarQualquerPermissaoEspecifica } = require('../middleware/auth');

router.use(exigirRecurso('pedidos'));
router.use(criarMiddlewareContextoEmpresa(db));

function responder(res, err) {
  const status = err.statusCode || 500;
  res.status(status).json({
    success: false,
    error: err.message || 'Erro interno.',
    mensagem: err.message || 'Erro interno.',
    codigo: err.codigo || err.code || undefined
  });
}

function operadorDaSessao(req) {
  const id = Number(req.user && (req.user.id || req.user.usuario_id));
  if (!Number.isInteger(id) || id <= 0) {
    const err = new Error('Sessão sem operador.');
    err.statusCode = 401;
    err.codigo = 'SESSAO_INVALIDA';
    throw err;
  }
  return id;
}

function chaveIdempotencia(req) {
  const header = req.get('Idempotency-Key');
  const corpo = req.body && (req.body.idempotency_key || req.body.chave_idempotencia);
  const bruta = header || corpo;
  if (bruta == null || String(bruta).trim() === '') return null;
  return String(bruta).trim();
}

function operadorSeHouver(req) {
  const id = Number(req.user && (req.user.id || req.user.usuario_id));
  return Number.isInteger(id) && id > 0 ? id : null;
}

async function resolverMesaConsultada(req, empresaId) {
  const mesaId = req.query.mesa_id;
  const numero = req.query.numero;
  if ((mesaId == null || mesaId === '') === (numero == null || numero === '')) {
    const err = new Error('Informe exatamente uma mesa para a consulta operacional.');
    err.statusCode = 400;
    err.codigo = 'MESA_INVALIDA';
    throw err;
  }
  return mesaId != null && mesaId !== ''
    ? MesaService.obterDaEmpresa(empresaId, mesaId)
    : MesaService.obterPorNumero(empresaId, numero);
}

router.get('/situacao', verificarPermissaoEspecifica('mesas_acessar'), async (req, res) => {
  try {
    // PDV MULTIEMPRESA — ?escopo=estabelecimento mantém as mesas físicas
    // visíveis ao trocar a empresa; o padrão segue isolado por empresa.
    if (String(req.query.escopo || '').toLowerCase() === 'estabelecimento') {
      res.json(await MesaAtendimentoService.listarSituacaoEstabelecimento(
        empresaIdDoReqPedido(req),
        {
          operadorId: operadorSeHouver(req),
          usuario: req.user || null
        }
      ));
      return;
    }
    res.json(await MesaAtendimentoService.listarSituacao(empresaIdDoReqPedido(req), {
      operadorId: operadorSeHouver(req)
    }));
  } catch (err) {
    responder(res, err);
  }
});

router.get('/operacoes/abertura', verificarPermissaoEspecifica('mesas_abrir_atendimento'), async (req, res) => {
  try {
    res.json(await MesaAtendimentoService.listarMesasDisponiveisParaAbertura(
      empresaIdDoReqPedido(req),
      { operadorId: operadorSeHouver(req) }
    ));
  } catch (err) {
    responder(res, err);
  }
});

router.get('/operacoes/transferencia/destinos', verificarPermissaoEspecifica('mesas_transferir_atendimento'), async (req, res) => {
  try {
    const empresaId = empresaIdDoReqPedido(req);
    const origem = await resolverMesaConsultada(req, empresaId);
    res.json(await MesaAtendimentoService.listarDestinosTransferencia(empresaId, origem.id));
  } catch (err) {
    responder(res, err);
  }
});

router.get('/operacoes/pedido', verificarPermissaoEspecifica('pedidos_criar'), async (req, res) => {
  try {
    const empresaId = empresaIdDoReqPedido(req);
    const mesa = await resolverMesaConsultada(req, empresaId);
    if (!mesa.ativo) {
      const err = new Error('A mesa está desativada e não pode receber pedidos.');
      err.statusCode = 409;
      err.codigo = 'MESA_INATIVA';
      throw err;
    }
    const atendimentoId = await MesaAtendimentoService.resolverParaNovoPedido(empresaId, mesa.id);
    res.json({
      success: true,
      id: mesa.id,
      numero: mesa.numero,
      situacao: 'OCUPADA',
      atendimento: { id: atendimentoId, estado: 'OCUPADA' }
    });
  } catch (err) {
    responder(res, err);
  }
});

router.get('/operacoes/encerramento', verificarPermissaoEspecifica('mesas_encerrar_atendimento'), async (req, res) => {
  try {
    const empresaId = empresaIdDoReqPedido(req);
    const mesa = await resolverMesaConsultada(req, empresaId);
    const estado = await MesaAtendimentoService.consultarEstadoOperacional(empresaId, mesa.id);
    if (!estado.atendimento || estado.situacao !== 'OCUPADA') {
      const err = new Error(estado.situacao === 'FECHAMENTO'
        ? 'O atendimento está em fechamento.'
        : 'Não há atendimento aberto nesta mesa.');
      err.statusCode = 409;
      err.codigo = estado.situacao === 'FECHAMENTO' ? 'ATENDIMENTO_EM_FECHAMENTO' : 'ATENDIMENTO_NAO_ENCONTRADO';
      throw err;
    }
    res.json(estado);
  } catch (err) {
    responder(res, err);
  }
});

router.get('/:id/atendimento/pedidos', verificarQualquerPermissaoEspecifica([
  'mesas_acessar', 'pedidos_visualizar', 'pedidos_enviar_cozinha', 'pedidos_criar', 'pedidos_editar'
]), async (req, res) => {
  try {
    res.json(await PedidoPreparacaoService.listarPorMesa(empresaIdDoReqPedido(req), req.params.id));
  } catch (err) {
    responder(res, err);
  }
});

router.get('/:id/atendimento', verificarQualquerPermissaoEspecifica([
  'mesas_acessar', 'pedidos_enviar_cozinha', 'pedidos_criar', 'pedidos_editar'
]), async (req, res) => {
  try {
    res.json(await MesaAtendimentoService.consultarAtivo(empresaIdDoReqPedido(req), req.params.id));
  } catch (err) {
    responder(res, err);
  }
});

router.post('/:id/atendimento', verificarPermissaoEspecifica('mesas_abrir_atendimento'), async (req, res) => {
  try {
    const resultado = await MesaAtendimentoService.abrir(empresaIdDoReqPedido(req), req.params.id, {
      operadorId: operadorDaSessao(req),
      clienteId: req.body && req.body.cliente_id,
      idempotencyKey: chaveIdempotencia(req)
    });
    res.status(resultado.repetida ? 200 : 201).json(resultado);
  } catch (err) {
    responder(res, err);
  }
});

router.post('/:id/atendimento/encerrar', verificarPermissaoEspecifica('mesas_encerrar_atendimento'), async (req, res) => {
  try {
    res.json(await MesaAtendimentoService.encerrar(empresaIdDoReqPedido(req), req.params.id, {
      operadorId: operadorDaSessao(req)
    }));
  } catch (err) {
    responder(res, err);
  }
});

router.post('/:id/atendimento/transferir', verificarPermissaoEspecifica('mesas_transferir_atendimento'), async (req, res) => {
  try {
    res.json(await MesaAtendimentoService.transferir(empresaIdDoReqPedido(req), req.params.id, {
      mesaDestinoId: req.body && req.body.mesa_destino_id,
      operadorId: operadorDaSessao(req),
      idempotencyKey: chaveIdempotencia(req)
    }));
  } catch (err) {
    responder(res, err);
  }
});

router.get('/', verificarPermissaoEspecifica('mesas_acessar'), async (req, res) => {
  try {
    const somenteAtivas = ['1', 'true'].includes(String(req.query.ativas || '').toLowerCase());
    res.json(await MesaService.listar(empresaIdDoReqPedido(req), { somenteAtivas }));
  } catch (err) {
    responder(res, err);
  }
});

router.post('/', verificarPermissaoEspecifica('mesas_administrar'), async (req, res) => {
  try {
    res.status(201).json(await MesaService.criar(empresaIdDoReqPedido(req), req.body || {}));
  } catch (err) {
    responder(res, err);
  }
});

router.put('/:id', verificarPermissaoEspecifica('mesas_administrar'), async (req, res) => {
  try {
    res.json(await MesaService.atualizar(empresaIdDoReqPedido(req), req.params.id, req.body || {}));
  } catch (err) {
    responder(res, err);
  }
});

module.exports = router;

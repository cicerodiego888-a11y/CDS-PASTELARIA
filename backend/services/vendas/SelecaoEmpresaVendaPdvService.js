/**
 * PDV-SEL-01 — Integração do seletor automático de empresa ao POST /api/vendas (PDV oficial).
 * Não cria reserva; reavalia capacidade e fixa req.empresaId antes do núcleo de pagamento.
 *
 * @module services/vendas/SelecaoEmpresaVendaPdvService
 */
'use strict';

const { parseVendaFiscalFlag } = require('../distribuidorEstoqueVenda');
const { TipoSaldo } = require('../fiscalNaoFiscal/constants');
const { VendaOrigin, resolverVendaOrigin, origemExigeCaixa } = require('./VendaOrigin');
const {
  avaliarCapacidadeCarrinho,
  hashCarrinho,
  CODIGOS_BLOQUEIO
} = require('../../motores/muv/capacidade/ServicoCapacidadeCarrinhoEmpresa');
const { exigirSessaoDaEmpresa } = require('../caixa/CaixaEmpresaContextoService');

function erroSelecao(code, message, statusCode = 409, extra = {}) {
  const err = new Error(message);
  err.code = code;
  err.statusCode = statusCode;
  Object.assign(err, extra);
  return err;
}

/**
 * R08 — tipo de saldo deve ser o mesmo que a finalização consumirá.
 * Se não for inequívoco, bloqueia (não presume padrão inseguro).
 */
function resolverTipoSaldoParaCapacidade(body = {}) {
  const temVendaFiscal = body.venda_fiscal !== undefined && body.venda_fiscal !== null && body.venda_fiscal !== '';
  const temEmitir = body.emitir_fiscal !== undefined && body.emitir_fiscal !== null && body.emitir_fiscal !== '';
  if (!temVendaFiscal && !temEmitir) {
    return { tipoSaldo: null, indeterminado: true };
  }
  const priorizarFiscal = temVendaFiscal
    ? parseVendaFiscalFlag(body.venda_fiscal)
    : parseVendaFiscalFlag(body.emitir_fiscal);
  return {
    tipoSaldo: priorizarFiscal ? TipoSaldo.FISCAL : TipoSaldo.NAO_FISCAL,
    indeterminado: false,
    exigirFiscalValido: temEmitir ? parseVendaFiscalFlag(body.emitir_fiscal) === true : false
  };
}

function extrairItensCarrinho(entrada) {
  const itens = Array.isArray(entrada.itens)
    ? entrada.itens
    : (entrada.body && Array.isArray(entrada.body.itens) ? entrada.body.itens : []);
  return itens.map((i) => ({
    produtoId: Number(i.produto_id != null ? i.produto_id : i.produtoId),
    quantidade: Number(i.quantidade),
    unidade: i.unidade,
    // Campos opcionais já existentes no contrato de venda — não inventam regra nova.
    tipoSaldo: i.tipoSaldo != null ? i.tipoSaldo : i.tipo_saldo,
    tipo_saldo: i.tipo_saldo != null ? i.tipo_saldo : i.tipoSaldo,
    quantidade_fiscal: i.quantidade_fiscal != null ? i.quantidade_fiscal : i.quantidadeFiscal,
    quantidade_nao_fiscal: i.quantidade_nao_fiscal != null ? i.quantidade_nao_fiscal : i.quantidadeNaoFiscal,
    quantidadeFiscal: i.quantidadeFiscal != null ? i.quantidadeFiscal : i.quantidade_fiscal,
    quantidadeNaoFiscal: i.quantidadeNaoFiscal != null ? i.quantidadeNaoFiscal : i.quantidade_nao_fiscal,
    item_fiscal: i.item_fiscal != null ? i.item_fiscal : i.itemFiscal
  }));
}

function montarMensagemBloqueio(capacidade) {
  const base = (capacidade && capacidade.bloqueio && capacidade.bloqueio.mensagem)
    || 'Nenhuma empresa elegível consegue atender ao pedido completo. A venda não será dividida entre CNPJs.';
  const gargalos = [];
  for (const emp of (capacidade && capacidade.porEmpresa) || []) {
    for (const g of emp.gargalos || []) {
      const pedaco = [
        g.produtoId != null ? `produto ${g.produtoId}` : null,
        g.insumoId != null ? `insumo ${g.insumoId}` : null,
        g.necessario != null ? `necessário ${g.necessario}` : null,
        g.disponivel != null ? `disponível ${g.disponivel}` : null,
        g.codigoMotivo || null
      ].filter(Boolean).join(', ');
      if (pedaco) gargalos.push(pedaco);
    }
  }
  if (!gargalos.length) return base;
  return `${base} Gargalos: ${gargalos.slice(0, 8).join('; ')}.`;
}

function aplicarEmpresaNoRequest(req, empresaId) {
  const id = Number(empresaId);
  req.empresaId = id;
  if (req.headers && typeof req.headers === 'object') {
    req.headers['x-empresa-id'] = String(id);
  }
  if (req.body && typeof req.body === 'object') {
    for (const chave of [
      'empresa_id', 'empresaId', 'empresa_venda_id', 'empresaVendaId',
      'selecao_empresa_id', 'selecaoEmpresaId'
    ]) {
      if (Object.prototype.hasOwnProperty.call(req.body, chave)) {
        delete req.body[chave];
      }
    }
  }
  // Garante que o núcleo de pagamento não reuse resolução financeira do header antigo.
  req.__financeiroEmpresaOk = false;
  req.empresaIdVendaSelecionada = id;
}

function validarCaixaDaEmpresaSelecionada(req, empresaId, opcoes = {}) {
  if (opcoes.ignorarCaixa === true) return null;
  const sessao = req && (req.caixaSessao || req.caixa_sessao);
  if (!sessao) {
    if (opcoes.exigirCaixa === true) {
      throw erroSelecao(
        CODIGOS_BLOQUEIO.CAIXA_INCOMPATIVEL,
        'Não há caixa aberto compatível com a empresa selecionada para esta venda.',
        409,
        { empresa_id: Number(empresaId) }
      );
    }
    return null;
  }
  try {
    return exigirSessaoDaEmpresa(sessao, empresaId);
  } catch (err) {
    throw erroSelecao(
      CODIGOS_BLOQUEIO.CAIXA_INCOMPATIVEL,
      'O caixa aberto não pertence à empresa selecionada automaticamente. Abra o caixa na empresa correta; a empresa da venda não será trocada para contornar o problema.',
      409,
      { empresa_id: Number(empresaId), code_caixa: err.code }
    );
  }
}

function primeiroInteiroPositivo(...valores) {
  for (const v of valores) {
    if (v == null || v === '') continue;
    const n = Number(v);
    if (Number.isInteger(n) && n > 0) return n;
  }
  return null;
}

/**
 * PDV MULTIEMPRESA — seleção manual da empresa da venda.
 * `empresa_venda_id` = escolha atual do operador no PDV.
 * `selecao_empresa_id` = empresa já validada pelo preview (trava do início da operação).
 * Divergência entre os dois é bloqueio: uma operação iniciada numa empresa
 * não pode ser finalizada em outra.
 *
 * @returns {{ manualId: number|null, bloqueio: object|null }}
 */
function resolverSelecaoManualEmpresa(body = {}) {
  const manualBruto = body.empresa_venda_id != null ? body.empresa_venda_id : body.empresaVendaId;
  const validadaBruta = body.selecao_empresa_id != null ? body.selecao_empresa_id : body.selecaoEmpresaId;
  const manualId = primeiroInteiroPositivo(manualBruto);
  const validadaId = primeiroInteiroPositivo(validadaBruta);

  const manualInformado = manualBruto != null && manualBruto !== '';
  const validadaInformada = validadaBruta != null && validadaBruta !== '';
  if ((manualInformado && manualId == null) || (validadaInformada && validadaId == null)) {
    return {
      manualId: null,
      bloqueio: {
        codigo: CODIGOS_BLOQUEIO.SELECAO_EMPRESA_INVALIDA,
        mensagem: 'Empresa da venda informada de forma inválida. Selecione a empresa novamente no PDV.',
        statusCode: 400
      }
    };
  }
  if (manualId != null && validadaId != null && manualId !== validadaId) {
    return {
      manualId: null,
      bloqueio: {
        codigo: CODIGOS_BLOQUEIO.EMPRESA_SELECAO_DIVERGENTE,
        mensagem: 'A empresa da venda diverge da empresa validada no início da operação. Limpe o carrinho ou volte à empresa correta antes de finalizar.',
        statusCode: 409,
        empresa_id: validadaId
      }
    };
  }
  return { manualId: manualId != null ? manualId : validadaId, bloqueio: null };
}

/**
 * Backend é a autoridade: a empresa manual só vale se o operador tiver
 * autorização formal (vínculo usuário↔empresa ou perfil administrativo).
 */
async function exigirAutorizacaoEmpresaManual(usuario, usuarioId, empresaId, deps = {}) {
  const UsuarioEmpresaService = deps.UsuarioEmpresaService
    || require('../empresas/UsuarioEmpresaService');
  const sujeito = usuario != null
    ? usuario
    : (deps.user != null ? deps.user : (usuarioId != null ? { id: usuarioId } : null));
  try {
    await UsuarioEmpresaService.exigirEmpresaAutorizada(sujeito, empresaId, { db: deps.db });
    return null;
  } catch (err) {
    return {
      codigo: (err && err.code) || CODIGOS_BLOQUEIO.EMPRESA_NAO_AUTORIZADA,
      mensagem: (err && err.message) || 'Operador sem autorização para a empresa selecionada.',
      statusCode: (err && err.status) || 403,
      empresa_id: empresaId
    };
  }
}

/**
 * Avalia capacidade + política (consulta). Não persiste venda.
 */
async function avaliarSelecaoEmpresaPdv(entrada = {}, deps = {}) {
  const body = entrada.body || {};
  const itens = extrairItensCarrinho(entrada);
  const saldo = resolverTipoSaldoParaCapacidade(body);

  const manual = resolverSelecaoManualEmpresa(body);
  if (manual.bloqueio) {
    return {
      aplicada: true,
      selecionada: null,
      bloqueio: manual.bloqueio,
      capacidade: null,
      hashCarrinho: hashCarrinho(itens),
      tipoSaldo: null,
      selecaoManual: true
    };
  }

  if (saldo.indeterminado) {
    return {
      aplicada: true,
      selecionada: null,
      bloqueio: {
        codigo: CODIGOS_BLOQUEIO.TIPO_SALDO_INDETERMINADO,
        mensagem: 'Não foi possível determinar o tipo de saldo (fiscal/não fiscal) para avaliar a capacidade. Informe emitir_fiscal ou venda_fiscal.'
      },
      capacidade: null,
      hashCarrinho: hashCarrinho(itens),
      tipoSaldo: null
    };
  }

  const usuario = entrada.usuario != null
    ? entrada.usuario
    : (entrada.user != null ? entrada.user : null);

  // Seleção manual: autorização formal antes de avaliar capacidade.
  // O backend nunca confia na empresa informada pelo frontend sem vínculo.
  if (manual.manualId != null) {
    const negada = await exigirAutorizacaoEmpresaManual(
      usuario,
      entrada.usuarioId,
      manual.manualId,
      { ...deps, user: entrada.user || usuario }
    );
    if (negada) {
      return {
        aplicada: true,
        selecionada: null,
        bloqueio: negada,
        capacidade: null,
        hashCarrinho: hashCarrinho(itens),
        tipoSaldo: saldo.tipoSaldo,
        selecaoManual: true
      };
    }
  }

  const capacidade = await avaliarCapacidadeCarrinho({
    itens,
    usuarioId: entrada.usuarioId != null
      ? entrada.usuarioId
      : (usuario && (usuario.id != null ? usuario.id : usuario.usuario_id)),
    usuario,
    user: usuario,
    modoOperacional: 'MULTIEMPRESA',
    tipoSaldo: saldo.tipoSaldo,
    exigirFiscalValido: saldo.exigirFiscalValido === true,
    empresaOperacionalId: entrada.empresaOperacionalId,
    empresaManualId: manual.manualId
  }, deps);

  if (capacidade.bloqueio) {
    return {
      aplicada: true,
      selecionada: null,
      bloqueio: {
        codigo: capacidade.bloqueio.codigo,
        mensagem: capacidade.bloqueio.mensagem
          || montarMensagemBloqueio(capacidade),
        empresa_id: capacidade.bloqueio.empresa_id || manual.manualId || undefined,
        gargalos: capacidade.bloqueio.gargalos || undefined,
        statusCode: capacidade.bloqueio.statusCode || undefined
      },
      capacidade,
      hashCarrinho: capacidade.meta && capacidade.meta.hashCarrinho,
      tipoSaldo: saldo.tipoSaldo,
      selecaoManual: manual.manualId != null
    };
  }

  return {
    aplicada: true,
    selecionada: capacidade.selecionada,
    bloqueio: null,
    capacidade,
    hashCarrinho: capacidade.meta && capacidade.meta.hashCarrinho,
    tipoSaldo: saldo.tipoSaldo,
    justificativa: capacidade.selecionada && capacidade.selecionada.justificativa,
    selecaoManual: manual.manualId != null
  };
}

/**
 * Aplica seleção no request da finalização PDV (MULTIEMPRESA).
 * Retorna { aplicada:false } quando o seletor não se aplica (origem/modo).
 */
async function aplicarSelecaoEmpresaNaVendaPdv(req, context, contract, deps = {}) {
  const origem = resolverVendaOrigin(context && context.origem);
  if (origem !== VendaOrigin.PDV) {
    return { aplicada: false, motivo: 'ORIGEM_NAO_PDV' };
  }

  const body = (req && req.body) || {};
  const itens = Array.isArray(contract && contract.itens)
    ? contract.itens
    : (Array.isArray(body.itens) ? body.itens : []);

  const usuarioId = req.user && (req.user.id != null ? req.user.id : req.user.usuario_id);
  const resultado = await avaliarSelecaoEmpresaPdv({
    body,
    itens,
    usuarioId,
    usuario: req.user || null,
    empresaOperacionalId: deps.empresaOperacionalId
  }, deps);

  if (resultado.bloqueio) {
    throw erroSelecao(
      resultado.bloqueio.codigo,
      resultado.bloqueio.mensagem,
      resultado.bloqueio.statusCode || 409,
      {
        selecao: resultado,
        gargalos: (resultado.capacidade && resultado.capacidade.porEmpresa) || []
      }
    );
  }

  const empresaId = Number(resultado.selecionada.empresaId);
  validarCaixaDaEmpresaSelecionada(req, empresaId, {
    exigirCaixa: origemExigeCaixa(origem)
  });

  // Snapshot cliente: se hash divergir, já recalculamos; se empresa divergir, servidor prevalece (R11).
  const hashCliente = body.selecao_hash || body.selecaoHash || null;
  if (hashCliente && resultado.hashCarrinho && String(hashCliente) !== String(resultado.hashCarrinho)) {
    // Recalculo já feito; apenas registra invalidação.
    resultado.snapshotInvalidado = true;
  }

  aplicarEmpresaNoRequest(req, empresaId);
  req.selecaoEmpresaPdv = {
    empresaId,
    justificativa: resultado.justificativa,
    hashCarrinho: resultado.hashCarrinho,
    tipoSaldo: resultado.tipoSaldo,
    matrizId: resultado.capacidade && resultado.capacidade.matrizId,
    selecaoManual: resultado.selecaoManual === true
  };

  return {
    aplicada: true,
    empresaId,
    resultado
  };
}

function responderBloqueioSelecao(res, err) {
  const status = err.statusCode || 409;
  return res.status(status).json({
    success: false,
    error: err.message,
    code: err.code || 'SELECAO_EMPRESA_BLOQUEADA',
    mensagem: err.message,
    selecao: err.selecao || null,
    gargalos: err.gargalos || null,
    empresa_id: err.empresa_id || null,
    venda_concluida: false
  });
}

module.exports = {
  avaliarSelecaoEmpresaPdv,
  aplicarSelecaoEmpresaNaVendaPdv,
  resolverSelecaoManualEmpresa,
  exigirAutorizacaoEmpresaManual,
  resolverTipoSaldoParaCapacidade,
  extrairItensCarrinho,
  aplicarEmpresaNoRequest,
  validarCaixaDaEmpresaSelecionada,
  montarMensagemBloqueio,
  responderBloqueioSelecao,
  hashCarrinho,
  CODIGOS_BLOQUEIO
};

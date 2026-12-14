let carrinho = [];
let produtosDisponiveis = [];
/** Feature flag MIP no PDV (Sprint 05). OFF = identificação local legada. */
let pdvMipHabilitado = true; // Sprint 09 — MIP é o motor oficial do PDV (sem flag)
let formaPagamentoSelecionada = null;
let clienteSelecionado = null;
let clientesResultados = [];
let vendaPrazoInfo = null;
let vendaEmProcessamento = false;
let pdvClockInterval = null;
let caixaAberto = false;
let caixaContextoPdv = null;
let pagamentoFiscalAtual = null;
let pagamentosMistos = [];
let formaPagamentoSelecionadaPDV = null;
let supervisorAuthToken = null;
let terminalId = null;
let terminalHostname = null;
let pdvPedidoHandoff = null;
let pdvCarregandoHandoff = false;
let pdvPedidoHandoffFinalizado = false;
/** Escolha explícita do operador: emitir NFC-e nesta venda (null = ainda não definido). */
let pdvEmitirFiscalNaVenda = null;
/** CPF/CNPJ na nota capturado antes do pagamento (undefined = ainda não perguntado). */
let pdvCpfCnpjNotaValor = undefined;
/** PDV-SEL-01 — snapshot informativo da empresa selecionada pelo servidor (não editável). */
let selecaoEmpresaPdvSnapshot = null;
let selecaoEmpresaPdvTimer = null;
let pdvEmpresaVendaManualId = null;
let pdvEmpresasAutorizadas = null;
/** Origem comercial da venda (cupom interno) — exibida no PDV para conferência. */
let pdvOrigemVendaAtual = { codigo: '01', nome: 'LOJA FÍSICA', modo: 'LOJA' };

function arredondarMoedaPdv(valor) {
    const centavos = Math.round((Number(valor) + Number.EPSILON) * 100);
    return Number.isFinite(centavos) ? centavos / 100 : 0;
}

function calcularSaldoRestantePdv(totalVenda, pagamentosRegistrados = []) {
    const totalCentavos = Math.max(0, Math.round((Number(totalVenda) + Number.EPSILON) * 100));
    const lista = Array.isArray(pagamentosRegistrados) ? pagamentosRegistrados : [];
    const pagosCentavos = lista.reduce((soma, pagamento) => {
        const centavos = Math.round((Number(pagamento && pagamento.valor) + Number.EPSILON) * 100);
        return soma + (Number.isFinite(centavos) && centavos > 0 ? centavos : 0);
    }, 0);
    return arredondarMoedaPdv(Math.max(0, totalCentavos - pagosCentavos) / 100);
}

function obterSaldoRestantePdv(totalVenda) {
    let pagamentos = [];
    if (typeof PagamentoSequencial !== 'undefined') {
        pagamentos = PagamentoSequencial.exportar
            ? PagamentoSequencial.exportar()
            : PagamentoSequencial.snapshot
                ? PagamentoSequencial.snapshot()
                : [];
    }
    if (typeof CdsFormasPagamento !== 'undefined' && typeof CdsFormasPagamento.calcularSaldoRestante === 'function') {
        return CdsFormasPagamento.calcularSaldoRestante(totalVenda, pagamentos);
    }
    return calcularSaldoRestantePdv(totalVenda, pagamentos);
}
let pdvEmpresaSeletorPronto = false;
/** CDS-PDV-EMPRESA-UNICA-02 — snapshot do modelo exclusivo do PDV (servidor prevalece). */
let pdvModeloEmpresaSnapshot = null;

/** Expõe o carrinho para módulos PDV (entrega, widgets) — `let` não cria window.carrinho. */
function sincronizarCarrinhoGlobalPdv() {
    window.carrinho = carrinho;
}
window.obterCarrinhoPdv = function obterCarrinhoPdv() {
    return carrinho;
};
sincronizarCarrinhoGlobalPdv();

function motorPrecoAtacadoDisponivel() {
    return typeof MotorPrecoAtacado !== 'undefined';
}

function obterPrecoBaseItemPdv(item, produto) {
    const vendaUnidade = item && itemVendaPorUnidade(item);
    if (vendaUnidade) {
        return Number(item?.preco_base || produto?.preco_unidade || item?.preco_unitario || 0);
    }
    return Number(item?.preco_base || produto?.preco_venda || item?.preco_unitario || 0);
}

function aplicarCalculoMotorItemPdv(item, opcoes = {}) {
    if (!motorPrecoAtacadoDisponivel()) {
        throw new Error('MotorPrecoAtacado indisponível');
    }
    const produto = produtosDisponiveis.find((p) => Number(p.id) === Number(item.id));
    const precoBase = Number(opcoes.precoOriginal ?? obterPrecoBaseItemPdv(item, produto));
    const qtd = Number(opcoes.quantidade ?? item.quantidade ?? 0);
    let calc;

    if (opcoes.precoUnitarioInformado != null && Number.isFinite(Number(opcoes.precoUnitarioInformado))) {
        calc = MotorPrecoAtacado.calcularLinhaPrecoUnitarioInformado({
            precoOriginal: precoBase,
            quantidade: qtd,
            precoUnitarioInformado: Number(opcoes.precoUnitarioInformado)
        });
    } else {
        calc = MotorPrecoAtacado.calcularLinhaDescontoPercentual({
            precoOriginal: precoBase,
            quantidade: qtd,
            percentualDesconto: Number(opcoes.percentualDesconto ?? item.desconto_percentual ?? 0)
        });
    }

    item.preco_base = precoBase;
    item.preco_unitario = calc.precoUnitarioInterno;
    item.desconto_percentual = calc.percentualDesconto;
    item.desconto_valor = Number(MotorPrecoAtacado.arredondarMoeda(calc.valorDesconto || 0));
    item.subtotal = calc.totalInterno;
    item.subtotal_exibicao = calc.total;
    return calc;
}

function operadorPodeAplicarDescontoSemSenha() {
    if (typeof usuarioEhSupervisor === 'function') {
        return usuarioEhSupervisor();
    }
    try {
        const u = JSON.parse(localStorage.getItem('user') || '{}');
        const perfil = String(u.perfil || u.nivel || '').trim().toUpperCase();
        return u.role === 'admin' || ['SUPER_ADMIN', 'ADMIN', 'SUPERVISOR'].includes(perfil);
    } catch (_) {
        return false;
    }
}

function vendaTemDescontoManualPdv() {
    const descontoVenda = Math.max(0, Number($('#descontoPdv').val()) || 0);
    if (descontoVenda > 0) return true;
    return (carrinho || []).some((item) => Number(item.desconto_manual || 0) === 1
        && Number(item.desconto_valor || item.desconto_percentual || 0) > 0);
}

/**
 * Descontos manuais: ADMIN/SUPERVISOR/SUPER_ADMIN aplicam direto;
 * demais operadores precisam de senha de administrador/supervisor.
 */
function garantirAutorizacaoDesconto(onAuthorized, onCancel) {
    if (operadorPodeAplicarDescontoSemSenha() || supervisorAuthToken) {
        if (typeof onAuthorized === 'function') onAuthorized();
        return;
    }
    mostrarModalAutorizacaoSupervisor(onAuthorized, onCancel);
}

function obterDescontoValorItemPdv(item, produto) {
    if (item == null) return 0;
    if (item.desconto_valor != null && Number.isFinite(Number(item.desconto_valor))) {
        return Math.max(0, Math.round(Number(item.desconto_valor) * 100) / 100);
    }
    const precoBase = obterPrecoBaseItemPdv(item, produto);
    const qtd = Number(item.quantidade || 0);
    const pct = Number(item.desconto_percentual || 0);
    const bruto = precoBase * qtd;
    const valor = bruto > 0 ? (bruto * pct) / 100 : 0;
    return Math.max(0, Math.round(valor * 100) / 100);
}

function precoUnitarioExibicaoItemPdv(item) {
    if (motorPrecoAtacadoDisponivel()) {
        return MotorPrecoAtacado.formatarPrecoExibicao(item.preco_unitario).toFixed(2);
    }
    return Number(item.preco_unitario || 0).toFixed(2);
}

function sincronizarTerminalGlobalsPdv() {
    window.terminalId = terminalId;
    window.terminalHostname = terminalHostname;
    window.terminalNome = terminalNome;
}
function obterTerminalIdPdv() {
    if (Number.isInteger(terminalId) && terminalId > 0) {
        return terminalId;
    }
    if (Number.isInteger(window.terminalId) && window.terminalId > 0) {
        return window.terminalId;
    }
    return null;
}

function getTerminalRequestData(body = {}) {
    const id = obterTerminalIdPdv();
    if (id) {
        body.terminal_id = id;
    }
    return body;
}

function getTerminalRequestQuery(params = {}) {
    const id = obterTerminalIdPdv();
    if (id) {
        params.terminal_id = id;
    }
    return params;
}

function buildTerminalQueryString(params = {}) {
    const query = getTerminalRequestQuery(params);
    const search = new URLSearchParams(query).toString();
    return search ? `?${search}` : '';
}

function normalizarTexto(texto) {
    return String(texto || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .normalize('NFC')
        .toLowerCase();
}

// Buscar promoção ativa de um produto
async function buscarPromocaoAtivaProduto(produtoId) {
    try {
        const response = await fetch(`${API_URL}/produtos/${produtoId}/promocao-ativa`, {
            method: 'GET',
            headers: {
                Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
            }
        });

        if (!response.ok) return null;
        const promocao = await response.json();
        return promocao;
    } catch (e) {
        console.warn(`Erro ao buscar promoção para produto ${produtoId}:`, e);
        return null;
    }
}

function normalizarProdutoPdvLista(produtos) {
    return Array.isArray(produtos) ? produtos.map(p => ({
        ...p,
        saldo_fiscal: Number(p.saldo_fiscal ?? 0),
        saldo_nao_fiscal: Number(p.saldo_nao_fiscal ?? 0),
        estoque_atual: Number(p.estoque_atual || 0),
        preco_venda: Number(p.preco_venda || 0),
        permite_venda_unidade: Number(p.permite_venda_unidade ?? 0) === 1 ? 1 : 0,
        peso_medio_unidade: Number(p.peso_medio_unidade ?? 0),
        preco_unidade: Number(p.preco_unidade ?? 0)
    })) : [];
}

function produtoPermiteEscolhaVendaUnidade(produto) {
    return produtoUsaConversaoUnidadesPdv(produto)
        && Number(produto?.permite_venda_unidade ?? 0) === 1;
}

const TIPO_VENDA_PESO = 'PESO';
const TIPO_VENDA_UNIDADE = 'UNIDADE';

/** UX-01 — destaque visual do carrinho (somente UI) */
let pdvLinhaDestaqueIndex = null;
let pdvLinhaDestaqueTimer = null;
let pdvTotalAnimIndex = null;
let pdvTotalAnimTimer = null;

function destacarLinhaCarrinho(index) {
    if (index == null || index < 0) return;
    pdvLinhaDestaqueIndex = Number(index);
    if (pdvLinhaDestaqueTimer) clearTimeout(pdvLinhaDestaqueTimer);
    pdvLinhaDestaqueTimer = setTimeout(() => {
        pdvLinhaDestaqueIndex = null;
        $('#tabelaItensVendaPdv tr.pdv-item-recem').removeClass('pdv-item-recem');
    }, 2000);
}

function animarTotalLinhaCarrinho(index) {
    if (index == null || index < 0) return;
    pdvTotalAnimIndex = Number(index);
    if (pdvTotalAnimTimer) clearTimeout(pdvTotalAnimTimer);
    pdvTotalAnimTimer = setTimeout(() => {
        pdvTotalAnimIndex = null;
        $('#tabelaItensVendaPdv .pdv-total-flash').removeClass('pdv-total-flash');
    }, 700);
}

function normalizarTipoVendaItem(item) {
    const tipo = String(item?.tipo_venda || '').toUpperCase();
    if (tipo === TIPO_VENDA_UNIDADE) return TIPO_VENDA_UNIDADE;
    if (tipo === TIPO_VENDA_PESO) return TIPO_VENDA_PESO;
    if (item?.modo_venda === 'unidade') return TIPO_VENDA_UNIDADE;
    return TIPO_VENDA_PESO;
}

function tipoVendaEhUnidade(tipoVenda) {
    const tipo = String(tipoVenda || '').toUpperCase();
    return tipo === TIPO_VENDA_UNIDADE || tipoVenda === 'unidade';
}

function itemVendaPorUnidade(item) {
    return normalizarTipoVendaItem(item) === TIPO_VENDA_UNIDADE;
}

function obterQuantidadeEstoqueParaVenda(produto, quantidadeVenda, tipoVenda = TIPO_VENDA_PESO) {
    if (tipoVendaEhUnidade(tipoVenda)) {
        const pesoMedio = Number(produto?.peso_medio_unidade ?? 0);
        return Number(quantidadeVenda || 0) * pesoMedio;
    }
    return Number(quantidadeVenda || 0);
}

function formatarVendaUnidadeConsulta(produto) {
    if (!produtoUsaConversaoUnidadesPdv(produto)) {
        return 'NÃO';
    }
    return Number(produto?.permite_venda_unidade ?? 0) === 1 ? 'SIM' : 'NÃO';
}

function obterPrecoVendaConsultaPdv(produto) {
    const preco = Number(produto?.preco_venda || 0);
    const temPromocao = produto?.tem_promocao === 1 || produto?.tem_promocao === true;
    const precoPromocional = Number(produto?.preco_promocional || 0);
    return temPromocao && precoPromocional > 0 ? precoPromocional : preco;
}

function formatarPrecoUnidadeConsulta(produto) {
    const precoUnidade = Number(produto?.preco_unidade ?? 0);
    if (Number(produto?.permite_venda_unidade ?? 0) === 1 && precoUnidade > 0) {
        return formatCurrency(precoUnidade);
    }
    const precoVenda = obterPrecoVendaConsultaPdv(produto);
    return precoVenda > 0 ? formatCurrency(precoVenda) : formatCurrency(0);
}

function formatarPesoKgPdv(valor) {
    const n = Math.round(Number(valor || 0) * 1000) / 1000;
    return n.toFixed(3).replace('.', ',');
}

function montarPreviewCalculoVendaUnidade(produto, quantidadeUnidades) {
    const qtd = Math.max(0, Math.round(Number(quantidadeUnidades || 0)));
    const pesoMedio = Number(produto?.peso_medio_unidade ?? 0);
    const precoUnidade = Number(produto?.preco_unidade ?? 0);
    return {
        qtd,
        pesoMedio,
        pesoTotalKg: qtd * pesoMedio,
        precoUnidade,
        valorTotal: qtd * precoUnidade
    };
}

function renderTextoPreviewEstoqueKg(produto, quantidadeUnidades) {
    const calc = montarPreviewCalculoVendaUnidade(produto, quantidadeUnidades);
    if (calc.qtd <= 0 || calc.pesoMedio <= 0) {
        return '—';
    }
    return `${calc.qtd} × ${formatarPesoKgPdv(calc.pesoMedio)} = ${formatarPesoKgPdv(calc.pesoTotalKg)} kg`;
}

function renderTextoPreviewValorUnidade(produto, quantidadeUnidades) {
    const calc = montarPreviewCalculoVendaUnidade(produto, quantidadeUnidades);
    if (calc.qtd <= 0 || calc.precoUnidade <= 0) {
        return '—';
    }
    return `${calc.qtd} × ${formatCurrency(calc.precoUnidade)} = ${formatCurrency(calc.valorTotal)}`;
}

function atualizarPreviewVendaUnidadeModal(produto) {
    const input = document.getElementById('inputQuantidadeProduto');
    if (!input) return;

    const qtd = Math.max(0, Math.round(Number(parseQuantidadePdv(input.value) || 0)));
    const elKg = document.getElementById('previewVendaUnidadeKg');
    const elValor = document.getElementById('previewVendaUnidadeValor');

    if (elKg) {
        elKg.textContent = renderTextoPreviewEstoqueKg(produto, qtd);
    }
    if (elValor) {
        elValor.textContent = renderTextoPreviewValorUnidade(produto, qtd);
    }
}

function aplicarSaldosIdentificacaoNoProdutoPdv(produto, resultado) {
    const src = resultado && resultado.produto;
    if (!produto || !src) return produto;
    if (!Object.prototype.hasOwnProperty.call(src, 'saldo_fiscal')
        && !Object.prototype.hasOwnProperty.call(src, 'estoque_atual')) {
        return produto;
    }
    return {
        ...produto,
        saldo_fiscal: Number(src.saldo_fiscal ?? 0),
        saldo_nao_fiscal: Number(src.saldo_nao_fiscal ?? 0),
        estoque_atual: Number(src.estoque_atual ?? 0),
        reservado_fiscal: Number(src.reservado_fiscal ?? 0),
        reservado_nao_fiscal: Number(src.reservado_nao_fiscal ?? 0)
    };
}

function urlProdutosPdv() {
    const modoFiscal = typeof modoFiscalQueryParam === 'function' ? modoFiscalQueryParam() : '0';
    return `${API_URL}/produtos?modo_fiscal=${modoFiscal}&somente_vendaveis=1`;
}

function loadPDV() {
    console.log('Carregando PDV...');

    // Auto-registrar terminal no backend
    autoRegistrarTerminal();

    $.ajax({
        url: urlProdutosPdv(),
        method: 'GET',
        cache: false,
        success: function(produtos) {
            produtosDisponiveis = normalizarProdutoPdvLista(produtos);
            console.log('[PDV] Identificação: MIP oficial → fallback legado');
            inicializarPDV();
            aplicarHandoffPedidoPdv();
        },
        error: function(xhr) {
            console.error('Erro ao carregar produtos:', xhr);
            produtosDisponiveis = [];
            inicializarPDV();
            showNotification('Erro ao carregar produtos do PDV.', 'danger');
        }
    });
}

function headersPedidoPdv() {
    if (window.CdsEmpresaContexto && typeof CdsEmpresaContexto.headersJson === 'function') {
        return CdsEmpresaContexto.headersJson();
    }
    return {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${localStorage.getItem('token') || ''}`
    };
}

function handoffConsolidado(handoff) {
    return Boolean(handoff && Number(handoff.consolidacao_id) > 0);
}

async function retomarVinculoVendaConsolidada(handoff) {
    try {
        const response = await fetch(
            `${API_URL}/pedidos/venda-consolidada-mesa/${Number(handoff.consolidacao_id)}/vincular`,
            {
                method: 'POST',
                headers: headersPedidoPdv(),
                body: JSON.stringify({ venda_id: Number(handoff.venda_id) })
            }
        );
        const data = await response.json().catch(() => ({}));
        if (!response.ok || Number(data.venda_id) !== Number(handoff.venda_id)) {
            throw new Error(
                data.mensagem
                || data.error
                || 'A venda existe, mas o vínculo com os pedidos ainda não foi recuperado.'
            );
        }
        if (data.mesa && data.mesa.encerrado) {
            limparHandoffPedidoPdvStorage();
        }
        showNotification(
            data.mesa && data.mesa.encerrado
                ? 'Vínculo recuperado e atendimento encerrado.'
                : 'Vínculo da venda recuperado; o atendimento permanece ocupado até a quitação integral.',
            data.mesa && data.mesa.encerrado ? 'success' : 'info'
        );
    } catch (error) {
        showNotification(error.message || 'Não foi possível recuperar o vínculo da venda consolidada.', 'danger');
    }
}

function avisarErpListaPedidosAtualizar() {
    if (typeof notificarPedidoPdvFinalizado === 'function') {
        notificarPedidoPdvFinalizado({
            pedido_id: pdvPedidoHandoff && pdvPedidoHandoff.pedido_id,
            consolidacao_id: pdvPedidoHandoff && pdvPedidoHandoff.consolidacao_id
        });
        return;
    }
    try {
        localStorage.setItem('cds_pedidos_lista_tick', JSON.stringify({
            ts: Date.now(),
            pedido_id: pdvPedidoHandoff && pdvPedidoHandoff.pedido_id
                ? Number(pdvPedidoHandoff.pedido_id)
                : null,
            consolidacao_id: pdvPedidoHandoff && pdvPedidoHandoff.consolidacao_id
                ? Number(pdvPedidoHandoff.consolidacao_id)
                : null
        }));
    } catch (_e) { /* ignore */ }
}

async function finalizarPedidoPdv(vendaId) {
    if (!pdvPedidoHandoff) return;
    if (handoffConsolidado(pdvPedidoHandoff)) {
        const response = await fetch(
            `${API_URL}/pedidos/venda-consolidada-mesa/${Number(pdvPedidoHandoff.consolidacao_id)}/vincular`,
            {
                method: 'POST',
                headers: headersPedidoPdv(),
                body: JSON.stringify({ venda_id: Number(vendaId) })
            }
        );
        const data = await response.json().catch(() => ({}));
        if (!response.ok || Number(data.venda_id) !== Number(vendaId)) {
            throw new Error(
                data.mensagem
                || data.error
                || `A venda ${vendaId} foi persistida, mas os pedidos da mesa não foram vinculados.`
            );
        }
        pdvPedidoHandoffFinalizado = true;
        avisarErpListaPedidosAtualizar();
        return;
    }
    const pedidoId = Number(pdvPedidoHandoff.pedido_id);
    const response = await fetch(
        `${API_URL}/pedidos/${pedidoId}/finalizar-venda-pdv`,
        {
            method: 'POST',
            headers: headersPedidoPdv(),
            body: JSON.stringify({ venda_id: Number(vendaId) })
        }
    );
    const data = await response.json().catch(() => ({}));
    if (!response.ok || Number(data.venda_id) !== Number(vendaId)) {
        throw new Error(
            data.mensagem
            || data.error
            || `A venda ${vendaId} foi persistida, mas não foi possível vincular o Pedido.`
        );
    }
    pdvPedidoHandoffFinalizado = true;
    avisarErpListaPedidosAtualizar();
}

function limparHandoffPedidoPdvStorage() {
    try { sessionStorage.removeItem('pdvPedidoHandoff'); } catch (_e) { /* ignore */ }
    try { localStorage.removeItem('pdvPedidoHandoff'); } catch (_e2) { /* ignore */ }
}

function lerHandoffPedidoPdvRaw() {
    try {
        const daSessao = sessionStorage.getItem('pdvPedidoHandoff');
        if (daSessao) return daSessao;
    } catch (_e) { /* ignore */ }
    // Janela PDV independente: o ERP grava no localStorage (compartilhado na origem).
    try {
        const compartilhado = localStorage.getItem('pdvPedidoHandoff');
        if (!compartilhado) return null;
        sessionStorage.setItem('pdvPedidoHandoff', compartilhado);
        localStorage.removeItem('pdvPedidoHandoff');
        return compartilhado;
    } catch (_e2) {
        return null;
    }
}

function aplicarHandoffPedidoPdv() {
    const raw = lerHandoffPedidoPdvRaw();
    if (!raw) return;
    let handoff;
    try {
        handoff = JSON.parse(raw);
    } catch (err) {
        showNotification('Dados de preparação do Pedido inválidos; nenhum item foi carregado.', 'danger');
        return;
    }
    const consolidado = handoffConsolidado(handoff);
    if (
        !handoff
        || !Array.isArray(handoff.itens)
        || handoff.itens.length === 0
        || (!consolidado && (
          !Number.isInteger(Number(handoff.pedido_id))
          || !Number.isInteger(Number(handoff.operacao_id))
        ))
    ) {
        showNotification('Preparação do Pedido incompleta; nenhum item foi carregado.', 'danger');
        return;
    }
    const descontoHandoffCentavos = Math.round(Number(handoff.desconto || 0) * 100);
    const totalHandoffCentavos = Math.round(Number(handoff.total) * 100);
    const brutoHandoffCentavos = handoff.itens.reduce(
        (total, item) => total + Math.round(Number(item.subtotal) * 100),
        0
    );
    if (
        !Number.isSafeInteger(descontoHandoffCentavos)
        || descontoHandoffCentavos < 0
        || !Number.isSafeInteger(totalHandoffCentavos)
        || totalHandoffCentavos < 0
        || !Number.isSafeInteger(brutoHandoffCentavos)
        || descontoHandoffCentavos > brutoHandoffCentavos
        || brutoHandoffCentavos - descontoHandoffCentavos !== totalHandoffCentavos
    ) {
        showNotification('Totais da preparação do Pedido inválidos; nenhum item foi carregado.', 'danger');
        return;
    }
    if (handoff.venda_concluida) {
        showNotification(`O Pedido já possui a venda ${handoff.venda_id || ''} concluída.`, 'info');
        limparHandoffPedidoPdvStorage();
        return;
    }
    if (handoff.venda_id) {
        if (handoffConsolidado(handoff)) {
            void retomarVinculoVendaConsolidada(handoff);
            return;
        }
        showNotification(
            `A venda ${handoff.venda_id} já foi registrada para este Pedido. Retome o pagamento pelo fluxo da venda; não será criada outra.`,
            'warning'
        );
        return;
    }
    if (carrinho.length) {
        showNotification('O PDV já possui itens no carrinho; a composição do Pedido não foi carregada.', 'danger');
        return;
    }

    // Catálogo ainda não chegou (ex.: chamada precoce após abrir janela). O loadPDV reaplica.
    if (!Array.isArray(produtosDisponiveis) || produtosDisponiveis.length === 0) {
        return;
    }

    const ausentes = [];
    for (const item of handoff.itens) {
        const produto = produtosDisponiveis.find(
            (candidato) => Number(candidato.id) === Number(item.produto_id)
        );
        if (!produto) ausentes.push(Number(item.produto_id));
    }
    if (ausentes.length) {
        showNotification(
            `Produto${ausentes.length > 1 ? 's' : ''} ${ausentes.join(', ')} não está disponível no catálogo do PDV.`,
            'danger'
        );
        return;
    }

    // Substitui qualquer preparação individual pendente (ex.: Retomar no PDV de outra mesa).
    limparHandoffPedidoPdvStorage();
    try {
        sessionStorage.setItem('pdvPedidoHandoff', JSON.stringify(handoff));
    } catch (_e) { /* ignore */ }
    pdvPedidoHandoff = handoff;
    pdvPedidoHandoffFinalizado = false;
    pdvCarregandoHandoff = true;
    sincronizarOrigemVendaPdvDoHandoff(handoff);
    try {
        for (const item of handoff.itens) {
            const produto = produtosDisponiveis.find(
                (candidato) => Number(candidato.id) === Number(item.produto_id)
            );
            const tamanhoAntes = carrinho.length;
            adicionarItemNoCarrinho(
                produto,
                Number(item.quantidade),
                Number(item.preco_unitario),
                '',
                null,
                { tipo_venda: item.tipo_venda || 'PESO' }
            );
            let itemCarrinho = carrinho.length > tamanhoAntes
                ? carrinho[carrinho.length - 1]
                : null;
            if (
                !itemCarrinho
                || Number(itemCarrinho.id) !== Number(item.produto_id)
            ) {
                for (let i = carrinho.length - 1; i >= 0; i -= 1) {
                    if (Number(carrinho[i].id) === Number(item.produto_id)) {
                        itemCarrinho = carrinho[i];
                        break;
                    }
                }
            }
            if (!itemCarrinho) {
                throw new Error(`Não foi possível inserir o produto ${item.produto_id} no carrinho.`);
            }
            itemCarrinho.quantidade = Number(item.quantidade);
            itemCarrinho.preco_unitario = Number(item.preco_unitario);
            itemCarrinho.preco_base = Number(produto.preco_venda || item.preco_unitario);
            itemCarrinho.preco_origem = Number(item.preco_origem || itemCarrinho.preco_base);
            itemCarrinho.preco_editado_manual = 0;
            itemCarrinho.desconto_percentual = Number(item.desconto_percentual || 0);
            itemCarrinho.desconto_valor = Number(item.desconto_valor || 0);
            itemCarrinho.desconto_manual = Number(item.desconto_manual || 0);
            itemCarrinho.promocao_id = item.promocao_id || null;
            itemCarrinho.desconto_atacado = Number(item.desconto_atacado || 0);
            itemCarrinho.tipo_preco = item.tipo_preco || 'varejo';
            itemCarrinho.subtotal = Number(item.subtotal);
            itemCarrinho.subtotal_exibicao = Number(item.subtotal);
            itemCarrinho.tipo_venda = item.tipo_venda || 'PESO';
        }
        $('#descontoPdv').val((descontoHandoffCentavos / 100).toFixed(2));
        $('#acrescimoPdv').val(0);
        atualizarCarrinho();
        $('#descontoPdv, #acrescimoPdv').prop('disabled', true);
        showNotification(
            consolidado
                ? 'Pedidos da mesa carregados com composição fiscal. Finalize o pagamento normalmente no PDV.'
                : `Composição do Pedido ${handoff.pedido_id} carregada. Finalize o pagamento normalmente no PDV.`,
            'info'
        );
    } catch (err) {
        carrinho = [];
        $('#descontoPdv').val(0);
        $('#acrescimoPdv').val(0);
        atualizarCarrinho();
        showNotification(err.message || 'Falha ao carregar a composição do Pedido.', 'danger');
    } finally {
        pdvCarregandoHandoff = false;
    }
}

// CDS-PDV-VALOR-PASTEIS-02 — handoff reutilizável pela UI de venda por valor
window.aplicarHandoffPedidoPdv = aplicarHandoffPedidoPdv;

/**
 * Sprint 09 — flag global não controla mais o PDV (MIP é oficial).
 * Mantida como no-op compatível para chamadas legadas.
 * @returns {Promise<boolean>}
 */
function carregarFlagMipPdv() {
    pdvMipHabilitado = true;
    console.log('[PDV] MIP oficial (produto_identidade_enabled ignorada no PDV)');
    return Promise.resolve(true);
}

/**
 * Identifica produto via MIP (backend) — porta oficial do PDV.
 * Sprint EQUIPAMENTOS 03/RC1: etiqueta nunca vai completa ao MIP — só o PLU do Motor.
 * @param {string} codigo
 * @param {Object} [opcoes]
 * @param {boolean} [opcoes.aposMotorEquipamentos]
 * @returns {Promise<Object>}
 */
async function identificarProdutoViaMip(codigo, opcoes = {}) {
    const token = localStorage.getItem('token') || '';
    const contexto = { origem: 'pdv' };

    if (!opcoes.aposMotorEquipamentos) {
        if (window.PDV_ETIQUETA_LAYOUT) {
            contexto.layoutStrategy = String(window.PDV_ETIQUETA_LAYOUT);
        }
        if (window.PDV_BALANCA_EQUIPAMENTO_ID) {
            contexto.equipamentoId = Number(window.PDV_BALANCA_EQUIPAMENTO_ID);
        }
    } else {
        contexto.origem = 'pdv_apos_motor_equipamentos';
        contexto.tipoEsperado = 'PLU';
    }

    const url = `${API_URL}/produtos/identificar`;
    const payloadEnviado = { codigo: String(codigo || '').trim(), contexto };
    const headers = {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token
    };
    if (window.CdsEmpresaContexto && typeof CdsEmpresaContexto.headersJson === 'function') {
        const extra = CdsEmpresaContexto.headersJson();
        if (extra['X-Empresa-Id']) headers['X-Empresa-Id'] = extra['X-Empresa-Id'];
    }

    const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payloadEnviado)
    });

    const statusHttp = response.status;
    const body = await response.json().catch(function() { return {}; });

    if (!response.ok) {
        throw new Error(body.error || ('HTTP ' + statusHttp));
    }

    return body;
}

/** RC1 — auditoria estruturada somente Homologação / Debug (nunca produção). */
function pdvAuditoriaEquipamentosHabilitada() {
    try {
        if (window.PDV_HOMOLOGACAO === true || window.PDV_DEBUG === true) return true;
        if (localStorage.getItem('pdv_homologacao') === '1') return true;
        if (localStorage.getItem('pdv_debug') === '1') return true;
        if (sessionStorage.getItem('pdv_homologacao') === '1') return true;
        if (sessionStorage.getItem('pdv_debug') === '1') return true;
    } catch (_) { /* ignore */ }
    return false;
}

function pdvAuditoriaEquipamentos(evento, dados) {
    if (!pdvAuditoriaEquipamentosHabilitada()) return;
    const registro = {
        canal: 'EQUIPAMENTOS_RC1',
        evento: String(evento || 'fluxo'),
        timestamp: new Date().toISOString(),
        ...dados
    };
    try {
        if (!Array.isArray(window.__PDV_AUDIT_EQUIPAMENTOS)) {
            window.__PDV_AUDIT_EQUIPAMENTOS = [];
        }
        window.__PDV_AUDIT_EQUIPAMENTOS.push(registro);
        if (window.__PDV_AUDIT_EQUIPAMENTOS.length > 100) {
            window.__PDV_AUDIT_EQUIPAMENTOS.shift();
        }
    } catch (_) { /* ignore */ }
    // eslint-disable-next-line no-console
    console.info('[PDV AUDIT EQUIPAMENTOS]', registro);
}

/**
 * Interpretação oficial da etiqueta no Motor de Equipamentos (RC1).
 * Sem layout ativo → mensagem amigável, sem interpretar.
 * @param {string} codigoEan13
 * @returns {Promise<Object>}
 */
async function interpretarEtiquetaViaMotorEquipamentos(codigoEan13) {
    const token = localStorage.getItem('token') || '';
    const payload = {
        codigo: String(codigoEan13 || '').replace(/\D/g, '')
    };
    if (window.PDV_BALANCA_EQUIPAMENTO_ID) {
        payload.equipamento_id = Number(window.PDV_BALANCA_EQUIPAMENTO_ID);
    }

    const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();

    const response = await fetch(`${API_URL}/equipamentos/etiquetas/interpretar`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + token
        },
        body: JSON.stringify(payload)
    });

    const body = await response.json().catch(function() { return {}; });
    const tempoTotalHttpMs = ((typeof performance !== 'undefined' && performance.now)
        ? performance.now()
        : Date.now()) - t0;

    if (!response.ok) {
        throw new Error(body.error || ('HTTP ' + response.status));
    }

    body._tempoHttpMotorMs = Number(tempoTotalHttpMs.toFixed(3));
    return body;
}

function encontrarProdutoPorIdPdv(produtoId) {
    return (produtosDisponiveis || []).find(function(p) {
        return Number(p.id) === Number(produtoId);
    }) || null;
}

// Auto-registrar terminal no backend (somente app PDV dedicado)
const HEARTBEAT_TERMINAL_MS = 2 * 60 * 1000;
let intervaloHeartbeatTerminal = null;
let tentativasRegistroTerminal = 0;
let terminalNome = '';

function deveRegistrarTerminalPdv() {
    if (window.CDS_MODULE === 'pdv') return true;
    const path = String(window.location.pathname || '');
    return path === '/pdv' || path.startsWith('/pdv/');
}

function registrarTerminalOfflineSync() {
    if (!terminalHostname || !deveRegistrarTerminalPdv()) return;
    const url = `${API_URL}/terminais/auto/offline?hostname=${encodeURIComponent(terminalHostname)}&origem=pdv`;
    if (typeof navigator.sendBeacon === 'function') {
        navigator.sendBeacon(url);
        return;
    }
    fetch(url, { method: 'GET', keepalive: true }).catch(() => {});
}

if (!window.__cdsTerminalOfflineRegistrado) {
    window.__cdsTerminalOfflineRegistrado = true;
    window.addEventListener('pagehide', registrarTerminalOfflineSync);
    window.addEventListener('beforeunload', registrarTerminalOfflineSync);
}

function obterUsuarioLogadoPdv() {
    try {
        const user = JSON.parse(localStorage.getItem('user') || '{}');
        return {
            usuario_id: user.id || null,
            usuario_nome: String(user.nome || user.username || '').trim()
        };
    } catch (e) {
        return { usuario_id: null, usuario_nome: '' };
    }
}

async function autoRegistrarTerminal() {
    if (!deveRegistrarTerminalPdv()) {
        return;
    }

    try {
        if (window.electronAPI && typeof window.electronAPI.getTerminalInfo === 'function') {
            const info = window.electronAPI.getTerminalInfo();
            if (info && info.hostname) {
                terminalHostname = info.hostname;
                sessionStorage.setItem('cds_estacao_hostname', terminalHostname);
                sincronizarTerminalGlobalsPdv();
            }
        }

        if (!terminalHostname && typeof resolverHostnameEstacao === 'function') {
            terminalHostname = await resolverHostnameEstacao();
            sincronizarTerminalGlobalsPdv();
        }

        if (!terminalHostname) {
            const emElectron = typeof estaEmElectron === 'function' ? estaEmElectron() : Boolean(window.electronAPI);
            if (emElectron && tentativasRegistroTerminal < 16) {
                tentativasRegistroTerminal += 1;
                setTimeout(autoRegistrarTerminal, 500);
                return;
            }
            console.warn('PDV aberto, mas hostname da estação não foi detectado.');
            return;
        }

        tentativasRegistroTerminal = 0;
        console.log('Terminal PDV detectado:', terminalHostname);

        const headers = {};
        const token = localStorage.getItem('token');
        if (token) headers['Authorization'] = 'Bearer ' + token;

        const usuario = obterUsuarioLogadoPdv();

        $.ajax({
            url: `${API_URL}/terminais/auto`,
            method: 'GET',
            data: {
                hostname: terminalHostname,
                origem: 'pdv',
                usuario_id: usuario.usuario_id || undefined,
                usuario_nome: usuario.usuario_nome || undefined
            },
            headers: headers,
            success: function(terminal) {
                terminalId = terminal.id;
                terminalNome = String(terminal.nome || terminal.hostname || '').trim();
                sincronizarTerminalGlobalsPdv();
                console.log('Terminal PDV registrado:', terminal);
                try {
                    window.dispatchEvent(new CustomEvent('cds:terminal-registrado', { detail: { terminalId: terminalId } }));
                } catch (e) { /* ignore */ }
                if (typeof atualizarRotuloTerminalPdvSidebar === 'function') {
                    atualizarRotuloTerminalPdvSidebar();
                }
                if (typeof verificarStatusCaixa === 'function') {
                    verificarStatusCaixa();
                }
            },
            error: function(xhr) {
                console.warn('Erro ao registrar terminal PDV:', xhr.status, xhr.responseText);
                terminalId = null;
            }
        });

        if (!intervaloHeartbeatTerminal) {
            intervaloHeartbeatTerminal = setInterval(autoRegistrarTerminal, HEARTBEAT_TERMINAL_MS);
        }
    } catch (err) {
        console.error('Erro ao detectar terminal PDV:', err);
        terminalId = null;
    }
}

function terminalPdvRegistrado() {
    return Number.isInteger(terminalId) && terminalId > 0;
}

function aguardarTerminalPdv(callback, tentativas = 0) {
    if (terminalPdvRegistrado()) {
        callback(true);
        return;
    }
    if (tentativas >= 40) {
        callback(false);
        return;
    }
    setTimeout(() => aguardarTerminalPdv(callback, tentativas + 1), 500);
}

window.terminalPdvRegistrado = terminalPdvRegistrado;
window.aguardarTerminalPdv = aguardarTerminalPdv;
window.sincronizarTerminalGlobalsPdv = sincronizarTerminalGlobalsPdv;
sincronizarTerminalGlobalsPdv();

function nomePerfilUsuario(usuario) {
    const perfil = String(usuario?.perfil || usuario?.nivel || usuario?.permissao || '')
        .trim()
        .toUpperCase();

    if (perfil === 'SUPER_ADMIN') return 'SUPER ADMIN';
    if (perfil === 'ADMIN') return 'ADMIN';
    if (perfil === 'OPERADOR' || perfil === 'USUARIO') return 'OPERADOR';

    return perfil || 'USUÁRIO';
}

function mostrarModalAutorizacaoSupervisor(onAuthorized, onCancel) {
    $('#modal-container').html(`
        <div class="modal fade" id="supervisorAuthModal" tabindex="-1" aria-hidden="true">
            <div class="modal-dialog modal-sm modal-dialog-centered">
                <div class="modal-content border-0 shadow">
                    <div class="modal-header bg-primary">
                        <h5 class="modal-title text-white mb-0">Autorização de Desconto</h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Fechar"></button>
                    </div>
                    <div class="modal-body">
                        <p class="mb-3">Somente administrador ou supervisor pode aplicar desconto. Informe a senha de autorização.</p>
                        <div class="mb-3">
                            <label for="supervisorUsername" class="form-label">Usuário</label>
                            <input type="text" class="form-control" id="supervisorUsername" autocomplete="username">
                        </div>
                        <div class="mb-3">
                            <label for="supervisorPassword" class="form-label">Senha</label>
                            <input type="password" class="form-control" id="supervisorPassword" autocomplete="current-password">
                        </div>
                        <div id="supervisorAuthError" class="text-danger small mb-2" style="display:none;"></div>
                        <div class="d-grid gap-2">
                            <button type="button" class="btn btn-primary" id="supervisorAuthSubmit">Autorizar</button>
                            <button type="button" class="btn btn-secondary" data-bs-dismiss="modal" id="supervisorAuthCancel">Cancelar</button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `);

    const modalEl = document.getElementById('supervisorAuthModal');
    const modal = new bootstrap.Modal(modalEl, { backdrop: 'static' });
    let autorizado = false;
    modal.show();

    modalEl.addEventListener('hidden.bs.modal', function onHidden() {
        modalEl.removeEventListener('hidden.bs.modal', onHidden);
        if (!autorizado && typeof onCancel === 'function') {
            onCancel();
        }
    });

    $('#supervisorAuthSubmit').off('click').on('click', async function() {
        const username = $('#supervisorUsername').val().trim();
        const password = $('#supervisorPassword').val().trim();
        const errorEl = $('#supervisorAuthError');

        errorEl.hide();

        if (!username || !password) {
            errorEl.text('Informe usuário e senha.').show();
            return;
        }

        try {
            const response = await fetch(`${API_URL}/auth/supervisor/authorize`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ username, password })
            });

            const data = await response.json();

            if (!response.ok) {
                errorEl.text(data?.error || 'Erro ao autorizar supervisão.').show();
                return;
            }

            supervisorAuthToken = data.token;
            autorizado = true;
            modal.hide();

            if (typeof onAuthorized === 'function') {
                onAuthorized();
            }
        } catch (error) {
            errorEl.text('Falha na autorização. Tente novamente.').show();
            console.error('Erro de autorização de supervisor:', error);
        }
    });
}

async function processarPagamentoTEF(tipo, valor, parcelas = 1, opcoes = {}) {
    try {
        if (window.__tefPagamentoEmAndamento) {
            showNotification('Já existe um pagamento TEF em andamento.', 'warning');
            return null;
        }

        // TEF desabilitado: não chama /tef/pagar, não abre modal e não exige provedor.
        const tefLigado = await obterTefHabilitadoConfig();
        if (!tefLigado) {
            return {
                sucesso: false,
                aprovado: false,
                codigo: 'TEF_DESABILITADO',
                mensagem: 'TEF está desabilitado na configuração.',
                status: 'negado'
            };
        }

        window.__tefPagamentoEmAndamento = true;

        const tipoTef = TefFluxoPagamento.normalizarTipoTef(tipo);
        const ehPixTef = TefFluxoPagamento.ehPagamentoPixTef(tipoTef);

        showNotification(
            ehPixTef ? 'Gerando PIX TEF...' : 'Processando pagamento TEF...',
            'info'
        );

        const valorReais = (typeof ValorMonetarioPdv !== 'undefined')
            ? ValorMonetarioPdv.arredondar(valor)
            : Math.round((Number(valor) + Number.EPSILON) * 100) / 100;
        const idempotencyKey = opcoes.idempotency_key
            || `pdv-${tipoTef}-${valorReais.toFixed(2)}-${Date.now()}`;

        console.log('CHAMANDO TEF:', { tipo, tipoTef, valor: valorReais, parcelas, idempotencyKey });

        const response = await fetch(`${API_URL}/tef/pagar`, {
            method: 'POST',
            headers: headersPedidoPdv(),
            body: JSON.stringify({
                tipo: tipoTef,
                valor: valorReais,
                parcelas: Number(parcelas || 1),
                venda_id: opcoes.venda_id || null,
                idempotency_key: idempotencyKey
            })
        });

        const data = await response.json();

        console.log('RETORNO TEF:', data);

        if (response.status === 409 && data.codigo === 'TRANSACAO_DUPLICADA') {
            if (data.transacao_id && (data.aprovado || data.status === 'aprovado')) {
                showNotification('Pagamento TEF já autorizado.', 'info');
                return data;
            }
            throw new Error(data.mensagem || 'Transação TEF duplicada.');
        }

        if (!response.ok) {
            const falha = {
                sucesso: false,
                aprovado: false,
                status: data.status || (data.codigo === 'TIMEOUT' || data.tipo_erro === 'timeout' ? 'timeout' : 'erro'),
                codigo: data.codigo || data.code || 'ERRO',
                tipo_erro: data.tipo_erro || null,
                mensagem: data.mensagem || data.error || 'Erro ao processar TEF.',
                transacao_id: data.transacao_id || null
            };
            showNotification(falha.mensagem, 'danger');
            return falha;
        }

        const aprovado = data.aprovado === true || data.status === 'aprovado';

        if (!aprovado) {
            showNotification(data.mensagem || 'Pagamento TEF não aprovado.', 'warning');
            return {
                ...data,
                sucesso: false,
                aprovado: false
            };
        }

        if (ehPixTef && opcoes.encerrarModalPix !== true) {
            if (typeof window.fecharModalValorDiretoPdv === 'function') {
                window.fecharModalValorDiretoPdv();
            }
            await mostrarModalPixTefPDV(data, valor);
        }

        showNotification(ehPixTef ? 'PIX TEF aprovado.' : 'Pagamento TEF aprovado.', 'success');

        try {
            await fetch(`${API_URL}/impressao/tef`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    comprovante_cliente: data.comprovante_cliente || data.comprovanteCliente,
                    comprovante_estabelecimento: data.comprovante_estabelecimento || data.comprovanteLoja
                })
            });

            console.log('Comprovante TEF enviado para impressão.');
        } catch (printError) {
            console.error('Erro impressão TEF:', printError);
        }

        return data;

    } catch (error) {
        console.error('Erro TEF:', error);
        const timeout = error && error.message && String(error.message).toLowerCase().includes('timeout');
        showNotification(error.message || 'Erro ao processar TEF.', 'danger');
        return {
            sucesso: false,
            aprovado: false,
            status: timeout ? 'timeout' : 'erro',
            codigo: timeout ? 'TIMEOUT' : 'ERRO',
            tipo_erro: timeout ? 'timeout' : 'erro',
            mensagem: error.message || 'Erro ao processar TEF.'
        };
    } finally {
        window.__tefPagamentoEmAndamento = false;
    }
}

function rotuloFormaRecebimentoNaoFiscal(forma) {
    const f = String(forma || '').toLowerCase().trim();
    if (f === 'pix') return 'PIX';
    if (f === 'dinheiro' || f === 'cash' || f === 'especie' || f === 'espécie') return 'Dinheiro';
    if (f.includes('credito') || f === 'credito') return 'Cartão de Crédito';
    if (f.includes('debito') || f === 'debito') return 'Cartão de Débito';
    if (f === 'cartao' || f.includes('cartao')) return 'Cartão';
    if (f === 'prazo') return 'A Prazo';
    return forma ? String(forma) : '—';
}

function isFormaDinheiroNaoFiscal(forma) {
    const f = String(forma || '').toLowerCase().trim();
    return f === 'dinheiro' || f === 'cash' || f === 'especie' || f === 'espécie';
}

/**
 * Resolve a única forma já escolhida para a parcela não fiscal.
 * Retorna null apenas se não for possível inferir (mantém seletor legado).
 */
function resolverFormaPagamentoNaoFiscalConhecida(opcoes = {}) {
    const mistos = Array.isArray(opcoes.pagamentosMistos) ? opcoes.pagamentosMistos : [];
    if (mistos.length > 0) {
        const formas = mistos
            .map((p) => String(p.forma_pagamento || p.forma || '').toLowerCase().trim())
            .filter(Boolean);
        const unicas = [...new Set(formas)];
        if (unicas.length === 1) return unicas[0];
        const dinheiro = mistos.find((p) => isFormaDinheiroNaoFiscal(p.forma_pagamento || p.forma));
        if (dinheiro) return String(dinheiro.forma_pagamento || dinheiro.forma).toLowerCase().trim();
    }

    const candidata = String(
        opcoes.formaPagamento
        || opcoes.forma_pagamento
        || formaPagamentoSelecionadaPDV
        || ''
    ).toLowerCase().trim();

    if (candidata && candidata !== 'misto') return candidata;
    return null;
}

/**
 * Sprint 3.11UX — confirmação inteligente do pagamento não fiscal.
 * Se a forma já foi escolhida, apenas confirma (não pergunta de novo).
 */
function abrirModalPagamentoNaoFiscal(valor, onConfirm, onCancel, formaPredefinida) {
    const valorNum = Number(valor);
    const formaConhecida = formaPredefinida
        ? String(formaPredefinida).toLowerCase().trim()
        : resolverFormaPagamentoNaoFiscalConhecida({
            pagamentosMistos,
            formaPagamento: formaPagamentoSelecionadaPDV
        });
    const modoConfirmacao = Boolean(formaConhecida);

    // CDS-PDV-CORRECAO-STATUS-FISCAL-HANDOFF-01 — nunca confirmar valor zero/ inválido.
    if (!Number.isFinite(valorNum) || valorNum <= 0) {
        showNotification(
            Number.isFinite(valorNum) && valorNum < 0
                ? 'Saldo não fiscal inconsistente. A cobrança foi interrompida.'
                : 'Não há valor não fiscal pendente para cobrança.',
            Number.isFinite(valorNum) && valorNum < 0 ? 'danger' : 'info'
        );
        if (typeof onCancel === 'function') {
            onCancel();
        }
        return;
    }

    const rotuloForma = rotuloFormaRecebimentoNaoFiscal(formaConhecida || 'pix');
    const corpoConfirmacao = modoConfirmacao
        ? `
            <p class="text-muted mb-2">
                ${isFormaDinheiroNaoFiscal(formaConhecida)
                    ? 'Confirme o dinheiro fora da NFC-e (parcela não fiscal). Eventual complemento do dinheiro já entrou no passo fiscal anterior.'
                    : 'Confirme o recebimento da parcela não fiscal.'}
            </p>
            <h4 class="text-center mb-3">Valor: ${formatCurrency(valorNum)}</h4>
            <div class="p-3 bg-light rounded text-center mb-2">
                <small class="text-muted d-block mb-1">Forma de recebimento</small>
                <strong class="fs-5">${rotuloForma}</strong>
            </div>
            ${isFormaDinheiroNaoFiscal(formaConhecida) ? `
            <div id="nao-fiscal-dinheiro-area" class="mt-3 p-3 bg-light rounded">
                <label for="nao-fiscal-valor-recebido" class="form-label fw-bold">Valor Recebido:</label>
                <input type="number" step="0.01" class="form-control form-control-lg text-end" id="nao-fiscal-valor-recebido" placeholder="0,00">
                <div class="mt-2">
                    <span class="fw-bold text-success">Troco: </span>
                    <span id="nao-fiscal-troco">${formatCurrency(0)}</span>
                </div>
            </div>` : ''}
        `
        : `
            <p class="text-muted mb-2">Itens não fiscais — conta pessoa física, sem TEF.</p>
            <h4 class="text-center mb-3">Valor: ${formatCurrency(valorNum)}</h4>
            <div class="payment-methods mb-3 d-flex flex-wrap gap-2">
                <button type="button" class="nao-fiscal-method-btn btn btn-outline-primary active" data-pagamento="pix">PIX PF</button>
                <button type="button" class="nao-fiscal-method-btn btn btn-outline-primary" data-pagamento="dinheiro">Dinheiro</button>
                <button type="button" class="nao-fiscal-method-btn btn btn-outline-primary" data-pagamento="cartao">Cartão PF</button>
            </div>
            <div id="nao-fiscal-dinheiro-area" style="display:none;" class="mt-3 p-3 bg-light rounded">
                <label for="nao-fiscal-valor-recebido" class="form-label fw-bold">Valor Recebido:</label>
                <input type="number" step="0.01" class="form-control form-control-lg text-end" id="nao-fiscal-valor-recebido" placeholder="0,00">
                <div class="mt-2">
                    <span class="fw-bold text-success">Troco: </span>
                    <span id="nao-fiscal-troco">${formatCurrency(0)}</span>
                </div>
            </div>
        `;

    const modalHtml = `
        <div class="modal fade" id="pagamentoNaoFiscalModal" tabindex="-1" aria-hidden="true">
            <div class="modal-dialog">
                <div class="modal-content">
                    <div class="modal-header">
                        <h5 class="modal-title">${modoConfirmacao ? 'Pagamento Não Fiscal' : 'Pagamento Não Fiscal (PF)'}</h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                    </div>
                    <div class="modal-body">
                        ${corpoConfirmacao}
                    </div>
                    <div class="modal-footer">
                        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancelar</button>
                        <button type="button" class="btn btn-primary" id="confirmar-pagamento-nao-fiscal">Confirmar</button>
                    </div>
                </div>
            </div>
        </div>
    `;

    $('#modal-container').html(modalHtml);

    const modalEl = document.getElementById('pagamentoNaoFiscalModal');
    const modal = new bootstrap.Modal(modalEl);
    let formaSelecionada = formaConhecida || 'pix';
    let confirmado = false;

    function atualizarTrocoNaoFiscal() {
        const recebido = parseFloat($('#nao-fiscal-valor-recebido').val()) || 0;
        const troco = Math.max(0, recebido - valorNum);
        $('#nao-fiscal-troco').text(formatCurrency(troco));
    }

    function selecionarFormaNaoFiscal(tipo) {
        formaSelecionada = tipo;
        $('.nao-fiscal-method-btn').removeClass('active btn-primary').addClass('btn-outline-primary');
        $(`.nao-fiscal-method-btn[data-pagamento="${tipo}"]`).removeClass('btn-outline-primary').addClass('active btn-primary');

        if (isFormaDinheiroNaoFiscal(tipo)) {
            $('#nao-fiscal-dinheiro-area').show();
            $('#nao-fiscal-valor-recebido').val(valorNum.toFixed(2));
            atualizarTrocoNaoFiscal();
        } else {
            $('#nao-fiscal-dinheiro-area').hide();
        }
    }

    modalEl.addEventListener('hidden.bs.modal', function handler() {
        modalEl.removeEventListener('hidden.bs.modal', handler);
        if (!confirmado && typeof onCancel === 'function') {
            onCancel();
        }
    }, { once: true });

    if (!modoConfirmacao) {
        $('.nao-fiscal-method-btn').off('click').on('click', function () {
            selecionarFormaNaoFiscal($(this).data('pagamento'));
        });
    }

    function confirmarPagamentoNaoFiscal() {
        if (confirmado) return;
        if (isFormaDinheiroNaoFiscal(formaSelecionada)) {
            const $recebido = $('#nao-fiscal-valor-recebido');
            if ($recebido.length) {
                const recebido = parseFloat($recebido.val()) || 0;
                if (recebido + 0.009 < valorNum) {
                    showNotification('Valor recebido insuficiente para o pagamento não fiscal.', 'warning');
                    $recebido.trigger('focus').trigger('select');
                    return;
                }
            }
        }

        confirmado = true;
        const botao = document.getElementById('confirmar-pagamento-nao-fiscal');
        if (botao) botao.disabled = true;
        modal.hide();
        if (typeof onConfirm === 'function') {
            onConfirm({
                forma_pagamento: formaSelecionada,
                valor: valorNum
            });
        }
    }

    $('#nao-fiscal-valor-recebido').off('input').on('input', atualizarTrocoNaoFiscal);
    $('#confirmar-pagamento-nao-fiscal').off('click').on('click', confirmarPagamentoNaoFiscal);

    modalEl.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter') return;
        const ativo = document.activeElement;
        if (ativo && (
            ativo.getAttribute('data-bs-dismiss') === 'modal'
            || ativo.classList.contains('btn-close')
            || ativo.classList.contains('btn-secondary')
        )) {
            return;
        }
        e.preventDefault();
        e.stopPropagation();
        confirmarPagamentoNaoFiscal();
    });

    modalEl.addEventListener('shown.bs.modal', function focarAoAbrir() {
        modalEl.removeEventListener('shown.bs.modal', focarAoAbrir);
        if (modoConfirmacao && isFormaDinheiroNaoFiscal(formaSelecionada) && $('#nao-fiscal-valor-recebido').length) {
            $('#nao-fiscal-valor-recebido').trigger('focus').trigger('select');
            return;
        }
        $('#confirmar-pagamento-nao-fiscal').trigger('focus');
    });

    modal.show();
    if (modoConfirmacao) {
        if (isFormaDinheiroNaoFiscal(formaSelecionada) && $('#nao-fiscal-valor-recebido').length) {
            $('#nao-fiscal-valor-recebido').val(valorNum.toFixed(2));
            atualizarTrocoNaoFiscal();
        }
    } else {
        selecionarFormaNaoFiscal('pix');
    }
}

function resumirParcelasConfirmacaoFiscalManual(parcelas) {
    const lista = Array.isArray(parcelas) ? parcelas : [];
    let eletronico = 0;
    let dinheiro = 0;
    const formasEletronicas = new Set();
    for (const parcela of lista) {
        const valor = Number(parcela && parcela.valor || 0);
        if (!(valor > 0)) continue;
        const forma = normalizarFormaPagamentoTEF(parcela && parcela.forma_pagamento);
        if (forma === 'dinheiro' || forma === 'especie' || forma === 'cash') {
            dinheiro += valor;
            continue;
        }
        if (formaPagamentoUsaTEF(forma)) {
            eletronico += valor;
            formasEletronicas.add(
                forma.includes('pix') ? 'PIX'
                    : (forma.includes('credito') ? 'Crédito'
                        : (forma.includes('debito') ? 'Débito' : 'Cartão'))
            );
        }
    }
    return {
        eletronico: Math.round((eletronico + Number.EPSILON) * 100) / 100,
        dinheiro: Math.round((dinheiro + Number.EPSILON) * 100) / 100,
        rotuloEletronico: [...formasEletronicas].join(' / ') || 'eletrônico'
    };
}

function extrairReferenciaComposicaoParaModal(avaliacao) {
    const apresentacao = avaliacao && avaliacao.composicao_fiscal;
    const documento = avaliacao && avaliacao.documento_fiscal;
    const refDoc = documento && documento.referencia;
    // Documento.referencia já traz F final (eletrônico + complemento) e NF residual.
    const fiscal = Number(
        (refDoc && refDoc.valor_fiscal_referencia)
        ?? (apresentacao && apresentacao.valor_fiscal)
        ?? (documento && documento.valor_fiscal)
        ?? (avaliacao && avaliacao.valor_fiscal_referencia)
        ?? 0
    );
    const naoFiscal = Number(
        (refDoc && refDoc.valor_nao_fiscal_referencia)
        ?? (apresentacao && apresentacao.valor_nao_fiscal)
        ?? (documento && documento.valor_nao_fiscal)
        ?? (avaliacao && avaliacao.valor_nao_fiscal_referencia)
        ?? 0
    );
    const complemento = Number(
        (refDoc && refDoc.complemento_dinheiro_utilizado)
        ?? (documento && documento.complemento_dinheiro_utilizado)
        ?? (apresentacao && apresentacao.complemento_dinheiro_utilizado)
        ?? (avaliacao && avaliacao.complemento_dinheiro_utilizado)
        ?? 0
    );
    // Se a API ainda devolveu só o eletrônico inicial, reconstruir F = eletrônico + complemento.
    let fiscalFinal = Math.round((fiscal + Number.EPSILON) * 100) / 100;
    let naoFiscalFinal = Math.round((naoFiscal + Number.EPSILON) * 100) / 100;
    const complementoFinal = Math.round((complemento + Number.EPSILON) * 100) / 100;
    const fiscalInicial = Number(
        (refDoc && refDoc.valor_fiscal_referencia_inicial)
        ?? (avaliacao && avaliacao.valor_fiscal_referencia)
        ?? 0
    );
    if (
        complementoFinal > 0.009
        && fiscalInicial > 0.009
        && Math.abs(fiscalFinal - fiscalInicial) < 0.009
    ) {
        fiscalFinal = Math.round((fiscalInicial + complementoFinal + Number.EPSILON) * 100) / 100;
        const naoInicial = Number(
            (refDoc && refDoc.valor_nao_fiscal_referencia_inicial)
            ?? (avaliacao && avaliacao.valor_nao_fiscal_referencia)
            ?? naoFiscalFinal
        );
        if (naoInicial > 0.009) {
            naoFiscalFinal = Math.max(
                0,
                Math.round((naoInicial - complementoFinal + Number.EPSILON) * 100) / 100
            );
        }
    }
    return {
        fiscal: fiscalFinal,
        naoFiscal: naoFiscalFinal,
        complemento: complementoFinal
    };
}

function montarOpcoesConfirmacaoFiscalManual({
    tefHabilitado,
    totalFiscal,
    totalNaoFiscal,
    parcelas,
    referenciaComposicao
} = {}) {
    const resumo = resumirParcelasConfirmacaoFiscalManual(parcelas);
    const ref = referenciaComposicao || {};
    const temRefComposicao = Number(ref.fiscal || 0) > 0.009 || Number(ref.naoFiscal || 0) > 0.009;

    // Preferir composição oficial (eletrônico + complemento). Evita tratar todo o dinheiro como fiscal.
    let complemento = Number(ref.complemento || 0);
    if (!(complemento > 0.009) && temRefComposicao && resumo.eletronico > 0.009) {
        complemento = Math.max(
            0,
            Math.round((Number(ref.fiscal || 0) - resumo.eletronico + Number.EPSILON) * 100) / 100
        );
    }
    if (!(complemento > 0.009) && !temRefComposicao) {
        // Sem composição: nunca assumir (totalFiscal − eletrônico) quando há dinheiro informado.
        complemento = 0;
    }

    const fiscal = temRefComposicao
        ? Number(ref.fiscal || 0)
        : Math.round((resumo.eletronico + complemento + Number.EPSILON) * 100) / 100;
    const dinheiroNaoFiscal = temRefComposicao
        ? Number(ref.naoFiscal || 0)
        : Math.max(
            0,
            Math.round((resumo.dinheiro - complemento + Number.EPSILON) * 100) / 100
        );

    const linhas = [];
    if (resumo.eletronico > 0.009) {
        linhas.push(
            `<div class="d-flex justify-content-between"><span>Recebido via ${resumo.rotuloEletronico}</span><strong>${formatCurrency(resumo.eletronico)}</strong></div>`
        );
    }
    if (complemento > 0.009) {
        linhas.push(
            `<div class="d-flex justify-content-between"><span>Complemento em dinheiro (NFC-e)</span><strong>${formatCurrency(complemento)}</strong></div>`
        );
    }
    if (dinheiroNaoFiscal > 0.009) {
        linhas.push(
            `<div class="small text-muted mt-2 mb-0">Em seguida: dinheiro fora da NFC-e ${formatCurrency(dinheiroNaoFiscal)}.</div>`
        );
    }

    const texto = tefHabilitado
        ? 'Confirme que o valor fiscal foi recebido.'
        : (
            resumo.eletronico > 0.009
                ? 'TEF do CDS desligado. Confirme o recebimento eletrônico na maquininha/PIX. O dinheiro fora da NFC-e será confirmado no próximo passo.'
                : 'TEF do CDS desligado. Confirme que o pagamento fiscal foi recebido.'
        );

    const valorConfirmacao = fiscal > 0.009
        ? fiscal
        : (resumo.eletronico > 0.009 ? resumo.eletronico : Number(totalFiscal || 0));

    return {
        valorConfirmacao,
        valorFiscalEfetivo: valorConfirmacao,
        valorNaoFiscalEfetivo: dinheiroNaoFiscal,
        titulo: 'Confirmação de recebimento',
        texto,
        detalheHtml: linhas.length
            ? `<div class="border rounded p-3 bg-light mt-3">${linhas.join('')}</div>`
            : ''
    };
}

function abrirModalConfirmacaoFiscalManual(valor, onConfirm, onCancel, opcoes) {
    const valorNum = Number(valor || 0);
    const valorConfirmacao = Number(
        opcoes && opcoes.valorConfirmacao != null ? opcoes.valorConfirmacao : valorNum
    );

    if (valorNum <= 0 && valorConfirmacao <= 0) {
        if (typeof onConfirm === 'function') {
            onConfirm();
        }
        return;
    }

    const valorExibido = valorConfirmacao > 0 ? valorConfirmacao : valorNum;
    const rotuloValor = valorNum > 0 ? 'Valor fiscal (NFC-e)' : 'Valor recebido';
    const titulo = (opcoes && opcoes.titulo) || 'Confirmação de Recebimento';
    const texto = (opcoes && opcoes.texto)
        || 'Confirme que o valor foi recebido (maquininha, PIX ou dinheiro).';
    const detalheHtml = (opcoes && opcoes.detalheHtml) || '';

    const modalHtml = `
        <div class="modal fade" id="confirmacaoFiscalManualModal" tabindex="-1" aria-hidden="true">
            <div class="modal-dialog">
                <div class="modal-content">
                    <div class="modal-header">
                        <h5 class="modal-title">${titulo}</h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                    </div>
                    <div class="modal-body">
                        <p class="mb-3">${texto}</p>
                        <h4 class="text-center mb-0">${rotuloValor}: ${formatCurrency(valorExibido)}</h4>
                        ${detalheHtml}
                    </div>
                    <div class="modal-footer">
                        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancelar</button>
                        <button type="button" class="btn btn-primary" id="confirmar-recebimento-fiscal-manual">Confirmar recebimento</button>
                    </div>
                </div>
            </div>
        </div>
    `;

    $('#modal-container').html(modalHtml);

    const modalEl = document.getElementById('confirmacaoFiscalManualModal');
    const modal = new bootstrap.Modal(modalEl);
    let confirmado = false;
    let estadoClique = { consumido: false };

    modalEl.addEventListener('hidden.bs.modal', function handler() {
        modalEl.removeEventListener('hidden.bs.modal', handler);
        if (!confirmado && typeof onCancel === 'function') {
            onCancel();
        }
    }, { once: true });

    function confirmarRecebimento() {
        const clique = window.TefFluxoPagamento
            && typeof TefFluxoPagamento.consumirCliqueConfirmacao === 'function'
            ? TefFluxoPagamento.consumirCliqueConfirmacao(estadoClique)
            : { aceito: !estadoClique.consumido, estado: { consumido: true } };
        estadoClique = clique.estado;
        if (!clique.aceito) return;
        confirmado = true;
        const botao = document.getElementById('confirmar-recebimento-fiscal-manual');
        if (botao) botao.disabled = true;
        modal.hide();
        if (typeof onConfirm === 'function') {
            onConfirm();
        }
    }

    $('#confirmar-recebimento-fiscal-manual').off('click').on('click', confirmarRecebimento);

    modalEl.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        e.stopPropagation();
        confirmarRecebimento();
    });

    modal.show();
}

async function obterModoConfirmacaoFiscal() {
    try {
        const response = await fetch(`${API_URL}/configuracoes-avancadas/confirmacao-fiscal`, {
            method: 'GET',
            headers: {
                Authorization: `Bearer ${localStorage.getItem('token') || ''}`
            }
        });

        if (!response.ok) {
            return 'TEF';
        }

        const data = await response.json();
        const modo = String(data.modo_confirmacao_fiscal || 'TEF').toUpperCase().trim();
        return modo === 'MANUAL' ? 'MANUAL' : 'TEF';
    } catch (error) {
        console.error('Erro ao obter modo de confirmação fiscal:', error);
        return 'TEF';
    }
}

async function obterTefHabilitadoConfig() {
    try {
        const response = await fetch(`${API_URL}/tef/fluxo-pdv`, {
            method: 'GET',
            headers: {
                Authorization: `Bearer ${localStorage.getItem('token')}`
            }
        });
        if (!response.ok) return false;
        const fluxo = await response.json();
        return fluxo.tefHabilitado === true;
    } catch (error) {
        console.error('Erro ao verificar configuração TEF:', error);
        return false;
    }
}

function pagamentoMistoExigeTef(pagamentos) {
    return (pagamentos || []).some((pagamento) =>
        formaPagamentoUsaTEF(normalizarFormaPagamentoTEF(pagamento.forma_pagamento))
    );
}

async function confirmarRecebimentoFiscalManual(valorFiscal, opcoes) {
    await new Promise((resolve, reject) => {
        abrirModalConfirmacaoFiscalManual(
            valorFiscal,
            resolve,
            () => reject(new Error('Confirmação de recebimento fiscal cancelada.')),
            opcoes
        );
    });
}

/** Alinhado ao Motor F×NF (PDV-MULTIEMPRESA-08): bucket exclusivo, sem cruzamento. */
function distribuirQuantidadeVendaLocal(quantidadeVendida, saldoFiscal, saldoNaoFiscal, vendaFiscal = false) {
    quantidadeVendida = Number(quantidadeVendida || 0);
    saldoFiscal = Number(saldoFiscal || 0);
    saldoNaoFiscal = Number(saldoNaoFiscal || 0);
    const priorizarFiscal = vendaFiscal === true;
    const estoqueTotal = saldoFiscal + saldoNaoFiscal;

    if (!(quantidadeVendida > 0)) {
        return { sucesso: true, quantidadeFiscal: 0, quantidadeNaoFiscal: 0, estoqueTotal };
    }

    if (priorizarFiscal) {
        if (quantidadeVendida > saldoFiscal + 1e-9) {
            return { sucesso: false, estoqueTotal, disponivelBucket: saldoFiscal };
        }
        return {
            sucesso: true,
            quantidadeFiscal: quantidadeVendida,
            quantidadeNaoFiscal: 0,
            estoqueTotal
        };
    }

    if (quantidadeVendida > saldoNaoFiscal + 1e-9) {
        return { sucesso: false, estoqueTotal, disponivelBucket: saldoNaoFiscal };
    }
    return {
        sucesso: true,
        quantidadeFiscal: 0,
        quantidadeNaoFiscal: quantidadeVendida,
        estoqueTotal
    };
}

function calcularDistribuicaoFiscalLocal(itens, vendaFiscal = false) {
    let totalFiscal = 0;
    let totalNaoFiscal = 0;
    const itensDistribuidos = [];

    for (const item of itens) {
        const produto = produtosDisponiveis.find(
            (p) => Number(p.id) === Number(item.produto_id || item.id)
        );
        const saldos = pdvResolverSaldosProduto(produto || {});
        const qtdVenda = Number(item.quantidade || 0);
        const qtdEstoque = item.quantidade_estoque != null && item.quantidade_estoque !== ''
            ? Number(item.quantidade_estoque)
            : qtdVenda;
        const controlaEstoque = produtoControlaEstoquePdv(produto);
        const saldoFiscalMotor = controlaEstoque ? saldos.saldo_fiscal : qtdEstoque;
        const saldoNaoFiscalMotor = controlaEstoque ? saldos.saldo_nao_fiscal : qtdEstoque;
        const resultado = distribuirQuantidadeVendaLocal(
            qtdEstoque,
            saldoFiscalMotor,
            saldoNaoFiscalMotor,
            vendaFiscal
        );

        if (!resultado.sucesso) {
            const disp = resultado.disponivelBucket != null
                ? resultado.disponivelBucket
                : resultado.estoqueTotal;
            return {
                sucesso: false,
                error: `Saldo insuficiente para ${produto?.nome || 'produto'}. Disponível no bucket: ${disp}`
            };
        }

        const precoUnitario = Number(item.preco_unitario || 0);
        const subtotalVenda = Number((qtdVenda * precoUnitario).toFixed(2));
        let valorFiscal;
        let valorNaoFiscal;

        if (qtdEstoque > 0 && qtdEstoque !== qtdVenda) {
            const ratioFiscal = resultado.quantidadeFiscal / qtdEstoque;
            valorFiscal = Number((subtotalVenda * ratioFiscal).toFixed(2));
            valorNaoFiscal = Number((subtotalVenda - valorFiscal).toFixed(2));
        } else {
            valorFiscal = Number((resultado.quantidadeFiscal * precoUnitario).toFixed(2));
            valorNaoFiscal = Number((resultado.quantidadeNaoFiscal * precoUnitario).toFixed(2));
        }

        totalFiscal += valorFiscal;
        totalNaoFiscal += valorNaoFiscal;

        itensDistribuidos.push({
            produto_id: item.produto_id || item.id,
            quantidade_fiscal: resultado.quantidadeFiscal,
            quantidade_nao_fiscal: resultado.quantidadeNaoFiscal,
            valor_fiscal: valorFiscal,
            valor_nao_fiscal: valorNaoFiscal
        });
    }

    return {
        sucesso: true,
        valor_fiscal: Number(totalFiscal.toFixed(2)),
        valor_nao_fiscal: Number(totalNaoFiscal.toFixed(2)),
        itens: itensDistribuidos
    };
}

/**
 * Pré-cálculo fiscal (Hotfix 3.11A + RC7.10.1): envia pagamentos e
 * desconto/acréscimo para o backend aplicar Valor Fiscal Líquido oficial.
 * Não converte / não resume o vetor — payload original do operador.
 */
async function precalcularDistribuicaoFiscalVenda(
    itens,
    vendaFiscal = false,
    pagamentos = [],
    desconto = 0,
    acrescimo = 0,
    extras = {}
) {
    const pagamentosPayload = Array.isArray(pagamentos) ? pagamentos : [];
    try {
        const headers = {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${localStorage.getItem('token') || ''}`
        };
        if (window.CdsEmpresaContexto && typeof CdsEmpresaContexto.headersJson === 'function') {
            const extra = CdsEmpresaContexto.headersJson();
            if (extra['X-Empresa-Id']) headers['X-Empresa-Id'] = extra['X-Empresa-Id'];
        }
        const response = await fetch(`${API_URL}/vendas/pre-calcular-distribuicao`, {
            method: 'POST',
            headers,
            body: JSON.stringify(getTerminalRequestData({
                itens,
                emitir_fiscal: vendaFiscal,
                pagamentos: pagamentosPayload,
                desconto: Number(desconto || 0),
                acrescimo: Number(acrescimo || 0),
                pedido_id: extras.pedidoId || undefined,
                total: extras.total
            }))
        });

        const data = await response.json().catch(() => ({}));

        if (response.ok && data.sucesso) {
            return { ...data, liquido_aplicado_backend: true };
        }

        if (!response.ok && data.error) {
            return { sucesso: false, error: data.error };
        }
    } catch (error) {
        console.warn('Falha na API pre-calcular-distribuicao, usando cálculo local:', error);
    }

    return calcularDistribuicaoFiscalLocal(itens, vendaFiscal);
}

/**
 * Fallback local — espelho do cálculo oficial backend/services/vendas/valorFiscalLiquido.js
 * (RC7.10.1). Usado só se o pré-cálculo remoto falhar.
 */
function aplicarDescontoProporcionalDistribuicao(distribuicao, subtotal, desconto, acrescimo = 0) {
    const brutoFiscal = Number(distribuicao?.valor_fiscal || 0);
    const brutoNaoFiscal = Number(distribuicao?.valor_nao_fiscal || 0);
    const subtotalNum = Number(subtotal || 0) > 0
        ? Number(subtotal || 0)
        : Math.round((brutoFiscal + brutoNaoFiscal) * 100) / 100;
    const descontoNum = Math.max(0, Number(desconto || 0));
    const acrescimoNum = Math.max(0, Number(acrescimo || 0));
    const totalLiquido = Math.max(0, Math.round((subtotalNum - descontoNum + acrescimoNum) * 100) / 100);

    if (subtotalNum <= 0 || (descontoNum <= 0 && acrescimoNum <= 0) || totalLiquido === subtotalNum) {
        return {
            valor_fiscal: brutoFiscal,
            valor_nao_fiscal: brutoNaoFiscal
        };
    }

    const fator = totalLiquido / subtotalNum;
    let valorFiscal = Math.round(brutoFiscal * fator * 100) / 100;
    let valorNaoFiscal = Math.round(brutoNaoFiscal * fator * 100) / 100;
    const diff = Math.round((totalLiquido - valorFiscal - valorNaoFiscal) * 100) / 100;

    if (diff !== 0) {
        if (valorFiscal >= valorNaoFiscal) {
            valorFiscal = Math.round((valorFiscal + diff) * 100) / 100;
        } else {
            valorNaoFiscal = Math.round((valorNaoFiscal + diff) * 100) / 100;
        }
    }

    return {
        valor_fiscal: valorFiscal,
        valor_nao_fiscal: valorNaoFiscal
    };
}

async function processarVendaFiscalManual(dadosVenda, valorFiscal, opcoes) {
    try {
        await confirmarRecebimentoFiscalManual(valorFiscal, opcoes || {});
        pagamentoFiscalAtual = { manual: true, valor: valorFiscal };
        return { sucesso: true };
    } catch (error) {
        console.error('Erro na confirmação fiscal manual:', error);
        pagamentoFiscalAtual = null;
        return { sucesso: false, erro: error.message };
    }
}

async function processarVendaFiscalNaoFiscal(dadosVenda, totalFiscal) {
    try {
        const formaFiscal = obterFormaPagamentoFiscal();
        const retorno = await processarPagamentoTEF(formaFiscal, totalFiscal, 1);

        if (!retorno || !(retorno.aprovado === true || retorno.status === 'aprovado')) {
            throw new Error('Pagamento fiscal não aprovado.');
        }

        pagamentoFiscalAtual = retorno;

        dadosVenda.pagamentoFiscal = {
            valor: totalFiscal,
            nsu: retorno.nsu,
            autorizacao: retorno.autorizacao,
            transacao_id: retorno.transacao_id
        };

        return { sucesso: true, tefFiscal: retorno };
    } catch (error) {
        console.error('Erro ao processar pagamento fiscal:', error);
        pagamentoFiscalAtual = null;
        return { sucesso: false, erro: error.message };
    }
}

function normalizarFormaPagamentoTEF(forma) {
    return TefFluxoPagamento.normalizarFormaPagamentoTEF(forma);
}

function formaPagamentoUsaTEF(forma) {
    return TefFluxoPagamento.formaPagamentoUsaTEF(forma);
}

function formaPagamentoGravacaoFiscalPDV(forma) {
    return TefFluxoPagamento.formaPagamentoGravacaoFiscal(forma);
}

function formaClassificadaDasParcelas(parcelas, alternativa) {
    const api = window.ClassificacaoModalidadePagamento;
    if (!api || typeof api.classificarFormaPagamento !== 'function') return alternativa;
    const forma = api.classificarFormaPagamento(parcelas);
    if (!forma) return alternativa;
    return forma;
}

function deveEnviarPagamentosProcessadosPdv(totalFiscal, totalNaoFiscal) {
    return Number(totalFiscal || 0) > 0 && Number(totalNaoFiscal || 0) <= 0;
}

function normalizarPagamentosSemTef(pagamentos) {
    return (pagamentos || [])
        .filter((pagamento) => Number(pagamento.valor) > 0)
        .map((pagamento) => ({
            ...pagamento,
            forma_pagamento: normalizarFormaPagamentoTEF(pagamento.forma_pagamento),
            valor: Number(pagamento.valor)
        }));
}

function marcarParcelaConfirmacaoManual(pagamento) {
    if (pagamento && pagamento.tef_transacao_id) {
        return {
            ...pagamento,
            confirmacao_modalidade: 'tef',
            confirmacao_manual: 0
        };
    }
    const forma = normalizarFormaPagamentoTEF(pagamento && pagamento.forma_pagamento);
    const copia = { ...(pagamento || {}) };
    delete copia.nsu;
    delete copia.autorizacao;
    delete copia.bandeira;
    delete copia.adquirente;
    delete copia.tef_transacao_id;
    delete copia.tef;
    if (pagamento && pagamento.pix_confirmado && pagamento.pix_txid) {
        return {
            ...copia,
            confirmacao_modalidade: 'pix',
            confirmacao_manual: 0,
            recebimento_confirmado: true,
            pix_txid: pagamento.pix_txid,
            pix_confirmado: true
        };
    }
    return {
        ...copia,
        confirmacao_modalidade: 'manual',
        confirmacao_manual: 1,
        recebimento_confirmado: true,
        confirmacao_operacional_externa: formaPagamentoUsaTEF(forma) ? true : undefined,
        status_autorizacao: copia.status_autorizacao || 'confirmada'
    };
}

function headersPagamentoNaoFiscalVenda(extra = {}) {
    const headers = {
        Authorization: `Bearer ${localStorage.getItem('token') || ''}`
    };
    if (window.CdsEmpresaContexto && typeof CdsEmpresaContexto.headersJson === 'function') {
        const contexto = CdsEmpresaContexto.headersJson();
        if (contexto && typeof contexto === 'object') {
            Object.keys(contexto).forEach((chave) => {
                if (contexto[chave] != null && contexto[chave] !== '') {
                    headers[chave] = contexto[chave];
                }
            });
        }
    }
    if (extra && typeof extra === 'object') {
        Object.keys(extra).forEach((chave) => {
            if (extra[chave] != null && extra[chave] !== '') {
                headers[chave] = extra[chave];
            }
        });
    }
    return headers;
}

async function concluirPagamentoNaoFiscalVenda(vendaId, pagamento, emitirFiscal = false) {
    if (!obterTerminalIdPdv()) {
        throw new Error('Terminal não registrado. Aguarde o registro do PDV ou reinicie a aplicação.');
    }

    const valorInformado = Number(pagamento && pagamento.valor);
    if (!Number.isFinite(valorInformado) || valorInformado <= 0) {
        throw new Error('Valor do pagamento não fiscal deve ser maior que zero.');
    }
    if (
        pagamento
        && pagamento.saldo_pendente != null
        && Number.isFinite(Number(pagamento.saldo_pendente))
        && valorInformado - Number(pagamento.saldo_pendente) > 0.009
    ) {
        throw new Error('Valor do pagamento não fiscal excede o saldo pendente.');
    }

    const response = await fetch(`${API_URL}/vendas/${vendaId}/pagamento-nao-fiscal`, {
        method: 'POST',
        headers: headersPagamentoNaoFiscalVenda({
            'Content-Type': 'application/json'
        }),
        body: JSON.stringify(getTerminalRequestData({
            pagamentos: [pagamento],
            emitir_fiscal: emitirFiscal
        }))
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new Error(data.error || 'Erro ao registrar pagamento não fiscal.');
    }

    return data;
}

async function obterSaldoPagamentoNaoFiscalVenda(vendaId) {
    const response = await fetch(
        `${API_URL}/vendas/${vendaId}/pagamento-nao-fiscal${buildTerminalQueryString()}`,
        {
        headers: headersPagamentoNaoFiscalVenda()
    }
    );

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new Error(data.error || 'Erro ao consultar pagamento não fiscal da venda.');
    }

    return data;
}

function fiscalAutorizadaParaImpressao(fiscal) {
    if (!fiscal || typeof fiscal !== 'object') {
        return false;
    }

    if (fiscal.status === 'sem_itens_fiscais') {
        return false;
    }

    if (fiscal.success === false) {
        return false;
    }

    return fiscal.status === 'autorizada' || fiscal.reused === true;
}

function processarFiscalPosPagamentoPosVenda(vendaId, resultado) {
    pagamentoFiscalAtual = null;
    const fiscal = resultado?.fiscal;

    if (fiscal?.status === 'sem_itens_fiscais') {
        showNotification(
            fiscal.message || 'Venda sem itens fiscais. NFC-e não necessária.',
            'info'
        );
        return;
    }

    if (fiscal?.success === false) {
        showNotification(fiscal.message || 'Erro ao emitir NFC-e.', 'danger');
        mostrarModalErroNFCe(vendaId, fiscal.message || 'NFC-e não autorizada.');
        return;
    }

    if (fiscalAutorizadaParaImpressao(fiscal)) {
        showNotification('NFC-e autorizada pela SEFAZ!', 'success');
        imprimirDANFEFiscal(vendaId);
        return;
    }

    showNotification('Venda finalizada. Emitindo NFC-e...', 'info');
    mostrarModalProcessandoNFCe(vendaId);
    setTimeout(() => emitirNFCeVenda(vendaId), 300);
}

/**
 * CDS-PDV-CORRECAO-STATUS-FISCAL-HANDOFF-01
 * Interpreta o GET de saldo NF sem converter silêncio/ausência em zero cobrável.
 */
function interpretarSaldoPagamentoNaoFiscal(info) {
    if (!info || typeof info !== 'object') {
        return { ok: false, codigo: 'SALDO_AUSENTE', valor: null };
    }
    const bruto = info.saldo_pendente !== undefined
        ? info.saldo_pendente
        : info.valor_nao_fiscal;
    if (bruto === undefined || bruto === null || bruto === '') {
        return { ok: false, codigo: 'SALDO_AUSENTE', valor: null };
    }
    const valor = Number(bruto);
    if (!Number.isFinite(valor)) {
        return { ok: false, codigo: 'SALDO_INVALIDO', valor: null };
    }
    if (valor < 0) {
        return { ok: false, codigo: 'SALDO_NEGATIVO', valor };
    }
    if (valor <= 0.009) {
        return { ok: true, codigo: 'SEM_PENDENCIA', valor: 0 };
    }
    return { ok: true, codigo: 'PENDENTE', valor };
}

function iniciarFluxoPosVendaComNaoFiscal(vendaId, opcoes = {}) {
    const processarFiscalPosPagamento =
        opcoes.processarFiscalPosPagamento || processarFiscalPosPagamentoPosVenda;

    showNotification('Pagamento fiscal confirmado. Cobre o valor não fiscal.', 'info');

    obterSaldoPagamentoNaoFiscalVenda(vendaId)
        .then(function(info) {
            const saldo = interpretarSaldoPagamentoNaoFiscal(info);
            const emitirFiscal = opcoes.emitirFiscal === true
                || (opcoes.emitirFiscal !== false && pdvEmitirFiscalNaVenda === true);

            if (!saldo.ok) {
                vendaEmProcessamento = false;
                showNotification(
                    saldo.codigo === 'SALDO_NEGATIVO'
                        ? 'Saldo não fiscal inconsistente. A cobrança foi interrompida.'
                        : 'Não foi possível obter o saldo não fiscal da venda.',
                    'danger'
                );
                return;
            }

            if (saldo.codigo === 'SEM_PENDENCIA') {
                vendaEmProcessamento = false;
                finalizarPosVenda();
                showNotification('Não há valor não fiscal pendente. Venda já quitada.', 'info');
                return;
            }

            abrirModalPagamentoNaoFiscal(
                saldo.valor,
                async function(pagamento) {
                    try {
                        const resultado = await concluirPagamentoNaoFiscalVenda(
                            vendaId,
                            {
                                ...pagamento,
                                saldo_pendente: saldo.valor
                            },
                            emitirFiscal
                        );

                        if (pdvPedidoHandoff) {
                            await finalizarPedidoPdv(vendaId);
                        }
                        processarFiscalPosPagamento(vendaId, resultado);

                        finalizarPosVenda();
                        vendaEmProcessamento = false;
                        showNotification('Venda finalizada com sucesso.', 'success');
                    } catch (error) {
                        vendaEmProcessamento = false;
                        showNotification(error.message || 'Erro ao registrar pagamento não fiscal.', 'danger');
                    }
                },
                function() {
                    vendaEmProcessamento = false;
                    finalizarPosVenda();
                    showNotification(
                        `Venda #${vendaId} aguardando pagamento não fiscal.`,
                        'warning'
                    );
                },
                resolverFormaPagamentoNaoFiscalConhecida({
                    pagamentosMistos,
                    formaPagamento: formaPagamentoSelecionadaPDV
                })
            );
        })
        .catch(function(error) {
            vendaEmProcessamento = false;
            showNotification(error.message || 'Erro ao consultar pagamento não fiscal.', 'danger');
        });
}


async function mostrarModalPixTefPDV(data, valor) {
    const copiaCola = data.pix_copia_cola
        || data.payloadRetorno?.pix_copia_cola
        || data.payload_retorno?.pix_copia_cola
        || '';

    return new Promise((resolve) => {
        const qrPlaceholder = `
            <div class="border rounded p-3 mb-2" style="min-height:180px;display:flex;align-items:center;justify-content:center;background:#f8fafc;">
                <div class="text-center">
                    <div style="font-size:3rem;line-height:1;">&#9641;</div>
                    <small class="text-muted d-block mt-2">QR Code PIX TEF (tela do PC)</small>
                    <small class="text-muted">Na homologação: QR gerado pelo CliSiTef/PayGo</small>
                </div>
            </div>`;

        $('body').append(`
            <div class="modal fade" id="modalPixTefPDV" tabindex="-1" data-bs-backdrop="static">
                <div class="modal-dialog modal-dialog-centered" style="max-width:420px;">
                    <div class="modal-content border-0 shadow" style="border-radius:12px;overflow:hidden;">
                        <div class="modal-header text-white py-2 px-3" style="background:#0f766e;">
                            <div>
                                <h6 class="modal-title mb-0 fw-bold">PIX TEF</h6>
                                <small class="opacity-75" style="font-size:0.75rem;">Pagamento aprovado via middleware</small>
                            </div>
                        </div>
                        <div class="modal-body p-3 text-center">
                            <div class="mb-2" style="color:#0f766e;font-weight:700;font-size:1.4rem;">
                                R$ ${Number(valor).toFixed(2).replace('.', ',')}
                            </div>
                            ${qrPlaceholder}
                            <label class="form-label small text-start w-100 mb-1">Pix Copia e Cola</label>
                            <textarea id="pixTefCopiaColaPDV" class="form-control form-control-sm" rows="3" readonly style="font-size:0.7rem;">${copiaCola || 'Aguardando retorno do middleware na homologação.'}</textarea>
                            <button type="button" class="btn btn-sm btn-outline-secondary mt-2" id="btnCopiarPixTefPDV">Copiar código PIX</button>
                        </div>
                        <div class="modal-footer py-2">
                            <button type="button" class="btn btn-success w-100" id="btnFecharPixTefPDV">Continuar venda</button>
                        </div>
                    </div>
                </div>
            </div>
        `);

        const modalEl = document.getElementById('modalPixTefPDV');
        const modal = new bootstrap.Modal(modalEl);

        $('#btnCopiarPixTefPDV').on('click', function() {
            const texto = $('#pixTefCopiaColaPDV').val();
            if (navigator.clipboard && texto) {
                navigator.clipboard.writeText(texto);
                showNotification('Código PIX copiado.', 'success');
            }
        });

        $('#btnFecharPixTefPDV').on('click', function() {
            modal.hide();
        });

        modalEl.addEventListener('hidden.bs.modal', () => {
            modalEl.remove();
            resolve();
        }, { once: true });
        modal.show();
    });
}

function obterFormaPagamentoFiscal() {
    const forma = formaPagamentoSelecionadaPDV || $('#formaPagamentoPdv').val() || 'cartao';
    return normalizarFormaPagamentoTEF(forma);
}

function montarObjetoTEF(retornoTef) {
    return {
        transacao_id: retornoTef.transacao_id,
        provedor: retornoTef.provedor,
        adquirente: retornoTef.adquirente,
        bandeira: retornoTef.bandeira,
        nsu: retornoTef.nsu,
        autorizacao: retornoTef.autorizacao,
        codigo_transacao: retornoTef.codigo_transacao,
        comprovante_cliente: retornoTef.comprovante_cliente,
        comprovante_estabelecimento: retornoTef.comprovante_estabelecimento,
        cnpj_credenciadora: retornoTef.cnpj_credenciadora || '01425787000104'
    };
}

async function processarPagamentosMistosTEF(pagamentos) {
    if (typeof PagamentoSequencial !== 'undefined') {
        return PagamentoSequencial.autorizarParcelasPendentes(pagamentos, {
            tefHabilitado: await obterTefHabilitadoConfig(),
            formaUsaTef: (forma) => formaPagamentoUsaTEF(normalizarFormaPagamentoTEF(forma)),
            autorizarTef: (forma, valor, chave) => processarPagamentoTEF(
                TefFluxoPagamento.normalizarTipoTef(forma),
                valor,
                1,
                { idempotency_key: chave, encerrarModalPix: true }
            )
        });
    }

    const pagamentosProcessados = [];
    const tefHabilitado = await obterTefHabilitadoConfig();

    for (const pagamento of pagamentos) {
        const formaNormalizada = normalizarFormaPagamentoTEF(pagamento.forma_pagamento);
        const valorPagamento = Number(pagamento.valor || 0);

        if (valorPagamento <= 0) {
            continue;
        }

        if (!formaPagamentoUsaTEF(formaNormalizada) || !tefHabilitado) {
            pagamentosProcessados.push(pagamento);
            continue;
        }

        const parcelasTef = formaNormalizada.includes('credito') ? 1 : 1;

        const retornoTef = await processarPagamentoTEF(
            TefFluxoPagamento.normalizarTipoTef(formaNormalizada),
            valorPagamento,
            parcelasTef
        );

        if (!retornoTef || !(retornoTef.aprovado === true || retornoTef.status === 'aprovado')) {
            throw new Error(`Pagamento TEF não aprovado para ${pagamento.forma_pagamento}.`);
        }

        const tef = montarObjetoTEF(retornoTef);

        pagamentosProcessados.push({
            ...pagamento,
            forma_pagamento: formaPagamentoGravacaoFiscalPDV(formaNormalizada),
            valor: valorPagamento,
            tef_transacao_id: retornoTef.transacao_id,
            tef,
            nsu: retornoTef.nsu,
            autorizacao: retornoTef.autorizacao,
            bandeira: retornoTef.bandeira,
            adquirente: retornoTef.adquirente
        });
    }

    return pagamentosProcessados;
}

async function alinharContextoPdvModeloEmpresa() {
    try {
        const headers = { Accept: 'application/json' };
        const token = localStorage.getItem('token');
        if (token) headers.Authorization = `Bearer ${token}`;
        if (window.CdsEmpresaContexto && typeof CdsEmpresaContexto.headersJson === 'function') {
            Object.assign(headers, CdsEmpresaContexto.headersJson());
        }
        const resp = await fetch(`${API_URL}/vendas/pdv-modelo-empresa`, { headers });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) return null;
        pdvModeloEmpresaSnapshot = {
            pdv_modelo_empresa: data.pdv_modelo_empresa || 'MULTIPLAS',
            pdv_empresa_id: data.pdv_empresa_id != null ? Number(data.pdv_empresa_id) : null
        };
        if (
            pdvModeloEmpresaSnapshot.pdv_modelo_empresa === 'UNICA'
            && pdvModeloEmpresaSnapshot.pdv_empresa_id
            && window.CdsEmpresaContexto
            && typeof CdsEmpresaContexto.selecionar === 'function'
        ) {
            const atual = typeof CdsEmpresaContexto.lerEmpresaId === 'function'
                ? CdsEmpresaContexto.lerEmpresaId()
                : null;
            if (Number(atual) !== Number(pdvModeloEmpresaSnapshot.pdv_empresa_id)) {
                await CdsEmpresaContexto.selecionar(pdvModeloEmpresaSnapshot.pdv_empresa_id);
            }
            renderBannerSelecaoEmpresaPdv({
                aplicada: false,
                mensagem: `PDV Empresa única: vendas na empresa #${pdvModeloEmpresaSnapshot.pdv_empresa_id} (servidor).`
            });
        }
        return pdvModeloEmpresaSnapshot;
    } catch (e) {
        console.warn('[PDV] modelo empresa:', e && e.message ? e.message : e);
        return null;
    }
}

function inicializarPDV() {
    const usuarioLogado = JSON.parse(localStorage.getItem('user') || '{}');
    const nomeOperador = usuarioLogado.nome || usuarioLogado.username || 'Usuário';
    const perfilOperador = nomePerfilUsuario(usuarioLogado);

    $('#operadorPdv').text(`Operador: ${nomeOperador} - ${perfilOperador}`);
    atualizarEmpresaPdvTopo();
    // Mantém o cabeçalho sincronizado com qualquer troca de contexto
    // (seletor do PDV, seletor lateral, adoção de padrão).
    document.addEventListener('cds-empresa-contexto-alterado', () => {
        // Se a empresa manual da venda divergir do novo contexto, o seletor
        // já trata; aqui refletimos o estado efetivo imediatamente.
        if (pdvEmpresaVendaManualId == null) atualizarEmpresaPdvTopo();
    });

    if (typeof aplicarModoFiscalPdv === 'function') {
        aplicarModoFiscalPdv();
    }

    void alinharContextoPdvModeloEmpresa()
        .then((snap) => inicializarSeletorEmpresaVendaPdv(snap));

    sincronizarOrigemVendaPdvDoHandoff(pdvPedidoHandoff);
    verificarStatusCaixa();
    atualizarCarrinho();
    iniciarRelogioPDV();
    bindEventosPDV();
    focarCampoCodigo();

    if (window.PdvAppearancePanel && typeof PdvAppearancePanel.mountOnPdv === 'function') {
        PdvAppearancePanel.mountOnPdv();
    }

    // Sprint 1 — infraestrutura de widgets do rodapé
    if (window.PdvFooterWidgets && typeof PdvFooterWidgets.init === 'function') {
        PdvFooterWidgets.init();
    }
    // Sprint 3 — ativa widget Entregas / Prestação (somente se módulo ligado)
    if (window.PdvPrestacaoEntrega && typeof PdvPrestacaoEntrega.init === 'function') {
        PdvPrestacaoEntrega.init();
    }

    // UX-01 — botão Entrega (visível só com módulo + itens)
    if (window.PdvVendaEntrega && typeof PdvVendaEntrega.initUi === 'function') {
        PdvVendaEntrega.initUi();
    }

    // CDS-PDV-VALOR-PASTEIS-02 — Venda por valor no PDV Express
    if (window.PdvVendaPorValor && typeof PdvVendaPorValor.initUi === 'function') {
        PdvVendaPorValor.initUi();
    }

    // Verificar status do caixa a cada 30 segundos
    setInterval(verificarStatusCaixa, 30000);
}

// Verificar status do caixa
function verificarStatusCaixa() {
    const consultar = () => {
        // Sprint 02 — caixa individual: consulta a sessão do PRÓPRIO funcionário
        // na empresa ativa (empresa + unidade/terminal + operador).
        $.ajax({
            url: `${API_URL}/caixa/contexto`,
            method: 'GET',
            cache: false,
            data: getTerminalRequestQuery(),
            success: function(ctx) {
                caixaAberto = !!(ctx && ctx.status === 'ABERTO');
                if (ctx && ctx.status === 'SEM_PERMISSAO_ABERTURA') {
                    caixaContextoPdv = ctx;
                }
                atualizarStatusCaixaUI();
            },
            error: function(xhr) {
                if (xhr.status === 400 && !terminalPdvRegistrado()) {
                    return;
                }
                caixaAberto = false;
                atualizarStatusCaixaUI();
            }
        });
    };

    if (typeof aguardarTerminalPdv === 'function' && typeof terminalPdvRegistrado === 'function') {
        aguardarTerminalPdv((registrado) => {
            if (registrado) consultar();
        });
        return;
    }

    consultar();
}

// Atualizar UI do status do caixa
function atualizarStatusCaixaUI() {
    const statusEl = $('#statusCaixaPdv');
    const btnFinalizar = $('#btnFinalizarVendaPdv');

    if (!statusEl.length) {
        return;
    }
    const statusAnterior = statusEl.hasClass('caixa-aberto');

    if (caixaAberto) {
        statusEl.text('🟢 Caixa Aberto');
        statusEl.removeClass('caixa-fechado').addClass('caixa-aberto');
        btnFinalizar.prop('disabled', carrinho.length === 0);
        // Mostrar notificação apenas quando mudar de fechado para aberto
        if (!statusAnterior && statusEl.data('inicializado')) {
            showNotification('Caixa aberto! Pronto para vender.', 'success');
        }
    } else {
        statusEl.text('🔴 Caixa Fechado');
        statusEl.removeClass('caixa-aberto').addClass('caixa-fechado');
        btnFinalizar.prop('disabled', true);
        // Mostrar notificação apenas quando mudar de aberto para fechado
        if (statusAnterior) {
            showNotification('Caixa fechado. Abra o caixa antes de vender.', 'warning');
        }
    }
    statusEl.data('inicializado', true);
}


// ============================================
// MODO FISCAL PDV - USADO PELO F12
// ============================================
function pdvModoFiscalAtivo() {
    if (typeof modoFiscalAtivoSistema === 'function') {
        return modoFiscalAtivoSistema();
    }
    return localStorage.getItem('pdv_modo_fiscal_ativo') === '1';
}

/**
 * PDV-MULTIEMPRESA-14 — critério de bucket da operação (espelha preview selecao-empresa + finalização).
 * true → saldo fiscal; false → saldo não fiscal. Não soma CNPJs; não cruza buckets.
 */
function pdvOperacaoVendaFiscal() {
    if (pdvEmitirFiscalNaVenda === true) return true;
    if (pdvEmitirFiscalNaVenda === false) return false;
    return pdvModoFiscalAtivo() === true;
}

function pdvProdutoUsaFichaTecnica(produto) {
    if (!produto) return false;
    const flag = produto.utiliza_ficha_tecnica != null
        ? produto.utiliza_ficha_tecnica
        : produto.usa_ficha_tecnica;
    return Number(flag) === 1 || flag === true;
}

function pdvResolverSaldosProduto(produto) {
    let item = produto || {};
    if (typeof enriquecerProdutoComCacheEstoque === 'function') {
        item = enriquecerProdutoComCacheEstoque(item);
    }

    const saldoFiscal = Number(item.saldo_fiscal ?? 0);
    let saldoNaoFiscal = Number(item.saldo_nao_fiscal ?? 0);

    if (item.saldo_nao_fiscal === undefined || item.saldo_nao_fiscal === null) {
        const cached = (produtosDisponiveis || []).find(
            (p) => String(p.id) === String(item.id ?? item.produto_id)
        );
        if (cached) {
            saldoNaoFiscal = Number(cached.saldo_nao_fiscal ?? 0);
        }
    }

    return {
        saldo_fiscal: saldoFiscal,
        saldo_nao_fiscal: saldoNaoFiscal,
        estoque_atual: saldoFiscal + saldoNaoFiscal
    };
}

/**
 * Saldo utilizável na operação atual (produto sem ficha).
 * Com ficha: elegível local é null — insumos ficam a cargo do seletor/capacidade.
 */
function pdvSaldoElegivelOperacao(produto, vendaFiscal) {
    const saldos = pdvResolverSaldosProduto(produto);
    const exigeFiscal = vendaFiscal === true;
    if (pdvProdutoUsaFichaTecnica(produto)) {
        return {
            ficha: true,
            bucket: null,
            elegivel: null,
            saldo_fiscal: saldos.saldo_fiscal,
            saldo_nao_fiscal: saldos.saldo_nao_fiscal,
            estoque_atual: saldos.estoque_atual
        };
    }
    return {
        ficha: false,
        bucket: exigeFiscal ? 'FISCAL' : 'NAO_FISCAL',
        elegivel: exigeFiscal ? saldos.saldo_fiscal : saldos.saldo_nao_fiscal,
        saldo_fiscal: saldos.saldo_fiscal,
        saldo_nao_fiscal: saldos.saldo_nao_fiscal,
        estoque_atual: saldos.estoque_atual
    };
}

function produtoControlaEstoquePdv(produto) {
    if (produto == null) return true;
    if (
        produto.controla_estoque === undefined
        || produto.controla_estoque === null
        || produto.controla_estoque === ''
    ) {
        return true;
    }
    return Number(produto.controla_estoque) !== 0;
}

/** CDS-PDV-ESTOQUE-PRODUTOS-COMERCIAIS-FISCAIS-01 — acabado comercial sem saldo próprio. */
function pdvProdutoComercialSemSaldoProprio(produto) {
    if (!produto) return false;
    const tipo = String(produto.tipo_operacional || 'COMERCIAL').trim().toUpperCase();
    return tipo !== 'INSUMO';
}

/**
 * Validação local de estoque (UX). Autoridade final: capacidade multiempresa no servidor.
 * Produto sem ficha: bucket exclusivo da operação (M08/M13). Não usa total F+NF como elegível.
 */
function validarEstoqueVenda(produto, quantidade, modoFiscal) {
    if (!produtoControlaEstoquePdv(produto)) {
        return { sucesso: true };
    }

    // Comercial: não valida saldo próprio (insumos via seletor/ficha no servidor).
    if (pdvProdutoComercialSemSaldoProprio(produto)) {
        return {
            sucesso: true,
            diferidoSeletor: true,
            comercialSemSaldoProprio: true,
            ficha: pdvProdutoUsaFichaTecnica(produto)
        };
    }

    const exigeFiscal = modoFiscal === true;
    const info = pdvSaldoElegivelOperacao(produto, exigeFiscal);

    // Ficha: não validar saldo do acabado localmente (insumos = seletor).
    if (info.ficha) {
        return { sucesso: true, diferidoSeletor: true, ficha: true };
    }

    const elegivel = Number(info.elegivel || 0);
    const qty = Number(quantidade);
    if (!(qty > elegivel + 1e-9)) {
        return {
            sucesso: true,
            disponivelElegivel: elegivel,
            bucket: info.bucket
        };
    }

    const rotuloBucket = exigeFiscal ? 'fiscal' : 'não fiscal';
    const outro = exigeFiscal ? info.saldo_nao_fiscal : info.saldo_fiscal;
    const rotuloOutro = exigeFiscal ? 'não fiscal' : 'fiscal';
    let mensagem =
`Saldo insuficiente.

Disponível (${rotuloBucket}): ${elegivel}`;
    if (outro > 0) {
        mensagem += `\nSaldo ${rotuloOutro}: ${outro} (não elegível nesta operação)`;
    }

    return {
        sucesso: false,
        mensagem,
        disponivelElegivel: elegivel,
        bucket: info.bucket
    };
}

function pdvValidarEstoqueVenda(produto, quantidade) {
    return validarEstoqueVenda(produto, quantidade, pdvOperacaoVendaFiscal());
}

function pdvNotificarEstoqueInsuficiente(produto, quantidade) {
    const resultado = pdvValidarEstoqueVenda(produto, quantidade);
    if (!resultado.sucesso) {
        const mensagem = produto?.nome
            ? resultado.mensagem.replace('Saldo insuficiente.', `Saldo insuficiente para ${produto.nome}.`)
            : resultado.mensagem;
        showNotification(mensagem, 'danger');
        return false;
    }
    return true;
}

function pdvEstoqueDisponivel(produto) {
    if (!produtoControlaEstoquePdv(produto)) {
        return Number(produto?.estoque_atual || 0);
    }
    const info = pdvSaldoElegivelOperacao(produto, pdvOperacaoVendaFiscal());
    if (info.ficha) {
        // Não exibir total do acabado como se fosse elegível à venda.
        return null;
    }
    return Number(info.elegivel || 0);
}

function pdvRotuloEstoque(produto) {
    const info = pdvSaldoElegivelOperacao(produto, pdvOperacaoVendaFiscal());
    if (info.ficha) {
        return 'Estoque: ficha técnica (insumos validados na capacidade)';
    }
    if (info.bucket === 'FISCAL') {
        return `Disponível (fiscal): ${info.elegivel}`;
    }
    return `Disponível (não fiscal): ${info.elegivel}`;
}

function aplicarModoFiscalPdv() {
    if (typeof aplicarModoFiscalGlobal === 'function') {
        aplicarModoFiscalGlobal();
        return;
    }

    const ativo = pdvModoFiscalAtivo();
    document.body.classList.toggle('modo-fiscal-ativo', ativo);

    const faixa = document.getElementById('faixaSistemaFiscalPdv');
    if (faixa) {
        const permiteFiscal = typeof implantacaoPermiteFiscal !== 'function' || implantacaoPermiteFiscal();
        faixa.style.display = permiteFiscal ? 'block' : 'none';
        faixa.classList.toggle('faixa-sistema-fiscal--ativo', !!ativo);
        faixa.classList.toggle('faixa-sistema-fiscal--off', !ativo);
        faixa.setAttribute('aria-label', ativo ? 'Sistema fiscal ativo' : 'Sistema fiscal inativo');
    }

    const btnFinalizar = document.getElementById('btnFinalizarVendaPdv');
    if (btnFinalizar) {
        const titulo = btnFinalizar.querySelector('.btn-finalizar-titulo');
        if (!titulo) {
            btnFinalizar.textContent = ativo ? 'Emitir NFC-e' : 'Finalizar Venda';
        }
    }

    if (typeof atualizarBarraModoFiscalSidebar === 'function') {
        atualizarBarraModoFiscalSidebar();
    }
}

function alternarModoFiscalPdv() {
    if (typeof implantacaoPermiteFiscal === 'function' && !implantacaoPermiteFiscal()) {
        if (typeof showNotification === 'function') {
            showNotification('Emissão fiscal desabilitada para o tipo de implantação configurado.', 'warning');
        }
        return;
    }

    if (typeof alternarModoFiscalGlobal === 'function') {
        alternarModoFiscalGlobal();
        return;
    }

    const novoValor = pdvModoFiscalAtivo() ? '0' : '1';
    localStorage.setItem('pdv_modo_fiscal_ativo', novoValor);
    aplicarModoFiscalPdv();
}

function focarCampoCodigo(opcoes) {
    const opts = opcoes && typeof opcoes === 'object' ? opcoes : {};
    const limpar = opts.limpar !== false;

    setTimeout(() => {
        // Não roubar o foco enquanto um modal estiver aberto (ex.: quantidade)
        if (document.querySelector('.modal.show')) return;

        const input = $('#buscaProdutoPdv');
        if (!input.length) return;

        if (limpar) {
            input.val('');
            try {
                if (window.PdvBuscaProduto && typeof PdvBuscaProduto.fechar === 'function') {
                    PdvBuscaProduto.fechar();
                } else {
                    $('#listaProdutosPdv').empty();
                }
            } catch (_) { /* ignore */ }
        }

        input.trigger('focus');
        const el = input.get(0);
        if (el && typeof el.select === 'function') {
            try { el.select(); } catch (_) { /* ignore */ }
        }
    }, 80);
}



function obterNomeOperador() {
    try {
        const user = JSON.parse(localStorage.getItem('user') || '{}');
        return user.nome || user.username || 'Usuário';
    } catch (e) {
        return 'Usuário';
    }
}

function iniciarRelogioPDV() {
    atualizarDataHoraPdv();

    if (pdvClockInterval) {
        clearInterval(pdvClockInterval);
    }

    pdvClockInterval = setInterval(atualizarDataHoraPdv, 1000);
}

function atualizarDataHora() {
    atualizarDataHoraPdv();
}

function bindEventosPDV() {
    $(document).off('keydown.pdvAtalhos').on('keydown.pdvAtalhos', function(e) {
        if (e.key === 'F1') {
            e.preventDefault();
            e.stopPropagation();
            abrirConsultaProdutosPDV();
        }
        if (e.key === 'F4') {
            e.preventDefault();
            e.stopPropagation();
            if (carrinho.length > 0) {
                const ultimoIndex = carrinho.length - 1;
                const input = $(`.quantidade-item[data-index="${ultimoIndex}"]`);
                if (input.length) {
                    input.trigger('focus');
                    input[0].select();
                }
            } else {
                showNotification('Nenhum item para alterar quantidade.', 'warning');
            }
        }
        if (e.key === 'F7') {
            e.preventDefault();
            e.stopPropagation();
            abrirFechamentoCaixa();
        }
        if (e.key === 'F8') {
            e.preventDefault();
            e.stopPropagation();
            garantirAutorizacaoDesconto(
                () => $('#descontoPdv').trigger('focus'),
                () => showNotification('Desconto exige autorização de administrador ou supervisor.', 'warning')
            );
        }
        if (e.key === 'F9') {
            e.preventDefault();
            e.stopPropagation();
            const entregaAtiva = window.PdvVendaEntrega
                && typeof PdvVendaEntrega.moduloEntregaAtivo === 'function'
                && PdvVendaEntrega.moduloEntregaAtivo();
            const btnEntrega = document.getElementById('btnVendaEntregaPdv');
            if (entregaAtiva && btnEntrega && !btnEntrega.disabled) {
                btnEntrega.click();
            }
        }
        if (e.key === 'F10') {
            e.preventDefault();
            e.stopPropagation();
            // Mesmo fluxo do botão Finalizar (balcão)
            document.getElementById('btnFinalizarVendaPdv')?.click();
        }
        if (e.key === 'Escape') {
            if (window.PdvBuscaProduto && PdvBuscaProduto.estaAberto()) {
                e.preventDefault();
                e.stopPropagation();
                PdvBuscaProduto.fechar();
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            cancelarVendaAtual();
        }
    });

    if (window.PdvBuscaProduto && typeof PdvBuscaProduto.inicializar === 'function') {
        PdvBuscaProduto.inicializar();
    } else {
        $('#buscaProdutoPdv').off('keypress').on('keypress', function(e) {
            if (e.which === 13) {
                const codigo = $(this).val().trim();
                if (codigo) {
                    adicionarProdutoPorCodigo(codigo);
                    $(this).val('');
                }
            }
        });

        $('#btnBuscarProdutoPdv').off('click').on('click', function() {
            const codigo = $('#buscaProdutoPdv').val().trim();
            if (codigo) {
                adicionarProdutoPorCodigo(codigo);
                $('#buscaProdutoPdv').val('');
            } else {
                showNotification('Digite ou bip o código do produto.', 'warning');
            }
            focarCampoCodigo();
        });
    }

    $('#btnLimparVendaPdv').off('click').on('click', limparCarrinho);
    $('#btnCancelarVendaPdv').off('click').on('click', cancelarVendaAtual);
    // UX-01: F10 / Finalizar = sempre balcão (fluxo original)
    $('#btnFinalizarVendaPdv').off('click').on('click', function () {
        abrirTelaPagamento();
    });
    $('#btnVendaEntregaPdv').off('click').on('click', function () {
        if (window.PdvVendaEntrega && typeof PdvVendaEntrega.aoClicarBotaoEntrega === 'function') {
            PdvVendaEntrega.aoClicarBotaoEntrega();
            return;
        }
        if (window.PdvVendaEntrega && typeof PdvVendaEntrega.abrirModalVendaEntrega === 'function') {
            PdvVendaEntrega.abrirModalVendaEntrega();
        }
    });
    $('#btnFechamentoCaixaPdv').off('click').on('click', abrirFechamentoCaixa);

    $('#btnCalculadoraPdv').off('click').on('click', function() {
        const flut = $('#pdvCalculadoraFlutuante');
        flut.toggleClass('d-none');
        if (!flut.hasClass('d-none')) restaurarPosicaoCalculadoraPdv();
    });
    $('#btnFecharCalculadoraPdv').off('click').on('click', function() {
        $('#pdvCalculadoraFlutuante').addClass('d-none');
    });
    inicializarCalculadoraArrastavelPdv();

    $('#formaPagamentoPdv').off('change').on('change', function () {
        if ($(this).val() === 'misto') {
            abrirPagamentoMisto();
        } else {
            pagamentosMistos = [];
            if (typeof PagamentoSequencial !== 'undefined') PagamentoSequencial.reset();
        }
        aoAlterarFormaPagamento();
    });
    $('#formaPagamentoPdv').val('');

    // Busca de cliente para venda a prazo (sidebar)
    $('#clienteBuscaPrazo').off('input').on('input', function() {
        const termo = normalizarTexto($(this).val()).trim();
        if (termo.length < 2) {
            $('#clientePrazoSugestoes').empty().hide();
            $('#clientePrazoId').val('');
            return;
        }

        $.ajax({
            url: `${API_URL}/clientes`,
            method: 'GET',
            success: function(clientes) {
                const filtrados = (clientes || []).filter(c =>
                    normalizarTexto(c.nome).includes(termo) ||
                    String(c.cpf_cnpj || '').replace(/\D/g, '').includes(termo.replace(/\D/g, ''))
                );

                if (filtrados.length === 0) {
                    $('#clientePrazoSugestoes').html('<div class="list-group-item" style="font-size:0.8rem;">Nenhum cliente encontrado</div>').show();
                    return;
                }

                $('#clientePrazoSugestoes').html(
                    filtrados.map(c => `
                        <button type="button" class="list-group-item list-group-item-action" data-id="${c.id}" data-nome="${escapeHtml(c.nome || '')}" style="font-size:0.8rem; padding:4px 8px;">
                            ${escapeHtml(c.nome || '')}${c.cpf_cnpj ? ' - ' + formatarCpfCnpj(c.cpf_cnpj) : ''}
                        </button>
                    `).join('')
                ).show();
            },
            error: function() {
                $('#clientePrazoSugestoes').empty().hide();
            }
        });
    });

    $(document).off('click.prazoSugestao').on('click.prazoSugestao', '#clientePrazoSugestoes button', function() {
        const id = $(this).data('id');
        const nome = $(this).data('nome');
        $('#clientePrazoId').val(id);
        $('#clienteBuscaPrazo').val(nome);
        $('#clientePrazoSugestoes').empty().hide();
        $('#clientePrazoSelecionado').show();
        $('#clientePrazoNome').text(nome);
        clienteSelecionado = { id: Number(id), nome: String(nome) };
    });

    $('#btnRemoverClientePrazo').off('click').on('click', function() {
        $('#clientePrazoId').val('');
        $('#clienteBuscaPrazo').val('');
        $('#clientePrazoSelecionado').hide();
        $('#clientePrazoNome').text('');
        clienteSelecionado = null;
        setTimeout(() => $('#clienteBuscaPrazo').trigger('focus'), 50);
    });

    $('#clienteBusca').off('input').on('input', async function () {
        const termo = $(this).val().trim();
        if (termo.length < 2) {
            $('#clienteResultados').empty();
            return;
        }

        try {
            const token = localStorage.getItem('token');
            const resposta = await fetch(`${API_URL}/clientes/buscar?termo=${encodeURIComponent(termo)}`, {
                headers: {
                    'Authorization': `Bearer ${token}`
                }
            });
            if (!resposta.ok) {
                throw new Error(`Erro ao buscar clientes: ${resposta.status}`);
            }
            const clientes = await resposta.json();
            renderizarResultadosClientes(clientes);
        } catch (error) {
            console.error('Erro ao buscar clientes:', error);
        }
    });
    $('#clienteResultados').off('click').on('click', '.cliente-item', function() {
        const clienteId = Number($(this).data('id'));
        const cliente = clientesResultados.find(c => Number(c.id) === clienteId);
        if (cliente) {
            selecionarCliente(cliente);
        }
    });

    // Calculadora PDV arrastável — posição persistida só em localStorage (preferência visual).
    const CALC_POS_KEY = 'pdv_calc_pos_v1';
    const CalcPos = (typeof PdvCalcPosicao !== 'undefined') ? PdvCalcPosicao : null;

    function calcFlutuanteEl() {
        return document.getElementById('pdvCalculadoraFlutuante');
    }

    function calcLimitesVisiveis() {
        const el = calcFlutuanteEl();
        const rect = el ? el.getBoundingClientRect() : null;
        return CalcPos
            ? CalcPos.limitesCalculadora({
                largura: rect ? rect.width : undefined,
                altura: rect ? rect.height : undefined,
                larguraViewport: window.innerWidth || document.documentElement.clientWidth,
                alturaViewport: window.innerHeight || document.documentElement.clientHeight
            })
            : { minX: -200, maxX: 1024, minY: 0, maxY: 720 };
    }

    function clampPosicaoCalculadora(x, y) {
        const lim = calcLimitesVisiveis();
        if (CalcPos) return CalcPos.clampPosicao(x, y, lim);
        return {
            x: Math.min(Math.max(x, lim.minX), lim.maxX),
            y: Math.min(Math.max(y, lim.minY), lim.maxY)
        };
    }

    function aplicarPosicaoCalculadoraPdv(x, y, persistir) {
        const el = calcFlutuanteEl();
        if (!el) return;
        const p = clampPosicaoCalculadora(x, y);
        el.style.left = `${Math.round(p.x)}px`;
        el.style.top = `${Math.round(p.y)}px`;
        el.style.right = 'auto';
        if (persistir) {
            try {
                localStorage.setItem(CALC_POS_KEY, JSON.stringify({ x: p.x, y: p.y }));
            } catch (_e) { /* storage indisponível: segue sem persistir */ }
        }
    }

    function restaurarPosicaoCalculadoraPdv() {
        const el = calcFlutuanteEl();
        if (!el || el.classList.contains('d-none')) return;
        let salvo = null;
        try { salvo = localStorage.getItem(CALC_POS_KEY); } catch (_e) { salvo = null; }
        const pos = CalcPos
            ? CalcPos.lerPosicaoSalva(salvo, calcLimitesVisiveis())
            : (() => { try { return JSON.parse(salvo); } catch (_e) { return null; } })();
        if (pos && Number.isFinite(Number(pos.x)) && Number.isFinite(Number(pos.y))) {
            aplicarPosicaoCalculadoraPdv(Number(pos.x), Number(pos.y), false);
            return;
        }
        // Posição padrão do CSS (top/right): converte para left/top uma única vez.
        const rect = el.getBoundingClientRect();
        aplicarPosicaoCalculadoraPdv(rect.left, rect.top, false);
    }

    function inicializarCalculadoraArrastavelPdv() {
        const flut = calcFlutuanteEl();
        if (!flut || flut.dataset.calcDragInit === '1') return;
        flut.dataset.calcDragInit = '1';
        const header = flut.querySelector('.pdv-calc-flutuante-header');
        if (!header) return;

        let arrastando = false;
        let inicioX = 0, inicioY = 0, origemLeft = 0, origemTop = 0;

        header.addEventListener('pointerdown', function (e) {
            if (e.button != null && e.button !== 0) return;
            if (e.target && e.target.closest && e.target.closest('button, a, input, select, textarea, .pdv-calc-fechar')) return;
            const rect = flut.getBoundingClientRect();
            arrastando = true;
            inicioX = e.clientX;
            inicioY = e.clientY;
            origemLeft = rect.left;
            origemTop = rect.top;
            flut.classList.add('pdv-calc-arrastando');
            try { header.setPointerCapture(e.pointerId); } catch (_e) { /* noop */ }
            e.preventDefault();
        });

        header.addEventListener('pointermove', function (e) {
            if (!arrastando) return;
            aplicarPosicaoCalculadoraPdv(origemLeft + (e.clientX - inicioX), origemTop + (e.clientY - inicioY), false);
        });

        function encerrarArraste(e) {
            if (!arrastando) return;
            arrastando = false;
            flut.classList.remove('pdv-calc-arrastando');
            const rect = flut.getBoundingClientRect();
            aplicarPosicaoCalculadoraPdv(rect.left, rect.top, true);
            try { header.releasePointerCapture(e.pointerId); } catch (_e) { /* noop */ }
        }
        header.addEventListener('pointerup', encerrarArraste);
        header.addEventListener('pointercancel', encerrarArraste);

        window.addEventListener('resize', function () {
            if (flut.classList.contains('d-none')) return;
            const rect = flut.getBoundingClientRect();
            aplicarPosicaoCalculadoraPdv(rect.left, rect.top, true);
        });
    }

    // Calculadora PDV
    let calcExpression = '';
    const calcDisplay = $('#calcDisplay');

    $('.calc-btn').off('click').on('click', function() {
        const valor = String($(this).data('value'));

        if (valor === 'C') {
            calcExpression = '';
            calcDisplay.text('0');
        } else if (valor === '=') {
            if (calcExpression) {
                try {
                    // Avaliar expressão matemática de forma segura
                    const resultado = Function('"use strict"; return (' + calcExpression + ')')();
                    calcDisplay.text(resultado.toLocaleString('pt-BR', { maximumFractionDigits: 2 }));
                    calcExpression = String(resultado);
                } catch (e) {
                    calcDisplay.text('Erro');
                    calcExpression = '';
                }
            }
        } else {
            // Números e operadores
            if (calcExpression === '' && ['/', '*', '+', '-'].includes(valor)) {
                // Não começar com operador
                return;
            }
            calcExpression += valor;
            calcDisplay.text(calcExpression);
        }

        // Após clicar em =, focar no campo de busca
        if (valor === '=') {
            setTimeout(() => {
                $('#buscaProdutoPdv').trigger('focus');
            }, 100);
        }
    });

    $('#acrescimoPdv').off('input').on('input', function() {
        calcularTotal();
        calcularTrocoPDV();
    });

    $('#descontoPdv')
        .off('input.descontoPdv change.descontoPdv focus.descontoPdv')
        .on('focus.descontoPdv', function() {
            $(this).data('valor-antes', $(this).val());
        })
        .on('change.descontoPdv', function() {
            const $input = $(this);
            const valorAntes = parseFloat($input.data('valor-antes')) || 0;
            let valor = parseFloat($input.val()) || 0;
            if (valor < 0) valor = 0;
            if (valor <= 0) {
                $input.val(0);
                calcularTotal();
                calcularTrocoPDV();
                return;
            }
            garantirAutorizacaoDesconto(
                () => {
                    $input.val(valor);
                    calcularTotal();
                    calcularTrocoPDV();
                },
                () => {
                    $input.val(valorAntes);
                    calcularTotal();
                    calcularTrocoPDV();
                    showNotification('Desconto não autorizado.', 'warning');
                }
            );
        })
        .on('input.descontoPdv', function() {
            // Recalcula só visualmente; a autorização ocorre no change.
            calcularTotal();
            calcularTrocoPDV();
        });

    $('#valorRecebidoPDV').off('input').on('input', calcularTrocoPDV);

    aoAlterarFormaPagamento();
}

function aoAlterarFormaPagamento() {
    const formaPagamento = $('#formaPagamentoPdv').val();
    const boxCliente = $('#pdvClienteBox');
    const boxDinheiro = $('#pdvDinheiroBox');

    // Esconde tudo primeiro
    boxCliente.hide();
    boxDinheiro.hide();

    if (formaPagamento === 'dinheiro') {
        boxDinheiro.show();
        calcularTrocoPDV();

        setTimeout(() => {
            const input = $('#valorRecebidoPDV');
            if (input.length) input.trigger('focus');
        }, 100);
    }

    if (formaPagamento === 'prazo') {
        boxCliente.show();

        // Padrão: 30 dias a partir de hoje
        const hoje = new Date();
        const vencimentoPadrao = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + 30);

        if (!$('#dataVencimentoPrazo').val()) {
            $('#dataVencimentoPrazo').val(vencimentoPadrao.toISOString().split('T')[0]);
        }

        if (!$('#parcelasPrazo').val() || $('#parcelasPrazo').val() === '0') {
            $('#parcelasPrazo').val(1);
        }

        setTimeout(() => {
            $('#clienteBuscaPrazo').trigger('focus');
        }, 100);
    } else {
        limparCamposPrazo();
    }
}

function limparCamposPrazo() {
    $('#clientePrazoId').val('');
    $('#clienteBuscaPrazo').val('');
    $('#clientePrazoSugestoes').empty().hide();
    $('#clientePrazoSelecionado').hide();
    $('#clientePrazoNome').text('');
    $('#dataVencimentoPrazo').val('');
    $('#parcelasPrazo').val(1);
    clienteSelecionado = null;
}

function calcularTrocoPDV() {
    const total = calcularTotalValor();
    const recebido = parseFloat($('#valorRecebidoPDV').val()) || 0;
    const troco = Math.max(0, recebido - total);

    $('#trocoPDV').text(formatCurrency(troco));
}

function renderizarResultadosClientes(clientes) {
    clientesResultados = Array.isArray(clientes) ? clientes : [];
    const container = $('#clienteResultados');

    if (!clientesResultados.length) {
        container.html('<div class="cliente-item">Nenhum cliente encontrado</div>');
        return;
    }

    container.html(clientesResultados.map(cliente => `
        <div class="cliente-item" data-id="${cliente.id}">
            <strong>${escapeHtml(cliente.nome)}</strong><br>
            <small>${formatarCpfCnpj(cliente.cpf_cnpj) || ''}${cliente.telefone ? ' - ' + escapeHtml(cliente.telefone) : ''}</small>
        </div>
    `).join(''));
}

function selecionarCliente(cliente) {
    clienteSelecionado = cliente;
    $('#clienteSelecionado').show();
    $('#clienteSelecionadoNome').text(`${cliente.nome}${cliente.cpf_cnpj ? ' - ' + formatarCpfCnpj(cliente.cpf_cnpj) : ''}`);
    $('#clienteBusca').val(cliente.nome);
    $('#clienteResultados').empty();
}

function removerClienteSelecionado() {
    clienteSelecionado = null;
    $('#clienteSelecionado').hide();
    $('#clienteSelecionadoNome').text('');
    $('#clienteBusca').val('');
    $('#clienteResultados').empty();
}

function abrirCadastroCliente() {
    if (typeof showClienteModal === 'function') {
        showClienteModal();
    } else {
        showNotification('Cadastro de cliente não disponível no momento.', 'warning');
    }
}

/** URL segura da foto do produto (somente visual; sem data: / javascript:). */
function urlImagemProdutoPdv(path) {
    const valor = String(path || '').trim();
    if (!valor) return '';
    if (/^(javascript|vbscript|data):/i.test(valor)) return '';
    if (/^https?:\/\//i.test(valor)) return valor;
    return valor.startsWith('/') ? valor : `/${valor}`;
}

function htmlMiniaturaProdutoPdv(produto, nomeProduto) {
    const src = urlImagemProdutoPdv(produto?.imagem_principal);
    if (!src) return '';
    const alt = escapeHtml(nomeProduto || produto?.nome || 'Produto');
    const srcSafe = escapeHtml(src);
    return `<img
        class="pdv-produto-miniatura"
        src="${srcSafe}"
        alt="${alt}"
        title="Ampliar foto"
        loading="lazy"
        decoding="async"
        data-imagem-src="${srcSafe}"
      >`;
}

function garantirOverlayFotoProdutoPdv() {
    let overlay = document.getElementById('pdvFotoProdutoOverlay');
    if (overlay) return overlay;

    overlay = document.createElement('div');
    overlay.id = 'pdvFotoProdutoOverlay';
    overlay.className = 'pdv-foto-overlay';
    overlay.hidden = true;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Foto do produto');
    overlay.innerHTML = `
      <button type="button" class="pdv-foto-fechar" aria-label="Fechar">
        <i class="fas fa-times" aria-hidden="true"></i>
      </button>
      <div class="pdv-foto-dialog">
        <img class="pdv-foto-grande" alt="Foto do produto" draggable="false">
      </div>
    `;
    document.body.appendChild(overlay);

    overlay.addEventListener('click', (ev) => {
        if (ev.target === overlay || ev.target.closest('.pdv-foto-fechar')) {
            fecharFotoProdutoPdv();
        }
    });

    const imgGrande = overlay.querySelector('.pdv-foto-grande');
    if (imgGrande) {
        imgGrande.addEventListener('click', (ev) => ev.stopPropagation());
    }

    return overlay;
}

function fecharFotoProdutoPdv() {
    const overlay = document.getElementById('pdvFotoProdutoOverlay');
    if (!overlay) return;
    overlay.hidden = true;
    overlay.classList.remove('is-open');
    const img = overlay.querySelector('.pdv-foto-grande');
    if (img) {
        img.removeAttribute('src');
        img.alt = 'Foto do produto';
    }
    document.removeEventListener('keydown', pdvFotoProdutoEscHandler, true);
}

function pdvFotoProdutoEscHandler(ev) {
    if (ev.key === 'Escape' || ev.key === 'Esc') {
        ev.preventDefault();
        ev.stopPropagation();
        fecharFotoProdutoPdv();
    }
}

function abrirFotoProdutoPdv(src, altTexto) {
    const url = urlImagemProdutoPdv(src);
    if (!url) return;

    const overlay = garantirOverlayFotoProdutoPdv();
    const img = overlay.querySelector('.pdv-foto-grande');
    if (img) {
        img.src = url;
        img.alt = String(altTexto || 'Foto do produto');
    }
    overlay.hidden = false;
    overlay.classList.add('is-open');
    document.addEventListener('keydown', pdvFotoProdutoEscHandler, true);
    const btnFechar = overlay.querySelector('.pdv-foto-fechar');
    if (btnFechar) btnFechar.focus({ preventScroll: true });
}

function renderCarrinhoItens() {
    if (!Array.isArray(carrinho) || carrinho.length === 0) {
        return '<tr><td colspan="8" class="text-center vazio">Nenhum item no carrinho</td></tr>';
    }

    return carrinho.map((item, index) => {
        const produto = produtosDisponiveis.find(p => Number(p.id) === Number(item.id));
        const vendaUnidade = itemVendaPorUnidade(item);
        const decimal = vendaUnidade ? false : produtoUsaConversaoUnidadesPdv(produto);
        const unidade = vendaUnidade ? 'UN' : String(produto?.unidade || item.unidade || 'UN').toUpperCase();
        const descontoValorItem = obterDescontoValorItemPdv(item, produto);
        const descontoPctItem = Number(item.desconto_percentual || 0);
        const temDesconto = descontoValorItem > 0 || descontoPctItem > 0;
        const classesLinha = [];
        if (temDesconto) classesLinha.push('table-warning');
        if (typeof pdvLinhaDestaqueIndex === 'number' && index === pdvLinhaDestaqueIndex) {
            classesLinha.push('pdv-item-recem');
        }
        const classe = classesLinha.join(' ');
        const descontoAtacadoValor = Number(item.desconto_atacado || 0);
        const badgeDescontoAtacado = descontoAtacadoValor > 0
            ? `<div class="pdv-produto-meta text-success">Atacado: -${formatCurrency(descontoAtacadoValor)}</div>`
            : '';
        const modoAtacadoBadge = item.tipo_preco === 'atacado' ? `<span class="badge bg-secondary">ATACADO</span>` : '';
        const infoVendaUnidade = vendaUnidade && produto
            ? `<div class="pdv-produto-meta text-muted">
                    ${renderTextoPreviewEstoqueKg(produto, item.quantidade)}<br>
                    ${renderTextoPreviewValorUnidade(produto, item.quantidade)}
               </div>`
            : '';
        const classeTotal = (typeof pdvTotalAnimIndex === 'number' && index === pdvTotalAnimIndex)
            ? 'col-total pdv-total-linha pdv-total-flash'
            : 'col-total pdv-total-linha';

        const extrasHtml = [badgeDescontoAtacado, modoAtacadoBadge, infoVendaUnidade]
            .filter(Boolean)
            .join('');
        const miniaturaHtml = htmlMiniaturaProdutoPdv(produto, item.nome);

        return `
            <tr ${classe ? `class="${classe}"` : ''} data-item-index="${index}">
                <td class="col-qtd">
                    <input type="${decimal ? 'text' : 'number'}"
                           class="form-control form-control-sm quantidade-item"
                           value="${vendaUnidade ? Math.round(Number(item.quantidade || 0)) : formatarQuantidadePdv(item.quantidade, produto)}"
                           min="${decimal ? '0.01' : '1'}"
                           step="${decimal ? '0.01' : '1'}"
                           inputmode="${decimal ? 'decimal' : 'numeric'}"
                           ${pdvPedidoHandoff && !pdvCarregandoHandoff ? 'disabled' : ''}
                           data-index="${index}">
                </td>
                <td class="col-un"><span class="pdv-unidade-badge">${escapeHtml(unidade)}</span></td>
                <td class="col-produto">
                    <div class="pdv-produto-cell">
                      ${miniaturaHtml}
                      <div class="pdv-produto-texto">
                        <span class="pdv-produto-nome">${escapeHtml(item.nome)}</span>
                        ${extrasHtml ? `<div class="pdv-produto-extras">${extrasHtml}</div>` : ''}
                      </div>
                    </div>
                </td>
                <td class="col-unit">
                    <span class="pdv-unitario-valor">${String(precoUnitarioExibicaoItemPdv(item)).replace('.', ',')}</span>
                </td>
                <td class="col-desc-pct">
                    <input type="number"
                           class="form-control form-control-sm percentual-item"
                           value="${descontoPctItem.toFixed(2)}"
                           min="0"
                           max="100"
                           step="0.01"
                           inputmode="decimal"
                           title="Desconto em %"
                           ${pdvPedidoHandoff ? 'disabled' : ''}
                           data-index="${index}">
                </td>
                <td class="col-desc-rs">
                    <input type="number"
                           class="form-control form-control-sm desconto-valor-item"
                           value="${Number(descontoValorItem || 0).toFixed(2)}"
                           min="0"
                           step="0.01"
                           inputmode="decimal"
                           title="Desconto em R$"
                           ${pdvPedidoHandoff ? 'disabled' : ''}
                           data-index="${index}">
                </td>
                <td class="${classeTotal}"><span class="pdv-total-valor">${formatCurrency(item.subtotal_exibicao ?? item.subtotal)}</span></td>
                <td class="col-acao">
                    <button type="button" class="btn btn-sm btn-outline-danger item-remover" data-index="${index}" title="Remover" ${pdvPedidoHandoff ? 'disabled' : ''}>
                        <i class="fas fa-trash"></i>
                    </button>
                </td>
            </tr>
        `;
    }).join('');
}

function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function codigoEhBalanca(codigo) {
    return /^2\d{12}$/.test(String(codigo || '').trim());
}

function unidadeEhKg(produto) {
    return String(produto?.unidade || '').toLowerCase() === 'kg';
}

function produtoUsaConversaoUnidadesPdv(produto) {
    if (typeof window.produtoUsaConversaoUnidades === 'function') {
        return window.produtoUsaConversaoUnidades(produto);
    }
    if (typeof window.produtoEhFracionado === 'function') {
        return window.produtoEhFracionado(produto);
    }
    return Number(produto?.produto_fracionado ?? produto?.vendido_por_peso ?? 0) === 1;
}

/** @deprecated Alias legado — use produtoUsaConversaoUnidadesPdv */
function produtoFracionado(produto) {
    return produtoUsaConversaoUnidadesPdv(produto);
}

function permiteQuantidadeDecimal(produto) {
    return produtoUsaConversaoUnidadesPdv(produto);
}

function quantidadeUsaDecimaisPdv(produto) {
    return produtoUsaConversaoUnidadesPdv(produto) || unidadeEhKg(produto);
}

/** @deprecated Use quantidadeUsaDecimaisPdv */
function quantidadeUsaTresCasas(produto) {
    return quantidadeUsaDecimaisPdv(produto);
}

function parseQuantidadePdv(valor) {
    const texto = String(valor ?? '').trim();
    if (!texto) return NaN;
    let normalizado = texto;
    if (texto.includes(',')) {
        normalizado = texto.replace(/\./g, '').replace(',', '.');
    }
    const numero = parseFloat(normalizado);
    return Number.isFinite(numero) ? numero : NaN;
}

function normalizarQuantidadePdv(quantidade, produto) {
    const qtd = Number(quantidade || 0);
    if (!Number.isFinite(qtd) || qtd <= 0) return 0;
    if (quantidadeUsaDecimaisPdv(produto)) {
        return Number(qtd.toFixed(2));
    }
    return Math.round(qtd);
}

/** Quantidade KG de etiqueta — 3 casas para preservar total (valor ÷ preço). */
function normalizarQuantidadeEtiquetaPdv(quantidade) {
    const qtd = Number(quantidade || 0);
    if (!Number.isFinite(qtd) || qtd <= 0) return 0;
    return Number(qtd.toFixed(3));
}

function formatarQuantidadePdv(quantidade, produto) {
    const qtd = Number(quantidade || 0);
    if (!quantidadeUsaDecimaisPdv(produto)) {
        return String(Math.round(qtd));
    }
    const arredondado = Math.round(qtd * 100) / 100;
    if (Number.isInteger(arredondado)) {
        return String(arredondado);
    }
    return arredondado.toFixed(2).replace('.', ',').replace(/,00$/, '').replace(/(\,\d)0$/, '$1');
}

function formatarPesoEtiquetaPdv(peso) {
    const qtd = Number(peso || 0);
    if (!Number.isFinite(qtd)) return '0';
    return qtd.toFixed(3).replace('.', ',').replace(/,?0+$/, '').replace(/,$/, '') || '0';
}

/**
 * Monta quantidade/total a partir do retorno do Motor (VALOR ou PESO).
 * Não altera o preço cadastrado do produto.
 */
function calcularItemEtiquetaBalancaPdv(produto, metaMotor) {
    const precoUnitario = Number(produto?.preco_venda || 0);
    const tipoPayload = String(metaMotor?.tipoPayload || '').toUpperCase();
    const valorEtiqueta = metaMotor?.valorTotal != null ? Number(metaMotor.valorTotal) : null;
    const pesoEtiqueta = metaMotor?.peso != null ? Number(metaMotor.peso) : null;

    if (!(precoUnitario > 0)) {
        return { ok: false, mensagem: `Preço por KG inválido para ${produto?.nome || 'produto'}.` };
    }

    // Layout PESO: quantidade = peso da etiqueta; total = qtd × preço cadastrado
    if (tipoPayload === 'PESO') {
        const quantidade = normalizarQuantidadeEtiquetaPdv(pesoEtiqueta);
        if (!(quantidade > 0)) {
            return { ok: false, mensagem: `Peso inválido na etiqueta para ${produto?.nome || 'produto'}.` };
        }
        const subtotal = Number((quantidade * precoUnitario).toFixed(2));
        return {
            ok: true,
            tipoPayload: 'PESO',
            quantidade,
            precoUnitario,
            subtotal,
            valorEtiqueta: null,
            mensagemExtra: ` - Peso: ${formatarPesoEtiquetaPdv(quantidade)} KG`
        };
    }

    // Layout VALOR: quantidade = valor ÷ preço; total = valor impresso na etiqueta
    if (!(valorEtiqueta != null && Number.isFinite(valorEtiqueta) && valorEtiqueta > 0)) {
        // Fallback: se o Motor só trouxe peso
        if (pesoEtiqueta != null && Number.isFinite(pesoEtiqueta) && pesoEtiqueta > 0) {
            const quantidade = normalizarQuantidadeEtiquetaPdv(pesoEtiqueta);
            const subtotal = Number((quantidade * precoUnitario).toFixed(2));
            return {
                ok: true,
                tipoPayload: 'PESO',
                quantidade,
                precoUnitario,
                subtotal,
                valorEtiqueta: null,
                mensagemExtra: ` - Peso: ${formatarPesoEtiquetaPdv(quantidade)} KG`
            };
        }
        return {
            ok: false,
            mensagem: `Não foi possível obter valor/peso da etiqueta para ${produto?.nome || 'produto'}.`
        };
    }

    const quantidade = normalizarQuantidadeEtiquetaPdv(valorEtiqueta / precoUnitario);
    if (!(quantidade > 0)) {
        return { ok: false, mensagem: `Não foi possível calcular o peso da etiqueta para ${produto?.nome || 'produto'}.` };
    }

    return {
        ok: true,
        tipoPayload: 'VALOR',
        quantidade,
        precoUnitario,
        subtotal: Number(valorEtiqueta.toFixed(2)),
        valorEtiqueta: Number(valorEtiqueta.toFixed(2)),
        mensagemExtra: ` - Peso: ${formatarPesoEtiquetaPdv(quantidade)} KG - Total: ${formatCurrency(valorEtiqueta)}`
    };
}

/**
 * @deprecated RC1 — NÃO USAR. Etiquetas passam apenas pelo Motor de Equipamentos.
 * Mantida apenas para evitar quebra de referências externas; o hot-path do PDV não a chama.
 */
function interpretarCodigoBalanca(codigo) {
    const limpo = String(codigo || '').replace(/\D/g, '');

    if (!codigoEhBalanca(limpo)) return null;

    return {
        codigoProduto: limpo.substring(1, 6),
        valorTotal: Number(limpo.substring(6, 12)) / 100,
        codigoOriginal: limpo
    };
}

function normalizarCodigoProduto(codigo) {
    return String(codigo || '').replace(/\D/g, '').replace(/^0+/, '') || String(codigo || '').trim();
}

/**
 * Variantes de PLU para lookup local no PDV (00 / 000039 / 39…).
 * Espelha a lógica do backend (variantesPlu) sem depender do MIP.
 */
function variantesCodigoPluPdv(pluRaw) {
    const digits = String(pluRaw ?? '').replace(/\D/g, '');
    if (!digits) return [];
    const stripped = digits.replace(/^0+/, '') || '0';
    const out = new Set([digits, stripped]);
    for (let len = 1; len <= 10; len += 1) {
        out.add(stripped.padStart(len, '0'));
    }
    return [...out];
}

/**
 * Localiza produto pesável no cache do PDV pelo PLU da etiqueta (inclui zeros à esquerda).
 * Ex.: etiqueta 2000039005708 → pluRaw 000039 → produto codigo/PLU 000039.
 */
function encontrarProdutoPorPluBalanca(plu, pluRaw) {
    if (!Array.isArray(produtosDisponiveis) || !produtosDisponiveis.length) return null;

    const candidatos = new Set();
    if (pluRaw != null && String(pluRaw).trim() !== '') {
        variantesCodigoPluPdv(pluRaw).forEach((v) => candidatos.add(v));
    }
    if (plu != null && String(plu).trim() !== '') {
        variantesCodigoPluPdv(plu).forEach((v) => candidatos.add(v));
    }
    if (!candidatos.size) return null;

    const canonico = (valor) => {
        const digits = String(valor ?? '').replace(/\D/g, '');
        if (!digits) return '';
        return digits.replace(/^0+/, '') || '0';
    };

    return produtosDisponiveis.find((p) => {
        const campos = [p.plu, p.codigo, p.codigo_barras];
        for (const campo of campos) {
            if (campo == null || String(campo).trim() === '') continue;
            const raw = String(campo).trim();
            const digits = raw.replace(/\D/g, '');
            const strip = canonico(raw);
            if (candidatos.has(raw) || (digits && candidatos.has(digits)) || (strip && candidatos.has(strip))) {
                return true;
            }
            for (const cand of candidatos) {
                if (strip && strip === canonico(cand)) return true;
            }
        }
        return false;
    }) || null;
}

function encontrarProdutoPorCodigoExato(termo) {
    const busca = normalizarTexto(termo);
    const buscaNumerica = normalizarCodigoProduto(termo);

    return produtosDisponiveis.find(p => {
        const codigo = normalizarTexto(p.codigo);
        const codigoBarras = normalizarTexto(p.codigo_barras);
        const codigoNumerico = normalizarCodigoProduto(p.codigo);
        const barrasNumerico = normalizarCodigoProduto(p.codigo_barras);

        return (
            (codigo && codigo === busca) ||
            (codigoBarras && codigoBarras === busca) ||
            (codigoNumerico && codigoNumerico === buscaNumerica) ||
            (barrasNumerico && barrasNumerico === buscaNumerica) ||
            String(p.id) === buscaNumerica
        );
    });
}

function encontrarProdutoPorCodigoOuNome(termo) {
    const busca = normalizarTexto(termo);
    const buscaNumerica = normalizarCodigoProduto(termo);

    return produtosDisponiveis.find(p => {
        const codigo = normalizarTexto(p.codigo);
        const codigoBarras = normalizarTexto(p.codigo_barras);
        const nome = normalizarTexto(p.nome);

        const codigoNumerico = normalizarCodigoProduto(p.codigo);
        const barrasNumerico = normalizarCodigoProduto(p.codigo_barras);

        return (
            (codigo && codigo === busca) ||
            (codigoBarras && codigoBarras === busca) ||
            (codigoNumerico && codigoNumerico === buscaNumerica) ||
            (barrasNumerico && barrasNumerico === buscaNumerica) ||
            (nome && nome.includes(busca))
        );
    });
}

// Aplica preço atacado se ativo: obtém faixas e escolhe maior faixa atendida.
// Escopo de módulo: usada por adicionarItemNoCarrinho e atualizarQuantidade.
function obterPrecoAtacado(produtoId, quantidadeTotal, precoBase, produto) {
    try {
        let faixas = [];
        $.ajax({ url: `${API_URL}/produtos/${produtoId}/atacado`, method: 'GET', async: false, headers: { Authorization: 'Bearer ' + (localStorage.getItem('token') || '') }, success: function(res) { faixas = res || []; } });

        if (!Array.isArray(faixas) || faixas.length === 0) {
            return { preco: precoBase, descontoAtacado: 0, isAtacado: false };
        }

        let escolhida = null;
        faixas.forEach(f => {
            const qmin = Number(f.quantidade_minima || 0);
            if (quantidadeTotal >= qmin) {
                if (!escolhida || qmin > Number(escolhida.quantidade_minima || 0)) escolhida = f;
            }
        });

        if (!escolhida) return { preco: precoBase, descontoAtacado: 0, isAtacado: false };

        const precoAtacado = Number(escolhida.preco_atacado || 0);
        if (precoAtacado <= 0) return { preco: precoBase, descontoAtacado: 0, isAtacado: false };

        if (typeof PdvPrecoComercial !== 'undefined'
            && typeof PdvPrecoComercial.aplicarFaixaEscolhida === 'function') {
            return PdvPrecoComercial.aplicarFaixaEscolhida({
                produto,
                quantidade: quantidadeTotal,
                precoBase,
                precoAtacado
            });
        }

        if (!motorPrecoAtacadoDisponivel()) {
            return { preco: precoBase, descontoAtacado: 0, isAtacado: false };
        }

        const calc = MotorPrecoAtacado.calcularLinhaAtacadoFaixa({
            precoVenda: Number(produto.preco_venda || precoBase),
            precoAtacado,
            quantidade: quantidadeTotal
        });
        const precoAplicado = Math.min(Number(precoBase), calc.precoUnitarioInterno);
        const linha = MotorPrecoAtacado.calcularLinhaPrecoUnitarioInformado({
            precoOriginal: Number(produto.preco_venda || precoBase),
            quantidade: quantidadeTotal,
            precoUnitarioInformado: precoAplicado
        });

        return {
            preco: precoAplicado,
            descontoAtacado: calc.descontoAtacado,
            isAtacado: precoAplicado < Number(precoBase),
            subtotal: linha.total
        };
    } catch (err) {
        return { preco: precoBase, descontoAtacado: 0, isAtacado: false };
    }
}

// Preço fixado pelo operador: somente edição explícita do preço unitário (atualizarPrecoUnitario).
// Descontos (motor/atacado/promoção ou percentual/valor informados) não congelam o preço.
function itemTemPrecoManualPdv(item) {
    return Number(item.preco_editado_manual || 0) === 1;
}

// Preço comercial automático do item para a quantidade informada, partindo da ORIGEM do preço
// (item.preco_origem: promoção ou varejo, antes do atacado) e reaplicando a faixa por obterPrecoAtacado.
// Itens legados sem preco_origem: se já havia atacado aplicado, a origem não é recuperável com segurança
// (o preço atual já está reduzido) e o preço é mantido; caso contrário o preço atual é a própria origem.
function resolverPrecoComercialItemPdv(item, produto, quantidade) {
    const origem = Number(item.preco_origem);
    const origemConhecida = origem > 0;
    const legadoComAtacado = !origemConhecida
        && (Number(item.desconto_atacado || 0) > 0 || Number(item.desconto_percentual || 0) > 0
            || String(item.tipo_preco || '') === 'atacado');
    if (legadoComAtacado) {
        return { preco: Number(item.preco_unitario || 0), descontoAtacado: Number(item.desconto_atacado || 0), tipoPreco: item.tipo_preco };
    }
    const precoBase = origemConhecida ? origem : Number(item.preco_unitario || 0);
    if (itemVendaPorUnidade(item) || Number(produto.venda_atacado || 0) !== 1) {
        return { preco: precoBase, descontoAtacado: Number(item.desconto_atacado || 0), tipoPreco: item.tipo_preco };
    }
    const atac = obterPrecoAtacado(produto.id, quantidade, precoBase, produto);
    return {
        preco: atac.preco,
        descontoAtacado: atac.descontoAtacado,
        tipoPreco: atac.isAtacado ? 'atacado' : 'varejo'
    };
}

function adicionarItemNoCarrinho(produto, quantidade, precoUnitario, mensagemExtra = '', promocao = null, opcoes = {}) {
    if (pdvPedidoHandoff && !pdvCarregandoHandoff) {
        showNotification('A composição vinculada ao Pedido não pode ser alterada no PDV.', 'warning');
        return;
    }
    const tipoVenda = normalizarTipoVendaItem(opcoes);
    const etiquetaBalanca = opcoes && opcoes.etiquetaBalanca && typeof opcoes.etiquetaBalanca === 'object'
        ? opcoes.etiquetaBalanca
        : null;
    const subtotalEtiquetaFixo = etiquetaBalanca && etiquetaBalanca.subtotalFixo != null
        ? Number(etiquetaBalanca.subtotalFixo)
        : null;

    if (tipoVendaEhUnidade(tipoVenda)) {
        quantidade = Math.max(0, Math.round(Number(quantidade || 0)));
        precoUnitario = Number(produto.preco_unidade ?? precoUnitario ?? 0);
    } else if (etiquetaBalanca) {
        // Etiqueta: 3 casas + preço cadastrado (sem promoção/atacado)
        quantidade = normalizarQuantidadeEtiquetaPdv(quantidade);
        precoUnitario = Number(precoUnitario || produto.preco_venda || 0);
        promocao = null;
    } else {
        quantidade = normalizarQuantidadePdv(quantidade, produto);
        precoUnitario = Number(precoUnitario || 0);
    }

    if (quantidade <= 0 || precoUnitario <= 0) {
        showNotification('Quantidade ou preço inválido.', 'warning');
        return;
    }

    const quantidadeEstoque = obterQuantidadeEstoqueParaVenda(produto, quantidade, tipoVenda);
    if (tipoVendaEhUnidade(tipoVenda) && quantidadeEstoque <= 0) {
        showNotification('Peso médio da unidade não configurado para este produto.', 'warning');
        return;
    }

    if (!pdvNotificarEstoqueInsuficiente(produto, quantidadeEstoque)) {
        return;
    }

    const precoPromocional = promocao && !tipoVendaEhUnidade(tipoVenda) && !etiquetaBalanca
        ? Number(promocao.preco_promocional || precoUnitario)
        : precoUnitario;
    const percentualPromocao = promocao && !tipoVendaEhUnidade(tipoVenda) && !etiquetaBalanca
        ? Number(promocao.desconto_percentual || 0)
        : 0;

    // calcula preco final considerando promoção primeiro, depois atacado (se mais vantajoso)
    let precoFinal = precoPromocional;
    let descontoAtacadoItem = 0;

    // Handoff de pedido/consolidada: cada linha do snapshot vira uma linha no carrinho.
    // Mesclar pelo produto_id apagaria o segundo pastel (ou a segunda bebida) da mesa.
    const itemExistente = pdvCarregandoHandoff
        ? null
        : carrinho.find(item =>
            Number(item.id) === Number(produto.id) && normalizarTipoVendaItem(item) === tipoVenda
        );

    if (itemExistente) {
        const novaQuantidadeBruta = Number(itemExistente.quantidade) + quantidade;
        const novaQuantidade = tipoVendaEhUnidade(tipoVenda)
            ? novaQuantidadeBruta
            : (etiquetaBalanca
                ? normalizarQuantidadeEtiquetaPdv(novaQuantidadeBruta)
                : Number(novaQuantidadeBruta.toFixed(2)));
        const novaQuantidadeEstoque = obterQuantidadeEstoqueParaVenda(produto, novaQuantidade, tipoVenda);

        if (!pdvNotificarEstoqueInsuficiente(produto, novaQuantidadeEstoque)) {
            return;
        }

        if (itemTemPrecoManualPdv(itemExistente)) {
            // preço/desconto definido pelo operador é preservado (sem reaplicar atacado/promoção)
            precoFinal = Number(itemExistente.preco_unitario || precoFinal);
            descontoAtacadoItem = Number(itemExistente.desconto_atacado || 0);
        } else if (!etiquetaBalanca && !tipoVendaEhUnidade(tipoVenda) && Number(produto.venda_atacado || 0) === 1) {
            // reavaliar preço atacado com a nova quantidade total (nunca em etiqueta de balança)
            const atac = obterPrecoAtacado(produto.id, novaQuantidade, precoFinal, produto);
            precoFinal = atac.preco;
            descontoAtacadoItem = atac.descontoAtacado;
            itemExistente.tipo_preco = atac.isAtacado ? 'atacado' : 'varejo';
        }

        const precoBase = tipoVendaEhUnidade(tipoVenda)
            ? Number(produto.preco_unidade || precoFinal)
            : Number(produto.preco_venda || precoFinal);
        if (motorPrecoAtacadoDisponivel()) {
            aplicarCalculoMotorItemPdv(itemExistente, {
                precoOriginal: precoBase,
                quantidade: novaQuantidade,
                precoUnitarioInformado: precoFinal
            });
        } else {
            itemExistente.preco_unitario = precoFinal;
            itemExistente.desconto_percentual = precoBase > 0 ? Number(((1 - precoFinal / precoBase) * 100).toFixed(2)) : 0;
            itemExistente.subtotal = Number((novaQuantidade * precoFinal).toFixed(2));
        }

        itemExistente.quantidade = novaQuantidade;
        itemExistente.promocao_id = promocao?.id || null;
        itemExistente.preco_origem = precoPromocional;
        if (!itemTemPrecoManualPdv(itemExistente)) itemExistente.desconto_manual = 0;
        itemExistente.desconto_atacado = descontoAtacadoItem;
        itemExistente.tipo_venda = tipoVenda;
        if (subtotalEtiquetaFixo != null && Number.isFinite(subtotalEtiquetaFixo)) {
            itemExistente.subtotal = Number((Number(itemExistente.subtotal || 0) + subtotalEtiquetaFixo).toFixed(2));
        }
    } else {
        // avaliar atacado para quantidade inicial (nunca em etiqueta de balança)
            if (!etiquetaBalanca && !tipoVendaEhUnidade(tipoVenda) && Number(produto.venda_atacado || 0) === 1) {
                const atac = obterPrecoAtacado(produto.id, quantidade, precoFinal, produto);
                precoFinal = atac.preco;
                descontoAtacadoItem = atac.descontoAtacado;
            }

            const precoBase = tipoVendaEhUnidade(tipoVenda)
                ? Number(produto.preco_unidade || precoFinal)
                : Number(produto.preco_venda || precoFinal);

            const qtdCarrinho = tipoVendaEhUnidade(tipoVenda)
                ? quantidade
                : (etiquetaBalanca ? normalizarQuantidadeEtiquetaPdv(quantidade) : Number(quantidade.toFixed(2)));

            const novoItem = {
                id: produto.id,
                nome: produto.nome,
                quantidade: qtdCarrinho,
                preco_unitario: precoFinal,
                preco_base: precoBase,
                preco_origem: precoPromocional,
                preco_editado_manual: 0,
                desconto_percentual: 0,
                desconto_valor: 0,
                desconto_manual: 0,
                promocao_id: promocao?.id || null,
                desconto_atacado: descontoAtacadoItem,
                tipo_preco: (Number(produto.venda_atacado || 0) === 1 && descontoAtacadoItem > 0) ? 'atacado' : 'varejo',
                subtotal: 0,
                item_fiscal: Number(produto.item_fiscal || 0),
                tipo_venda: tipoVenda
            };

            if (subtotalEtiquetaFixo != null && Number.isFinite(subtotalEtiquetaFixo)) {
                novoItem.subtotal = Number(subtotalEtiquetaFixo.toFixed(2));
            } else if (motorPrecoAtacadoDisponivel()) {
                aplicarCalculoMotorItemPdv(novoItem, {
                    precoOriginal: precoBase,
                    quantidade: qtdCarrinho,
                    precoUnitarioInformado: precoFinal
                });
            } else {
                novoItem.subtotal = Number((qtdCarrinho * precoFinal).toFixed(2));
            }

            carrinho.push(novoItem);
    }

    const idxDestaque = carrinho.findIndex((item) =>
        Number(item.id) === Number(produto.id) && normalizarTipoVendaItem(item) === tipoVenda
    );
    // Nova venda após entrega configurada → volta o texto padrão do botão
    if (window.PdvVendaEntrega && typeof PdvVendaEntrega.estaConfigurada === 'function'
        && PdvVendaEntrega.estaConfigurada()) {
        window.pdvEntregaConfigurada = false;
        if (typeof PdvVendaEntrega.definirTipoVendaUi === 'function') {
            PdvVendaEntrega.definirTipoVendaUi('BALCAO');
        }
    }
    destacarLinhaCarrinho(idxDestaque);
    atualizarCarrinho();
    const msgDesconto = percentualPromocao > 0 ? ` (Promoção -${percentualPromocao}%)` : '';
    showNotification(`${produto.nome} adicionado ao carrinho${msgDesconto}${mensagemExtra}.`, 'success');
    focarCampoCodigo({ limpar: true });
}

function abrirModalModoVendaProduto(produto, callback) {
    $('#modalModoVendaProduto').remove();

    const modalHtml = `
        <div class="modal fade" id="modalModoVendaProduto" tabindex="-1">
            <div class="modal-dialog modal-sm modal-dialog-centered">
                <div class="modal-content">
                    <div class="modal-header py-2">
                        <h6 class="modal-title">Como deseja vender?</h6>
                        <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                    </div>
                    <div class="modal-body">
                        <p class="mb-3 fw-bold">${escapeHtml(produto.nome || 'Produto')}</p>
                        <div class="form-check mb-2">
                            <input class="form-check-input" type="radio" name="modoVendaProduto" id="modoVendaPeso" value="PESO" checked>
                            <label class="form-check-label" for="modoVendaPeso">Peso</label>
                        </div>
                        <div class="form-check">
                            <input class="form-check-input" type="radio" name="modoVendaProduto" id="modoVendaUnidade" value="UNIDADE">
                            <label class="form-check-label" for="modoVendaUnidade">Unidade</label>
                        </div>
                    </div>
                    <div class="modal-footer py-2">
                        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancelar</button>
                        <button type="button" class="btn btn-primary" id="btnConfirmarModoVendaProduto">Continuar</button>
                    </div>
                </div>
            </div>
        </div>
    `;

    $('body').append(modalHtml);

    const modalEl = document.getElementById('modalModoVendaProduto');
    const modal = new bootstrap.Modal(modalEl);
    let continuando = false;
    modal.show();

    const confirmar = () => {
        const modo = $('input[name="modoVendaProduto"]:checked').val() || TIPO_VENDA_PESO;
        continuando = true;
        modal.hide();
        callback(modo);
    };

    $('#btnConfirmarModoVendaProduto').off('click').on('click', confirmar);
    modalEl.addEventListener('hidden.bs.modal', function onHidden() {
        modalEl.removeEventListener('hidden.bs.modal', onHidden);
        $('#modalModoVendaProduto').remove();
        // Ao continuar, o próximo modal (quantidade) assume o foco
        if (!continuando) {
            focarCampoCodigo({ limpar: true });
        }
    }, { once: true });
}

function continuarAdicionarProdutoPdv(produto, promocao, tipoVenda = TIPO_VENDA_PESO) {
    if (tipoVendaEhUnidade(tipoVenda)) {
        const qtdTeste = obterQuantidadeEstoqueParaVenda(produto, 1, TIPO_VENDA_UNIDADE);
        const validacaoMinima = pdvValidarEstoqueVenda(produto, qtdTeste > 0 ? qtdTeste : 0.001);
        if (!validacaoMinima.sucesso) {
            showNotification(validacaoMinima.mensagem, 'danger');
            return;
        }

        abrirModalQuantidadeProduto(produto, function (quantidade) {
            adicionarItemNoCarrinho(
                produto,
                quantidade,
                Number(produto.preco_unidade || 0),
                ` - ${quantidade} un.`,
                null,
                { tipo_venda: TIPO_VENDA_UNIDADE }
            );
        }, { tipo_venda: TIPO_VENDA_UNIDADE });
        return;
    }

    if (permiteQuantidadeDecimal(produto)) {
        const unidade = String(produto.unidade || 'UN').toUpperCase();
        abrirModalQuantidadeProduto(produto, function (qtd) {
            const extra = unidadeEhKg(produto)
                ? ` - Peso: ${formatarQuantidadePdv(qtd, produto)} KG`
                : ` - Qtd: ${formatarQuantidadePdv(qtd, produto)} ${unidade}`;
            adicionarItemNoCarrinho(
                produto,
                qtd,
                Number(produto.preco_venda || 0),
                extra,
                promocao,
                { tipo_venda: TIPO_VENDA_PESO }
            );
        });
        return;
    }

    abrirModalQuantidadeProduto(produto, function (quantidade) {
        adicionarItemNoCarrinho(
            produto,
            quantidade,
            Number(produto.preco_venda || 0),
            '',
            promocao,
            { tipo_venda: TIPO_VENDA_PESO }
        );
    });
}

function iniciarFluxoAdicionarProdutoPdv(produto, promocao) {
    if (produtoPermiteEscolhaVendaUnidade(produto)) {
        abrirModalModoVendaProduto(produto, function (tipoVenda) {
            continuarAdicionarProdutoPdv(produto, promocao, tipoVenda);
        });
        return;
    }

    continuarAdicionarProdutoPdv(produto, promocao, TIPO_VENDA_PESO);
}

function adicionarProdutoPorCodigo(codigo) {
    if (!codigo || !codigo.trim()) return;

    // DEBUG 01 — rastreamento PLU (temporário)
    console.log('[PDV] Código recebido:', String(codigo).trim());

    if (!Array.isArray(produtosDisponiveis) || produtosDisponiveis.length === 0) {
        console.log('[PDV DEBUG] INTERRUPÇÃO: produtosDisponiveis vazio — não chama MIP nem legado');
        showNotification('Nenhum produto disponível para venda.', 'warning');
        return;
    }

    const codigoDigitado = String(codigo).trim();

    // Sprint 09 — MIP primeiro; legado só como fallback
    console.log('[PDV] Chamando ProdutoIdentidadeService (via /produtos/identificar)');
    adicionarProdutoPorCodigoViaMip(codigoDigitado);
}

/**
 * Caminho legado — cache local (fallback Sprint 09).
 * RC1: etiquetas de balança NUNCA passam pelo parser legado.
 */
function adicionarProdutoPorCodigoLegado(codigoDigitado) {
    // RC1 — etiquetas só pelo Motor de Equipamentos
    if (codigoEhBalanca(codigoDigitado)) {
        showNotification('Nenhuma balança configurada para o PDV.', 'warning');
        return;
    }

    const produto = encontrarProdutoPorCodigoExato(codigoDigitado);

    if (!produto) {
        showNotification(`Produto não encontrado: ${codigoDigitado}`, 'danger');
        return;
    }

    const validacaoMinima = pdvValidarEstoqueVenda(produto, 1);
    if (!validacaoMinima.sucesso) {
        showNotification(validacaoMinima.mensagem, 'danger');
        return;
    }

    buscarPromocaoAtivaProduto(produto.id).then(promocao => {
        iniciarFluxoAdicionarProdutoPdv(produto, promocao);
    });
}

/**
 * Porta oficial MIP + Motor Equipamentos (RC1).
 * Etiqueta: Motor → layout ativo? → Parser → MIP(PLU) → carrinho
 * Sem layout ativo: mensagem amigável e encerra (sem parser legado).
 */
async function adicionarProdutoPorCodigoViaMip(codigoDigitado) {
    let resultado = null;
    let parseMotor = null;
    let codigoParaMip = String(codigoDigitado || '').trim();
    const ehEtiqueta = codigoEhBalanca(codigoParaMip);
    const t0Total = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    let consultas = 0;
    let tempoMotorMs = 0;
    let tempoParserMs = 0;
    let tempoMipMs = 0;

    const nowMs = () => ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now());

    try {
        if (ehEtiqueta) {
            consultas += 1;
            const t0Motor = nowMs();
            parseMotor = await interpretarEtiquetaViaMotorEquipamentos(codigoParaMip);
            const metricas = parseMotor.metricas || {};
            tempoMotorMs = Number(metricas.tempoMotorMs != null ? metricas.tempoMotorMs : (nowMs() - t0Motor));
            tempoParserMs = Number(metricas.tempoParserMs || 0);

            if (parseMotor.semLayoutAtivo) {
                pdvAuditoriaEquipamentos('sem_layout_ativo', {
                    codigo: codigoParaMip,
                    resultado: 'BLOQUEADO',
                    mensagem: parseMotor.mensagem,
                    tempoMotorMs,
                    tempoParserMs: 0,
                    tempoMipMs: 0,
                    tempoTotalMs: Number((nowMs() - t0Total).toFixed(3)),
                    quantidadeConsultas: consultas,
                    layoutUtilizado: null,
                    pluExtraido: null
                });
                showNotification('Nenhuma balança configurada para o PDV.', 'warning');
                return;
            }

            // PLU "0" / "00" / "0000" são válidos — não usar truthiness frouxa
            const pluMotor = parseMotor.resultado && parseMotor.resultado.plu;
            const pluRawMotor = parseMotor.resultado && parseMotor.resultado.pluRaw;
            const pluOk = pluMotor === 0
                || (pluMotor != null && String(pluMotor).replace(/\D/g, '').length > 0)
                || (pluRawMotor != null && String(pluRawMotor).replace(/\D/g, '').length > 0);
            if (!parseMotor.sucesso || !parseMotor.resultado || !pluOk) {
                pdvAuditoriaEquipamentos('parser_falhou', {
                    codigo: codigoParaMip,
                    resultado: 'FALHA_PARSER',
                    mensagem: parseMotor.mensagem || null,
                    tempoMotorMs,
                    tempoParserMs,
                    tempoMipMs: 0,
                    tempoTotalMs: Number((nowMs() - t0Total).toFixed(3)),
                    quantidadeConsultas: consultas,
                    layoutUtilizado: parseMotor.layout && parseMotor.layout.preset_id
                        ? parseMotor.layout.preset_id
                        : null,
                    pluExtraido: null
                });
                showNotification(
                    parseMotor.mensagem || 'Não foi possível interpretar a etiqueta no Motor de Equipamentos.',
                    'warning'
                );
                return;
            }

            // Preferir pluRaw (com zeros) para achar cadastro 00 / 0000
            codigoParaMip = String(
                (pluRawMotor != null && String(pluRawMotor).trim() !== '')
                    ? pluRawMotor
                    : pluMotor
            );
            consultas += 1;
            const t0Mip = nowMs();
            resultado = await identificarProdutoViaMip(codigoParaMip, { aposMotorEquipamentos: true });
            tempoMipMs = Number((nowMs() - t0Mip).toFixed(3));
        } else {
            consultas += 1;
            const t0Mip = nowMs();
            resultado = await identificarProdutoViaMip(codigoParaMip);
            tempoMipMs = Number((nowMs() - t0Mip).toFixed(3));
        }
    } catch (err) {
        pdvAuditoriaEquipamentos('erro_fluxo', {
            codigo: String(codigoDigitado || ''),
            resultado: 'ERRO',
            mensagem: err && err.message ? err.message : String(err),
            tempoMotorMs,
            tempoParserMs,
            tempoMipMs,
            tempoTotalMs: Number((nowMs() - t0Total).toFixed(3)),
            quantidadeConsultas: consultas,
            layoutUtilizado: parseMotor && parseMotor.layout ? parseMotor.layout.preset_id : null,
            pluExtraido: parseMotor && parseMotor.resultado ? parseMotor.resultado.plu : null
        });
        if (ehEtiqueta) {
            showNotification(
                (err && err.message) || 'Falha ao processar etiqueta no Motor de Equipamentos.',
                'danger'
            );
            return;
        }
        adicionarProdutoPorCodigoLegado(codigoDigitado);
        return;
    }

    const layoutId = (parseMotor && parseMotor.layout && parseMotor.layout.preset_id)
        || (parseMotor && parseMotor.resultado && parseMotor.resultado.layoutId)
        || null;
    const pluExtraido = parseMotor && parseMotor.resultado ? parseMotor.resultado.plu : null;
    const pluRawExtraido = parseMotor && parseMotor.resultado ? parseMotor.resultado.pluRaw : null;

    /** Fallback local quando MIP off/não acha — etiqueta já interpretada pelo Motor */
    const resolverEtiquetaNoCacheLocal = () => {
        if (!ehEtiqueta || !parseMotor || !parseMotor.resultado) return null;
        return encontrarProdutoPorPluBalanca(parseMotor.resultado.plu, parseMotor.resultado.pluRaw);
    };

    if (resultado && resultado.habilitado === false) {
        if (ehEtiqueta) {
            const local = resolverEtiquetaNoCacheLocal();
            if (local && local.id) {
                resultado = {
                    encontrado: true,
                    habilitado: false,
                    produtoId: local.id,
                    produto: local,
                    fallbackLegado: true,
                    strategy: 'CACHE_PLU_PDV'
                };
                pdvAuditoriaEquipamentos('fallback_plu_local_mip_off', {
                    codigo: String(codigoDigitado || ''),
                    resultado: 'OK_CACHE',
                    produtoId: local.id,
                    pluExtraido,
                    pluRaw: pluRawExtraido,
                    tempoMotorMs,
                    tempoParserMs,
                    tempoMipMs,
                    tempoTotalMs: Number((nowMs() - t0Total).toFixed(3)),
                    quantidadeConsultas: consultas,
                    layoutUtilizado: layoutId
                });
            } else {
                showNotification(`Produto não encontrado: PLU ${codigoParaMip}`, 'danger');
                pdvAuditoriaEquipamentos('mip_desabilitado', {
                    codigo: String(codigoDigitado || ''),
                    resultado: 'MIP_OFF',
                    tempoMotorMs, tempoParserMs, tempoMipMs,
                    tempoTotalMs: Number((nowMs() - t0Total).toFixed(3)),
                    quantidadeConsultas: consultas,
                    layoutUtilizado: layoutId,
                    pluExtraido
                });
                return;
            }
        } else {
            adicionarProdutoPorCodigoLegado(codigoDigitado);
            return;
        }
    }

    if (!resultado || !resultado.encontrado) {
        pdvAuditoriaEquipamentos('produto_nao_encontrado', {
            codigo: String(codigoDigitado || ''),
            resultado: 'NAO_ENCONTRADO',
            tempoMotorMs, tempoParserMs, tempoMipMs,
            tempoTotalMs: Number((nowMs() - t0Total).toFixed(3)),
            quantidadeConsultas: consultas,
            layoutUtilizado: layoutId,
            pluExtraido
        });
        if (ehEtiqueta) {
            const local = resolverEtiquetaNoCacheLocal();
            if (local && local.id) {
                resultado = {
                    encontrado: true,
                    produtoId: local.id,
                    produto: local,
                    fallbackLegado: true,
                    strategy: 'CACHE_PLU_PDV'
                };
                pdvAuditoriaEquipamentos('fallback_plu_local', {
                    codigo: String(codigoDigitado || ''),
                    resultado: 'OK_CACHE',
                    produtoId: local.id,
                    pluExtraido,
                    pluRaw: pluRawExtraido
                });
            } else {
                showNotification(`Produto não encontrado: PLU ${codigoParaMip}`, 'danger');
                return;
            }
        } else {
            adicionarProdutoPorCodigoLegado(codigoDigitado);
            return;
        }
    }

    const noCache = encontrarProdutoPorIdPdv(resultado.produtoId);
    const produto = noCache
        || (resultado.produto && resultado.produto.id
            ? encontrarProdutoPorIdPdv(resultado.produto.id)
            : null)
        || resultado.produto;

    if (!produto || !produto.id) {
        if (ehEtiqueta) {
            const local = resolverEtiquetaNoCacheLocal();
            if (local && local.id) {
                // usa local abaixo
                Object.assign(resultado, { produtoId: local.id, produto: local });
            } else {
                showNotification(`Produto não encontrado: PLU ${codigoParaMip}`, 'danger');
                return;
            }
        } else {
            adicionarProdutoPorCodigoLegado(codigoDigitado);
            return;
        }
    }

    const produtoFinalBase = (produto && produto.id)
        ? produto
        : (resultado.produto && resultado.produto.id ? resultado.produto : null);

    if (!produtoFinalBase || !produtoFinalBase.id) {
        if (ehEtiqueta) {
            showNotification(`Produto não encontrado: PLU ${codigoParaMip}`, 'danger');
            return;
        }
        adicionarProdutoPorCodigoLegado(codigoDigitado);
        return;
    }

    const produtoFinal = aplicarSaldosIdentificacaoNoProdutoPdv(produtoFinalBase, resultado);

    const veioDoMotor = Boolean(parseMotor && parseMotor.resultado);

    if (veioDoMotor) {
        if (!unidadeEhKg(produtoFinal)) {
            showNotification(`O produto ${produtoFinal.nome} não está cadastrado como KG.`, 'warning');
            return;
        }

        const calc = calcularItemEtiquetaBalancaPdv(produtoFinal, parseMotor.resultado || {});
        if (!calc.ok) {
            showNotification(calc.mensagem, 'danger');
            return;
        }

        pdvAuditoriaEquipamentos('carrinho_etiqueta', {
            codigo: String(codigoDigitado || ''),
            resultado: 'OK',
            produtoId: produtoFinal.id,
            produtoNome: produtoFinal.nome,
            tipoPayload: calc.tipoPayload,
            quantidade: calc.quantidade,
            valorTotal: calc.subtotal,
            precoUnitario: calc.precoUnitario,
            tempoMotorMs,
            tempoParserMs,
            tempoMipMs,
            tempoTotalMs: Number((nowMs() - t0Total).toFixed(3)),
            quantidadeConsultas: consultas,
            layoutUtilizado: layoutId,
            pluExtraido
        });

        // Sem promoção/atacado: total da etiqueta (VALOR) ou peso × preço (PESO)
        adicionarItemNoCarrinho(
            produtoFinal,
            calc.quantidade,
            calc.precoUnitario,
            calc.mensagemExtra,
            null,
            {
                etiquetaBalanca: {
                    tipoPayload: calc.tipoPayload,
                    subtotalFixo: calc.tipoPayload === 'VALOR' ? calc.subtotal : null
                }
            }
        );
        return;
    }

    const validacaoMinima = pdvValidarEstoqueVenda(produtoFinal, 1);
    if (!validacaoMinima.sucesso) {
        showNotification(validacaoMinima.mensagem, 'danger');
        return;
    }

    pdvAuditoriaEquipamentos('carrinho_normal', {
        codigo: String(codigoDigitado || ''),
        resultado: 'OK',
        produtoId: produtoFinal.id,
        tempoMipMs,
        tempoTotalMs: Number((nowMs() - t0Total).toFixed(3)),
        quantidadeConsultas: consultas,
        layoutUtilizado: null,
        pluExtraido: null
    });

    buscarPromocaoAtivaProduto(produtoFinal.id).then(function(promocao) {
        iniciarFluxoAdicionarProdutoPdv(produtoFinal, promocao);
    });
}

function atualizarQuantidade(index, quantidade) {
    if (pdvPedidoHandoff && !pdvCarregandoHandoff) {
        showNotification('A composição vinculada ao Pedido não pode ser alterada no PDV.', 'warning');
        atualizarCarrinho();
        return;
    }
    const item = carrinho[index];

    if (!item) return;

    const produto = produtosDisponiveis.find(p => Number(p.id) === Number(item.id));
    if (!produto) {
        showNotification('Produto do carrinho não encontrado no cadastro.', 'danger');
        return;
    }

    const vendaUnidade = itemVendaPorUnidade(item);
    const novaQuantidade = vendaUnidade
        ? Math.max(0, Math.round(Number(parseQuantidadePdv(quantidade) || 0)))
        : normalizarQuantidadePdv(parseQuantidadePdv(quantidade), produto);

    if (Number.isNaN(novaQuantidade) || novaQuantidade <= 0) {
        removerItemCarrinho(index);
        return;
    }

    const quantidadeEstoque = vendaUnidade
        ? obterQuantidadeEstoqueParaVenda(produto, novaQuantidade, 'unidade')
        : novaQuantidade;

    if (vendaUnidade && quantidadeEstoque <= 0) {
        showNotification('Peso médio da unidade não configurado para este produto.', 'warning');
        atualizarCarrinho();
        return;
    }

    if (!pdvNotificarEstoqueInsuficiente(produto, quantidadeEstoque)) {
        atualizarCarrinho();
        return;
    }

    // reavaliar o preço comercial a partir da origem (promoção/varejo) quando a quantidade mudar;
    // preço editado manualmente é preservado
    let precoAplicado = Number(item.preco_unitario || 0);
    let descontoAtacadoItem = Number(item.desconto_atacado || 0);
    if (!itemTemPrecoManualPdv(item)) {
        const comercial = resolverPrecoComercialItemPdv(item, produto, novaQuantidade);
        precoAplicado = comercial.preco;
        descontoAtacadoItem = comercial.descontoAtacado;
        if (comercial.tipoPreco) item.tipo_preco = comercial.tipoPreco;
        // o motor volta a ser a autoridade do desconto: desconto informado antes não sobrevive à nova quantidade
        if (Number(item.preco_origem) > 0) item.desconto_manual = 0;
    }

    item.quantidade = novaQuantidade;
    item.desconto_atacado = Number((descontoAtacadoItem || 0).toFixed(2));
    const precoBase = obterPrecoBaseItemPdv(item, produto);

    if (motorPrecoAtacadoDisponivel()) {
        aplicarCalculoMotorItemPdv(item, {
            precoOriginal: precoBase,
            quantidade: novaQuantidade,
            precoUnitarioInformado: precoAplicado
        });
    } else {
        item.preco_unitario = precoAplicado;
        item.desconto_percentual = precoBase > 0 ? Number(((1 - precoAplicado / precoBase) * 100).toFixed(2)) : 0;
        item.desconto_valor = Number(((precoBase * novaQuantidade * Number(item.desconto_percentual || 0)) / 100).toFixed(2));
        item.subtotal = Number((item.preco_unitario * novaQuantidade).toFixed(2));
    }
    animarTotalLinhaCarrinho(index);
    atualizarCarrinho();
    focarCampoCodigo({ limpar: true });
}

// Remove a edição manual e volta ao preço comercial calculado a partir da origem (promoção/varejo + faixa).
function restaurarPrecoComercialItemPdv(item, produto) {
    if (!(Number(item.preco_origem) > 0)) {
        item.preco_origem = obterPrecoBaseItemPdv({ ...item, preco_unitario: 0 }, produto);
    }
    item.preco_editado_manual = 0;
    item.desconto_manual = 0;
    const comercial = resolverPrecoComercialItemPdv(item, produto, Number(item.quantidade || 0));
    if (comercial.tipoPreco) item.tipo_preco = comercial.tipoPreco;
    item.desconto_atacado = Number((comercial.descontoAtacado || 0).toFixed(2));
    aplicarCalculoMotorItemPdv(item, {
        precoOriginal: obterPrecoBaseItemPdv(item, produto),
        quantidade: item.quantidade,
        precoUnitarioInformado: comercial.preco
    });
}

function atualizarPercentual(index, percentual) {
    const item = carrinho[index];
    if (!item) return;

    const produto = produtosDisponiveis.find(p => Number(p.id) === Number(item.id));
    const precoBase = obterPrecoBaseItemPdv(item, produto);
    if (precoBase <= 0) return;

    if (!(Number(percentual || 0) > 0) && produto && motorPrecoAtacadoDisponivel()) {
        restaurarPrecoComercialItemPdv(item, produto);
        animarTotalLinhaCarrinho(index);
        atualizarCarrinho();
        focarCampoCodigo({ limpar: true });
        return;
    }

    if (motorPrecoAtacadoDisponivel()) {
        aplicarCalculoMotorItemPdv(item, {
            precoOriginal: precoBase,
            quantidade: item.quantidade,
            percentualDesconto: Number(percentual || 0)
        });
    } else {
        const pct = Number(percentual || 0);
        const qtd = Number(item.quantidade || 0);
        const bruto = Number((precoBase * qtd).toFixed(2));
        const valorDesc = Number(((bruto * pct) / 100).toFixed(2));
        const precoAplicado = Number((precoBase * (1 - pct / 100)).toFixed(2));
        item.desconto_percentual = Number(pct.toFixed(2));
        item.desconto_valor = valorDesc;
        item.preco_unitario = precoAplicado > 0 ? precoAplicado : 0.01;
        item.preco_base = precoBase;
        item.subtotal = Number((item.preco_unitario * qtd).toFixed(2));
    }

    // o desconto substitui o preço digitado; a flag só vale para a edição explícita do preço unitário
    item.preco_editado_manual = 0;
    animarTotalLinhaCarrinho(index);
    atualizarCarrinho();
    focarCampoCodigo({ limpar: true });
}

function atualizarDescontoValor(index, valorDesconto) {
    const item = carrinho[index];
    if (!item) return;

    const produto = produtosDisponiveis.find(p => Number(p.id) === Number(item.id));
    const precoBase = obterPrecoBaseItemPdv(item, produto);
    if (precoBase <= 0) return;

    const qtd = Number(item.quantidade || 0);
    const bruto = precoBase * qtd;
    const desc = Math.min(Math.max(0, Number(valorDesconto || 0)), bruto);

    if (!(desc > 0) && produto && motorPrecoAtacadoDisponivel()) {
        restaurarPrecoComercialItemPdv(item, produto);
        animarTotalLinhaCarrinho(index);
        atualizarCarrinho();
        focarCampoCodigo({ limpar: true });
        return;
    }

    if (motorPrecoAtacadoDisponivel() && typeof MotorPrecoAtacado.calcularLinhaDescontoValor === 'function') {
        const calc = MotorPrecoAtacado.calcularLinhaDescontoValor({
            precoOriginal: precoBase,
            quantidade: qtd,
            valorDesconto: desc
        });
        item.preco_base = precoBase;
        item.preco_unitario = calc.precoUnitarioInterno;
        item.desconto_percentual = calc.percentualDesconto;
        item.desconto_valor = Number(MotorPrecoAtacado.arredondarMoeda(calc.valorDesconto || 0));
        item.subtotal = calc.totalInterno;
        item.subtotal_exibicao = calc.total;
    } else {
        const pct = bruto > 0 ? Number(((desc / bruto) * 100).toFixed(4)) : 0;
        const totalLiq = Number((bruto - desc).toFixed(2));
        item.preco_base = precoBase;
        item.desconto_percentual = pct;
        item.desconto_valor = Number(desc.toFixed(2));
        item.preco_unitario = qtd > 0 ? Number((totalLiq / qtd).toFixed(6)) : precoBase;
        item.subtotal = totalLiq;
    }

    item.desconto_manual = desc > 0 ? 1 : 0;
    item.preco_editado_manual = 0;
    animarTotalLinhaCarrinho(index);
    atualizarCarrinho();
    focarCampoCodigo({ limpar: true });
}

function aplicarDescontoPercentualComAuth(index, percentual, $input, valorAnterior) {
    const pct = Math.max(0, Math.min(100, Number(percentual || 0)));
    if (pct <= 0) {
        const item = carrinho[index];
        if (item) item.desconto_manual = 0;
        atualizarPercentual(index, 0);
        return;
    }
    garantirAutorizacaoDesconto(
        () => {
            const item = carrinho[index];
            if (item) item.desconto_manual = 1;
            atualizarPercentual(index, pct);
        },
        () => {
            if ($input && $input.length) $input.val(Number(valorAnterior || 0).toFixed(2));
            showNotification('Desconto não autorizado.', 'warning');
        }
    );
}

function atualizarPrecoUnitario(index, valor) {
    if (pdvPedidoHandoff && !pdvCarregandoHandoff) {
        showNotification('O preço da composição vinculada ao Pedido não pode ser alterado no PDV.', 'warning');
        atualizarCarrinho();
        return;
    }
    const item = carrinho[index];
    if (!item) return;

    const produto = produtosDisponiveis.find(p => Number(p.id) === Number(item.id));
    const precoBase = obterPrecoBaseItemPdv(item, produto);
    if (precoBase <= 0) return;

    const precoUnitario = Number(valor || 0);
    if (precoUnitario <= 0) return;

    if (motorPrecoAtacadoDisponivel()) {
        aplicarCalculoMotorItemPdv(item, {
            precoOriginal: precoBase,
            quantidade: item.quantidade,
            precoUnitarioInformado: precoUnitario
        });
    } else {
        const percentual = Number(((1 - precoUnitario / precoBase) * 100).toFixed(2));
        item.desconto_percentual = percentual;
        item.preco_unitario = precoUnitario;
        item.preco_base = precoBase;
        item.subtotal = Number((precoUnitario * Number(item.quantidade || 0)).toFixed(2));
    }

    item.preco_editado_manual = 1;
    animarTotalLinhaCarrinho(index);
    atualizarCarrinho();
    focarCampoCodigo({ limpar: true });
}

function removerItemCarrinho(index) {
    if (pdvPedidoHandoff && !pdvCarregandoHandoff) {
        showNotification('A composição vinculada ao Pedido não pode ser alterada no PDV.', 'warning');
        return;
    }
    const item = carrinho[index];
    if (!item) return;

    const finish = () => {
        carrinho.splice(index, 1);
        atualizarCarrinho();
        showNotification(`${item.nome} removido do carrinho.`, 'info');
        focarCampoCodigo({ limpar: true });
    };

    const $tr = $(`#tabelaItensVendaPdv tr[data-item-index="${index}"]`);
    if ($tr.length && !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
        $tr.addClass('pdv-item-removido');
        setTimeout(finish, 200);
        return;
    }
    finish();
}

function limparCarrinho() {
    if (pdvPedidoHandoff) {
        showNotification('Use “Cancelar venda” para abandonar a composição do Pedido.', 'warning');
        return;
    }
    if (carrinho.length === 0) {
        if (window.PdvVendaEntrega && typeof PdvVendaEntrega.limparEstadoEntregaUi === 'function') {
            PdvVendaEntrega.limparEstadoEntregaUi();
        }
        focarCampoCodigo({ limpar: true });
        return;
    }
    if (!window.confirm('Tem certeza que deseja limpar todo o carrinho?')) return;

    carrinho = [];
    formaPagamentoSelecionada = null;
    vendaPrazoInfo = null;
    clienteSelecionado = null;
    limparCpfCnpjNotaCapturado();
    $('#descontoPdv').val(0);
    $('#formaPagamentoPdv').val('');
    $('#pdvClienteBox').hide();
    $('#pdvDinheiroBox').hide();
    limparCamposPrazo();
    if (window.PdvVendaEntrega && typeof PdvVendaEntrega.limparEstadoEntregaUi === 'function') {
        PdvVendaEntrega.limparEstadoEntregaUi();
    }
    atualizarCarrinho();
    focarCampoCodigo({ limpar: true });
    showNotification('Carrinho limpo com sucesso.', 'info');
}

/**
 * PDV-MULTIEMPRESA-12 — mensagem curta ao operador (sem gargalos técnicos).
 * Detalhes permanecem só no diagnóstico/console.
 */
function resumirMensagemSelecaoEmpresaPdv(estado = {}) {
    const code = String(estado.code || estado.codigo || '').toUpperCase();
    const bruto = String(estado.mensagem || estado.error || estado.mensagemBruta || '');
    if (/CAIXA_INCOMPATIVEL/.test(code) || /caixa/i.test(bruto) && /empresa/i.test(bruto)) {
        return 'Caixa incompatível com a empresa da venda. Abra o caixa na empresa correta.';
    }
    if (/TIPO_SALDO/.test(code)) {
        return 'Não foi possível definir o tipo fiscal da venda.';
    }
    if (/MATRIZ_AUSENTE|MATRIZ_AMBIGUA/.test(code)) {
        return 'Cadastro de empresas incompleto para seleção automática.';
    }
    if (/NENHUMA_EMPRESA_ELEGIVEL|SEM_ACESSO/i.test(code + bruto)) {
        return 'Nenhuma empresa autorizada para este usuário consegue atender à venda.';
    }
    if (/NENHUMA_EMPRESA_ATENDE|ESTOQUE_INSUFICIENTE|INSUMO_INSUFICIENTE|Gargalos:/i.test(code + bruto)) {
        return 'Estoque insuficiente para a venda nesta empresa. Ajuste quantidades ou o tipo fiscal.';
    }
    if (/SELECAO|EMPRESA|SELETOR/i.test(code)) {
        return 'Não foi possível definir a empresa da venda.';
    }
    if (bruto && !/Gargalos:|necessário \d|disponível \d|INSUMO_|ESTOQUE_INSUFICIENTE/i.test(bruto)) {
        const curta = bruto.replace(/\s+/g, ' ').trim();
        return curta.length > 120 ? `${curta.slice(0, 117)}…` : curta;
    }
    return 'Não foi possível concluir a seleção automática da empresa.';
}

function registrarDiagnosticoSelecaoEmpresaPdv(estado = {}) {
    try {
        const detalhe = {
            code: estado.code || estado.codigo || null,
            mensagem: estado.mensagemBruta || estado.mensagem || estado.error || null,
            selecao: estado.selecao || null,
            gargalos: estado.gargalos || null
        };
        if (typeof console !== 'undefined' && console.warn) {
            console.warn('[PDV][selecao-empresa]', detalhe);
        }
    } catch (_) { /* diagnóstico best-effort */ }
}

function garantirBannerSelecaoEmpresaPdv() {
    let el = document.getElementById('pdv-selecao-empresa-info');
    if (el) {
        // Corrige banner legado inserido dentro de <table> (antes do tbody).
        if (el.parentElement && el.parentElement.tagName === 'TABLE') {
            el.remove();
            el = null;
        } else {
            return el;
        }
    }
    // Área própria: fora da tabela de itens (não deforma a lista de produtos).
    const secaoItens = document.querySelector('.pdv-itens')
        || document.querySelector('.pdv-card.pdv-itens');
    const header = secaoItens && secaoItens.querySelector('.pdv-card-header');
    const scroll = secaoItens && secaoItens.querySelector('.pdv-itens-scroll');
    const ancoraForaTabela = scroll
        || document.querySelector('.pdv-resumo')
        || document.querySelector('#pdv-content')
        || document.body;

    el = document.createElement('div');
    el.id = 'pdv-selecao-empresa-info';
    el.className = 'pdv-selecao-empresa-info';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.style.cssText = [
        'font-size:0.82rem',
        'line-height:1.35',
        'padding:0.4rem 0.65rem',
        'margin:0.4rem 0.75rem 0.25rem',
        'border-radius:4px',
        'background:#f1f5f9',
        'color:#334155',
        'max-height:2.8em',
        'overflow:hidden',
        'text-overflow:ellipsis',
        'white-space:nowrap',
        'flex-shrink:0'
    ].join(';');
    el.textContent = 'Empresa da venda: aguardando avaliação do carrinho…';

    if (header && header.parentNode) {
        if (scroll && scroll.parentNode === header.parentNode) {
            header.parentNode.insertBefore(el, scroll);
        } else {
            header.insertAdjacentElement('afterend', el);
        }
    } else if (ancoraForaTabela && ancoraForaTabela.parentNode && ancoraForaTabela !== document.body) {
        ancoraForaTabela.parentNode.insertBefore(el, ancoraForaTabela);
    } else {
        document.body.prepend(el);
    }
    return el;
}

function renderBannerSelecaoEmpresaPdv(estado) {
    const el = garantirBannerSelecaoEmpresaPdv();
    if (!estado || estado.aplicada === false) {
        el.style.background = '#f1f5f9';
        el.style.color = '#334155';
        el.style.whiteSpace = 'nowrap';
        el.textContent = estado && estado.mensagem
            ? String(estado.mensagem)
            : 'Empresa da venda: definida automaticamente pelo servidor.';
        el.title = '';
        return;
    }
    if (estado.bloqueio || estado.error) {
        const bruto = estado.mensagemBruta || estado.mensagem || estado.error || '';
        const curta = resumirMensagemSelecaoEmpresaPdv({
            ...estado,
            mensagem: bruto,
            mensagemBruta: bruto
        });
        registrarDiagnosticoSelecaoEmpresaPdv({
            ...estado,
            mensagemBruta: bruto
        });
        el.style.background = '#fef2f2';
        el.style.color = '#991b1b';
        el.style.whiteSpace = 'normal';
        el.style.maxHeight = '3.6em';
        el.style.overflow = 'hidden';
        el.textContent = curta;
        el.title = curta;
        return;
    }
    el.style.background = '#ecfdf5';
    el.style.color = '#065f46';
    el.style.whiteSpace = 'nowrap';
    el.style.maxHeight = '2.8em';
    const emp = estado.empresa_id != null ? estado.empresa_id : (estado.selecionada && estado.selecionada.empresaId);
    const modo = estado.modo_selecao === 'MANUAL' || (estado.selecao && estado.selecao.selecaoManual === true)
        ? 'manual'
        : 'automática';
    el.textContent = `Empresa da venda: #${emp} (${modo})`;
    el.title = estado.justificativa ? String(estado.justificativa) : '';
}

function agendarAtualizacaoSelecaoEmpresaPdv() {
    if (selecaoEmpresaPdvTimer) clearTimeout(selecaoEmpresaPdvTimer);
    selecaoEmpresaPdvTimer = setTimeout(() => {
        atualizarSelecaoEmpresaPdv({ silencioso: true }).catch(() => { /* preview best-effort */ });
    }, 400);
}

/**
 * PDV MULTIEMPRESA — seleção manual da empresa da venda.
 * Proteção: nunca troca de empresa com carrinho, venda ou pagamento em andamento.
 */
function pdvPagamentoEmAndamento() {
    if (typeof $ === 'undefined' || !$('#modalPagamentoPDV').length) {
        return pagamentoFiscalAtual != null;
    }
    return pagamentoFiscalAtual != null
        || $('#modalPagamentoPDV').hasClass('show')
        || $('#modalValorDireto').hasClass('show');
}

function pdvPermiteTrocarEmpresaVenda() {
    if (vendaEmProcessamento) {
        return { ok: false, motivo: 'Há uma venda em processamento. Aguarde a finalização antes de trocar a empresa.' };
    }
    if (pdvPagamentoEmAndamento()) {
        return { ok: false, motivo: 'Há um pagamento em andamento. Conclua ou cancele o pagamento antes de trocar a empresa.' };
    }
    if (Array.isArray(carrinho) && carrinho.length > 0) {
        return { ok: false, motivo: 'Esvazie o carrinho antes de trocar a empresa da venda.' };
    }
    return { ok: true };
}

/**
 * Bloqueia a troca de empresa também pelo seletor global da barra lateral:
 * o PDV não pode mudar de contexto com operação em andamento.
 */
function instalarGuardaTrocaEmpresaPdv() {
    if (window.__pdvGuardaEmpresaInstalada) return;
    window.__pdvGuardaEmpresaInstalada = true;
    document.addEventListener('change', function (ev) {
        const alvo = ev.target;
        if (!alvo || alvo.id !== 'cds-empresa-select') return;
        const permitido = pdvPermiteTrocarEmpresaVenda();
        if (permitido.ok) return;
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation();
        const atual = window.CdsEmpresaContexto && CdsEmpresaContexto.lerEmpresaId
            ? CdsEmpresaContexto.lerEmpresaId()
            : null;
        alvo.value = atual != null ? String(atual) : '';
        if (typeof showNotification === 'function') {
            showNotification(permitido.motivo, 'warning');
        }
    }, true);
}

function garantirPainelEmpresaVendaPdv() {
    let el = document.getElementById('pdv-empresa-venda-info');
    if (el) return el;
    const banner = garantirBannerSelecaoEmpresaPdv();
    el = document.createElement('div');
    el.id = 'pdv-empresa-venda-info';
    el.className = 'pdv-empresa-venda-info';
    el.style.cssText = [
        'display:flex',
        'align-items:center',
        'gap:0.4rem',
        'font-size:0.78rem',
        'padding:0.3rem 0.65rem',
        'margin:0.25rem 0.75rem 0',
        'border-radius:4px',
        'background:#eff6ff',
        'color:#1e3a8a'
    ].join(';');
    el.innerHTML =
        '<label for="pdv-empresa-venda-select" style="margin:0;font-weight:600;white-space:nowrap">'
        + 'Empresa da venda: </label>'
        + '<select id="pdv-empresa-venda-select" class="form-select form-select-sm" '
        + 'style="width:auto;min-width:11rem;padding:0.1rem 0.4rem;font-size:0.78rem" '
        + 'aria-label="Empresa responsável pela venda"></select>';
    if (banner && banner.parentNode) {
        banner.parentNode.insertBefore(el, banner);
    } else {
        document.body.prepend(el);
    }
    return el;
}

function origemVendaPadraoPdv() {
    return { codigo: '01', nome: 'LOJA FÍSICA', modo: 'LOJA' };
}

function sincronizarOrigemVendaPdvDoHandoff(handoff) {
    if (handoff && handoff.origem_venda_codigo) {
        pdvOrigemVendaAtual = {
            codigo: String(handoff.origem_venda_codigo),
            nome: String(handoff.origem_venda_nome || handoff.origem_venda_codigo),
            modo: String(handoff.origem_venda_modo || 'VENDA_POR_VALOR').toUpperCase() === 'VENDA_POR_VALOR'
                ? 'VENDA_POR_VALOR'
                : 'INFORMADA'
        };
    } else {
        pdvOrigemVendaAtual = origemVendaPadraoPdv();
    }
    renderBannerOrigemVendaPdv();
}

function garantirBannerOrigemVendaPdv() {
    let el = document.getElementById('pdv-origem-venda-info');
    if (el) return el;
    const ancora = document.getElementById('pdv-empresa-venda-info')
        || document.getElementById('pdv-selecao-empresa-info')
        || garantirBannerSelecaoEmpresaPdv();
    el = document.createElement('div');
    el.id = 'pdv-origem-venda-info';
    el.className = 'pdv-origem-venda-info';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.style.cssText = [
        'display:flex',
        'align-items:center',
        'justify-content:space-between',
        'gap:0.75rem',
        'flex-wrap:wrap',
        'font-size:0.86rem',
        'font-weight:700',
        'line-height:1.35',
        'padding:0.45rem 0.75rem',
        'margin:0.25rem 0.75rem 0.35rem',
        'border-radius:6px',
        'border:1px solid #bbf7d0',
        'background:#ecfdf5',
        'color:#065f46'
    ].join(';');
    if (ancora && ancora.parentNode) {
        if (ancora.nextSibling) ancora.parentNode.insertBefore(el, ancora.nextSibling);
        else ancora.parentNode.appendChild(el);
    } else {
        document.body.prepend(el);
    }
    return el;
}

function renderBannerOrigemVendaPdv() {
    const el = garantirBannerOrigemVendaPdv();
    const origem = pdvOrigemVendaAtual || origemVendaPadraoPdv();
    const codigo = String(origem.codigo || '01');
    const nome = String(origem.nome || 'LOJA FÍSICA');
    const modo = String(origem.modo || 'LOJA').toUpperCase();
    const rotuloModo = modo === 'VENDA_POR_VALOR'
        ? 'informada na venda por valor'
        : (modo === 'INFORMADA' ? 'informada' : 'automática — loja física');
    el.innerHTML =
        '<span><span style="font-weight:800;letter-spacing:.02em">ORIGEM DA VENDA:</span> '
        + `<strong style="font-size:1.02em">${codigo} — ${nome.replace(/</g, '&lt;')}</strong></span>`
        + `<span style="font-weight:600;opacity:.85;font-size:0.8rem">(${rotuloModo})</span>`;
    el.title = `Origem ${codigo} — ${nome} (${rotuloModo}). Conferência do operador antes de finalizar.`;
    if (modo === 'VENDA_POR_VALOR' || modo === 'INFORMADA') {
        el.style.background = '#fff7ed';
        el.style.borderColor = '#fdba74';
        el.style.color = '#9a3412';
    } else {
        el.style.background = '#ecfdf5';
        el.style.borderColor = '#bbf7d0';
        el.style.color = '#065f46';
    }
}

function rotuloEmpresaVendaPdv(empresa) {
    if (!empresa) return 'Empresa';
    const nome = String(empresa.nome_fantasia || empresa.razao_social || ('Empresa #' + empresa.id)).trim();
    return nome;
}

function renderSeletorEmpresaVendaPdv(empresas, selecionadaId) {
    const painel = garantirPainelEmpresaVendaPdv();
    const select = painel.querySelector('#pdv-empresa-venda-select');
    if (!select) return;
    select.innerHTML = (empresas || []).map((e) => {
        const sel = Number(e.id) === Number(selecionadaId) ? ' selected' : '';
        return '<option value="' + Number(e.id) + '"' + sel + '>'
            + String(rotuloEmpresaVendaPdv(e)).replace(/</g, '&lt;') + '</option>';
    }).join('');
    painel.title = selecionadaId != null
        ? 'Empresa #' + selecionadaId + ' — troca permitida apenas sem carrinho, venda ou pagamento em andamento.'
        : '';
}

async function pdvSelecionarEmpresaVenda(empresaId) {
    const id = Number(empresaId);
    if (!Number.isInteger(id) || id <= 0) return false;
    const permitido = pdvPermiteTrocarEmpresaVenda();
    if (!permitido.ok) {
        renderSeletorEmpresaVendaPdv(pdvEmpresasAutorizadas, pdvEmpresaVendaManualId
            || (window.CdsEmpresaContexto && CdsEmpresaContexto.lerEmpresaId ? CdsEmpresaContexto.lerEmpresaId() : null));
        if (typeof showNotification === 'function') {
            showNotification(permitido.motivo, 'warning');
        }
        return false;
    }
    try {
        if (window.CdsEmpresaContexto && typeof CdsEmpresaContexto.selecionar === 'function') {
            await CdsEmpresaContexto.selecionar(id);
        } else {
            throw new Error('Contexto de empresa indisponível.');
        }
        pdvEmpresaVendaManualId = id;
        selecaoEmpresaPdvSnapshot = null;
        atualizarEmpresaPdvTopo();
        // Contexto novo: recarrega catálogo/estoque da empresa escolhida.
        $.ajax({
            url: urlProdutosPdv(),
            method: 'GET',
            cache: false,
            success: function (produtos) {
                produtosDisponiveis = normalizarProdutoPdvLista(produtos);
            }
        });
        verificarStatusCaixa();
        atualizarCarrinho();
        agendarAtualizacaoSelecaoEmpresaPdv();
        return true;
    } catch (err) {
        console.warn('[PDV] Falha ao selecionar empresa da venda:', err && err.message ? err.message : err);
        renderSeletorEmpresaVendaPdv(pdvEmpresasAutorizadas, pdvEmpresaVendaManualId
            || (window.CdsEmpresaContexto && CdsEmpresaContexto.lerEmpresaId ? CdsEmpresaContexto.lerEmpresaId() : null));
        if (typeof showNotification === 'function') {
            showNotification((err && err.message) || 'Não foi possível selecionar a empresa.', 'danger');
        }
        return false;
    }
}

async function inicializarSeletorEmpresaVendaPdv(modelo) {
    if (pdvEmpresaSeletorPronto) return;
    pdvEmpresaSeletorPronto = true;
    instalarGuardaTrocaEmpresaPdv();
    const snap = modelo || pdvModeloEmpresaSnapshot || {};
    const modo = snap.pdv_modelo_empresa || 'MULTIPLAS';
    if (modo === 'UNICA') {
        pdvEmpresaVendaManualId = snap.pdv_empresa_id != null ? Number(snap.pdv_empresa_id) : null;
        const painel = garantirPainelEmpresaVendaPdv();
        painel.style.display = 'none';
        atualizarEmpresaPdvTopo();
        return;
    }
    try {
        pdvEmpresasAutorizadas = (window.CdsEmpresaContexto
            && typeof CdsEmpresaContexto.listarDisponiveis === 'function')
            ? await CdsEmpresaContexto.listarDisponiveis()
            : [];
    } catch (err) {
        console.warn('[PDV] Falha ao listar empresas autorizadas:', err && err.message ? err.message : err);
        pdvEmpresasAutorizadas = [];
    }
    if (!Array.isArray(pdvEmpresasAutorizadas) || pdvEmpresasAutorizadas.length === 0) {
        const painel = garantirPainelEmpresaVendaPdv();
        painel.style.display = 'none';
        return;
    }
    const atualId = (window.CdsEmpresaContexto && typeof CdsEmpresaContexto.lerEmpresaId === 'function')
        ? CdsEmpresaContexto.lerEmpresaId()
        : null;
    const ids = pdvEmpresasAutorizadas.map((e) => Number(e.id));
    if (atualId && ids.indexOf(Number(atualId)) === -1) {
        // Contexto atual não autorizado: volta para a matriz/padrão autorizada.
        const padrao = (window.CdsEmpresaContexto && typeof CdsEmpresaContexto.empresaPadrao === 'function')
            ? CdsEmpresaContexto.empresaPadrao(pdvEmpresasAutorizadas)
            : pdvEmpresasAutorizadas[0];
        if (padrao) {
            try { await CdsEmpresaContexto.selecionar(padrao.id); } catch (_) { /* mantém estado */ }
        }
    }
    const efetiva = (window.CdsEmpresaContexto && typeof CdsEmpresaContexto.lerEmpresaId === 'function')
        ? CdsEmpresaContexto.lerEmpresaId()
        : atualId;
    pdvEmpresaVendaManualId = efetiva != null ? Number(efetiva) : null;
    renderSeletorEmpresaVendaPdv(pdvEmpresasAutorizadas, efetiva);
    atualizarEmpresaPdvTopo();
    const select = document.getElementById('pdv-empresa-venda-select');
    if (select) {
        select.addEventListener('change', function () {
            const escolhido = Number(select.value);
            pdvSelecionarEmpresaVenda(escolhido);
        });
    }
}

/**
 * PDV-MULTIEMPRESA-05 — monta itens do preview de seleção de empresa.
 * Propaga apenas campos já presentes e confiáveis no carrinho/contrato.
 * Não inventa tipo_saldo a partir de item_fiscal.
 * @param {Array} itensCarrinho
 * @returns {Array<object>}
 */
function montarItensSelecaoEmpresaPreviewPdv(itensCarrinho) {
    const saida = [];
    for (const item of itensCarrinho || []) {
        const produtoId = Number(item && (item.id != null ? item.id : item.produto_id));
        const quantidade = Number(item && item.quantidade);
        if (!Number.isInteger(produtoId) || produtoId <= 0) continue;
        if (!(quantidade > 0)) continue;

        const out = {
            produto_id: produtoId,
            quantidade
        };

        if (item.unidade != null && String(item.unidade).trim() !== '') {
            out.unidade = String(item.unidade).trim();
        }

        const tipoRaw = item.tipo_saldo != null ? item.tipo_saldo : item.tipoSaldo;
        if (tipoRaw != null && tipoRaw !== '') {
            const normalizado = String(tipoRaw)
                .trim()
                .toUpperCase()
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .replace(/[\s-]+/g, '_');
            if (normalizado === 'FISCAL') {
                out.tipo_saldo = 'FISCAL';
            } else if (normalizado === 'NAO_FISCAL' || normalizado === 'NAOFISCAL') {
                out.tipo_saldo = 'NAO_FISCAL';
            }
            // inválido → omite (fallback operacional no servidor)
        }

        const qF = item.quantidade_fiscal != null ? item.quantidade_fiscal : item.quantidadeFiscal;
        const qNf = item.quantidade_nao_fiscal != null
            ? item.quantidade_nao_fiscal
            : item.quantidadeNaoFiscal;
        const hasQf = qF != null && qF !== '' && Number.isFinite(Number(qF));
        const hasQnf = qNf != null && qNf !== '' && Number.isFinite(Number(qNf));
        if (hasQf) out.quantidade_fiscal = Number(qF);
        if (hasQnf) out.quantidade_nao_fiscal = Number(qNf);

        // Metadado do contrato de venda — NÃO escolhe bucket sozinho no motor.
        if (item.item_fiscal != null && item.item_fiscal !== '') {
            const flag = Number(item.item_fiscal);
            if (Number.isFinite(flag)) out.item_fiscal = flag;
        }

        saida.push(out);
    }
    return saida;
}

async function atualizarSelecaoEmpresaPdv(opcoes = {}) {
    if (!Array.isArray(carrinho) || carrinho.length === 0) {
        selecaoEmpresaPdvSnapshot = null;
        renderBannerSelecaoEmpresaPdv({ aplicada: false, mensagem: 'Empresa da venda: carrinho vazio.' });
        return null;
    }
    const itens = montarItensSelecaoEmpresaPreviewPdv(carrinho);
    // PDV-MULTIEMPRESA-14: mesmo critério de bucket da validação local / operação pretendida.
    const emitir = pdvOperacaoVendaFiscal();
    const headers = { 'Content-Type': 'application/json' };
    const token = localStorage.getItem('token');
    if (token) headers.Authorization = `Bearer ${token}`;
    if (window.CdsEmpresaContexto && typeof CdsEmpresaContexto.headersJson === 'function') {
        Object.assign(headers, CdsEmpresaContexto.headersJson());
    }
    const payloadPreview = {
        itens,
        emitir_fiscal: emitir,
        // Alinha ao Motor F×NF (RC3.15.11): preview usa o mesmo sinal da operação.
        venda_fiscal: emitir,
        origem: 'PDV'
    };
    // PDV MULTIEMPRESA — seleção manual: o preview valida a empresa escolhida
    // pelo operador sem deixar o motor substituí-la silenciosamente.
    if (pdvEmpresaVendaManualId != null) {
        payloadPreview.empresa_venda_id = pdvEmpresaVendaManualId;
    }
    const resp = await fetch(`${API_URL}/vendas/selecao-empresa`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payloadPreview)
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
        selecaoEmpresaPdvSnapshot = null;
        const bruto = data.mensagem || data.error || '';
        const estadoBloqueio = {
            bloqueio: true,
            code: data.code || (data.selecao && data.selecao.bloqueio && data.selecao.bloqueio.codigo),
            error: bruto,
            mensagem: bruto,
            mensagemBruta: bruto,
            selecao: data.selecao || null,
            gargalos: data.gargalos || null
        };
        renderBannerSelecaoEmpresaPdv(estadoBloqueio);
        if (!opcoes.silencioso) {
            showNotification(resumirMensagemSelecaoEmpresaPdv(estadoBloqueio), 'danger');
        }
        return data;
    }
    if (data.motivo === 'PDV_EMPRESA_UNICA') {
        selecaoEmpresaPdvSnapshot = null;
        renderBannerSelecaoEmpresaPdv({
            aplicada: false,
            mensagem: data.mensagem
                || `PDV Empresa única: empresa #${data.empresa_id || pdvModeloEmpresaSnapshot?.pdv_empresa_id || '—'} (servidor).`
        });
        return data;
    }
    selecaoEmpresaPdvSnapshot = {
        empresa_id: data.empresa_id,
        justificativa: data.justificativa,
        hash_carrinho: data.hash_carrinho,
        tipo_saldo: data.tipo_saldo,
        modo_selecao: data.modo_selecao || null
    };
    renderBannerSelecaoEmpresaPdv(data);
    return data;
}

function atualizarCarrinho() {
    sincronizarCarrinhoGlobalPdv();
    agendarAtualizacaoSelecaoEmpresaPdv();
    const tbody = $('#tabelaItensVendaPdv');
    if (tbody.length) {
        tbody.html(renderCarrinhoItens());

        tbody.off('click', '.item-remover').on('click', '.item-remover', function() {
            const index = $(this).data('index');
            removerItemCarrinho(index);
        });

        tbody.off('click', '.pdv-produto-miniatura').on('click', '.pdv-produto-miniatura', function(ev) {
            ev.preventDefault();
            ev.stopPropagation();
            if (typeof ev.stopImmediatePropagation === 'function') {
                ev.stopImmediatePropagation();
            }
            const src = this.getAttribute('data-imagem-src') || this.getAttribute('src');
            const alt = this.getAttribute('alt') || 'Foto do produto';
            abrirFotoProdutoPdv(src, alt);
            return false;
        });

        tbody.off('change').on('change', '.quantidade-item', function() {
            const index = $(this).data('index');
            const item = carrinho[index];
            const produto = item ? produtosDisponiveis.find(p => Number(p.id) === Number(item.id)) : null;
            let novaQtd = parseQuantidadePdv($(this).val());
            if (isNaN(novaQtd) || novaQtd <= 0) {
                removerItemCarrinho(index);
            } else {
                atualizarQuantidade(index, novaQtd);
            }
        });

        tbody.on('change', '.percentual-item', function() {
            const index = $(this).data('index');
            const $input = $(this);
            const valorAnterior = Number(carrinho[index]?.desconto_percentual || 0);
            let percentual = parseFloat($input.val());
            if (isNaN(percentual) || percentual < 0) {
                atualizarCarrinho();
                return;
            }
            aplicarDescontoPercentualComAuth(index, percentual, $input, valorAnterior);
        });

        tbody.on('change', '.desconto-valor-item', function() {
            const index = $(this).data('index');
            const $input = $(this);
            const valorAnterior = obterDescontoValorItemPdv(carrinho[index]);
            let valor = parseFloat($input.val());
            if (isNaN(valor) || valor < 0) {
                atualizarCarrinho();
                return;
            }
            valor = Math.round(valor * 100) / 100;
            if (valor <= 0) {
                atualizarDescontoValor(index, 0);
                return;
            }
            garantirAutorizacaoDesconto(
                () => atualizarDescontoValor(index, valor),
                () => {
                    $input.val(Number(valorAnterior || 0).toFixed(2));
                    showNotification('Desconto não autorizado.', 'warning');
                }
            );
        });

        tbody.on('change', '.valor-item', function() {
            const index = $(this).data('index');
            const valor = parseFloat($(this).val());
            if (isNaN(valor) || valor <= 0) {
                atualizarCarrinho();
                return;
            }
            atualizarPrecoUnitario(index, valor);
        });
    }

    calcularTotal();

    const total = calcularTotalValor();
    // Só habilita finalizar se caixa aberto E houver itens no carrinho
    $('#btnFinalizarVendaPdv').prop('disabled', !caixaAberto || carrinho.length === 0 || total <= 0);
    $('#btnCancelarVendaPdv').prop('disabled', carrinho.length === 0);
    if (window.PdvVendaEntrega && typeof PdvVendaEntrega.atualizarBotaoEntrega === 'function') {
        PdvVendaEntrega.atualizarBotaoEntrega();
    }
}

function calcularSubtotal() {
    const soma = carrinho.reduce((acc, item) => acc + Number(item.subtotal || 0), 0);
    return motorPrecoAtacadoDisponivel() ? MotorPrecoAtacado.arredondarMoeda(soma) : soma;
}

function calcularTotalValor() {
    const subtotal = calcularSubtotal();
    const desconto = parseFloat($('#descontoPdv').val()) || 0;
    const acrescimo = parseFloat($('#acrescimoPdv').val()) || 0;
    return Math.max(0, subtotal - desconto + acrescimo);
}

function obterTotalVendaPDV() {
    return Math.round(calcularTotalValor() * 100) / 100;
}

function calcularTotal() {
    const subtotal = calcularSubtotal();
    const total = calcularTotalValor();
    $('#subtotalPdv').text(formatCurrency(subtotal));
    // exibe desconto atacado (informativo)
    const descontoAtacadoTotal = carrinho.reduce((acc, it) => acc + (Number(it.desconto_atacado || 0)), 0);
    $('#descontoAtacadoPdv').text(formatCurrency(descontoAtacadoTotal));
    // exibe quantidade de itens
    const quantidadeItens = carrinho.reduce((acc, it) => acc + Number(it.quantidade || 0), 0);
    $('#itensPdv').text(quantidadeItens);
    $('#totalPdv').text(formatCurrency(total));

    calcularTrocoPDV();
}

function abrirModalPagamento(onConfirm) {
    if (carrinho.length === 0) {
        showNotification('Adicione itens ao carrinho antes de finalizar a venda.', 'warning');
        return;
    }

    const total = calcularTotalValor();
    if (total <= 0) {
        showNotification('O total da venda deve ser maior que zero.', 'warning');
        return;
    }

    const modalHtml = `
        <div class="modal fade" id="pagamentoModal" tabindex="-1" aria-hidden="true">
            <div class="modal-dialog">
                <div class="modal-content">
                    <div class="modal-header">
                        <h5 class="modal-title">Forma de Pagamento</h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                    </div>
                    <div class="modal-body">
                        <h4 class="text-center mb-3">Total: ${formatCurrency(total)}</h4>

                        <div class="payment-methods mb-3 d-flex flex-wrap gap-2">
                            <button type="button" class="payment-method-btn btn btn-outline-primary" data-pagamento="dinheiro">Dinheiro</button>
                            <button type="button" class="payment-method-btn btn btn-outline-primary" data-pagamento="cartao_credito">Cartão Crédito</button>
                            <button type="button" class="payment-method-btn btn btn-outline-primary" data-pagamento="cartao_debito">Cartão Débito</button>
                            <button type="button" class="payment-method-btn btn btn-outline-primary" data-pagamento="pix">PIX</button>
                            <button type="button" class="payment-method-btn btn btn-outline-primary" data-pagamento="prazo">A Prazo</button>
                        </div>

                        <div id="troco-area" style="display:none;" class="mt-4 p-3 bg-light rounded">
                            <div class="mb-3">
                                <label for="valor-recebido" class="form-label fw-bold">Valor Recebido:</label>
                                <input type="number" step="0.01" class="form-control form-control-lg text-end" id="valor-recebido" placeholder="0,00" autofocus>
                            </div>
                            <div class="mt-3 p-2 bg-white rounded border-2 border-success">
                                <div class="d-flex justify-content-between align-items-center">
                                    <span class="fw-bold">Total:</span>
                                    <span style="font-size:1.2rem;">${formatCurrency(total)}</span>
                                </div>
                                <div class="d-flex justify-content-between align-items-center mt-2">
                                    <span class="fw-bold text-success">Troco:</span>
                                    <span id="troco" style="font-size:1.5rem; color:#198754; font-weight:bold;">R$ 0,00</span>
                                </div>
                            </div>
                            <small class="text-muted d-block mt-2">💡 Dica: Digite o valor e pressione <kbd>Enter</kbd> para confirmar</small>
                        </div>

                        <div id="prazo-area" style="display:none;" class="mt-3 position-relative">
                            <div class="mb-2">
                                <label for="cliente-prazo-busca">Cliente *</label>
                                <input type="text" class="form-control" id="cliente-prazo-busca" placeholder="Digite o nome do cliente">
                                <input type="hidden" id="cliente-prazo-id">
                                <div id="cliente-prazo-sugestoes" class="list-group position-absolute w-100" style="z-index: 9999; display:none;"></div>
                            </div>
                            <div class="mb-2">
                                <label for="parcelas-prazo">Quantidade de Parcelas *</label>
                                <input type="number" min="1" max="24" class="form-control" id="parcelas-prazo" value="1">
                            </div>
                            <div class="mb-2">
                                <label for="primeiro-vencimento-prazo">Primeiro Vencimento *</label>
                                <input type="date" class="form-control" id="primeiro-vencimento-prazo">
                            </div>
                        </div>
                    </div>
                    <div class="modal-footer">
                        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancelar</button>
                        <button type="button" class="btn btn-primary" id="confirmar-pagamento">Confirmar Pagamento</button>
                    </div>
                </div>
            </div>
        </div>
    `;

    $('#modal-container').html(modalHtml);

    const modalEl = document.getElementById('pagamentoModal');
    const modal = new bootstrap.Modal(modalEl);
    modal.show();

    formaPagamentoSelecionada = null;
    vendaPrazoInfo = null;

    $('.payment-method-btn').off('click').on('click', function() {
        selecionarPagamento($(this).data('pagamento'));
    });

    $('#confirmar-pagamento').off('click').on('click', function() {
        confirmarPagamento(modalEl, onConfirm);
    });

    $('#valor-recebido').off('input').on('input', calcularTroco);

    const formaPagamentoAtual = $('#formaPagamentoPdv').val();
    if (formaPagamentoAtual === 'dinheiro') {
        setTimeout(() => selecionarPagamento('dinheiro'), 0);
    }
}

function selecionarPagamento(tipo) {
    formaPagamentoSelecionada = tipo;

    $('.payment-method-btn').removeClass('active btn-primary').addClass('btn-outline-primary');
    $(`.payment-method-btn[data-pagamento="${tipo}"]`).removeClass('btn-outline-primary').addClass('active btn-primary');

    if (tipo === 'dinheiro') {
        $('#troco-area').show();
        $('#prazo-area').hide();
        const saldoRestante = obterSaldoRestantePdv(calcularTotalValor());
        $('#valor-recebido').val(saldoRestante.toFixed(2));
        calcularTroco();
        // Foco automático no campo de valor recebido após pequeno delay
        setTimeout(() => {
            const valorInput = $('#valor-recebido');
            if (valorInput.length) {
                valorInput.trigger('focus');
                valorInput.off('keypress').on('keypress', function(e) {
                    if (e.which === 13) { // Enter
                        e.preventDefault();
                        document.getElementById('confirmar-pagamento').click();
                    }
                });
            }
        }, 100);
    } else if (tipo === 'prazo') {
        $('#troco-area').hide();
        $('#prazo-area').show();

        const hoje = new Date();
        const primeiroVencimento = new Date(hoje.getFullYear(), hoje.getMonth() + 1, hoje.getDate());
        $('#primeiro-vencimento-prazo').val(primeiroVencimento.toISOString().split('T')[0]);

        $('#cliente-prazo-busca').off('input').on('input', function() {
            const termo = normalizarTexto($(this).val()).trim();
            if (termo.length < 2) {
                $('#cliente-prazo-sugestoes').empty().hide();
                $('#cliente-prazo-id').val('');
                return;
            }

            $.ajax({
                url: `${API_URL}/clientes`,
                method: 'GET',
                success: function(clientes) {
                    const filtrados = (clientes || []).filter(c =>
                        normalizarTexto(c.nome).includes(termo) ||
                        String(c.cpf_cnpj || '').replace(/\D/g, '').includes(termo.replace(/\D/g, ''))
                    );

                    if (filtrados.length === 0) {
                        $('#cliente-prazo-sugestoes').html('<div class="list-group-item">Nenhum cliente encontrado</div>').show();
                        return;
                    }

                    $('#cliente-prazo-sugestoes').html(
                        filtrados.map(c => `
                            <button type="button" class="list-group-item list-group-item-action" data-id="${c.id}" data-nome="${escapeHtml(c.nome || '')}">
                                ${escapeHtml(c.nome || '')}${c.cpf_cnpj ? ' - ' + formatarCpfCnpj(c.cpf_cnpj) : ''}
                            </button>
                        `).join('')
                    ).show();
                },
                error: function() {
                    $('#cliente-prazo-sugestoes').empty().hide();
                }
            });
        });

        $(document).off('click.sugestaoCliente').on('click.sugestaoCliente', '#cliente-prazo-sugestoes button', function() {
            $('#cliente-prazo-id').val($(this).data('id'));
            $('#cliente-prazo-busca').val($(this).data('nome'));
            $('#cliente-prazo-sugestoes').empty().hide();
        });
    } else {
        const saldoRestante = obterSaldoRestantePdv(calcularTotalValor());
        $('#troco-area').show();
        $('#prazo-area').hide();
        $('#valor-recebido').val(saldoRestante.toFixed(2));
        calcularTroco();
        setTimeout(() => {
            const valorInput = $('#valor-recebido');
            if (valorInput.length) {
                valorInput.trigger('focus');
                valorInput.select();
            }
        }, 100);
    }
}

function calcularTroco() {
    const total = calcularTotalValor();
    const recebido = parseFloat($('#valor-recebido').val()) || 0;
    const troco = Math.max(0, recebido - total);
    $('#troco').text(formatCurrency(troco));
}

function confirmarPagamento(modalEl, onConfirm) {
    if (!formaPagamentoSelecionada) {
        showNotification('Selecione uma forma de pagamento.', 'warning');
        return;
    }

    const total = calcularTotalValor();
    const saldoRestante = obterSaldoRestantePdv(total);
    if (formaPagamentoSelecionada !== 'prazo') {
        const recebido = arredondarMoedaPdv(parseFloat(String($('#valor-recebido').val()).replace(',', '.')) || 0);
        if (recebido <= 0) {
            showNotification('Informe um valor maior que zero.', 'danger');
            return;
        }
        if (recebido > saldoRestante + 0.009) {
            showNotification('O valor informado supera o saldo restante da venda.', 'danger');
            return;
        }
    }

    if (formaPagamentoSelecionada === 'dinheiro') {
        const recebido = parseFloat($('#valor-recebido').val()) || 0;
        if (recebido < saldoRestante) {
            showNotification('Valor recebido insuficiente.', 'danger');
            return;
        }
    }

    if (formaPagamentoSelecionada === 'prazo') {
        const clienteId = parseInt($('#cliente-prazo-id').val(), 10);
        const parcelas = parseInt($('#parcelas-prazo').val(), 10) || 1;
        const primeiroVencimento = $('#primeiro-vencimento-prazo').val();

        if (!clienteId) {
            showNotification('Selecione o cliente da venda a prazo.', 'danger');
            return;
        }
        if (parcelas < 1) {
            showNotification('Quantidade de parcelas inválida.', 'danger');
            return;
        }
        if (!primeiroVencimento) {
            showNotification('Informe o primeiro vencimento.', 'danger');
            return;
        }

        vendaPrazoInfo = {
            cliente_id: clienteId,
            parcelas,
            primeiro_vencimento: primeiroVencimento,
            cliente_nome: $('#cliente-prazo-busca').val().trim()
        };
    } else {
        vendaPrazoInfo = null;
    }

    const instancia = bootstrap.Modal.getInstance(modalEl);
    if (document.activeElement) {
        document.activeElement.blur();
    }
    if (instancia) instancia.hide();

    if (typeof onConfirm === 'function') {
        onConfirm();
    } else {
        executarFinalizacaoVenda();
    }
}

function abrirModalDecisaoFiscal(skipPagamento = false) {
    if (vendaEmProcessamento) {
        showNotification('A venda já está sendo processada.', 'warning');
        return;
    }

    // Verificar se caixa está aberto
    if (!caixaAberto) {
        showNotification('🔴 Caixa fechado. Abra o caixa antes de vender.', 'danger');
        return;
    }

    if (!Array.isArray(carrinho) || carrinho.length === 0) {
        showNotification('Adicione itens ao carrinho antes de finalizar.', 'warning');
        return;
    }

    const formaPagamento = $('#formaPagamentoPdv').val();

    if (!formaPagamento) {
        showNotification('Selecione uma forma de pagamento.', 'warning');
        return;
    }

    const desconto = parseFloat($('#descontoPdv').val()) || 0;
    const subtotal = calcularSubtotal();
    const total = Math.round((Math.max(0, subtotal - desconto)) * 100) / 100;

    if (total <= 0) {
        showNotification('O total final da venda é inválido.', 'warning');
        return;
    }

    if (formaPagamento === 'dinheiro') {
        const recebido = parseFloat($('#valorRecebidoPDV').val()) || 0;

        if (recebido <= 0) {
            showNotification('Informe o valor recebido em dinheiro.', 'warning');
            $('#valorRecebidoPDV').trigger('focus');
            return;
        }

        if (recebido < total) {
            showNotification('O valor recebido é menor que o total da venda.', 'danger');
            $('#valorRecebidoPDV').trigger('focus');
            return;
        }
    }

    if (formaPagamento === 'prazo') {
        const clienteIdPrazo = clienteSelecionado?.id || Number($('#clientePrazoId').val()) || null;
        if (!clienteIdPrazo) {
            showNotification('Para venda a prazo, selecione um cliente.', 'warning');
            $('#clienteBuscaPrazo').trigger('focus');
            return;
        }
        const parcelas = Number($('#parcelasPrazo').val()) || 1;
        if (parcelas < 1) {
            showNotification('A quantidade de parcelas deve ser no mínimo 1.', 'warning');
            $('#parcelasPrazo').trigger('focus');
            return;
        }
        const dataVenc = $('#dataVencimentoPrazo').val();
        if (!dataVenc) {
            showNotification('Informe a data do primeiro vencimento.', 'warning');
            $('#dataVencimentoPrazo').trigger('focus');
            return;
        }
    }

    const clienteId = clienteSelecionado?.id || vendaPrazoInfo?.cliente_id || Number($('#clientePrazoId').val()) || null;

    formaPagamentoSelecionadaPDV = formaPagamentoSelecionadaPDV || formaPagamento;
    prosseguirFinalizacaoConformeModoFiscal(formaPagamento);
}

function deveSolicitarCpfCnpjNaNota() {
    if (typeof implantacaoPermiteFiscal === 'function' && !implantacaoPermiteFiscal()) {
        return false;
    }
    return typeof pdvModoFiscalAtivo === 'function' ? pdvModoFiscalAtivo() : false;
}

function limparCpfCnpjNotaCapturado() {
    pdvCpfCnpjNotaValor = undefined;
}

/**
 * F12 ativo → venda fiscal (CPF/NFC-e). F12 desativado → venda não fiscal direta.
 * CPF/CNPJ já foi pedido antes do pagamento; aqui só finaliza.
 */
function prosseguirFinalizacaoConformeModoFiscal(formaPagamentoOverride) {
    const forma = formaPagamentoOverride || formaPagamentoSelecionadaPDV;

    if (typeof implantacaoPermiteFiscal === 'function' && !implantacaoPermiteFiscal()) {
        pdvEmitirFiscalNaVenda = false;
        executarFinalizacaoVenda(false, null, forma);
        return;
    }

    if (pdvModoFiscalAtivo()) {
        pdvEmitirFiscalNaVenda = true;
        if (pdvCpfCnpjNotaValor !== undefined) {
            executarFinalizacaoVenda(true, pdvCpfCnpjNotaValor, forma);
            return;
        }
        // Fallback: se o pagamento abriu sem passar pelo CPF, pergunta agora.
        mostrarModalCpfCnpjNota({ momento: 'apos_pagamento' });
        return;
    }

    pdvEmitirFiscalNaVenda = false;
    executarFinalizacaoVenda(false, null, forma);
}

function mostrarModalDecisaoFiscal() {
    const bloqueio = window.pdvDocumentoFiscalBloqueado;
    if (bloqueio && bloqueio.bloqueado) {
        if (!codigoBloqueioImpedeAceitePagamento(bloqueio.codigo)) {
            pdvEmitirFiscalNaVenda = false;
            executarFinalizacaoVenda(false, null, formaPagamentoSelecionadaPDV);
            return;
        }
        showNotification(
            bloqueio.motivo || 'A NFC-e não foi autorizada pela recomposição.',
            'warning'
        );
        return;
    }
    prosseguirFinalizacaoConformeModoFiscal();
}

window.prosseguirFinalizacaoConformeModoFiscal = prosseguirFinalizacaoConformeModoFiscal;
window.mostrarModalDecisaoFiscal = mostrarModalDecisaoFiscal;

function limparCpfCnpj(valor) {
    return String(valor || '').replace(/\D/g, '');
}

function validarCpfCnpjNota(valor) {
    const doc = limparCpfCnpj(valor);

    if (!doc) return true;

    return doc.length === 11 || doc.length === 14;
}

function itensCarrinhoParaComposicao() {
    return (Array.isArray(carrinho) ? carrinho : []).map((item) => ({
        produto_id: item.produto_id || item.id,
        nome: item.nome,
        quantidade: item.quantidade,
        preco_unitario: item.preco_unitario,
        subtotal: item.subtotal,
        categoria_nome: item.categoria_nome || item.categoria || null,
        ncm: item.ncm || item.produto_ncm || null,
        unidade: item.unidade || 'UN'
    }));
}

/**
 * Bloqueios que não impedem receber o pagamento no PDV.
 * AUTORIZACAO_AUSENTE = distribuição oficial F×NF (emissão); a referência financeira já basta para fechar.
 */
function codigoBloqueioImpedeAceitePagamento(codigo) {
    const c = String(codigo || '');
    if (!c) return false;
    if (c === 'REFERENCIA_FISCAL_ZERO') return false;
    if (c === 'AUTORIZACAO_AUSENTE') return false;
    return true;
}

function documentoFiscalImpedeAceitePagamento(documento) {
    return Boolean(
        documento
        && documento.bloqueado
        && codigoBloqueioImpedeAceitePagamento(documento.codigo)
    );
}

function registrarBloqueioDocumentoFiscal(avaliacao) {
    const documento = avaliacao && avaliacao.documento_fiscal;
    if (documento && documento.bloqueado && !documentoFiscalImpedeAceitePagamento(documento)) {
        // Soft: guarda refs no painel, não trava o fechamento do pagamento.
        window.pdvDocumentoFiscalBloqueado = null;
        return null;
    }
    window.pdvDocumentoFiscalBloqueado = documento && documento.bloqueado ? documento : null;
    return window.pdvDocumentoFiscalBloqueado;
}

function htmlComposicaoFiscalPdv(dados) {
    const documento = dados && dados.documento_fiscal;
    if (documentoFiscalImpedeAceitePagamento(documento)) {
        return `<strong>Composição fiscal da venda</strong><p class="mb-0">Bloqueada. ${documento.codigo}: ${documento.motivo || 'A distribuição não foi autorizada.'}</p>`;
    }
    const apresentacao = dados && dados.composicao_fiscal;
    const refDoc = documento && documento.referencia;
    const itens = (apresentacao && apresentacao.itens) || (documento && documento.itens_fiscais) || [];
    const linhas = itens.map((item) => {
        const quantidade = Number(item.quantidade != null ? item.quantidade : item.quantidade_fiscal || 0);
        const valor = Number(item.valor_fiscal || item.subtotal || 0);
        const volume = item.volume_ml != null ? ` · ${item.volume_ml} ml` : '';
        return `<li>Produto ${item.produto_id}: ${quantidade} un${volume} · R$ ${valor.toFixed(2).replace('.', ',')}</li>`;
    }).join('');
    const fiscal = Number(
        (refDoc && refDoc.valor_fiscal_referencia)
        ?? (apresentacao && apresentacao.valor_fiscal)
        ?? (dados && dados.valor_fiscal_referencia)
        ?? 0
    );
    const naoFiscal = Number(
        (refDoc && refDoc.valor_nao_fiscal_referencia)
        ?? (apresentacao && apresentacao.valor_nao_fiscal)
        ?? (dados && dados.valor_nao_fiscal_referencia)
        ?? 0
    );
    const complemento = Number(
        (refDoc && refDoc.complemento_dinheiro_utilizado)
        ?? (documento && documento.complemento_dinheiro_utilizado)
        ?? (apresentacao && apresentacao.complemento_dinheiro_utilizado)
        ?? 0
    );
    return `<strong>Composição fiscal da venda</strong>
        <p class="mb-1">Esta é a composição fiscal. O carrinho comercial permanece.</p>
        <ul class="mb-1">${linhas || '<li>Nenhum item fiscal autorizado.</li>'}</ul>
        <div>Valor fiscal: R$ ${Number(fiscal || 0).toFixed(2).replace('.', ',')}</div>
        <div>Dinheiro, fora da NFC-e: R$ ${Number(naoFiscal || 0).toFixed(2).replace('.', ',')}</div>
        ${complemento > 0.009 ? `<div>Complemento em dinheiro (NFC-e): R$ ${Number(complemento).toFixed(2).replace('.', ',')}</div>` : ''}
        <div>Desconto de ajuste: R$ 0,00. A tolerância de 20% não vira desconto.</div>`;
}

function textoAguardoComposicaoFiscal() {
    return '<strong>Composição fiscal da venda</strong><p class="mb-0">O dinheiro foi marcado como não fiscal. A composição aguarda a conclusão dos pagamentos digitais.</p>';
}

async function solicitarAvaliacaoComposicaoPagamento(totalVenda, pagamentos) {
    const lista = Array.isArray(pagamentos) ? pagamentos : [];
    const temDinheiro = lista.some((pagamento) => pagamento && pagamento.forma_pagamento === 'dinheiro');
    if (!temDinheiro) {
        window.pdvDocumentoFiscalBloqueado = null;
        return { sucesso: true, recomposicao_executada: false };
    }
    const headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${localStorage.getItem('token') || ''}`
    };
    if (window.CdsEmpresaContexto && typeof CdsEmpresaContexto.headersJson === 'function') {
        Object.assign(headers, CdsEmpresaContexto.headersJson());
    }
    const resposta = await fetch(`${API_URL}/vendas/composicao-sequencial`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
            total: totalVenda,
            pagamentos: lista,
            itens: itensCarrinhoParaComposicao()
        })
    });
    const dados = await resposta.json().catch(() => ({}));
    if (!resposta.ok || dados.sucesso !== true) {
        return {
            sucesso: false,
            error: dados.error || 'A composição dos pagamentos não foi validada.',
            codigo: dados.codigo
        };
    }
    return dados;
}

function abrirPagamentoMisto() {
    window.pdvDocumentoFiscalBloqueado = null;
    const totalVenda = obterTotalVendaPDV();

    function moeda(v) {
        return 'R$ ' + Number(v || 0).toFixed(2).replace('.', ',');
    }

    function rotuloForma(forma) {
        const mapa = {
            dinheiro: 'Dinheiro',
            cartao_debito: 'Cartão de Débito',
            cartao_credito: 'Cartão de Crédito',
            pix: 'PIX',
            prazo: 'A Prazo'
        };
        return mapa[forma] || forma;
    }

    function rotuloEstado(parcela) {
        if (parcela.status_autorizacao === 'aprovada') return 'Autorizada';
        if (parcela.status_autorizacao === 'informada') return 'Informada';
        return parcela.status_autorizacao || 'Pendente';
    }

    const interacao = InteracaoPagamentoMisto.criar({
        totalVenda,
        sequencial: PagamentoSequencial
    });

    function desenhar() {
        const visao = interacao.visao();
        const lista = visao.parcelas;
        const temDinheiro = lista.some((parcela) => parcela.forma_pagamento === 'dinheiro');
        const podeConfirmar = visao.podeFinalizar && (!temDinheiro || PagamentoSequencial.composicaoValida());

        $('#totalInformadoSequencial').text(moeda(visao.informado));
        $('#totalFaltaSequencial').text(moeda(visao.restante));
        $('#painelEscolhaFormaMista').toggleClass('d-none', !visao.mostrarEscolhaForma);
        $('#painelValorFormaMista').toggleClass('d-none', !visao.solicitarValor);
        $('#rotuloValorFormaMista').text(
            visao.formaEscolhida
                ? `Informe o valor em ${rotuloForma(visao.formaEscolhida)}`
                : 'Informe o valor'
        );
        $('#listaParcelasSequenciais').html(lista.map((parcela) => `
            <div class="d-flex justify-content-between align-items-center border rounded p-2 mb-2">
                <div>
                    <strong>${rotuloForma(parcela.forma_pagamento)}</strong>
                    <span class="ms-2">${moeda(parcela.valor)}</span>
                    <span class="badge bg-secondary ms-2">${rotuloEstado(parcela)}</span>
                </div>
                ${PagamentoSequencial.parcelaJaAutorizada(parcela) ? '' : `
                    <button type="button" class="btn btn-sm btn-outline-danger btn-cancelar-parcela" data-local-id="${parcela.local_id}">
                        Cancelar
                    </button>
                `}
            </div>
        `).join('') || '<p class="text-muted mb-0">Nenhuma parcela adicionada.</p>');
        $('#btnConfirmarPagamentoMisto').prop('disabled', !podeConfirmar);
        $('#alertaPagamentoMisto').toggleClass('d-none', podeConfirmar || lista.length === 0);
        const painel = $('#painelComposicaoFiscalPdv');
        const aguardando = PagamentoSequencial.recomposicaoNecessaria()
            && (PagamentoSequencial.autorizacaoDigitalPendente() || visao.restante > 0.009);
        painel.toggleClass('d-none', !PagamentoSequencial.recomposicaoNecessaria() && visao.formaEscolhida !== 'dinheiro');
        if (aguardando || visao.formaEscolhida === 'dinheiro' && !PagamentoSequencial.composicaoValida()) {
            painel.html(textoAguardoComposicaoFiscal());
        }
    }

    async function avaliarSeHouverDinheiro() {
        const lista = PagamentoSequencial.exportar();
        const temDinheiro = lista.some((parcela) => parcela.forma_pagamento === 'dinheiro');
        if (
            !temDinheiro
            || PagamentoSequencial.autorizacaoDigitalPendente()
            || Math.abs(PagamentoSequencial.soma() - totalVenda) > 0.009
        ) {
            PagamentoSequencial.invalidarComposicao();
            desenhar();
            return;
        }
        const dados = await solicitarAvaliacaoComposicaoPagamento(totalVenda, lista);
        if (dados.sucesso !== true) {
            PagamentoSequencial.invalidarComposicao();
            showNotification(dados.error || 'A composição dos pagamentos não foi validada.', 'danger');
            desenhar();
            return;
        }
        const bloqueio = registrarBloqueioDocumentoFiscal(dados);
        if (documentoFiscalImpedeAceitePagamento(bloqueio)) {
            PagamentoSequencial.invalidarComposicao();
            showNotification(bloqueio.motivo || 'A recomposição não autorizou o documento fiscal.', 'warning');
            desenhar();
            return;
        }
        PagamentoSequencial.registrarComposicao(dados);
        $('#painelComposicaoFiscalPdv').removeClass('d-none').html(htmlComposicaoFiscalPdv(dados));
        desenhar();
    }

    $('#modal-container').html(`
        <div class="modal fade" id="pagamentoMistoModal" tabindex="-1">
            <div class="modal-dialog modal-dialog-centered modal-lg">
                <div class="modal-content border-0 shadow-lg" style="border-radius: 16px; overflow: hidden;">
                    <div class="modal-header text-white" style="background:#0d6efd;">
                        <div>
                            <h4 class="modal-title mb-0">Pagamentos</h4>
                            <small>Escolha uma forma. O valor dessa forma é pedido em seguida.</small>
                        </div>
                        <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal"></button>
                    </div>
                    <div class="modal-body p-4" style="background:#f5f7fb;">
                        <div class="row g-3 mb-4">
                            <div class="col-md-4">
                                <div class="p-3 bg-white rounded shadow-sm">
                                    <small class="text-muted">TOTAL DA VENDA</small>
                                    <h3 class="mb-0 text-primary">${moeda(totalVenda)}</h3>
                                </div>
                            </div>
                            <div class="col-md-4">
                                <div class="p-3 bg-white rounded shadow-sm">
                                    <small class="text-muted">VALOR INFORMADO</small>
                                    <h3 class="mb-0 text-success" id="totalInformadoSequencial">${moeda(0)}</h3>
                                </div>
                            </div>
                            <div class="col-md-4">
                                <div class="p-3 bg-white rounded shadow-sm">
                                    <small class="text-muted">VALOR RESTANTE</small>
                                    <h3 class="mb-0 text-danger" id="totalFaltaSequencial">${moeda(totalVenda)}</h3>
                                </div>
                            </div>
                        </div>
                        <div id="painelEscolhaFormaMista" class="bg-white rounded shadow-sm p-3 mb-3">
                            <label class="fw-bold mb-2">Escolha a forma de pagamento</label>
                            <div class="d-flex flex-wrap gap-2">
                                <button type="button" class="btn btn-outline-primary btn-escolher-forma-mista" data-forma="cartao_credito">Crédito</button>
                                <button type="button" class="btn btn-outline-primary btn-escolher-forma-mista" data-forma="cartao_debito">Débito</button>
                                <button type="button" class="btn btn-outline-primary btn-escolher-forma-mista" data-forma="dinheiro">Dinheiro</button>
                                <button type="button" class="btn btn-outline-primary btn-escolher-forma-mista" data-forma="pix">PIX</button>
                                <button type="button" class="btn btn-outline-primary btn-escolher-forma-mista" data-forma="prazo">A Prazo</button>
                            </div>
                        </div>
                        <div id="painelValorFormaMista" class="bg-white rounded shadow-sm p-3 mb-3 d-none">
                            <label class="fw-bold mb-2" id="rotuloValorFormaMista">Informe o valor</label>
                            <div class="row g-2">
                                <div class="col-md-7">
                                    <input type="number" step="0.01" min="0.01" id="valorParcelaSequencial" class="form-control" placeholder="0,00">
                                </div>
                                <div class="col-md-5 d-flex gap-2">
                                    <button type="button" class="btn btn-outline-secondary" id="btnVoltarFormaMista">Voltar</button>
                                    <button type="button" class="btn btn-primary flex-grow-1" id="btnConfirmarValorParcela">Confirmar valor</button>
                                </div>
                            </div>
                        </div>
                        <div id="listaParcelasSequenciais" class="bg-white rounded shadow-sm p-3 mb-3"></div>
                        <div id="painelComposicaoFiscalPdv" class="bg-white rounded shadow-sm p-3 mb-3 d-none"></div>
                        <div id="alertaPagamentoMisto" class="alert alert-warning d-none mb-0">
                            A soma precisa fechar o total e a composição em dinheiro precisa estar validada.
                        </div>
                    </div>
                    <div class="modal-footer bg-white p-3">
                        <button type="button" class="btn btn-outline-secondary btn-lg" data-bs-dismiss="modal">Cancelar</button>
                        <button class="btn btn-success btn-lg px-5" id="btnConfirmarPagamentoMisto" disabled>Confirmar Pagamento</button>
                    </div>
                </div>
            </div>
        </div>
    `);

    const modal = new bootstrap.Modal(document.getElementById('pagamentoMistoModal'));
    let fechamentoMistoConfirmado = false;
    document.getElementById('pagamentoMistoModal').addEventListener('hidden.bs.modal', function () {
        if (fechamentoMistoConfirmado) return;
        PagamentoSequencial.invalidarComposicao();
        window.pdvDocumentoFiscalBloqueado = null;
    });
    modal.show();
    desenhar();

    $('#painelEscolhaFormaMista').on('click', '.btn-escolher-forma-mista', async function () {
        const forma = $(this).data('forma');
        const tefHabilitado = await obterTefHabilitadoConfig();
        const pixIntegracaoHabilitada = await pixAutomaticoHabilitado();
        const modo = InteracaoPagamentoMisto.modoConfirmacaoDireta(forma, {
            tefHabilitado,
            pixIntegracaoHabilitada
        });
        const escolha = interacao.escolherForma(forma);
        if (!escolha.ok) {
            showNotification('A venda já está completa. Confirme o pagamento.', 'warning');
            return;
        }
        const saldoRestante = arredondarMoedaPdv(escolha.restante);
        $('#valorParcelaSequencial').val(saldoRestante > 0 ? saldoRestante.toFixed(2) : '');
        desenhar();
        $('#valorParcelaSequencial').trigger('focus').select();
    });

    $('#btnVoltarFormaMista').on('click', function () {
        interacao.cancelarValor();
        $('#valorParcelaSequencial').val('');
        desenhar();
    });

    $('#btnConfirmarValorParcela').on('click', async function () {
        const botao = $(this);
        if (botao.prop('disabled')) return;
        botao.prop('disabled', true);
        const valor = Number($('#valorParcelaSequencial').val() || 0);
        const tefHabilitado = await obterTefHabilitadoConfig();
        const pixIntegracaoHabilitada = await pixAutomaticoHabilitado();
        const resultado = await interacao.confirmarValor(valor, {
            tefHabilitado,
            pixIntegracaoHabilitada,
            formaUsaTef: (formaParcela) => tefHabilitado
                && PagamentoSequencial.formaExigeAutorizador(formaParcela),
            autorizarTef: async (formaParcela, valorParcela, chave) => processarPagamentoTEF(
                TefFluxoPagamento.normalizarTipoTef(formaParcela),
                valorParcela,
                1,
                { idempotency_key: chave, encerrarModalPix: true }
            )
        });
        botao.prop('disabled', false);
        if (!resultado.ok) {
            const mensagens = {
                AUTORIZACAO_EM_CURSO: 'Já existe uma autorização em andamento.',
                AUTORIZADOR_AUSENTE: 'A forma eletrônica aguarda o autorizador.',
                RECUSADO: 'A autorização foi recusada. A parcela não foi registrada.',
                TEF_REJEITADO: 'A autorização foi recusada. As parcelas anteriores foram mantidas.',
                TEF_DESABILITADO: resultado.mensagem
                    || 'TEF está desabilitado neste autorizador.',
                TIMEOUT: 'A autorização expirou. As parcelas anteriores foram mantidas.',
                ERRO: resultado.mensagem || 'Falha de comunicação. As parcelas anteriores foram mantidas.',
                PENDENTE: 'A autorização ficou pendente e não entrou no saldo recebido.',
                TEF_FALHA: resultado.mensagem || 'Falha de comunicação. As parcelas anteriores foram mantidas.',
                VALOR_ACIMA_DO_RESTANTE: 'O valor supera o restante da venda.',
                VALOR_INVALIDO: 'Informe um valor maior que zero.'
            };
            showNotification(
                mensagens[resultado.codigo]
                    || resultado.mensagem
                    || 'Não foi possível adicionar a parcela.',
                'warning'
            );
            desenhar();
            return;
        }
        if (resultado.mensagem) {
            showNotification(resultado.mensagem, 'info');
        }
        $('#valorParcelaSequencial').val('');
        await avaliarSeHouverDinheiro();
        if (interacao.visao().podeFinalizar && !$('#btnConfirmarPagamentoMisto').prop('disabled')) {
            dispararFechamentoMisto();
        }
    });

    $('#listaParcelasSequenciais').on('click', '.btn-cancelar-parcela', async function () {
        const resultado = PagamentoSequencial.cancelar(Number($(this).data('local-id')));
        if (!resultado.ok) {
            showNotification('Parcela TEF já autorizada não pode ser removida por aqui.', 'warning');
            return;
        }
        await avaliarSeHouverDinheiro();
    });

    function dispararFechamentoMisto() {
        const lista = PagamentoSequencial.exportar();
        const temDinheiro = lista.some((parcela) => parcela.forma_pagamento === 'dinheiro');
        if (temDinheiro && !PagamentoSequencial.composicaoValida()) {
            showNotification('A composição precisa ser validada novamente antes de confirmar.', 'warning');
            return;
        }
        fechamentoMistoConfirmado = true;
        pagamentosMistos = lista;
        formaPagamentoSelecionadaPDV = formaClassificadaDasParcelas(
            lista,
            lista[0] && lista[0].forma_pagamento
        );
        if (document.activeElement) document.activeElement.blur();
        modal.hide();

        const pagamentoPix = lista.find((parcela) => (
            (parcela.forma_pagamento === 'pix' || parcela.forma_pagamento === 'pix_tef')
            && !parcela.tef_transacao_id
            && !parcela.pix_confirmado
        ));
        if (pagamentoPix) {
            setTimeout(async () => {
                const tefOn = await obterTefHabilitadoConfig();
                if (tefOn) {
                    mostrarModalDecisaoFiscal();
                    return;
                }
                const ativo = await pixAutomaticoHabilitado();
                if (ativo) {
                    iniciarPixAutomaticoPDV(Number(pagamentoPix.valor), {
                        modoMisto: true,
                        parcela: pagamentoPix,
                        onPago: () => setTimeout(() => mostrarModalDecisaoFiscal(), 300),
                        onCancel: () => setTimeout(() => mostrarModalDecisaoFiscal(), 300)
                    });
                } else {
                    mostrarModalDecisaoFiscal();
                }
            }, 300);
            return;
        }

        setTimeout(() => mostrarModalDecisaoFiscal(), 300);
    }

    $('#btnConfirmarPagamentoMisto').on('click', dispararFechamentoMisto);
}


/**
 * @param {object} [opcoes]
 * @param {'antes_pagamento'|'apos_pagamento'} [opcoes.momento]
 * @param {(cpfLimpo: string|null) => void} [opcoes.onContinuar]
 */
function mostrarModalCpfCnpjNota(opcoes = {}) {
    const momento = opcoes.momento || 'antes_pagamento';
    const onContinuar = typeof opcoes.onContinuar === 'function' ? opcoes.onContinuar : null;

    if (!pdvModoFiscalAtivo()) {
        if (onContinuar) {
            onContinuar(null);
            return;
        }
        prosseguirFinalizacaoConformeModoFiscal();
        return;
    }

    pdvEmitirFiscalNaVenda = true;
    const rotuloPrimario = momento === 'antes_pagamento' ? 'Continuar' : 'Finalizar Venda';
    const rotuloSecundario = momento === 'antes_pagamento'
        ? 'Continuar sem CPF/CNPJ'
        : 'Finalizar sem CPF/CNPJ';

    $('#modal-container').html(`
        <div class="modal fade" id="cpfCnpjNotaModal" tabindex="-1" aria-hidden="true">
            <div class="modal-dialog modal-sm modal-dialog-centered">
                <div class="modal-content border-0 shadow">
                    <div class="modal-header bg-primary text-white">
                        <h5 class="modal-title mb-0">CPF/CNPJ na Nota</h5>
                        <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal"></button>
                    </div>

                    <div class="modal-body">
                        <label class="form-label">Informe CPF ou CNPJ do cliente</label>
                        <input
                            type="text"
                            id="cpfCnpjNotaFiscal"
                            class="form-control"
                            placeholder="Opcional"
                            maxlength="18"
                            autocomplete="off"
                        >

                        <small class="text-muted d-block mt-2">
                            Deixe em branco para emitir como consumidor não identificado.
                        </small>

                        <div class="d-grid gap-2 mt-3">
                            <button type="button" class="btn btn-success" id="btnConfirmarCpfNota">
                                ${rotuloPrimario}
                            </button>

                            <button type="button" class="btn btn-secondary" id="btnEmitirSemCpf">
                                ${rotuloSecundario}
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `);

    const modalEl = document.getElementById('cpfCnpjNotaModal');
    const modal = new bootstrap.Modal(modalEl);
    modal.show();

    $('#cpfCnpjNotaFiscal').trigger('focus');

    $('#cpfCnpjNotaFiscal').on('input', function () {
        let v = limparCpfCnpj(this.value);

        if (v.length <= 11) {
            v = v.replace(/(\d{3})(\d)/, '$1.$2');
            v = v.replace(/(\d{3})(\d)/, '$1.$2');
            v = v.replace(/(\d{3})(\d{1,2})$/, '$1-$2');
        } else {
            v = v.replace(/^(\d{2})(\d)/, '$1.$2');
            v = v.replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3');
            v = v.replace(/\.(\d{3})(\d)/, '.$1/$2');
            v = v.replace(/(\d{4})(\d)/, '$1-$2');
        }

        this.value = v;
    });

    function concluirCpfNota(cpfLimpo) {
        pdvCpfCnpjNotaValor = cpfLimpo;
        if (document.activeElement) {
            document.activeElement.blur();
        }
        modal.hide();
        setTimeout(() => {
            if (onContinuar) {
                onContinuar(cpfLimpo);
                return;
            }
            const emitirFiscal = pdvEmitirFiscalNaVenda === true;
            executarFinalizacaoVenda(emitirFiscal, cpfLimpo, formaPagamentoSelecionadaPDV);
        }, 300);
    }

    $('#btnConfirmarCpfNota').off('click').on('click', function () {
        const cpfCnpj = $('#cpfCnpjNotaFiscal').val();

        if (cpfCnpj && !validarCpfCnpjNota(cpfCnpj)) {
            showNotification('CPF/CNPJ inválido. Informe 11 ou 14 números.', 'warning');
            $('#cpfCnpjNotaFiscal').trigger('focus');
            return;
        }

        concluirCpfNota(cpfCnpj ? limparCpfCnpj(cpfCnpj) : null);
    });

    $('#btnEmitirSemCpf').off('click').on('click', function () {
        concluirCpfNota(null);
    });
}

function mostrarModalAvisoDebitoCliente(aviso, totalEmAberto, parcelasVencidas, onConfirm, onCancel) {
    const detalhes = [];
    if (totalEmAberto > 0) {
        detalhes.push(`Valor em aberto: <strong>${formatCurrency(totalEmAberto)}</strong>`);
    }
    if (parcelasVencidas > 0) {
        detalhes.push(`Parcelas vencidas: <strong>${parcelasVencidas}</strong>`);
    }

    $('#modal-container').html(`
        <div class="modal fade" id="debitoAvisoModal" tabindex="-1" aria-hidden="true">
            <div class="modal-dialog modal-sm modal-dialog-centered">
                <div class="modal-content border-0 shadow">
                    <div class="modal-header bg-warning">
                        <h5 class="modal-title text-dark mb-0">Aviso de Débito</h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Fechar"></button>
                    </div>
                    <div class="modal-body text-center">
                        <p class="mb-3">${escapeHtml(aviso)}</p>
                        <p class="mb-3">${detalhes.join('<br>')}</p>
                        <div class="d-grid gap-2">
                            <button type="button" class="btn btn-danger" id="confirmar-continuar-debito">Continuar mesmo assim</button>
                            <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancelar</button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `);

    const modalEl = document.getElementById('debitoAvisoModal');
    const modal = new bootstrap.Modal(modalEl);
    let confirmado = false;
    modal.show();

    $('#confirmar-continuar-debito').off('click').on('click', function() {
        if (document.activeElement) {
            document.activeElement.blur();
        }

        confirmado = true;
        modal.hide();
        if (typeof onConfirm === 'function') {
            onConfirm();
        }
    });

    $(modalEl).off('hidden.bs.modal.avisoDebito').on('hidden.bs.modal.avisoDebito', function() {
        if (!confirmado && typeof onCancel === 'function') {
            onCancel();
        }
    });
}

async function executarFinalizacaoVenda(emitirFiscal = false, cpfCnpjNota = null, formaPagamentoDireta = null) {
    if (window.pdvVendaPersistida && window.pdvVendaPersistida.id) {
        showNotification(
            `Venda ${window.pdvVendaPersistida.id} já foi registrada. Nenhuma segunda venda foi criada.`,
            'info'
        );
        finalizarPosVenda();
        return;
    }

    if (vendaEmProcessamento) {
        showNotification('A venda já está sendo processada.', 'warning');
        return;
    }

    if (vendaTemDescontoManualPdv()
        && !operadorPodeAplicarDescontoSemSenha()
        && !supervisorAuthToken) {
        return new Promise((resolve) => {
            garantirAutorizacaoDesconto(
                () => {
                    executarFinalizacaoVenda(emitirFiscal, cpfCnpjNota, formaPagamentoDireta)
                        .then(resolve)
                        .catch(resolve);
                },
                () => {
                    showNotification('Desconto exige autorização de administrador ou supervisor.', 'warning');
                    resolve();
                }
            );
        });
    }

    if (!Array.isArray(carrinho) || carrinho.length === 0) {
        showNotification('Adicione itens ao carrinho antes de finalizar.', 'warning');
        return;
    }

    const formaPagamento = formaPagamentoDireta || formaPagamentoSelecionadaPDV || $('#formaPagamentoPdv').val();

    console.log('FORMA PAGAMENTO DETECTADA:', formaPagamento);
    console.log('PAGAMENTOS MISTOS:', pagamentosMistos);

    if (!formaPagamento) {
        showNotification('Informe a forma de pagamento.', 'warning');
        return;
    }

    const clienteId = clienteSelecionado?.id || vendaPrazoInfo?.cliente_id || Number($('#clientePrazoId').val()) || null;
    if (formaPagamento === 'prazo' && !clienteId) {
        showNotification('Para venda a prazo, selecione um cliente.', 'warning');
        $('#clienteBuscaPrazo').trigger('focus');
        return;
    }

    if (formaPagamento === 'prazo') {
        const parcelas = Number($('#parcelasPrazo').val()) || vendaPrazoInfo?.parcelas || 1;
        const dataVenc = $('#dataVencimentoPrazo').val() || vendaPrazoInfo?.primeiro_vencimento;
        if (!dataVenc) {
            showNotification('Informe a data do primeiro vencimento.', 'warning');
            $('#dataVencimentoPrazo').trigger('focus');
            return;
        }
        if (parcelas < 1) {
            showNotification('A quantidade de parcelas deve ser no mínimo 1.', 'warning');
            $('#parcelasPrazo').trigger('focus');
            return;
        }
    }

    const desconto = parseFloat($('#descontoPdv').val()) || 0;
    const acrescimo = parseFloat($('#acrescimoPdv').val()) || 0;
    const subtotal = calcularSubtotal();
    const total = Math.round((Math.max(0, subtotal - desconto + acrescimo)) * 100) / 100;

    if (total <= 0) {
        showNotification('O total final da venda é inválido.', 'warning');
        return;
    }

    if (!window.pdvChaveFechamento) {
        const consolidacaoId = Number(pdvPedidoHandoff && pdvPedidoHandoff.consolidacao_id || 0);
        window.pdvChaveFechamento = consolidacaoId > 0
            ? `mesa-consolidacao-${consolidacaoId}`
            : `pdv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    }

    const dados = {
        chave_fechamento_pdv: window.pdvChaveFechamento,
        cliente_id: clienteId,
        cliente_nome: clienteSelecionado?.nome || vendaPrazoInfo?.cliente_nome || null,
        forma_pagamento: pagamentosMistos.length > 0
            ? formaClassificadaDasParcelas(pagamentosMistos, formaPagamento)
            : formaPagamento,
        desconto,
        acrescimo,
        total,
        pagamento_sequencial: typeof PagamentoSequencial !== 'undefined'
            && PagamentoSequencial.snapshot().length >= 1,
        emitir_fiscal: false,
        cpf_cnpj_nota: null,
        pagamentos: pagamentosMistos.length > 0 ? pagamentosMistos : [
            (() => {
                const base = {
                    forma_pagamento: formaPagamento,
                    valor: total
                };
                const formaNorm = normalizarFormaPagamentoTEF(formaPagamento);
                if (
                    (formaNorm === 'pix' || formaNorm === 'pix_tef')
                    && pixConfirmadoPdvAtual
                    && pixConfirmadoPdvAtual.txid
                    && Math.abs(Number(pixConfirmadoPdvAtual.valor || total) - Number(total)) <= 0.009
                ) {
                    base.pix_txid = pixConfirmadoPdvAtual.txid;
                    base.pix_confirmado = true;
                    base.confirmacao_efetiva = true;
                    base.confirmacao_modalidade = 'pix';
                    base.status_autorizacao = 'aprovada';
                    base.aprovado = true;
                }
                return base;
            })()
        ],
        itens: carrinho.map(item => {
            const produto = produtosDisponiveis.find(p => Number(p.id) === Number(item.id));
            const tipoVenda = normalizarTipoVendaItem(item);
            const quantidade = tipoVendaEhUnidade(tipoVenda)
                ? Math.max(0, Math.round(Number(item.quantidade || 0)))
                : normalizarQuantidadePdv(item.quantidade, produto);
            const subtotalFiscal = motorPrecoAtacadoDisponivel()
                ? Number(item.subtotal_exibicao ?? MotorPrecoAtacado.arredondarMoeda(Number(item.subtotal || 0)))
                : Math.round(Number(item.preco_unitario) * Number(quantidade) * 100) / 100;
            const itemPayload = {
            produto_id: Number(item.id),
            quantidade,
            preco_unitario: motorPrecoAtacadoDisponivel()
                ? MotorPrecoAtacado.formatarPrecoExibicao(Number(item.preco_unitario))
                : Number(item.preco_unitario),
            preco_unitario_interno: motorPrecoAtacadoDisponivel()
                ? Number(item.preco_unitario)
                : null,
            desconto_percentual: Number(item.desconto_percentual || 0),
            desconto_valor: Number(item.desconto_valor != null
                ? item.desconto_valor
                : obterDescontoValorItemPdv(item, produto)),
            desconto_manual: Number(item.desconto_manual || 0) === 1 ? 1 : 0,
            promocao_id: item.promocao_id || null,
            desconto_atacado: Number(item.desconto_atacado || 0),
            tipo_preco: item.tipo_preco || 'varejo',
            subtotal: subtotalFiscal,
            item_fiscal: Number(item.item_fiscal || 0),
            tipo_venda: tipoVenda
        };
            if (tipoVendaEhUnidade(tipoVenda) && produto) {
                itemPayload.quantidade_estoque = obterQuantidadeEstoqueParaVenda(produto, quantidade, TIPO_VENDA_UNIDADE);
            }
            return itemPayload;
        }),
        supervisor_token: supervisorAuthToken || null
    };
    // Origem comercial: loja física automática; venda por valor traz código do handoff.
    if (pdvPedidoHandoff && pdvPedidoHandoff.origem_venda_codigo) {
        dados.origem_venda_codigo = String(pdvPedidoHandoff.origem_venda_codigo);
        dados.origem_venda_nome = pdvPedidoHandoff.origem_venda_nome || null;
        dados.origem_venda_id = pdvPedidoHandoff.origem_venda_id || null;
        dados.origem_venda_obrigatoria = pdvPedidoHandoff.origem_venda_obrigatoria === true
            || String(pdvPedidoHandoff.origem_venda_modo || '').toUpperCase() === 'VENDA_POR_VALOR';
        dados.origem_venda_modo = pdvPedidoHandoff.origem_venda_modo || 'VENDA_POR_VALOR';
    } else {
        dados.origem_venda_codigo = '01';
        dados.origem_venda_nome = 'LOJA FÍSICA';
        dados.origem_venda_obrigatoria = false;
    }
    if (pdvPedidoHandoff) {
        const totalEsperado = Math.round(Number(pdvPedidoHandoff.total || 0) * 100);
        if (totalEsperado !== Math.round(total * 100)) {
            showNotification(
                'O total do carrinho diverge do total aprovado para o Pedido; a venda foi bloqueada.',
                'danger'
            );
            return;
        }
        dados.origem = 'PDV';
        dados.cliente_id = pdvPedidoHandoff.cliente_id || clienteId;
        if (handoffConsolidado(pdvPedidoHandoff)) {
            dados.consolidacao_id = Number(pdvPedidoHandoff.consolidacao_id);
        } else {
            dados.pedido_id = Number(pdvPedidoHandoff.pedido_id);
            dados.pedido_faturamento_operacao_id = Number(pdvPedidoHandoff.operacao_id);
        }
    }

    if (formaPagamento === 'dinheiro') {
        dados.valor_recebido = parseFloat($('#valorRecebidoPDV').val()) || 0;
    }
    if (pagamentosMistos.length > 0) {
        const entregueCentavos = pagamentosMistos.reduce((soma, pagamento) => {
            const base = pagamento.valor_entregue != null ? pagamento.valor_entregue : pagamento.valor;
            return soma + Math.round(Number(base || 0) * 100);
        }, 0);
        const aplicadoCentavos = pagamentosMistos.reduce(
            (soma, pagamento) => soma + Math.round(Number(pagamento.valor || 0) * 100),
            0
        );
        if (entregueCentavos > aplicadoCentavos) {
            dados.valor_recebido = entregueCentavos / 100;
        }
    }

    if (formaPagamento === 'prazo') {
        const dataRecebimento = $('#dataVencimentoPrazo').val() || vendaPrazoInfo?.primeiro_vencimento;
        const qtdParcelas = Number($('#parcelasPrazo').val()) || vendaPrazoInfo?.parcelas || 1;
        dados.parcelas = qtdParcelas;
        dados.primeiro_vencimento = dataRecebimento;
    }

    const distribuicao = await precalcularDistribuicaoFiscalVenda(
        dados.itens,
        emitirFiscal,
        dados.pagamentos,
        desconto,
        acrescimo,
        {
            pedidoId: pdvPedidoHandoff && pdvPedidoHandoff.pedido_id,
            total
        }
    );

    if (!distribuicao.sucesso) {
        showNotification(distribuicao.error || 'Erro ao calcular distribuição fiscal.', 'danger');
        return;
    }

    // RC7.10.1: backend já devolve valor fiscal líquido; rateio local só no fallback.
    let totalFiscal;
    let totalNaoFiscal;
    if (distribuicao.liquido_aplicado_backend) {
        totalFiscal = Number(distribuicao.valor_fiscal || 0);
        totalNaoFiscal = Number(distribuicao.valor_nao_fiscal || 0);
    } else {
        const valoresDistribuidos = aplicarDescontoProporcionalDistribuicao(
            distribuicao,
            subtotal,
            desconto,
            acrescimo
        );
        totalFiscal = Number(valoresDistribuidos.valor_fiscal || 0);
        totalNaoFiscal = Number(valoresDistribuidos.valor_nao_fiscal || 0);
    }

    vendaEmProcessamento = true;

    dados.valor_fiscal = totalFiscal;
    dados.valor_nao_fiscal = totalNaoFiscal;

    const deveEmitirFiscal = emitirFiscal && totalFiscal > 0;
    dados.emitir_fiscal = deveEmitirFiscal;
    dados.cpf_cnpj_nota = deveEmitirFiscal ? cpfCnpjNota : null;

    if (emitirFiscal && totalFiscal === 0 && totalNaoFiscal > 0) {
        showNotification('Venda sem itens fiscais. NFC-e não será emitida.', 'info');
    }

    const ehPagamentoMisto =
        Array.isArray(pagamentosMistos) &&
        pagamentosMistos.length > 0;

    if (totalFiscal === 0 && totalNaoFiscal > 0 && !ehPagamentoMisto) {
        dados.pagamentos = dados.pagamentos.map((pagamento) => ({
            ...pagamento,
            valor: totalNaoFiscal,
            tipo_recebimento: 'nao_fiscal'
        }));
    }

    const formaPagamentoNormalizada = normalizarFormaPagamentoTEF(formaPagamento);
    let pagamentoExigeTef = ehPagamentoMisto
        ? pagamentosMistos.some((pagamento) => formaPagamentoUsaTEF(
            normalizarFormaPagamentoTEF(pagamento && pagamento.forma_pagamento)
        ))
        : formaPagamentoUsaTEF(formaPagamentoNormalizada);
    let ramoPagamentoConcluido = false;

    console.log('DISTRIBUICAO FISCAL PDV:', {
        totalFiscal,
        totalNaoFiscal,
        total,
        itens: distribuicao.itens
    });

    console.log('VERIFICANDO TEF:', {
        formaPagamento,
        formaPagamentoNormalizada,
        ehPagamentoMisto,
        pagamentosMistos
    });

    try {
        const modoConfirmacaoFiscal = await obterModoConfirmacaoFiscal();
        const tefHabilitado = await obterTefHabilitadoConfig();

        const fluxoResolvido = TefFluxoPagamento.resolverFluxoPagamentoFiscal({
            modoConfirmacaoFiscal,
            tefHabilitado,
            formaPagamento: formaPagamentoNormalizada,
            ehPagamentoMisto,
            pagamentosMistos,
            totalFiscal
        });

        const {
            deveUsarTefAutomatico,
            usarConfirmacaoManual
        } = fluxoResolvido;
        pagamentoExigeTef = fluxoResolvido.pagamentoExigeTef;
        const ramoFechamento = TefFluxoPagamento.ramoFechamentoPagamento({
            ...fluxoResolvido,
            totalFiscal,
            ehPagamentoMisto
        });

        console.log('FLUXO PAGAMENTO FISCAL:', {
            modoConfirmacaoFiscal,
            tefHabilitado,
            pagamentoExigeTef,
            deveUsarTefAutomatico,
            usarConfirmacaoManual
        });

        if (ramoFechamento === 'lista_sequencial') {
            let parcelasFechamento = normalizarPagamentosSemTef(pagamentosMistos);
            if (tefHabilitado && pagamentoExigeTef) {
                parcelasFechamento = await processarPagamentosMistosTEF(parcelasFechamento);
            }
            const confirmacao = TefFluxoPagamento.listaSequencialJaConfirmada(parcelasFechamento, {
                tefHabilitado
            });
            if (!confirmacao.dispensaModalExtra && !confirmacao.requerConfirmacaoManual) {
                vendaEmProcessamento = false;
                const mensagens = {
                    PIX_SEM_CONFIRMACAO:
                        'PIX ainda não confirmado. Confirme o recebimento ou aguarde a integração PIX.',
                    PARCELA_ELETRONICA_SEM_AUTORIZACAO: 'Há parcela eletrônica sem autorização. A venda não foi finalizada.',
                    PARCELA_NAO_CONFIRMADA: 'Há parcela pendente, recusada ou com falha. A venda não foi finalizada.',
                    PARCELA_INVALIDA: 'Há parcela inválida. A venda não foi finalizada.',
                    LISTA_VAZIA: 'Não há parcelas confirmadas. A venda não foi finalizada.'
                };
                showNotification(
                    mensagens[confirmacao.codigo]
                        || `${confirmacao.codigo || 'PAGAMENTO_INCOMPLETO'}: O pagamento não está integralmente confirmado.`,
                    'warning'
                );
                return;
            }
            let carimbarManual = false;
            if (confirmacao.requerConfirmacaoManual) {
                let referenciaComposicao = null;
                const temDinheiroParcela = parcelasFechamento.some((p) => {
                    const f = normalizarFormaPagamentoTEF(p && p.forma_pagamento);
                    return f === 'dinheiro' || f === 'especie' || f === 'cash';
                });
                if (temDinheiroParcela) {
                    // Sempre recalcular: o modal precisa do F final (eletrônico + complemento),
                    // não do total da venda nem só do eletrônico inicial.
                    const avaliacao = await solicitarAvaliacaoComposicaoPagamento(
                        total,
                        parcelasFechamento
                    ).catch(() => null);
                    if (avaliacao && avaliacao.sucesso !== false) {
                        referenciaComposicao = extrairReferenciaComposicaoParaModal(avaliacao);
                        if (
                            typeof PagamentoSequencial !== 'undefined'
                            && typeof PagamentoSequencial.registrarComposicao === 'function'
                        ) {
                            PagamentoSequencial.registrarComposicao(avaliacao);
                        }
                    } else {
                        const cached = typeof PagamentoSequencial !== 'undefined'
                            && typeof PagamentoSequencial.composicaoAtual === 'function'
                            ? PagamentoSequencial.composicaoAtual()
                            : null;
                        if (cached && cached.resultado) {
                            referenciaComposicao = extrairReferenciaComposicaoParaModal(cached.resultado);
                        }
                    }
                    if (
                        referenciaComposicao
                        && (
                            referenciaComposicao.fiscal > 0.009
                            || referenciaComposicao.naoFiscal > 0.009
                        )
                    ) {
                        totalFiscal = referenciaComposicao.fiscal;
                        totalNaoFiscal = referenciaComposicao.naoFiscal;
                        dados.valor_fiscal = totalFiscal;
                        dados.valor_nao_fiscal = totalNaoFiscal;
                    }
                }
                const opcoesManual = montarOpcoesConfirmacaoFiscalManual({
                    tefHabilitado,
                    totalFiscal,
                    totalNaoFiscal,
                    parcelas: parcelasFechamento,
                    referenciaComposicao
                });
                const resultadoManual = await processarVendaFiscalManual(
                    dados,
                    opcoesManual.valorFiscalEfetivo != null ? opcoesManual.valorFiscalEfetivo : totalFiscal,
                    opcoesManual
                );
                if (!resultadoManual.sucesso) {
                    vendaEmProcessamento = false;
                    showNotification(resultadoManual.erro || 'Confirmação de recebimento cancelada.', 'danger');
                    return;
                }
                carimbarManual = true;
                dados.confirmacao_fiscal_manual = true;
            }
            dados.pagamento_sequencial = true;
            dados.pagamentos = TefFluxoPagamento.montarParcelasListaSequencial(parcelasFechamento, {
                carimbarConfirmacaoManual: carimbarManual
            });
            if (carimbarManual) {
                dados.pagamentos = dados.pagamentos.map(marcarParcelaConfirmacaoManual);
            }
            dados.forma_pagamento = formaClassificadaDasParcelas(dados.pagamentos, dados.forma_pagamento);
            if (!dados.confirmacao_fiscal_manual) {
                dados.confirmacao_fiscal_manual = dados.pagamentos.some(
                    (pagamento) => pagamento.confirmacao_manual === 1
                );
            }
            ramoPagamentoConcluido = true;
        } else if (ramoFechamento === 'pagamento_unico_fiscal') {
            const resultadoProcessamento = await processarVendaFiscalNaoFiscal(dados, totalFiscal);

            if (!resultadoProcessamento.sucesso) {
                vendaEmProcessamento = false;
                showNotification(resultadoProcessamento.erro || 'Erro no pagamento fiscal.', 'danger');
                return;
            }

            const formaFiscal = obterFormaPagamentoFiscal();
            const tefFiscal = resultadoProcessamento.tefFiscal;

            dados.tef = montarObjetoTEF(tefFiscal);
            dados.pagamentos = [
                {
                    forma_pagamento: formaPagamentoGravacaoFiscalPDV(formaFiscal),
                    valor: totalFiscal,
                    tipo_recebimento: 'fiscal',
                    tef_transacao_id: tefFiscal.transacao_id,
                    nsu: tefFiscal.nsu,
                    autorizacao: tefFiscal.autorizacao
                }
            ];

            if (deveEnviarPagamentosProcessadosPdv(totalFiscal, totalNaoFiscal)) {
                dados.pagamentos_processados_pdv = true;
            }
            ramoPagamentoConcluido = true;
        } else if (ramoFechamento === 'tef_misto') {
            const pagamentosComTEF = await processarPagamentosMistosTEF(pagamentosMistos);
            dados.pagamentos = pagamentosComTEF;
            ramoPagamentoConcluido = true;
        } else if (ramoFechamento === 'tef_simples') {
            if (totalNaoFiscal > 0) {
                const formaNaoFiscal = resolverFormaPagamentoNaoFiscalConhecida({
                    pagamentosMistos,
                    formaPagamento: formaPagamentoNormalizada || formaPagamento,
                    ehPagamentoMisto
                });
                const pagamentoNaoFiscal = await new Promise((resolve, reject) => {
                    abrirModalPagamentoNaoFiscal(
                        totalNaoFiscal,
                        resolve,
                        () => reject(new Error('Pagamento não fiscal cancelado.')),
                        formaNaoFiscal
                    );
                });

                dados.pagamentos = [
                    {
                        forma_pagamento: pagamentoNaoFiscal.forma_pagamento,
                        valor: totalNaoFiscal,
                        tipo_recebimento: 'nao_fiscal'
                    }
                ];
            } else {
                const parcelasTef = formaPagamentoNormalizada.includes('credito')
                    ? (Number($('#parcelasCartao').val()) || 1)
                    : 1;

                const retornoTef = await processarPagamentoTEF(
                    formaPagamentoNormalizada,
                    total,
                    parcelasTef
                );

                if (!retornoTef || !(retornoTef.aprovado === true || retornoTef.status === 'aprovado')) {
                    vendaEmProcessamento = false;
                    showNotification('Venda cancelada: pagamento TEF não aprovado.', 'warning');
                    return;
                }

                const tef = montarObjetoTEF(retornoTef);

                dados.tef = tef;

                dados.pagamentos = [
                    {
                        forma_pagamento: formaPagamentoGravacaoFiscalPDV(formaPagamentoNormalizada),
                        valor: total,
                        tipo_recebimento: 'fiscal',
                        tef_transacao_id: retornoTef.transacao_id,
                        tef,
                        nsu: retornoTef.nsu,
                        autorizacao: retornoTef.autorizacao,
                        bandeira: retornoTef.bandeira,
                        adquirente: retornoTef.adquirente
                    }
                ];

                if (deveEnviarPagamentosProcessadosPdv(totalFiscal, totalNaoFiscal)) {
                    dados.pagamentos_processados_pdv = true;
                }
            }
            ramoPagamentoConcluido = true;
        } else if (ramoFechamento === 'manual') {
            const parcelasManual = ehPagamentoMisto
                ? normalizarPagamentosSemTef(pagamentosMistos)
                : [{
                    forma_pagamento: formaPagamentoNormalizada,
                    valor: totalFiscal > 0 ? totalFiscal : total
                }];
            let referenciaComposicaoManual = null;
            const temDinheiroManual = parcelasManual.some((p) => {
                const f = normalizarFormaPagamentoTEF(p && p.forma_pagamento);
                return f === 'dinheiro' || f === 'especie' || f === 'cash';
            });
            if (temDinheiroManual && ehPagamentoMisto) {
                const avaliacaoManual = await solicitarAvaliacaoComposicaoPagamento(
                    total,
                    parcelasManual
                ).catch(() => null);
                if (avaliacaoManual && avaliacaoManual.sucesso !== false) {
                    referenciaComposicaoManual = extrairReferenciaComposicaoParaModal(avaliacaoManual);
                    if (
                        referenciaComposicaoManual.fiscal > 0.009
                        || referenciaComposicaoManual.naoFiscal > 0.009
                    ) {
                        totalFiscal = referenciaComposicaoManual.fiscal;
                        totalNaoFiscal = referenciaComposicaoManual.naoFiscal;
                        dados.valor_fiscal = totalFiscal;
                        dados.valor_nao_fiscal = totalNaoFiscal;
                    }
                }
            }
            const opcoesManual = montarOpcoesConfirmacaoFiscalManual({
                tefHabilitado,
                totalFiscal,
                totalNaoFiscal,
                parcelas: parcelasManual,
                referenciaComposicao: referenciaComposicaoManual
            });
            const resultadoManual = await processarVendaFiscalManual(
                dados,
                opcoesManual.valorFiscalEfetivo != null ? opcoesManual.valorFiscalEfetivo : totalFiscal,
                opcoesManual
            );

            if (!resultadoManual.sucesso) {
                vendaEmProcessamento = false;
                showNotification(resultadoManual.erro || 'Confirmação fiscal cancelada.', 'danger');
                return;
            }

            if (ehPagamentoMisto) {
                dados.pagamentos = normalizarPagamentosSemTef(pagamentosMistos);
                dados.forma_pagamento = formaClassificadaDasParcelas(dados.pagamentos, formaPagamentoNormalizada);
            } else if (!Array.isArray(dados.pagamentos) || dados.pagamentos.length === 0) {
                dados.pagamentos = [
                    {
                        forma_pagamento: formaPagamentoNormalizada,
                        valor: total,
                        tipo_recebimento: totalFiscal > 0 ? 'fiscal' : 'nao_fiscal'
                    }
                ];
            }
            dados.pagamentos = dados.pagamentos.map(marcarParcelaConfirmacaoManual);

            if (deveEnviarPagamentosProcessadosPdv(totalFiscal, totalNaoFiscal)) {
                dados.pagamentos_processados_pdv = true;
            }
            dados.confirmacao_fiscal_manual = true;
            ramoPagamentoConcluido = true;
        }
    } catch (error) {
        vendaEmProcessamento = false;
        console.error('Erro no TEF misto:', error);
        showNotification(error.message || 'Venda cancelada: falha no TEF.', 'danger');
        return;
    }

    const autorizacaoTefInformada = Boolean(
        (dados.tef && dados.tef.transacao_id)
        || (Array.isArray(dados.pagamentos) && dados.pagamentos.some((pagamento) => (
            pagamento && (pagamento.tef_transacao_id || (pagamento.tef && pagamento.tef.transacao_id))
        )))
    );
    const confirmacaoManualExplicita = dados.confirmacao_fiscal_manual === true
        || dados.confirmacao_fiscal_manual === 'true'
        || dados.confirmacao_fiscal_manual === 1
        || dados.confirmacao_fiscal_manual === '1';
    if (pagamentoExigeTef && !ramoPagamentoConcluido && !autorizacaoTefInformada && !confirmacaoManualExplicita) {
        vendaEmProcessamento = false;
        showNotification(
            'Não foi possível confirmar a configuração ou a autorização do pagamento. A venda não foi enviada.',
            'danger'
        );
        return;
    }

    const itensParaCupom = dados.itens.map(item => {
        const produto = produtosDisponiveis.find(p => Number(p.id) === Number(item.produto_id));
        return {
            ...item,
            produto_nome: produto ? produto.nome : 'Produto',
            tipo_venda: normalizarTipoVendaItem(item)
        };
    });

    function enviarVenda(payload) {
        payload = getTerminalRequestData(payload);
        // PDV-SEL-01: snapshot informativo; servidor recalcula e prevalece sobre X-Empresa-Id.
        if (selecaoEmpresaPdvSnapshot && selecaoEmpresaPdvSnapshot.hash_carrinho) {
            payload.selecao_hash = selecaoEmpresaPdvSnapshot.hash_carrinho;
        }
        // PDV MULTIEMPRESA — seleção manual: empresa escolhida pelo operador e
        // empresa já validada pelo preview. O backend bloqueia divergência.
        if (pdvEmpresaVendaManualId != null) {
            payload.empresa_venda_id = pdvEmpresaVendaManualId;
        }
        if (selecaoEmpresaPdvSnapshot && selecaoEmpresaPdvSnapshot.empresa_id != null) {
            payload.selecao_empresa_id = selecaoEmpresaPdvSnapshot.empresa_id;
        }
        let handoffNaoFiscal = false;

        $.ajax({
            url: `${API_URL}/vendas`,
            method: 'POST',
            contentType: 'application/json',
            data: JSON.stringify(payload),
            timeout: 120000,
            beforeSend: function (xhr) {
                // This per-request callback replaces $.ajaxSetup's beforeSend.
                const token = localStorage.getItem('token');
                if (token) {
                    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
                }
                if (window.CdsEmpresaContexto && typeof CdsEmpresaContexto.anexarHeaderXhr === 'function') {
                    CdsEmpresaContexto.anexarHeaderXhr(xhr);
                }
            },
            success: async function(response) {
                try {
                    if (!response || typeof response !== 'object') {
                        vendaEmProcessamento = false;
                        showNotification('Resposta inválida ao finalizar a venda.', 'danger');
                        return;
                    }

                    const vendaId = response.venda_id || response.id || response.vendaId || response.venda?.id;
                    const statusPagamento = response.status_pagamento;
                    if (typeof window.notificarAtendimentoMuvSePresente === 'function') {
                        window.notificarAtendimentoMuvSePresente(response);
                    }

                    if (!vendaId) {
                        vendaEmProcessamento = false;
                        console.error('Resposta da venda sem ID:', response);
                        showNotification('A venda não foi concluída: a resposta não trouxe o identificador.', 'danger');
                        return;
                    }
                    window.pdvVendaPersistida = {
                        id: Number(vendaId),
                        chave: payload.chave_fechamento_pdv || window.pdvChaveFechamento || null
                    };
                    if (pdvPedidoHandoff) {
                        pdvPedidoHandoff.venda_id = Number(vendaId);
                        sessionStorage.setItem('pdvPedidoHandoff', JSON.stringify(pdvPedidoHandoff));
                    }

                    if (statusPagamento === 'aguardando_nao_fiscal') {
                        // 2ª etapa legítima: fiscal confirmado, não fiscal ainda pendente
                        if (Number(dados.valor_fiscal || 0) > 0) {
                            handoffNaoFiscal = true;
                            iniciarFluxoPosVendaComNaoFiscal(vendaId, {
                                emitirFiscal: Boolean(dados.emitir_fiscal)
                            });
                            return;
                        }

                        vendaEmProcessamento = false;
                        pagamentoFiscalAtual = null;
                        if (pdvPedidoHandoff) {
                            showNotification(
                                `Venda ${vendaId} registrada, mas o pagamento não fiscal está pendente. O Pedido não foi finalizado.`,
                                'warning'
                            );
                            return;
                        }
                        imprimirCupomNaoFiscal(vendaId, {
                            ...payload,
                            itens: itensParaCupom
                        }, total, desconto);
                        finalizarPosVenda();
                        showNotification('Venda não fiscal finalizada com sucesso.', 'success');
                        return;
                    }

                    // status quitada (ou outro): NÃO abre modal de não fiscal
                    vendaEmProcessamento = false;
                    pagamentoFiscalAtual = null;
                    if (pdvPedidoHandoff) {
                        await finalizarPedidoPdv(vendaId);
                    }

                    const vendaQuitadaCompletamente = !vendaPrazoInfo && statusPagamento === 'quitada';

                    if (vendaQuitadaCompletamente && dados.emitir_fiscal) {
                        processarFiscalPosPagamentoPosVenda(vendaId, response);
                    } else if (vendaQuitadaCompletamente || vendaPrazoInfo) {
                        imprimirCupomNaoFiscal(vendaId, {
                            ...payload,
                            itens: itensParaCupom
                        }, total, desconto);
                    }

                    finalizarPosVenda();
                    showNotification('Venda finalizada com sucesso.', 'success');
                } catch (erroSucesso) {
                    console.error('Erro ao processar resposta da venda:', erroSucesso);
                    if (window.pdvVendaPersistida && window.pdvVendaPersistida.id) {
                        vendaEmProcessamento = false;
                        showNotification(
                            `Venda ${window.pdvVendaPersistida.id} já foi registrada. A tela foi liberada sem criar outra venda.`,
                            'warning'
                        );
                        finalizarPosVenda();
                        return;
                    }
                    if (!handoffNaoFiscal) {
                        vendaEmProcessamento = false;
                    }
                    showNotification(erroSucesso.message || 'Erro ao processar finalização da venda.', 'danger');
                }
            },
            error: function(xhr, textStatus) {
                if (xhr && xhr.status === 409 && xhr.responseJSON?.pode_continuar) {
                    const aviso = xhr.responseJSON.aviso || 'Cliente possui débitos em aberto.';
                    const totalEmAberto = Number(xhr.responseJSON.total_em_aberto || 0);
                    const parcelasVencidas = Number(xhr.responseJSON.parcelas_vencidas || 0);

                    mostrarModalAvisoDebitoCliente(aviso, totalEmAberto, parcelasVencidas, function() {
                        payload.forcar = true;
                        enviarVenda(payload);
                    }, function() {
                        vendaEmProcessamento = false;
                    });
                    return;
                }

                vendaEmProcessamento = false;

                if (textStatus === 'timeout') {
                    showNotification(
                        'Tempo esgotado ao finalizar a venda. Verifique no histórico se a venda foi registrada antes de tentar novamente.',
                        'danger'
                    );
                    return;
                }

                if (textStatus === 'abort') {
                    showNotification('Requisição de finalização cancelada.', 'warning');
                    return;
                }

                if (!xhr || xhr.status === 0) {
                    showNotification('Falha de rede ao finalizar a venda. Tente novamente.', 'danger');
                    return;
                }

                const bodyErr = xhr.responseJSON || {};
                const msgSel = bodyErr.mensagem || bodyErr.error || 'Erro ao finalizar a venda.';
                if (/vinculada a outra venda|TEF_JA_VINCULADO/i.test(`${msgSel} ${bodyErr.code || ''}`)) {
                    if (window.pdvVendaPersistida && window.pdvVendaPersistida.id) {
                        showNotification(
                            `A venda ${window.pdvVendaPersistida.id} já foi registrada.`,
                            'warning'
                        );
                        finalizarPosVenda();
                        return;
                    }
                    pagamentosMistos = [];
                    if (typeof PagamentoSequencial !== 'undefined') PagamentoSequencial.reset();
                    window.pdvChaveFechamento = null;
                    showNotification(
                        'Essa autorização TEF já entrou em outra venda. Informe débito, crédito e PIX novamente.',
                        'warning'
                    );
                    return;
                }
                if (bodyErr.code && /EMPRESA|SELECAO|MATRIZ|CAIXA_INCOMPATIVEL|NENHUMA_EMPRESA|TIPO_SALDO/i.test(String(bodyErr.code))) {
                    const estadoBloqueio = {
                        bloqueio: true,
                        code: bodyErr.code,
                        mensagem: msgSel,
                        mensagemBruta: msgSel,
                        error: msgSel,
                        selecao: bodyErr.selecao || null,
                        gargalos: bodyErr.gargalos || null
                    };
                    renderBannerSelecaoEmpresaPdv(estadoBloqueio);
                    showNotification(resumirMensagemSelecaoEmpresaPdv(estadoBloqueio), 'danger');
                } else {
                    showNotification(msgSel, 'danger');
                }
            }
        });
    }

    enviarVenda(dados);
}

function finalizarPosVenda() {
    if (pdvPedidoHandoffFinalizado) {
        limparHandoffPedidoPdvStorage();
        pdvPedidoHandoff = null;
        pdvPedidoHandoffFinalizado = false;
    }
    carrinho = [];
    window.pdvVendaPersistida = null;
    window.pdvChaveFechamento = null;
    formaPagamentoSelecionada = null;
    clienteSelecionado = null;
    vendaPrazoInfo = null;
    pagamentosMistos = [];
    if (typeof PagamentoSequencial !== 'undefined') PagamentoSequencial.reset();
    supervisorAuthToken = null;
    pdvEmitirFiscalNaVenda = null;
    limparCpfCnpjNotaCapturado();
    window.pdvTipoVenda = 'BALCAO';
    sincronizarOrigemVendaPdvDoHandoff(null);
    $('#descontoPdv').val(0);
    $('#descontoPdv, #acrescimoPdv').prop('disabled', false);
    $('#formaPagamentoPdv').val('');
    $('#valorRecebidoPDV').val('');
    $('#trocoPDV').text('R$ 0,00');
    aoAlterarFormaPagamento();
    removerClienteSelecionado();
    atualizarCarrinho();
    focarCampoCodigo({ limpar: true });

    $.ajax({
        url: urlProdutosPdv(),
        method: 'GET',
        cache: false,
        success: function(produtos) {
            produtosDisponiveis = normalizarProdutoPdvLista(produtos);
        }
    });

    if (typeof loadVendas === 'function' && typeof currentPage !== 'undefined' && currentPage === 'vendas') {
        loadVendas();
    }
}

async function liberarConsolidacaoHandoffPdv(handoff) {
    if (!handoffConsolidado(handoff) || handoff.venda_id) return;
    const consolidacaoId = Number(handoff.consolidacao_id);
    if (!Number.isInteger(consolidacaoId) || consolidacaoId <= 0) return;
    try {
        const response = await fetch(
            `${API_URL}/pedidos/venda-consolidada-mesa/${consolidacaoId}/liberar`,
            {
                method: 'POST',
                headers: headersPedidoPdv(),
                body: '{}'
            }
        );
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
            console.warn(
                '[PDV] Não foi possível liberar a consolidação abandonada.',
                data.codigo || data.mensagem || response.status
            );
        }
    } catch (erroLiberar) {
        console.warn('[PDV] Falha ao liberar consolidação abandonada.', erroLiberar);
    }
    try {
        const mesaId = Number(handoff.mesa_id || 0);
        if (mesaId > 0) {
            const prefixo = 'cds:pedido:venda-consolidada:';
            for (let i = sessionStorage.length - 1; i >= 0; i -= 1) {
                const chave = sessionStorage.key(i);
                if (chave && chave.startsWith(prefixo) && chave.includes(`:${mesaId}:`)) {
                    sessionStorage.removeItem(chave);
                }
            }
        }
    } catch (_e) { /* ignore */ }
}

async function liberarPreparacaoIndividualHandoffPdv(handoff) {
    if (!handoff || handoffConsolidado(handoff) || handoff.venda_id) return;
    const pedidoId = Number(handoff.pedido_id);
    if (!Number.isInteger(pedidoId) || pedidoId <= 0) return;
    try {
        const response = await fetch(
            `${API_URL}/pedidos/${pedidoId}/abandonar-venda-pdv`,
            {
                method: 'POST',
                headers: headersPedidoPdv(),
                body: '{}'
            }
        );
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
            console.warn(
                '[PDV] Não foi possível abandonar a preparação individual.',
                data.codigo || data.mensagem || response.status
            );
        }
    } catch (erroLiberar) {
        console.warn('[PDV] Falha ao abandonar preparação individual.', erroLiberar);
    }
}

async function cancelarVendaAtual() {
    if (pdvPedidoHandoff?.venda_id) {
        showNotification(
            `A venda ${pdvPedidoHandoff.venda_id} já foi persistida e não pode ser cancelada por este fluxo.`,
            'danger'
        );
        return;
    }
    if (carrinho.length === 0) {
        if (window.PdvVendaEntrega && typeof PdvVendaEntrega.estaConfigurada === 'function'
            && PdvVendaEntrega.estaConfigurada()
            && typeof PdvVendaEntrega.limparEstadoEntregaUi === 'function') {
            PdvVendaEntrega.limparEstadoEntregaUi();
            showNotification('Estado de entrega limpo.', 'info');
            focarCampoCodigo({ limpar: true });
            return;
        }
        showNotification('Não há venda em andamento para cancelar.', 'info');
        focarCampoCodigo({ limpar: true });
        return;
    }

    if (!window.confirm('Tem certeza que deseja cancelar esta venda?')) return;
    if (pdvPedidoHandoff) {
        const handoffAbandonado = pdvPedidoHandoff;
        await liberarConsolidacaoHandoffPdv(handoffAbandonado);
        await liberarPreparacaoIndividualHandoffPdv(handoffAbandonado);
        avisarErpListaPedidosAtualizar();
        limparHandoffPedidoPdvStorage();
        pdvPedidoHandoff = null;
        sincronizarOrigemVendaPdvDoHandoff(null);
        $('#descontoPdv, #acrescimoPdv').prop('disabled', false);
    }

    // Cancelar pagamento fiscal se existir
    if (pagamentoFiscalAtual && pagamentoFiscalAtual.transacao_id) {
        try {
            await fetch(`${API_URL}/tef/cancelar`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${localStorage.getItem('token') || ''}`
                },
                body: JSON.stringify({
                    transacao_id: pagamentoFiscalAtual.transacao_id,
                    motivo: 'Cancelamento operador'
                })
            });
            console.log('Pagamento fiscal cancelado pelo operador');
        } catch (cancelError) {
            console.error('Erro ao cancelar pagamento fiscal:', cancelError);
        }
        pagamentoFiscalAtual = null;
    }

    carrinho = [];
    formaPagamentoSelecionada = null;
    clienteSelecionado = null;
    vendaPrazoInfo = null;
    limparCpfCnpjNotaCapturado();
    pdvEmitirFiscalNaVenda = null;
    $('#descontoPdv').val(0);
    $('#formaPagamentoPdv').val('');
    $('#valorRecebidoPDV').val('');
    $('#trocoPDV').text('R$ 0,00');
    aoAlterarFormaPagamento();
    removerClienteSelecionado();
    if (window.PdvVendaEntrega && typeof PdvVendaEntrega.limparEstadoEntregaUi === 'function') {
        PdvVendaEntrega.limparEstadoEntregaUi();
    }
    atualizarCarrinho();
    focarCampoCodigo({ limpar: true });
    showNotification('Venda cancelada.', 'info');
}

function fecharModalProcessandoNFCe() {
    const modalProcessando = document.getElementById('processandoNFCeModal');
    if (modalProcessando) {
        const instancia = bootstrap.Modal.getInstance(modalProcessando);
        if (document.activeElement) {
            document.activeElement.blur();
        }
        if (instancia) instancia.hide();
        modalProcessando.remove();
    }
    // destrói apenas a instância do alerta — o CDSinho do FAB continua vivo
    try {
        if (cdsinhoAlertaNfceApi && typeof cdsinhoAlertaNfceApi.destruir === 'function') {
            cdsinhoAlertaNfceApi.destruir();
        }
    } catch (_e) { /* noop */ }
    cdsinhoAlertaNfceApi = null;
}

function emitirNFCeVenda(vendaId) {
    if (!vendaId) {
        console.error('emitirNFCeVenda chamado sem vendaId');
        limparModaisTravados();
        showNotification('Erro: ID da venda não encontrado para emitir NFC-e.', 'danger');
        return;
    }
    // Impede disparo duplicado da mesma emissão enquanto a anterior está em curso.
    if (emissaoNfceEmAndamento) {
        console.warn('emitirNFCeVenda ignorado: emissão já em andamento para a venda', vendaId);
        return;
    }
    emissaoNfceEmAndamento = true;

    $.ajax({
        url: `${API_URL}/fiscal/emitir/venda/${vendaId}`,
        method: 'POST',
        timeout: 180000,

        success: function(response) {
            console.log('Retorno NFC-e:', response);
            emissaoNfceEmAndamento = false;

            const semItens = response?.status === 'sem_itens_fiscais';
            const autorizada = fiscalAutorizadaParaImpressao(response);

            if (!semItens) {
                if (autorizada) {
                    cdsinhoAlertaNfceEstado('success', {
                        classe: 'cdsinho-alerta--sucesso',
                        titulo: 'NFC-e autorizada pela SEFAZ!'
                    });
                } else {
                    cdsinhoAlertaNfceEstado('error', {
                        classe: 'cdsinho-alerta--erro',
                        titulo: 'NFC-e não autorizada',
                        detalhe: extrairMotivoRejeicaoNfce(response) || (response?.message || '')
                    });
                }
            }

            // Mantém o alerta visível brevemente para o operador ver o resultado do CDSinho.
            setTimeout(() => {
                fecharModalProcessandoNFCe();
                limparModaisTravados();

                if (semItens) {
                    showNotification(
                        response.message || 'Venda sem itens fiscais. NFC-e não necessária.',
                        'info'
                    );
                    return;
                }

                if (!autorizada) {
                    const mensagem = response?.message || 'NFC-e não autorizada pela SEFAZ.';
                    showNotification(mensagem, 'danger');
                    mostrarModalErroNFCe(vendaId, mensagem);
                    return;
                }

                showNotification('NFC-e autorizada pela SEFAZ!', 'success');
                imprimirDANFEFiscal(vendaId);
            }, semItens ? 0 : (autorizada ? 1600 : 2000));
        },

        error: function(xhr) {
            console.error('Erro ao emitir NFC-e:', xhr);
            emissaoNfceEmAndamento = false;

            // Timeout/falha de comunicação NÃO é rejeição: resultado ainda não confirmado.
            const ehTimeout = xhr && (xhr.status === 0 || xhr.status === 408 || xhr.status === 504);
            cdsinhoAlertaNfceEstado('error', {
                classe: 'cdsinho-alerta--nao-confirmado',
                titulo: ehTimeout
                    ? 'Resultado ainda não confirmado'
                    : 'Falha de comunicação com o servidor',
                detalhe: ehTimeout
                    ? 'A transmissão pode ter chegado à SEFAZ. Consulte a situação oficial antes de tentar novamente.'
                    : ''
            });

            setTimeout(() => {
                fecharModalProcessandoNFCe();
                limparModaisTravados();

                const mensagem =
                    xhr.responseJSON?.erro ||
                    xhr.responseJSON?.error ||
                    xhr.responseJSON?.message ||
                    xhr.responseText ||
                    'NFC-e não autorizada pela SEFAZ.';

                showNotification(mensagem, 'danger');
                mostrarModalErroNFCe(vendaId, mensagem);
            }, 2000);
        }
    });
}

function mostrarModalErroNFCe(vendaId, mensagem) {
    $('#modal-container').html(`
        <div class="modal fade" id="erroNFCeModal" tabindex="-1">
            <div class="modal-dialog modal-dialog-centered">
                <div class="modal-content border-0 shadow">
                    <div class="modal-header bg-danger text-white">
                        <h5 class="modal-title">
                            <i class="fas fa-triangle-exclamation me-2"></i>
                            NFC-e não autorizada
                        </h5>
                        <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal"></button>
                    </div>

                    <div class="modal-body text-center">
                        <p>
                            A venda <strong>#${vendaId}</strong> foi finalizada, mas a NFC-e não foi autorizada.
                        </p>

                        <div class="alert alert-danger text-start">
                            ${escapeHtml(mensagem)}
                        </div>

                        <div class="d-grid gap-2">
                            <button class="btn btn-warning" onclick="retentarEmissaoNfce(${vendaId})">
                                <i class="fas fa-rotate-right me-2"></i>
                                Tentar emitir novamente
                            </button>

                            <button class="btn btn-outline-secondary" onclick="fecharModalErroNFCe()">
                                Fechar
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `);

    const modalEl = document.getElementById('erroNFCeModal');
    const modal = new bootstrap.Modal(modalEl);
    modal.show();
}

function mostrarModalImpressaoFiscal(vendaId, fiscalResponse = {}) {
    const chaveAcesso =
        fiscalResponse.chave_acesso ||
        fiscalResponse.chaveAcesso ||
        fiscalResponse.chave ||
        '';

    const protocolo =
        fiscalResponse.protocolo ||
        fiscalResponse.nProt ||
        fiscalResponse.numero_protocolo ||
        '';

    $('#modal-container').html(`
        <div class="modal fade" id="impressaoFiscalModal" tabindex="-1">
            <div class="modal-dialog modal-dialog-centered">
                <div class="modal-content border-0 shadow">
                    <div class="modal-header bg-success text-white">
                        <h5 class="modal-title">
                            <i class="fas fa-check-circle me-2"></i>
                            NFC-e Emitida
                        </h5>
                        <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal"></button>
                    </div>

                    <div class="modal-body text-center">
                        <p class="mb-2">
                            A NFC-e da venda <strong>#${vendaId}</strong> foi enviada para a SEFAZ.
                        </p>

                        ${chaveAcesso ? `
                            <p class="small mb-1">
                                <strong>Chave:</strong><br>
                                ${escapeHtml(chaveAcesso)}
                            </p>
                        ` : ''}

                        ${protocolo ? `
                            <p class="small mb-3">
                                <strong>Protocolo:</strong><br>
                                ${escapeHtml(protocolo)}
                            </p>
                        ` : ''}

                        <div class="d-grid gap-2">
                            <button class="btn btn-success btn-lg" onclick="imprimirDANFEFiscal(${vendaId})">
                                <i class="fas fa-print me-2"></i>
                                Imprimir Cupom Fiscal
                            </button>

                            <button class="btn btn-sm btn-secondary" onclick="verResumoVendaFiscalTEF(${vendaId})">
                                Resumo
                            </button>

                            <button class="btn btn-outline-secondary" data-bs-dismiss="modal">
                                Fechar
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `);

    const modalEl = document.getElementById('impressaoFiscalModal');
    const modal = new bootstrap.Modal(modalEl);
    modal.show();
}

async function mostrarModalProcessandoNFCe(vendaId) {
    // Limpar modais anteriores
    $('#modal-container').empty();
    
    // Remover qualquer backdrop existente
    $('.modal-backdrop').remove();
    $('body').removeClass('modal-open').css('overflow', '').css('padding-right', '');

    const empId = obterEmpresaEfetivaPdvVenda();
    const emp = empId ? empresaPdvVendaObj(empId) : null;
    const empNome = emp ? String(emp.nome_fantasia || emp.razao_social || ('Empresa #' + empId)).trim() : '';

    $('#modal-container').html(`
        <div class="modal fade" id="processandoNFCeModal" tabindex="-1" data-bs-backdrop="static" data-bs-keyboard="false">
            <div class="modal-dialog modal-dialog-centered">
                <div class="modal-content border-0 shadow">
                    <div class="modal-header bg-primary text-white">
                        <h5 class="modal-title">
                            <i class="fas fa-file-invoice me-2"></i>
                            Emitindo NFC-e
                        </h5>
                    </div>

                    <div class="modal-body">
                        <div class="cdsinho-alerta" id="cdsinhoAlertaNfce">
                            <div id="cdsinhoNfceSlot" class="cdsinho-3d-slot" style="width:120px;height:150px;"></div>
                            <div class="cdsinho-alerta-texto">
                                <h5 class="mb-2">Venda #${vendaId}</h5>
                                <p class="cdsinho-alerta-titulo mb-1"><strong>AGUARDE! SUA NFC-e ESTÁ SENDO TRANSMITIDA.</strong></p>
                                <p class="text-muted mb-2">Estamos aguardando a confirmação da SEFAZ.</p>
                                <p class="cdsinho-alerta-detalhe text-danger small mb-2" style="display:none;"></p>
                                <small class="text-muted d-block mb-2">
                                    ${empNome ? `Empresa: ${escapeHtml(empNome)}<br>` : ''}
                                    <i class="fas fa-circle-notch fa-spin me-1"></i>Processando…
                                </small>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `);

    const modalEl = document.getElementById('processandoNFCeModal');
    const modal = new bootstrap.Modal(modalEl);

    // Forçar exibição do modal
    setTimeout(() => {
        modal.show();
        // CDSinho 3D — animação WAITING durante a transmissão (não bloqueia o PDV)
        try {
            if (window.CDSinho3D && typeof CDSinho3D.exibir === 'function') {
                cdsinhoAlertaNfceApi = CDSinho3D.exibir(document.getElementById('cdsinhoNfceSlot'), { estado: 'waiting' });
            }
        } catch (_e) { /* mascote é decorativo: falha não afeta a emissão */ }
    }, 100);
}

let emissaoNfceEmAndamento = false;
let cdsinhoAlertaNfceApi = null;

function cdsinhoAlertaNfceEstado(estado, opcoes) {
    const cfg = opcoes || {};
    try {
        if (window.CDSinho3D && typeof CDSinho3D.definirEstado === 'function') {
            CDSinho3D.definirEstado(estado);
        }
    } catch (_e) { /* noop */ }
    const alerta = document.getElementById('cdsinhoAlertaNfce');
    if (!alerta) return;
    alerta.classList.remove('cdsinho-alerta--sucesso', 'cdsinho-alerta--erro', 'cdsinho-alerta--nao-confirmado');
    if (cfg.classe) alerta.classList.add(cfg.classe);
    const titulo = alerta.querySelector('.cdsinho-alerta-titulo');
    const detalhe = alerta.querySelector('.cdsinho-alerta-detalhe');
    if (titulo && cfg.titulo) titulo.innerHTML = `<strong>${escapeHtml(cfg.titulo)}</strong>`;
    if (detalhe) {
        if (cfg.detalhe) {
            detalhe.textContent = cfg.detalhe;
            detalhe.style.display = '';
        } else {
            detalhe.style.display = 'none';
        }
    }
}

function extrairMotivoRejeicaoNfce(response) {
    if (!response || typeof response !== 'object') return '';
    const partes = [];
    const cstat = response.cStat || response.cstat || response.codigo || response.code;
    const motivo = response.xMotivo || response.xmotivo || response.motivo || response.message;
    if (cstat) partes.push('cStat ' + cstat);
    if (motivo) partes.push(String(motivo));
    return partes.join(' — ').slice(0, 300);
}

// Impressão fiscal/não fiscal: ver frontend/shared/js/fiscalImpressao.js

function limparModaisTravados() {
    // Alinha com core.js: nunca limpar enquanto modal Bootstrap ainda está em uso
    // (senão remove backdrop/aria e o caret some em qualquer tela).
    if (typeof haModalBootstrapEmUso === 'function' && haModalBootstrapEmUso()) return;
    if (
        document.querySelector('.modal.show')
        || document.querySelector('.modal.showing')
        || document.querySelector('.modal[aria-modal="true"]')
    ) {
        return;
    }

    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => backdrop.remove());
    document.body.classList.remove('modal-open');
    document.body.style.removeProperty('overflow');
    document.body.style.removeProperty('padding-right');
}

function retentarEmissaoNfce(vendaId) {
    emissaoNfceEmAndamento = false;
    mostrarModalProcessandoNFCe(vendaId);
    setTimeout(() => emitirNFCeVenda(vendaId), 300);
}

function fecharModalErroNFCe() {
    const modalEl = document.getElementById('erroNFCeModal');

    if (modalEl) {
        const instancia = bootstrap.Modal.getInstance(modalEl);
        if (document.activeElement) {
                    document.activeElement.blur();
                }
                if (instancia) instancia.hide();
    }

    setTimeout(() => {
        limparModaisTravados();
    }, 300);
}

function abrirModalQuantidadeProduto(produto, callback, opcoes = {}) {
    $('#modalQuantidadeProduto').remove();

    const vendaPorUnidade = tipoVendaEhUnidade(opcoes.tipo_venda ?? opcoes.modo_venda);
    const unidade = String(produto.unidade || 'UN').toUpperCase();
    const fracionado = vendaPorUnidade ? false : permiteQuantidadeDecimal(produto);

    const modalHtml = `
        <div class="modal fade" id="modalQuantidadeProduto" tabindex="-1">
            <div class="modal-dialog modal-sm modal-dialog-centered">
                <div class="modal-content">
                    <div class="modal-header py-2">
                        <h6 class="modal-title">Quantidade</h6>
                        <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                    </div>

                    <div class="modal-body">
                        <p class="mb-2 fw-bold">${produto.nome}</p>

                        <label class="form-label">
                            ${vendaPorUnidade ? 'Quantidade' : (fracionado ? `Quantidade em ${unidade}` : 'Quantidade')}
                        </label>

                        <input 
                            type="${fracionado ? 'text' : 'number'}"
                            class="form-control form-control-lg"
                            id="inputQuantidadeProduto"
                            min="${fracionado ? '0.01' : '1'}"
                            step="${fracionado ? '0.01' : '1'}"
                            inputmode="${fracionado ? 'decimal' : 'numeric'}"
                            value="${fracionado ? '1,000' : '1'}"
                            placeholder="${vendaPorUnidade ? 'Ex: 5' : (fracionado ? 'Ex: 7,25' : 'Ex: 1')}"
                            autofocus
                        >

                        <small class="text-muted">
                            ${vendaPorUnidade
                                ? 'Exemplo: 5 unidades'
                                : (fracionado ? `Digite a quantidade em ${unidade}` : 'Digite a quantidade vendida')}
                        </small>

                        ${vendaPorUnidade ? `
                        <div id="previewVendaUnidade" class="mt-3 p-2 bg-light rounded">
                            <div class="small text-muted mb-1">Estoque (KG):</div>
                            <div class="fw-semibold" id="previewVendaUnidadeKg">—</div>
                            <div class="small text-muted mt-2 mb-1">Valor da venda:</div>
                            <div class="fw-semibold text-success" id="previewVendaUnidadeValor">—</div>
                        </div>
                        ` : ''}
                    </div>

                    <div class="modal-footer py-2">
                        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">
                            Cancelar
                        </button>
                        <button type="button" class="btn btn-primary" id="btnConfirmarQuantidadeProduto">
                            Confirmar
                        </button>
                    </div>
                </div>
            </div>
        </div>
    `;

    $('body').append(modalHtml);

    const modalEl = document.getElementById('modalQuantidadeProduto');
    const modal = new bootstrap.Modal(modalEl);

    modal.show();

    const focarInputQuantidade = () => {
        const input = document.getElementById('inputQuantidadeProduto');
        if (!input) return;
        input.focus({ preventScroll: true });
        try { input.select(); } catch (_) { /* ignore */ }
    };

    modalEl.addEventListener('shown.bs.modal', function onShown() {
        modalEl.removeEventListener('shown.bs.modal', onShown);
        // Após o focus trap do Bootstrap (que prioriza o btn-close)
        focarInputQuantidade();
        setTimeout(focarInputQuantidade, 50);
        setTimeout(focarInputQuantidade, 120);
        if (vendaPorUnidade) {
            atualizarPreviewVendaUnidadeModal(produto);
        }
    });

    if (vendaPorUnidade) {
        $('#inputQuantidadeProduto').off('input').on('input', function () {
            atualizarPreviewVendaUnidadeModal(produto);
        });
    }

    $('#btnConfirmarQuantidadeProduto').off('click').on('click', function () {
        confirmarQuantidadeProduto(produto, callback, modal, opcoes);
    });

    $('#inputQuantidadeProduto').off('keydown').on('keydown', function (e) {
        if (e.key === 'Enter') {
            confirmarQuantidadeProduto(produto, callback, modal, opcoes);
        }
    });

    modalEl.addEventListener('hidden.bs.modal', function () {
        $('#modalQuantidadeProduto').remove();
        focarCampoCodigo({ limpar: true });
    });
}

function confirmarQuantidadeProduto(produto, callback, modal, opcoes = {}) {
    let valor = $('#inputQuantidadeProduto').val();
    const tipoVenda = normalizarTipoVendaItem(opcoes);
    // BUGFIX 02 — nunca confirmar com quantidade vazia (padrão 1 / 1,000)
    if (!String(valor ?? '').trim()) {
        valor = tipoVendaEhUnidade(tipoVenda)
            ? '1'
            : (permiteQuantidadeDecimal(produto) ? '1,000' : '1');
        $('#inputQuantidadeProduto').val(valor);
    }
    const quantidade = tipoVendaEhUnidade(tipoVenda)
        ? Math.max(0, Math.round(Number(parseQuantidadePdv(valor) || 0)))
        : normalizarQuantidadePdv(parseQuantidadePdv(valor), produto);

    if (!quantidade || quantidade <= 0) {
        showNotification('Informe uma quantidade válida.', 'warning');
        $('#inputQuantidadeProduto').focus();
        return;
    }

    const quantidadeEstoque = obterQuantidadeEstoqueParaVenda(produto, quantidade, tipoVenda);
    if (tipoVendaEhUnidade(tipoVenda) && quantidadeEstoque <= 0) {
        showNotification('Peso médio da unidade não configurado para este produto.', 'warning');
        $('#inputQuantidadeProduto').focus();
        return;
    }

    if (!pdvNotificarEstoqueInsuficiente(produto, quantidadeEstoque)) {
        $('#inputQuantidadeProduto').focus();
        return;
    }

    if (document.activeElement) {
        document.activeElement.blur();
    }

    modal.hide();

    if (typeof callback === 'function') {
        callback(quantidade);
    }

    $('#buscaProdutoPdv').focus();
}

function abrirTelaPagamento() {
    // Alias preservado: fluxo balcão original (Sprint 2 não altera este caminho)
    return abrirTelaPagamentoBalcao();
}

function abrirTelaPagamentoBalcao(opcoes = {}) {
    // CPF/CNPJ na nota: antes da forma de pagamento (F12 fiscal).
    if (!opcoes.cpfJaCapturado && deveSolicitarCpfCnpjNaNota() && pdvCpfCnpjNotaValor === undefined) {
        mostrarModalCpfCnpjNota({
            momento: 'antes_pagamento',
            onContinuar: () => {
                abrirTelaPagamentoBalcao(Object.assign({}, opcoes, { cpfJaCapturado: true }));
            }
        });
        return;
    }

    window.pdvDocumentoFiscalBloqueado = null;
    const totalVenda = obterTotalVendaPDV();
    if (!opcoes.preservarParcelas && typeof PagamentoSequencial !== 'undefined') {
        PagamentoSequencial.reset();
        pagamentosMistos = [];
    }
    const interacao = (typeof InteracaoPagamentoMisto !== 'undefined' && typeof PagamentoSequencial !== 'undefined')
        ? InteracaoPagamentoMisto.criar({
            totalVenda,
            sequencial: PagamentoSequencial
        })
        : null;

    function moedaDireta(valor) {
        return 'R$ ' + Number(valor || 0).toFixed(2).replace('.', ',');
    }

    function rotuloFormaDireta(forma) {
        const mapa = {
            dinheiro: 'Dinheiro',
            cartao_debito: 'Débito',
            cartao_credito: 'Crédito',
            pix: 'PIX'
        };
        return mapa[forma] || forma;
    }

    $('#modal-container').html(`
        <div class="modal fade" id="modalPagamentoPDV" tabindex="-1">
            <div class="modal-dialog modal-dialog-centered modal-xl">
                <div class="modal-content border-0 shadow-lg"
                    style="
                        border-radius: 24px;
                        overflow: hidden;
                        background: #f5f7fb;
                    ">
                    <div class="modal-body p-0">
                        <div class="row g-0">
                            <div class="col-md-4 bg-primary text-white d-flex flex-column justify-content-center align-items-center p-5">
                                <small class="opacity-75 mb-2">
                                    TOTAL DA VENDA
                                </small>
                                <h1 id="pdvDiretoTotal" style="
                                    font-size: 4rem;
                                    font-weight: 700;
                                ">
                                    R$ ${totalVenda.toFixed(2).replace('.', ',')}
                                </h1>
                                <div class="mt-4 text-center">
                                    <div class="opacity-75">Recebido</div>
                                    <div id="pdvDiretoRecebido" class="fs-3 fw-bold">${moedaDireta(0)}</div>
                                    <div class="opacity-75 mt-3">Saldo restante</div>
                                    <div id="pdvDiretoRestante" class="fs-3 fw-bold">${moedaDireta(totalVenda)}</div>
                                </div>
                                <div id="pdvDiretoRefs" class="mt-4 text-center d-none">
                                    <div class="opacity-75">Referência fiscal</div>
                                    <div id="pdvDiretoRefFiscal" class="fw-bold"></div>
                                    <div class="opacity-75 mt-2">Referência não fiscal</div>
                                    <div id="pdvDiretoRefNaoFiscal" class="fw-bold"></div>
                                </div>
                            </div>
                            <div class="col-md-8 p-5">
                                <div class="row g-4">
                                    <div class="col-md-6">
                                        <button class="btnPagamentoPDV btn btn-light w-100 btn-forma-direta"
                                            data-forma="dinheiro">
                                            <div class="atalho">
                                                1
                                            </div>
                                            <div class="titulo">
                                                Dinheiro
                                            </div>
                                        </button>
                                    </div>
                                    <div class="col-md-6">
                                        <button class="btnPagamentoPDV btn btn-light w-100 btn-forma-direta"
                                            data-forma="pix">
                                            <div class="atalho">
                                                2
                                            </div>
                                            <div class="titulo">
                                                Pix
                                            </div>
                                        </button>
                                    </div>
                                    <div class="col-md-6">
                                        <button class="btnPagamentoPDV btn btn-light w-100 btn-forma-direta"
                                            data-forma="cartao_debito">
                                            <div class="atalho">
                                                3
                                            </div>
                                            <div class="titulo">
                                                Débito
                                            </div>
                                        </button>
                                    </div>
                                    <div class="col-md-6">
                                        <button class="btnPagamentoPDV btn btn-light w-100 btn-forma-direta"
                                            data-forma="cartao_credito">
                                            <div class="atalho">
                                                4
                                            </div>
                                            <div class="titulo">
                                                Crédito
                                            </div>
                                        </button>
                                    </div>
                                    <div class="col-md-6">
                                        <button class="btnPagamentoPDV btn btn-warning w-100"
                                            onclick="abrirPagamentoMisto()">
                                            <div class="atalho">
                                                5
                                            </div>
                                            <div class="titulo">
                                                Pagamento Misto
                                            </div>
                                        </button>
                                    </div>
                                    <div class="col-md-6">
                                        <button class="btnPagamentoPDV btn btn-light w-100"
                                            onclick="selecionarPagamentoPDV('prazo')">
                                            <div class="atalho">
                                                6
                                            </div>
                                            <div class="titulo">
                                                A Prazo
                                            </div>
                                        </button>
                                    </div>
                                    <div class="col-md-6">
                                        <button class="btnPagamentoPDV btn btn-outline-danger w-100"
                                            data-bs-dismiss="modal">
                                            <div class="atalho">
                                                ESC
                                            </div>
                                            <div class="titulo">
                                                Cancelar
                                            </div>
                                        </button>
                                    </div>
                                </div>
                                <div id="listaParcelasDiretas" class="mt-3"></div>
                                <div id="painelComposicaoFiscalDireta" class="bg-white rounded shadow-sm p-3 mt-3 d-none"></div>
                                <button type="button" class="btn btn-success btn-lg w-100 mt-3" id="btnFecharPagamentoDireto" disabled>
                                    Confirmar pagamento
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `);

    const modal = new bootstrap.Modal(
        document.getElementById('modalPagamentoPDV')
    );

    modal.show();

    function lerValorMonetarioBr(texto) {
        return ValorMonetarioPdv.ler(texto);
    }

    let trocoEmRegistro = false;

    function formaDiretaEhDinheiro(forma) {
        const nome = String(forma || '').toLowerCase().trim();
        return nome === 'dinheiro' || nome === 'especie' || nome === 'cash';
    }

    function htmlResumoTroco(conta, destacar) {
        const classeTroco = destacar && conta.troco > 0
            ? 'fw-bold fs-4 px-2 py-1 rounded'
            : 'fw-bold';
        const estiloTroco = destacar && conta.troco > 0
            ? 'background:#fff3bf;color:#7a4e00;'
            : '';
        return `
            <div class="d-flex justify-content-between mb-2"><span>DINHEIRO ENTREGUE</span><strong>${moedaDireta(conta.entregue)}</strong></div>
            <div class="d-flex justify-content-between mb-2"><span>SALDO RESTANTE</span><strong>${moedaDireta(conta.restante)}</strong></div>
            <div class="d-flex justify-content-between mb-2"><span>VALOR APLICADO</span><strong>${moedaDireta(conta.aplicado)}</strong></div>
            <div class="d-flex justify-content-between"><span>TROCO</span><strong class="${classeTroco}" style="${estiloTroco}">${moedaDireta(conta.troco)}</strong></div>
        `;
    }

    function mostrarEtapaValorDireto() {
        $('#etapaValorDireto').removeClass('d-none');
        $('#acoesValorDireto').removeClass('d-none');
        $('#etapaConfirmacaoTroco').addClass('d-none').empty();
        $('#acoesTrocoDireto').addClass('d-none');
        $('#btnConfirmarTrocoDireto').prop('disabled', false);
    }

    function atualizarPreviewTrocoDireto() {
        if (!interacao || !formaDiretaEhDinheiro(interacao.visao().formaEscolhida)) {
            $('#previewTrocoDireto').addClass('d-none').empty();
            return;
        }
        const conta = ValorMonetarioPdv.separarDinheiro(
            lerValorMonetarioBr($('#valorParcelaDireta').val()),
            interacao.visao().restante
        );
        if (!conta.ok) {
            $('#previewTrocoDireto').addClass('d-none').empty();
            return;
        }
        $('#previewTrocoDireto').removeClass('d-none').html(htmlResumoTroco(conta, false));
    }

    function mostrarConfirmacaoTroco(conta) {
        $('#etapaValorDireto').addClass('d-none');
        $('#acoesValorDireto').addClass('d-none');
        $('#etapaConfirmacaoTroco').removeClass('d-none').html(htmlResumoTroco(conta, true));
        $('#acoesTrocoDireto').removeClass('d-none');
        $('#btnConfirmarTrocoDireto').prop('disabled', false).trigger('focus');
    }

    function voltarConfirmacaoTrocoDireto() {
        if (trocoEmRegistro) return;
        mostrarEtapaValorDireto();
        atualizarPreviewTrocoDireto();
        const campo = document.getElementById('valorParcelaDireta');
        if (campo) campo.focus();
    }

    function garantirModalValorDireto() {
        if (document.getElementById('modalValorDireto')) return;
        $('body').append(`
            <div class="modal fade" id="modalValorDireto" tabindex="-1" aria-hidden="true">
                <div class="modal-dialog modal-dialog-centered" style="max-width: 420px;">
                    <div class="modal-content border-0 shadow-lg" style="border-radius: 20px;">
                        <div class="modal-header border-0 pb-0">
                            <h5 class="modal-title" id="rotuloValorDireto">Valor</h5>
                            <button type="button" class="btn-close" id="btnFecharValorDireto" aria-label="Fechar"></button>
                        </div>
                        <div class="modal-body">
                            <div id="etapaValorDireto">
                                <p class="text-muted mb-3" id="saldoValorDireto">Saldo restante: R$ 0,00</p>
                                <label class="form-label fw-bold" for="valorParcelaDireta">Valor</label>
                                <div class="input-group input-group-lg">
                                    <span class="input-group-text">R$</span>
                                    <input type="text" inputmode="numeric" id="valorParcelaDireta" class="form-control" autocomplete="off" placeholder="0,00" autofocus>
                                </div>
                                <div id="previewTrocoDireto" class="d-none mt-3"></div>
                            </div>
                            <div id="etapaConfirmacaoTroco" class="d-none"></div>
                        </div>
                        <div class="modal-footer border-0 pt-0">
                            <div id="acoesValorDireto" class="d-flex gap-2 w-100">
                                <button type="button" class="btn btn-outline-secondary flex-fill" id="btnVoltarFormaDireta">Voltar</button>
                                <button type="button" class="btn btn-primary flex-fill" id="btnConfirmarValorDireto">Confirmar</button>
                            </div>
                            <div id="acoesTrocoDireto" class="d-none d-flex gap-2 w-100">
                                <button type="button" class="btn btn-outline-secondary flex-fill" id="btnVoltarTrocoDireto">Voltar</button>
                                <button type="button" class="btn btn-success flex-fill" id="btnConfirmarTrocoDireto">Confirmar pagamento</button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `);
        const modalEl = document.getElementById('modalValorDireto');
        const modalValor = new bootstrap.Modal(modalEl, { backdrop: true, keyboard: true, focus: false });
        function soltarArmadilhaFocoPagamento() {
            const pagamento = document.getElementById('modalPagamentoPDV');
            const instancia = pagamento && bootstrap.Modal.getInstance(pagamento);
            if (instancia && instancia._focustrap && typeof instancia._focustrap.deactivate === 'function') {
                instancia._focustrap.deactivate();
            }
        }
        function focarCampoValorDireto() {
            if (!modalEl.classList.contains('show')) return;
            soltarArmadilhaFocoPagamento();
            const etapaValor = document.getElementById('etapaValorDireto');
            const campo = document.getElementById('valorParcelaDireta');
            if (etapaValor && !etapaValor.classList.contains('d-none') && campo) {
                campo.focus();
                if (typeof campo.select === 'function') campo.select();
                return;
            }
            const confirmarTroco = document.getElementById('btnConfirmarTrocoDireto');
            const acoesTroco = document.getElementById('acoesTrocoDireto');
            if (confirmarTroco && acoesTroco && !acoesTroco.classList.contains('d-none')) {
                confirmarTroco.focus();
            }
        }
        modalEl._guardaFocoValor = function (evento) {
            if (!modalEl.classList.contains('show')) return;
            if (modalEl.contains(evento.target)) return;
            focarCampoValorDireto();
        };
        document.addEventListener('focusin', modalEl._guardaFocoValor, true);
        modalEl.addEventListener('shown.bs.modal', function () {
            modalEl.style.zIndex = '1065';
            const fundos = document.querySelectorAll('.modal-backdrop');
            if (fundos.length) fundos[fundos.length - 1].style.zIndex = '1060';
            focarCampoValorDireto();
            setTimeout(focarCampoValorDireto, 0);
            setTimeout(focarCampoValorDireto, 200);
        });
        modalEl.addEventListener('hidden.bs.modal', function () {
            const pagamento = document.getElementById('modalPagamentoPDV');
            const pagamentoModal = pagamento && bootstrap.Modal.getInstance(pagamento);
            if (
                pagamento
                && pagamento.classList.contains('show')
                && pagamentoModal
                && pagamentoModal._focustrap
            ) {
                pagamentoModal._focustrap.activate();
            }
            if (interacao && interacao.visao().solicitarValor) {
                interacao.cancelarValor();
                desenharPagamentoDireto();
            }
            setTimeout(function () {
                if ($('#modalPagamentoPDV').hasClass('show') && $('.modal-backdrop').length === 0) {
                    $('body').addClass('modal-open');
                    $('<div class="modal-backdrop fade show"></div>').appendTo(document.body);
                }
            }, 0);
        });
        $('#valorParcelaDireta').on('input', atualizarPreviewTrocoDireto);
        $('#valorParcelaDireta').on('keydown', function (e) {
            if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                if (!$('#etapaConfirmacaoTroco').hasClass('d-none')) confirmarTrocoDireto();
                else confirmarValorDireto();
            }
        });
        $('#btnVoltarFormaDireta, #btnFecharValorDireto').on('click', function () {
            modalValor.hide();
        });
        $('#btnVoltarTrocoDireto').on('click', function () {
            voltarConfirmacaoTrocoDireto();
        });
        $('#btnConfirmarValorDireto').on('click', confirmarValorDireto);
        $('#btnConfirmarTrocoDireto').on('click', confirmarTrocoDireto);
        modalEl._modalValorDireto = modalValor;
    }

    function fecharModalValorDireto() {
        const el = document.getElementById('modalValorDireto');
        if (el) {
            el.classList.remove('show');
            el.style.display = 'none';
            el.setAttribute('aria-hidden', 'true');
            if (el._modalValorDireto) {
                try { el._modalValorDireto.hide(); } catch (erro) { /* já encerrado */ }
            }
        }
        const pagamentoAberto = $('#modalPagamentoPDV').hasClass('show');
        $('.modal-backdrop').remove();
        if (pagamentoAberto) {
            $('body').addClass('modal-open');
            $('<div class="modal-backdrop fade show"></div>').appendTo(document.body);
        } else {
            $('body').removeClass('modal-open');
        }
    }
    window.fecharModalValorDiretoPdv = fecharModalValorDireto;

    function iniciarFechamentoDireto() {
        if (!interacao || !interacao.visao().podeFinalizar) {
            showNotification('Ainda há saldo restante.', 'warning');
            return;
        }
        if (documentoFiscalImpedeAceitePagamento(window.pdvDocumentoFiscalBloqueado)) {
            showNotification(
                `${window.pdvDocumentoFiscalBloqueado.codigo}: ${window.pdvDocumentoFiscalBloqueado.motivo || 'A recomposição não autorizou o documento fiscal.'}`,
                'warning'
            );
            return;
        }
        fecharModalValorDireto();
        pagamentosMistos = PagamentoSequencial.exportar();
        formaPagamentoSelecionadaPDV = formaClassificadaDasParcelas(
            pagamentosMistos,
            pagamentosMistos[0] && pagamentosMistos[0].forma_pagamento
        );
        if (document.activeElement) document.activeElement.blur();
        modal.hide();
        setTimeout(() => mostrarModalDecisaoFiscal(), 300);
    }

    function desenharPagamentoDireto(opcoes = {}) {
        if (!interacao) return;
        const visao = interacao.visao();
        $('#pdvDiretoRecebido').text(moedaDireta(visao.informado));
        $('#pdvDiretoRestante').text(moedaDireta(visao.restante));
        $('#listaParcelasDiretas').html((visao.parcelas || []).map((parcela) => `
            <div class="d-flex justify-content-between border rounded bg-white p-2 mb-2">
                <strong>${rotuloFormaDireta(parcela.forma_pagamento)}</strong>
                <span>${moedaDireta(parcela.valor)}${Number(parcela.troco) > 0 ? ` <small class="text-muted">troco ${moedaDireta(parcela.troco)}</small>` : ''}</span>
            </div>
        `).join(''));
        const documentoImpedeFechamento = documentoFiscalImpedeAceitePagamento(
            window.pdvDocumentoFiscalBloqueado
        );
        $('#btnFecharPagamentoDireto').prop('disabled', !visao.podeFinalizar || documentoImpedeFechamento);
        const painelDireto = $('#painelComposicaoFiscalDireta');
        const aguardaDireto = PagamentoSequencial.recomposicaoNecessaria()
            && (PagamentoSequencial.autorizacaoDigitalPendente() || visao.restante > 0.009);
        painelDireto.toggleClass('d-none', !PagamentoSequencial.recomposicaoNecessaria());
        if (aguardaDireto) painelDireto.html(textoAguardoComposicaoFiscal());
        const modalEl = document.getElementById('modalValorDireto');
        if (visao.solicitarValor) {
            garantirModalValorDireto();
            $('#rotuloValorDireto').text(rotuloFormaDireta(visao.formaEscolhida));
            $('#saldoValorDireto').text(`Saldo restante: ${moedaDireta(visao.restante)}`);
            $('#btnConfirmarValorDireto').text(formaDiretaEhDinheiro(visao.formaEscolhida) ? 'Continuar' : 'Confirmar');
            mostrarEtapaValorDireto();
            const campoValorDireto = $('#valorParcelaDireta');
            const valorDigitadoAtual = String(campoValorDireto.val() || '').trim();
            if (opcoes.limparValor || !valorDigitadoAtual) {
                campoValorDireto.val(ValorMonetarioPdv.formatar(visao.restante));
            }
            atualizarPreviewTrocoDireto();
            const aberto = document.getElementById('modalValorDireto');
            if (aberto && !aberto.classList.contains('show')) {
                const pagamento = document.getElementById('modalPagamentoPDV');
                const pagamentoModal = pagamento && bootstrap.Modal.getInstance(pagamento);
                if (pagamentoModal && pagamentoModal._focustrap) {
                    pagamentoModal._focustrap.deactivate();
                }
                aberto._modalValorDireto.show();
            }
            return;
        }
        if (modalEl && modalEl.classList.contains('show') && modalEl._modalValorDireto) {
            modalEl._modalValorDireto.hide();
        }
    }

    async function confirmarTrocoDireto() {
        if (trocoEmRegistro) return;
        const botao = $('#btnConfirmarTrocoDireto');
        if (botao.prop('disabled')) return;
        trocoEmRegistro = true;
        botao.prop('disabled', true);
        try {
            await registrarParcelaDireta($('#valorParcelaDireta').val());
        } finally {
            trocoEmRegistro = false;
            botao.prop('disabled', false);
        }
    }

    let confirmandoValorDireto = false;

    async function confirmarValorDireto() {
        if (!interacao || confirmandoValorDireto) return;
        const botao = $('#btnConfirmarValorDireto');
        if (botao.prop('disabled')) return;
        const textoDigitado = $('#valorParcelaDireta').val();
        const valor = lerValorMonetarioBr(textoDigitado);
        const forma = interacao.visao().formaEscolhida;
        if (formaDiretaEhDinheiro(forma)) {
            const decisao = ValorMonetarioPdv.decidirConfirmacaoDinheiro(
                { restante: interacao.visao().restante, confirmacaoAberta: false, emRegistro: false },
                valor
            );
            if (decisao.acao !== 'aguardar_confirmacao') {
                const mensagens = {
                    VALOR_INVALIDO: 'Informe um valor maior que zero.',
                    VALOR_ACIMA_DO_RESTANTE: 'O saldo da venda já foi recebido.'
                };
                showNotification(mensagens[decisao.codigo] || 'Informe um valor válido.', 'warning');
                return;
            }
            mostrarConfirmacaoTroco(decisao.conta);
            return;
        }
        if (ValorMonetarioPdv.excedeRestante(valor, interacao.visao().restante)) {
            showNotification('O valor supera o saldo restante.', 'warning');
            botao.prop('disabled', false);
            return;
        }
        confirmandoValorDireto = true;
        try {
            await registrarParcelaDireta(textoDigitado);
        } finally {
            confirmandoValorDireto = false;
        }
    }

    async function registrarParcelaDireta(textoDigitado) {
        if (!interacao) return;
        const botao = $('#btnConfirmarValorDireto');
        if (botao.prop('disabled')) return;
        const valor = lerValorMonetarioBr(textoDigitado);
        const forma = interacao.visao().formaEscolhida;
        const tefHabilitado = await obterTefHabilitadoConfig();
        const pixIntegracaoHabilitada = await pixAutomaticoHabilitado();
        const modo = InteracaoPagamentoMisto.modoConfirmacaoDireta(forma, {
            tefHabilitado,
            pixIntegracaoHabilitada
        });
        botao.prop('disabled', true);
        const resultado = await interacao.confirmarValor(valor, {
            tefHabilitado,
            pixIntegracaoHabilitada,
            formaUsaTef: (formaParcela) => modo === 'tef'
                && PagamentoSequencial.formaExigeAutorizador(formaParcela),
            autorizarTef: async (formaParcela, valorParcela, chave) => processarPagamentoTEF(
                TefFluxoPagamento.normalizarTipoTef(formaParcela),
                valorParcela,
                1,
                { idempotency_key: chave, encerrarModalPix: true }
            )
        });
        botao.prop('disabled', false);
        if (!resultado.ok) {
            const mensagens = {
                AUTORIZADOR_AUSENTE: 'A forma eletrônica aguarda o autorizador.',
                RECUSADO: 'A autorização foi recusada. A parcela não foi registrada.',
                TEF_REJEITADO: 'A autorização foi recusada. A parcela não foi registrada.',
                TEF_DESABILITADO: resultado.mensagem
                    || 'TEF está desabilitado neste autorizador.',
                TIMEOUT: 'A autorização expirou. A parcela não foi registrada.',
                ERRO: resultado.mensagem || 'Falha de comunicação. A parcela não foi registrada.',
                PENDENTE: 'A autorização ficou pendente e não entrou no saldo recebido.',
                TEF_FALHA: resultado.mensagem || 'Falha de comunicação. A parcela não foi registrada.',
                VALOR_ACIMA_DO_RESTANTE: 'O valor supera o saldo restante.',
                VALOR_INVALIDO: 'Informe um valor maior que zero.'
            };
            showNotification(
                mensagens[resultado.codigo]
                    || resultado.mensagem
                    || 'Não foi possível registrar a parcela.',
                'warning'
            );
            // Preserva o valor digitado para nova tentativa segura.
            desenharPagamentoDireto({ limparValor: false });
            return;
        }
        if (resultado.mensagem) {
            showNotification(resultado.mensagem, 'info');
        }
        $('#valorParcelaDireta').val('');
        fecharModalValorDireto();
        desenharPagamentoDireto();
        const lista = PagamentoSequencial.exportar();
        if (
            lista.some((parcela) => parcela.forma_pagamento === 'dinheiro')
            && !PagamentoSequencial.autorizacaoDigitalPendente()
            && Math.abs(PagamentoSequencial.soma() - totalVenda) <= 0.009
        ) {
            const avaliacao = await solicitarAvaliacaoComposicaoPagamento(totalVenda, lista).catch(() => null);
            const bloqueio = registrarBloqueioDocumentoFiscal(avaliacao);
            if (documentoFiscalImpedeAceitePagamento(bloqueio)) {
                showNotification(
                    `${bloqueio.codigo}: ${bloqueio.motivo || 'A recomposição não autorizou o documento fiscal.'}`,
                    'warning'
                );
                desenharPagamentoDireto();
                return;
            }
            if (avaliacao && avaliacao.recomposicao_executada) {
                const refModal = extrairReferenciaComposicaoParaModal(avaliacao);
                $('#pdvDiretoRefs').removeClass('d-none');
                $('#pdvDiretoRefFiscal').text(moedaDireta(
                    refModal.fiscal > 0.009 ? refModal.fiscal : avaliacao.valor_fiscal_referencia
                ));
                $('#pdvDiretoRefNaoFiscal').text(moedaDireta(
                    refModal.naoFiscal > 0.009 ? refModal.naoFiscal : avaliacao.valor_nao_fiscal_referencia
                ));
                $('#painelComposicaoFiscalDireta').removeClass('d-none').html(htmlComposicaoFiscalPdv(avaliacao));
                if (
                    typeof PagamentoSequencial !== 'undefined'
                    && typeof PagamentoSequencial.registrarComposicao === 'function'
                ) {
                    PagamentoSequencial.registrarComposicao(avaliacao);
                }
            }
            desenharPagamentoDireto();
        }
        if (interacao.visao().podeFinalizar) iniciarFechamentoDireto();
    }

    async function escolherFormaDireta(forma) {
        if (!interacao) {
            selecionarPagamentoPDV(forma);
            return;
        }
        const escolha = interacao.escolherForma(forma);
        if (!escolha.ok) {
            showNotification('O saldo da venda já foi recebido.', 'warning');
            return;
        }
        desenharPagamentoDireto({ limparValor: true });
    }

    // Débito/crédito/PIX ficam sempre clicáveis; com TEF off o fechamento pede confirmação operacional.
    $('#modalPagamentoPDV .btn-forma-direta')
        .prop('disabled', false)
        .removeClass('opacity-50')
        .removeAttr('title');

    $('#modalPagamentoPDV').on('click', '.btn-forma-direta', function () {
        escolherFormaDireta($(this).data('forma'));
    });
    document.getElementById('modalPagamentoPDV').addEventListener('hidden.bs.modal', function () {
        if (!window.pdvVendaPersistida) {
            PagamentoSequencial.invalidarComposicao();
        }
        const valorEl = document.getElementById('modalValorDireto');
        if (!valorEl) return;
        if (valorEl._guardaFocoValor) {
            document.removeEventListener('focusin', valorEl._guardaFocoValor, true);
        }
        const instancia = bootstrap.Modal.getInstance(valorEl);
        if (instancia) instancia.dispose();
        valorEl.remove();
    });
    $('#btnFecharPagamentoDireto').on('click', function () {
        if (!interacao || !interacao.visao().podeFinalizar) {
            showNotification('Ainda há saldo restante.', 'warning');
            return;
        }
        if (documentoFiscalImpedeAceitePagamento(window.pdvDocumentoFiscalBloqueado)) {
            showNotification(
                window.pdvDocumentoFiscalBloqueado.motivo || 'A recomposição não autorizou o documento fiscal.',
                'warning'
            );
            return;
        }
        iniciarFechamentoDireto();
    });
    desenharPagamentoDireto();

    $(document).off('keydown.pagamentoPDV');

    $(document).on('keydown.pagamentoPDV', function(e) {
        const decisao = InteracaoPagamentoMisto.decidirAtalhoPagamentoPdv(e.key, {
            modalPagamentoAberto: $('#modalPagamentoPDV').hasClass('show'),
            modalValorAberto: $('#modalValorDireto').hasClass('show'),
            campoFocado: $('input:focus, textarea:focus, select:focus').length > 0
        });

        if (decisao.acao === 'digitar' && $('#modalValorDireto').hasClass('show')) {
            const campo = document.getElementById('valorParcelaDireta');
            const etapaValor = document.getElementById('etapaValorDireto');
            if (
                campo
                && etapaValor
                && !etapaValor.classList.contains('d-none')
                && document.activeElement !== campo
                && e.key.length === 1
                && !e.ctrlKey
                && !e.altKey
                && !e.metaKey
            ) {
                campo.focus();
                const inicio = typeof campo.selectionStart === 'number' ? campo.selectionStart : campo.value.length;
                const fim = typeof campo.selectionEnd === 'number' ? campo.selectionEnd : campo.value.length;
                if (typeof campo.setRangeText === 'function') {
                    campo.setRangeText(e.key, inicio, fim, 'end');
                    campo.dispatchEvent(new Event('input', { bubbles: true }));
                    e.preventDefault();
                }
            }
            return;
        }

        if (decisao.acao === 'confirmar_valor') {
            const ativo = document.activeElement;
            if (ativo && (ativo.tagName === 'BUTTON' || ativo.tagName === 'A')) return;
            const etapaTroco = document.getElementById('etapaConfirmacaoTroco');
            const etapaValor = document.getElementById('etapaValorDireto');
            if (etapaTroco && !etapaTroco.classList.contains('d-none')) {
                confirmarTrocoDireto();
            } else if (etapaValor && !etapaValor.classList.contains('d-none')) {
                confirmarValorDireto();
            }
            return;
        }

        if (decisao.acao === 'ignorar') {
            return;
        }

        e.preventDefault();
        if (decisao.acao === 'cancelar_valor') {
            const valorEl = document.getElementById('modalValorDireto');
            if (valorEl && valorEl._modalValorDireto) valorEl._modalValorDireto.hide();
            return;
        }
        if (decisao.acao === 'fechar_pagamento') {
            if (document.activeElement) document.activeElement.blur();
            $('#modalPagamentoPDV').modal('hide');
            return;
        }
        if (decisao.forma === 'misto') abrirPagamentoMisto();
        else if (decisao.forma === 'prazo') selecionarPagamentoPDV('prazo');
        else escolherFormaDireta(decisao.forma);
    });
}

function selecionarPagamentoPDV(forma) {
    if (
        forma === 'prazo'
        && typeof PagamentoSequencial !== 'undefined'
        && PagamentoSequencial.snapshot().length > 0
    ) {
        showNotification('Conclua as parcelas já informadas antes do prazo.', 'warning');
        return;
    }
    $(document).off('keydown.pagamentoPDV');

    pagamentosMistos = [];
    if (typeof PagamentoSequencial !== 'undefined') PagamentoSequencial.reset();
    formaPagamentoSelecionadaPDV = forma;

    const modalEl = document.getElementById('modalPagamentoPDV');
    const modal = bootstrap.Modal.getInstance(modalEl);

    if (document.activeElement) {
        document.activeElement.blur();
    }

    if (modal) {
        modal.hide();
    }

    if (forma === 'dinheiro') {
        const totalDireto = obterTotalVendaPDV();
        solicitarAvaliacaoComposicaoPagamento(totalDireto, [{
            forma_pagamento: 'dinheiro',
            valor: totalDireto,
            status_autorizacao: 'informada'
        }]).then((avaliacao) => {
            const bloqueio = registrarBloqueioDocumentoFiscal(avaliacao);
            if (documentoFiscalImpedeAceitePagamento(bloqueio)) {
                showNotification(bloqueio.motivo || 'A recomposição não autorizou o documento fiscal.', 'warning');
            }
        }).catch(() => {});
        mostrarModalTroco();
    } else if (forma === 'pix') {
        setTimeout(async () => {
            const tefOn = await obterTefHabilitadoConfig();
            if (tefOn) {
                mostrarModalDecisaoFiscal();
                return;
            }

            const ativo = await pixAutomaticoHabilitado();
            if (ativo) {
                iniciarPixAutomaticoPDV(null, {
                    onPago: () => setTimeout(() => mostrarModalDecisaoFiscal(), 300),
                    onCancel: () => setTimeout(() => mostrarModalDecisaoFiscal(), 300)
                });
            } else {
                mostrarModalDecisaoFiscal();
            }
        }, 300);
    } else if (forma === 'prazo') {
        mostrarModalClientePrazo();
    } else {
        setTimeout(() => {
            mostrarModalDecisaoFiscal();
        }, 300);
    }
}

let intervaloConsultaPixPDV = null;
let retomadaAposPixDireto = null;
let pixAutomaticoAtivoCache = null;
/** Evidência PIX própria da venda atual (fluxo simples, sem sequencial). */
let pixConfirmadoPdvAtual = null;

async function pixAutomaticoHabilitado() {
    if (pixAutomaticoAtivoCache !== null) {
        return pixAutomaticoAtivoCache;
    }

    try {
        const resp = await fetch(`${API_URL}/pix/config`, {
            headers: {
                'Authorization': `Bearer ${localStorage.getItem('token')}`
            }
        });
        const data = await resp.json();
        pixAutomaticoAtivoCache = !!(data.success && data.config?.ativo);
        return pixAutomaticoAtivoCache;
    } catch (err) {
        console.error('Erro ao verificar Pix automático:', err);
        pixAutomaticoAtivoCache = false;
        return false;
    }
}

function obterEmpresaIdPdvAtual() {
    if (window.CdsEmpresaContexto && typeof CdsEmpresaContexto.lerEmpresaId === 'function') {
        const id = Number(CdsEmpresaContexto.lerEmpresaId());
        if (id > 0) return id;
    }
    if (pdvModeloEmpresaSnapshot && pdvModeloEmpresaSnapshot.pdv_empresa_id) {
        return Number(pdvModeloEmpresaSnapshot.pdv_empresa_id);
    }
    return null;
}

/**
 * Identificação permanente da empresa da venda no cabeçalho do PDV.
 * Fonte: empresa efetivamente enviada/validada pelo backend
 * (pdvEmpresaVendaManualId → seleção validada via /empresas/contexto;
 * fallback: contexto oficial CdsEmpresaContexto / snapshot UNICA).
 */
function obterEmpresaEfetivaPdvVenda() {
    const manual = pdvEmpresaVendaManualId != null ? Number(pdvEmpresaVendaManualId) : null;
    if (Number.isInteger(manual) && manual > 0) return manual;
    const ctx = obterEmpresaIdPdvAtual();
    return Number.isInteger(ctx) && ctx > 0 ? ctx : null;
}

function empresaPdvVendaObj(id) {
    const alvo = Number(id);
    const lista = Array.isArray(pdvEmpresasAutorizadas) ? pdvEmpresasAutorizadas : [];
    const achada = lista.find((e) => Number(e && e.id) === alvo);
    if (achada) return achada;
    if (window.CdsEmpresaContexto && typeof CdsEmpresaContexto.lerEmpresa === 'function') {
        const atual = CdsEmpresaContexto.lerEmpresa();
        if (atual && Number(atual.id) === alvo) return atual;
    }
    return null;
}

function formatarCnpjEmpresaTopo(cnpj) {
    const d = String(cnpj || '').replace(/\D/g, '');
    if (d.length !== 14) return '';
    return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
}

function atualizarEmpresaPdvTopo() {
    const el = document.getElementById('empresaPdvTopo');
    if (!el) return;
    const id = obterEmpresaEfetivaPdvVenda();
    if (!id) {
        el.textContent = 'EMPRESA NÃO SELECIONADA';
        el.classList.add('empresa-topo-pdv--vazia');
        el.removeAttribute('title');
        return;
    }
    const emp = empresaPdvVendaObj(id);
    const nome = emp ? String(emp.nome_fantasia || emp.razao_social || '').trim() : '';
    const cnpj = formatarCnpjEmpresaTopo(emp && emp.cnpj);
    el.classList.remove('empresa-topo-pdv--vazia');
    if (cnpj) {
        el.innerHTML = `CNPJ: ${cnpj}` + (nome ? ` <small>${nome}</small>` : '');
        el.title = `Empresa da venda #${id}` + (nome ? ` — ${nome}` : '');
    } else if (nome) {
        el.textContent = `EMPRESA: ${nome}`;
        el.title = `Empresa da venda #${id}`;
    } else {
        el.textContent = `EMPRESA: #${id}`;
        el.title = `Empresa da venda #${id}`;
    }
}

async function iniciarPixAutomaticoPDV(valorPix, opcoes = {}) {
    const ativo = await pixAutomaticoHabilitado();

    if (!ativo) {
        if (typeof opcoes.onCancel === 'function') {
            opcoes.onCancel();
        } else {
            setTimeout(() => mostrarModalDecisaoFiscal(), 300);
        }
        return;
    }

    const totalVenda = valorPix != null && Number(valorPix) > 0
        ? Math.round(Number(valorPix) * 100) / 100
        : obterTotalVendaPDV();

    if (totalVenda <= 0) {
        showNotification('O valor do Pix deve ser maior que zero.', 'warning');
        return;
    }

    const parcelaAlvo = opcoes.parcela
        || (typeof PagamentoSequencial !== 'undefined'
            && PagamentoSequencial.snapshot().find((p) => {
                const f = String(p.forma_pagamento || '').toLowerCase();
                return (f === 'pix' || f === 'pix_tef')
                    && !p.pix_confirmado
                    && Math.abs(Number(p.valor) - totalVenda) <= 0.009;
            }));

    try {
        showNotification('Gerando cobrança Pix...', 'info');

        const headers = {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${localStorage.getItem('token')}`
        };
        if (window.CdsEmpresaContexto && typeof CdsEmpresaContexto.headersJson === 'function') {
            Object.assign(headers, CdsEmpresaContexto.headersJson());
        }

        const sessao = (parcelaAlvo && parcelaAlvo.sessao_pagamento)
            || (typeof PagamentoSequencial !== 'undefined' && PagamentoSequencial.sessaoPagamento
                ? PagamentoSequencial.sessaoPagamento()
                : null);
        const parcelaLocalId = parcelaAlvo ? parcelaAlvo.local_id : null;
        const chaveParcela = parcelaAlvo && parcelaAlvo.chave_parcela
            ? parcelaAlvo.chave_parcela
            : (sessao && parcelaLocalId
                ? `${sessao}:${parcelaLocalId}:${Number(totalVenda).toFixed(2)}`
                : null);

        const resp = await fetch(`${API_URL}/pix/criar-cobranca`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
                valor: totalVenda,
                descricao: opcoes.modoMisto ? 'Venda PDV - Pagamento misto' : 'Venda PDV',
                empresa_id: obterEmpresaIdPdvAtual(),
                parcela_local_id: parcelaLocalId,
                sessao_pagamento: sessao,
                chave_parcela: chaveParcela
            })
        });

        const data = await resp.json();

        if (!resp.ok || !data.success) {
            throw new Error(data.error || 'Erro ao gerar Pix.');
        }

        const vinculo = {
            ...opcoes,
            parcelaLocalId,
            valor: totalVenda,
            sessaoPagamento: sessao,
            chaveParcela
        };
        mostrarModalAguardandoPixPDV(data.cobranca, totalVenda, vinculo);
        consultarPixAteConfirmarPDV(data.cobranca.txid, vinculo);

    } catch (err) {
        console.error('Erro Pix automático:', err);
        showNotification(err.message || 'Erro ao gerar Pix.', 'danger');
    }
}

function mostrarModalAguardandoPixPDV(cobranca, totalVenda, opcoes = {}) {
    const qrImg = cobranca.qrCodeBase64
        ? `<img src="data:image/png;base64,${cobranca.qrCodeBase64}" alt="QR Code Pix" style="width:320px;height:320px;max-width:100%;display:block;">`
        : `<div class="alert alert-warning py-2 mb-0 small">QR Code não retornado. Use o Pix Copia e Cola.</div>`;

    $('#modal-container').html(`
        <div class="modal fade" id="modalPixAutomaticoPDV" tabindex="-1" data-bs-backdrop="static">
            <div class="modal-dialog modal-dialog-centered" style="max-width:380px;">
                <div class="modal-content border-0 shadow" style="border-radius:12px;overflow:hidden;">
                    <div class="modal-header text-white py-2 px-3" style="background:#0f766e;">
                        <div>
                            <h6 class="modal-title mb-0 fw-bold">Pagamento Pix Automático</h6>
                            <small class="opacity-75" style="font-size:0.75rem;">Aguardando confirmação bancária</small>
                        </div>
                    </div>

                    <div class="modal-body p-3 text-center">
                        <small class="text-muted">${opcoes.modoMisto ? 'Valor restante em Pix' : 'Total da venda'}</small>
                        <div class="mb-2" style="color:#0f766e;font-weight:700;font-size:1.5rem;">
                            R$ ${Number(totalVenda).toFixed(2).replace('.', ',')}
                        </div>
                        ${opcoes.modoMisto ? '<p class="text-muted small mb-2">Dinheiro já informado. Pague o restante via Pix.</p>' : ''}

                        <div class="bg-white border rounded p-1 d-inline-block mb-2">
                            ${qrImg}
                        </div>

                        <div class="alert alert-info py-1 px-2 mb-2 small">
                            <strong>Status:</strong>
                            <span id="statusPixPDV">Aguardando pagamento...</span>
                        </div>

                        <label class="form-label fw-bold small mb-1">Pix Copia e Cola</label>
                        <textarea id="pixCopiaColaPDV" class="form-control form-control-sm" rows="2" readonly style="font-size:0.7rem;">${cobranca.copiaCola || ''}</textarea>

                        <div class="d-grid gap-1 mt-2">
                            <button class="btn btn-outline-primary btn-sm" onclick="copiarPixCopiaColaPDV()">
                                Copiar Pix Copia e Cola
                            </button>
                            <button class="btn btn-outline-danger btn-sm" onclick="cancelarAguardandoPixPDV()">
                                Cancelar
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `);

    const modal = new bootstrap.Modal(document.getElementById('modalPixAutomaticoPDV'));
    modal.show();
}

function consultarPixAteConfirmarPDV(txid, opcoes = {}) {
    if (intervaloConsultaPixPDV) {
        clearInterval(intervaloConsultaPixPDV);
    }

    intervaloConsultaPixPDV = setInterval(async () => {
        try {
            const resp = await fetch(`${API_URL}/pix/status/${encodeURIComponent(txid)}`, {
                headers: {
                    'Authorization': `Bearer ${localStorage.getItem('token')}`
                }
            });
            const data = await resp.json();

            if (!resp.ok || !data.success) {
                throw new Error(data.error || 'Erro ao consultar Pix.');
            }

            const status = data.status.status;

            $('#statusPixPDV').text(status);

            if (status === 'PAGO') {
                clearInterval(intervaloConsultaPixPDV);
                intervaloConsultaPixPDV = null;

                $('#statusPixPDV').text('Pix confirmado!');

                const txidPago = data.status.txid || txid;
                if (typeof PagamentoSequencial !== 'undefined' && opcoes.parcelaLocalId) {
                    const confirmacaoParcela = PagamentoSequencial.confirmarParcelaPix({
                        localId: opcoes.parcelaLocalId,
                        txid: txidPago,
                        valor: opcoes.valor
                    });
                    if (!confirmacaoParcela.ok) {
                        showNotification(
                            'PIX pago na integração, mas não foi possível vincular à parcela. A venda não foi concluída.',
                            'danger'
                        );
                        if (typeof opcoes.onCancel === 'function') opcoes.onCancel();
                        return;
                    }
                } else {
                    pixConfirmadoPdvAtual = {
                        txid: txidPago,
                        valor: Number(opcoes.valor || 0),
                        pix_confirmado: true,
                        confirmacao_efetiva: true
                    };
                }

                setTimeout(() => {
                    const modalEl = document.getElementById('modalPixAutomaticoPDV');
                    const modal = bootstrap.Modal.getInstance(modalEl);

                    if (modal) modal.hide();

                    if (typeof opcoes.onPago === 'function') {
                        opcoes.onPago();
                    } else {
                        formaPagamentoSelecionadaPDV = 'pix';
                        setTimeout(() => {
                            mostrarModalDecisaoFiscal();
                        }, 300);
                    }
                }, 800);
            }

            if (['EXPIRADO', 'CANCELADO', 'ERRO'].includes(status)) {
                clearInterval(intervaloConsultaPixPDV);
                intervaloConsultaPixPDV = null;
                showNotification(`Pix ${status}. Gere uma nova cobrança.`, 'danger');
                if (typeof opcoes.onCancel === 'function') opcoes.onCancel();
            }

        } catch (err) {
            console.error('Erro ao consultar Pix:', err);
        }
    }, 3000);
}

function copiarPixCopiaColaPDV() {
    const texto = $('#pixCopiaColaPDV').val();

    navigator.clipboard.writeText(texto)
        .then(() => showNotification('Pix Copia e Cola copiado.', 'success'))
        .catch(() => {
            $('#pixCopiaColaPDV').select();
            document.execCommand('copy');
            showNotification('Pix Copia e Cola copiado.', 'success');
        });
}

function cancelarAguardandoPixPDV() {
    if (intervaloConsultaPixPDV) {
        clearInterval(intervaloConsultaPixPDV);
        intervaloConsultaPixPDV = null;
    }

    const modalEl = document.getElementById('modalPixAutomaticoPDV');
    const modal = bootstrap.Modal.getInstance(modalEl);

    if (modal) {
        modal.hide();
    }

    showNotification('Pagamento Pix cancelado no PDV.', 'warning');
    if (typeof retomadaAposPixDireto === 'function') {
        const retomar = retomadaAposPixDireto;
        retomadaAposPixDireto = null;
        retomar();
    }
}

function mostrarModalClientePrazo() {
    const totalVenda = obterTotalVendaPDV();

    const hoje = new Date();
    const primeiroVencimento = new Date(hoje.getFullYear(), hoje.getMonth() + 1, hoje.getDate());

    $('#modal-container').html(`
        <div class="modal fade" id="clientePrazoModal" tabindex="-1">
            <div class="modal-dialog modal-dialog-centered">
                <div class="modal-content border-0 shadow-lg" style="border-radius: 18px; overflow: hidden;">
                    <div class="modal-header bg-primary text-white">
                        <h5 class="modal-title">Pagamento a Prazo</h5>
                        <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal"></button>
                    </div>

                    <div class="modal-body p-4">
                        <div class="text-center mb-4">
                            <h4 class="mb-2">Total da Venda</h4>
                            <h2 style="color: #0d6efd; font-weight: 700;">
                                R$ ${totalVenda.toFixed(2).replace('.', ',')}
                            </h2>
                        </div>

                        <div class="mb-3">
                            <label for="cliente-prazo-busca" class="form-label fw-bold">Cliente *</label>
                            <input type="text" class="form-control form-control-lg" id="cliente-prazo-busca" placeholder="Digite o nome do cliente">
                            <input type="hidden" id="cliente-prazo-id">
                            <div id="cliente-prazo-sugestoes" class="list-group position-absolute w-100" style="z-index: 9999; display:none; max-height: 200px; overflow-y: auto;"></div>
                        </div>

                        <div class="mb-3">
                            <label for="parcelas-prazo" class="form-label fw-bold">Quantidade de Parcelas *</label>
                            <input type="number" min="1" max="24" class="form-control form-control-lg" id="parcelas-prazo" value="1">
                        </div>

                        <div class="mb-3">
                            <label for="primeiro-vencimento-prazo" class="form-label fw-bold">Primeiro Vencimento *</label>
                            <input type="date" class="form-control form-control-lg" id="primeiro-vencimento-prazo" value="${primeiroVencimento.toISOString().split('T')[0]}">
                        </div>

                        <div class="d-grid gap-2 mt-4">
                            <button class="btn btn-primary btn-lg" onclick="confirmarPagamentoPrazo()">
                                Confirmar
                            </button>
                            <button class="btn btn-secondary" data-bs-dismiss="modal">
                                Cancelar
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `);

    const modal = new bootstrap.Modal(document.getElementById('clientePrazoModal'));
    modal.show();

    // Focar no input de cliente
    setTimeout(() => {
        $('#cliente-prazo-busca').focus();
    }, 500);

    // Busca de cliente
    $('#cliente-prazo-busca').off('input').on('input', function() {
        const termo = normalizarTexto($(this).val()).trim();
        if (termo.length < 2) {
            $('#cliente-prazo-sugestoes').empty().hide();
            $('#cliente-prazo-id').val('');
            return;
        }

        $.ajax({
            url: `${API_URL}/clientes`,
            method: 'GET',
            success: function(clientes) {
                const filtrados = (clientes || []).filter(c =>
                    normalizarTexto(c.nome).includes(termo) ||
                    String(c.cpf_cnpj || '').replace(/\D/g, '').includes(termo.replace(/\D/g, ''))
                );

                if (filtrados.length === 0) {
                    $('#cliente-prazo-sugestoes').html('<div class="list-group-item">Nenhum cliente encontrado</div>').show();
                    return;
                }

                $('#cliente-prazo-sugestoes').html(
                    filtrados.map(c => `
                        <button type="button" class="list-group-item list-group-item-action" data-id="${c.id}" data-nome="${escapeHtml(c.nome || '')}">
                            ${escapeHtml(c.nome || '')}${c.cpf_cnpj ? ' - ' + formatarCpfCnpj(c.cpf_cnpj) : ''}
                        </button>
                    `).join('')
                ).show();
            },
            error: function() {
                $('#cliente-prazo-sugestoes').empty().hide();
            }
        });
    });

    // Selecionar cliente da sugestão
    $(document).off('click.sugestaoCliente').on('click.sugestaoCliente', '#cliente-prazo-sugestoes button', function() {
        $('#cliente-prazo-id').val($(this).data('id'));
        $('#cliente-prazo-busca').val($(this).data('nome'));
        $('#cliente-prazo-sugestoes').empty().hide();
    });
}

function confirmarPagamentoPrazo() {
    const clienteId = parseInt($('#cliente-prazo-id').val(), 10);
    const parcelas = parseInt($('#parcelas-prazo').val(), 10) || 1;
    const primeiroVencimento = $('#primeiro-vencimento-prazo').val();

    if (!clienteId) {
        showNotification('Selecione o cliente da venda a prazo.', 'danger');
        return;
    }
    if (parcelas < 1) {
        showNotification('Quantidade de parcelas inválida.', 'danger');
        return;
    }
    if (!primeiroVencimento) {
        showNotification('Informe o primeiro vencimento.', 'danger');
        return;
    }

    vendaPrazoInfo = {
        cliente_id: clienteId,
        parcelas,
        primeiro_vencimento: primeiroVencimento,
        cliente_nome: $('#cliente-prazo-busca').val().trim()
    };

    // Fechar modal
    const modalEl = document.getElementById('clientePrazoModal');
    const modal = bootstrap.Modal.getInstance(modalEl);
    if (modal) {
        modal.hide();
    }

    // Continuar fluxo fiscal / não fiscal
    setTimeout(() => {
        mostrarModalDecisaoFiscal();
    }, 300);
}

function mostrarModalTroco() {
    const totalVenda = obterTotalVendaPDV();
    const saldoRestante = obterSaldoRestantePdv(totalVenda);

    $('#modal-container').html(`
        <div class="modal fade" id="trocoModal" tabindex="-1">
            <div class="modal-dialog modal-dialog-centered">
                <div class="modal-content border-0 shadow-lg" style="border-radius: 18px; overflow: hidden;">
                    <div class="modal-header bg-success text-white">
                        <h5 class="modal-title">Pagamento em Dinheiro</h5>
                        <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal"></button>
                    </div>

                    <div class="modal-body p-4">
                        <div class="text-center mb-4">
                            <h4 class="mb-2">Total da Venda</h4>
                            <h2 style="color: #16a34a; font-weight: 700;">
                                R$ ${totalVenda.toFixed(2).replace('.', ',')}
                            </h2>
                        </div>

                        <div class="mb-3">
                            <label for="valorRecebido" class="form-label fw-bold">Valor Recebido</label>
                            <input type="number" step="0.01" class="form-control form-control-lg" id="valorRecebido" placeholder="Digite o valor recebido">
                        </div>

                        <div class="p-3 bg-light rounded border">
                            <div class="d-flex justify-content-between align-items-center">
                                <span class="fw-bold">Troco:</span>
                                <span id="trocoCalculado" style="font-size: 1.5rem; color: #16a34a; font-weight: 700;">R$ 0,00</span>
                            </div>
                        </div>

                        <div class="d-grid gap-2 mt-4">
                            <button class="btn btn-success btn-lg" onclick="confirmarTroco()">
                                Confirmar
                            </button>
                            <button class="btn btn-secondary" data-bs-dismiss="modal">
                                Cancelar
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `);

    const modal = new bootstrap.Modal(document.getElementById('trocoModal'));
    $('#valorRecebido').val(saldoRestante > 0 ? saldoRestante.toFixed(2) : '');
    modal.show();

    // Focar no input
    setTimeout(() => {
        $('#valorRecebido').focus();
        $('#valorRecebido').select();
    }, 500);

    // Calcular troco ao digitar
    $('#valorRecebido').off('input').on('input', function() {
        const valorRecebido = Number(String($(this).val()).replace(',', '.')) || 0;
        const troco = valorRecebido - saldoRestante;
        $('#trocoCalculado').text(`R$ ${Math.max(0, troco).toFixed(2).replace('.', ',')}`);
    });

    // Confirmar com Enter
    $('#valorRecebido').off('keydown').on('keydown', function(e) {
        if (e.key === 'Enter') {
            confirmarTroco();
        }
    });
}

function confirmarTroco() {
    const totalVenda = obterTotalVendaPDV();
    const saldoRestante = obterSaldoRestantePdv(totalVenda);

    const valorRecebido = Number(String($('#valorRecebido').val()).replace(',', '.')) || 0;

    if (valorRecebido < saldoRestante - 0.009) {
        showNotification('Valor recebido deve ser maior ou igual ao saldo restante da venda.', 'warning');
        $('#valorRecebido').focus();
        return;
    }

    const modalEl = document.getElementById('trocoModal');
    const modal = bootstrap.Modal.getInstance(modalEl);

    if (document.activeElement) {
        document.activeElement.blur();
    }

    if (modal) {
        modal.hide();
    }

    setTimeout(() => {
        mostrarModalDecisaoFiscal();
    }, 300);
}

// =======================================================
// CONSULTA DE PRODUTOS NO PDV - F1
// =======================================================

function abrirConsultaProdutosPDV() {
    $('#modalConsultaProdutosPDV').remove();

    const modalHtml = `
        <div class="modal fade" id="modalConsultaProdutosPDV" tabindex="-1" aria-hidden="true">
            <div class="modal-dialog modal-xl modal-dialog-centered modal-dialog-scrollable">
                <div class="modal-content">
                    <div class="modal-header bg-primary text-white">
                        <h5 class="modal-title">
                            <i class="fas fa-search"></i> Consulta de Produtos - F1
                        </h5>
                        <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal"></button>
                    </div>

                    <div class="modal-body">
                        <div class="alert alert-info py-2 mb-3">
                            Use esta tela apenas para consultar preço/estoque. Clique em <strong>Adicionar</strong> somente se quiser mandar o produto para o carrinho.
                        </div>

                        <div class="input-group mb-3">
                            <span class="input-group-text">
                                <i class="fas fa-barcode"></i>
                            </span>
                            <input
                                type="text"
                                id="inputConsultaProdutoPDV"
                                class="form-control form-control-lg"
                                placeholder="Buscar por nome, código, código de barras ou ID..."
                                autocomplete="off"
                            >
                            <button class="btn btn-primary" type="button" onclick="buscarProdutosConsultaPDV()">
                                Buscar
                            </button>
                        </div>

                        <div id="resultadoConsultaProdutosPDV">
                            <div class="text-muted text-center py-4">
                                Digite o nome, código ou ID do produto para consultar.
                            </div>
                        </div>
                    </div>

                    <div class="modal-footer">
                        <small class="text-muted me-auto">
                            ESC fecha a consulta. Enter busca o produto.
                        </small>
                        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">
                            Voltar ao PDV
                        </button>
                    </div>
                </div>
            </div>
        </div>
    `;

    $('body').append(modalHtml);

    const modalEl = document.getElementById('modalConsultaProdutosPDV');
    const modal = new bootstrap.Modal(modalEl);

    modal.show();

    modalEl.addEventListener('shown.bs.modal', function () {
        $('#inputConsultaProdutoPDV').trigger('focus');
        carregarCategoriasConsultaPDV();
    });

    $('#inputConsultaProdutoPDV').off('keydown').on('keydown', function (e) {
        if (e.key === 'Enter') {
            buscarProdutosConsultaPDV();
        }
    });

    modalEl.addEventListener('hidden.bs.modal', function () {
        $('#modalConsultaProdutosPDV').remove();
        focarCampoCodigo({ limpar: true });
    });
}

function carregarCategoriasConsultaPDV() {
    $('#resultadoConsultaProdutosPDV').html(`
        <div class="text-center py-4">
            <div class="spinner-border text-primary"></div>
            <div class="mt-2">Carregando categorias...</div>
        </div>
    `);

    $.ajax({
        url: `${API_URL}/categorias?tipo=produto`,
        method: 'GET',
        success: function(categorias) {
            if (!categorias || categorias.length === 0) {
                $('#resultadoConsultaProdutosPDV').html(`
                    <div class="alert alert-warning">
                        Nenhuma categoria encontrada.
                    </div>
                `);
                return;
            }

            const html = categorias.map(cat => `
                <div class="card mb-2 categoria-card" data-categoria-id="${cat.id}">
                    <div class="card-header bg-light d-flex justify-content-between align-items-center" style="cursor: pointer;" onclick="toggleProdutosCategoria(${cat.id})">
                        <strong><i class="fas fa-folder me-2"></i>${escapeHtml(cat.nome)}</strong>
                        <i class="fas fa-chevron-down" id="chevron-${cat.id}"></i>
                    </div>
                    <div class="card-body p-0" id="produtos-categoria-${cat.id}" style="display: none;">
                        <div class="text-center py-3">
                            <div class="spinner-border spinner-border-sm text-primary"></div>
                        </div>
                    </div>
                </div>
            `).join('');

            $('#resultadoConsultaProdutosPDV').html(`
                <div class="alert alert-info py-2 mb-3">
                    <i class="fas fa-info-circle me-2"></i>
                    Clique em uma categoria para ver os produtos. Use a busca acima para pesquisar em todos os produtos.
                </div>
                ${html}
            `);
        },
        error: function() {
            $('#resultadoConsultaProdutosPDV').html(`
                <div class="alert alert-danger">
                    Erro ao carregar categorias.
                </div>
            `);
        }
    });
}

function toggleProdutosCategoria(categoriaId) {
    const container = $(`#produtos-categoria-${categoriaId}`);
    const chevron = $(`#chevron-${categoriaId}`);

    if (container.is(':visible')) {
        container.slideUp();
        chevron.removeClass('fa-chevron-up').addClass('fa-chevron-down');
    } else {
        // Se ainda não carregou os produtos, carregar
        if (container.find('.spinner-border').length > 0) {
            $.ajax({
                url: `${API_URL}/produtos?somente_vendaveis=1`,
                method: 'GET',
                data: { categoria_id: categoriaId },
                success: function(produtos) {
                    if (!produtos || produtos.length === 0) {
                        container.html(`
                            <div class="p-3 text-muted">
                                Nenhum produto nesta categoria.
                            </div>
                        `);
                    } else {
                        const produtosHtml = produtos.map(p => `
                            <div class="p-2 border-bottom produto-item" data-produto-id="${p.id}">
                                <div class="d-flex justify-content-between align-items-center">
                                    <div>
                                        <strong>${escapeHtml(p.nome)}</strong>
                                        <small class="text-muted d-block">${p.codigo_barras || p.codigo || ''}</small>
                                    </div>
                                    <div class="text-end">
                                        <div class="fw-bold text-primary">${formatCurrency(p.preco_venda)}</div>
                                        <small class="text-muted">${pdvRotuloEstoque(p)}</small>
                                    </div>
                                </div>
                                <button class="btn btn-sm btn-primary mt-2 w-100" onclick="adicionarProdutoConsultaPDV(${p.id})">
                                    <i class="fas fa-plus"></i> Adicionar
                                </button>
                            </div>
                        `).join('');

                        container.html(produtosHtml);
                    }
                },
                error: function() {
                    container.html(`
                        <div class="p-3 text-danger">
                            Erro ao carregar produtos.
                        </div>
                    `);
                }
            });
        }

        container.slideDown();
        chevron.removeClass('fa-chevron-down').addClass('fa-chevron-up');
    }
}

function adicionarProdutoConsultaPDV(produtoId) {
    const produto = produtosDisponiveis.find(p => Number(p.id) === Number(produtoId));
    if (!produto) {
        showNotification('Produto não encontrado na lista do PDV. Atualize o PDV e tente novamente.', 'danger');
        return;
    }

    const qtdTeste = produtoPermiteEscolhaVendaUnidade(produto)
        ? obterQuantidadeEstoqueParaVenda(produto, 1, TIPO_VENDA_UNIDADE)
        : 1;
    const validacaoMinima = pdvValidarEstoqueVenda(produto, qtdTeste > 0 ? qtdTeste : 1);
    if (!validacaoMinima.sucesso) {
        showNotification(validacaoMinima.mensagem, 'warning');
        return;
    }

    buscarPromocaoAtivaProduto(produto.id).then(promocao => {
        iniciarFluxoAdicionarProdutoPdv(produto, promocao);
    });
}

function buscarProdutosConsultaPDV() {
    const termo = $('#inputConsultaProdutoPDV').val().trim();

    if (!termo) {
        carregarCategoriasConsultaPDV();
        return;
    }

    $('#resultadoConsultaProdutosPDV').html(`
        <div class="text-center py-4">
            <div class="spinner-border text-primary"></div>
            <div class="mt-2">Buscando produtos...</div>
        </div>
    `);

    $.ajax({
        url: `${API_URL}/produtos/consulta-pdv/buscar?q=${encodeURIComponent(termo)}&modo_fiscal=${typeof modoFiscalQueryParam === 'function' ? modoFiscalQueryParam() : '0'}`,
        method: 'GET',
        cache: false,
        success: function (produtos) {
            renderizarProdutosConsultaPDV(produtos || []);
        },
        error: function (xhr) {
            console.error('Erro na consulta de produtos:', xhr.responseJSON || xhr.responseText || xhr);

            const msg = xhr.responseJSON?.error || 'Erro ao consultar produtos.';

            $('#resultadoConsultaProdutosPDV').html(`
                <div class="alert alert-danger">
                    ${msg}
                </div>
            `);
        }
    });
}

function renderizarProdutosConsultaPDV(produtos) {
    if (!produtos.length) {
        $('#resultadoConsultaProdutosPDV').html(`
            <div class="alert alert-warning">
                Nenhum produto encontrado.
            </div>
        `);
        return;
    }

    const linhas = produtos.map(p => {
        const estoqueRaw = pdvEstoqueDisponivel(p);
        const estoque = estoqueRaw == null ? 0 : Number(estoqueRaw);
        const preco = Number(p.preco_venda || 0);
        const precoCompra = Number(p.preco_compra || 0);
        const estoqueBaixo = estoqueRaw != null && estoque <= Number(p.estoque_minimo || 0);
        const semEstoque = !pdvValidarEstoqueVenda(p, 1).sucesso;
        const temPromocao = p.tem_promocao === 1 || p.tem_promocao === true;
        const precoPromocional = Number(p.preco_promocional || 0);
        const descontoPercentual = Number(p.desconto_percentual || 0);
        
        const precoExibido = temPromocao && precoPromocional > 0 ? precoPromocional : preco;
        const marcaPromocao = temPromocao ? `<span class="badge bg-danger ms-2"><i class="fas fa-tag"></i> -${descontoPercentual}%</span>` : '';
        const linhaDescontoPreco = temPromocao && precoPromocional > 0 
            ? `<del class="text-muted small">${formatCurrency(preco)}</del> ${formatCurrency(precoPromocional)}`
            : formatCurrency(preco);

        return `
            <tr ${temPromocao ? 'class="table-warning"' : ''}>
                <td>${p.id}</td>
                <td>
                    <strong>${escapeHtml(p.nome)}</strong>${marcaPromocao}<br>
                    <small class="text-muted">
                        Código: ${escapeHtml(p.codigo || '-')} |
                        Barras: ${escapeHtml(p.codigo_barras || '-')}
                    </small>
                </td>
                <td>${escapeHtml(p.unidade || 'UN')}</td>
                <td>${formatCurrency(precoCompra)}</td>
                <td class="fw-bold ${temPromocao ? 'text-danger' : 'text-success'}">${linhaDescontoPreco}</td>
                <td>${formatarVendaUnidadeConsulta(p)}</td>
                <td>${formatarPrecoUnidadeConsulta(p)}</td>
                <td>
                    <span class="badge ${semEstoque ? 'bg-danger' : estoqueBaixo ? 'bg-warning text-dark' : 'bg-success'}"
                          title="${escapeHtml(pdvRotuloEstoque(p))}">
                        ${estoqueRaw == null ? 'ficha' : estoque}
                    </span>
                </td>
                <td class="text-end">
                    <button
                        type="button"
                        class="btn btn-sm btn-success"
                        ${semEstoque ? 'disabled' : ''}
                        onclick="adicionarProdutoConsultaPDV(${p.id})"
                    >
                        <i class="fas fa-cart-plus"></i> Adicionar
                    </button>
                </td>
            </tr>
        `;
    }).join('');

    $('#resultadoConsultaProdutosPDV').html(`
        <div class="table-responsive">
            <table class="table table-sm table-hover align-middle">
                <thead class="table-light">
                    <tr>
                        <th>ID</th>
                        <th>Produto</th>
                        <th>Un.</th>
                        <th>Preço Compra</th>
                        <th>Preço Venda</th>
                        <th>Venda Unidade</th>
                        <th>Preço Unidade</th>
                        <th>Estoque</th>
                        <th class="text-end">Ação</th>
                    </tr>
                </thead>
                <tbody>
                    ${linhas}
                </tbody>
            </table>
        </div>
    `);
}

function atualizarDataHoraPdv() {
  const el = document.getElementById("dataHoraPdv");
  if (!el) return;

  const agora = new Date();
  el.textContent = agora.toLocaleString("pt-BR");
}

// Função para abrir fechamento de caixa
function abrirFechamentoCaixa() {
    if (typeof loadPage === 'function') {
        // Fecha o menu lateral se estiver aberto
        if (typeof fecharMenuPdv === 'function') {
            fecharMenuPdv();
        } else {
            document.body.classList.remove('menu-open');
        }
        // Sai do modo fullscreen do PDV antes de navegar
        if (typeof desativarPdvFullscreen === 'function') {
            desativarPdvFullscreen();
        }
        // Remove a classe do body
        document.body.classList.remove('pdv-mode');
        // Carrega a página de caixa
        loadPage('caixa');
        // Atualiza o menu ativo
        $('.nav-link').removeClass('active');
        $('.nav-link[data-page="caixa"]').addClass('active');
    } else {
        showNotification('Erro ao navegar para fechamento de caixa.', 'danger');
    }
}

document.addEventListener("DOMContentLoaded", () => {
    if (!document.getElementById('statusCaixaPdv')) {
        return;
    }

    const busca = document.getElementById("buscaProdutoPdv");
    if (busca) {
        busca.focus();
    }

    if (typeof aplicarModoFiscalPdv === 'function') {
        aplicarModoFiscalPdv();
    }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "F2") {
    e.preventDefault();
    document.getElementById("buscaProdutoPdv")?.focus();
  }

  if (e.key === "F7") {
    e.preventDefault();
    abrirFechamentoCaixa();
  }

  // F10: tratado no keydown do PDV (btnFinalizarVendaPdv) para evitar disparo duplo

  if (e.key === "Escape") {
    e.preventDefault();
    // Se menu estiver aberto, fecha o menu
    if (document.body.classList.contains('menu-open')) {
      fecharMenuPdv();
    } else {
      document.getElementById("btnCancelarVendaPdv")?.click();
    }
  }
});

// PDV Fullscreen Mode
function ativarPdvFullscreen() {
  document.body.classList.add('pdv-mode');
}

function desativarPdvFullscreen() {
  document.body.classList.remove('pdv-mode');
}

function abrirMenuPdv() {
  document.body.classList.add('menu-open');
}

function fecharMenuPdv() {
  document.body.classList.remove('menu-open');
}

// Event listener para botão de menu
$(document).off('click.menuPdv').on('click.menuPdv', '#btnMenuPdv', function(e) {
  e.preventDefault();
  e.stopPropagation();
  abrirMenuPdv();
});

// Fechar menu ao clicar no overlay ou em um item do menu
$(document).off('click.fecharMenu').on('click.fecharMenu', function(e) {
  if (document.body.classList.contains('menu-open')) {
    // Se clicou no overlay (fora do menu) ou em um link do menu
    const clickedSidebar = $(e.target).closest('#sidebar').length > 0;
    const clickedMenuButton = $(e.target).closest('#btnMenuPdv').length > 0;

    if (!clickedSidebar && !clickedMenuButton) {
      fecharMenuPdv();
    }

    // Se clicou em um link do menu, fecha o menu e desativa fullscreen
    if ($(e.target).closest('.nav-link').length > 0) {
      fecharMenuPdv();
      desativarPdvFullscreen();
    }
  }
});

// Ativar fullscreen quando carregar PDV
$(document).ready(function() {
  if (currentPage === 'pdv') {
    ativarPdvFullscreen();
  }
});

// Correção global para evitar aviso:
// "Blocked aria-hidden on an element because its descendant retained focus"
$(document).on('hide.bs.modal', '.modal', function () {
    if (document.activeElement && this.contains(document.activeElement)) {
        document.activeElement.blur();
    }
});

// Limpeza extra quando o modal terminar de fechar.
// Não tira o foco de um modal que ainda está aberto.
$(document).on('hidden.bs.modal', '.modal', function () {
    if (document.querySelector('.modal.show')) return;

    if (document.activeElement && this.contains(document.activeElement)) {
        document.activeElement.blur();
    }

    $('.modal-backdrop').remove();

    if ($('.modal.show').length === 0) {
        $('body').removeClass('modal-open');
        $('body').css('padding-right', '');

        // UX-03.3: devolver o teclado à barra de pesquisa do PDV
        if (typeof currentPage !== 'undefined' && currentPage === 'pdv' && $('#buscaProdutoPdv').length) {
            focarCampoCodigo({ limpar: true });
        }
    }
});

async function verResumoVendaFiscalTEF(vendaId) {
    try {
        const response = await fetch(`${API_URL}/tef/venda/${vendaId}/resumo`);
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error || 'Erro ao buscar resumo da venda.');
        }

        const texto = `
VENDA INTERNA: #${data.venda_id}
NFC-e SEFAZ: ${data.nfce_numero ? '#' + data.nfce_numero : 'Não emitida'}
STATUS NFC-e: ${data.nfce_status || 'Não informado'}
CHAVE: ${data.nfce_chave || 'Não informada'}

TEF:
Adquirente: ${data.tef_adquirente || 'Não possui TEF'}
Bandeira: ${data.tef_bandeira || '-'}
NSU: ${data.tef_nsu || '-'}
Autorização: ${data.tef_autorizacao || '-'}
        `;

        alert(texto);

    } catch (error) {
        console.error('Erro resumo venda:', error);
        showNotification(error.message || 'Erro ao buscar resumo.', 'danger');
    }
}

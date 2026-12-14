function formatarMoedaDashboard(valor) {
    return Number(valor || 0).toLocaleString('pt-BR', {
        style: 'currency',
        currency: 'BRL'
    });
}

function escapeHtmlDashboard(texto) {
    if (texto === null || texto === undefined) return '';
    return String(texto)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function labelFormaPagamentoDashboard(forma) {
    const chave = String(forma || '').toLowerCase().trim();
    const mapa = {
        dinheiro: 'Dinheiro',
        pix: 'PIX',
        cartao_credito: 'Cartão crédito',
        credito: 'Cartão crédito',
        cartao_debito: 'Cartão débito',
        debito: 'Cartão débito',
        prazo: 'A prazo',
        misto: 'Pagamento misto',
        nao_informado: 'Não informado'
    };
    return mapa[chave] || (chave ? chave.charAt(0).toUpperCase() + chave.slice(1) : 'Não informado');
}

function setDashboardText(id, valor) {
    const el = document.getElementById(id);
    if (el) el.textContent = valor;
}

function formatarDataBr(iso) {
    if (!iso) return '';
    const partes = String(iso).split('-');
    if (partes.length !== 3) return iso;
    return `${partes[2]}/${partes[1]}/${partes[0]}`;
}

function montarListaProdutosDashboard(lista, modoFiscalAtivo) {
    if (!lista || lista.length === 0) {
        return '<div class="text-muted">Nenhum dado encontrado.</div>';
    }

    return lista.map((item, index) => {
        let quantidadeHtml;
        if (modoFiscalAtivo) {
            quantidadeHtml = `<strong>${Number(item.quantidade_vendida || item.quantidade_fiscal || 0)}</strong>`;
        } else {
            quantidadeHtml = `
                <span class="text-end">
                    <strong>${Number(item.quantidade_vendida || 0)}</strong>
                    <small class="text-muted d-block">
                        F: ${Number(item.quantidade_fiscal || 0)} |
                        NF: ${Number(item.quantidade_nao_fiscal || 0)}
                    </small>
                </span>
            `;
        }

        return `
        <div class="d-flex justify-content-between border-bottom py-2">
            <span>${index + 1}. ${escapeHtmlDashboard(item.nome)}</span>
            ${quantidadeHtml}
        </div>
    `;
    }).join('');
}

function aplicarFaturamentoDashboard(id, valorPrincipal, fiscal, naoFiscal, modoFiscalAtivo) {
    const el = document.getElementById(id);
    if (!el) return;

    if (modoFiscalAtivo) {
        el.textContent = formatarMoedaDashboard(valorPrincipal);
        return;
    }

    el.innerHTML = `
        <div>${formatarMoedaDashboard(valorPrincipal)}</div>
        <small class="text-muted d-block" style="font-size:0.78rem">
            Fiscal: ${formatarMoedaDashboard(fiscal)} |
            Não fiscal: ${formatarMoedaDashboard(naoFiscal)}
        </small>
    `;
}

function montarListaEstoqueBaixo(lista) {
    if (!lista || lista.length === 0) {
        return '<div class="text-muted">Nenhum produto com estoque baixo.</div>';
    }

    return lista.map((item) => `
        <div class="d-flex justify-content-between border-bottom py-2">
            <span>${escapeHtmlDashboard(item.nome)}</span>
            <span class="text-danger">
                <strong>${typeof obterEstoqueExibicaoSimplesProduto === 'function'
                    ? obterEstoqueExibicaoSimplesProduto(item)
                    : Number(item.estoque_atual || 0)}</strong>
                <small class="text-muted">/ mín. ${Number(item.estoque_minimo || 0)} ${escapeHtmlDashboard(item.unidade || '')}</small>
            </span>
        </div>
    `).join('');
}

function montarListaFormasPagamento(lista) {
    if (!lista || lista.length === 0) {
        return '<div class="text-muted">Nenhuma venda no período.</div>';
    }

    return lista.map((item) => `
        <div class="d-flex justify-content-between border-bottom py-2">
            <span>${escapeHtmlDashboard(labelFormaPagamentoDashboard(item.forma_pagamento))}</span>
            <span class="text-end">
                <strong>${formatarMoedaDashboard(item.total)}</strong><br>
                <small class="text-muted">${Number(item.quantidade || 0)} venda(s)</small>
            </span>
        </div>
    `).join('');
}

function montarListaValidadeProdutos(lista) {
    if (!Array.isArray(lista) || lista.length === 0) {
        return '<div class="text-muted">Nenhum produto encontrado.</div>';
    }

    return lista.map(item => `
        <div class="d-flex justify-content-between border-bottom py-2">
            <div>
                <strong>${item.produto_nome || item.nome}</strong><br>
                <small>Lote: ${item.lote || '-'} | Estoque: ${item.quantidade_atual ?? 0}</small>
            </div>
            <div class="text-end">
                <strong>${formatarDataBr(item.data_validade || '-')}</strong>
                ${item.dias_para_vencer !== undefined ? `<br><small class="text-muted">${item.dias_para_vencer} dias</small>` : ''}
            </div>
        </div>
    `).join('');
}

function montarListaBackups(lista) {
    if (!lista || lista.length === 0) {
        return '<div class="text-muted">Nenhum backup encontrado.</div>';
    }

    return lista.slice(0,5).map(item => `
        <div class="d-flex justify-content-between border-bottom py-2">
            <div class="text-truncate" style="max-width:70%">${escapeHtmlDashboard(item.arquivo)}</div>
            <div class="text-end"><small class="text-muted">${formatarDataBr(item.modificado_em.slice(0,10))}</small></div>
        </div>
    `).join('');
}

function montarListaAlerts(alerts) {
    if (!alerts) return '<div class="text-muted">Sem alertas no momento.</div>';

    const parts = [];
    if (Number(alerts.delecoes_24h || 0) > 0) {
        parts.push(`<div class="mb-2">Deleções últimas 24h: <strong>${Number(alerts.delecoes_24h)}</strong></div>`);
    }

    if (alerts.usuarios_ativos_ultima_hora && alerts.usuarios_ativos_ultima_hora.length) {
        parts.push('<div class="mb-2"><strong>Usuários com alta atividade (última hora):</strong></div>');
        parts.push('<div>');
        parts.push(alerts.usuarios_ativos_ultima_hora.map(u => `<div class="d-flex justify-content-between py-1"><span>${escapeHtmlDashboard(u.usuario_nome || 'Anônimo')}</span><small>${Number(u.total)}</small></div>`).join(''));
        parts.push('</div>');
    }

    if (alerts.ultimo_backup_horas !== null) {
        parts.push(`<div class="mt-2">Horas desde último backup: <strong>${alerts.ultimo_backup_horas}</strong></div>`);
        if (alerts.backup_atrasado) {
            parts.push('<div class="text-danger">Backup atrasado: último backup tem mais de 24 horas.</div>');
        }
    }

    if (Array.isArray(alerts.persistentes) && alerts.persistentes.length) {
        parts.push('<hr>');
        parts.push('<div class="mb-1"><strong>Alertas persistentes:</strong></div>');
        parts.push(alerts.persistentes.map(a => `
            <div class="d-flex justify-content-between align-items-center py-1">
                <div>
                    <strong>${escapeHtmlDashboard(a.tipo)}</strong>
                    <div class="small text-muted">${escapeHtmlDashboard(a.descricao || '')}</div>
                </div>
                <div class="text-end">
                    <small class="text-muted">${formatarDataBr((a.criado_em||'').slice(0,10))}</small>
                    <div><button class="btn btn-sm btn-outline-success ms-2" data-alert-id="${a.id}" onclick="resolverAlerta(${a.id})">Resolver</button></div>
                </div>
            </div>
        `).join(''));
    }

    if (parts.length === 0) return '<div class="text-muted">Sem alertas no momento.</div>';
    return parts.join('');
}

async function resolverAlerta(id) {
    const apiUrl = (typeof API_URL === 'string' && API_URL.trim() !== '') ? API_URL : `${window.location.origin}/api`;
    try {
        const resp = await fetch(`${apiUrl}/alertas/${id}/resolve`, {
            method: 'PATCH',
            headers: { 'Authorization': 'Bearer ' + (localStorage.getItem('token') || '') }
        });
        if (!resp.ok) {
            const body = await resp.json().catch(() => ({}));
            throw new Error(body.error || 'Erro ao resolver alerta');
        }
        showNotification('Alerta resolvido', 'success');
        carregarDashboard();
    } catch (e) {
        console.error('Erro resolver alerta:', e);
        showNotification(e.message || 'Erro ao resolver alerta', 'danger');
    }
}

function preencherDashboard(data) {
    const periodo = data.periodo || {};
    const modoFiscalAtivo = Boolean(data.modo_fiscal_ativo);
    const labelPeriodo = document.getElementById('dashboardPeriodoLabel');
    if (labelPeriodo) {
        labelPeriodo.textContent = `Período: ${formatarDataBr(periodo.inicio)} a ${formatarDataBr(periodo.fim)}`;
    }

    setDashboardText('dashboardVendasHoje', data.vendas_hoje ?? 0);
    aplicarFaturamentoDashboard(
        'dashboardFaturamentoHoje',
        data.faturamento_hoje,
        data.faturamento_hoje_fiscal,
        data.faturamento_hoje_nao_fiscal,
        modoFiscalAtivo
    );
    setDashboardText('dashboardLucroHoje', formatarMoedaDashboard(data.lucro_estimado_hoje));
    setDashboardText('dashboardTicketHoje', formatarMoedaDashboard(data.ticket_medio_hoje));

    const eq = data.equipamentos || {};
    setDashboardText('dashboardEquipamentosQtd', eq.quantidade ?? 0);
    setDashboardText('dashboardEquipamentosOnline', eq.online ?? 0);
    setDashboardText('dashboardEquipamentosOffline', eq.offline ?? 0);
    setDashboardText('dashboardEquipamentosFila', eq.fila ?? 0);

    const sync = data.sincronizacoes || {};
    setDashboardText('dashboardSyncPendentes', sync.pendentes ?? 0);
    setDashboardText('dashboardSyncConcluidas', sync.concluidas ?? 0);
    setDashboardText('dashboardSyncErros', sync.erros ?? 0);

    aplicarFaturamentoDashboard(
        'dashboardFaturamento',
        data.faturamento,
        data.faturamento_fiscal,
        data.faturamento_nao_fiscal,
        modoFiscalAtivo
    );
    setDashboardText('dashboardVendas', data.total_vendas ?? 0);
    const legendVendas = document.querySelector('#dashboardVendas')?.closest('.cc-kpi')?.querySelector('.cc-legend');
    if (legendVendas) {
      legendVendas.textContent = modoFiscalAtivo
        ? 'Vendas fiscais no período'
        : 'Quantidade no período';
    }
    setDashboardText('dashboardTicket', formatarMoedaDashboard(data.ticket_medio));
    setDashboardText('dashboardProdutos', data.produtos_vendidos ?? 0);
    setDashboardText('dashboardLucro', formatarMoedaDashboard(data.lucro_estimado));

    const receber = data.contas_receber || {};
    const pagar = data.contas_pagar || {};
    setDashboardText('dashboardContasReceber', formatarMoedaDashboard(receber.total));
    setDashboardText('dashboardContasReceberQtd', `${receber.quantidade || 0} pendência(s)`);
    setDashboardText('dashboardContasPagar', formatarMoedaDashboard(pagar.total));
    setDashboardText('dashboardContasPagarQtd', `${pagar.quantidade || 0} pendência(s)`);

    setDashboardText('dashboardAuditoriaUltimos7', data.auditoria?.ultimos_7_dias ?? 0);

    const mais = document.getElementById('dashboardMaisVendidos');
    const menos = document.getElementById('dashboardMenosVendidos');
    const estoque = document.getElementById('dashboardEstoqueBaixo');
    const formas = document.getElementById('dashboardFormasPagamento');

    if (mais) {
        mais.innerHTML = montarListaProdutosDashboard(data.mais_vendidos || data.produtos_mais_vendidos, modoFiscalAtivo);
    }
    if (menos) {
        menos.innerHTML = montarListaProdutosDashboard(data.menos_vendidos || data.produtos_menos_vendidos, modoFiscalAtivo);
    }
    if (estoque) {
        estoque.innerHTML = montarListaEstoqueBaixo(data.estoque_baixo);
    }
    if (formas) {
        formas.innerHTML = montarListaFormasPagamento(data.vendas_por_forma_pagamento);
    }

    const proximoVencimento = document.getElementById('dashboardProdutosProximoVencimento');
    const vencidos = document.getElementById('dashboardProdutosVencidos');

    if (proximoVencimento) {
        proximoVencimento.innerHTML = montarListaValidadeProdutos(data.produtos_proximo_vencimento);
    }
    if (vencidos) {
        vencidos.innerHTML = montarListaValidadeProdutos(data.produtos_vencidos);
    }

    const backupsEl = document.getElementById('dashboardBackupsRecentes');
    if (backupsEl) backupsEl.innerHTML = montarListaBackups(data.backups?.recentes || []);

    const alertsEl = document.getElementById('dashboardAlerts');
    if (alertsEl) alertsEl.innerHTML = montarListaAlerts(data.alerts || {});

    if (typeof atualizarCommandCenter === 'function') {
        try {
            atualizarCommandCenter(data);
        } catch (err) {
            console.error('Erro ao atualizar Command Center:', err);
            mostrarErroDashboard(err.message || 'Erro ao montar o painel de status.');
        }
    }
}

function headersDashboard(extra = {}) {
    if (typeof CdsEmpresaContexto !== 'undefined' && typeof CdsEmpresaContexto.headersJson === 'function') {
        return Object.assign({}, CdsEmpresaContexto.headersJson(), extra);
    }
    const h = {
        Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
    };
    return Object.assign(h, extra);
}

function mostrarErroDashboard(mensagem) {
    const precisaEmpresaOperacional = /empresa_operacional_id|EMPRESA_SIMPLES com múltiplas|empresa operacional válida|EMPRESA_OPERACIONAL_AUSENTE/i.test(String(mensagem || ''));
    const precisaContextoEmpresa = /X-Empresa-Id|Contexto empresarial obrigatório|EMPRESA_CONTEXT/i.test(String(mensagem || ''));
    const texto = String(mensagem || 'Erro ao carregar dashboard.');
    let extra = '';
    if (precisaEmpresaOperacional) {
        extra = `<p class="small mt-2 mb-0">Abra Configurações, em Empresa escolha a <strong>empresa operacional</strong> e salve.</p>
           <p class="mb-0"><button type="button" class="btn btn-sm btn-primary" onclick="typeof loadPage==='function'&&loadPage('configuracoes-avancadas')">Abrir Configurações</button></p>`;
    } else if (precisaContextoEmpresa) {
        extra = `<p class="small mt-2 mb-0">Selecione a <strong>empresa</strong> no seletor da barra lateral e tente novamente.</p>`;
    }
    const msg = `<div class="text-danger">${escapeHtmlDashboard(texto)}${extra}</div>`;
    [
        'dashboardMaisVendidos',
        'dashboardMenosVendidos',
        'dashboardEstoqueBaixo',
        'dashboardFormasPagamento'
    ].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = msg;
    });

    // Command Center: não deixar "Carregando…" eterno após falha
    const labelPeriodo = document.getElementById('dashboardPeriodoLabel');
    if (labelPeriodo) {
        labelPeriodo.textContent = (precisaEmpresaOperacional || precisaContextoEmpresa)
            ? 'Selecione a empresa'
            : 'Não foi possível carregar o período';
    }
    if (typeof DashboardHero === 'function') {
        DashboardHero({
            tone: 'warn',
            statusLabel: (precisaEmpresaOperacional || precisaContextoEmpresa)
                ? 'Empresa pendente'
                : 'Falha ao carregar status'
        });
    } else {
        const elStatus = document.getElementById('ccHeroStatus');
        if (elStatus) {
            elStatus.dataset.tone = 'warn';
            elStatus.innerHTML = '<i class="fas fa-circle" style="font-size:0.45rem"></i> Falha ao carregar status';
        }
    }
    const alerts = document.getElementById('ccAlertsList');
    if (alerts) {
        alerts.innerHTML = `<div class="cc-alerts-empty text-danger">${escapeHtmlDashboard(texto)}</div>`;
    }
    const timeline = document.getElementById('ccTimeline');
    if (timeline) {
        timeline.innerHTML = '<div class="cc-timeline-empty">Dados indisponíveis no momento.</div>';
    }
    [
        'ccOpPdvSummary',
        'ccOpFinSummary',
        'ccOpComprasSummary',
        'ccOpFiscalSummary',
        'ccOpCentralSummary'
    ].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.textContent = 'Indisponível';
    });
}

function fetchDashboardComTimeout(url, options = {}, timeoutMs = 20000) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => {
        if (ctrl) ctrl.abort();
    }, timeoutMs);
    return fetch(url, Object.assign({}, options, ctrl ? { signal: ctrl.signal } : {}))
        .finally(() => clearTimeout(timer));
}

function dataHojeDashboard() {
    return new Date().toISOString().slice(0, 10);
}

function dataDiasAtrasDashboard(dias) {
    const data = new Date();
    data.setDate(data.getDate() - Number(dias));
    return data.toISOString().slice(0, 10);
}

function prepararFiltroDashboard() {
    const filtro = document.getElementById('dashboardFiltroRapido');
    const inicio = document.getElementById('dashboardDataInicio');
    const fim = document.getElementById('dashboardDataFim');

    if (!filtro || !inicio || !fim) return;

    const hoje = dataHojeDashboard();

    if (!filtro.value) {
        filtro.value = '7';
    }

    if (filtro.value === 'hoje') {
        inicio.value = hoje;
        fim.value = hoje;
    } else if (filtro.value === '30') {
        inicio.value = dataDiasAtrasDashboard(30);
        fim.value = hoje;
    } else if (filtro.value === '7') {
        inicio.value = dataDiasAtrasDashboard(7);
        fim.value = hoje;
    }

    const personalizado = filtro.value === 'personalizado';

    inicio.disabled = !personalizado;
    fim.disabled = !personalizado;
}

function carregarDashboardComFiltro() {
    prepararFiltroDashboard();

    const inicio = document.getElementById('dashboardDataInicio')?.value || dataDiasAtrasDashboard(7);
    const fim = document.getElementById('dashboardDataFim')?.value || dataHojeDashboard();

    return carregarDashboard(inicio, fim);
}

function modoDashboardFiscalAtivo() {
    if (typeof modoFiscalAtivoSistema === 'function') {
        return modoFiscalAtivoSistema();
    }
    return localStorage.getItem('pdv_modo_fiscal_ativo') === '1';
}

function alternarModoDashboardFiscal() {
    if (typeof alternarModoFiscalGlobal === 'function') {
        alternarModoFiscalGlobal();
        return;
    }

    const novoValor = modoDashboardFiscalAtivo() ? '0' : '1';
    localStorage.setItem('pdv_modo_fiscal_ativo', novoValor);
    localStorage.setItem('modo_dashboard_fiscal', novoValor);
    carregarDashboardComFiltro();
}

async function carregarModoDashboardFiscalPadrao(apiUrl) {
    if (localStorage.getItem('pdv_modo_fiscal_ativo') !== null) {
        localStorage.setItem(
            'modo_dashboard_fiscal',
            localStorage.getItem('pdv_modo_fiscal_ativo') === '1' ? '1' : '0'
        );
        return;
    }

    if (localStorage.getItem('modo_dashboard_fiscal') !== null) {
        localStorage.setItem(
            'pdv_modo_fiscal_ativo',
            localStorage.getItem('modo_dashboard_fiscal') === '1' ? '1' : '0'
        );
        return;
    }

    try {
        const response = await fetchDashboardComTimeout(`${apiUrl}/configuracoes/modo_dashboard_fiscal`, {
            headers: headersDashboard()
        }, 8000);

        if (response.ok) {
            const data = await response.json();
            const valor = data.valor === '1' ? '1' : '0';
            localStorage.setItem('modo_dashboard_fiscal', valor);
            localStorage.setItem('pdv_modo_fiscal_ativo', valor);
            return;
        }
    } catch (error) {
        console.error('Erro ao carregar modo_dashboard_fiscal:', error);
    }

    localStorage.setItem('modo_dashboard_fiscal', '1');
    localStorage.setItem('pdv_modo_fiscal_ativo', '1');
}

async function carregarDashboard(inicio = null, fim = null) {
    const root = document.getElementById('page-content');
    if (root) root.dataset.dashboardLoading = '1';

    try {
        const apiUrl = (typeof API_URL === 'string' && API_URL.trim() !== '')
            ? API_URL
            : `${window.location.origin}/api`;

        await carregarModoDashboardFiscalPadrao(apiUrl);

        const dataInicio = inicio || dataDiasAtrasDashboard(7);
        const dataFim = fim || dataHojeDashboard();

        const modoFiscalAtivo = modoDashboardFiscalAtivo();

        const response = await fetchDashboardComTimeout(
            `${apiUrl}/dashboard/resumo?inicio=${dataInicio}&fim=${dataFim}&modo_fiscal=${modoFiscalAtivo ? '1' : '0'}`,
            {
                headers: headersDashboard()
            },
            25000
        );

        let data = {};
        try {
            data = await response.json();
        } catch (_) {
            data = {};
        }

        if (!response.ok) {
            throw new Error(data.error || data.message || ('Erro ao carregar dashboard (' + response.status + ').'));
        }

        preencherDashboard(data);

        // Carregar dados de vencimentos usando o novo endpoint de lotes
        await carregarVencimentosDashboard(apiUrl);
        console.log('Dashboard carregado.');
    } catch (error) {
        console.error('Erro dashboard:', error);
        const msg = (error && error.name === 'AbortError')
            ? 'Tempo esgotado ao carregar o dashboard. Verifique se o servidor está respondendo.'
            : (error.message || 'Erro ao carregar dashboard.');
        mostrarErroDashboard(msg);
    } finally {
        if (root) {
            root.dataset.dashboardLoading = '0';
            root.classList.remove('is-loading');
        }
    }
}

async function carregarVencimentosDashboard(apiUrl) {
    try {
        const response = await fetch(`${apiUrl}/produtos/vencimentos/alertas?dias=30&modo_fiscal=${modoDashboardFiscalAtivo() ? '1' : '0'}`, {
            headers: headersDashboard()
        });

        const data = await response.json();

        if (!response.ok) {
            console.error('Erro ao carregar vencimentos:', data.error);
            return;
        }

        const proximoVencimento = document.getElementById('dashboardProdutosProximoVencimento');
        const vencidos = document.getElementById('dashboardProdutosVencidos');

        if (Array.isArray(data)) {
            const proximos = data.filter(item => item.status_validade === 'proximo');
            const vencidosList = data.filter(item => item.status_validade === 'vencido');

            if (proximoVencimento) {
                proximoVencimento.innerHTML = montarListaValidadeProdutos(proximos);
            }
            if (vencidos) {
                vencidos.innerHTML = montarListaValidadeProdutos(vencidosList);
            }

            if (typeof atualizarCommandCenterVencimentos === 'function') {
                atualizarCommandCenterVencimentos(proximos, vencidosList);
            }
        }
    } catch (error) {
        console.error('Erro ao carregar vencimentos:', error);
    }
}

const DASHBOARD_COZINHA_TEMPOS_MS = 15000;

function pararPollingCozinhaTemposDashboard() {
    if (window._dashboardCozinhaTemposTimer != null) {
        clearInterval(window._dashboardCozinhaTemposTimer);
        window._dashboardCozinhaTemposTimer = null;
    }
}

async function atualizarCozinhaTemposDashboard(apiUrlBase) {
    const root = document.getElementById('page-content');
    if (!root || !document.getElementById('ccCozinhaMetricas')) return;
    if (root.dataset.dashboardLoading === '1') return;

    const apiUrl = apiUrlBase || ((typeof API_URL === 'string' && API_URL.trim() !== '')
        ? API_URL
        : `${window.location.origin}/api`);

    try {
        const response = await fetch(`${apiUrl}/dashboard/cozinha-tempos`, {
            headers: headersDashboard()
        });
        let data = {};
        try {
            data = await response.json();
        } catch (_e) {
            data = {};
        }
        if (!response.ok) return;
        if (typeof atualizarCommandCenterCozinhaTempos === 'function') {
            atualizarCommandCenterCozinhaTempos(data);
        }
    } catch (error) {
        console.error('Erro ao atualizar métricas da cozinha:', error);
    }
}

function iniciarPollingCozinhaTemposDashboard() {
    pararPollingCozinhaTemposDashboard();
    const apiUrl = (typeof API_URL === 'string' && API_URL.trim() !== '')
        ? API_URL
        : `${window.location.origin}/api`;
    // Refresh imediato + curto (schema cozinha pode subir depois do /resumo).
    atualizarCozinhaTemposDashboard(apiUrl);
    setTimeout(() => atualizarCozinhaTemposDashboard(apiUrl), 1500);
    window._dashboardCozinhaTemposTimer = setInterval(() => {
        atualizarCozinhaTemposDashboard(apiUrl);
    }, DASHBOARD_COZINHA_TEMPOS_MS);
}

function initDashboard() {
    const filtro = document.getElementById('dashboardFiltroRapido');

    if (filtro) {
        filtro.addEventListener('change', () => {
            prepararFiltroDashboard();
            if (filtro.value !== 'personalizado') {
                carregarDashboardComFiltro();
            }
        });
    }

    document.removeEventListener('keydown', window._dashboardModoFiscalF12Handler);
    window._dashboardModoFiscalF12Handler = null;

    if (window._dashboardEmpresaContextoHandler) {
        document.removeEventListener('cds-empresa-contexto-alterado', window._dashboardEmpresaContextoHandler);
    }
    window._dashboardEmpresaContextoHandler = () => {
        const root = document.getElementById('page-content');
        if (!root || !document.getElementById('ccHeroStatus')) return;
        carregarDashboardComFiltro();
    };
    document.addEventListener('cds-empresa-contexto-alterado', window._dashboardEmpresaContextoHandler);

    prepararFiltroDashboard();
    carregarDashboardComFiltro().finally(() => {
        iniciarPollingCozinhaTemposDashboard();
    });
}

window.initDashboard = initDashboard;
window.carregarDashboard = carregarDashboard;
window.carregarDashboardComFiltro = carregarDashboardComFiltro;
window.alternarModoDashboardFiscal = alternarModoDashboardFiscal;
window.pararPollingCozinhaTemposDashboard = pararPollingCozinhaTemposDashboard;
window.iniciarPollingCozinhaTemposDashboard = iniciarPollingCozinhaTemposDashboard;

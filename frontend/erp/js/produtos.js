function normalizarTexto(texto) {
    return String(texto || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .normalize('NFC')
        .toLowerCase();
}

// Função utilitária para normalizar produto com categoria e subcategoria
function normalizarProduto(produto, categorias = window.categoriasSistema || []) {
    const categoriaId = String(produto.categoria_id || produto.categoriaId || '');
    const subcategoriaId = String(produto.subcategoria_id || produto.subcategoriaId || '');
    const categoriaObj = categorias.find(c => String(c.id) === categoriaId);
    const subcategoriaObj = categoriaObj && categoriaObj.subcategorias ? categoriaObj.subcategorias.find(s => String(s.id) === subcategoriaId) : null;
    const flagFracionado = Number(produto.produto_fracionado ?? produto.vendido_por_peso ?? 0) ? 1 : 0;
    return {
        ...produto,
        produto_fracionado: flagFracionado,
        categoria: produto.categoria || produto.categoria_nome || (categoriaObj ? categoriaObj.nome : ''),
        subcategoria: produto.subcategoria || produto.subcategoria_nome || (subcategoriaObj ? subcategoriaObj.nome : '')
    };
}

function produtoUsaConversaoUnidades(produto) {
    if (!produto) return false;
    return Number(produto.produto_fracionado ?? produto.vendido_por_peso ?? 0) === 1;
}

/** @deprecated Alias legado — use produtoUsaConversaoUnidades */
function produtoEhFracionado(produto) {
    return produtoUsaConversaoUnidades(produto);
}

const UNIDADES_VENDA_CONVERSAO = new Set(['kg', 'g', 'l', 'ml', 'mt', 'm2', 'm3']);

function unidadeVendaSuportaConversao(unidade) {
    return UNIDADES_VENDA_CONVERSAO.has(String(unidade || '').toLowerCase());
}

function produtoCadastroUsaConversaoUnidades() {
    return $('#produto_fracionado').is(':checked');
}

function obterStepEstoqueProduto(unidade, usaConversao = false) {
    const unidadeNorm = String(unidade || '').toLowerCase();
    if (usaConversao || unidadeVendaSuportaConversao(unidadeNorm)) {
        return '0.001';
    }
    return '0.01';
}

function formatarCustoUnitarioCadastro(valor, usaConversao = false) {
    const numero = Number(valor || 0);
    if (!Number.isFinite(numero)) return usaConversao ? '0.0000' : '0';
    return usaConversao ? numero.toFixed(4) : String(numero);
}

function custoUnitarioVendaCadastro(valor) {
    const numero = Number(valor || 0);
    return Number.isFinite(numero) ? Math.round(numero * 10000) / 10000 : 0;
}

function resolverCustoUnitarioProdutoCadastro(produto = {}) {
    if (!produtoUsaConversaoUnidades(produto)) {
        return custoUnitarioVendaCadastro(produto.preco_compra);
    }

    const pesoTotal = Number(produto.peso_total_compra || 0);
    const valorTotal = Number(produto.valor_total_compra || 0);
    const custoLegado = Number(produto.custo_por_kg || 0);
    const precoCompra = Number(produto.preco_compra || 0);

    let unitarioReferencia = 0;
    if (pesoTotal > 0 && valorTotal > 0) {
        unitarioReferencia = custoUnitarioVendaCadastro(valorTotal / pesoTotal);
    } else if (pesoTotal > 1 && precoCompra > 0) {
        unitarioReferencia = custoUnitarioVendaCadastro(precoCompra / pesoTotal);
    }

    if (custoLegado > 0) {
        const pareceEmbalagem = precoCompra <= 0
            || (valorTotal > 0 && Math.abs(precoCompra - valorTotal) < 0.02)
            || (unitarioReferencia > 0 && precoCompra >= unitarioReferencia * 3);
        if (pareceEmbalagem && custoLegado < precoCompra) {
            return custoUnitarioVendaCadastro(custoLegado);
        }
    }

    if (unitarioReferencia > 0) {
        const pareceEmbalagem = precoCompra <= 0
            || (valorTotal > 0 && Math.abs(precoCompra - valorTotal) < 0.02)
            || precoCompra >= unitarioReferencia * 3;
        if (pareceEmbalagem) {
            return unitarioReferencia;
        }
    }

    return custoUnitarioVendaCadastro(precoCompra);
}

function parseNumeroCadastro(valor) {
    if (valor === null || valor === undefined) return 0;
    let texto = String(valor).trim();
    if (!texto) return 0;
    if (texto.includes(',') && texto.includes('.')) {
        texto = texto.replace(/\./g, '').replace(',', '.');
    } else if (texto.includes(',')) {
        texto = texto.replace(',', '.');
    }
    const numero = parseFloat(texto);
    return Number.isFinite(numero) ? numero : 0;
}

/**
 * Ponte UX 06 — referência do Motor de Conversão a partir dos campos oficiais da tela
 * (Quantidade Total do Estoque Inicial + Custo Unitário), sem o card removido.
 * @returns {{ valor: number, qtd: number, precoCompra: number }}
 */
function obterReferenciaConversaoCadastro() {
    const qtd = Number(obterSaldosIniciaisDoFormulario().estoque_total || 0);
    const precoCompra = parseNumeroCadastro($('#preco_compra').val());
    const valor = (qtd > 0 && precoCompra > 0)
        ? Number((qtd * precoCompra).toFixed(4))
        : 0;
    return { valor, qtd, precoCompra };
}

function aplicarModoConversaoUnidadesCadastro() {
    const $modal = $('#produtoModal');
    if (!$modal.length) return;

    const ativo = produtoCadastroUsaConversaoUnidades();
    const unidade = ($('#unidade').val() || '').toLowerCase();
    const stepEstoque = obterStepEstoqueProduto(unidade, ativo);

    $('#label_unidade_produto').text(ativo ? 'Unidade de Venda *' : 'Unidade Base');
    $('#label_preco_compra_produto').text(
        ativo ? 'Custo por Unidade de Venda' : 'Custo Unitário'
    );
    $('#hint_preco_compra_produto').toggleClass('d-none', !ativo);
    $('#avisoUnidadeConversaoCadastro').toggleClass(
        'd-none',
        !ativo || unidadeVendaSuportaConversao(unidade)
    );

    $('#preco_compra')
        .attr('step', ativo ? '0.0001' : '0.01')
        .prop('readonly', false)
        .removeClass('bg-light');
    $('#saldo_fiscal_inicial, #saldo_nao_fiscal_inicial, #estoque_minimo').attr('step', stepEstoque);

    if (typeof atualizarPreviewEstoqueTotalInicial === 'function') {
        atualizarPreviewEstoqueTotalInicial();
    }

    aplicarModoVendaUnidadeCadastro();
}

function aplicarModoVendaUnidadeCadastro() {
    const fracionado = produtoCadastroUsaConversaoUnidades();
    const permiteUnidade = $('#permite_venda_unidade').is(':checked');

    $('#painelVendaUnidadeCadastro').toggleClass('d-none', !fracionado);
    $('#painelCamposVendaUnidadeCadastro').toggleClass('d-none', !fracionado || !permiteUnidade);

    if (!fracionado) {
        $('#permite_venda_unidade').prop('checked', false);
    }
}

function inicializarVendaUnidadeCadastro(produto, isEdit) {
    const $modal = $('#produtoModal');
    if (!$modal.length) return;

    if (isEdit && produto) {
        $('#permite_venda_unidade').prop('checked', Number(produto.permite_venda_unidade ?? 0) === 1);
        $('#peso_medio_unidade').val(Number(produto.peso_medio_unidade ?? 0) || '');
        $('#preco_unidade').val(Number(produto.preco_unidade ?? 0) || '');
    }

    $modal
        .off('change.vendaUnidadeCadastro')
        .on('change.vendaUnidadeCadastro', '#produto_fracionado, #permite_venda_unidade', aplicarModoVendaUnidadeCadastro);

    aplicarModoVendaUnidadeCadastro();
}

/** RC15.3 — produto elegível para envio individual à balança (UI do modal). */
function produtoCadastroElegivelEnvioBalanca(produtoHint = null) {
    const id = Number($('#produtoId').val() || produtoHint?.id || 0);
    if (!Number.isFinite(id) || id <= 0) return false;

    const pesavel = $('#produto_fracionado').length
        ? $('#produto_fracionado').is(':checked')
        : Number(produtoHint?.produto_fracionado ?? produtoHint?.vendido_por_peso ?? 0) === 1;
    if (!pesavel) return false;

    const plu = String($('#plu').val() || produtoHint?.plu || '').replace(/\D/g, '');
    if (!plu || plu.length > 10) return false;

    const $painel = $('#painelEnvioBalancaProduto');
    const ativoFlag = $painel.attr('data-produto-ativo');
    const ativo = ativoFlag != null
        ? ativoFlag !== '0'
        : !(produtoHint && (produtoHint.ativo === 0 || produtoHint.ativo === false || produtoHint.ativo === '0'));
    if (!ativo) return false;

    const tipo = String(produtoHint?.tipo || produtoHint?.tipo_produto || '').toUpperCase();
    if (tipo.includes('SERVICO') || tipo.includes('SERVIÇO') || tipo.includes('COMBO') || tipo.includes('KIT')) {
        return false;
    }
    if (produtoHint?.servico === 1 || produtoHint?.combo === 1 || produtoHint?.is_combo === 1) {
        return false;
    }
    return true;
}

/**
 * RC15.3.1 — elegível para a pergunta pós-salvar (usa dados do produto, sem depender do modal aberto).
 */
function produtoSalvoElegivelPerguntaBalanca(produto) {
    if (!produto || !produto.id) return false;
    if (Number(produto.ativo ?? 1) !== 1) return false;
    if (Number(produto.produto_fracionado ?? produto.vendido_por_peso ?? 0) !== 1) return false;
    const plu = String(produto.plu || '').replace(/\D/g, '');
    if (!plu || plu.length > 10) return false;
    const tipo = String(produto.tipo || produto.tipo_produto || '').toUpperCase();
    if (tipo.includes('SERVICO') || tipo.includes('SERVIÇO') || tipo.includes('COMBO') || tipo.includes('KIT')) {
        return false;
    }
    if (produto.servico === 1 || produto.combo === 1 || produto.is_combo === 1) return false;
    return true;
}

async function resolverEquipamentoBalancaPadrao(preferidoId = null) {
    const pref = Number(preferidoId || 0);
    if (Number.isFinite(pref) && pref > 0) return pref;
    try {
        const token = localStorage.getItem('token') || '';
        const resp = await fetch(`${API_URL}/equipamentos?todos=1`, {
            headers: { Authorization: `Bearer ${token}` }
        });
        const body = await resp.json().catch(() => ([]));
        const lista = Array.isArray(body) ? body : (body.equipamentos || body.data || []);
        let eqs = lista.filter((e) => {
            const driver = String(e.driver_codigo || e.driver || '').toUpperCase();
            const fab = String(e.fabricante || '').toLowerCase();
            const modelo = String(e.modelo || '').toLowerCase();
            return driver.includes('TOLEDO') || fab.includes('toledo') || modelo.includes('prix');
        });
        if (!eqs.length) eqs = lista.filter((e) => e.ip || e.host);
        return eqs.length ? Number(eqs[0].id) : 0;
    } catch (_) {
        return 0;
    }
}

/**
 * RC15.3.1 — envio por id (após salvar / modal já fechado).
 * RC14.15.3 — respeita modo_envio (TCP → upload-produto | MGV6 → /mgv6/export).
 */
/** RC15.5 — monta mensagem legível a partir do ValidationReport. */
function formatarMotivosValidacaoBalanca(body) {
    const motivos = Array.isArray(body?.motivos) && body.motivos.length
        ? body.motivos
        : (Array.isArray(body?.errors)
            ? body.errors.map((e) => (typeof e === 'string' ? e : e.motivo)).filter(Boolean)
            : []);
    if (motivos.length) {
        return `Produto não enviado\nMotivo:\n${motivos.map((m) => `• ${m}`).join('\n')}`;
    }
    const msg = body?.error || body?.mensagem || 'Falha ao enviar produto.';
    if (String(msg).toUpperCase() === 'VALIDATION_ERROR') {
        return 'Produto não enviado\nMotivo:\n• Validação falhou (detalhes indisponíveis).';
    }
    return msg;
}

async function obterModoEnvioEquipamentoProduto(equipamentoId) {
    const eid = Number(equipamentoId);
    if (!Number.isFinite(eid) || eid <= 0) return 'TCP';
    try {
        const token = localStorage.getItem('token') || '';
        const resp = await fetch(`${API_URL}/equipamentos/mgv6/config/${eid}`, {
            headers: { Authorization: `Bearer ${token}` }
        });
        const body = await resp.json().catch(() => ({}));
        const modo = String(body.modo_envio || body.config?.modo_envio || 'TCP').toUpperCase();
        return modo === 'MGV6' ? 'MGV6' : 'TCP';
    } catch (_) {
        return 'TCP';
    }
}

async function enviarProdutoParaBalancaPorId(produtoId, equipamentoId) {
    const pid = Number(produtoId);
    const eid = Number(equipamentoId);
    if (!Number.isFinite(pid) || pid <= 0 || !Number.isFinite(eid) || eid <= 0) {
        throw new Error('Produto ou equipamento inválido para envio.');
    }
    const token = localStorage.getItem('token') || '';
    const modo = await obterModoEnvioEquipamentoProduto(eid);

    if (modo === 'MGV6') {
        const resp = await fetch(`${API_URL}/equipamentos/mgv6/export`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({ equipamentoId: eid, produtoIds: [pid], autoLaunch: false })
        });
        const body = await resp.json().catch(() => ({}));
        if (!resp.ok || body.sucesso === false) {
            const err = new Error(body.mensagem || body.error || 'Falha na exportação MGV6.');
            err.code = body.codigo || body.code;
            throw err;
        }

        let mgv6Iniciado = false;
        if (body.mgv6?.encontrado) {
            const deseja = typeof epbPerguntarIniciarSoftwareBalanca === 'function'
                ? await epbPerguntarIniciarSoftwareBalanca()
                : window.confirm('Deseja iniciar o software da balança?');
            if (deseja) {
                const launchResp = await fetch(`${API_URL}/equipamentos/mgv6/launch`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${token}`
                    },
                    body: JSON.stringify({ equipamentoId: eid })
                });
                const launchBody = await launchResp.json().catch(() => ({}));
                mgv6Iniciado = Boolean(launchResp.ok && launchBody.iniciado);
            }
        } else if (typeof showNotification === 'function') {
            showNotification('Software MGV6 não encontrado neste computador.', 'warning');
        }

        return {
            success: true,
            sucesso: true,
            modo_envio: 'MGV6',
            arquivo: body.arquivo,
            quantidade: body.quantidade,
            caminho: body.caminho,
            mgv6Iniciado,
            transmitidoBalanca: false
        };
    }

    const resp = await fetch(`${API_URL}/equipamentos/${eid}/upload-produto`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ produtoId: pid })
    });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok || body.success === false) {
        const err = new Error(formatarMotivosValidacaoBalanca(body));
        err.validationReport = body.validationReport || null;
        err.motivos = body.motivos || null;
        throw err;
    }
    return body;
}

function fecharDialogoEnviarBalancaAposSalvar() {
    const el = document.getElementById('modalEnviarBalancaAposSalvar');
    if (!el) return;
    if (typeof bootstrap !== 'undefined' && bootstrap.Modal) {
        const inst = bootstrap.Modal.getInstance(el);
        if (inst) inst.hide();
        else bootstrap.Modal.getOrCreateInstance(el).hide();
    } else {
        $(el).modal('hide');
    }
    setTimeout(() => $(el).remove(), 400);
}

/**
 * RC15.3.1 — diálogo opcional após salvar produto pesável.
 */
function perguntarEnvioBalancaAposSalvar(produto, equipamentoIdPreferido = null) {
    if (!produtoSalvoElegivelPerguntaBalanca(produto)) return;

    $('#modalEnviarBalancaAposSalvar').remove();
    const nome = escapeHtml(produto.nome || 'este produto');
    const html = `
        <div class="modal fade" id="modalEnviarBalancaAposSalvar" tabindex="-1" aria-hidden="true" data-bs-backdrop="static">
            <div class="modal-dialog modal-dialog-centered">
                <div class="modal-content">
                    <div class="modal-header">
                        <h5 class="modal-title">Produto salvo com sucesso.</h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Fechar"></button>
                    </div>
                    <div class="modal-body">
                        <p class="mb-0">Deseja enviar este produto para a balança agora?</p>
                        <p class="text-muted small mt-2 mb-0">${nome}</p>
                        <div class="small text-muted mt-2 d-none" id="envioBalancaAposSalvarStatus" aria-live="polite"></div>
                    </div>
                    <div class="modal-footer">
                        <button type="button" class="btn btn-outline-secondary" id="btnBalancaAposSalvarDepois">Depois</button>
                        <button type="button" class="btn btn-primary" id="btnBalancaAposSalvarAgora">Enviar Agora</button>
                    </div>
                </div>
            </div>
        </div>
    `;
    $('body').append(html);

    const el = document.getElementById('modalEnviarBalancaAposSalvar');
    const mostrar = () => {
        if (el && typeof bootstrap !== 'undefined' && bootstrap.Modal) {
            bootstrap.Modal.getOrCreateInstance(el).show();
        } else {
            $('#modalEnviarBalancaAposSalvar').modal('show');
        }
    };
    // Aguarda o modal de produto fechar para não empilhar backdrop
    setTimeout(mostrar, 350);

    $('#btnBalancaAposSalvarDepois').on('click', () => {
        fecharDialogoEnviarBalancaAposSalvar();
    });

    $('#btnBalancaAposSalvarAgora').on('click', async function onEnviarAgora() {
        const $btn = $(this);
        const $st = $('#envioBalancaAposSalvarStatus');
        $btn.prop('disabled', true);
        $('#btnBalancaAposSalvarDepois').prop('disabled', true);
        $st.removeClass('d-none text-danger text-success').addClass('text-muted').text('⏳ Enviando produto...');
        try {
            const eqId = await resolverEquipamentoBalancaPadrao(
                equipamentoIdPreferido || Number($('#balancaProdutoEquipamento').val() || 0)
            );
            if (!eqId) {
                throw new Error('Nenhum equipamento Toledo cadastrado.');
            }
            const modoEq = await obterModoEnvioEquipamentoProduto(eqId);
            const result = await enviarProdutoParaBalancaPorId(produto.id, eqId);
            fecharDialogoEnviarBalancaAposSalvar();
            if (modoEq === 'MGV6' || result?.modo_envio === 'MGV6') {
                showNotification(
                    'Produtos preparados para o MGV6. ' +
                    'TXITENS.TXT gravado e MGV6 iniciado (se configurado). ' +
                    'Para transmitir à balança: Carga → Solicitar Carga das Balanças → Enviar.',
                    'success'
                );
            } else {
                showNotification('Produto enviado para a balança.', 'success');
            }
        } catch (err) {
            $st.removeClass('text-muted text-success').addClass('text-danger').text(`❌ ${err.message || 'Falha ao enviar produto.'}`);
            $btn.prop('disabled', false);
            $('#btnBalancaAposSalvarDepois').prop('disabled', false);
            showNotification(err.message || 'Falha ao enviar produto.', 'danger');
        }
    });
}

function formatarDataHoraBalancaProduto(iso) {
    if (!iso) return 'Nunca';
    try {
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return String(iso);
        return d.toLocaleString('pt-BR', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    } catch (_) {
        return String(iso);
    }
}

function balancaProdutoLogLinha(msg) {
    const el = document.getElementById('balancaProdutoLog');
    if (!el) return;
    el.classList.remove('d-none');
    const hora = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    el.textContent = `${el.textContent ? `${el.textContent}\n` : ''}${hora}\n${msg}`.trim();
    el.scrollTop = el.scrollHeight;
}

function atualizarVisibilidadePainelEnvioBalancaProduto(produtoHint = null) {
    const $painel = $('#painelEnvioBalancaProduto');
    if (!$painel.length) return;
    const elegivel = produtoCadastroElegivelEnvioBalanca(produtoHint);
    $painel.toggleClass('d-none', !elegivel);
    const $btn = $('#btnEnviarProdutoBalanca');
    const temEq = Boolean(Number($('#balancaProdutoEquipamento').val() || 0));
    $btn.prop('disabled', !elegivel || !temEq || $btn.data('enviando') === true);
    if (elegivel) {
        $('#balancaProdutoStatusApto').text('🟢 Produto apto para balança');
    }
}

async function carregarEquipamentosPainelBalancaProduto() {
    const sel = document.getElementById('balancaProdutoEquipamento');
    if (!sel) return;
    const token = localStorage.getItem('token') || '';
    const headers = { Authorization: `Bearer ${token}` };
    try {
        const resp = await fetch(`${API_URL}/equipamentos?todos=1`, { headers });
        const body = await resp.json().catch(() => ([]));
        const lista = Array.isArray(body) ? body : (body.equipamentos || body.data || []);
        let eqs = lista.filter((e) => {
            const driver = String(e.driver_codigo || e.driver || '').toUpperCase();
            const fab = String(e.fabricante || '').toLowerCase();
            const modelo = String(e.modelo || '').toLowerCase();
            return driver.includes('TOLEDO') || fab.includes('toledo') || modelo.includes('prix');
        });
        if (!eqs.length) {
            eqs = lista.filter((e) => e.ip || e.host);
        }
        sel.innerHTML = eqs.length
            ? eqs.map((e) => {
                const label = `${e.nome || e.modelo || 'Equipamento'} — ${e.ip || e.host || '?'}:${e.porta_tcp || e.porta || 9000}`;
                return `<option value="${e.id}">${String(label).replace(/</g, '&lt;')}</option>`;
            }).join('')
            : '<option value="">Nenhum equipamento Toledo cadastrado</option>';
    } catch (_) {
        sel.innerHTML = '<option value="">Erro ao carregar equipamentos</option>';
    }
}

async function carregarUltimaSyncBalancaProduto(produtoId) {
    const id = Number(produtoId || $('#produtoId').val() || 0);
    const $sync = $('#balancaProdutoUltimaSync');
    const $res = $('#balancaProdutoResultado');
    if (!$sync.length || !id) {
        if ($sync.length) $sync.text('Nunca');
        if ($res.length) $res.text('—').removeClass('text-success text-danger').addClass('text-muted');
        return;
    }
    try {
        const token = localStorage.getItem('token') || '';
        const resp = await fetch(`${API_URL}/equipamentos/plu/ultima-sync?produto_id=${id}`, {
            headers: { Authorization: `Bearer ${token}` }
        });
        const body = await resp.json().catch(() => ({}));
        if (body.sincronizado_em) {
            $sync.text(formatarDataHoraBalancaProduto(body.sincronizado_em));
            $res.text('🟢 Sincronizado').removeClass('text-muted text-danger').addClass('text-success');
        } else {
            $sync.text('Nunca');
            $res.text('—').removeClass('text-success text-danger').addClass('text-muted');
        }
    } catch (_) {
        $sync.text('Nunca');
    }
}

async function enviarProdutoParaBalancaCadastro() {
    const $btn = $('#btnEnviarProdutoBalanca');
    const $fb = $('#balancaProdutoFeedback');
    const produtoId = Number($('#produtoId').val() || 0);
    const equipamentoId = Number($('#balancaProdutoEquipamento').val() || 0);
    if (!produtoCadastroElegivelEnvioBalanca() || !equipamentoId || !produtoId) {
        showNotification('Salve o produto pesável com PLU válido antes de enviar.', 'warning');
        return;
    }

    $btn.data('enviando', true).prop('disabled', true);
    $fb.removeClass('text-success text-danger').addClass('text-muted').text('⏳ Enviando produto...');

    const nome = String($('#nome').val() || 'Produto').trim();
    const plu = String($('#plu').val() || '').replace(/\D/g, '');
    const inicio = Date.now();

    try {
        const body = await enviarProdutoParaBalancaPorId(produtoId, equipamentoId);
        const tempo = body.tempo_ms != null ? body.tempo_ms : (Date.now() - inicio);

        $fb.removeClass('text-muted text-danger').addClass('text-success').text('✅ Produto enviado com sucesso.');
        $('#balancaProdutoUltimaSync').text(formatarDataHoraBalancaProduto(body.sincronizado_em || new Date().toISOString()));
        $('#balancaProdutoResultado').text('🟢 Sincronizado').removeClass('text-muted text-danger').addClass('text-success');
        balancaProdutoLogLinha(
            `Produto:\n${nome}\nPLU:\n${plu}\nEquipamento:\n${body.equipamento || equipamentoId}\nResultado:\n${body.resultado || 'ACK recebido'}\nTempo:\n${tempo} ms`
        );
        if (!$('#balancaProdutoHistoricoBox').hasClass('d-none')) {
            carregarHistoricoBalancaProduto(produtoId, false);
        }
        showNotification('Produto enviado com sucesso.', 'success');
    } catch (err) {
        $fb.removeClass('text-muted text-success').addClass('text-danger').text('❌ Falha ao enviar produto.');
        balancaProdutoLogLinha(`Produto:\n${nome}\nPLU:\n${plu}\nResultado:\n${err.message || 'Erro'}`);
        if (!$('#balancaProdutoHistoricoBox').hasClass('d-none')) {
            carregarHistoricoBalancaProduto(produtoId, false);
        }
        showNotification(err.message || 'Falha ao enviar produto.', 'danger');
    } finally {
        $btn.data('enviando', false);
        atualizarVisibilidadePainelEnvioBalancaProduto();
    }
}

function formatarItemHistoricoBalancaProduto(item) {
    const dt = formatarDataHoraBalancaProduto(item.created_at);
    const ok = String(item.resultado || '').toUpperCase() === 'SUCESSO';
    const titulo = ok ? 'Sucesso' : 'Erro';
    const eq = item.equipamento_nome || item.equipamento_modelo || (item.equipamento_id ? `#${item.equipamento_id}` : '');
    const tempo = item.tempo_ms != null ? `${item.tempo_ms} ms` : '';
    const msg = !ok && item.mensagem ? String(item.mensagem) : '';
    const linhas = [
        `<div class="fw-semibold">${escapeHtml(dt)}</div>`,
        `<div class="${ok ? 'text-success' : 'text-danger'}">${escapeHtml(titulo)}</div>`
    ];
    if (eq) linhas.push(`<div class="text-muted">Equipamento<br>${escapeHtml(eq)}</div>`);
    if (tempo && ok) linhas.push(`<div>${escapeHtml(tempo)}</div>`);
    if (msg) linhas.push(`<div class="text-danger">${escapeHtml(msg)}</div>`);
    return `<div class="border-bottom py-2 mb-1">${linhas.join('')}</div>`;
}

async function carregarHistoricoBalancaProduto(produtoId, forcarAbrir = false) {
    const id = Number(produtoId || $('#produtoId').val() || 0);
    const $box = $('#balancaProdutoHistoricoBox');
    const $lista = $('#balancaProdutoHistoricoLista');
    if (!$box.length || !$lista.length) return;
    if (forcarAbrir) $box.toggleClass('d-none');
    if ($box.hasClass('d-none')) return;
    if (!id) {
        $lista.html('<div class="text-muted">Salve o produto para ver o histórico.</div>');
        return;
    }
    $lista.html('<div class="text-muted">Carregando…</div>');
    try {
        const token = localStorage.getItem('token') || '';
        const resp = await fetch(`${API_URL}/equipamentos/plu/sync-log?produto_id=${id}&limite=30`, {
            headers: { Authorization: `Bearer ${token}` }
        });
        const body = await resp.json().catch(() => ({}));
        const hist = Array.isArray(body.historico) ? body.historico : [];
        if (!hist.length) {
            $lista.html('<div class="text-muted">Nenhuma sincronização registrada.</div>');
            return;
        }
        $lista.html(hist.map(formatarItemHistoricoBalancaProduto).join(''));
    } catch (err) {
        $lista.html(`<div class="text-danger">Erro ao carregar histórico.</div>`);
    }
}

function inicializarPainelEnvioBalancaProduto(produto, isEdit) {
    const $modal = $('#produtoModal');
    if (!$modal.length) return;

    const ativo = !isEdit || Number(produto?.ativo ?? 1) === 1;
    $('#painelEnvioBalancaProduto').attr('data-produto-ativo', ativo ? '1' : '0');
    $('#balancaProdutoFeedback').text('').removeClass('text-success text-danger text-muted');
    $('#balancaProdutoLog').addClass('d-none').text('');
    $('#balancaProdutoHistoricoBox').addClass('d-none');
    $('#balancaProdutoHistoricoLista').empty();
    $('#balancaProdutoResultado').text('—').removeClass('text-success text-danger').addClass('text-muted');
    $('#balancaProdutoUltimaSync').text('Nunca');

    $modal
        .off('change.envioBalancaProduto input.envioBalancaProduto click.envioBalancaProduto')
        .on('change.envioBalancaProduto', '#integrar_balanca', () => {
            $('#integrar_balanca').data('userTouched', true);
        })
        .on('change.envioBalancaProduto input.envioBalancaProduto', '#produto_fracionado, #plu, #integrar_balanca', () => {
            if ($('#produto_fracionado').is(':checked') && !$('#integrar_balanca').data('userTouched')) {
                $('#integrar_balanca').prop('checked', true);
            }
            atualizarVisibilidadePainelEnvioBalancaProduto(produto);
        })
        .on('change.envioBalancaProduto', '#balancaProdutoEquipamento', () => {
            atualizarVisibilidadePainelEnvioBalancaProduto(produto);
        })
        .on('click.envioBalancaProduto', '#btnEnviarProdutoBalanca', (ev) => {
            ev.preventDefault();
            enviarProdutoParaBalancaCadastro();
        })
        .on('click.envioBalancaProduto', '#btnHistoricoBalancaProduto', (ev) => {
            ev.preventDefault();
            carregarHistoricoBalancaProduto(produto?.id, true);
        });

    carregarEquipamentosPainelBalancaProduto().then(() => {
        atualizarVisibilidadePainelEnvioBalancaProduto(produto);
        if (isEdit && produto?.id) {
            carregarUltimaSyncBalancaProduto(produto.id);
        }
    });
}

function inicializarMotorConversaoUnidadesCadastro() {
    const $modal = $('#produtoModal');
    if (!$modal.length) return;

    $modal
        .off('change.motorConversaoUnidades input.motorConversaoUnidades')
        .on(
            'change.motorConversaoUnidades input.motorConversaoUnidades',
            '#produto_fracionado, #unidade, #saldo_fiscal_inicial, #saldo_nao_fiscal_inicial',
            function onMotorConversaoCadastro() {
                if ($(this).is('#saldo_fiscal_inicial, #saldo_nao_fiscal_inicial')) {
                    if (typeof atualizarPreviewEstoqueTotalInicial === 'function') {
                        atualizarPreviewEstoqueTotalInicial();
                    }
                    return;
                }
                aplicarModoConversaoUnidadesCadastro();
            }
        );

    aplicarModoConversaoUnidadesCadastro();
}
// =========================
// MÓDULO DE PRODUTOS
// =========================

// Carrega página de produtos
function loadProdutos() {
    window.CDS_PRODUTOS_MODO_LISTAGEM = 'COMERCIAL';
    const modoFiscal = typeof modoFiscalQueryParam === 'function' ? modoFiscalQueryParam() : '0';

    return $.ajax({
        url: `${API_URL}/produtos?modo_fiscal=${modoFiscal}&tipo_operacional=COMERCIAL`,
        method: 'GET',
        success: function (produtos) {
            window.produtosList = produtos || [];
            renderProdutos(window.produtosList);
        },
        error: function () {
            $('#page-content').html('<div class="alert alert-danger">Erro ao carregar produtos!</div>');
        }
    });
}
window.loadProdutos = loadProdutos;

function loadInsumos() {
    window.CDS_PRODUTOS_MODO_LISTAGEM = 'INSUMO';
    return $.ajax({
        url: `${API_URL}/produtos?tipo_operacional=INSUMO`,
        method: 'GET',
        success: function (insumos) {
            window.produtosList = insumos || [];
            renderProdutos(window.produtosList);
        },
        error: function () {
            $('#page-content').html('<div class="alert alert-danger">Erro ao carregar insumos.</div>');
        }
    });
}
window.loadInsumos = loadInsumos;

async function alterarStatusInsumo(id, ativo) {
    try {
        const response = await fetch(`${API_URL}/produtos/${id}/ativacao`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${localStorage.getItem('token') || ''}`
            },
            body: JSON.stringify({ ativo: Number(ativo) })
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || 'Falha ao atualizar situação do insumo.');
        showNotification(`Insumo ${Number(ativo) === 1 ? 'ativado' : 'inativado'} com sucesso.`, 'success');
        return loadInsumos();
    } catch (error) {
        showNotification(error.message || 'Falha ao atualizar situação do insumo.', 'danger');
    }
}
window.alterarStatusInsumo = alterarStatusInsumo;

function obterQuantidadeEstoqueProduto(p) {
    if (typeof obterEstoqueDisponivelProduto === 'function') {
        return obterEstoqueDisponivelProduto(p);
    }
    return Number(p?.estoque_atual || 0);
}

function tituloColunaEstoqueLista() {
    if (typeof isModoFiscalVisualizacaoAtivo === 'function' && isModoFiscalVisualizacaoAtivo()) {
        return 'Estoque Fiscal';
    }
    return 'Estoque';
}

function formatarEstoqueCompletoProduto(p) {
    const unidade = p?.unidade || '';
    const opcoesFormato = { produtoFracionado: produtoUsaConversaoUnidades(p) };
    const fiscal = Number(p.saldo_fiscal ?? 0);
    const naoFiscal = Number(p.saldo_nao_fiscal ?? 0);
    const resF = Number(p.reservado_fiscal ?? 0);
    const resNf = Number(p.reservado_nao_fiscal ?? 0);
    const dispF = Math.max(0, fiscal - resF);
    const dispNf = Math.max(0, naoFiscal - resNf);
    const total = Number(p.estoque_atual ?? (fiscal + naoFiscal));
    const resTotal = resF + resNf;
    const dispTotal = dispF + dispNf;
    const fmt = (v) => formatarEstoqueProduto(v, unidade, opcoesFormato);

    return `
      <div class="small estoque-reserva-box" data-produto-id="${p.id}">
        <div>Fiscal: ${fmt(fiscal)} · Res. F: <a href="#" class="link-reservas-produto" data-id="${p.id}">${fmt(resF)}</a> · Disp. F: ${fmt(dispF)}</div>
        <div>Não Fiscal: ${fmt(naoFiscal)} · Res. NF: <a href="#" class="link-reservas-produto" data-id="${p.id}">${fmt(resNf)}</a> · Disp. NF: ${fmt(dispNf)}</div>
        <div class="fw-semibold">Total: ${fmt(total)} · Res. Σ: <a href="#" class="link-reservas-produto" data-id="${p.id}">${fmt(resTotal)}</a> · Disp. Σ: ${fmt(dispTotal)}</div>
      </div>`;
}

async function abrirModalReservasProduto(produtoId) {
    try {
        const resp = await fetch(`${API_URL}/vendas/entregas/reservas-produto/${produtoId}`, {
            headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(data.error || 'Falha ao carregar reservas.');
        const items = data.items || [];
        const linhas = items.length
            ? items.map((r) => `
                <tr>
                  <td>#${r.venda_id}</td>
                  <td>${escapeHtml(r.cliente_nome || '—')}</td>
                  <td>${escapeHtml(r.entregador || '—')}</td>
                  <td>${Number(r.quantidade_fiscal || 0)}</td>
                  <td>${Number(r.quantidade_nao_fiscal || 0)}</td>
                  <td>${escapeHtml(r.status_entrega || '')}</td>
                </tr>`).join('')
            : '<tr><td colspan="6" class="text-center text-muted">Nenhuma reserva ativa.</td></tr>';

        $('#modal-container').html(`
          <div class="modal fade" id="modalReservasProduto" tabindex="-1">
            <div class="modal-dialog modal-lg modal-dialog-centered">
              <div class="modal-content">
                <div class="modal-header"><h5 class="modal-title">Reservas do produto #${produtoId}</h5>
                <button type="button" class="btn-close" data-bs-dismiss="modal"></button></div>
                <div class="modal-body table-responsive">
                  <table class="table table-sm"><thead><tr>
                    <th>Pedido</th><th>Cliente</th><th>Entregador</th><th>Res. Fiscal</th><th>Res. NF</th><th>Status</th>
                  </tr></thead><tbody>${linhas}</tbody></table>
                </div>
              </div>
            </div>
          </div>`);
        bootstrap.Modal.getOrCreateInstance(document.getElementById('modalReservasProduto')).show();
    } catch (err) {
        if (typeof showNotification === 'function') showNotification(err.message || 'Erro', 'danger');
    }
}

$(document).on('click', '.link-reservas-produto', function (e) {
    e.preventDefault();
    abrirModalReservasProduto($(this).data('id'));
});

function formatarEstoqueDetalheProduto(produto) {
    const unidade = produto.unidade || '';
    const opcoesFormato = { produtoFracionado: produtoUsaConversaoUnidades(produto) };

    if (typeof isModoFiscalVisualizacaoAtivo === 'function' && isModoFiscalVisualizacaoAtivo()) {
        const fiscal = Number(produto.saldo_fiscal ?? 0);
        return `<p><strong>Estoque Fiscal:</strong> ${formatarEstoqueProduto(fiscal, unidade, opcoesFormato)}</p>`;
    }

    // Com módulo entrega: exibe reservado/disponível
    if (Number(produto.reservado_fiscal || 0) > 0 || Number(produto.reservado_nao_fiscal || 0) > 0
        || (typeof obterRecursosImplantacao === 'function' && obterRecursosImplantacao().vendasEntrega)) {
        return formatarEstoqueCompletoProduto(produto);
    }

    const fiscal = Number(produto.saldo_fiscal ?? 0);
    const naoFiscal = Number(produto.saldo_nao_fiscal ?? 0);
    const total = Number(produto.estoque_atual ?? (fiscal + naoFiscal));

    return `
        <p><strong>Estoque Fiscal:</strong> ${formatarEstoqueProduto(fiscal, unidade, opcoesFormato)}</p>
        <p><strong>Estoque Não Fiscal:</strong> ${formatarEstoqueProduto(naoFiscal, unidade, opcoesFormato)}</p>
        <p><strong>Estoque Total:</strong> ${formatarEstoqueProduto(total, unidade, opcoesFormato)}</p>
    `;
}


function resolverItemFiscalParaSalvar(saldosIniciais) {
    const modoFiscal = typeof isModoFiscalVisualizacaoAtivo === 'function' && isModoFiscalVisualizacaoAtivo();
    if (modoFiscal) return 1;
    if (Number(saldosIniciais.saldo_nao_fiscal_inicial) > 0 && Number(saldosIniciais.saldo_fiscal_inicial) === 0) {
        return 0;
    }
    return 1;
}

function obterSaldosIniciaisDoFormulario() {
    if ($('#saldo_fiscal_inicial').length) {
        const fiscal = parseFloat($('#saldo_fiscal_inicial').val()) || 0;
        const naoFiscal = parseFloat($('#saldo_nao_fiscal_inicial').val()) || 0;
        return {
            saldo_fiscal_inicial: fiscal,
            saldo_nao_fiscal_inicial: naoFiscal,
            estoque_total: fiscal + naoFiscal
        };
    }

    const legado = parseFloat($('#estoque_atual').val()) || 0;
    return {
        saldo_fiscal_inicial: legado,
        saldo_nao_fiscal_inicial: 0,
        estoque_total: legado
    };
}

function montarHtmlCamposEstoqueProduto(produto, isEdit, opcoes = {}) {
    // Bloqueia edição do Estoque Inicial somente após a 1ª venda
    const temVendas = Boolean(opcoes.temVendas ?? produto?.tem_vendas);
    const permiteEditarSaldos = !isEdit || !temVendas;
    const modoFiscal = typeof isModoFiscalVisualizacaoAtivo === 'function' && isModoFiscalVisualizacaoAtivo();
    const saldoFiscal = Number(produto?.saldo_fiscal ?? 0);
    const saldoNaoFiscal = Number(produto?.saldo_nao_fiscal ?? 0);
    const estoqueTotal = Number(produto?.estoque_atual ?? (saldoFiscal + saldoNaoFiscal));
    const unidade = produto?.unidade || '';
    const usaConversao = produtoEhFracionado(produto);
    const stepEstoque = obterStepEstoqueProduto(unidade, usaConversao);

    if (permiteEditarSaldos) {
        if (modoFiscal) {
            return `
                <div class="col-md-6 mb-3">
                    <label for="saldo_fiscal_inicial" class="form-label">Quantidade Fiscal</label>
                    <input
                        type="number"
                        step="${stepEstoque}"
                        min="0"
                        class="form-control"
                        id="saldo_fiscal_inicial"
                        value="${isEdit ? saldoFiscal : 0}"
                    >
                    <input type="hidden" id="saldo_nao_fiscal_inicial" value="${isEdit ? saldoNaoFiscal : 0}">
                </div>
            `;
        }

        return `
            <div class="col-md-4 mb-3">
                <label for="saldo_fiscal_inicial" class="form-label">Quantidade Fiscal</label>
                <input
                    type="number"
                    step="${stepEstoque}"
                    min="0"
                    class="form-control"
                    id="saldo_fiscal_inicial"
                    value="${isEdit ? saldoFiscal : 0}"
                >
            </div>
            <div class="col-md-4 mb-3">
                <label for="saldo_nao_fiscal_inicial" class="form-label">Quantidade Não Fiscal</label>
                <input
                    type="number"
                    step="${stepEstoque}"
                    min="0"
                    class="form-control"
                    id="saldo_nao_fiscal_inicial"
                    value="${isEdit ? saldoNaoFiscal : 0}"
                >
            </div>
            <div class="col-md-4 mb-3">
                <label class="form-label">Quantidade Total</label>
                <input
                    type="text"
                    class="form-control bg-light"
                    id="estoque_total_inicial_preview"
                    readonly
                    value="${formatarEstoqueProduto(estoqueTotal, unidade, { produtoFracionado: usaConversao })}"
                >
            </div>
        `;
    }

    const avisoAjuste = temVendas && podeAjustarEstoque()
        ? '<small class="text-muted d-block mt-1">Produto já vendido. Use o botão <strong>Ajustar Estoque</strong> na lista para alterar saldos.</small>'
        : (temVendas
            ? '<small class="text-muted d-block mt-1">Produto já vendido — saldos iniciais não podem ser alterados.</small>'
            : '');

    if (modoFiscal) {
        return `
            <div class="col-md-6 mb-3">
                <label class="form-label">Quantidade Fiscal</label>
                <input
                    type="text"
                    class="form-control bg-light"
                    readonly
                    value="${formatarEstoqueProduto(saldoFiscal, unidade, { produtoFracionado: usaConversao })}"
                >
                ${avisoAjuste}
            </div>
        `;
    }

    return `
        <div class="col-md-4 mb-3">
            <label class="form-label">Quantidade Fiscal</label>
            <input
                type="text"
                class="form-control bg-light"
                readonly
                value="${formatarEstoqueProduto(saldoFiscal, unidade, { produtoFracionado: usaConversao })}"
            >
        </div>
        <div class="col-md-4 mb-3">
            <label class="form-label">Quantidade Não Fiscal</label>
            <input
                type="text"
                class="form-control bg-light"
                readonly
                value="${formatarEstoqueProduto(saldoNaoFiscal, unidade, { produtoFracionado: usaConversao })}"
            >
        </div>
        <div class="col-md-4 mb-3">
            <label class="form-label">Quantidade Total</label>
            <input
                type="text"
                class="form-control bg-light"
                readonly
                value="${formatarEstoqueProduto(estoqueTotal, unidade, { produtoFracionado: usaConversao })}"
            >
            ${avisoAjuste}
        </div>
    `;
}

function atualizarCamposEstoqueModalProduto() {
    const $modal = $('#produtoModal');
    if (!$modal.length || !$modal.hasClass('show')) {
        return;
    }

    const $area = $('#areaCamposEstoqueProduto');
    if (!$area.length) {
        return;
    }

    const saldosForm = obterSaldosIniciaisDoFormulario();
    const isEdit = Boolean($('#produtoId').val());
    const temVendas = $modal.data('temVendas') === true;
    const saldosArmazenados = $modal.data('produtoSaldos') || {};

    const produto = {
        unidade: $('#unidade').val() || '',
        tem_vendas: temVendas,
        saldo_fiscal: temVendas && isEdit
            ? Number(saldosArmazenados.saldo_fiscal ?? 0)
            : saldosForm.saldo_fiscal_inicial,
        saldo_nao_fiscal: temVendas && isEdit
            ? Number(saldosArmazenados.saldo_nao_fiscal ?? 0)
            : saldosForm.saldo_nao_fiscal_inicial,
        estoque_atual: temVendas && isEdit
            ? Number(saldosArmazenados.estoque_atual ?? 0)
            : saldosForm.estoque_total
    };

    $area.html(montarHtmlCamposEstoqueProduto(produto, isEdit, { temVendas }));

    const permiteEditarSaldos = !isEdit || !temVendas;
    if (permiteEditarSaldos) {
        $('#saldo_fiscal_inicial').val(saldosForm.saldo_fiscal_inicial);
        const $naoFiscal = $('#saldo_nao_fiscal_inicial');
        if ($naoFiscal.length && $naoFiscal.attr('type') !== 'hidden') {
            $naoFiscal.val(saldosForm.saldo_nao_fiscal_inicial);
        }
    }

    inicializarPreviewEstoqueTotalInicial();
}
window.atualizarCamposEstoqueModalProduto = atualizarCamposEstoqueModalProduto;

function obterEstoqueTotalExibicaoCadastro() {
    if ($('#saldo_fiscal_inicial').length || $('#estoque_atual').length) {
        return Number(obterSaldosIniciaisDoFormulario().estoque_total || 0);
    }

    const saldos = $('#produtoModal').data('produtoSaldos') || {};
    const totalInformado = Number(saldos.estoque_total);
    if (!Number.isNaN(totalInformado)) {
        return totalInformado;
    }

    return Number(saldos.saldo_fiscal || 0) + Number(saldos.saldo_nao_fiscal || 0);
}

function atualizarPreviewValorTotalEstoqueCadastro() {
    const $compra = $('#valor_total_compra_preview');
    const $venda = $('#valor_total_venda_preview');
    if (!$compra.length && !$venda.length) {
        return;
    }

    const estoqueTotal = obterEstoqueTotalExibicaoCadastro();
    const numero = (valor) => parseFloat(String(valor ?? '').replace(',', '.')) || 0;
    const precoCompra = numero($('#preco_compra').val());
    const precoVenda = numero($('#preco_venda').val());

    if ($compra.length) {
        $compra.val(formatCurrency(estoqueTotal * precoCompra));
    }
    if ($venda.length) {
        $venda.val(formatCurrency(estoqueTotal * precoVenda));
    }
}

function atualizarPreviewEstoqueTotalInicial() {
    const $preview = $('#estoque_total_inicial_preview');
    if ($preview.length) {
        const saldos = obterSaldosIniciaisDoFormulario();
        const unidade = $('#unidade').val() || 'un';
        const opcoesFormato = { produtoFracionado: produtoCadastroUsaConversaoUnidades() };
        $preview.val(formatarEstoqueProduto(saldos.estoque_total, unidade, opcoesFormato));
    }

    atualizarPreviewValorTotalEstoqueCadastro();
}

function inicializarPreviewEstoqueTotalInicial() {
    const $modal = $('#produtoModal');
    if (!$modal.length) {
        return;
    }

    $modal.off('input.previewEstoqueTotal change.previewEstoqueTotal')
        .on(
            'input.previewEstoqueTotal change.previewEstoqueTotal',
            '#saldo_fiscal_inicial, #saldo_nao_fiscal_inicial, #unidade, #produto_fracionado, #preco_compra, #preco_venda',
            atualizarPreviewEstoqueTotalInicial
        );

    atualizarPreviewEstoqueTotalInicial();
}
window.inicializarPreviewEstoqueTotalInicial = inicializarPreviewEstoqueTotalInicial;

function formatarEstoqueExibicaoTela(produto) {
    const unidade = produto?.unidade || '';
    const valor = typeof obterEstoqueExibicaoSimplesProduto === 'function'
        ? obterEstoqueExibicaoSimplesProduto(produto)
        : Number(produto?.estoque_atual || 0);
    return formatarEstoqueProduto(valor, unidade, { produtoFracionado: produtoUsaConversaoUnidades(produto) });
}

function formatarColunaEstoqueLista(p) {
    const unidade = p.unidade || '';
    const opcoesFormato = { produtoFracionado: produtoUsaConversaoUnidades(p) };

    if (typeof isModoFiscalVisualizacaoAtivo === 'function' && isModoFiscalVisualizacaoAtivo()) {
        return formatarEstoqueProduto(Number(p.saldo_fiscal ?? 0), unidade, opcoesFormato);
    }

    if (Number(p.reservado_fiscal || 0) > 0 || Number(p.reservado_nao_fiscal || 0) > 0
        || (typeof obterRecursosImplantacao === 'function' && obterRecursosImplantacao().vendasEntrega)) {
        return formatarEstoqueCompletoProduto(p);
    }

    const fiscal = Number(p.saldo_fiscal ?? 0);
    const naoFiscal = Number(p.saldo_nao_fiscal ?? 0);
    const total = Number(p.estoque_atual ?? (fiscal + naoFiscal));

    return `
        <div class="small">Fiscal: ${formatarEstoqueProduto(fiscal, unidade, opcoesFormato)}</div>
        <div class="small">Não Fiscal: ${formatarEstoqueProduto(naoFiscal, unidade, opcoesFormato)}</div>
        <div class="fw-semibold">Total: ${formatarEstoqueProduto(total, unidade, opcoesFormato)}</div>
    `;
}

const RELATORIO_PRODUTOS_FILTROS = {
    todos: 'Todos os produtos',
    estoque_baixo: 'Estoque baixo',
    proximo_minimo: 'Próximo do mínimo',
    vencidos: 'Vencidos',
    proximo_vencimento: 'Próximos do vencimento'
};

function showRelatorioEstoqueProdutos() {
    carregarRelatorioEstoqueProdutos('todos');
}

function obterTipoFiltroRelatorioAtual() {
    const modal = document.getElementById('relatorio-estoque-modal');
    if (modal) {
        return modal.getAttribute('data-tipo-filtro') || 'todos';
    }
    return $('#relatorio-tipo-filtro').val() || 'todos';
}

function aplicarFiltroRelatorioProdutos() {
    const tipoFiltro = $('#relatorio-tipo-filtro').val() || 'todos';
    const inicio = $('#relatorio-data-inicio').val() || '';
    const fim = $('#relatorio-data-fim').val() || '';
    carregarRelatorioEstoqueProdutos(tipoFiltro, inicio, fim);
}

function classificarEstoqueProduto(p) {
    const atual = obterQuantidadeEstoqueProduto(p);
    const minimo = Number(p.estoque_minimo || 0);
    if (minimo <= 0) return 'ok';
    if (atual <= minimo) return 'estoque_baixo';
    if (atual <= Math.ceil(minimo * 1.2)) return 'proximo_minimo';
    return 'ok';
}

function classificarValidadeProduto(p) {
    if (Number(p.controlar_validade || 0) !== 1 || !p.data_validade) {
        return 'nao_controla';
    }
    if (p.status_validade === 'vencido') return 'vencido';
    if (p.status_validade === 'proximo') return 'proximo_vencimento';
    return 'ok_validade';
}

function obterStatusVisualProduto(p) {
    const estoque = classificarEstoqueProduto(p);
    const validade = classificarValidadeProduto(p);
    const critico = estoque === 'estoque_baixo' || validade === 'vencido';
    const alerta = estoque === 'proximo_minimo' || validade === 'proximo_vencimento';

    if (critico) return { nivel: 'critico', estoque, validade };
    if (alerta) return { nivel: 'alerta', estoque, validade };
    return { nivel: 'ok', estoque, validade };
}

function classesLinhaStatusProduto(status) {
    if (status.nivel === 'critico') {
        return { row: 'table-danger', text: 'text-danger', estoque: 'text-danger fw-bold' };
    }
    if (status.nivel === 'alerta') {
        return { row: 'table-warning', text: 'text-warning-emphasis', estoque: 'text-warning-emphasis fw-bold' };
    }
    return { row: '', text: '', estoque: '' };
}

function montarBadgesStatusProduto(p) {
    const status = obterStatusVisualProduto(p);
    const badges = [];

    if (status.estoque === 'estoque_baixo') {
        badges.push('<span class="badge bg-danger ms-1">Estoque baixo</span>');
    } else if (status.estoque === 'proximo_minimo') {
        badges.push('<span class="badge bg-warning text-dark ms-1">Próximo do mínimo</span>');
    }

    if (status.validade === 'vencido') {
        badges.push('<span class="badge bg-danger ms-1">Vencido</span>');
    } else if (status.validade === 'proximo_vencimento') {
        const dias = Number(p.dias_para_vencer ?? 0);
        badges.push(`<span class="badge bg-warning text-dark ms-1">Vence em ${dias} dia(s)</span>`);
    }

    return badges.join('');
}

const classificarEstoqueRelatorio = classificarEstoqueProduto;
const classificarValidadeRelatorio = classificarValidadeProduto;

function filtrarProdutosRelatorio(produtos, tipoFiltro) {
    const lista = Array.isArray(produtos) ? produtos : [];

    switch (tipoFiltro) {
        case 'estoque_baixo':
            return lista.filter((p) => classificarEstoqueRelatorio(p) === 'estoque_baixo');
        case 'proximo_minimo':
            return lista.filter((p) => classificarEstoqueRelatorio(p) === 'proximo_minimo');
        case 'vencidos':
            return lista.filter((p) => {
                return classificarValidadeRelatorio(p) === 'vencido' && obterQuantidadeEstoqueProduto(p) > 0;
            });
        case 'proximo_vencimento':
            return lista.filter((p) => {
                return classificarValidadeRelatorio(p) === 'proximo_vencimento' && obterQuantidadeEstoqueProduto(p) > 0;
            });
        case 'todos':
        default:
            return lista;
    }
}

function montarBadgesStatusRelatorio(p) {
    const badges = [];
    const estoque = classificarEstoqueRelatorio(p);

    if (estoque === 'estoque_baixo') {
        badges.push('<span class="badge bg-danger">Estoque baixo</span>');
    } else if (estoque === 'proximo_minimo') {
        badges.push('<span class="badge bg-warning text-dark">Próximo do mínimo</span>');
    }

    const validade = classificarValidadeRelatorio(p);
    if (validade === 'vencido') {
        badges.push('<span class="badge bg-danger">Vencido</span>');
    } else if (validade === 'proximo_vencimento') {
        const dias = Number(p.dias_para_vencer ?? 0);
        badges.push(`<span class="badge bg-warning text-dark">Vence em ${dias} dia(s)</span>`);
    }

    if (!badges.length) {
        badges.push('<span class="badge bg-secondary">OK</span>');
    }

    return badges.join(' ');
}

function formatarValidadeRelatorio(valor) {
    if (!valor) return '-';
    const data = new Date(`${valor}T00:00:00`);
    return Number.isNaN(data.getTime()) ? valor : data.toLocaleDateString('pt-BR');
}

function montarOptionsFiltroRelatorio(tipoAtual) {
    return Object.entries(RELATORIO_PRODUTOS_FILTROS)
        .map(([valor, label]) => {
            const selected = valor === tipoAtual ? 'selected' : '';
            return `<option value="${valor}" ${selected}>${label}</option>`;
        })
        .join('');
}

function parseRelatorioData(valor) {
    if (!valor) return null;
    const data = new Date(`${valor}T00:00:00`);
    return Number.isNaN(data.getTime()) ? null : data;
}

function isRelatorioDataDentroDoIntervalo(dataString, inicio, fim) {
    if (!dataString) return false;

    const data = new Date(dataString);
    if (Number.isNaN(data.getTime())) return false;

    if (inicio && data < inicio) return false;

    if (fim) {
        const fimDoDia = new Date(fim.getTime());
        fimDoDia.setHours(23, 59, 59, 999);
        if (data > fimDoDia) return false;
    }

    return true;
}

function formatarUltimaCompraRelatorio(valor) {
    if (!valor) return '-';
    return formatDate(valor);
}

function printRelatorioEstoqueProdutos() {
    const $modal = $('#relatorio-estoque-modal');
    if (!$modal.length) return;

    const title = 'Relatório de Estoque';
    const bodyHtml = $modal.find('.modal-body').html();
    const css = `
        <style>
            body { font-family: Arial, sans-serif; color: #222; padding: 20px; }
            h1 { font-size: 20px; margin-bottom: 20px; }
            table { width: 100%; border-collapse: collapse; margin-top: 20px; }
            th, td { border: 1px solid #ccc; padding: 8px; text-align: left; }
            th { background: #f8f9fa; }
            tr.table-danger td { background-color: #f8d7da; }
            tr.table-warning td { background-color: #fff3cd; }
            .badge { display: inline-block; padding: 0.35em 0.65em; border-radius: 0.35rem; }
            .badge.bg-danger { background-color: #dc3545; color: white; }
            .badge.bg-warning { background-color: #ffc107; color: #212529; }
            .badge.bg-secondary { background-color: #6c757d; color: white; }
            .no-print { display: none !important; }
        </style>
    `;

    const printWindow = window.open('', '_blank');
    if (!printWindow) return;

    printWindow.document.write(`
        <!DOCTYPE html>
        <html>
            <head>
                <title>${title}</title>
                ${css}
            </head>
            <body>
                <h1>${title}</h1>
                ${bodyHtml}
            </body>
        </html>
    `);
    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
}

function carregarRelatorioEstoqueProdutos(tipoFiltro = 'todos', filtroInicio = '', filtroFim = '') {
    const params = new URLSearchParams();
    const modoFiscal = typeof modoFiscalQueryParam === 'function' ? modoFiscalQueryParam() : '0';
    params.append('modo_fiscal', modoFiscal);

    if (filtroInicio) params.append('inicio', filtroInicio);
    if (filtroFim) params.append('fim', filtroFim);

    $.ajax({
        url: `${API_URL}/produtos/relatorio-estoque?${params.toString()}`,
        method: 'GET',
        headers: {
            Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
        },
        success: function(produtos) {
            renderRelatorioEstoqueProdutos(produtos || [], tipoFiltro, filtroInicio, filtroFim);
        },
        error: function(xhr) {
            const erro = xhr.responseJSON?.error || 'Erro ao carregar relatório de estoque.';
            showNotification(erro, 'danger');
        }
    });
}

function renderRelatorioEstoqueProdutos(produtos, tipoFiltro = 'todos', filtroInicio = '', filtroFim = '') {
    produtos = Array.isArray(produtos) ? produtos : [];
    const inicio = parseRelatorioData(filtroInicio);
    const fim = parseRelatorioData(filtroFim);

    let produtosFiltrados = produtos;

    if (inicio || fim) {
        produtosFiltrados = produtos.filter(p => isRelatorioDataDentroDoIntervalo(p.ultima_compra_data, inicio, fim));
    }

    const produtosExibidos = filtrarProdutosRelatorio(produtosFiltrados, tipoFiltro);

    const valorTotalFiscal = produtosExibidos.reduce((sum, p) => {
        const qtd = obterQuantidadeEstoqueProduto(p);
        return sum + (qtd * Number(p.preco_compra || 0));
    }, 0);

    const tituloModo = RELATORIO_PRODUTOS_FILTROS[tipoFiltro] || 'Todos os produtos';

    const filtroLegenda = `Exibindo ${produtosExibidos.length} produto(s) de ${produtosFiltrados.length} no período.`;

    const filtroDatasTexto = (inicio || fim)
        ? `Filtro aplicado pela data da última compra: ${filtroInicio || 'início não informado'} até ${filtroFim || 'fim não informado'}.`
        : 'Nenhum filtro de data aplicado.';

    const modalHtml = `
        <div class="modal fade" id="relatorio-estoque-modal" tabindex="-1" data-tipo-filtro="${tipoFiltro}">
            <div class="modal-dialog modal-xl modal-dialog-scrollable">
                <div class="modal-content">
                    <div class="modal-header">
                        <h5 class="modal-title">Relatório de Estoque</h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Fechar"></button>
                    </div>
                    <div class="modal-body">
                        <div class="row g-3 mb-3 no-print">
                            <div class="col-md-4">
                                <label class="form-label">Tipo de filtro</label>
                                <select id="relatorio-tipo-filtro" class="form-select">
                                    ${montarOptionsFiltroRelatorio(tipoFiltro)}
                                </select>
                            </div>
                            <div class="col-md-3">
                                <label class="form-label">Data início (última compra)</label>
                                <input type="date" id="relatorio-data-inicio" class="form-control" value="${filtroInicio || ''}">
                            </div>
                            <div class="col-md-3">
                                <label class="form-label">Data fim (última compra)</label>
                                <input type="date" id="relatorio-data-fim" class="form-control" value="${filtroFim || ''}">
                            </div>
                            <div class="col-md-2 d-flex align-items-end gap-2 flex-wrap">
                                <button type="button" class="btn btn-primary w-100" onclick="aplicarFiltroRelatorioProdutos()">
                                    Aplicar
                                </button>
                            </div>
                            <div class="col-12 d-flex gap-2 flex-wrap">
                                <button type="button" class="btn btn-outline-secondary btn-sm" onclick="carregarRelatorioEstoqueProdutos($('#relatorio-tipo-filtro').val() || 'todos')">
                                    Limpar datas
                                </button>
                                <button type="button" class="btn btn-success btn-sm" onclick="printRelatorioEstoqueProdutos()">
                                    Imprimir relatório
                                </button>
                            </div>
                        </div>

                        <div class="mb-3">
                            <strong>${tituloModo}</strong>
                            <div class="text-muted">${filtroLegenda}</div>
                            <div class="text-muted">${filtroDatasTexto}</div>
                            <div class="text-muted">Valor fiscal total exibido: ${formatCurrency(valorTotalFiscal)}</div>
                        </div>

                        <div class="table-responsive">
                            <table class="table table-striped table-hover">
                                <thead>
                                    <tr>
                                        <th>Produto</th>
                                        <th>Categoria</th>
                                        <th>${tituloColunaEstoqueLista()}</th>
                                        <th>Mínimo</th>
                                        <th>Lote</th>
                                        <th>Validade</th>
                                        <th>Última compra</th>
                                        <th>Total em estoque</th>
                                        <th>Status</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${produtosExibidos.length === 0 ? `
                                        <tr>
                                            <td colspan="9" class="text-center">
                                                Nenhum produto encontrado para o filtro selecionado.
                                            </td>
                                        </tr>
                                    ` : produtosExibidos.map(p => {
                                        const estoqueAtual = obterQuantidadeEstoqueProduto(p);
                                        const estoqueMinimo = Number(p.estoque_minimo || 0);
                                        const precoCompra = Number(p.preco_compra || 0);
                                        const totalItem = estoqueAtual * precoCompra;
                                        const classes = classesLinhaStatusProduto(obterStatusVisualProduto(p));

                                        return `
                                            <tr class="${classes.row}">
                                                <td class="${classes.text}">${escapeHtml(p.nome || '-')}</td>
                                                <td>${escapeHtml(p.categoria || '-')}</td>
                                                <td>${formatarColunaEstoqueLista(p)}</td>
                                                <td>${estoqueMinimo}</td>
                                                <td>${escapeHtml(p.lote || '-')}</td>
                                                <td>${formatarValidadeRelatorio(p.data_validade)}</td>
                                                <td>${formatarUltimaCompraRelatorio(p.ultima_compra_data)}</td>
                                                <td>${formatCurrency(totalItem)}</td>
                                                <td>${montarBadgesStatusRelatorio(p)}</td>
                                            </tr>
                                        `;
                                    }).join('')}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    <div class="modal-footer no-print">
                        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Fechar</button>
                    </div>
                </div>
            </div>
        </div>
    `;

    $('#modal-container').html(modalHtml);

    const modalEl = document.getElementById('relatorio-estoque-modal');
    const modal = new bootstrap.Modal(modalEl);

    modalEl.addEventListener('hidden.bs.modal', function () {
        modal.dispose();
        $('#relatorio-estoque-modal').remove();
        $('.modal-backdrop').remove();
    });

    modal.show();
}


function montarOptionsFiltroCategorias(produtos) {
    const mapa = new Map();

    (produtos || []).forEach(p => {
        const id = String(p.categoria_id || '');
        const nome = p.categoria || p.categoria_nome || '';

        if (id && nome) {
            mapa.set(id, nome);
        }
    });

    return Array.from(mapa.entries())
        .sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))
        .map(([id, nome]) => `<option value="${id}">${escapeHtml(nome)}</option>`)
        .join('');
}

function filtrarListaProdutosUI(produtos) {
    const termoBruto = String($('#buscaProduto').val() || '').trim();
    const termo = normalizarTexto(termoBruto);
    const termoDigits = termoBruto.replace(/\D/g, '');
    const categoriaId = String($('#filtroCategoriaProduto').val() || '');

    return (produtos || []).filter(p => {
        // HOTFIX MIB-4.0.1 — com texto, a busca tipada vem do MIB; aqui só aplica categoria
        // (e fallback local quando SearchSDK indisponível).
        const bateBusca = !termo || produtoCorrespondeBuscaInteligente(p, termo, termoDigits);

        const bateCategoria =
            !categoriaId || String(p.categoria_id || '') === categoriaId;

        return bateBusca && bateCategoria;
    });
}

/** Fallback legado — somente se SearchService/SDK falhar. */
function filtrarListaProdutosFallbackLocal(produtos) {
    return filtrarListaProdutosUI(produtos);
}

function produtoCorrespondeBuscaInteligente(produto, termoNormalizado, termoDigits) {
    if (!termoNormalizado) return true;

    const camposTexto = [
        produto.nome,
        produto.nome_busca,
        produto.descricao,
        produto.observacoes,
        produto.codigo,
        produto.codigo_barras,
        produto.plu,
        produto.categoria,
        produto.categoria_nome,
        produto.marca,
        produto.fornecedor
    ];

    if (camposTexto.some((campo) => campo && normalizarTexto(campo).includes(termoNormalizado))) {
        return true;
    }

    if (termoDigits) {
        const plu = String(produto.plu || '').replace(/\D/g, '');
        const codigo = String(produto.codigo || '').replace(/\D/g, '');
        const barras = String(produto.codigo_barras || '').replace(/\D/g, '');
        if (
            (plu && plu.includes(termoDigits))
            || (codigo && codigo.includes(termoDigits))
            || (barras && barras.includes(termoDigits))
            || String(produto.id || '') === termoDigits
        ) {
            return true;
        }
    }

    return false;
}

function formatarNomeProdutoComPlu(produto) {
    const nome = escapeHtml(produto?.nome || '');
    const plu = String(produto?.plu || '').trim();
    if (!plu) return nome;
    return `<span class="text-muted small me-1">[${escapeHtml(plu)}]</span>${nome}`;
}

function expandirNosArvoreParaLista(produtos) {
    const estado = obterEstadoArvoreProdutos();
    montarArvoreProdutos(produtos).forEach((categoria) => {
        estado.categorias[categoria.key] = true;
        categoria.subcategorias.forEach((sub) => {
            estado.subcategorias[chaveSubcategoriaEstado(categoria.key, sub.key)] = true;
        });
    });
}

function aplicarFiltrosProdutos(produtos, opcoes = {}) {
    const termo = String($('#buscaProduto').val() || '').trim();
    const categoriaId = String($('#filtroCategoriaProduto').val() || '');
    const origemMib = opcoes.origem === 'mib';
    const fallbackLocal = opcoes.fallbackLocal === true;

    let filtrados;
    if (!termo) {
        // Restaura árvore original (apenas filtro de categoria, se houver)
        filtrados = (produtos || []).filter((p) =>
            !categoriaId || String(p.categoria_id || '') === categoriaId
        );
    } else if (origemMib) {
        // Hits já vieram do MIB — só categoria
        filtrados = (produtos || []).filter((p) =>
            !categoriaId || String(p.categoria_id || '') === categoriaId
        );
    } else if (fallbackLocal) {
        filtrados = filtrarListaProdutosFallbackLocal(produtos);
    } else {
        // Sem termo tratado acima; categoria-only
        filtrados = (produtos || []).filter((p) =>
            !categoriaId || String(p.categoria_id || '') === categoriaId
        );
    }

    const filtroAtivo = !!(termo || categoriaId);

    // Com busca/filtro ativo, abre os nós do resultado para o usuário ver os produtos.
    if (filtroAtivo) {
        expandirNosArvoreParaLista(filtrados);
    }

    $('#tabela-produtos-container').hide();
    $('#categorias-container').show();
    renderizarArvoreListagemProdutos(filtrados);
}

/** HOTFIX MIB-4.0.1 — estado da busca tipada via SearchSDK */
const CDS_PRODUTOS_BUSCA_MIB = {
    debounceMs: 300,
    timer: null,
    abort: null,
    seq: 0,
    ultimaMeta: null
};

function obterSdkBuscaProdutos() {
    return window.CdsSearchSDK || window.SearchSDK || null;
}

function setIndicadorBuscaProdutos(ativo) {
    const $icon = $('.cds-prod-lista-header__busca-icon');
    if (!$icon.length) return;
    if (ativo) {
        $icon.removeClass('fa-search').addClass('fa-spinner fa-spin');
        $icon.attr('title', 'Pesquisando…');
    } else {
        $icon.removeClass('fa-spinner fa-spin').addClass('fa-search');
        $icon.removeAttr('title');
    }
}

function enriquecerHitsBuscaProdutos(itens) {
    const cache = window.produtosCache || window.produtosList || [];
    const byId = new Map(cache.map((p) => [Number(p.id), p]));
    const tipoEsperado = window.CDS_PRODUTOS_MODO_LISTAGEM || 'COMERCIAL';
    return (itens || []).filter((hit) => {
        const completo = byId.get(Number(hit.id));
        const tipo = String(hit.tipo_operacional || completo?.tipo_operacional || 'COMERCIAL').toUpperCase();
        return tipo === tipoEsperado;
    }).map((hit) => {
        const full = byId.get(Number(hit.id));
        if (full) {
            return { ...full, mib_score: hit.mib_score, _fonteBusca: hit._fonte || 'mib' };
        }
        return {
            ...hit,
            categoria: hit.categoria || hit.categoria_nome || '',
            categoria_nome: hit.categoria_nome || hit.categoria || '',
            subcategoria: hit.subcategoria || hit.subcategoria_nome || '',
            _fonteBusca: hit._fonte || 'mib'
        };
    });
}

function cancelarBuscaProdutosMib() {
    if (CDS_PRODUTOS_BUSCA_MIB.timer) {
        clearTimeout(CDS_PRODUTOS_BUSCA_MIB.timer);
        CDS_PRODUTOS_BUSCA_MIB.timer = null;
    }
    if (CDS_PRODUTOS_BUSCA_MIB.abort) {
        try { CDS_PRODUTOS_BUSCA_MIB.abort.abort(); } catch (_) { /* ignore */ }
        CDS_PRODUTOS_BUSCA_MIB.abort = null;
    }
}

function restaurarArvoreProdutosOriginal() {
    setIndicadorBuscaProdutos(false);
    CDS_PRODUTOS_BUSCA_MIB.ultimaMeta = null;
    const base = window.produtosCache || window.produtosList || [];
    aplicarFiltrosProdutos(base, { origem: 'arvore' });
}

async function executarBuscaProdutosViaMib(termo) {
    const sdk = obterSdkBuscaProdutos();
    const base = window.produtosCache || window.produtosList || [];
    const seq = ++CDS_PRODUTOS_BUSCA_MIB.seq;

    if (!sdk || typeof sdk.search !== 'function') {
        console.warn('[MIB-4.0.1] SearchSDK indisponível — fallback filtro local');
        aplicarFiltrosProdutos(base, { fallbackLocal: true });
        return;
    }

    if (CDS_PRODUTOS_BUSCA_MIB.abort) {
        try { CDS_PRODUTOS_BUSCA_MIB.abort.abort(); } catch (_) { /* ignore */ }
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    CDS_PRODUTOS_BUSCA_MIB.abort = controller;
    setIndicadorBuscaProdutos(true);

    try {
        const modoFiscal = typeof modoFiscalQueryParam === 'function' ? modoFiscalQueryParam() : '0';
        const resultado = await sdk.search({
            entity: 'produto',
            query: termo,
            limite: 50,
            modo_fiscal: modoFiscal,
            origem: 'erp-cadastro-produtos'
        }, { signal: controller ? controller.signal : undefined });

        if (seq !== CDS_PRODUTOS_BUSCA_MIB.seq) return;

        const itens = enriquecerHitsBuscaProdutos(resultado.itens || []);
        CDS_PRODUTOS_BUSCA_MIB.ultimaMeta = resultado.meta || null;
        aplicarFiltrosProdutos(itens, { origem: 'mib' });
    } catch (err) {
        if (err && (err.name === 'AbortError' || err.code === 'ABORT_ERR')) return;
        console.warn('[MIB-4.0.1] SearchService falhou — fallback filtro local:', err && err.message ? err.message : err);
        if (seq !== CDS_PRODUTOS_BUSCA_MIB.seq) return;
        aplicarFiltrosProdutos(base, { fallbackLocal: true });
    } finally {
        if (seq === CDS_PRODUTOS_BUSCA_MIB.seq) {
            setIndicadorBuscaProdutos(false);
            CDS_PRODUTOS_BUSCA_MIB.abort = null;
        }
    }
}

function agendarBuscaProdutosMib() {
    const termo = String($('#buscaProduto').val() || '').trim();
    cancelarBuscaProdutosMib();

    if (!termo) {
        restaurarArvoreProdutosOriginal();
        return;
    }

    CDS_PRODUTOS_BUSCA_MIB.timer = setTimeout(() => {
        CDS_PRODUTOS_BUSCA_MIB.timer = null;
        executarBuscaProdutosViaMib(termo);
    }, CDS_PRODUTOS_BUSCA_MIB.debounceMs);
}

function onFiltroCategoriaProdutosChange() {
    const termo = String($('#buscaProduto').val() || '').trim();
    if (!termo) {
        restaurarArvoreProdutosOriginal();
        return;
    }
    // Rebusca MIB para aplicar o filtro de categoria sobre hits atualizados
    agendarBuscaProdutosMib();
}

function produtoComEstoqueBaixo(p) {
    return classificarEstoqueProduto(p) === 'estoque_baixo';
}

function produtoProximoMinimo(p) {
    return classificarEstoqueProduto(p) === 'proximo_minimo';
}

function renderProdutoRow(p) {
    const status = obterStatusVisualProduto(p);
    const classes = classesLinhaStatusProduto(status);
    const badges = montarBadgesStatusProduto(p);
    const modoInsumos = window.CDS_PRODUTOS_MODO_LISTAGEM === 'INSUMO';
    const ativo = Number(p.ativo ?? 1) === 1;

    return `
        <tr class="${classes.row}">
            <td class="${classes.text} fw-semibold">${formatarNomeProdutoComPlu(p)}</td>
            <td>${escapeHtml(p.codigo || '')}</td>
            <td>${escapeHtml(p.categoria || p.categoria_nome || '')}</td>
            <td>${escapeHtml(p.unidade || '')}</td>
            <td>${formatCurrency(p.preco_compra || 0)}</td>
            <td>${modoInsumos
                ? `<span class="badge ${ativo ? 'bg-success' : 'bg-secondary'}">${ativo ? 'Ativo' : 'Inativo'}</span>`
                : formatCurrency(p.preco_venda || 0)}</td>
            <td class="${classes.estoque}">
                ${formatarColunaEstoqueLista(p)}
                ${badges}
            </td>
            <td>
                <button class="btn btn-sm btn-info" onclick="viewProduto(${p.id})">
                    <i class="fas fa-eye"></i>
                </button>
                <button class="btn btn-sm btn-warning" onclick="editProduto(${p.id})">
                    <i class="fas fa-edit"></i>
                </button>
                ${modoInsumos ? `
                <button class="btn btn-sm ${ativo ? 'btn-outline-secondary' : 'btn-outline-success'}"
                    onclick="alterarStatusInsumo(${p.id}, ${ativo ? 0 : 1})"
                    title="${ativo ? 'Inativar' : 'Ativar'} insumo">
                    <i class="fas ${ativo ? 'fa-ban' : 'fa-check'}"></i>
                </button>
                ` : ''}
                ${podeAjustarEstoque() ? `
                <button class="btn btn-sm btn-success" onclick="abrirModalAjustarEstoque(${p.id})" title="Ajustar Estoque">
                    <i class="fas fa-boxes"></i>
                </button>
                ` : ''}
                <button class="btn btn-sm btn-danger" onclick="deleteProduto(${p.id})">
                    <i class="fas fa-trash"></i>
                </button>
                <button class="btn btn-sm btn-secondary" onclick="historicoProduto(${p.id})">
                    <i class="fas fa-history"></i>
                </button>
            </td>
        </tr>
    `;
}

const PRODUTOS_SEM_CATEGORIA = 'Sem Categoria';
const PRODUTOS_SEM_SUBCATEGORIA = 'Sem Subcategoria';
const PRODUTOS_ARVORE_ANIM_MS = 150;

function obterEstadoArvoreProdutos() {
    if (!window._produtosArvoreEstado) {
        window._produtosArvoreEstado = {
            categorias: Object.create(null),
            subcategorias: Object.create(null)
        };
    }
    return window._produtosArvoreEstado;
}

function resetarEstadoArvoreProdutos() {
    window._produtosArvoreEstado = {
        categorias: Object.create(null),
        subcategorias: Object.create(null)
    };
}

function escapeAttrProdutos(valor) {
    return String(valor ?? '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function obterNomeCategoriaListagem(produto) {
    const nome = String(produto.categoria || produto.categoria_nome || '').trim();
    return nome || PRODUTOS_SEM_CATEGORIA;
}

function obterNomeSubcategoriaListagem(produto) {
    const nome = String(produto.subcategoria || produto.subcategoria_nome || '').trim();
    return nome || PRODUTOS_SEM_SUBCATEGORIA;
}

function chaveCategoriaListagem(produto) {
    const id = String(produto.categoria_id || '').trim();
    if (id) return `id:${id}`;
    return `nome:${obterNomeCategoriaListagem(produto)}`;
}

function chaveSubcategoriaListagem(produto) {
    const id = String(produto.subcategoria_id || '').trim();
    if (id) return `id:${id}`;
    return `nome:${obterNomeSubcategoriaListagem(produto)}`;
}

function chaveSubcategoriaEstado(catKey, subKey) {
    return `${catKey}::${subKey}`;
}

function montarBadgesContagemListagem(count, countProximo, countBaixo) {
    return `
        <span class="cds-prod-tree__badges">
            <span class="badge bg-primary cds-prod-tree__badge">${count}</span>
            ${countProximo > 0 ? `<span class="badge bg-warning text-dark cds-prod-tree__badge" title="Próximo do estoque mínimo">${countProximo} próx.</span>` : ''}
            ${countBaixo > 0 ? `<span class="badge bg-danger cds-prod-tree__badge" title="Estoque no mínimo ou abaixo">${countBaixo} baixo</span>` : ''}
        </span>
    `;
}

function montarArvoreProdutos(produtos) {
    const categoriasMap = new Map();

    (produtos || []).forEach((produto) => {
        const catKey = chaveCategoriaListagem(produto);
        const catNome = obterNomeCategoriaListagem(produto);
        const subKey = chaveSubcategoriaListagem(produto);
        const subNome = obterNomeSubcategoriaListagem(produto);

        if (!categoriasMap.has(catKey)) {
            categoriasMap.set(catKey, {
                key: catKey,
                nome: catNome,
                itens: [],
                subcategoriasMap: new Map()
            });
        }

        const categoria = categoriasMap.get(catKey);
        categoria.itens.push(produto);

        if (!categoria.subcategoriasMap.has(subKey)) {
            categoria.subcategoriasMap.set(subKey, {
                key: subKey,
                nome: subNome,
                produtos: []
            });
        }

        categoria.subcategoriasMap.get(subKey).produtos.push(produto);
    });

    return Array.from(categoriasMap.values())
        .map((categoria) => {
            const subcategorias = Array.from(categoria.subcategoriasMap.values())
                .map((sub) => {
                    const produtosOrdenados = sub.produtos
                        .slice()
                        .sort((a, b) => String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR'));
                    return {
                        key: sub.key,
                        nome: sub.nome,
                        produtos: produtosOrdenados,
                        count: produtosOrdenados.length,
                        countBaixo: produtosOrdenados.filter((p) => produtoComEstoqueBaixo(p)).length,
                        countProximo: produtosOrdenados.filter((p) => produtoProximoMinimo(p)).length
                    };
                })
                .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

            return {
                key: categoria.key,
                nome: categoria.nome,
                count: categoria.itens.length,
                countBaixo: categoria.itens.filter((p) => produtoComEstoqueBaixo(p)).length,
                countProximo: categoria.itens.filter((p) => produtoProximoMinimo(p)).length,
                subcategorias
            };
        })
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

function encontrarCategoriaArvore(produtos, catKey) {
    return montarArvoreProdutos(produtos).find((cat) => cat.key === catKey) || null;
}

function encontrarSubcategoriaArvore(produtos, catKey, subKey) {
    const categoria = encontrarCategoriaArvore(produtos, catKey);
    if (!categoria) return null;
    return categoria.subcategorias.find((sub) => sub.key === subKey) || null;
}

function renderCabecalhoCategoriaArvore(categoria, aberta) {
    const chevron = aberta ? '▼' : '►';
    return `
        <div class="cds-prod-tree__categoria-header categoria-toggle" role="button" tabindex="0" aria-expanded="${aberta ? 'true' : 'false'}">
            <span class="cds-prod-tree__categoria-title">
                <span class="cds-prod-tree__chevron">${chevron}</span>
                <span class="cds-prod-tree__icon cds-prod-tree__icon--cat" aria-hidden="true">📁</span>
                <span class="cds-prod-tree__name">${escapeHtml(categoria.nome)}</span>
            </span>
            ${montarBadgesContagemListagem(categoria.count, categoria.countProximo, categoria.countBaixo)}
        </div>
    `;
}

function renderCabecalhoSubcategoriaArvore(sub, aberta) {
    const chevron = aberta ? '▼' : '►';
    return `
        <div class="cds-prod-tree__subcategoria-header subcategoria-toggle" role="button" tabindex="0" aria-expanded="${aberta ? 'true' : 'false'}">
            <span class="cds-prod-tree__subcategoria-title">
                <span class="cds-prod-tree__chevron">${chevron}</span>
                <span class="cds-prod-tree__icon cds-prod-tree__icon--sub" aria-hidden="true">📂</span>
                <span class="cds-prod-tree__name">${escapeHtml(sub.nome)}</span>
            </span>
            ${montarBadgesContagemListagem(sub.count, sub.countProximo, sub.countBaixo)}
        </div>
    `;
}

function renderTabelaProdutosArvore(produtos) {
    return `
        <div class="cds-prod-tree__table-wrap table-responsive">
            <table class="table table-striped table-hover mb-0">
                <thead>
                    <tr>
                        <th>Nome</th>
                        <th>Código</th>
                        <th>Categoria</th>
                        <th>Unidade</th>
                        <th>Preço Compra</th>
                        <th>Preço Venda</th>
                        <th>${tituloColunaEstoqueLista()}</th>
                        <th>Ações</th>
                    </tr>
                </thead>
                <tbody>
                    ${(produtos || []).map((p) => renderProdutoRow(p)).join('')}
                </tbody>
            </table>
        </div>
    `;
}

function renderHtmlSubcategoriasArvore(categoria) {
    const estado = obterEstadoArvoreProdutos();

    return (categoria.subcategorias || []).map((sub) => {
        const subEstadoKey = chaveSubcategoriaEstado(categoria.key, sub.key);
        const subAberta = !!estado.subcategorias[subEstadoKey];
        const produtosHtml = subAberta ? renderTabelaProdutosArvore(sub.produtos) : '';

        return `
            <div class="cds-prod-tree__subcategoria subcategoria-card" data-cat-key="${escapeAttrProdutos(categoria.key)}" data-sub-key="${escapeAttrProdutos(sub.key)}">
                ${renderCabecalhoSubcategoriaArvore(sub, subAberta)}
                <div class="cds-prod-tree__subcategoria-body subcategoria-body" ${subAberta ? '' : 'style="display: none;"'}>
                    ${produtosHtml}
                </div>
            </div>
        `;
    }).join('');
}

function renderHtmlArvoreListagemProdutos(produtos) {
    const arvore = montarArvoreProdutos(produtos);
    const estado = obterEstadoArvoreProdutos();

    if (!arvore.length) {
        return '<div class="alert alert-warning mb-0">Nenhum produto encontrado.</div>';
    }

    return arvore.map((categoria) => {
        const catAberta = !!estado.categorias[categoria.key];
        const subHtml = catAberta ? renderHtmlSubcategoriasArvore(categoria) : '';

        return `
            <div class="cds-prod-tree__categoria categoria-card" data-cat-key="${escapeAttrProdutos(categoria.key)}">
                ${renderCabecalhoCategoriaArvore(categoria, catAberta)}
                <div class="cds-prod-tree__categoria-body categoria-body" ${catAberta ? '' : 'style="display: none;"'}>
                    ${subHtml}
                </div>
            </div>
        `;
    }).join('');
}

function sincronizarCabecalhoCategoria($card, categoria, aberta) {
    $card.children('.cds-prod-tree__categoria-header, .categoria-toggle').first()
        .replaceWith(renderCabecalhoCategoriaArvore(categoria, aberta));
}

function sincronizarCabecalhoSubcategoria($card, sub, aberta) {
    $card.children('.cds-prod-tree__subcategoria-header, .subcategoria-toggle').first()
        .replaceWith(renderCabecalhoSubcategoriaArvore(sub, aberta));
}

function bindEventosArvoreListagemProdutos() {
    const $container = $('#categorias-container');
    $container.off('click.arvoreProdutos keydown.arvoreProdutos');

    $container.on('click.arvoreProdutos', '.categoria-toggle', function (e) {
        e.preventDefault();
        const $card = $(this).closest('.categoria-card');
        const catKey = String($card.attr('data-cat-key') || '');
        if (!catKey) return;

        const estado = obterEstadoArvoreProdutos();
        const abrindo = !estado.categorias[catKey];
        estado.categorias[catKey] = abrindo;

        const categoria = encontrarCategoriaArvore(window._produtosArvoreListaAtual || [], catKey);
        if (!categoria) return;

        const $body = $card.children('.categoria-body');
        sincronizarCabecalhoCategoria($card, categoria, abrindo);

        if (abrindo) {
            $body.stop(true, true).html(renderHtmlSubcategoriasArvore(categoria)).hide().slideDown(PRODUTOS_ARVORE_ANIM_MS);
        } else {
            $body.stop(true, true).slideUp(PRODUTOS_ARVORE_ANIM_MS, function () {
                $(this).empty();
            });
        }
    });

    $container.on('click.arvoreProdutos', '.subcategoria-toggle', function (e) {
        e.preventDefault();
        e.stopPropagation();
        const $card = $(this).closest('.subcategoria-card');
        const catKey = String($card.attr('data-cat-key') || '');
        const subKey = String($card.attr('data-sub-key') || '');
        if (!catKey || !subKey) return;

        const estado = obterEstadoArvoreProdutos();
        const subEstadoKey = chaveSubcategoriaEstado(catKey, subKey);
        const abrindo = !estado.subcategorias[subEstadoKey];
        estado.subcategorias[subEstadoKey] = abrindo;
        estado.categorias[catKey] = true;

        const sub = encontrarSubcategoriaArvore(window._produtosArvoreListaAtual || [], catKey, subKey);
        if (!sub) return;

        const $body = $card.children('.subcategoria-body');
        sincronizarCabecalhoSubcategoria($card, sub, abrindo);

        if (abrindo) {
            $body.stop(true, true).html(renderTabelaProdutosArvore(sub.produtos)).hide().slideDown(PRODUTOS_ARVORE_ANIM_MS);
        } else {
            $body.stop(true, true).slideUp(PRODUTOS_ARVORE_ANIM_MS, function () {
                $(this).empty();
            });
        }
    });

    $container.on('keydown.arvoreProdutos', '.categoria-toggle, .subcategoria-toggle', function (e) {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        $(this).trigger('click');
    });
}

function renderizarArvoreListagemProdutos(produtos) {
    window._produtosArvoreListaAtual = produtos || [];
    const $container = $('#categorias-container');
    $container.addClass('cds-prod-tree');
    $container.html(renderHtmlArvoreListagemProdutos(window._produtosArvoreListaAtual));
    bindEventosArvoreListagemProdutos();
}

/** @deprecated Mantido para compatibilidade — a listagem usa a árvore recolhível. */
function renderProdutosAgrupados(produtos) {
    expandirNosArvoreParaLista(produtos || []);
    return renderHtmlArvoreListagemProdutos(produtos || []);
}

function gerarRelatorioEstoque() {
    showRelatorioEstoqueProdutos();
}

// Renderiza listagem de produtos
function renderProdutos(produtos) {
    window.produtosCache = produtos;
    window.produtosOriginais = produtos;
    resetarEstadoArvoreProdutos();
    const modoInsumos = window.CDS_PRODUTOS_MODO_LISTAGEM === 'INSUMO';
    const shell = (typeof CdsPageShell !== 'undefined' && CdsPageShell.renderHeader)
        ? CdsPageShell.renderHeader({ page: modoInsumos ? 'insumos' : 'produtos' })
        : '';
    const html = `
        ${shell}
        ${modoInsumos ? '' : `<div class="row mb-3 g-3">
            <div class="col-md-6 col-lg-4">
                <div class="card mb-0 border-danger h-100" id="cardEstoqueBaixoProdutos">
                    <div class="card-header d-flex justify-content-between align-items-center flex-wrap gap-2 bg-danger bg-opacity-10">
                        <strong class="text-danger"><i class="fas fa-exclamation-triangle me-2"></i>Alertas de estoque</strong>
                        <button type="button" class="btn btn-sm btn-outline-danger" onclick="carregarEstoqueBaixoProdutos()">
                            <i class="fas fa-sync-alt"></i> Atualizar
                        </button>
                    </div>
                    <div class="card-body" id="listaEstoqueBaixoProdutos">
                        <div class="text-muted">Carregando...</div>
                    </div>
                </div>
            </div>
            <div class="col-md-6 col-lg-4">
                <div class="card-dashboard card-vencimentos h-100" id="cardVencimentosProdutos">
                    <div class="card-icon">⏰</div>
                    <div class="card-info">
                        <h3>Vencimentos</h3>
                        <p>
                            <strong id="qtdProdutosVencidos">0</strong> vencidos |
                            <strong id="qtdProdutosProximos">0</strong> próximos
                        </p>
                        <button type="button" class="btn btn-warning btn-sm" onclick="abrirModalVencimentosProdutos()">
                            Ver produtos
                        </button>
                    </div>
                </div>
            </div>
            <div class="col-md-6 col-lg-4">
                <div class="card-dashboard card-promocoes h-100" id="cardPromocoesProdutos">
                    <div class="card-icon">🎯</div>
                    <div class="card-info">
                        <h3>Promoções Inteligentes</h3>
                        <p>
                            <strong id="qtdSugestoesProdutos">0</strong> sugestões |
                            <strong id="qtdPromocoesProdutos">0</strong> ativas
                        </p>
                        <button type="button" class="btn btn-info btn-sm" onclick="abrirModalPromocoesProdutos()">
                            Ver Sugestões
                        </button>
                    </div>
                </div>
            </div>
        </div>`}
        <div class="card cds-prod-lista" id="cdsProdLista" data-cds-prod-visualizacao="default">
            <div class="card-header cds-prod-lista-header">
                <div class="cds-prod-lista-header__top">
                    <div class="cds-prod-lista-header__title">
                        <i class="fas ${modoInsumos ? 'fa-boxes-stacked' : 'fa-box'}"></i>
                        ${modoInsumos ? 'Lista de Insumos' : 'Lista de Produtos'}
                    </div>
                    <div class="cds-prod-lista-header__actions">
                        ${modoInsumos ? '' : `<button type="button" class="btn btn-secondary btn-sm" onclick="gerarRelatorioEstoque()">
                            <i class="fas fa-list"></i> Relatório de estoque
                        </button>`}
                        <button type="button" class="btn btn-primary btn-sm" onclick="showProdutoModal()">
                            <i class="fas fa-plus"></i> ${modoInsumos ? 'Novo Insumo' : 'Novo Produto'}
                        </button>
                    </div>
                </div>
                <div class="cds-prod-lista-header__filters">
                    <div class="cds-prod-lista-header__busca">
                        <i class="fas fa-search cds-prod-lista-header__busca-icon" aria-hidden="true"></i>
                        <input
                            type="text"
                            class="form-control form-control-sm"
                            id="buscaProduto"
                            placeholder="Buscar por nome, PLU, código ou código de barras..."
                            aria-label="Buscar produtos"
                            autocomplete="off"
                        >
                    </div>
                    <select
                        class="form-select form-select-sm cds-prod-lista-header__categoria"
                        id="filtroCategoriaProduto"
                        aria-label="Filtrar por categoria"
                    >
                        <option value="">Todas as categorias</option>
                        ${montarOptionsFiltroCategorias(produtos)}
                    </select>
                    <div class="cds-prod-lista-header__zoom" role="group" aria-label="Tamanho da visualização">
                        <button type="button" class="btn btn-outline-secondary btn-sm" id="btnProdutosZoomPadrao" title="Tamanho padrão" aria-label="Tamanho padrão">A Padrão</button>
                        <button type="button" class="btn btn-outline-secondary btn-sm" id="btnProdutosZoomMais" title="Aumentar visualização" aria-label="Aumentar visualização">A+</button>
                        <button type="button" class="btn btn-outline-secondary btn-sm" id="btnProdutosZoomMenos" title="Diminuir visualização" aria-label="Diminuir visualização">A−</button>
                    </div>
                </div>
            </div>

            <div class="card-body">
                <div class="alert alert-info py-2 mb-3">
                    <i class="fas fa-info-circle me-2"></i>
                    Expanda a categoria e a subcategoria para ver os produtos. Use a busca acima para pesquisar em todos os produtos.
                </div>
                <div class="d-flex flex-wrap gap-3 mb-3 small">
                    <span><span class="d-inline-block rounded px-2 py-1 bg-warning">&nbsp;</span> Amarelo: próximo do mínimo ou do vencimento</span>
                    <span><span class="d-inline-block rounded px-2 py-1 bg-danger">&nbsp;</span> Vermelho: estoque no mínimo ou abaixo / vencido</span>
                </div>
                <div id="categorias-container" class="cds-prod-tree"></div>
                <div class="table-responsive" id="tabela-produtos-container" style="display: none;">
                    <table class="table table-striped table-hover">
                        <thead>
                            <tr>
                                <th>Nome</th>
                                <th>Código</th>
                                <th>Categoria</th>
                                <th>Unidade</th>
                                <th>${modoInsumos ? 'Custo / Compra' : 'Preço Compra'}</th>
                                <th>${modoInsumos ? 'Situação' : 'Preço Venda'}</th>
                                <th>${tituloColunaEstoqueLista()}</th>
                                <th>Ações</th>
                            </tr>
                        </thead>
                        <tbody id="produtos-tbody">
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    `;

    $('#page-content').html(html);

    $('#buscaProduto').on('input', function () {
        agendarBuscaProdutosMib();
    });
    $('#filtroCategoriaProduto').on('change', function () {
        onFiltroCategoriaProdutosChange();
    });

    inicializarZoomListagemProdutos();

    carregarCategoriasProdutos();
    if (!modoInsumos) {
        inicializarCardEstoqueBaixo();
        inicializarModalVencimentosProdutos();
        carregarVencimentosProdutos();
        carregarDashboardPromocoes();
    }
}

/** Sprint UX-01 — densidade visual da listagem (somente CSS + localStorage). */
const CDS_PRODUTOS_VISUALIZACAO_KEY = 'cds_produtos_visualizacao';
const CDS_PRODUTOS_VISUALIZACAO_MODOS = ['default', 'medium', 'large'];

function lerPreferenciaVisualizacaoProdutos() {
    try {
        const raw = String(localStorage.getItem(CDS_PRODUTOS_VISUALIZACAO_KEY) || 'default').toLowerCase();
        return CDS_PRODUTOS_VISUALIZACAO_MODOS.includes(raw) ? raw : 'default';
    } catch (_) {
        return 'default';
    }
}

function salvarPreferenciaVisualizacaoProdutos(modo) {
    try {
        localStorage.setItem(CDS_PRODUTOS_VISUALIZACAO_KEY, modo);
    } catch (_) { /* ignore */ }
}

function aplicarVisualizacaoProdutos(modo) {
    const normalizado = CDS_PRODUTOS_VISUALIZACAO_MODOS.includes(modo) ? modo : 'default';
    const $root = $('#cdsProdLista');
    if (!$root.length) return normalizado;

    $root.attr('data-cds-prod-visualizacao', normalizado);

    const idx = CDS_PRODUTOS_VISUALIZACAO_MODOS.indexOf(normalizado);
    $('#btnProdutosZoomPadrao').toggleClass('is-active', normalizado === 'default');
    $('#btnProdutosZoomMais').prop('disabled', idx >= CDS_PRODUTOS_VISUALIZACAO_MODOS.length - 1);
    $('#btnProdutosZoomMenos').prop('disabled', idx <= 0);

    return normalizado;
}

function inicializarZoomListagemProdutos() {
    const atual = aplicarVisualizacaoProdutos(lerPreferenciaVisualizacaoProdutos());
    salvarPreferenciaVisualizacaoProdutos(atual);

    $('#btnProdutosZoomPadrao').off('click.prodZoom').on('click.prodZoom', function () {
        const modo = aplicarVisualizacaoProdutos('default');
        salvarPreferenciaVisualizacaoProdutos(modo);
    });

    $('#btnProdutosZoomMais').off('click.prodZoom').on('click.prodZoom', function () {
        const atualIdx = CDS_PRODUTOS_VISUALIZACAO_MODOS.indexOf(lerPreferenciaVisualizacaoProdutos());
        const proximo = CDS_PRODUTOS_VISUALIZACAO_MODOS[Math.min(atualIdx + 1, CDS_PRODUTOS_VISUALIZACAO_MODOS.length - 1)];
        const modo = aplicarVisualizacaoProdutos(proximo);
        salvarPreferenciaVisualizacaoProdutos(modo);
    });

    $('#btnProdutosZoomMenos').off('click.prodZoom').on('click.prodZoom', function () {
        const atualIdx = CDS_PRODUTOS_VISUALIZACAO_MODOS.indexOf(lerPreferenciaVisualizacaoProdutos());
        const anterior = CDS_PRODUTOS_VISUALIZACAO_MODOS[Math.max(atualIdx - 1, 0)];
        const modo = aplicarVisualizacaoProdutos(anterior);
        salvarPreferenciaVisualizacaoProdutos(modo);
    });
}

function renderCategoriasProdutos(produtos) {
    return renderHtmlArvoreListagemProdutos(produtos || []);
}

function carregarCategoriasProdutos() {
    const termo = String($('#buscaProduto').val() || '').trim();
    if (termo) agendarBuscaProdutosMib();
    else restaurarArvoreProdutosOriginal();
}

function toggleProdutosCategoriaMenu(categoriaId) {
    const catKey = categoriaId != null && String(categoriaId).trim() !== ''
        ? `id:${categoriaId}`
        : '';
    if (!catKey) return;

    const estado = obterEstadoArvoreProdutos();
    estado.categorias[catKey] = !estado.categorias[catKey];
    renderizarArvoreListagemProdutos(window._produtosArvoreListaAtual || window.produtosCache || []);
}

function renderProdutosRows(produtos) {
    if (!produtos || produtos.length === 0) {
        return '<tr><td colspan="8" class="text-center">Nenhum produto cadastrado</td></tr>';
    }

    return produtos.map((p) => renderProdutoRow(p)).join('');
}


// Abre modal de produto
function unidadesFichaTecnicaOpcoes(selecionada) {
    const unidades = ['UN', 'KG', 'G', 'L', 'ML', 'M', 'CM', 'M2', 'M3', 'PACOTE', 'CAIXA', 'FARDO', 'SACO', 'LATA', 'BALDE'];
    const sel = String(selecionada || 'UN').toUpperCase();
    return unidades.map((u) => `<option value="${u}" ${sel === u ? 'selected' : ''}>${u}</option>`).join('');
}

function linhaFichaTecnicaHtml(item, insumos) {
    const insumoId = String(item.insumo_id || '');
    const classificacao = String(item.classificacao_comercial || 'OBRIGATORIO_OCULTO').toUpperCase();
    const adicional = classificacao === 'OPCIONAL_COM_ADICIONAL';
    const opcoes = (insumos || []).map((i) => (
        `<option value="${i.id}" ${String(i.id) === insumoId ? 'selected' : ''}>${escapeHtml(i.nome || ('#' + i.id))}</option>`
    )).join('');
    return `
        <tr>
            <td>
                <select class="form-control form-control-sm ficha-insumo">
                    <option value="">Selecione um insumo</option>
                    ${opcoes}
                </select>
            </td>
            <td><input type="number" min="0.0001" step="0.0001" class="form-control form-control-sm ficha-qtd" value="${item.quantidade != null ? item.quantidade : ''}"></td>
            <td><select class="form-control form-control-sm ficha-un">${unidadesFichaTecnicaOpcoes(item.unidade || 'UN')}</select></td>
            <td>
                <select class="form-control form-control-sm ficha-classificacao">
                    <option value="OBRIGATORIO_OCULTO" ${classificacao === 'OBRIGATORIO_OCULTO' ? 'selected' : ''}>Obrigatório (não exibir)</option>
                    <option value="OPCIONAL" ${classificacao === 'OPCIONAL' ? 'selected' : ''}>Opcional</option>
                    <option value="OPCIONAL_COM_ADICIONAL" ${adicional ? 'selected' : ''}>Opcional com adicional</option>
                </select>
            </td>
            <td><input type="number" min="0.01" step="0.01" class="form-control form-control-sm ficha-adicional" value="${adicional ? Number(item.preco_adicional || 0) : ''}" ${adicional ? '' : 'disabled'}></td>
            <td><button type="button" class="btn btn-outline-danger btn-sm btn-remover-ficha-item" title="Remover">×</button></td>
        </tr>
    `;
}

function coletarFichaTecnicaItens() {
    const itens = [];
    $('#fichaTecnicaItensBody tr').each(function () {
        const insumo_id = Number($(this).find('.ficha-insumo').val());
        const quantidade = Number($(this).find('.ficha-qtd').val());
        const unidade = ($(this).find('.ficha-un').val() || 'UN').trim();
        const classificacao_comercial = $(this).find('.ficha-classificacao').val() || 'OBRIGATORIO_OCULTO';
        const preco_adicional = classificacao_comercial === 'OPCIONAL_COM_ADICIONAL'
            ? Number($(this).find('.ficha-adicional').val())
            : 0;
        if (insumo_id) itens.push({ insumo_id, quantidade, unidade, classificacao_comercial, preco_adicional });
    });
    return itens;
}

function sincronizarVisibilidadeFichaTecnica() {
    const comercial = ($('#tipo_operacional').val() || 'COMERCIAL') === 'COMERCIAL';
    $('#cardFichaTecnicaProduto').toggle(comercial);
    const utilizaFicha = $('#utiliza_ficha_tecnica').is(':checked');
    $('#areaComponentesFichaTecnica').toggle(comercial && utilizaFicha);
    $('#permite_personalizacao_ingredientes').prop('disabled', !comercial || !utilizaFicha);
    $('#btnAddFichaTecnicaItem').prop('disabled', !comercial || !utilizaFicha);
}

function inicializarFichaTecnicaCadastro(produto, isEdit) {
    const token = localStorage.getItem('token') || '';
    const $modal = $('#produtoModal');
    $modal.data('fichaTecnicaCarregada', !isEdit || !produto || !produto.id);
    $modal.data('fichaTecnicaAtiva', false);
    $('#utiliza_ficha_tecnica')
        .prop('checked', Boolean(isEdit && produto && Number(produto.utiliza_ficha_tecnica) === 1));
    sincronizarVisibilidadeFichaTecnica();
    $('#tipo_operacional').off('change.ficha03').on('change.ficha03', sincronizarVisibilidadeFichaTecnica);
    $('#utiliza_ficha_tecnica').off('change.ficha03').on('change.ficha03', function () {
        if (!$(this).is(':checked')) {
            $('#permite_personalizacao_ingredientes').prop('checked', false);
        }
        sincronizarVisibilidadeFichaTecnica();
    });
    $('#btnAddFichaTecnicaItem').off('click.ficha03').on('click.ficha03', function () {
        const insumos = $('#produtoModal').data('insumosFicha') || [];
        $('#fichaTecnicaItensBody').append(linhaFichaTecnicaHtml({}, insumos));
    });
    $('#fichaTecnicaItensBody').off('click.ficha03').on('click.ficha03', '.btn-remover-ficha-item', function () {
        $(this).closest('tr').remove();
    });
    $('#fichaTecnicaItensBody').off('change.ficha03', '.ficha-classificacao')
        .on('change.ficha03', '.ficha-classificacao', function () {
            const adicional = $(this).val() === 'OPCIONAL_COM_ADICIONAL';
            const $campo = $(this).closest('tr').find('.ficha-adicional');
            $campo.prop('disabled', !adicional);
            if (!adicional) $campo.val('');
        });
    fetch(`${API_URL}/produtos/catalogo/insumos`, {
        headers: { Authorization: `Bearer ${token}` }
    })
        .then(async (r) => {
            const insumos = await r.json().catch(() => null);
            if (!r.ok) throw new Error((insumos && (insumos.error || insumos.mensagem)) || `Falha ao carregar insumos (HTTP ${r.status}).`);
            if (!Array.isArray(insumos)) throw new Error('Resposta inválida ao carregar insumos.');
            $('#produtoModal').data('insumosFicha', insumos);
            if (!isEdit || !produto || !produto.id) return null;
            return fetch(`${API_URL}/produtos/${produto.id}/ficha-tecnica`, {
                headers: { Authorization: `Bearer ${token}` }
            }).then(async (resposta) => {
                    const ficha = await resposta.json().catch(() => null);
                    if (!resposta.ok) {
                        throw new Error((ficha && (ficha.error || ficha.mensagem))
                            || `Falha ao carregar ficha técnica (HTTP ${resposta.status}).`);
                    }
                    if (!ficha || !Array.isArray(ficha.itens)) {
                        throw new Error('Resposta inválida ao carregar ficha técnica.');
                    }
                    $('#fichaTecnicaItensBody').empty();
                    ficha.itens.forEach((item) => {
                        $('#fichaTecnicaItensBody').append(linhaFichaTecnicaHtml(item, insumos));
                    });
                    const utilizaFicha = Number(ficha.utiliza_ficha_tecnica) === 1;
                    $('#utiliza_ficha_tecnica').prop('checked', utilizaFicha);
                    $('#permite_personalizacao_ingredientes')
                        .prop('checked', utilizaFicha && Number(ficha.permite_personalizacao_ingredientes) === 1);
                    $modal.data('fichaTecnicaAtiva', Number(ficha.ativo) === 1);
                    $modal.data('fichaTecnicaCarregada', true);
                    sincronizarVisibilidadeFichaTecnica();
                });
        })
        .catch((err) => {
            $modal.data('fichaTecnicaCarregada', false);
            showNotification(`Não foi possível carregar a ficha técnica: ${err.message}`, 'danger');
        });
}

function persistirFichaTecnicaCadastro(produtoSalvo, done) {
    const cb = typeof done === 'function' ? done : () => {};
    const tipo = $('#tipo_operacional').val();
    const id = produtoSalvo && produtoSalvo.id;
    if (!id || tipo === 'INSUMO') return cb();
    const $modal = $('#produtoModal');
    if (!$modal.data('fichaTecnicaCarregada')) {
        const err = new Error('Não foi possível carregar a ficha técnica; ela não foi alterada.');
        showNotification(err.message, 'danger');
        return cb(err);
    }
    if (!$('#utiliza_ficha_tecnica').is(':checked')) return cb();
    const itens = coletarFichaTecnicaItens();
    if (itens.length === 0) {
        const err = new Error('Cadastre ao menos um componente válido para utilizar a ficha técnica.');
        showNotification(err.message, 'warning');
        return cb(err);
    }
    $.ajax({
        url: `${API_URL}/produtos/${id}/ficha-tecnica`,
        method: 'PUT',
        contentType: 'application/json',
        headers: { Authorization: 'Bearer ' + (localStorage.getItem('token') || '') },
        data: JSON.stringify({ ativo: itens.length > 0 ? 1 : 0, itens }),
        success: function () {
            $modal.data('fichaTecnicaAtiva', itens.length > 0);
            $modal.data('fichaTecnicaCarregada', true);
            cb();
        },
        error: function (xhr) {
            const msg = (xhr.responseJSON && xhr.responseJSON.error) || 'Erro ao salvar ficha técnica.';
            showNotification(msg, 'danger');
            cb(new Error(msg));
        }
    });
}

// RC4.31.27 — opcoes.origem === 'COMPRA' NÃO substitui #modal-container (preserva Lançamento de Compra)
function showProdutoModal(produto = null, opcoes = {}) {
    const origemCadastro = opcoes && typeof opcoes === 'object' ? (opcoes.origem || null) : null;
    const preservarOutrosModais = origemCadastro === 'COMPRA' || opcoes?.preservarOutrosModais === true;
    const isEdit = produto !== null;
    const tipoOperacionalSolicitado = String(opcoes?.tipo_operacional || '').trim().toUpperCase();
    if (!isEdit && tipoOperacionalSolicitado && !['COMERCIAL', 'INSUMO'].includes(tipoOperacionalSolicitado)) {
        showNotification('Tipo operacional inválido. Selecione Produto Comercial ou Insumo.', 'warning');
        return;
    }
    const paginaProduto = window.CDS_ERP_ACTIVE_PAGE;
    const tipoOperacionalForcado = !isEdit && tipoOperacionalSolicitado
        ? tipoOperacionalSolicitado
        : (paginaProduto === 'insumos'
            ? 'INSUMO'
            : (paginaProduto === 'produtos' ? 'COMERCIAL' : null));
    const tipoOperacionalInicial = tipoOperacionalForcado
        || (isEdit
            ? (String(produto.tipo_operacional || 'COMERCIAL').trim().toUpperCase() === 'INSUMO' ? 'INSUMO' : 'COMERCIAL')
            : 'COMERCIAL');
    const exibirCamposVolumeComercial = tipoOperacionalForcado !== 'INSUMO';
    const entidade = tipoOperacionalForcado === 'INSUMO' ? 'Insumo' : 'Produto';
    const title = `${isEdit ? 'Editar' : 'Novo'} ${entidade}`;
    const lucro = (() => {
        if (!isEdit || !produto) return '';
        if (produto.lucro_percentual !== undefined && produto.lucro_percentual !== null && produto.lucro_percentual !== '') {
            return produto.lucro_percentual;
        }
        const precoCompra = isEdit && produtoEhFracionado(produto)
            ? resolverCustoUnitarioProdutoCadastro(produto)
            : Number(produto.preco_compra || 0);
        const precoVenda = Number(produto.preco_venda || 0);
        if (precoCompra > 0 && precoVenda > 0) {
            return Number((((precoVenda - precoCompra) / precoCompra) * 100).toFixed(2));
        }
        return '';
    })();
    const usaConversaoInicial = isEdit && produtoEhFracionado(produto);
    const custoUnitarioInicial = isEdit && usaConversaoInicial
        ? resolverCustoUnitarioProdutoCadastro(produto)
        : Number(isEdit ? produto.preco_compra : 0);
    const precoCompraInicial = isEdit
        ? formatarCustoUnitarioCadastro(custoUnitarioInicial, usaConversaoInicial)
        : '0';
    const permiteVendaUnidadeInicial = isEdit && Number(produto?.permite_venda_unidade ?? 0) === 1;
    const pesoMedioUnidadeInicial = isEdit ? Number(produto?.peso_medio_unidade ?? 0) : 0;
    const precoUnidadeInicial = isEdit ? Number(produto?.preco_unidade ?? 0) : 0;
    const estoqueTotalInicial = isEdit
        ? Number(produto.estoque_atual ?? (Number(produto.saldo_fiscal || 0) + Number(produto.saldo_nao_fiscal || 0)))
        : 0;

    // Remove modais antigos para evitar conflitos de aria-hidden e IDs duplicados
    $('#produtoModal').remove();
    $('#viewProdutoModal').remove();
    const modalHtml = `
        <div class="modal fade cds-prod-cadastro" id="produtoModal" tabindex="-1" aria-hidden="true"${origemCadastro ? ` data-origem-cadastro="${origemCadastro}"` : ''}>
            <div class="modal-dialog modal-xl modal-dialog-scrollable">
                <div class="modal-content">
                    <div class="modal-header d-flex align-items-center justify-content-between">
                        <h5 class="modal-title mb-0">${title}</h5>
                        <div class="d-flex gap-2">
                            <button type="button" class="btn btn-outline-secondary btn-sm" onclick="minimizarModal('produtoModal')" title="Minimizar">
                                <i class="fas fa-window-minimize"></i>
                            </button>
                            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Fechar"></button>
                        </div>
                    </div>

                    <div class="modal-body">
                        <form id="produtoForm">
                            <input type="hidden" id="produtoId" value="${isEdit ? (produto.id || '') : ''}">

                            <div class="cds-prod-cadastro__stack">

                                <div class="cds-prod-cadastro__card">
                                    <div class="cds-prod-cadastro__card-header">
                                        <span class="cds-prod-cadastro__card-icon" aria-hidden="true">🏷️</span>
                                        <h6 class="cds-prod-cadastro__card-title">Identificação</h6>
                                    </div>
                                    <div class="cds-prod-cadastro__card-body">
                                        <div class="row g-3">
                                            <div class="col-md-3">
                                                <label for="codigo" class="form-label">Código Interno</label>
                                                <input type="text" class="form-control" id="codigo" value="${isEdit ? escapeHtml(produto.codigo || '') : ''}" placeholder="Gerado ao salvar" autocomplete="off">
                                                <div class="form-text">Se não informar, o sistema gera ao salvar. Informe primeiro o código de barras, se houver.</div>
                                            </div>
                                            <div class="col-md-3">
                                                <label for="plu" class="form-label">PLU / Código do item da balança</label>
                                                <input
                                                    type="text"
                                                    class="form-control cds-prod-cadastro__plu"
                                                    id="plu"
                                                    inputmode="numeric"
                                                    maxlength="10"
                                                    placeholder="Ex.: 39"
                                                    value="${isEdit ? escapeHtml(produto.plu || '') : ''}"
                                                    title="Código do item na balança / MGV6 (não é EAN/GTIN). Usado no TXITENS."
                                                >
                                                <div class="form-text">Código do item na balança (MGV6). Não é EAN.</div>
                                            </div>
                                            <div class="col-md-3">
                                                <label for="codigo_barras" class="form-label">Código de Barras</label>
                                                <input type="text" class="form-control" id="codigo_barras" value="${isEdit ? escapeHtml(produto.codigo_barras || '') : ''}">
                                            </div>
                                            <div class="col-12">
                                                <label for="nome" class="form-label">Nome principal *</label>
                                                <input
                                                    type="text"
                                                    class="form-control cds-prod-cadastro__nome"
                                                    id="nome"
                                                    required
                                                    value="${isEdit ? escapeHtml(produto.nome || '') : ''}"
                                                >
                                            </div>
                                            <div class="col-12" data-campo-produto-comercial ${tipoOperacionalInicial === 'INSUMO' ? 'hidden' : ''}>
                                                <label for="nome_comercial" class="form-label">Nome comercial</label>
                                                <input
                                                    type="text"
                                                    class="form-control"
                                                    id="nome_comercial"
                                                    value="${isEdit ? escapeHtml(produto.nome_comercial || '') : ''}"
                                                >
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <div class="cds-prod-cadastro__card" data-campo-setor-destino-kds>
                                    <div class="cds-prod-cadastro__card-header">
                                        <span class="cds-prod-cadastro__card-icon" aria-hidden="true">🍳</span>
                                        <h6 class="cds-prod-cadastro__card-title">Destino no KDS (BAR / COZINHA)</h6>
                                    </div>
                                    <div class="cds-prod-cadastro__card-body">
                                        <div class="row g-3">
                                            <div class="col-md-6">
                                                <label for="setor_destino" class="form-label fw-semibold">Para onde este item vai?</label>
                                                <select class="form-control form-select" id="setor_destino">
                                                    ${(() => {
                                                        const setorAtual = String(
                                                            (isEdit && produto && produto.setor_destino) || 'NENHUM'
                                                        ).trim().toUpperCase();
                                                        const opcoes = [
                                                            { v: 'COZINHA', l: 'COZINHA — aparece no painel da cozinha' },
                                                            { v: 'BAR', l: 'BAR — aparece no painel do bar' },
                                                            { v: 'NENHUM', l: 'NENHUM — não envia ao KDS' }
                                                        ];
                                                        return opcoes.map((op) => (
                                                            `<option value="${op.v}" ${setorAtual === op.v ? 'selected' : ''}>${op.l}</option>`
                                                        )).join('');
                                                    })()}
                                                </select>
                                                <small class="text-muted d-block mt-1">
                                                    Vale para produto e insumo. O valor fica gravado no pedido no momento do envio à cozinha.
                                                </small>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <div class="cds-prod-cadastro__card">
                                    <div class="cds-prod-cadastro__card-header">
                                        <span class="cds-prod-cadastro__card-icon" aria-hidden="true">📁</span>
                                        <h6 class="cds-prod-cadastro__card-title">Classificação</h6>
                                    </div>
                                    <div class="cds-prod-cadastro__card-body">
                                        <div class="row g-3">
                                            <div class="col-md-6">
                                                <label for="tipo_operacional" class="form-label">Tipo operacional</label>
                                                <select class="form-control" id="tipo_operacional">
                                                    <option value="COMERCIAL" ${tipoOperacionalInicial === 'COMERCIAL' ? 'selected' : ''}>Produto comercial</option>
                                                    <option value="INSUMO" ${tipoOperacionalInicial === 'INSUMO' ? 'selected' : ''}>Insumo</option>
                                                </select>
                                                <small class="text-muted">Insumo não aparece no PDV. A ficha técnica vale só para produto comercial.</small>
                                            </div>
                                            <div class="col-md-6">
                                                <label for="categoria_id" class="form-label">Categoria</label>
                                                <div class="input-group">
                                                    <select class="form-control" id="categoria_id">
                                                        <option value="">Carregando...</option>
                                                    </select>
                                                    <button type="button" class="btn btn-outline-success" id="btnCriarCategoriaRapida" title="Criar categoria rapidamente">
                                                        <i class="fas fa-plus"></i>
                                                    </button>
                                                </div>
                                            </div>
                                            <div class="col-md-6">
                                                <label for="subcategoria_id" class="form-label">Subcategoria</label>
                                                <div class="input-group">
                                                    <select class="form-control" id="subcategoria_id">
                                                        <option value="">Selecione uma categoria</option>
                                                    </select>
                                                    <button type="button" class="btn btn-outline-success" id="btnCriarSubcategoriaRapida" title="Criar subcategoria rapidamente" disabled>
                                                        <i class="fas fa-plus"></i>
                                                    </button>
                                                </div>
                                            </div>
                                            <div class="col-md-6">
                                                <label for="marca_smart_input" class="form-label">Marca</label>
                                                <div id="marca_smart_select_host"></div>
                                                <input type="hidden" id="marca_id" value="${isEdit && produto.marca_id ? escapeHtml(String(produto.marca_id)) : ''}">
                                            </div>
                                            <div class="col-md-6 position-relative">
                                                <label for="fornecedor" class="form-label">Fornecedor</label>
                                                <input
                                                    type="text"
                                                    class="form-control"
                                                    id="fornecedor"
                                                    autocomplete="off"
                                                    value="${isEdit ? escapeHtml(produto.fornecedor || '') : ''}"
                                                >
                                                <div
                                                    id="fornecedor-autocomplete"
                                                    class="list-group position-absolute w-100"
                                                    style="z-index: 9999; display: none;"
                                                ></div>
                                            </div>
                                            <div class="col-md-6">
                                                <label for="unidade" class="form-label" id="label_unidade_produto">Unidade Base</label>
                                                <select class="form-control" id="unidade">
                                                    <option value="un" ${isEdit && produto.unidade === 'un' ? 'selected' : ''}>Unidade</option>
                                                    <option value="kg" ${isEdit && produto.unidade === 'kg' ? 'selected' : ''}>Quilograma</option>
                                                    <option value="g" ${isEdit && produto.unidade === 'g' ? 'selected' : ''}>Grama</option>
                                                    <option value="l" ${isEdit && produto.unidade === 'l' ? 'selected' : ''}>Litro</option>
                                                    <option value="ml" ${isEdit && produto.unidade === 'ml' ? 'selected' : ''}>Mililitro</option>
                                                    <option value="mt" ${isEdit && (produto.unidade === 'mt' || produto.unidade === 'm') ? 'selected' : ''}>Metro</option>
                                                    <option value="m2" ${isEdit && produto.unidade === 'm2' ? 'selected' : ''}>Metro Quadrado</option>
                                                    <option value="m3" ${isEdit && produto.unidade === 'm3' ? 'selected' : ''}>Metro Cúbico</option>
                                                </select>
                                                <small class="text-warning d-none" id="avisoUnidadeConversaoCadastro">
                                                    Selecione uma unidade fracionável (KG, MT, LT, M², M³, etc.).
                                                </small>
                                            </div>
                                            ${exibirCamposVolumeComercial ? `
                                            <div class="col-12" data-campo-volume-comercial>
                                                <div class="form-check mb-2">
                                                    <input class="form-check-input" type="checkbox" id="utiliza_volume"
                                                        ${isEdit && Number(produto.utiliza_volume) === 1 ? 'checked' : ''}>
                                                    <label class="form-check-label" for="utiliza_volume">Utiliza volume?</label>
                                                </div>
                                                <div class="row g-3${isEdit && Number(produto.utiliza_volume) === 1 ? '' : ' d-none'}" id="campos_volume_comercial">
                                                    <div class="col-md-6">
                                                        <label for="volume_valor" class="form-label">Volume</label>
                                                        <input type="number" class="form-control" id="volume_valor" min="0.000001" step="any"
                                                            value="${isEdit && Number(produto.utiliza_volume) === 1 ? escapeHtml(String(produto.volume_valor ?? '')) : ''}">
                                                    </div>
                                                    <div class="col-md-6">
                                                        <label for="volume_unidade" class="form-label">Unidade do volume</label>
                                                        <div class="input-group">
                                                            <select class="form-control" id="volume_unidade">
                                                                <option value="">Carregando unidades...</option>
                                                            </select>
                                                            <button type="button" class="btn btn-outline-success" id="btnNovaUnidadeVolume" title="Cadastrar unidade de volume" aria-label="Cadastrar unidade de volume">+</button>
                                                        </div>
                                                        <div id="formNovaUnidadeVolume" class="border rounded p-3 mt-2 d-none">
                                                            <div class="mb-2">
                                                                <label for="nomeNovaUnidadeVolume" class="form-label">Nome da unidade</label>
                                                                <input type="text" class="form-control" id="nomeNovaUnidadeVolume" maxlength="80">
                                                            </div>
                                                            <div class="mb-2">
                                                                <label for="siglaNovaUnidadeVolume" class="form-label">Sigla</label>
                                                                <input type="text" class="form-control" id="siglaNovaUnidadeVolume" maxlength="10" autocomplete="off">
                                                            </div>
                                                            <div class="d-flex gap-2 justify-content-end">
                                                                <button type="button" class="btn btn-outline-secondary btn-sm" id="btnCancelarNovaUnidadeVolume">Cancelar</button>
                                                                <button type="button" class="btn btn-success btn-sm" id="btnSalvarNovaUnidadeVolume">Salvar</button>
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                            ` : ''}
                                            ${typeof ProdutoEmbalagensUI !== 'undefined'
                                                ? ProdutoEmbalagensUI.montarHtmlPainelApresentacoes()
                                                : ''}
                                        </div>
                                    </div>
                                </div>

                                <div class="cds-prod-cadastro__card" id="cardFichaTecnicaProduto">
                                    <div class="cds-prod-cadastro__card-header">
                                        <span class="cds-prod-cadastro__card-icon" aria-hidden="true">🧾</span>
                                        <h6 class="cds-prod-cadastro__card-title">Ficha técnica</h6>
                                    </div>
                                    <div class="cds-prod-cadastro__card-body">
                                        <p class="text-muted small mb-2">Componentes somente insumos. Catálogo compartilhado — a ficha pertence ao produto, não ao CNPJ. Sem personalização, todos os componentes continuam obrigatórios.</p>
                                        <div class="form-check form-switch mb-3">
                                                <input class="form-check-input" type="checkbox" id="utiliza_ficha_tecnica"
                                                    ${isEdit && Number(produto.utiliza_ficha_tecnica) === 1 ? 'checked' : ''}>
                                                <label class="form-check-label" for="utiliza_ficha_tecnica">
                                                    Utiliza ficha técnica
                                                </label>
                                            </div>
                                            <div id="areaComponentesFichaTecnica">
                                            <div class="form-check form-switch mb-3">
                                                <input class="form-check-input" type="checkbox" id="permite_personalizacao_ingredientes"
                                                    ${isEdit && Number(produto.permite_personalizacao_ingredientes) === 1 ? 'checked' : ''}>
                                            <label class="form-check-label" for="permite_personalizacao_ingredientes">
                                                Permitir personalização dos ingredientes no Pedido
                                            </label>
                                            <div class="form-text">Exige ficha ativa e ao menos um ingrediente opcional.</div>
                                        </div>
                                        <div class="table-responsive">
                                            <table class="table table-sm align-middle mb-2">
                                                <thead>
                                                    <tr>
                                                        <th>Insumo</th>
                                                        <th style="width: 140px;">Quantidade</th>
                                                        <th style="width: 140px;">Unidade</th>
                                                        <th style="width: 210px;">Tipo no Pedido</th>
                                                        <th style="width: 120px;">Adicional (R$)</th>
                                                        <th style="width: 48px;"></th>
                                                    </tr>
                                                </thead>
                                                <tbody id="fichaTecnicaItensBody"></tbody>
                                            </table>
                                        </div>
                                        <button type="button" class="btn btn-outline-primary btn-sm" id="btnAddFichaTecnicaItem">Adicionar componente</button>
                                        </div>
                                    </div>
                                </div>

                                <div class="cds-prod-cadastro__card">
                                    <div class="cds-prod-cadastro__card-header">
                                        <span class="cds-prod-cadastro__card-icon" aria-hidden="true">📦</span>
                                        <h6 class="cds-prod-cadastro__card-title">Estoque Inicial</h6>
                                    </div>
                                    <div class="cds-prod-cadastro__card-body">
                                        <div class="row g-3" id="areaCamposEstoqueProduto">
                                            ${montarHtmlCamposEstoqueProduto(produto, isEdit, {
                                                temVendas: Boolean(produto?.tem_vendas)
                                            })}
                                        </div>
                                        <div class="row g-3 mt-1">
                                            <div class="col-md-4">
                                                <label for="estoque_minimo" class="form-label">Estoque Mínimo</label>
                                                <input
                                                    type="number"
                                                    step="${usaConversaoInicial ? '0.001' : '0.01'}"
                                                    class="form-control"
                                                    id="estoque_minimo"
                                                    value="${isEdit ? Number(produto.estoque_minimo || 0) : 0}"
                                                >
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <div class="cds-prod-cadastro__card">
                                    <div class="cds-prod-cadastro__card-header">
                                        <span class="cds-prod-cadastro__card-icon" aria-hidden="true">💰</span>
                                        <h6 class="cds-prod-cadastro__card-title">Preços</h6>
                                    </div>
                                    <div class="cds-prod-cadastro__card-body">
                                        <div class="row g-3">
                                            <div class="col-12" data-campo-insumo-comercializavel ${tipoOperacionalInicial === 'INSUMO' ? '' : 'hidden'}>
                                                <div class="form-check form-switch mb-1">
                                                    <input
                                                        class="form-check-input"
                                                        type="checkbox"
                                                        role="switch"
                                                        id="comercializavel"
                                                        ${isEdit && Number(produto.comercializavel || 0) === 1 ? 'checked' : ''}
                                                    >
                                                    <label class="form-check-label fw-semibold" for="comercializavel">
                                                        Produto comercializável?
                                                    </label>
                                                </div>
                                                <small class="text-muted d-block">
                                                    Ative esta opção quando o insumo também puder ser vendido diretamente ao cliente.
                                                    Ao ativar, será necessário informar o valor de venda.
                                                </small>
                                            </div>
                                            <div class="col-md-3">
                                                <label for="preco_compra" class="form-label" id="label_preco_compra_produto">Custo Unitário</label>
                                                <input
                                                    type="number"
                                                    step="${usaConversaoInicial ? '0.0001' : '0.01'}"
                                                    class="form-control"
                                                    id="preco_compra"
                                                    value="${precoCompraInicial}"
                                                >
                                                <small class="text-muted d-none" id="hint_preco_compra_produto">
                                                    Custo por unidade de venda. Valor Inicial = Quantidade Total × Custo Unitário.
                                                </small>
                                            </div>
                                            <div class="col-md-3">
                                                <label for="valor_total_compra_preview" class="form-label">Valor Inicial do Estoque</label>
                                                <input
                                                    type="text"
                                                    class="form-control bg-light fw-semibold"
                                                    id="valor_total_compra_preview"
                                                    readonly
                                                    value="${formatCurrency((estoqueTotalInicial || 0) * (Number(precoCompraInicial) || 0))}"
                                                >
                                                <small class="text-muted">Quantidade Total × Custo Unitário</small>
                                            </div>
                                            <div class="col-md-3" data-campo-venda-comercial>
                                                <label for="lucro_percentual" class="form-label">
                                                    Markup (%)
                                                    <span class="cds-prod-cadastro__badge-oficial" title="Percentual aplicado sobre o custo.">OFICIAL</span>
                                                </label>
                                                <div class="input-group">
                                                    <input
                                                        type="number"
                                                        step="0.01"
                                                        class="form-control"
                                                        id="lucro_percentual"
                                                        placeholder="%"
                                                        value="${lucro}"
                                                        title="Percentual aplicado sobre o custo."
                                                    >
                                                    <span class="input-group-text">%</span>
                                                </div>
                                            </div>
                                            <div class="col-md-3" data-campo-venda-comercial data-campo-preco-venda-campo>
                                                <label for="preco_venda" class="form-label" id="label_preco_venda">Preço comercial *</label>
                                                <input
                                                    type="number"
                                                    step="0.01"
                                                    class="form-control"
                                                    id="preco_venda"
                                                    required
                                                    value="${isEdit ? Number(produto.preco_venda || 0) : 0}"
                                                >
                                            </div>
                                            <div class="col-md-3" data-campo-produto-comercial ${tipoOperacionalInicial === 'INSUMO' ? 'hidden' : ''}>
                                                <label for="preco_pedido" class="form-label">Preço do Pedido</label>
                                                <input
                                                    type="number"
                                                    step="0.01"
                                                    min="0"
                                                    class="form-control"
                                                    id="preco_pedido"
                                                    value="${isEdit && produto.preco_pedido != null ? Number(produto.preco_pedido) : ''}"
                                                >
                                            </div>
                                            <div class="col-md-3 d-none" id="wrap_valor_embalagem_venda" data-campo-venda-comercial>
                                                <label for="valor_embalagem_venda" class="form-label">Valor de Venda da Embalagem</label>
                                                <input type="text" class="form-control bg-light fw-semibold" id="valor_embalagem_venda" readonly value="R$ 0,00">
                                                <small class="text-muted">Preço unitário × quantidade por embalagem</small>
                                            </div>
                                            <div class="col-md-4" data-campo-venda-comercial>
                                                <label for="valor_total_venda_preview" class="form-label">Valor Total Venda</label>
                                                <input
                                                    type="text"
                                                    class="form-control bg-light fw-semibold text-success"
                                                    id="valor_total_venda_preview"
                                                    readonly
                                                    value="${formatCurrency((estoqueTotalInicial || 0) * (Number(isEdit ? produto.preco_venda : 0) || 0))}"
                                                >
                                                <small class="text-muted">Quantidade Total × Preço de Venda</small>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <div class="cds-prod-cadastro__card cds-prod-cadastro__card--tempo-real" id="area_info_margem_bruta_real" data-campo-venda-comercial>
                                    <div class="cds-prod-cadastro__card-header cds-prod-cadastro__card-header--tempo-real">
                                        <h6 class="cds-prod-cadastro__card-title cds-prod-cadastro__card-title--tempo-real">
                                            Informações em tempo real (não salvas)
                                            <span
                                                class="cds-prod-cadastro__info-icon"
                                                title="Valores calculados automaticamente. Não são gravados no cadastro do produto."
                                                aria-label="Valores calculados automaticamente. Não são gravados no cadastro do produto."
                                            >ⓘ</span>
                                        </h6>
                                    </div>
                                    <div class="cds-prod-cadastro__card-body cds-prod-cadastro__tempo-real-body">
                                        <div class="cds-prod-cadastro__tempo-real-grid cds-prod-cadastro__tempo-real-grid--3">
                                            <div class="cds-prod-cadastro__tempo-real-item cds-prod-cadastro__tempo-real-item--destaque">
                                                <div class="cds-prod-cadastro__tempo-real-label">
                                                    Margem Bruta
                                                    <span class="cds-prod-cadastro__info-icon" title="Percentual do preço de venda que representa o lucro bruto.">ⓘ</span>
                                                </div>
                                                <div class="cds-prod-cadastro__tempo-real-valor cds-prod-cadastro__tempo-real-valor--margem" id="margem_bruta_real_preview">—</div>
                                                <small class="cds-prod-cadastro__tempo-real-hint">Margem calculada sobre o preço atual</small>
                                            </div>
                                            <div class="cds-prod-cadastro__tempo-real-item">
                                                <div class="cds-prod-cadastro__tempo-real-label">
                                                    Lucro Bruto
                                                    <span class="cds-prod-cadastro__info-icon" title="Preço de venda − custo unitário.">ⓘ</span>
                                                </div>
                                                <div class="cds-prod-cadastro__tempo-real-pill cds-prod-cadastro__tempo-real-pill--lucro" id="lucro_bruto_real_preview">—</div>
                                                <small class="cds-prod-cadastro__tempo-real-hint">Lucro por unidade (Preço − Custo)</small>
                                            </div>
                                            <div class="cds-prod-cadastro__tempo-real-item">
                                                <div class="cds-prod-cadastro__tempo-real-label">
                                                    Valor Total Venda
                                                    <span class="cds-prod-cadastro__info-icon" title="Quantidade total × preço de venda.">ⓘ</span>
                                                </div>
                                                <div class="cds-prod-cadastro__tempo-real-pill cds-prod-cadastro__tempo-real-pill--preco" id="valor_total_venda_info_preview">—</div>
                                                <small class="cds-prod-cadastro__tempo-real-hint">Quantidade × Preço de venda</small>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <div class="cds-prod-cadastro__card">
                                    <div class="cds-prod-cadastro__atacado-header">
                                        <h6 class="cds-prod-cadastro__atacado-title">
                                            <span aria-hidden="true">🛒</span> Venda no Atacado
                                        </h6>
                                        <div class="form-check form-switch mb-0">
                                            <input class="form-check-input" type="checkbox" id="venda_atacado" ${isEdit && Number(produto.venda_atacado || 0) === 1 ? 'checked' : ''}>
                                            <label class="form-check-label" for="venda_atacado">ON/OFF</label>
                                        </div>
                                    </div>
                                    <div class="cds-prod-cadastro__card-body" id="areaVendaAtacado" style="display: none;">
                                        <div class="table-responsive">
                                            <table class="table table-sm table-striped mb-2" id="tabelaAtacado">
                                                <thead>
                                                    <tr>
                                                        <th>Quantidade Mínima</th>
                                                        <th>Desconto (%)</th>
                                                        <th>Preço Unitário</th>
                                                        <th></th>
                                                    </tr>
                                                </thead>
                                                <tbody></tbody>
                                            </table>
                                        </div>
                                        <div class="d-flex gap-2">
                                            <button type="button" class="btn btn-success btn-sm" id="btnAdicionarFaixa">+ Adicionar Faixa</button>
                                        </div>
                                    </div>
                                </div>

                                <div class="cds-prod-cadastro__card">
                                    <div class="cds-prod-cadastro__card-header">
                                        <span class="cds-prod-cadastro__card-icon" aria-hidden="true">🧾</span>
                                        <h6 class="cds-prod-cadastro__card-title">Tributação</h6>
                                    </div>
                                    <div class="cds-prod-cadastro__card-body">
                                        <div class="row g-3">
                                            <div class="col-md-3">
                                                <label for="ncm" class="form-label">NCM</label>
                                                <input type="text" class="form-control" id="ncm" value="${isEdit ? escapeHtml(produto.ncm || '') : ''}">
                                            </div>
                                            <div class="col-md-3">
                                                <label for="cfop" class="form-label">CFOP</label>
                                                <input type="text" class="form-control" id="cfop" value="${isEdit ? escapeHtml(produto.cfop || '') : ''}">
                                            </div>
                                            <div class="col-md-3">
                                                <label for="csosn" class="form-label">CSOSN</label>
                                                <input type="text" class="form-control" id="csosn" value="${isEdit ? escapeHtml(produto.csosn || '') : ''}">
                                            </div>
                                            <div class="col-md-3">
                                                <label for="origem" class="form-label">Origem</label>
                                                <input type="number" class="form-control" id="origem" value="${isEdit ? Number(produto.origem || 0) : 0}">
                                            </div>
                                            <div class="col-md-4">
                                                <label for="cest" class="form-label">CEST</label>
                                                <input type="text" class="form-control" id="cest" value="${isEdit ? escapeHtml(produto.cest || '') : ''}">
                                            </div>
                                            <div class="col-md-4">
                                                <label for="aliquota_icms" class="form-label">Alíquota ICMS</label>
                                                <input type="number" step="0.01" class="form-control" id="aliquota_icms" value="${isEdit ? Number(produto.aliquota_icms || 0) : 0}">
                                            </div>
                                            <div class="col-md-4">
                                                <label for="aliquota_pis" class="form-label">Alíquota PIS</label>
                                                <input type="number" step="0.01" class="form-control" id="aliquota_pis" value="${isEdit ? Number(produto.aliquota_pis || 0) : 0}">
                                            </div>
                                            <div class="col-md-4">
                                                <label for="aliquota_cofins" class="form-label">Alíquota COFINS</label>
                                                <input type="number" step="0.01" class="form-control" id="aliquota_cofins" value="${isEdit ? Number(produto.aliquota_cofins || 0) : 0}">
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <div class="cds-prod-cadastro__card">
                                    <div class="cds-prod-cadastro__card-header">
                                        <span class="cds-prod-cadastro__card-icon" aria-hidden="true">⚙️</span>
                                        <h6 class="cds-prod-cadastro__card-title">Configurações</h6>
                                    </div>
                                    <div class="cds-prod-cadastro__card-body">
                                        <div class="row g-3">
                                            <div class="col-12">
                                                <div class="form-check form-switch">
                                                    <input
                                                        class="form-check-input"
                                                        type="checkbox"
                                                        id="produto_fracionado"
                                                        ${isEdit && produtoEhFracionado(produto) ? 'checked' : ''}
                                                    >
                                                    <label class="form-check-label" for="produto_fracionado">
                                                        Produto Pesável / Vendido por Peso
                                                    </label>
                                                </div>
                                                <div class="form-text">Mesmo flag operacional já usado pelo PDV e balanças (produto_fracionado).</div>
                                                <div class="form-check form-switch mt-2">
                                                    <input
                                                        class="form-check-input"
                                                        type="checkbox"
                                                        id="integrar_balanca"
                                                        ${isEdit
                                                          ? (produto.integrar_balanca == null
                                                              ? (produtoEhFracionado(produto) ? 'checked' : '')
                                                              : (Number(produto.integrar_balanca) === 1 ? 'checked' : ''))
                                                          : ''}
                                                    >
                                                    <label class="form-check-label" for="integrar_balanca">
                                                        Integrar com Balança
                                                    </label>
                                                </div>
                                                <div class="form-text">Equivalente ao legado: se marcado, o produto pode ir ao MGV6 (exige PLU).</div>

                                                <!-- RC15.3 — Envio individual para balança (Motor Universal) -->
                                                <div class="border rounded p-3 mt-3 bg-light d-none" id="painelEnvioBalancaProduto" data-produto-ativo="${isEdit && Number(produto.ativo ?? 1) === 1 ? '1' : (isEdit ? '0' : '1')}">
                                                    <div class="d-flex flex-wrap align-items-start justify-content-between gap-2">
                                                        <div>
                                                            <strong class="d-block mb-1">Balança Toledo</strong>
                                                            <div class="small mb-1">
                                                                Status:
                                                                <span id="balancaProdutoStatusApto">🟢 Produto apto para balança</span>
                                                            </div>
                                                            <div class="small mb-1">
                                                                Última sincronização:
                                                                <span id="balancaProdutoUltimaSync">Nunca</span>
                                                            </div>
                                                            <div class="small mb-2">
                                                                Resultado:
                                                                <span id="balancaProdutoResultado" class="text-muted">—</span>
                                                            </div>
                                                            <label for="balancaProdutoEquipamento" class="form-label small mb-1">Equipamento</label>
                                                            <select id="balancaProdutoEquipamento" class="form-select form-select-sm" style="max-width: 360px;"></select>
                                                        </div>
                                                        <div class="text-end">
                                                            <button type="button" class="btn btn-primary btn-sm" id="btnEnviarProdutoBalanca" disabled>
                                                                Enviar para Balança
                                                            </button>
                                                            <button type="button" class="btn btn-outline-secondary btn-sm ms-1" id="btnHistoricoBalancaProduto">
                                                                Histórico
                                                            </button>
                                                            <div class="small mt-2" id="balancaProdutoFeedback" aria-live="polite"></div>
                                                        </div>
                                                    </div>
                                                    <div class="mt-2 d-none" id="balancaProdutoHistoricoBox">
                                                        <div class="small text-muted mb-1">Histórico de sincronização</div>
                                                        <div id="balancaProdutoHistoricoLista" class="small"></div>
                                                    </div>
                                                    <pre class="small bg-dark text-light rounded p-2 mt-2 mb-0 d-none" id="balancaProdutoLog" style="max-height: 140px; overflow: auto; white-space: pre-wrap;"></pre>
                                                </div>

                                                <div class="ms-1 mt-2 d-none" id="painelVendaUnidadeCadastro">
                                                    <div class="form-check form-switch mb-2">
                                                        <input
                                                            class="form-check-input"
                                                            type="checkbox"
                                                            id="permite_venda_unidade"
                                                            ${permiteVendaUnidadeInicial ? 'checked' : ''}
                                                        >
                                                        <label class="form-check-label" for="permite_venda_unidade">
                                                            Permitir venda por unidade
                                                        </label>
                                                    </div>

                                                    <div class="ms-1 d-none" id="painelCamposVendaUnidadeCadastro">
                                                        <div class="row g-3">
                                                            <div class="col-md-6">
                                                                <label for="peso_medio_unidade" class="form-label">Peso médio da unidade (KG)</label>
                                                                <input
                                                                    type="number"
                                                                    step="0.001"
                                                                    min="0"
                                                                    class="form-control"
                                                                    id="peso_medio_unidade"
                                                                    placeholder="Ex.: 0,450"
                                                                    value="${pesoMedioUnidadeInicial > 0 ? pesoMedioUnidadeInicial : ''}"
                                                                >
                                                            </div>
                                                            <div class="col-md-6">
                                                                <label for="preco_unidade" class="form-label">Preço por unidade (R$)</label>
                                                                <input
                                                                    type="number"
                                                                    step="0.01"
                                                                    min="0"
                                                                    class="form-control"
                                                                    id="preco_unidade"
                                                                    placeholder="Ex.: 3,50"
                                                                    value="${precoUnidadeInicial > 0 ? precoUnidadeInicial : ''}"
                                                                >
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>

                                            <div class="col-12">
                                                <div class="form-check form-switch">
                                                    <input
                                                        class="form-check-input"
                                                        type="checkbox"
                                                        id="controla_estoque"
                                                        ${!isEdit || Number(produto.controla_estoque ?? 1) !== 0 ? 'checked' : ''}
                                                    >
                                                    <label class="form-check-label" for="controla_estoque">
                                                        Controla Estoque
                                                    </label>
                                                </div>
                                                <div class="form-text">
                                                    Quando desligado, a venda não valida nem movimenta saldo (útil para açougue, hortifrúti e padaria).
                                                </div>
                                            </div>

                                            <div class="col-12">
                                                <div class="form-check form-switch">
                                                    <input
                                                        class="form-check-input"
                                                        type="checkbox"
                                                        id="controlar_validade"
                                                        ${isEdit && Number(produto.controlar_validade || 0) === 1 ? 'checked' : ''}
                                                    >
                                                    <label class="form-check-label" for="controlar_validade">
                                                        Controlar validade deste produto
                                                    </label>
                                                </div>
                                            </div>

                                            <div class="col-12" id="areaLoteInicial" style="display: none;">
                                                <div class="row g-3 border rounded p-3 bg-info bg-opacity-10">
                                                    <div class="col-md-12">
                                                        <strong>Informações do Lote Inicial</strong>
                                                        <small class="text-muted d-block">Informe a validade do estoque. Em produtos novos ou sem lote, o sistema cria o lote automaticamente.</small>
                                                    </div>
                                                    <div class="col-md-4">
                                                        <label for="data_validade_inicial" class="form-label">Data Validade *</label>
                                                        <input
                                                            type="date"
                                                            id="data_validade_inicial"
                                                            class="form-control"
                                                            value="${isEdit ? (produto.data_validade_inicial || produto.data_validade || '') : ''}"
                                                        >
                                                    </div>
                                                    <div class="col-md-4">
                                                        <label for="dias_alerta_validade" class="form-label">Alertar (dias)</label>
                                                        <input
                                                            type="number"
                                                            id="dias_alerta_validade"
                                                            class="form-control"
                                                            value="${isEdit ? Number(produto.dias_alerta_validade || 30) : 30}"
                                                            min="1"
                                                        >
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <div class="cds-prod-cadastro__rodape">
                                    <div class="cds-prod-cadastro__card">
                                        <div class="cds-prod-cadastro__card-header">
                                            <span class="cds-prod-cadastro__card-icon" aria-hidden="true">📝</span>
                                            <h6 class="cds-prod-cadastro__card-title">Observações</h6>
                                        </div>
                                        <div class="cds-prod-cadastro__card-body">
                                            <textarea
                                                class="form-control"
                                                id="produto_observacoes"
                                                rows="6"
                                                placeholder="Observações do produto (opcional)"
                                            >${isEdit ? escapeHtml(produto.observacoes || '') : ''}</textarea>
                                        </div>
                                    </div>

                                    <div class="cds-prod-cadastro__card">
                                        <div class="cds-prod-cadastro__card-header">
                                            <span class="cds-prod-cadastro__card-icon" aria-hidden="true">🖼️</span>
                                            <h6 class="cds-prod-cadastro__card-title">Imagem do Produto</h6>
                                        </div>
                                        <div class="cds-prod-cadastro__card-body">
                                            <input type="file" id="produto_imagem_input" accept="image/*" class="d-none">
                                            <div class="cds-prod-cadastro__imagem-drop" id="produto_imagem_drop" tabindex="0" role="button" aria-label="Selecionar imagem do produto">
                                                <div id="produto_imagem_placeholder">
                                                    <div class="mb-1">Arraste uma imagem ou clique para selecionar</div>
                                                    <div class="cds-prod-cadastro__hint">Opcional · PNG, JPG, GIF ou WEBP</div>
                                                </div>
                                                <img id="produto_imagem_preview" class="cds-prod-cadastro__imagem-preview d-none" alt="Pré-visualização da imagem do produto">
                                            </div>
                                            <div class="cds-prod-cadastro__imagem-actions">
                                                <button type="button" class="btn btn-sm btn-outline-primary" id="btnProdutoImagemSelecionar">Selecionar</button>
                                                <button type="button" class="btn btn-sm btn-outline-secondary" id="btnProdutoImagemAlterar" disabled>Alterar</button>
                                                <button type="button" class="btn btn-sm btn-outline-danger" id="btnProdutoImagemRemover" disabled>Remover</button>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                            </div>
                        </form>
                    </div>

                    <div class="modal-footer">
                        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancelar</button>
                        <button type="button" class="btn btn-primary" onclick="saveProduto()">Salvar</button>
                    </div>
                </div>
            </div>
        </div>
    `;

    // RC4.31.27 — a partir de Compras, anexa ao body e preserva #modal-container (compra aberta)
    if (preservarOutrosModais) {
        $('body').append(modalHtml);
    } else {
        $('#modal-container').html(modalHtml);
    }

    if (tipoOperacionalForcado) {
        $('#tipo_operacional').val(tipoOperacionalForcado).prop('disabled', true);
    }

    const produtoModalEl = document.getElementById('produtoModal');
    if (produtoModalEl && typeof bootstrap !== 'undefined' && bootstrap.Modal) {
        bootstrap.Modal.getOrCreateInstance(produtoModalEl).show();
    } else {
        $('#produtoModal').modal('show');
    }
    // inicializar armazenamento temporário de faixas (para produto novo)
    const faixasInit = (produto && Array.isArray(produto.atacado_faixas)) ? produto.atacado_faixas : [];
    $('#produtoModal').data('faixasTemp', faixasInit);
    $('#produtoModal').data('temMovimentacoes', Boolean(produto?.tem_movimentacoes));
    $('#produtoModal').data('temVendas', Boolean(produto?.tem_vendas));
    $('#produtoModal').removeData('produtoRecemSalvo');
    $('#produtoModal').removeData('produtoSalvoComSucesso');
    if (origemCadastro) {
        $('#produtoModal').data('origemCadastroProduto', origemCadastro);
    } else {
        $('#produtoModal').removeData('origemCadastroProduto');
    }
    if (isEdit && produto) {
        $('#produtoModal').data('produtoSaldos', {
            saldo_fiscal: produto.saldo_fiscal,
            saldo_nao_fiscal: produto.saldo_nao_fiscal,
            estoque_atual: produto.estoque_atual
        });
    }
    // Remove botão flutuante se existir ao restaurar
    $('#btn-restaurar-produtoModal').remove();

    inicializarCategoriasESubcategorias(produto, isEdit);
    inicializarBotoesCriacaoRapidaCategoriaSubcategoria();
    inicializarMarcasProdutoCadastro(produto, isEdit);
    inicializarAutocompleteFornecedor();
    inicializarCalculoPreco(produto, isEdit);
    inicializarVolumeComercialCadastro();
    inicializarUnidadesVolumeComercialCadastro(produto, isEdit);
    if (typeof ProdutoEmbalagensUI !== 'undefined') {
        ProdutoEmbalagensUI.inicializarApresentacoes(produto);
    }
    inicializarMotorConversaoUnidadesCadastro();
    inicializarVendaUnidadeCadastro(produto, isEdit);
    inicializarVendaAtacado(produto, isEdit);
    inicializarImagemProdutoCadastro(produto, isEdit);
    inicializarFichaTecnicaCadastro(produto, isEdit);

    if (isEdit && produto) {
        $('#controlar_validade').prop('checked', produto.controlar_validade == 1);
        $('#controla_estoque').prop('checked', Number(produto.controla_estoque ?? 1) !== 0);
    } else {
        $('#controlar_validade').prop('checked', false);
        $('#controla_estoque').prop('checked', true);
    }

    inicializarConfirmacaoControlaEstoque();

    // Inicializar controle de visibilidade do lote inicial
    inicializarControleLoteInicial();
    inicializarPreviewEstoqueTotalInicial();
    inicializarEspelhoCodigoBarras(produto, isEdit);
    inicializarPainelEnvioBalancaProduto(produto, isEdit);

    if (!isEdit) {
        aplicarPadraoFiscalNovoProduto();
    }

    // ...
}

async function aplicarPadraoFiscalNovoProduto() {
    if ($('#produtoId').val()) {
        return;
    }

    try {
        const token = localStorage.getItem('token') || '';
        const response = await fetch(`${API_URL}/configuracoes-avancadas/padrao-fiscal`, {
            headers: { Authorization: `Bearer ${token}` }
        });

        if (!response.ok) {
            return;
        }

        const padrao = await response.json();
        if (padrao.cfop_padrao) {
            $('#cfop').val(padrao.cfop_padrao);
        }
        if (padrao.csosn_padrao) {
            $('#csosn').val(padrao.csosn_padrao);
        }
        if (padrao.origem_padrao !== undefined && padrao.origem_padrao !== null && padrao.origem_padrao !== '') {
            const origem = parseInt(padrao.origem_padrao, 10);
            if (!Number.isNaN(origem)) {
                $('#origem').val(origem);
            }
        }
        if (padrao.cest_padrao) {
            $('#cest').val(padrao.cest_padrao);
        }
    } catch (err) {
        console.warn('Não foi possível carregar padrão fiscal da empresa:', err);
    }
}
window.aplicarPadraoFiscalNovoProduto = aplicarPadraoFiscalNovoProduto;

function inicializarEspelhoCodigoBarras(produto, isEdit) {
    const $modal = $('#produtoModal');
    if (!$modal.length) {
        return;
    }

    const codigoInicial = isEdit ? String(produto?.codigo || '').trim() : '';
    const barrasInicial = isEdit ? String(produto?.codigo_barras || '').trim() : '';

    if (barrasInicial && barrasInicial !== codigoInicial) {
        $modal.data('codigoBarrasEditadoManualmente', true);
        $modal.data('ultimoCodigoEspelhado', '');
    } else {
        $modal.data('codigoBarrasEditadoManualmente', false);
        $modal.data('ultimoCodigoEspelhado', codigoInicial);
    }

    $modal.off('input.espelhoCodigo change.espelhoCodigo')
        .on('input.espelhoCodigo change.espelhoCodigo', '#codigo', function () {
            const codigo = String($(this).val() || '').trim();
            const $barras = $('#codigo_barras');
            const barras = String($barras.val() || '').trim();
            const ultimoEspelhado = String($modal.data('ultimoCodigoEspelhado') || '');
            const manual = $modal.data('codigoBarrasEditadoManualmente') === true;

            if (!manual || barras === '' || barras === ultimoEspelhado) {
                $barras.val(codigo);
                $modal.data('ultimoCodigoEspelhado', codigo);
                $modal.data('codigoBarrasEditadoManualmente', false);
            }
        })
        .on('input.espelhoCodigo change.espelhoCodigo', '#codigo_barras', function () {
            const codigo = String($('#codigo').val() || '').trim();
            const barras = String($(this).val() || '').trim();

            if (barras === codigo) {
                $modal.data('codigoBarrasEditadoManualmente', false);
                $modal.data('ultimoCodigoEspelhado', codigo);
            } else if (barras === '') {
                $modal.data('codigoBarrasEditadoManualmente', false);
                $modal.data('ultimoCodigoEspelhado', '');
            } else {
                $modal.data('codigoBarrasEditadoManualmente', true);
            }
        });
}
window.inicializarEspelhoCodigoBarras = inicializarEspelhoCodigoBarras;

function inicializarMarcasProdutoCadastro(produto, isEdit) {
    const $host = $('#marca_smart_select_host');
    const $hidden = $('#marca_id');
    if (!$host.length || !$hidden.length) return;
    if (typeof CdsSmartSelect === 'undefined' || typeof CdsSmartSelect.mount !== 'function') {
        console.warn('[Marca] CdsSmartSelect indisponível');
        return;
    }

    const token = localStorage.getItem('token') || '';
    const marcaIdInicial = isEdit && produto?.marca_id ? String(produto.marca_id) : '';
    const marcaNomeInicial = isEdit
        ? String(produto?.marca || produto?.marca_nome || '').trim()
        : '';

    const instance = CdsSmartSelect.mount({
        container: $host.get(0),
        hiddenInput: $hidden.get(0),
        inputId: 'marca_smart_input',
        placeholder: 'Buscar ou criar marca...',
        allowClear: true,
        createPrefix: 'Criar marca',
        initialItem: marcaIdInicial
            ? { id: marcaIdInicial, label: marcaNomeInicial || `Marca #${marcaIdInicial}` }
            : null,
        fetchItems: async (query) => {
            const url = query
                ? `${API_URL}/marcas?q=${encodeURIComponent(query)}`
                : `${API_URL}/marcas`;
            const response = await fetch(url, {
                headers: { Authorization: `Bearer ${token}` }
            });
            if (!response.ok) {
                throw new Error('Falha ao buscar marcas');
            }
            const lista = await response.json();
            return (lista || []).map((m) => ({ id: m.id, label: m.nome }));
        },
        createItem: async (nome) => {
            const response = await fetch(`${API_URL}/marcas/find-or-create`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`
                },
                body: JSON.stringify({ nome })
            });
            const body = await response.json().catch(() => ({}));
            if (!response.ok) {
                throw new Error(body.erro || body.error || 'Erro ao criar marca');
            }
            if (body.criado) {
                showNotification('Marca criada com sucesso.', 'success');
            } else if (body.reativado) {
                showNotification('Marca reativada e selecionada.', 'success');
            }
            return { id: body.id, label: body.nome };
        },
        onError: (err) => {
            showNotification(err.message || 'Erro no Smart Select de marca.', 'danger');
        }
    });

    $('#produtoModal').data('marcaSmartSelect', instance);

    // Se editando e só temos id, tenta completar o rótulo
    if (marcaIdInicial && !marcaNomeInicial) {
        fetch(`${API_URL}/marcas/${marcaIdInicial}`, {
            headers: { Authorization: `Bearer ${token}` }
        })
            .then((r) => (r.ok ? r.json() : null))
            .then((marca) => {
                if (marca && instance) {
                    instance.setValue({ id: marca.id, label: marca.nome });
                }
            })
            .catch(() => {});
    }
}
window.inicializarMarcasProdutoCadastro = inicializarMarcasProdutoCadastro;

/** Sprint INFRA 01 — upload persistente de imagem (caminho em imagem_principal). */
function inicializarImagemProdutoCadastro(produto = null, isEdit = false) {
    const $modal = $('#produtoModal');
    const $input = $('#produto_imagem_input');
    const $drop = $('#produto_imagem_drop');
    const $preview = $('#produto_imagem_preview');
    const $placeholder = $('#produto_imagem_placeholder');
    const $btnSelecionar = $('#btnProdutoImagemSelecionar');
    const $btnAlterar = $('#btnProdutoImagemAlterar');
    const $btnRemover = $('#btnProdutoImagemRemover');

    if (!$modal.length || !$input.length || !$drop.length) {
        return;
    }

    function urlImagem(path) {
        const valor = String(path || '').trim();
        if (!valor) return '';
        if (valor.startsWith('http') || valor.startsWith('data:')) return valor;
        return valor.startsWith('/') ? valor : `/${valor}`;
    }

    function aplicarPreview(path) {
        const src = urlImagem(path);
        if (!src) {
            $preview.attr('src', '').addClass('d-none');
            $placeholder.removeClass('d-none');
            $btnAlterar.prop('disabled', true);
            $btnRemover.prop('disabled', true);
            $modal.data('produtoImagemPath', null);
            return;
        }
        $preview.attr('src', src).removeClass('d-none');
        $placeholder.addClass('d-none');
        $btnAlterar.prop('disabled', false);
        $btnRemover.prop('disabled', false);
        $modal.data('produtoImagemPath', path);
    }

    async function enviarArquivo(file) {
        if (!file || !String(file.type || '').startsWith('image/')) {
            showNotification('Selecione um arquivo de imagem válido.', 'warning');
            return;
        }

        const formData = new FormData();
        formData.append('imagem', file);

        try {
            const response = await fetch(`${API_URL}/produtos/upload-imagem`, {
                method: 'POST',
                headers: { Authorization: 'Bearer ' + (localStorage.getItem('token') || '') },
                body: formData
            });
            const body = await response.json().catch(() => ({}));
            if (!response.ok) {
                showNotification(body.error || 'Erro ao enviar imagem.', 'danger');
                return;
            }
            const path = body.path || body.imagem_principal;
            aplicarPreview(path);
            showNotification('Imagem carregada. Salve o produto para confirmar.', 'success');
        } catch (err) {
            console.error(err);
            showNotification('Erro ao enviar imagem.', 'danger');
        }
    }

    aplicarPreview(isEdit ? (produto?.imagem_principal || '') : '');

    $btnSelecionar.off('click.imagemProduto').on('click.imagemProduto', function () {
        $input.trigger('click');
    });
    $btnAlterar.off('click.imagemProduto').on('click.imagemProduto', function () {
        $input.trigger('click');
    });
    $btnRemover.off('click.imagemProduto').on('click.imagemProduto', async function () {
        const produtoId = ($('#produtoId').val() || '').trim();
        const pathAtual = $modal.data('produtoImagemPath');

        if (produtoId && pathAtual) {
            try {
                const response = await fetch(`${API_URL}/produtos/${produtoId}/imagem`, {
                    method: 'DELETE',
                    headers: { Authorization: 'Bearer ' + (localStorage.getItem('token') || '') }
                });
                if (!response.ok) {
                    const body = await response.json().catch(() => ({}));
                    showNotification(body.error || 'Erro ao remover imagem.', 'danger');
                    return;
                }
            } catch (err) {
                console.error(err);
                showNotification('Erro ao remover imagem.', 'danger');
                return;
            }
        }

        $input.val('');
        aplicarPreview('');
        showNotification('Imagem removida.', 'success');
    });

    $drop.off('click.imagemProduto').on('click.imagemProduto', function (e) {
        if ($(e.target).closest('button').length) return;
        $input.trigger('click');
    });

    $drop.off('keydown.imagemProduto').on('keydown.imagemProduto', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            $input.trigger('click');
        }
    });

    $input.off('change.imagemProduto').on('change.imagemProduto', function () {
        const file = this.files && this.files[0] ? this.files[0] : null;
        enviarArquivo(file);
    });

    $drop.off('dragenter.imagemProduto dragover.imagemProduto')
        .on('dragenter.imagemProduto dragover.imagemProduto', function (e) {
            e.preventDefault();
            e.stopPropagation();
            $drop.addClass('is-dragover');
        });

    $drop.off('dragleave.imagemProduto drop.imagemProduto')
        .on('dragleave.imagemProduto', function (e) {
            e.preventDefault();
            e.stopPropagation();
            $drop.removeClass('is-dragover');
        })
        .on('drop.imagemProduto', function (e) {
            e.preventDefault();
            e.stopPropagation();
            $drop.removeClass('is-dragover');
            const dt = e.originalEvent && e.originalEvent.dataTransfer;
            const file = dt && dt.files && dt.files[0] ? dt.files[0] : null;
            enviarArquivo(file);
        });
}
window.inicializarImagemProdutoCadastro = inicializarImagemProdutoCadastro;

// Função para controlar visibilidade dos campos de lote inicial
function inicializarControleLoteInicial() {
    const $controlarValidade = $('#controlar_validade');
    const $areaLoteInicial = $('#areaLoteInicial');

    function atualizarVisibilidadeLoteInicial() {
        const controlarValidade = $controlarValidade.prop('checked');

        console.log('Atualizando visibilidade lote inicial:', controlarValidade);

        // Mostrar campos de lote inicial quando controlar_validade estiver marcado
        if (controlarValidade) {
            $areaLoteInicial.show();
        } else {
            $areaLoteInicial.hide();
        }
    }

    $controlarValidade.on('change', atualizarVisibilidadeLoteInicial);

    // Verificar estado inicial com delay
    setTimeout(atualizarVisibilidadeLoteInicial, 100);
}


let cadastroRapidoNomeAberto = false;

/** Z-index acima do cadastro empilhado (MIIP ~22000 / Compra ~21000). */
function elevarModalNomeCadastroRapido(modalEl) {
    if (!modalEl) return 1060;
    let zBase = 1060;
    document.querySelectorAll('.modal.show, #produtoModal.produto-modal-sobre-miip').forEach((el) => {
        const z = parseInt(window.getComputedStyle(el).zIndex, 10);
        if (Number.isFinite(z) && z > zBase) zBase = z;
    });
    const zModal = zBase + 40;
    modalEl.classList.add('modal-nome-cadastro-rapido-sobre');
    modalEl.style.zIndex = String(zModal);
    requestAnimationFrame(() => {
        const backdrops = document.querySelectorAll('.modal-backdrop');
        const last = backdrops[backdrops.length - 1];
        if (last) {
            last.classList.add('modal-nome-cadastro-rapido-backdrop');
            last.style.zIndex = String(zModal - 10);
        }
    });
    return zModal;
}

function solicitarNomeCadastroRapido(titulo, rotulo) {
    // Flag órfã (modal nunca chegou a abrir / ficou atrás): libera novo clique.
    if (cadastroRapidoNomeAberto) {
        const aberto = document.getElementById('modalNomeCadastroRapido');
        if (aberto && aberto.classList.contains('show')) return Promise.resolve(null);
        cadastroRapidoNomeAberto = false;
    }
    if (!window.bootstrap || !window.bootstrap.Modal) {
        showNotification('Não foi possível abrir o formulário de criação rápida.', 'danger');
        return Promise.resolve(null);
    }

    let modalEl = document.getElementById('modalNomeCadastroRapido');
    if (!modalEl) {
        modalEl = document.createElement('div');
        modalEl.id = 'modalNomeCadastroRapido';
        modalEl.className = 'modal fade';
        modalEl.tabIndex = -1;
        modalEl.setAttribute('aria-labelledby', 'modalNomeCadastroRapidoTitulo');
        modalEl.setAttribute('aria-hidden', 'true');
        modalEl.innerHTML = `
            <div class="modal-dialog">
                <form class="modal-content" id="formNomeCadastroRapido">
                    <div class="modal-header">
                        <h5 class="modal-title" id="modalNomeCadastroRapidoTitulo"></h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Fechar"></button>
                    </div>
                    <div class="modal-body">
                        <label class="form-label" for="nomeCadastroRapido"></label>
                        <input type="text" class="form-control" id="nomeCadastroRapido" maxlength="100" required>
                    </div>
                    <div class="modal-footer">
                        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancelar</button>
                        <button type="submit" class="btn btn-success">Salvar</button>
                    </div>
                </form>
            </div>`;
        document.body.appendChild(modalEl);
    }

    const input = modalEl.querySelector('#nomeCadastroRapido');
    const form = modalEl.querySelector('#formNomeCadastroRapido');
    modalEl.querySelector('#modalNomeCadastroRapidoTitulo').textContent = titulo;
    modalEl.querySelector('label[for="nomeCadastroRapido"]').textContent = rotulo;
    input.value = '';
    input.setCustomValidity('');

    // O modal de criação rápida deve ser independente do cadastro principal.
    // Anexar dentro do modal do produto faz com que ele fique atrás do formulário e
    // gere problemas de foco / clique, além de quebrar a pilha de backdrops do Bootstrap.
    const instanciaAnterior = window.bootstrap.Modal.getInstance(modalEl);
    if (instanciaAnterior) instanciaAnterior.dispose();
    if (modalEl.parentNode !== document.body) {
        document.body.appendChild(modalEl);
    }
    const modal = new window.bootstrap.Modal(modalEl, {
        backdrop: true,
        keyboard: true,
        focus: true
    });
    cadastroRapidoNomeAberto = true;

    return new Promise((resolve) => {
        let nome = null;
        const limparValidacao = () => input.setCustomValidity('');
        const finalizar = () => {
            form.removeEventListener('submit', salvar);
            input.removeEventListener('input', limparValidacao);
            modalEl.removeEventListener('hidden.bs.modal', finalizar);
            cadastroRapidoNomeAberto = false;
            modalEl.classList.remove('modal-nome-cadastro-rapido-sobre');
            modalEl.style.removeProperty('z-index');
            document.querySelectorAll('.modal-nome-cadastro-rapido-backdrop').forEach((b) => {
                b.classList.remove('modal-nome-cadastro-rapido-backdrop');
                b.style.removeProperty('z-index');
            });
            // Fechar o modal aninhado remove o bloqueio de rolagem do cadastro que continua aberto.
            if (document.querySelector('.modal.show')) document.body.classList.add('modal-open');
            resolve(nome);
        };
        const salvar = (event) => {
            event.preventDefault();
            const valor = input.value.trim();
            if (!valor) {
                input.setCustomValidity('Informe um nome.');
                input.reportValidity();
                return;
            }
            nome = valor;
            modal.hide();
        };

        input.addEventListener('input', limparValidacao);
        form.addEventListener('submit', salvar);
        modalEl.addEventListener('hidden.bs.modal', finalizar, { once: true });
        modalEl.addEventListener('shown.bs.modal', () => {
            elevarModalNomeCadastroRapido(modalEl);
            input.focus();
        }, { once: true });
        modal.show();
        // Eleva já no show (antes do shown) para não aparecer atrás do cadastro MIIP.
        elevarModalNomeCadastroRapido(modalEl);
    });
}

// Inicializa categorias e subcategorias
function inicializarBotoesCriacaoRapidaCategoriaSubcategoria() {
    const $btnCategoria = $('#btnCriarCategoriaRapida');
    const $btnSubcategoria = $('#btnCriarSubcategoriaRapida');
    if (!$btnCategoria.length && !$btnSubcategoria.length) return;

    $btnCategoria.off('click.miipQuickCreate').on('click.miipQuickCreate', async function (evt) {
        evt.preventDefault();
        evt.stopPropagation();
        if (!window.categoriasAPI || typeof window.categoriasAPI.criar !== 'function') {
            showNotification('Módulo de categorias indisponível. Atualize a página (Ctrl+F5) e tente novamente.', 'danger');
            return;
        }
        const nome = await solicitarNomeCadastroRapido('Nova categoria', 'Nome da categoria');
        if (!nome) return;
        try {
            const tipoCategoria = tipoCategoriaCadastroAtual();
            const criada = await window.categoriasAPI.criar({ nome, tipo: tipoCategoria });
            let categorias;
            try {
                categorias = await window.categoriasAPI.listar(tipoCategoria);
            } catch (err) {
                showNotification('Categoria criada, mas não foi possível atualizar a lista. Reabra o cadastro para conferir.', 'warning');
                return;
            }
            const categoriasComSubs = (categorias || []).map((cat) => ({
                ...cat,
                subcategorias: (window.categoriasSistema || []).find((item) => String(item.id) === String(cat.id))?.subcategorias || []
            }));
            registrarCategoriasSistema(tipoCategoria, categoriasComSubs);
            const catId = String(criada?.id || '');
            const $cat = $('#categoria_id');
            let options = '<option value="">Selecione</option>';
            categoriasComSubs.forEach((cat) => {
                options += `<option value="${cat.id}"${String(cat.id) === catId ? ' selected' : ''}>${escapeHtml(cat.nome || '')}</option>`;
            });
            $cat.html(options);
            $cat.val(catId);
            $cat.trigger('change');
            showNotification('Categoria criada com sucesso.', 'success');
        } catch (err) {
            const msg = String(err?.responseJSON?.erro || '');
            // Nome já existe neste tipo: recarrega lista e seleciona (ex.: corrida / duplo clique).
            if (/já existe/i.test(msg)) {
                try {
                    const categorias = await window.categoriasAPI.listar(tipoCategoria);
                    const encontrada = (categorias || []).find(
                        (cat) => String(cat.nome || '').trim().toLowerCase() === nome.trim().toLowerCase()
                    );
                    if (encontrada) {
                        registrarCategoriasSistema(tipoCategoria, categorias || []);
                        let options = '<option value="">Selecione</option>';
                        (categorias || []).forEach((cat) => {
                            options += `<option value="${cat.id}"${String(cat.id) === String(encontrada.id) ? ' selected' : ''}>${escapeHtml(cat.nome || '')}</option>`;
                        });
                        $('#categoria_id').html(options).val(String(encontrada.id)).trigger('change');
                        showNotification('Categoria já existia neste tipo e foi selecionada.', 'info');
                        return;
                    }
                } catch (_) { /* segue para erro original */ }
            }
            showNotification(err?.responseJSON?.erro || 'Erro ao criar categoria.', 'danger');
        }
    });

    $btnSubcategoria.off('click.miipQuickCreate').on('click.miipQuickCreate', async function (evt) {
        evt.preventDefault();
        evt.stopPropagation();
        const categoriaId = $('#categoria_id').val();
        if (!categoriaId) {
            showNotification('Selecione uma categoria antes de criar uma subcategoria.', 'warning');
            return;
        }
        if (!window.subcategoriasAPI || typeof window.subcategoriasAPI.criar !== 'function') {
            showNotification('Módulo de subcategorias indisponível. Atualize a página (Ctrl+F5) e tente novamente.', 'danger');
            return;
        }
        const nome = await solicitarNomeCadastroRapido('Nova subcategoria', 'Nome da subcategoria');
        if (!nome) return;
        try {
            const criada = await window.subcategoriasAPI.criar({ nome, categoria_id: categoriaId });
            let subs;
            try {
                subs = await window.subcategoriasAPI.listarPorCategoria(categoriaId);
            } catch (err) {
                showNotification('Subcategoria criada, mas não foi possível atualizar a lista. Reabra o cadastro para conferir.', 'warning');
                return;
            }
            const $select = $('#subcategoria_id');
            let options = '<option value="">Nenhuma</option>';
            (subs || []).forEach((sub) => {
                options += `<option value="${sub.id}"${String(sub.id) === String(criada?.id || '') ? ' selected' : ''}>${escapeHtml(sub.nome || '')}</option>`;
            });
            $select.html(options);
            $select.val(String(criada?.id || ''));
            showNotification('Subcategoria criada com sucesso.', 'success');
        } catch (err) {
            showNotification(err?.responseJSON?.erro || 'Erro ao criar subcategoria.', 'danger');
        }
    });

    $('#categoria_id').off('change.miipQuickCreate').on('change.miipQuickCreate', function () {
        const temCategoria = Boolean(String($(this).val() || '').trim());
        $btnSubcategoria.prop('disabled', !temCategoria);
    });
}

window.inicializarBotoesCriacaoRapidaCategoriaSubcategoria = inicializarBotoesCriacaoRapidaCategoriaSubcategoria;

function tipoCategoriaCadastroAtual() {
    return String($('#tipo_operacional').val() || 'COMERCIAL').toUpperCase() === 'INSUMO' ? 'insumo' : 'produto';
}

function registrarCategoriasSistema(tipo, categorias) {
    window.categoriasSistemaPorTipo = window.categoriasSistemaPorTipo || {};
    window.categoriasSistemaPorTipo[tipo] = categorias;
    window.categoriasSistema = Object.values(window.categoriasSistemaPorTipo).flat();
}

function inicializarCategoriasESubcategorias(produto, isEdit) {
    if (!(window.categoriasAPI && window.subcategoriasAPI)) {
        $('#categoria_id').html('<option value="">Categorias indisponíveis</option>');
        $('#subcategoria_id').html('<option value="">Subcategorias indisponíveis</option>');
        return;
    }

    const tipoCategoria = tipoCategoriaCadastroAtual();
    const tipoOriginal = isEdit && produto && String(produto.tipo_operacional || '').toUpperCase() === 'INSUMO' ? 'insumo' : 'produto';
    // Só restaura a seleção salva enquanto o tipo da tela for o mesmo do registro.
    const manterSelecaoSalva = isEdit && produto && tipoCategoria === tipoOriginal;

    function renderCategorias(categoriasComSubs) {
        registrarCategoriasSistema(tipoCategoria, categoriasComSubs);
        let catOptions = '<option value="">Selecione</option>';
        categoriasComSubs.forEach(cat => {
            catOptions += `<option value="${cat.id}">${escapeHtml(cat.nome || '')}</option>`;
        });
        $('#categoria_id').html(catOptions);
        if (manterSelecaoSalva && produto.categoria_id) {
            $('#categoria_id').val(String(produto.categoria_id));
        }

        function carregarSubs(catId, selectedSubId) {
            if (!catId) {
                $('#subcategoria_id').html('<option value="">Selecione uma categoria</option>');
                $('#btnCriarSubcategoriaRapida').prop('disabled', true);
                return;
            }
            const cat = categoriasComSubs.find(c => String(c.id) === String(catId));
            let subOptions = '<option value="">Nenhuma</option>';
            (cat && cat.subcategorias ? cat.subcategorias : []).forEach(sub => {
                subOptions += `<option value="${sub.id}">${escapeHtml(sub.nome || '')}</option>`;
            });
            $('#subcategoria_id').html(subOptions);
            $('#btnCriarSubcategoriaRapida').prop('disabled', false);
            if (typeof selectedSubId !== 'undefined' && selectedSubId !== null) {
                $('#subcategoria_id').val(String(selectedSubId));
            }
        }

        $('#categoria_id').off('change').on('change', function () {
            carregarSubs($(this).val());
        });

        if (manterSelecaoSalva && typeof produto.categoria_id !== 'undefined' && produto.categoria_id !== null) {
            let subId = '';
            if (typeof produto.subcategoria_id !== 'undefined' && produto.subcategoria_id !== null && produto.subcategoria_id !== 'null') {
                subId = String(produto.subcategoria_id);
            }
            carregarSubs(produto.categoria_id, subId);
        } else {
            $('#subcategoria_id').html('<option value="">Selecione uma categoria</option>');
            $('#btnCriarSubcategoriaRapida').prop('disabled', true);
        }
    }

    // Renderiza rapidamente com cache local do mesmo tipo (quando houver) e em seguida
    // sempre sincroniza da API para refletir novas subcategorias sem recarregar a página.
    const cacheTipo = (window.categoriasSistemaPorTipo || {})[tipoCategoria];
    const possuiCacheCategorias = Array.isArray(cacheTipo) && cacheTipo.length > 0;
    if (possuiCacheCategorias) {
        renderCategorias(cacheTipo);
    }

    $.when(categoriasAPI.listar(tipoCategoria), subcategoriasAPI.listar()).done(function (categorias, subcategorias) {
        categorias = categorias[0] || [];
        subcategorias = subcategorias[0] || [];

        const categoriasComSubs = (categorias || []).map(cat => ({
            ...cat,
            subcategorias: (subcategorias || []).filter(sub => String(sub.categoria_id) === String(cat.id))
        }));

        renderCategorias(categoriasComSubs);
    }).fail(function () {
        if (possuiCacheCategorias) {
            return;
        }
        $('#categoria_id').html('<option value="">Erro ao carregar categorias</option>');
        $('#subcategoria_id').html('<option value="">Erro ao carregar subcategorias</option>');
    });

    $('#tipo_operacional').off('change.categoriaTipo').on('change.categoriaTipo', function () {
        if (tipoCategoriaCadastroAtual() !== tipoCategoria) {
            inicializarCategoriasESubcategorias(produto, isEdit);
        }
    });
}


// Inicializa autocomplete de fornecedor
function inicializarAutocompleteFornecedor() {
    $('#fornecedor').off('input').on('input', function () {
        const termo = ($(this).val() || '').trim();
        const termoNumerico = termo.replace(/\D/g, '');
        const $lista = $('#fornecedor-autocomplete');

        if (termo.length < 2) {
            $lista.hide().html('');
            return;
        }

        $.ajax({
            url: `${API_URL}/fornecedores?busca=${encodeURIComponent(termo)}`,
            method: 'GET',
            headers: {
                Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
            },
            success: function (fornecedores) {
                const termoLower = termo.toLowerCase();
                const filtrados = (fornecedores || []).filter(f => {
                    if (!f) return false;

                    const nome = String(f.nome || '').toLowerCase();
                    const razao = String(f.razao_social || '').toLowerCase();
                    const cpfCnpj = String(f.cpf_cnpj || '');
                    const cpfCnpjNumerico = cpfCnpj.replace(/\D/g, '');

                    const correspondeTexto = nome.includes(termoLower) || razao.includes(termoLower) || cpfCnpj.toLowerCase().includes(termoLower);
                    const correspondeCnpjNumerico = termoNumerico.length > 0 && cpfCnpjNumerico.includes(termoNumerico);

                    return correspondeTexto || correspondeCnpjNumerico;
                });

                if (filtrados.length === 0) {
                    $lista.hide().html('');
                    return;
                }

                let html = '';
                filtrados.forEach(f => {
                    const label = f.cpf_cnpj
                        ? `${escapeHtml(f.nome || '')} - CNPJ: ${escapeHtml(f.cpf_cnpj)}`
                        : `${escapeHtml(f.nome || '')}`;
                    html += `
                        <button
                            type="button"
                            class="list-group-item list-group-item-action fornecedor-item"
                            data-nome="${escapeHtml(f.nome)}"
                        >
                            ${label}
                        </button>
                    `;
                });

                $lista.html(html).show();

                $('.fornecedor-item').off('click').on('click', function () {
                    $('#fornecedor').val($(this).text().trim());
                    $lista.hide().html('');
                });
            },
            error: function () {
                $lista.hide().html('');
            }
        });
    });

    $('#fornecedor').off('blur').on('blur', function () {
        setTimeout(() => {
            $('#fornecedor-autocomplete').hide().html('');
        }, 200);
    });
}

// ---------- Venda em Atacado (frontend helpers) ----------
function inicializarVendaAtacado(produto, isEdit) {
    const produtoId = produto && produto.id ? String(produto.id) : null;
    const ativo = isEdit && Number(produto.venda_atacado || 0) === 1;
    const animMs = 150;

    $('#venda_atacado').off('change').on('change', function() {
        const checked = $(this).is(':checked');
        const $area = $('#areaVendaAtacado');
        $area.stop(true, true);
        if (checked) {
            $area.slideDown(animMs);
        } else {
            $area.slideUp(animMs);
        }
        // atualizar flag local no produto (quando existir)
        if (produto && produto.id) produto.venda_atacado = checked ? 1 : 0;
    });

    // Botão adicionar faixa
    $('#btnAdicionarFaixa').off('click').on('click', function() {
        adicionarFaixaPrompt(produtoId);
    });

    if (ativo) {
        $('#areaVendaAtacado').show();
        renderFaixasAtacado(produtoId);
    } else {
        $('#areaVendaAtacado').hide();
    }
}

function renderFaixasAtacado(produtoId) {
    const $tbody = $('#tabelaAtacado tbody');
    $tbody.html('');
    if (!produtoId) {
        // carregar faixas temporárias do modal
        const faixasTemp = $('#produtoModal').data('faixasTemp') || [];
        faixasTemp.forEach((r, idx) => {
            const tr = `
                <tr data-temp-index="${idx}">
                    <td>${r.quantidade_minima}</td>
                    <td>${formatarPercentualPorPrecoAtacado(r.preco_atacado)}</td>
                    <td>${formatCurrency(r.preco_atacado)}</td>
                    <td class="text-end">
                        <button class="btn btn-sm btn-outline-primary me-1" onclick="editarFaixaPromptTemp(${idx})">Editar</button>
                        <button class="btn btn-sm btn-outline-danger" onclick="excluirFaixaTemp(${idx})">Excluir</button>
                    </td>
                </tr>
            `;
            $tbody.append(tr);
        });
        return;
    }

    $.ajax({
        url: `${API_URL}/produtos/${produtoId}/atacado`,
        method: 'GET',
        headers: { Authorization: 'Bearer ' + (localStorage.getItem('token') || '') },
        success: function(rows) {
            (rows || []).forEach(r => {
                const tr = `
                    <tr data-id="${r.id}">
                        <td>${r.quantidade_minima}</td>
                        <td>${formatarPercentualPorPrecoAtacado(r.preco_atacado)}</td>
                        <td>${formatCurrency(r.preco_atacado)}</td>
                        <td class="text-end">
                            <button class="btn btn-sm btn-outline-primary me-1" onclick="editarFaixaPrompt(${r.id})">Editar</button>
                            <button class="btn btn-sm btn-outline-danger" onclick="excluirFaixa(${r.id}, ${produtoId})">Excluir</button>
                        </td>
                    </tr>
                `;
                $tbody.append(tr);
            });
        },
        error: function() {
            showNotification('Erro ao carregar faixas de atacado.', 'danger');
        }
    });
}

function adicionarFaixaPrompt(produtoId) {
    // Abre uma linha de inserção embutida na tabela de faixas (não usa prompt())
    const $tbody = $('#tabelaAtacado tbody');
    if ($tbody.find('tr[data-editing="nova"]').length) return; // já aberta

    const tr = $(
        `
        <tr data-editing="nova">
            <td><input type="number" min="1" class="form-control form-control-sm input-quantidade" placeholder="Quantidade mínima"></td>
            <td><input type="number" min="0" step="0.01" class="form-control form-control-sm input-percentual" placeholder="% Atacado"></td>
            <td><input type="text" class="form-control form-control-sm input-preco" placeholder="Preço atacado"></td>
            <td class="text-end">
                <button type="button" class="btn btn-sm btn-success btn-salvar-nova me-1">Salvar faixa</button>
                <button type="button" class="btn btn-sm btn-secondary btn-cancelar-nova">Cancelar</button>
            </td>
        </tr>
    `);

    $tbody.prepend(tr);
    fixarEventosFaixaRow(tr);

    // marcar o tr com o produtoId para que handlers genéricos o encontrem
    if (produtoId) tr.attr('data-produto-id', produtoId);

    // salvar ao pressionar Enter na linha ou ao sair do campo de preço; Esc cancela (remove a linha)
    function salvarNova() {
        const dados = extrairDadosFaixaLinha(tr);
        if (!dados) {
            showNotification('Informe quantidade mínima e percentual/preço válidos.', 'warning');
            return;
        }

        const pid = tr.data('produto-id');
        if (!pid) {
            const faixasTemp = $('#produtoModal').data('faixasTemp') || [];
            faixasTemp.push(dados);
            $('#produtoModal').data('faixasTemp', faixasTemp);
            tr.remove();
            renderFaixasAtacado(null);
            showNotification('Faixa adicionada. Salve o produto para persistir.', 'success');
            return;
        }

        $.ajax({
            url: `${API_URL}/produtos/${pid}/atacado`,
            method: 'POST',
            global: false,
            headers: { Authorization: 'Bearer ' + (localStorage.getItem('token') || '') },
            contentType: 'application/json',
            data: JSON.stringify(dados),
            success: function() {
                renderFaixasAtacado(pid);
                showNotification('Faixa adicionada com sucesso', 'success');
            },
            error: function(xhr) {
                console.error('Erro ao adicionar faixa:', xhr.status, xhr.responseJSON);
                let err = xhr.responseJSON?.error || 'Erro ao adicionar faixa';
                if (xhr.status === 403) {
                    err = 'Você não tem permissão para gerenciar faixas de atacado';
                } else if (xhr.status === 401) {
                    err = 'Sua sessão expirou. Faça login novamente';
                }
                showNotification(err, 'danger');
            }
        });
    }

    tr.find('input').on('keydown', function(e) {
        if (e.key === 'Enter') {
            e.preventDefault();
            salvarNova();
        } else if (e.key === 'Escape') {
            tr.remove();
        }
    });

    tr.find('.btn-salvar-nova').on('click', function() {
        salvarNova();
    });

    tr.find('.btn-cancelar-nova').on('click', function() {
        tr.remove();
    });
}

function editarFaixaPrompt(faixaId) {
    // Editar faixa existente no servidor inline na tabela
    const $tr = $(`#tabelaAtacado tr[data-id='${faixaId}']`);
    if ($tr.length === 0) return showNotification('Faixa não encontrada', 'danger');
    // buscar dados atuais
    $.ajax({ url: `${API_URL}/produtos/atacado/${faixaId}`, method: 'GET', headers: { Authorization: 'Bearer ' + (localStorage.getItem('token') || '') }, success: function(faixa) {
        if (!faixa) return showNotification('Faixa não encontrada', 'danger');
        const originalHtml = $tr.html();
        $tr.html(`
            <td><input type="number" min="1" class="form-control form-control-sm input-quantidade" value="${faixa.quantidade_minima}"></td>
            <td><input type="number" min="0" step="0.01" class="form-control form-control-sm input-percentual" value="${calcularPercentualPorPrecoAtacado(faixa.preco_atacado).toFixed(2)}"></td>
            <td><input type="text" class="form-control form-control-sm input-preco" value="${faixa.preco_atacado}"></td>
            <td class="text-end">
                <button class="btn btn-sm btn-success me-1 btn-salvar-edicao">Salvar</button>
                <button class="btn btn-sm btn-secondary btn-cancelar-edicao">Cancelar</button>
            </td>
        `);

        $tr.find('.btn-cancelar-edicao').on('click', function() { $tr.html(originalHtml); });
        fixarEventosFaixaRow($tr);

        $tr.find('.btn-salvar-edicao').on('click', function() {
            const q = parseInt($tr.find('.input-quantidade').val(), 10);
            const percentual = parseNumero($tr.find('.input-percentual').val());
            const precoStr = $tr.find('.input-preco').val() || '';
            const precoManual = parseFloat(precoStr.replace(',', '.'));
            let preco = (!isNaN(precoManual) && precoManual > 0) ? precoManual : 0;
            if ((!preco || preco <= 0) && percentual > 0) {
                preco = obterPrecoPorPercentual(percentual);
            }
            if (!q || q <= 0) { showNotification('Quantidade inválida', 'warning'); return; }
            if (isNaN(preco) || preco <= 0) { showNotification('Preço inválido', 'warning'); return; }

            $.ajax({
                url: `${API_URL}/produtos/atacado/${faixaId}`,
                method: 'PUT',
                global: false,
                headers: { Authorization: 'Bearer ' + (localStorage.getItem('token') || '') },
                contentType: 'application/json',
                data: JSON.stringify({ quantidade_minima: q, preco_atacado: preco }),
                success: function() {
                    const pid = $('#produtoId').val();
                    renderFaixasAtacado(pid);
                    showNotification('Faixa atualizada', 'success');
                },
                error: function(xhr) {
                    console.error('Erro ao atualizar faixa:', xhr.status, xhr.responseJSON);
                    let err = xhr.responseJSON?.error || 'Erro ao atualizar faixa';
                    if (xhr.status === 403) {
                        err = 'Você não tem permissão para gerenciar faixas de atacado';
                    } else if (xhr.status === 401) {
                        err = 'Sua sessão expirou. Faça login novamente';
                    }
                    showNotification(err, 'danger');
                }
            });
        });
    }, error: function() { showNotification('Erro ao buscar faixa', 'danger'); } });
}

function editarFaixaPromptTemp(index) {
    const $tr = $(`#tabelaAtacado tr[data-temp-index='${index}']`);
    const faixasTemp = $('#produtoModal').data('faixasTemp') || [];
    const faixa = faixasTemp[index];
    if (!$tr.length || !faixa) return showNotification('Faixa não encontrada localmente', 'danger');
    const originalHtml = $tr.html();
    $tr.html(`
        <td><input type="number" min="1" class="form-control form-control-sm input-quantidade" value="${faixa.quantidade_minima}"></td>
        <td><input type="number" min="0" step="0.01" class="form-control form-control-sm input-percentual" value="${calcularPercentualPorPrecoAtacado(faixa.preco_atacado).toFixed(2)}"></td>
        <td><input type="text" class="form-control form-control-sm input-preco" value="${faixa.preco_atacado}"></td>
        <td class="text-end"></td>
    `);

    fixarEventosFaixaRow($tr);

    function salvarEdicaoTemp() {
        const q = parseInt($tr.find('.input-quantidade').val(), 10);
        const percentual = parseNumero($tr.find('.input-percentual').val());
        const precoStr = $tr.find('.input-preco').val() || '';
        const precoManual = parseFloat(precoStr.replace(',', '.'));
        let preco = (!isNaN(precoManual) && precoManual > 0) ? precoManual : 0;
        if ((!preco || preco <= 0) && percentual > 0) {
            preco = obterPrecoPorPercentual(percentual);
        }
        if (!q || q <= 0) { showNotification('Quantidade inválida', 'warning'); return; }
        if (isNaN(preco) || preco <= 0) { showNotification('Preço inválido', 'warning'); return; }

        faixasTemp[index] = { quantidade_minima: q, preco_atacado: preco };
        $('#produtoModal').data('faixasTemp', faixasTemp);
        renderFaixasAtacado(null);
        showNotification('Faixa atualizada localmente. Salve o produto para persistir.', 'success');
    }

    $tr.find('input').on('keydown', function(e) {
        if (e.key === 'Enter') {
            e.preventDefault();
            salvarEdicaoTemp();
        } else if (e.key === 'Escape') {
            $tr.html(originalHtml);
        }
    });
}

function excluirFaixaTemp(index) {
    if (!confirm('Deseja realmente excluir esta faixa temporária?')) return;
    const faixasTemp = $('#produtoModal').data('faixasTemp') || [];
    faixasTemp.splice(index, 1);
    $('#produtoModal').data('faixasTemp', faixasTemp);
    renderFaixasAtacado(null);
}

function excluirFaixa(faixaId, produtoId) {
    if (!confirm('Deseja realmente excluir esta faixa de atacado?')) return;
    $.ajax({
        url: `${API_URL}/produtos/atacado/${faixaId}`,
        method: 'DELETE',
        global: false,
        headers: { Authorization: 'Bearer ' + (localStorage.getItem('token') || '') },
        success: function() {
            renderFaixasAtacado(produtoId || $('#produtoId').val());
            showNotification('Faixa excluída', 'success');
        },
        error: function() {
            showNotification('Erro ao excluir faixa', 'danger');
        }
    });
}

function parseNumero(valor) {
    return parseFloat(String(valor || '0').replace(',', '.')) || 0;
}

function calcularPercentualPorPrecoAtacado(precoAtacado) {
    const precoVenda = parseNumero($('#preco_venda').val());
    if (precoVenda <= 0) return 0;
    const precoAtacadoConvertido = parseNumero(precoAtacado);
    return ((precoVenda - precoAtacadoConvertido) / precoVenda) * 100;
}

function formatarPercentualPorPrecoAtacado(precoAtacado) {
    const percentual = calcularPercentualPorPrecoAtacado(precoAtacado);
    return `${percentual.toFixed(2)}%`;
}

function arredondarPrecoInternoAtacado(valor) {
    if (typeof MotorPrecoAtacado !== 'undefined') {
        return MotorPrecoAtacado.arredondarInterno(valor);
    }
    const n = Number(valor || 0);
    if (!Number.isFinite(n)) return 0;
    return Math.round(n * 1e6) / 1e6;
}

function obterPrecoPorPercentual(percentual) {
    const precoVenda = parseNumero($('#preco_venda').val());
    if (precoVenda <= 0) return 0;
    return arredondarPrecoInternoAtacado(precoVenda * (1 - (parseNumero(percentual) / 100)));
}

function extrairDadosFaixaLinha($tr) {
    const q = parseInt($tr.find('.input-quantidade').val(), 10);
    const percentual = parseNumero($tr.find('.input-percentual').val());
    const precoStr = $tr.find('.input-preco').val() || '';
    const precoManual = parseFloat(String(precoStr).replace(',', '.'));
    let preco = (!isNaN(precoManual) && precoManual > 0) ? precoManual : 0;

    if ((!preco || preco <= 0) && percentual > 0) {
        preco = obterPrecoPorPercentual(percentual);
    }

    if (!q || q <= 0 || isNaN(preco) || preco <= 0) {
        return null;
    }

    return {
        quantidade_minima: q,
        preco_atacado: arredondarPrecoInternoAtacado(preco)
    };
}

async function commitFaixaAtacadoPendente(produtoId) {
    const $tr = $('#tabelaAtacado tr[data-editing="nova"]');
    if (!$tr.length) {
        return true;
    }

    const dados = extrairDadosFaixaLinha($tr);
    if (!dados) {
        showNotification('Informe quantidade mínima e percentual/preço da faixa de atacado.', 'warning');
        return false;
    }

    if (!produtoId) {
        const faixasTemp = $('#produtoModal').data('faixasTemp') || [];
        faixasTemp.push(dados);
        $('#produtoModal').data('faixasTemp', faixasTemp);
        $tr.remove();
        return true;
    }

    try {
        const response = await fetch(`${API_URL}/produtos/${produtoId}/atacado`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
            },
            body: JSON.stringify(dados)
        });

        if (!response.ok) {
            const err = await response.json().catch(() => ({}));
            showNotification(err.error || 'Erro ao salvar faixa de atacado.', 'danger');
            return false;
        }

        $tr.remove();
        renderFaixasAtacado(String(produtoId));
        return true;
    } catch (error) {
        console.error('Erro ao salvar faixa de atacado pendente:', error);
        showNotification('Erro ao salvar faixa de atacado.', 'danger');
        return false;
    }
}

function fixarEventosFaixaRow($row) {
    const $percentual = $row.find('.input-percentual');
    const $preco = $row.find('.input-preco');

    $percentual.off('input').on('input', function() {
        const valor = parseNumero($percentual.val());
        const preco = obterPrecoPorPercentual(valor);
        if (preco > 0) {
            $preco.val(preco.toFixed(2));
        }
    });

    $preco.off('input').on('input', function() {
        const valor = parseNumero($preco.val());
        if (valor <= 0) {
            $percentual.val('0.00');
            return;
        }
        const percentual = calcularPercentualPorPrecoAtacado(valor);
        $percentual.val(percentual.toFixed(2));
    });
}


// Inicializa cálculo automático do preço de venda
function produtoCadastroUsaCompraPorEmbalagem() {
    if (typeof ProdutoEmbalagensUI !== 'undefined' && ProdutoEmbalagensUI.obterCompraPorEmbalagemAtiva) {
        return ProdutoEmbalagensUI.obterCompraPorEmbalagemAtiva();
    }
    return false;
}

/**
 * FORMACAO-PRECO-MARGEM-06 — margem/lucro reais do preço atual (não persistidos).
 */
function atualizarFormacaoPrecoMargemInfo() {
    const F = window.FormacaoPrecoMargem;
    const $margem = $('#margem_bruta_real_preview');
    const $lucro = $('#lucro_bruto_real_preview');
    const $totalInfo = $('#valor_total_venda_info_preview');
    if (!$margem.length || !F) return;

    const setTexto = ($el, texto) => {
        if ($el.is('input, textarea, select')) {
            $el.val(texto);
        } else {
            $el.text(texto);
        }
    };

    const numero = (valor) => {
        const n = parseFloat(String(valor ?? '').replace(',', '.'));
        return Number.isFinite(n) ? n : NaN;
    };
    const moeda = (valor) => {
        if (valor === null || valor === undefined || !Number.isFinite(Number(valor))) {
            return F.PLACEHOLDER;
        }
        return typeof formatCurrency === 'function'
            ? formatCurrency(valor)
            : `R$ ${Number(valor).toFixed(2).replace('.', ',')}`;
    };

    const custo = numero($('#preco_compra').val());
    const preco = numero($('#preco_venda').val());
    const custoOk = Number.isFinite(custo) && custo >= 0;
    const precoOk = Number.isFinite(preco) && preco >= 0;

    let margem = null;
    let lucro = null;
    if (custoOk && precoOk) {
        margem = F.calcularMargemBruta(custo, preco);
        lucro = F.calcularLucroBruto(custo, preco);
    }

    setTexto($margem, F.formatarPercentualPreview(margem));
    setTexto($lucro, lucro === null ? F.PLACEHOLDER : moeda(lucro));

    const totalOficial = String($('#valor_total_venda_preview').val() || '').trim();
    setTexto($totalInfo, totalOficial || F.PLACEHOLDER);

    $lucro.toggleClass('is-negativo', Number.isFinite(lucro) && lucro < 0);
    $margem.toggleClass('is-negativo', Number.isFinite(margem) && margem < 0);
}
window.atualizarFormacaoPrecoMargemInfo = atualizarFormacaoPrecoMargemInfo;

function cadastroEhInsumo() {
    return String($('#tipo_operacional').val() || 'COMERCIAL').toUpperCase() === 'INSUMO';
}

function inicializarVolumeComercialCadastro() {
    const $toggle = $('#utiliza_volume');
    if (!$toggle.length) return;

    const atualizar = () => {
        const insumo = cadastroEhInsumo();
        const ativo = !insumo && $toggle.is(':checked');
        $('[data-campo-volume-comercial]').toggleClass('d-none', insumo);
        $('#campos_volume_comercial').toggleClass('d-none', !ativo);
        $('#volume_valor, #volume_unidade').prop('required', ativo);
    };

    $toggle.off('change.volumeComercial').on('change.volumeComercial', atualizar);
    $('#tipo_operacional').off('change.volumeComercial').on('change.volumeComercial', atualizar);
    atualizar();
}

async function inicializarUnidadesVolumeComercialCadastro(produto, isEdit) {
    const $select = $('#volume_unidade');
    if (!$select.length) return;

    const headers = { Authorization: `Bearer ${localStorage.getItem('token') || ''}` };
    const $form = $('#formNovaUnidadeVolume');
    const esconderForm = () => {
        $form.addClass('d-none');
        $('#nomeNovaUnidadeVolume, #siglaNovaUnidadeVolume').val('');
    };

    const carregarUnidades = async (selecionarId = null) => {
        const response = await fetch(`${API_URL}/produtos/unidades-volume`, { headers });
        const unidades = await response.json().catch(() => null);
        if (!response.ok || !Array.isArray(unidades)) {
            throw new Error(unidades?.error || 'Não foi possível carregar as unidades de volume.');
        }

        const selecionadaId = selecionarId != null
            ? String(selecionarId)
            : (isEdit && Number(produto?.utiliza_volume) === 1 ? String(produto.volume_unidade_id || '') : '');
        let options = '<option value="">Selecione</option>';
        unidades.forEach((unidade) => {
            options += `<option value="${unidade.id}" data-sigla="${escapeHtml(unidade.sigla)}"${String(unidade.id) === selecionadaId ? ' selected' : ''}>${escapeHtml(unidade.nome)} (${escapeHtml(unidade.sigla)})</option>`;
        });

        if (isEdit && Number(produto?.utiliza_volume) === 1 && produto.volume_unidade_id
            && !unidades.some((unidade) => String(unidade.id) === String(produto.volume_unidade_id))) {
            const label = produto.volume_unidade_nome || produto.volume_unidade || `Unidade #${produto.volume_unidade_id}`;
            options += `<option value="${escapeHtml(String(produto.volume_unidade_id))}" data-sigla="${escapeHtml(produto.volume_unidade || '')}" selected>${escapeHtml(label)} (${escapeHtml(produto.volume_unidade || '')} — inativa/histórica)</option>`;
        }

        $select.html(options);
        if (!selecionadaId && isEdit && Number(produto?.utiliza_volume) === 1) {
            const match = unidades.find((unidade) =>
                String(unidade.sigla || '').toUpperCase() === String(produto.volume_unidade || '').toUpperCase()
            );
            if (match) $select.val(String(match.id));
        }
    };

    try {
        await carregarUnidades();
    } catch (err) {
        $select.html('<option value="">Erro ao carregar unidades</option>');
        showNotification(err.message || 'Erro ao carregar unidades de volume.', 'danger');
    }

    $('#btnNovaUnidadeVolume').off('click.unidadeVolume').on('click.unidadeVolume', () => {
        $form.removeClass('d-none');
        $('#nomeNovaUnidadeVolume').trigger('focus');
    });
    $('#btnCancelarNovaUnidadeVolume').off('click.unidadeVolume').on('click.unidadeVolume', esconderForm);
    $('#btnSalvarNovaUnidadeVolume').off('click.unidadeVolume').on('click.unidadeVolume', async () => {
        const nome = String($('#nomeNovaUnidadeVolume').val() || '').trim();
        const sigla = String($('#siglaNovaUnidadeVolume').val() || '').trim().replace(/\s+/g, '').toUpperCase();
        if (!nome || nome.length > 80) {
            showNotification('Informe o nome da unidade (até 80 caracteres).', 'warning');
            $('#nomeNovaUnidadeVolume').trigger('focus');
            return;
        }
        if (!/^[A-Z0-9]{1,10}$/.test(sigla)) {
            showNotification('Informe uma sigla de até 10 caracteres, usando apenas letras e números.', 'warning');
            $('#siglaNovaUnidadeVolume').trigger('focus');
            return;
        }

        const $botao = $('#btnSalvarNovaUnidadeVolume').prop('disabled', true);
        try {
            const response = await fetch(`${API_URL}/produtos/unidades-volume`, {
                method: 'POST',
                headers: { ...headers, 'Content-Type': 'application/json' },
                body: JSON.stringify({ nome, sigla })
            });
            const resultado = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(resultado.error || 'Não foi possível cadastrar a unidade.');
            await carregarUnidades(resultado.id);
            esconderForm();
            showNotification('Unidade de volume cadastrada.', 'success');
        } catch (err) {
            showNotification(err.message || 'Erro ao cadastrar unidade de volume.', 'danger');
        } finally {
            $botao.prop('disabled', false);
        }
    });
}

// Insumos: preço de venda só quando "Produto comercializável?" estiver ligado.
function aplicarModoInsumoCamposVenda() {
    const insumo = cadastroEhInsumo();
    const comercializavel = insumo && $('#comercializavel').is(':checked');
    $('#produtoModal [data-campo-insumo-comercializavel]').prop('hidden', !insumo);
    $('#produtoModal [data-campo-venda-comercial]')
        .not('[data-campo-preco-venda-campo]')
        .prop('hidden', insumo);
    $('#produtoModal [data-campo-produto-comercial]').prop('hidden', insumo);
    if (insumo) {
        $('[data-campo-preco-venda-campo]').prop('hidden', !comercializavel);
        $('#preco_venda')
            .prop('required', comercializavel)
            .prop('disabled', !comercializavel);
        $('#label_preco_venda').text(comercializavel ? 'Valor de Venda *' : 'Preço comercial *');
    } else {
        $('[data-campo-preco-venda-campo]').prop('hidden', false);
        $('#preco_venda').prop('required', true).prop('disabled', false);
        $('#label_preco_venda').text('Preço comercial *');
    }
}
window.aplicarModoInsumoCamposVenda = aplicarModoInsumoCamposVenda;

function sincronizarFormacaoPrecoProduto(origem = 'init') {
    if (typeof ProdutoEmbalagensUI !== 'undefined'
        && ProdutoEmbalagensUI.sincronizarFormacaoPrecoApresentacaoPrincipal(origem)) {
        atualizarFormacaoPrecoMargemInfo();
        return;
    }
    const $precoCompra = $('#preco_compra');
    const $lucro = $('#lucro_percentual');
    const $precoVenda = $('#preco_venda');
    if (!$precoCompra.length || !$lucro.length || !$precoVenda.length) return;

    const numero = (valor) => parseFloat(String(valor ?? '').replace(',', '.')) || 0;
    const compraPorEmbalagem = produtoCadastroUsaCompraPorEmbalagem();
    const motor = window.MotorUnidadesMedidaCliente;

    if (compraPorEmbalagem && motor) {
        atualizarFormacaoPrecoMargemInfo();
        return;
    }

    $precoCompra.prop('readonly', false).removeClass('bg-light');

    if (cadastroEhInsumo()) {
        // Insumo comercializável: preço informado manualmente; sem markup automático.
        atualizarPreviewValorTotalEstoqueCadastro();
        return;
    }

    const precoCompra = numero($precoCompra.val());
    const precoVenda = numero($precoVenda.val());
    const lucroInformado = String($lucro.val() ?? '').trim() !== '';

    if (origem === 'venda') {
        if (precoCompra > 0 && precoVenda > 0) {
            const lucro = ((precoVenda - precoCompra) / precoCompra) * 100;
            $lucro.val(lucro.toFixed(2));
        }
        atualizarPreviewValorTotalEstoqueCadastro();
        atualizarFormacaoPrecoMargemInfo();
        return;
    }

    if (origem === 'init' && precoCompra > 0 && precoVenda > 0 && !lucroInformado) {
        const lucro = ((precoVenda - precoCompra) / precoCompra) * 100;
        $lucro.val(lucro.toFixed(2));
        atualizarPreviewValorTotalEstoqueCadastro();
        atualizarFormacaoPrecoMargemInfo();
        return;
    }

    if (precoCompra > 0) {
        const lucro = lucroInformado ? numero($lucro.val()) : 0;
        const novoPrecoVenda = precoCompra + (precoCompra * lucro / 100);
        $precoVenda.val(novoPrecoVenda.toFixed(2));
    }

    atualizarPreviewValorTotalEstoqueCadastro();
    atualizarFormacaoPrecoMargemInfo();
}

function atualizarVisibilidadeEmbalagemComercialCadastro() {
    const usaApresentacao = produtoCadastroUsaCompraPorEmbalagem();
    $('#wrap_valor_embalagem_venda').toggleClass('d-none', !usaApresentacao);
    if (!usaApresentacao) {
        $('#valor_embalagem_venda').val('R$ 0,00');
        $('#preco_compra').prop('readonly', false).removeClass('bg-light');
    }
    sincronizarFormacaoPrecoProduto(usaApresentacao ? 'embalagem' : 'init');
}
window.atualizarVisibilidadeEmbalagemComercialCadastro = atualizarVisibilidadeEmbalagemComercialCadastro;

function inicializarCalculoPreco(produto, isEdit) {
    const $precoCompra = $('#preco_compra');
    const $lucro = $('#lucro_percentual');
    const $precoVenda = $('#preco_venda');

    $precoCompra
        .off('input.precoMotor change.precoMotor')
        .on('input.precoMotor change.precoMotor', () => sincronizarFormacaoPrecoProduto('compra'));

    $lucro
        .off('input.precoMotor change.precoMotor')
        .on('input.precoMotor change.precoMotor', () => sincronizarFormacaoPrecoProduto('lucro'));

    $precoVenda
        .off('input.precoMotor change.precoMotor')
        .on('input.precoMotor change.precoMotor', () => sincronizarFormacaoPrecoProduto('venda'));

    $('#unidade')
        .off('change.apresentacoesUnidade')
        .on('change.apresentacoesUnidade', () => {
            if (typeof ProdutoEmbalagensUI !== 'undefined') {
                ProdutoEmbalagensUI.sincronizarFormacaoPrecoApresentacaoPrincipal('init');
            }
            atualizarFormacaoPrecoMargemInfo();
        });

    atualizarVisibilidadeEmbalagemComercialCadastro();
    aplicarModoInsumoCamposVenda();
    $('#tipo_operacional').off('change.camposVenda').on('change.camposVenda', function () {
        aplicarModoInsumoCamposVenda();
        sincronizarFormacaoPrecoProduto('init');
    });
    $('#comercializavel').off('change.camposVenda').on('change.camposVenda', function () {
        aplicarModoInsumoCamposVenda();
        sincronizarFormacaoPrecoProduto('init');
    });
    setTimeout(() => sincronizarFormacaoPrecoProduto('init'), 0);
}

function garantirModalConfirmacaoControlaEstoque() {
    if (document.getElementById('modalConfirmacaoControlaEstoque')) {
        return;
    }

    const html = `
        <div class="modal fade" id="modalConfirmacaoControlaEstoque" tabindex="-1" aria-labelledby="modalConfirmacaoControlaEstoqueLabel" aria-hidden="true">
            <div class="modal-dialog modal-dialog-centered">
                <div class="modal-content">
                    <div class="modal-header">
                        <h5 class="modal-title" id="modalConfirmacaoControlaEstoqueLabel">Desativar Controle de Estoque</h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Fechar"></button>
                    </div>
                    <div class="modal-body">
                        <p class="mb-2">⚠ Este produto não terá movimentação de estoque.</p>
                        <p class="mb-2">As vendas continuarão sendo registradas normalmente.</p>
                        <p class="mb-0 fw-semibold">Deseja continuar?</p>
                    </div>
                    <div class="modal-footer">
                        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal" id="btnCancelarControlaEstoque">Cancelar</button>
                        <button type="button" class="btn btn-primary" id="btnConfirmarControlaEstoque">Confirmar</button>
                    </div>
                </div>
            </div>
        </div>
    `;
    $('body').append(html);
}

function inicializarConfirmacaoControlaEstoque() {
    garantirModalConfirmacaoControlaEstoque();

    const $switch = $('#controla_estoque');
    $switch.off('change.rc80zControlaEstoque').on('change.rc80zControlaEstoque', function onToggleControlaEstoque() {
        if ($switch.is(':checked')) {
            return;
        }

        // Mantém ON até o usuário confirmar
        $switch.prop('checked', true);

        const modalEl = document.getElementById('modalConfirmacaoControlaEstoque');
        const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
        let confirmado = false;

        $('#btnConfirmarControlaEstoque').off('click.rc80z').one('click.rc80z', () => {
            confirmado = true;
            $switch.prop('checked', false);
            modal.hide();
        });

        $(modalEl).off('hidden.bs.modal.rc80z').one('hidden.bs.modal.rc80z', () => {
            if (!confirmado) {
                $switch.prop('checked', true);
            }
        });

        modal.show();
    });
}


// Salva produto
async function saveProduto() {
    const id = $('#produtoId').val();

    if ($('#venda_atacado').is(':checked')) {
        const faixaSalva = await commitFaixaAtacadoPendente(id || null);
        if (!faixaSalva) {
            return;
        }
    }

    const saldosIniciais = obterSaldosIniciaisDoFormulario();

    sincronizarFormacaoPrecoProduto('init');

    if (typeof ProdutoEmbalagensUI !== 'undefined') {
        const apresentacoes = ProdutoEmbalagensUI.coletarApresentacoesDoFormulario();
        for (let i = 0; i < apresentacoes.length; i += 1) {
            const ap = apresentacoes[i];
            if (String(ap.tipo || 'UN').toUpperCase() !== 'UN' && Number(ap.quantidade || 0) <= 0) {
                showNotification(`Apresentação ${i + 1}: informe a quantidade de conversão.`, 'warning');
                return;
            }
            if (ProdutoEmbalagensUI.utilizaConversaoAtiva()
                && Number(ap.ativa) === 1
                && !ProdutoEmbalagensUI.normalizarUnidadeRelacao(ap.unidade)) {
                showNotification(`Apresentação ${i + 1}: informe uma unidade válida para o conteúdo.`, 'warning');
                return;
            }
            if (Number(ap.compra) === 1 && String(ap.tipo || 'UN').toUpperCase() !== 'UN' && Number(ap.valor_compra || 0) <= 0) {
                showNotification(`Apresentação ${i + 1}: informe o valor de compra da embalagem.`, 'warning');
                return;
            }
        }
    }

    if ($('#produto_fracionado').is(':checked') && !unidadeVendaSuportaConversao($('#unidade').val())) {
        showNotification(
            'Produto Pesável exige unidade de venda fracionável (KG, MT, LT, M², M³, etc.).',
            'warning'
        );
        return;
    }

    const pluBruto = ($('#plu').val() || '').trim();
    const pluDigits = pluBruto.replace(/\D/g, '');
    if (pluBruto && !pluDigits) {
        showNotification('PLU inválido: use apenas dígitos.', 'warning');
        $('#plu').focus();
        return;
    }
    if (pluDigits.length > 10) {
        showNotification('PLU inválido: máximo 10 dígitos.', 'warning');
        $('#plu').focus();
        return;
    }

    if ($('#produto_fracionado').is(':checked')) {
        const controlaEstoque = $('#controla_estoque').is(':checked');
        const ref = obterReferenciaConversaoCadastro();
        if (controlaEstoque && (ref.qtd <= 0 || ref.precoCompra <= 0)) {
            showNotification(
                'Para produto pesável, informe a Quantidade Total no Estoque Inicial e o Custo por Unidade de Venda.',
                'warning'
            );
            return;
        }
    }

    const personalizacaoAtiva = $('#permite_personalizacao_ingredientes').is(':checked')
        && !cadastroEhInsumo()
        && $('#utiliza_ficha_tecnica').is(':checked');
    const utilizaFichaTecnica = $('#utiliza_ficha_tecnica').is(':checked') && !cadastroEhInsumo();
    if (!$('#produtoModal').data('fichaTecnicaCarregada')) {
        showNotification('A ficha técnica ainda está sendo carregada ou houve falha; aguarde antes de salvar.', 'warning');
        return;
    }
    if (utilizaFichaTecnica) {
        const fichaItens = coletarFichaTecnicaItens();
        if (fichaItens.length === 0) {
            showNotification('Cadastre ao menos um componente válido para utilizar a ficha técnica.', 'warning');
            return;
        }
    }
    if (personalizacaoAtiva) {
        if (!$('#produtoModal').data('fichaTecnicaCarregada')) {
            showNotification('A ficha técnica ainda não foi carregada; não é possível habilitar a personalização.', 'warning');
            return;
        }
        const fichaItens = coletarFichaTecnicaItens();
        if (!fichaItens.some((item) => item.classificacao_comercial !== 'OBRIGATORIO_OCULTO')) {
            showNotification('Cadastre ao menos um ingrediente opcional para habilitar a personalização.', 'warning');
            return;
        }
        const adicionalInvalido = fichaItens.some((item) => (
            item.classificacao_comercial === 'OPCIONAL_COM_ADICIONAL'
                ? !(item.preco_adicional > 0)
                : item.preco_adicional !== 0
        ));
        if (adicionalInvalido) {
            showNotification('Informe um preço adicional positivo para cada ingrediente opcional com adicional.', 'warning');
            return;
        }
    }

    const fracionadoAtivo = $('#produto_fracionado').is(':checked');
    const permiteVendaUnidade = fracionadoAtivo && $('#permite_venda_unidade').is(':checked');
    const pesoMedioUnidade = parseFloat($('#peso_medio_unidade').val()) || 0;
    const precoUnidadeVenda = parseFloat($('#preco_unidade').val()) || 0;

    if (permiteVendaUnidade && (pesoMedioUnidade <= 0 || precoUnidadeVenda <= 0)) {
        const camposPendentes = [];
        if (pesoMedioUnidade <= 0) camposPendentes.push('peso médio da unidade');
        if (precoUnidadeVenda <= 0) camposPendentes.push('preço por unidade');
        showNotification(
            `Para permitir venda por unidade, informe ${camposPendentes.join(' e ')} com valor maior que zero.`,
            'warning'
        );
        if (pesoMedioUnidade <= 0) {
            $('#peso_medio_unidade').focus();
        } else {
            $('#preco_unidade').focus();
        }
        return;
    }

    const data = {
        codigo: ($('#codigo').val() || '').trim(),
        nome: ($('#nome').val() || '').trim(),
        categoria_id: $('#categoria_id').val() ? String($('#categoria_id').val()) : null,
        subcategoria_id: $('#subcategoria_id').val() ? String($('#subcategoria_id').val()) : null,
        marca_id: $('#marca_id').val() ? String($('#marca_id').val()) : null,
        observacoes: ($('#produto_observacoes').val() || '').trim() || null,
        imagem_principal: ($('#produtoModal').data('produtoImagemPath') || null),
        unidade: ($('#unidade').val() || '').trim(),
        tipo_operacional: ($('#tipo_operacional').val() || 'COMERCIAL').trim(),
        setor_destino: (() => {
            const setor = String($('#setor_destino').val() || 'NENHUM').trim().toUpperCase();
            return (setor === 'COZINHA' || setor === 'BAR' || setor === 'NENHUM') ? setor : 'NENHUM';
        })(),
        permite_personalizacao_ingredientes: personalizacaoAtiva ? 1 : 0,
        utiliza_ficha_tecnica: utilizaFichaTecnica ? 1 : 0,
        preco_compra: parseFloat($('#preco_compra').val()) || 0,
        comercializavel: cadastroEhInsumo() && $('#comercializavel').is(':checked') ? 1 : 0,
        preco_venda: (() => {
            if (!cadastroEhInsumo()) return parseFloat($('#preco_venda').val()) || 0;
            if (!$('#comercializavel').is(':checked')) return undefined;
            return parseFloat($('#preco_venda').val());
        })(),
        lucro_percentual: (() => {
            const compra = parseFloat($('#preco_compra').val()) || 0;
            const venda = parseFloat($('#preco_venda').val()) || 0;
            const lucroCampo = $('#lucro_percentual').val() !== '' ? parseFloat($('#lucro_percentual').val()) : null;
            if (cadastroEhInsumo()) {
                // Comercializável: persiste margem real (compra→venda) para o lançamento de NF não zerar o preço.
                if (!$('#comercializavel').is(':checked')) return 0;
                if (Number.isFinite(lucroCampo)) return lucroCampo;
                if (compra > 0 && venda > 0) {
                    return Number((((venda - compra) / compra) * 100).toFixed(2));
                }
                return 0;
            }
            if (lucroCampo !== null && Number.isFinite(lucroCampo)) return lucroCampo;
            if (compra > 0 && venda > 0) {
                return Number((((venda - compra) / compra) * 100).toFixed(2));
            }
            return null;
        })(),
        estoque_minimo: parseFloat($('#estoque_minimo').val()) || 0,
        fornecedor: ($('#fornecedor').val() || '').trim(),
        data_validade: ($('#data_validade').val() || '').trim() || null,
        lote: ($('#lote').val() || '').trim(),
        dias_alerta_validade: parseInt($('#dias_alerta_validade').val(), 10) || 30,
        controlar_validade: $('#controlar_validade').is(':checked') ? 1 : 0,
        controla_estoque: $('#controla_estoque').is(':checked') ? 1 : 0,
        ncm: ($('#ncm').val() || '').trim(),
        cfop: ($('#cfop').val() || '').trim(),
        csosn: ($('#csosn').val() || '').trim(),
        origem: $('#origem').val() !== '' ? parseInt($('#origem').val(), 10) : 0,
        cest: ($('#cest').val() || '').trim(),
        codigo_barras: ($('#codigo_barras').val() || '').trim(),
        plu: pluDigits,
        aliquota_icms: parseFloat($('#aliquota_icms').val()) || 0,
        aliquota_pis: parseFloat($('#aliquota_pis').val()) || 0,
        aliquota_cofins: parseFloat($('#aliquota_cofins').val()) || 0,
        produto_fracionado: fracionadoAtivo ? 1 : 0,
        vendido_por_peso: fracionadoAtivo ? 1 : 0,
        produto_pesavel: fracionadoAtivo ? 1 : 0,
        integrar_balanca: $('#integrar_balanca').is(':checked') ? 1 : 0,
        permite_venda_unidade: permiteVendaUnidade ? 1 : 0,
        peso_medio_unidade: permiteVendaUnidade ? pesoMedioUnidade : 0,
        preco_unidade: permiteVendaUnidade ? precoUnidadeVenda : 0,
        venda_atacado: $('#venda_atacado').is(':checked') ? 1 : 0,
        compra_por_embalagem: produtoCadastroUsaCompraPorEmbalagem() ? 1 : 0,
        // Campos para lote inicial (apenas para novos produtos)
        data_validade_inicial: ($('#data_validade_inicial').val() || '').trim() || null
    };

    if (!cadastroEhInsumo()) {
        data.nome_comercial = ($('#nome_comercial').val() || '').trim() || null;
        data.preco_pedido = $('#preco_pedido').val() !== '' ? parseFloat($('#preco_pedido').val()) : null;
    }

    if (data.tipo_operacional === 'COMERCIAL' && $('#utiliza_volume').length) {
        data.utiliza_volume = $('#utiliza_volume').is(':checked') ? 1 : 0;
        if (data.utiliza_volume) {
            const volumeTexto = String($('#volume_valor').val() || '').trim();
            const volume = Number(volumeTexto);
            const unidadeVolume = String($('#volume_unidade').val() || '').trim().toUpperCase();
            if (!volumeTexto || !Number.isFinite(volume) || volume <= 0) {
                showNotification('Informe um volume numérico válido e maior que zero.', 'warning');
                $('#volume_valor').focus();
                return;
            }
            if (!['L', 'ML'].includes(unidadeVolume)) {
                const $unidade = $('#volume_unidade option:selected');
                const unidadeId = Number($unidade.val());
                const sigla = String($unidade.attr('data-sigla') || '').trim().toUpperCase();
                if (!Number.isSafeInteger(unidadeId) || unidadeId <= 0 || !/^[A-Z0-9]{1,10}$/.test(sigla)) {
                    showNotification('Selecione uma unidade de volume cadastrada.', 'warning');
                    $('#volume_unidade').trigger('focus');
                    return;
                }
                data.volume_unidade_id = unidadeId;
                data.volume_unidade = sigla;
            } else {
                const $unidade = $('#volume_unidade option:selected');
                const unidadeId = Number($unidade.val());
                if (Number.isSafeInteger(unidadeId) && unidadeId > 0) {
                    data.volume_unidade_id = unidadeId;
                }
                data.volume_unidade = unidadeVolume;
            }
            data.volume_valor = volume;
        }
    }

    if (typeof ProdutoEmbalagensUI !== 'undefined' && typeof ProdutoEmbalagensUI.utilizaConversaoAtiva === 'function') {
        const usaConv = ProdutoEmbalagensUI.utilizaConversaoAtiva();
        data.utiliza_conversao = usaConv ? 1 : 0;
        if (usaConv) {
            data.unidade_estoque = ($('#unidade_estoque').val() || '').trim();
            if (!data.unidade_estoque) {
                showNotification('Informe uma unidade de estoque válida.', 'warning');
                $('#unidade_estoque').focus();
                return;
            }
            data.unidade = data.unidade_estoque;
            const validacaoRel = ProdutoEmbalagensUI.validarRelacoesFormulario();
            if (!validacaoRel.ok) {
                showNotification(validacaoRel.mensagem, 'warning');
                ProdutoEmbalagensUI.focarCampoRelacao(validacaoRel.indice, validacaoRel.campo);
                return;
            }
            data.relacoes = validacaoRel.relacoes;
        } else {
            data.unidade_estoque = null;
            data.relacoes = [];
        }
    }

    if ($('#produto_fracionado').is(':checked')) {
        const ref = obterReferenciaConversaoCadastro();
        if (ref.valor > 0 && ref.qtd > 0) {
            data.valor_total_compra = ref.valor;
            data.peso_total_compra = ref.qtd;
            data.custo_por_kg = ref.precoCompra;
            data.preco_compra = custoUnitarioVendaCadastro(ref.precoCompra);
        }
    }

    if ($('#saldo_fiscal_inicial').length) {
        data.saldo_fiscal_inicial = saldosIniciais.saldo_fiscal_inicial;
        data.saldo_nao_fiscal_inicial = saldosIniciais.saldo_nao_fiscal_inicial;
    }

    data.item_fiscal = resolverItemFiscalParaSalvar(saldosIniciais);
    console.log('[AUDIT PRODUTO] Payload salvar:', JSON.stringify(data, null, 2));
    console.log('[AUDIT PRODUTO] item_fiscal enviado:', data.item_fiscal);

    // Validação para produtos com controle de validade e estoque
    const saldosProdutoModal = $('#produtoModal').data('produtoSaldos');
    const estoqueParaValidade = id && saldosProdutoModal
        ? (Number(saldosProdutoModal.saldo_fiscal || 0) + Number(saldosProdutoModal.saldo_nao_fiscal || 0) || Number(saldosProdutoModal.estoque_atual || 0))
        : saldosIniciais.estoque_total;

    if (data.controlar_validade === 1 && estoqueParaValidade > 0 && !data.data_validade_inicial) {
        showNotification('Para produtos com controle de validade e estoque, informe a data de validade.', 'warning');
        $('#data_validade_inicial').focus();
        return;
    }

    if (!data.nome) {
        showNotification('Informe o nome do produto.', 'warning');
        $('#nome').focus();
        return;
    }

    if (data.tipo_operacional === 'INSUMO' && Number(data.comercializavel) === 1) {
        const pv = Number(data.preco_venda);
        if (!Number.isFinite(pv) || pv <= 0) {
            showNotification('Para produto comercializável, informe o valor de venda maior que zero.', 'warning');
            $('#comercializavel').prop('checked', true);
            aplicarModoInsumoCamposVenda();
            $('#preco_venda').focus();
            return;
        }
    } else if (data.tipo_operacional !== 'INSUMO' && data.preco_venda <= 0) {
        showNotification('Informe um preço de venda válido.', 'warning');
        $('#preco_venda').focus();
        return;
    }

    if (data.preco_venda === undefined) {
        delete data.preco_venda;
    }

    if (data.preco_compra < 0) {
        showNotification('Preço de compra inválido.', 'warning');
        $('#preco_compra').focus();
        return;
    }

    if (saldosIniciais.saldo_fiscal_inicial < 0 || saldosIniciais.saldo_nao_fiscal_inicial < 0) {
        showNotification('Saldos iniciais não podem ser negativos.', 'warning');
        $('#saldo_fiscal_inicial').focus();
        return;
    }

    if ($('#saldo_fiscal_inicial').length && saldosIniciais.estoque_total < 0) {
        showNotification('Estoque inicial inválido.', 'warning');
        $('#saldo_fiscal_inicial').focus();
        return;
    }

    if (data.estoque_minimo < 0) {
        showNotification('Estoque mínimo inválido.', 'warning');
        $('#estoque_minimo').focus();
        return;
    }

    const url = id ? `${API_URL}/produtos/${id}` : `${API_URL}/produtos`;
    const method = id ? 'PUT' : 'POST';
    // incluir faixas temporárias (se houver) para salvar junto com o produto
    const faixasTemp = $('#produtoModal').data('faixasTemp');
    if (!id && Array.isArray(faixasTemp) && faixasTemp.length > 0) {
        data.atacado_faixas = faixasTemp;
    }

    if (typeof ProdutoEmbalagensUI !== 'undefined') {
        const precoVendaUnit = cadastroEhInsumo() ? 0 : (parseFloat($('#preco_venda').val()) || 0);
        data.embalagens = ProdutoEmbalagensUI.coletarApresentacoesDoFormulario().map((ap) => ({
            ...ap,
            preco_venda: Number((precoVendaUnit * Number(ap.quantidade || 1)).toFixed(2))
        }));
        if (data.compra_por_embalagem === 1) {
            const temEmbComercial = data.embalagens.some(
                (ap) => String(ap.tipo || 'UN').toUpperCase() !== 'UN'
                    && Number(ap.ativa ?? 1) === 1
                    && Number(ap.compra ?? 0) === 1
                    && Number(ap.quantidade || 0) > 0
            );
            if (!temEmbComercial) {
                showNotification('Ative "Compra por Embalagem" somente após cadastrar ao menos uma embalagem comercial habilitada para compra.', 'warning');
                return;
            }
        }
    }

    $.ajax({
        url: url,
        method: method,
        contentType: 'application/json',
        headers: {
            Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
        },
        data: JSON.stringify(data),
        success: async function (produtoSalvo) {
            const produtoIdSalvo = Number(produtoSalvo?.id || id || 0);
            if (
                produtoIdSalvo > 0
                && typeof ProdutoEmbalagensUI !== 'undefined'
                && typeof ProdutoEmbalagensUI.recarregarConfiguracaoPersistida === 'function'
            ) {
                try {
                    const configuracao = await ProdutoEmbalagensUI.recarregarConfiguracaoPersistida(produtoIdSalvo);
                    produtoSalvo = { ...(produtoSalvo || {}), ...configuracao };
                } catch (configErr) {
                    showNotification(
                        `Produto salvo, mas não foi possível recarregar a configuração MUC: ${configErr.responseJSON?.error || configErr.message || 'falha de comunicação.'}`,
                        'warning'
                    );
                }
            }
            persistirFichaTecnicaCadastro(produtoSalvo, function (fichaErr) {
            if (fichaErr) return;
            const $modal = $('#produtoModal');
            $modal.data('produtoRecemSalvo', produtoSalvo || null);
            $modal.data('produtoSalvoComSucesso', true);

            const produtoNormalizado = normalizarProduto(produtoSalvo || {}, window.categoriasSistema || []);
            // Completa flags/PLU do formulário (fonte do que acabou de ser salvo)
            if (!produtoNormalizado.plu) {
                produtoNormalizado.plu = String($('#plu').val() || '').replace(/\D/g, '');
            }
            if (Number(produtoNormalizado.produto_fracionado ?? 0) !== 1 && $('#produto_fracionado').is(':checked')) {
                produtoNormalizado.produto_fracionado = 1;
                produtoNormalizado.vendido_por_peso = 1;
            }
            if (produtoNormalizado.ativo == null) {
                produtoNormalizado.ativo = 1;
            }

            const eqPreferido = Number($('#balancaProdutoEquipamento').val() || 0) || null;
            const perguntarBalanca = typeof produtoSalvoElegivelPerguntaBalanca === 'function'
                && produtoSalvoElegivelPerguntaBalanca(produtoNormalizado);

            const payloadEvento = (produtoSalvo && produtoSalvo.id)
                ? produtoSalvo
                : produtoNormalizado;
            try { window.__ultimoProdutoCadastrado = payloadEvento; } catch (_) {}
            // Disparar ANTES do hide: a Central MIIP vincula neste evento.
            // hidden.bs.modal sozinho falha se o backdrop/empilhamento disparar hidden cedo demais.
            try { $(document).trigger('cds:produto-salvo', [payloadEvento]); } catch (_) {}

            // RC15.3.1 — sempre fecha o modal (fluxo padrão do ERP)
            const modalEl = document.getElementById('produtoModal');
            if (modalEl && typeof bootstrap !== 'undefined' && bootstrap.Modal) {
                const inst = bootstrap.Modal.getInstance(modalEl) || bootstrap.Modal.getOrCreateInstance(modalEl);
                inst.hide();
            } else {
                $modal.modal('hide');
            }

            // Notificações ficam atrás do modal empilhado sobre a MIIP (z-index 22000).
            const notif = document.getElementById('notification-container');
            if (notif) {
                notif.dataset.zIndexAnterior = notif.style.zIndex || '';
                notif.style.zIndex = '23000';
            }
            showNotification('Produto salvo com sucesso!', 'success');
            setTimeout(() => {
                if (notif) {
                    notif.style.zIndex = notif.dataset.zIndexAnterior || '9999';
                    delete notif.dataset.zIndexAnterior;
                }
            }, 3500);

            // Atualiza lista local se necessário
            if (window.produtosList && Array.isArray(window.produtosList)) {
                const indexExistente = window.produtosList.findIndex(p => String(p.id) === String(produtoNormalizado.id));

                if (indexExistente >= 0) {
                    window.produtosList[indexExistente] = produtoNormalizado;
                } else {
                    window.produtosList.unshift(produtoNormalizado);
                }

                if (typeof renderProdutos === 'function') {
                    renderProdutos(window.produtosList);
                }
            } else if (typeof loadProdutos === 'function') {
                loadProdutos();
            }

            if (perguntarBalanca) {
                perguntarEnvioBalancaAposSalvar(produtoNormalizado, eqPreferido);
            }
            });
        },
        error: function (xhr) {
            const erro = xhr.responseJSON?.error || 'Erro desconhecido';
            const notif = document.getElementById('notification-container');
            if (notif) {
                notif.style.zIndex = '23000';
            }
            showNotification('Erro ao salvar produto: ' + erro, 'danger');
        }
    });
}
window.saveProduto = saveProduto;


// Histórico de preços
function showHistoricoPrecos(produtoId) {
    $.ajax({
        url: `${API_URL}/produtos/${produtoId}/historico-precos`,
        method: 'GET',
        success: function (rows) {
            const modalHtml = `
                <div class="modal fade" id="historicoPrecosModal" tabindex="-1" aria-hidden="true">
                    <div class="modal-dialog modal-lg">
                        <div class="modal-content">
                            <div class="modal-header">
                                <h5 class="modal-title">Histórico de preços</h5>
                                <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                            </div>
                            <div class="modal-body">
                                <div class="table-responsive">
                                    <table class="table table-sm table-striped">
                                        <thead>
                                            <tr>
                                                <th>Data</th>
                                                <th>P. compra (de →)</th>
                                                <th>P. venda (de →)</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            ${(rows && rows.length)
                                                ? rows.map(r => `
                                                    <tr>
                                                        <td>${formatDateTime(r.created_at)}</td>
                                                        <td>${formatCurrency(r.preco_compra_anterior || 0)} → ${formatCurrency(r.preco_compra_novo || 0)}</td>
                                                        <td>${formatCurrency(r.preco_venda_anterior || 0)} → ${formatCurrency(r.preco_venda_novo || 0)}</td>
                                                    </tr>
                                                `).join('')
                                                : '<tr><td colspan="3" class="text-center">Nenhuma alteração de preço registrada ainda.</td></tr>'
                                            }
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                            <div class="modal-footer">
                                <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Fechar</button>
                            </div>
                        </div>
                    </div>
                </div>
            `;

            $('#modal-container').html(modalHtml);
            $('#historicoPrecosModal').modal('show');
        },
        error: function () {
            showNotification('Erro ao carregar histórico de preços.', 'danger');
        }
    });
}
window.showHistoricoPrecos = showHistoricoPrecos;


function historicoProduto(produtoId) {
    const token = localStorage.getItem('token') || '';
    const headers = { Authorization: 'Bearer ' + token };
    const modoFiscal = typeof isModoFiscalVisualizacaoAtivo === 'function' && isModoFiscalVisualizacaoAtivo();

    Promise.all([
        fetch(`${API_URL}/produtos/${produtoId}/historico-estoque`, { headers }).then((r) => (r.ok ? r.json() : [])),
        fetch(`${API_URL}/produtos/${produtoId}/historico-precos`, { headers }).then((r) => (r.ok ? r.json() : [])),
        fetch(`${API_URL}/produtos/${produtoId}`, { headers }).then((r) => (r.ok ? r.json() : null))
    ])
        .then(([ajustes, precos, produto]) => {
            const nomeProduto = produto?.nome || `Produto #${produtoId}`;

            const linhasAjustes = (ajustes && ajustes.length)
                ? ajustes.map((r) => `
                    <tr>
                        <td>${formatDateTime(r.criado_em)}</td>
                        <td>${escapeHtml(r.usuario_nome || '-')}</td>
                        <td>${escapeHtml(r.motivo || '-')}</td>
                        <td class="text-end">${Number(r.ajuste_fiscal || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 3 })}</td>
                        ${modoFiscal ? '' : `<td class="text-end">${Number(r.ajuste_nao_fiscal || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 3 })}</td>`}
                        <td class="text-end">${Number(r.estoque_total_antes || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 3 })} → ${Number(r.estoque_total_depois || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 3 })}</td>
                    </tr>
                `).join('')
                : `<tr><td colspan="${modoFiscal ? 5 : 6}" class="text-center text-muted">Nenhum ajuste de estoque registrado.</td></tr>`;

            const linhasPrecos = (precos && precos.length)
                ? precos.map((r) => `
                    <tr>
                        <td>${formatDateTime(r.created_at)}</td>
                        <td>${formatCurrency(r.preco_compra_anterior || 0)} → ${formatCurrency(r.preco_compra_novo || 0)}</td>
                        <td>${formatCurrency(r.preco_venda_anterior || 0)} → ${formatCurrency(r.preco_venda_novo || 0)}</td>
                    </tr>
                `).join('')
                : '<tr><td colspan="3" class="text-center text-muted">Nenhuma alteração de preço registrada.</td></tr>';

            const modalHtml = `
                <div class="modal fade" id="historicoProdutoModal" tabindex="-1" aria-hidden="true">
                    <div class="modal-dialog modal-xl modal-dialog-scrollable">
                        <div class="modal-content">
                            <div class="modal-header">
                                <h5 class="modal-title">Histórico — ${escapeHtml(nomeProduto)}</h5>
                                <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                            </div>
                            <div class="modal-body">
                                <ul class="nav nav-tabs mb-3" role="tablist">
                                    <li class="nav-item" role="presentation">
                                        <button class="nav-link active" data-bs-toggle="tab" data-bs-target="#hist-ajustes" type="button">Ajustes de Estoque</button>
                                    </li>
                                    <li class="nav-item" role="presentation">
                                        <button class="nav-link" data-bs-toggle="tab" data-bs-target="#hist-precos" type="button">Preços</button>
                                    </li>
                                </ul>
                                <div class="tab-content">
                                    <div class="tab-pane fade show active" id="hist-ajustes">
                                        <div class="table-responsive">
                                            <table class="table table-sm table-striped">
                                                <thead>
                                                    <tr>
                                                        <th>Data</th>
                                                        <th>Usuário</th>
                                                        <th>Motivo</th>
                                                        <th class="text-end">Ajuste Fiscal</th>
                                                        ${modoFiscal ? '' : '<th class="text-end">Ajuste Não Fiscal</th>'}
                                                        <th class="text-end">Total (antes → depois)</th>
                                                    </tr>
                                                </thead>
                                                <tbody>${linhasAjustes}</tbody>
                                            </table>
                                        </div>
                                    </div>
                                    <div class="tab-pane fade" id="hist-precos">
                                        <div class="table-responsive">
                                            <table class="table table-sm table-striped">
                                                <thead>
                                                    <tr>
                                                        <th>Data</th>
                                                        <th>P. compra (de →)</th>
                                                        <th>P. venda (de →)</th>
                                                    </tr>
                                                </thead>
                                                <tbody>${linhasPrecos}</tbody>
                                            </table>
                                        </div>
                                    </div>
                                </div>
                            </div>
                            <div class="modal-footer">
                                <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Fechar</button>
                            </div>
                        </div>
                    </div>
                </div>
            `;

            $('#historicoProdutoModal').remove();
            $('#modal-container').append(modalHtml);
            $('#historicoProdutoModal').modal('show');
        })
        .catch(() => {
            showNotification('Erro ao carregar histórico do produto.', 'danger');
        });
}
window.historicoProduto = historicoProduto;


// Excluir produto
function deleteProduto(id) {
    if (!confirm('Tem certeza que deseja excluir este produto?')) {
        return;
    }

    $.ajax({
        url: `${API_URL}/produtos/${id}`,
        method: 'DELETE',
        headers: {
            Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
        },
        success: function () {
            showNotification('Produto excluído com sucesso!', 'success');
            loadProdutos();
        },
        error: function (xhr) {
            const erro = xhr.responseJSON?.error || 'Erro desconhecido';
            showNotification('Erro ao excluir produto: ' + erro, 'danger');
        }
    });
}
window.deleteProduto = deleteProduto;


// Editar produto
function editProduto(id) {
    $.ajax({
        url: `${API_URL}/produtos/${id}`,
        method: 'GET',
        headers: {
            Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
        },
        success: function (produto) {
            showProdutoModal(produto);
        },
        error: function () {
            showNotification('Erro ao carregar produto para edição.', 'danger');
        }
    });
}
window.editProduto = editProduto;


function abrirModalAjustarEstoque(produtoId) {
    if (!podeAjustarEstoque()) {
        showNotification('Acesso restrito: apenas ADMIN ou SUPER_ADMIN podem ajustar estoque.', 'warning');
        return;
    }

    const modoFiscal = typeof isModoFiscalVisualizacaoAtivo === 'function' && isModoFiscalVisualizacaoAtivo();

    $.ajax({
        url: `${API_URL}/produtos/${produtoId}`,
        method: 'GET',
        headers: {
            Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
        },
        success: function (produto) {
            const saldoFiscal = Number(produto.saldo_fiscal ?? 0);
            const saldoNaoFiscal = Number(produto.saldo_nao_fiscal ?? 0);
            const estoqueTotal = Number(produto.estoque_atual ?? (saldoFiscal + saldoNaoFiscal));
            const unidade = produto.unidade || '';
            const opcoesFormato = { produtoFracionado: produtoUsaConversaoUnidades(produto) };
            const stepAjuste = obterStepEstoqueProduto(unidade, opcoesFormato.produtoFracionado);
            const controlaValidade = Number(produto.controlar_validade || 0) === 1;

            const camposFiscal = modoFiscal ? `
                <div class="col-md-6 mb-3">
                    <label class="form-label">Saldo Fiscal Atual</label>
                    <input type="text" class="form-control bg-light" readonly value="${formatarEstoqueProduto(saldoFiscal, unidade, opcoesFormato)}">
                </div>
                <div class="col-md-6 mb-3">
                    <label for="ajuste_fiscal" class="form-label">Ajuste Fiscal (+/-)</label>
                    <input type="number" step="${stepAjuste}" class="form-control" id="ajuste_fiscal" value="0">
                </div>
            ` : `
                <div class="col-md-4 mb-3">
                    <label class="form-label">Saldo Fiscal Atual</label>
                    <input type="text" class="form-control bg-light" readonly value="${formatarEstoqueProduto(saldoFiscal, unidade, opcoesFormato)}">
                </div>
                <div class="col-md-4 mb-3">
                    <label class="form-label">Saldo Não Fiscal Atual</label>
                    <input type="text" class="form-control bg-light" readonly value="${formatarEstoqueProduto(saldoNaoFiscal, unidade, opcoesFormato)}">
                </div>
                <div class="col-md-4 mb-3">
                    <label class="form-label">Estoque Total</label>
                    <input type="text" class="form-control bg-light" readonly value="${formatarEstoqueProduto(estoqueTotal, unidade, opcoesFormato)}">
                </div>
                <div class="col-md-6 mb-3">
                    <label for="ajuste_fiscal" class="form-label">Ajuste Fiscal (+/-)</label>
                    <input type="number" step="${stepAjuste}" class="form-control" id="ajuste_fiscal" value="0">
                </div>
                <div class="col-md-6 mb-3">
                    <label for="ajuste_nao_fiscal" class="form-label">Ajuste Não Fiscal (+/-)</label>
                    <input type="number" step="${stepAjuste}" class="form-control" id="ajuste_nao_fiscal" value="0">
                </div>
            `;

            const camposValidade = controlaValidade ? `
                <div class="col-12"><hr class="my-2"><small class="text-muted">Produto com controle de validade — informe validade em ajustes positivos.</small></div>
                <div class="col-md-4 mb-3">
                    <label for="ajuste_lote" class="form-label">Lote</label>
                    <input type="text" class="form-control" id="ajuste_lote" value="">
                </div>
                <div class="col-md-4 mb-3">
                    <label for="ajuste_data_fabricacao" class="form-label">Data Fabricação</label>
                    <input type="date" class="form-control" id="ajuste_data_fabricacao" value="">
                </div>
                <div class="col-md-4 mb-3">
                    <label for="ajuste_data_validade" class="form-label">Data Validade</label>
                    <input type="date" class="form-control" id="ajuste_data_validade" value="">
                </div>
            ` : '';

            const modalHtml = `
                <div class="modal fade" id="ajustarEstoqueModal" tabindex="-1" aria-hidden="true">
                    <div class="modal-dialog">
                        <div class="modal-content">
                            <div class="modal-header">
                                <h5 class="modal-title">Ajustar Estoque — ${escapeHtml(produto.nome || '')}</h5>
                                <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                            </div>
                            <div class="modal-body">
                                <form id="ajustarEstoqueForm">
                                    <input type="hidden" id="ajuste_produto_id" value="${produtoId}">
                                    <input type="hidden" id="ajuste_controla_validade" value="${controlaValidade ? 1 : 0}">
                                    <div class="row">
                                        ${camposFiscal}
                                        ${camposValidade}
                                        <div class="col-12 mb-3">
                                            <label for="ajuste_motivo" class="form-label">Motivo *</label>
                                            <textarea class="form-control" id="ajuste_motivo" rows="2" required placeholder="Descreva o motivo do ajuste"></textarea>
                                        </div>
                                    </div>
                                </form>
                            </div>
                            <div class="modal-footer">
                                <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancelar</button>
                                <button type="button" class="btn btn-primary" onclick="salvarAjusteEstoque()">Confirmar Ajuste</button>
                            </div>
                        </div>
                    </div>
                </div>
            `;

            $('#ajustarEstoqueModal').remove();
            $('#modal-container').append(modalHtml);
            $('#ajustarEstoqueModal').modal('show');
        },
        error: function () {
            showNotification('Erro ao carregar produto para ajuste de estoque.', 'danger');
        }
    });
}
window.abrirModalAjustarEstoque = abrirModalAjustarEstoque;


function salvarAjusteEstoque() {
    const produtoId = $('#ajuste_produto_id').val();
    const motivo = ($('#ajuste_motivo').val() || '').trim();
    const ajusteFiscal = parseFloat($('#ajuste_fiscal').val()) || 0;
    const ajusteNaoFiscal = parseFloat($('#ajuste_nao_fiscal').val()) || 0;
    const controlaValidade = $('#ajuste_controla_validade').val() === '1';
    const modoFiscal = typeof isModoFiscalVisualizacaoAtivo === 'function' && isModoFiscalVisualizacaoAtivo();

    if (!motivo) {
        showNotification('Informe o motivo do ajuste.', 'warning');
        $('#ajuste_motivo').focus();
        return;
    }

    if (ajusteFiscal === 0 && ajusteNaoFiscal === 0) {
        showNotification('Informe ao menos um ajuste diferente de zero.', 'warning');
        $('#ajuste_fiscal').focus();
        return;
    }

    const ajustePositivo = Math.max(0, ajusteFiscal) + Math.max(0, (modoFiscal ? 0 : ajusteNaoFiscal));
    if (controlaValidade && ajustePositivo > 0 && !($('#ajuste_data_validade').val() || '').trim()) {
        showNotification('Informe a data de validade para ajuste positivo em produto com controle de validade.', 'warning');
        $('#ajuste_data_validade').focus();
        return;
    }

    const payload = {
        ajuste_fiscal: ajusteFiscal,
        ajuste_nao_fiscal: modoFiscal ? 0 : ajusteNaoFiscal,
        motivo
    };

    if (controlaValidade) {
        payload.lote = ($('#ajuste_lote').val() || '').trim() || undefined;
        payload.data_fabricacao = ($('#ajuste_data_fabricacao').val() || '').trim() || undefined;
        payload.data_validade = ($('#ajuste_data_validade').val() || '').trim() || undefined;
    }

    const headers = {
      Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
    };
    if (window.CdsEmpresaContexto && typeof CdsEmpresaContexto.headersJson === 'function') {
      const extra = CdsEmpresaContexto.headersJson();
      if (extra['X-Empresa-Id']) headers['X-Empresa-Id'] = extra['X-Empresa-Id'];
    }
    $.ajax({
        url: `${API_URL}/produtos/${produtoId}/ajustar-estoque`,
        method: 'POST',
        contentType: 'application/json',
        headers,
        data: JSON.stringify(payload),
        success: function () {
            $('#ajustarEstoqueModal').modal('hide');
            showNotification('Estoque ajustado com sucesso!', 'success');
            loadProdutos();
        },
        error: function (xhr) {
            const erro = xhr.responseJSON?.error || 'Erro desconhecido';
            showNotification('Erro ao ajustar estoque: ' + erro, 'danger');
        }
    });
}
window.salvarAjusteEstoque = salvarAjusteEstoque;


// Visualizar produto
function viewProduto(id) {
    const modoFiscal = typeof modoFiscalQueryParam === 'function' ? modoFiscalQueryParam() : '0';

    $.ajax({
        url: `${API_URL}/produtos/${id}?modo_fiscal=${modoFiscal}`,
        method: 'GET',
        headers: {
            Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
        },
        success: function (produto) {
            const produtoNormalizado = normalizarProduto(produto, window.categoriasSistema || []);
            const modalHtml = `
                <div class="modal fade" id="viewProdutoModal" tabindex="-1" aria-hidden="true">
                    <div class="modal-dialog">
                        <div class="modal-content">
                            <div class="modal-header d-flex align-items-center justify-content-between">
                                <h5 class="modal-title">Detalhes do Produto</h5>
                                <div class="d-flex gap-2">
                                    <button type="button" class="btn btn-outline-secondary btn-sm" onclick="minimizarModal('viewProdutoModal')" title="Minimizar">
                                        <i class="fas fa-window-minimize"></i>
                                    </button>
                                    <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                                </div>
                            </div>
                            <div class="modal-body">
                                <p><strong>Nome:</strong> ${escapeHtml(produtoNormalizado.nome || '-')}</p>
                                <p><strong>Código:</strong> ${escapeHtml(produtoNormalizado.codigo || '-')}</p>
                                <p><strong>Categoria:</strong> ${escapeHtml(produtoNormalizado.categoria || '-')}</p>
                                <p><strong>Subcategoria:</strong> ${escapeHtml(produtoNormalizado.subcategoria || '-')}</p>
                                <p><strong>Unidade:</strong> ${escapeHtml(produtoNormalizado.unidade || '-')}</p>
                                <p><strong>Conversão de Unidades:</strong> ${produtoUsaConversaoUnidades(produtoNormalizado) ? 'Sim (venda fracionada)' : 'Não'}</p>
                                <p><strong>Preço de Compra:</strong> ${
                                    produtoUsaConversaoUnidades(produtoNormalizado)
                                        ? `R$ ${formatarCustoUnitarioCadastro(produtoNormalizado.preco_compra, true)} / ${escapeHtml(String(produtoNormalizado.unidade || 'un').toUpperCase())}`
                                        : formatCurrency(produtoNormalizado.preco_compra || 0)
                                }</p>
                                <p><strong>Preço de Venda:</strong> ${formatCurrency(produtoNormalizado.preco_venda || 0)}</p>
                                ${formatarEstoqueDetalheProduto(produto)}
                                <p><strong>Estoque Mínimo:</strong> ${Number(produtoNormalizado.estoque_minimo || 0)}</p>
                                <p><strong>Fornecedor:</strong> ${escapeHtml(produtoNormalizado.fornecedor || '-')}</p>
                            </div>
                            <div class="modal-footer">
                                <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Fechar</button>
                            </div>
                        </div>
                    </div>
                </div>
            `;

            $('#modal-container').html(modalHtml);
            $('#viewProdutoModal').modal('show');
        },
        error: function () {
            showNotification('Erro ao carregar detalhes do produto.', 'danger');
        }
    });
}
window.viewProduto = viewProduto;

// ============================================
// FUNÇÕES DE PROMOÇÕES INTELIGENTES
// ============================================

/**
 * Carrega dados do dashboard de promoções (card)
 */
async function carregarDashboardPromocoes() {
    try {
        const response = await fetch(`${API_URL}/produtos/promocoes/dashboard`, {
            method: 'GET',
            headers: {
                Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
            }
        });

        if (!response.ok) {
            console.error('Erro ao carregar dashboard de promoções');
            return;
        }

        const dados = await response.json();

        // Atualizar elementos do card
        $('#qtdSugestoesProdutos').text(dados.sugestoes_pendentes || 0);
        $('#qtdPromocoesProdutos').text(dados.promocoes_ativas || 0);
    } catch (error) {
        console.error('Erro ao carregar dashboard de promoções:', error);
    }
}

function formatarMoedaPromocao(valor) {
    return Number(valor || 0).toLocaleString('pt-BR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
}

async function carregarEstatisticasPromocoes() {
    try {
        const response = await fetch(`${API_URL}/produtos/promocoes/dashboard`, {
            method: 'GET',
            headers: {
                Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
            }
        });

        if (!response.ok) {
            console.error('Erro ao carregar estatísticas de promoções');
            return;
        }

        const dados = await response.json();

        $('#statsPromocoesCriadas').text(dados.promocoes_criadas || 0);
        $('#statsProdutosSalvosVencimento').text(dados.produtos_salvos_vencimento || 0);
        $('#statsReceitaGerada').text(`R$ ${formatarMoedaPromocao(dados.receita_gerada || 0)}`);
        $('#statsPerdasEvitadas').text(`R$ ${formatarMoedaPromocao(dados.perdas_evitadas || 0)}`);
    } catch (error) {
        console.error('Erro ao carregar estatísticas de promoções:', error);
    }
}

/**
 * Abre modal com sugestões de promoções
 */
async function abrirModalPromocoesProdutos() {
    // Limpar modal anterior
    $('#modalPromocoesProdutos').remove();

    const modalHtml = `
        <div class="modal fade" id="modalPromocoesProdutos" tabindex="-1" aria-hidden="true">
            <div class="modal-dialog modal-lg modal-dialog-scrollable">
                <div class="modal-content">
                    <div class="modal-header">
                        <h5 class="modal-title">Promoções Inteligentes - Sugestões</h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Fechar"></button>
                    </div>
                    <div class="modal-body">
                        <div class="d-flex flex-wrap align-items-end justify-content-between gap-2">
                            <ul class="nav nav-tabs flex-grow-1" id="abas-promocoes" role="tablist">
                                <li class="nav-item" role="presentation">
                                    <button class="nav-link active" id="aba-sugestoes" data-bs-toggle="tab" data-bs-target="#painel-sugestoes" type="button" role="tab" aria-controls="painel-sugestoes" aria-selected="true">
                                        Sugestões
                                    </button>
                                </li>
                                <li class="nav-item" role="presentation">
                                    <button class="nav-link" id="aba-ativas" data-bs-toggle="tab" data-bs-target="#painel-ativas" type="button" role="tab" aria-controls="painel-ativas" aria-selected="false">
                                        Ativas
                                    </button>
                                </li>
                                <li class="nav-item" role="presentation">
                                    <button class="nav-link" id="aba-encerradas" data-bs-toggle="tab" data-bs-target="#painel-encerradas" type="button" role="tab" aria-controls="painel-encerradas" aria-selected="false">
                                        Encerradas
                                    </button>
                                </li>
                                <li class="nav-item" role="presentation">
                                    <button class="nav-link" id="aba-estatisticas" data-bs-toggle="tab" data-bs-target="#painel-estatisticas" type="button" role="tab" aria-controls="painel-estatisticas" aria-selected="false">
                                        Estatísticas
                                    </button>
                                </li>
                            </ul>
                            <div class="input-group input-group-sm mb-1" id="busca-promocoes-wrap" style="max-width: 280px; min-width: 200px;">
                                <span class="input-group-text"><i class="fas fa-search" aria-hidden="true"></i></span>
                                <input
                                    type="search"
                                    class="form-control"
                                    id="buscaPromocoesInteligentes"
                                    placeholder="Buscar produto..."
                                    aria-label="Buscar produto nas promoções"
                                    autocomplete="off"
                                >
                                <button type="button" class="btn btn-outline-secondary" id="btnLimparBuscaPromocoes" title="Limpar busca" aria-label="Limpar busca">
                                    <i class="fas fa-times" aria-hidden="true"></i>
                                </button>
                            </div>
                        </div>

                        <div class="tab-content mt-3" id="conteudo-abas-promocoes">
                            <!-- ABA SUGESTÕES -->
                            <div class="tab-pane fade show active" id="painel-sugestoes" role="tabpanel" aria-labelledby="aba-sugestoes">
                                <div id="lista-sugestoes" class="spinner-wrapper">
                                    <div class="text-center">
                                        <div class="spinner-border spinner-border-sm text-primary"></div>
                                        <p class="text-muted mt-2">Carregando sugestões...</p>
                                    </div>
                                </div>
                            </div>

                            <!-- ABA ATIVAS -->
                            <div class="tab-pane fade" id="painel-ativas" role="tabpanel" aria-labelledby="aba-ativas">
                                <div id="lista-promocoes-ativas" class="spinner-wrapper">
                                    <div class="text-center">
                                        <div class="spinner-border spinner-border-sm text-primary"></div>
                                        <p class="text-muted mt-2">Carregando promoções ativas...</p>
                                    </div>
                                </div>
                            </div>

                            <!-- ABA ENCERRADAS -->
                            <div class="tab-pane fade" id="painel-encerradas" role="tabpanel" aria-labelledby="aba-encerradas">
                                <div id="lista-promocoes-encerradas" class="spinner-wrapper">
                                    <div class="text-center">
                                        <div class="spinner-border spinner-border-sm text-primary"></div>
                                        <p class="text-muted mt-2">Carregando promoções encerradas...</p>
                                    </div>
                                </div>
                            </div>

                            <!-- ABA ESTATÍSTICAS -->
                            <div class="tab-pane fade" id="painel-estatisticas" role="tabpanel" aria-labelledby="aba-estatisticas">
                                <div class="row g-3">
                                    <div class="col-12 col-md-6 col-xl-3">
                                        <div class="card h-100 border-secondary border-1 shadow-sm">
                                            <div class="card-body py-3 px-3 text-center">
                                                <p class="text-uppercase text-muted small mb-2">Promoções criadas</p>
                                                <p class="h5 fw-bold mb-0" id="statsPromocoesCriadas">0</p>
                                            </div>
                                        </div>
                                    </div>
                                    <div class="col-12 col-md-6 col-xl-3">
                                        <div class="card h-100 border-secondary border-1 shadow-sm">
                                            <div class="card-body py-3 px-3 text-center">
                                                <p class="text-uppercase text-muted small mb-2">Produtos salvos do vencimento</p>
                                                <p class="h5 fw-bold mb-0" id="statsProdutosSalvosVencimento">0</p>
                                            </div>
                                        </div>
                                    </div>
                                    <div class="col-12 col-md-6 col-xl-3">
                                        <div class="card h-100 border-secondary border-1 shadow-sm">
                                            <div class="card-body py-3 px-3 text-center">
                                                <p class="text-uppercase text-muted small mb-2">Receita gerada por promoções</p>
                                                <p class="h5 fw-bold mb-0" id="statsReceitaGerada">R$ 0,00</p>
                                            </div>
                                        </div>
                                    </div>
                                    <div class="col-12 col-md-6 col-xl-3">
                                        <div class="card h-100 border-secondary border-1 shadow-sm">
                                            <div class="card-body py-3 px-3 text-center">
                                                <p class="text-uppercase text-muted small mb-2">Perdas evitadas</p>
                                                <p class="h5 fw-bold mb-0" id="statsPerdasEvitadas">R$ 0,00</p>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div class="modal-footer">
                        <button type="button" class="btn btn-warning" onclick="verificarPromocoeExpiradas()">
                            <i class="fas fa-exclamation-triangle"></i> Verificar Expiradas
                        </button>
                        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Fechar</button>
                        <button type="button" class="btn btn-primary" onclick="abrirModalGerarSugestoesAvancado()">
                            <i class="fas fa-magic"></i> Gerar Sugestões
                        </button>
                    </div>
                </div>
            </div>
        </div>
    `;

    // Adicionar modal ao DOM
    if (!$('#modal-container').length) {
        $('body').append('<div id="modal-container"></div>');
    }
    $('#modal-container').html(modalHtml);

    // Mostrar modal
    const modal = new bootstrap.Modal(document.getElementById('modalPromocoesProdutos'));
    modal.show();

    configurarBuscaPromocoesInteligentes();

    // Carregar dados das três abas e as estatísticas da promoção inteligente
    carregarEstatisticasPromocoes();
    carregarSugestoesPromocoes(true);
    carregarPromocoes('ativas');
    carregarPromocoes('encerradas');
}

/**
 * Configura busca por produto nas abas Sugestões / Ativas / Encerradas.
 */
function configurarBuscaPromocoesInteligentes() {
    const input = document.getElementById('buscaPromocoesInteligentes');
    const btnLimpar = document.getElementById('btnLimparBuscaPromocoes');
    const wrap = document.getElementById('busca-promocoes-wrap');
    if (!input || !wrap) return;

    const aplicar = () => filtrarListasPromocoesInteligentes(input.value);

    input.addEventListener('input', aplicar);
    if (btnLimpar) {
        btnLimpar.addEventListener('click', () => {
            input.value = '';
            aplicar();
            input.focus();
        });
    }

    const abas = document.getElementById('abas-promocoes');
    if (abas) {
        abas.addEventListener('shown.bs.tab', (ev) => {
            const alvo = ev.target?.getAttribute('data-bs-target') || '';
            const esconder = alvo === '#painel-estatisticas';
            wrap.classList.toggle('d-none', esconder);
            if (!esconder) aplicar();
        });
    }
}

/**
 * Filtra as tabelas de promoções pelo termo digitado (nome do produto / texto da linha).
 */
function filtrarListasPromocoesInteligentes(termo) {
    const query = String(termo || '').trim().toLowerCase();
    const paineis = ['#lista-sugestoes', '#lista-promocoes-ativas', '#lista-promocoes-encerradas'];

    paineis.forEach((seletor) => {
        const container = document.querySelector(seletor);
        if (!container) return;

        const rows = container.querySelectorAll('table tbody tr');
        if (!rows.length) {
            const vazioBusca = container.querySelector('.alerta-busca-promocoes-vazia');
            if (vazioBusca) vazioBusca.remove();
            return;
        }

        let visiveis = 0;
        rows.forEach((tr) => {
            const texto = (tr.textContent || '').toLowerCase();
            const match = !query || texto.includes(query);
            tr.style.display = match ? '' : 'none';
            if (match) visiveis += 1;
        });

        let alerta = container.querySelector('.alerta-busca-promocoes-vazia');
        if (query && visiveis === 0) {
            if (!alerta) {
                alerta = document.createElement('div');
                alerta.className = 'alert alert-secondary mt-2 mb-0 alerta-busca-promocoes-vazia';
                alerta.innerHTML = '<i class="fas fa-search"></i> Nenhum produto encontrado para esta busca.';
                container.appendChild(alerta);
            }
        } else if (alerta) {
            alerta.remove();
        }
    });
}

window.filtrarListasPromocoesInteligentes = filtrarListasPromocoesInteligentes;

window.abrirModalPromocoesProdutos = abrirModalPromocoesProdutos;

/**
 * Abre modal avançado para gerar sugestões com seleção de produtos e desconto customizável
 */
async function abrirModalGerarSugestoesAvancado() {
    // Limpar modal anterior
    $('#modalGerarSugestoesAvancado').remove();

    const modalHtml = `
        <div class="modal fade" id="modalGerarSugestoesAvancado" tabindex="-1" aria-hidden="true">
            <div class="modal-dialog modal-lg modal-dialog-scrollable">
                <div class="modal-content">
                    <div class="modal-header">
                        <h5 class="modal-title">
                            <i class="fas fa-cog"></i> Gerar Sugestões de Promoções
                        </h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Fechar"></button>
                    </div>
                    <div class="modal-body">
                        <!-- Seção de Desconto -->
                        <div class="mb-4">
                            <label for="descontoPercentual" class="form-label">
                                <strong>Desconto Percentual (%)</strong>
                            </label>
                            <div class="input-group">
                                <input type="number" class="form-control" id="descontoPercentual" 
                                    value="15" min="1" max="100" step="0.5">
                                <span class="input-group-text">%</span>
                            </div>
                            <small class="form-text text-muted">Deixe em branco para usar o desconto padrão (15%)</small>
                        </div>

                        <!-- Seção de Seleção de Produtos -->
                        <div class="mb-3">
                            <div class="d-flex justify-content-between align-items-center mb-2">
                                <label class="form-label mb-0">
                                    <strong>Selecionar Produtos</strong>
                                </label>
                                <div>
                                    <button type="button" class="btn btn-sm btn-outline-secondary" onclick="selecionarTodosProdutosAvancado()">
                                        Selecionar Todos
                                    </button>
                                    <button type="button" class="btn btn-sm btn-outline-secondary" onclick="desseleccionarTodosProdutosAvancado()">
                                        Desselecionar Todos
                                    </button>
                                </div>
                            </div>
                        </div>

                        <!-- Lista de Produtos com Checkboxes -->
                        <div id="listaProdutosAvancado" class="border rounded p-3" style="max-height: 300px; overflow-y: auto;">
                            <div class="text-center">
                                <div class="spinner-border spinner-border-sm text-primary"></div>
                                <p class="text-muted mt-2">Carregando produtos...</p>
                            </div>
                        </div>

                        <small class="form-text text-muted d-block mt-2">
                            <strong id="qtdProdutosSelecionados">0</strong> produtos selecionados.
                            Elegíveis por validade (até 7 dias) ou giro baixo (15+ dias sem venda).
                        </small>
                    </div>

                    <div class="modal-footer">
                        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancelar</button>
                        <button type="button" class="btn btn-primary" onclick="gerarSugestoesAvancado()">
                            <i class="fas fa-check-circle"></i> Gerar Sugestões
                        </button>
                    </div>
                </div>
            </div>
        </div>
    `;

    // Adicionar modal ao DOM
    if (!$('#modal-container-avancado').length) {
        $('body').append('<div id="modal-container-avancado"></div>');
    }
    $('#modal-container-avancado').html(modalHtml);

    // Fechar modal de sugestões anterior, se estiver aberto
    const modalSugestoesEl = document.getElementById('modalPromocoesProdutos');
    if (modalSugestoesEl) {
        const modalSugestoes = bootstrap.Modal.getInstance(modalSugestoesEl) || new bootstrap.Modal(modalSugestoesEl);
        modalSugestoes.hide();
    }

    // Mostrar modal avançado
    const modal = new bootstrap.Modal(document.getElementById('modalGerarSugestoesAvancado'));
    modal.show();

    // Carregar produtos elegíveis para promoção (validade + giro)
    await carregarProdutosElegiveisPromocao();
}

window.abrirModalGerarSugestoesAvancado = abrirModalGerarSugestoesAvancado;

function montarDetalheProdutoElegivel(produto) {
    if (Number(produto.controlar_validade) === 1 && Number.isFinite(Number(produto.dias_para_vencer))) {
        const dias = Number(produto.dias_para_vencer);
        if (dias < 0) {
            return `Validade: venceu há ${Math.abs(dias)} dia(s)`;
        }
        if (dias === 0) {
            return 'Validade: vence hoje';
        }
        return `Validade: ${dias} dia(s) para vencer`;
    }

    if (Number.isFinite(Number(produto.dias_sem_venda))) {
        return `Sem venda há ${produto.dias_sem_venda} dia(s)`;
    }

    if (String(produto.motivo || '').includes('Nunca Vendeu')) {
        return 'Nunca vendido';
    }

    return 'Elegível para promoção';
}

/**
 * Carrega produtos elegíveis para sugestão (validade ou giro baixo)
 */
async function carregarProdutosElegiveisPromocao() {
    const container = $('#listaProdutosAvancado');

    try {
        const response = await fetch(`${API_URL}/produtos/promocoes/produtos-elegiveis`, {
            method: 'GET',
            headers: {
                Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
            }
        });

        if (!response.ok) {
            throw new Error('Erro ao carregar produtos elegíveis');
        }

        const produtosElegiveis = await response.json();

        if (!produtosElegiveis || produtosElegiveis.length === 0) {
            container.html(`
                <div class="alert alert-info">
                    <i class="fas fa-info-circle"></i> Nenhum produto elegível no momento.
                    Produtos entram aqui por validade próxima/vencida ou por giro baixo (15+ dias sem venda).
                </div>
            `);
            return;
        }

        let html = '<div class="list-group">';

        produtosElegiveis.forEach(p => {
            const detalhe = montarDetalheProdutoElegivel(p);

            html += `
                <label class="list-group-item">
                    <div class="d-flex align-items-center">
                        <input type="checkbox" class="form-check-input me-3 checkbox-produto-avancado" 
                            value="${p.id}" data-nome="${escapeHtml(p.nome)}" data-preco="${p.preco_venda}">
                        <div class="flex-grow-1">
                            <div class="d-flex justify-content-between align-items-start gap-2">
                                <strong>${escapeHtml(p.nome)}</strong>
                                ${formatarBadgeMotivoSugestao(p.motivo)}
                            </div>
                            <small class="text-muted">
                                ${escapeHtml(detalhe)} |
                                Estoque: ${formatarEstoqueExibicaoTela(p)} |
                                Preço: ${formatCurrency(p.preco_venda || 0)}
                            </small>
                        </div>
                    </div>
                </label>
            `;
        });

        html += '</div>';
        container.html(html);

        $('.checkbox-produto-avancado').on('change', atualizarContadorProdutosSelecionados);
        atualizarContadorProdutosSelecionados();
    } catch (error) {
        console.error('Erro ao carregar produtos elegíveis:', error);
        container.html(`
            <div class="alert alert-danger">
                <i class="fas fa-exclamation-circle"></i> Erro ao carregar produtos elegíveis.
            </div>
        `);
    }
}

window.carregarProdutosElegiveisPromocao = carregarProdutosElegiveisPromocao;

/** @deprecated Use carregarProdutosElegiveisPromocao */
async function carregarProdutosComValidade() {
    return carregarProdutosElegiveisPromocao();
}

window.carregarProdutosComValidade = carregarProdutosComValidade;

/**
 * Atualiza contador de produtos selecionados
 */
function atualizarContadorProdutosSelecionados() {
    const qtd = $('.checkbox-produto-avancado:checked').length;
    $('#qtdProdutosSelecionados').text(qtd);
}

/**
 * Seleciona todos os produtos
 */
function selecionarTodosProdutosAvancado() {
    $('.checkbox-produto-avancado').prop('checked', true);
    atualizarContadorProdutosSelecionados();
}

window.selecionarTodosProdutosAvancado = selecionarTodosProdutosAvancado;

/**
 * Desseleciona todos os produtos
 */
function desseleccionarTodosProdutosAvancado() {
    $('.checkbox-produto-avancado').prop('checked', false);
    atualizarContadorProdutosSelecionados();
}

window.desseleccionarTodosProdutosAvancado = desseleccionarTodosProdutosAvancado;

/**
 * Gera sugestões com opções avançadas (múltiplos produtos e desconto customizável)
 */
async function gerarSugestoesAvancado() {
    // Obter produtos selecionados
    const produtosSelecionados = $('.checkbox-produto-avancado:checked').map(function() {
        return parseInt($(this).val());
    }).get();

    if (produtosSelecionados.length === 0) {
        showNotification('Selecione pelo menos um produto', 'warning');
        return;
    }

    // Obter desconto percentual
    const desconto = parseFloat($('#descontoPercentual').val()) || 15;

    if (desconto <= 0 || desconto > 100) {
        showNotification('Desconto deve estar entre 1% e 100%', 'warning');
        return;
    }

    try {
        const response = await fetch(`${API_URL}/produtos/promocoes/gerar-sugestoes`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
            },
            body: JSON.stringify({
                produto_ids: produtosSelecionados,
                desconto_percentual: desconto
            })
        });

        if (!response.ok) {
            throw new Error('Erro ao gerar sugestões');
        }

        const resultado = await response.json();
        showNotification(
            resultado.message || `${resultado.total} sugestão(ões) gerada(s).`,
            resultado.total > 0 ? 'success' : 'info'
        );
        
        // Fechar modal
        bootstrap.Modal.getInstance(document.getElementById('modalGerarSugestoesAvancado')).hide();

        // Recarregar dados
        carregarSugestoesPromocoes();
        carregarDashboardPromocoes();
    } catch (error) {
        console.error('Erro ao gerar sugestões:', error);
        showNotification('Erro ao gerar sugestões', 'danger');
    }
}

window.gerarSugestoesAvancado = gerarSugestoesAvancado;

function formatarBadgeMotivoSugestao(motivo) {
    const texto = String(motivo || '-');
    let badgeClass = 'bg-secondary';

    if (texto.startsWith('🔴')) badgeClass = 'bg-danger';
    else if (texto.startsWith('🟠')) badgeClass = 'bg-warning text-dark';
    else if (texto.startsWith('🟡')) badgeClass = 'bg-warning text-dark';
    else if (texto.startsWith('⚫')) badgeClass = 'bg-dark';

    return `<span class="badge ${badgeClass}">${escapeHtml(texto)}</span>`;
}

function ehMotivoValidade(motivo) {
    const texto = String(motivo || '');
    return texto.includes('Vence') || texto.includes('Vencido') || texto === 'vencimento_proximo';
}

function formatarInfoValidadeSugestao(sugestao) {
    const dias = Number(sugestao.dias_para_vencer);

    if (!Number.isFinite(dias)) return '';

    if (dias < 0) {
        return `<br><small class="text-muted">Venceu há ${Math.abs(dias)} dia(s)</small>`;
    }

    if (dias === 0) {
        return '<br><small class="text-muted">Vence hoje</small>';
    }

    return `<br><small class="text-muted">${dias} dia(s) para vencer</small>`;
}

function formatarInfoSugestao(sugestao) {
    if (ehMotivoValidade(sugestao.motivo)) {
        return formatarInfoValidadeSugestao(sugestao);
    }

    const diasSemVenda = Number(sugestao.dias_sem_venda);
    if (Number.isFinite(diasSemVenda)) {
        return `<br><small class="text-muted">Sem venda há ${diasSemVenda} dia(s)</small>`;
    }

    if (String(sugestao.motivo || '').includes('Nunca Vendeu')) {
        return '<br><small class="text-muted">Nunca vendido</small>';
    }

    return '';
}

/**
 * Carrega sugestões de promoções
 */
async function carregarSugestoesPromocoes(autoGerar = false) {
    const container = $('#lista-sugestoes');
    container.html('<div class="text-center"><div class="spinner-border spinner-border-sm text-primary"></div></div>');

    try {
        const response = await fetch(`${API_URL}/produtos/promocoes/sugestoes`, {
            method: 'GET',
            headers: {
                Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
            }
        });

        if (!response.ok) {
            throw new Error('Erro ao carregar sugestões');
        }

        const sugestoes = await response.json();

        if (!sugestoes || sugestoes.length === 0) {
            if (autoGerar) {
                const resultado = await gerarSugestoesPromocoes({ silent: true });
                if (resultado?.total > 0) {
                    return carregarSugestoesPromocoes(false);
                }
            }

            container.html(`
                <div class="alert alert-info">
                    <i class="fas fa-info-circle"></i> Nenhuma sugestão de promoção disponível no momento.
                </div>
            `);
            return;
        }

        let html = '<div class="table-responsive"><table class="table table-striped table-hover">';
        html += `
            <thead>
                <tr>
                    <th>Produto</th>
                    <th>Motivo</th>
                    <th>${tituloColunaEstoqueLista()}</th>
                    <th>Preço Atual</th>
                    <th>Desconto Sugerido</th>
                    <th>Preço Promocional</th>
                    <th>Ações</th>
                </tr>
            </thead>
            <tbody>
        `;

        sugestoes.forEach(s => {
            const desconto = Number(s.desconto_percentual || 0).toFixed(2);
            const diasInfo = formatarInfoSugestao(s);
            html += `
                <tr>
                    <td>
                        <strong>${escapeHtml(s.nome_produto || '-')}</strong>
                        ${diasInfo}
                    </td>
                    <td>${formatarBadgeMotivoSugestao(s.motivo)}</td>
                    <td>${escapeHtml(formatarEstoqueExibicaoTela(s))}</td>
                    <td>${formatCurrency(s.preco_atual || 0)}</td>
                    <td><span class="badge bg-danger">${desconto}%</span></td>
                    <td>${formatCurrency(s.preco_sugerido || 0)}</td>
                    <td>
                        <button class="btn btn-sm btn-success" onclick="aceitarSugestaoPromocao(${s.id})" title="Editar desconto e criar promoção">
                            <i class="fas fa-check"></i> Aceitar
                        </button>
                        <button class="btn btn-sm btn-danger" onclick="rejeitarSugestaoPromocao(${s.id})" title="Descartar sugestão">
                            <i class="fas fa-times"></i> Rejeitar
                        </button>
                    </td>
                </tr>
            `;
        });

        html += '</tbody></table></div>';
        container.html(html);
        const termoBusca = document.getElementById('buscaPromocoesInteligentes')?.value || '';
        if (termoBusca) filtrarListasPromocoesInteligentes(termoBusca);
    } catch (error) {
        console.error('Erro ao carregar sugestões:', error);
        container.html(`
            <div class="alert alert-danger">
                <i class="fas fa-exclamation-circle"></i> Erro ao carregar sugestões.
            </div>
        `);
    }
}

/**
 * Carrega promoções (ativas ou encerradas)
 */
async function carregarPromocoes(tipo) {
    const container = tipo === 'ativas' 
        ? $('#lista-promocoes-ativas') 
        : $('#lista-promocoes-encerradas');

    container.html('<div class="text-center"><div class="spinner-border spinner-border-sm text-primary"></div></div>');

    try {
        const response = await fetch(`${API_URL}/produtos/promocoes?status=${tipo}`, {
            method: 'GET',
            headers: {
                Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
            }
        });

        if (!response.ok) {
            throw new Error('Erro ao carregar promoções');
        }

        const promocoes = await response.json();

        if (!promocoes || promocoes.length === 0) {
            const mensagem = tipo === 'ativas' 
                ? 'Nenhuma promoção ativa no momento.'
                : 'Nenhuma promoção encerrada.';
            container.html(`
                <div class="alert alert-info">
                    <i class="fas fa-info-circle"></i> ${mensagem}
                </div>
            `);
            return;
        }

        let html = '<div class="table-responsive"><table class="table table-striped table-hover">';
        html += `
            <thead>
                <tr>
                    <th>Produto</th>
                    <th>Preço Original</th>
                    <th>Preço Promocional</th>
                    <th>Desconto</th>
                    <th>Período</th>
                    <th>Status</th>
                    ${tipo === 'ativas' ? '<th>Ações</th>' : ''}
                </tr>
            </thead>
            <tbody>
        `;

        promocoes.forEach(p => {
            const desconto = Number(p.desconto_percentual || 0).toFixed(2);
            const dataInicio = new Date(p.data_inicio).toLocaleDateString('pt-BR');
            const dataFim = new Date(p.data_fim).toLocaleDateString('pt-BR');
            
            // Calcular status real
            const hoje = new Date();
            hoje.setHours(0, 0, 0, 0);
            const fimDate = new Date(p.data_fim);
            fimDate.setHours(0, 0, 0, 0);
            const inicioDate = new Date(p.data_inicio);
            inicioDate.setHours(0, 0, 0, 0);
            
            let statusReal = p.status;
            let badgeClass = 'bg-secondary';
            
            if (p.status === 'ativa') {
                if (fimDate < hoje) {
                    statusReal = '⚠️ EXPIRADA';
                    badgeClass = 'bg-danger';
                } else if (inicioDate > hoje) {
                    statusReal = '🕐 NÃO INICIADA';
                    badgeClass = 'bg-warning text-dark';
                } else {
                    statusReal = '✅ VIGENTE';
                    badgeClass = 'bg-success';
                }
            } else if (p.status === 'encerrada') {
                statusReal = '❌ ENCERRADA';
                badgeClass = 'bg-secondary';
            }

            html += `
                <tr>
                    <td><strong>${escapeHtml(p.nome_produto || '-')}</strong></td>
                    <td>${formatCurrency(p.preco_original || 0)}</td>
                    <td>${formatCurrency(p.preco_promocional || 0)}</td>
                    <td>${desconto}%</td>
                    <td>${dataInicio} até ${dataFim}</td>
                    <td><span class="badge ${badgeClass}">${statusReal}</span></td>
                    ${tipo === 'ativas' ? `
                        <td>
                            <button class="btn btn-sm btn-danger" onclick="encerrarPromocao(${p.id})">
                                <i class="fas fa-stop-circle"></i> Encerrar
                            </button>
                        </td>
                    ` : ''}
                </tr>
            `;
        });

        html += '</tbody></table></div>';
        container.html(html);
        const termoBusca = document.getElementById('buscaPromocoesInteligentes')?.value || '';
        if (termoBusca) filtrarListasPromocoesInteligentes(termoBusca);
    } catch (error) {
        console.error('Erro ao carregar promoções:', error);
        container.html(`
            <div class="alert alert-danger">
                <i class="fas fa-exclamation-circle"></i> Erro ao carregar promoções.
            </div>
        `);
    }
}

/**
 * Aceita sugestão de promoção - abre modal para editar desconto
 */
async function aceitarSugestaoPromocao(sugestaoId) {
    try {
        // Buscar dados da sugestão
        const response = await fetch(`${API_URL}/produtos/promocoes/sugestoes`, {
            method: 'GET',
            headers: {
                Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
            }
        });

        if (!response.ok) {
            throw new Error('Erro ao carregar sugestões');
        }

        const sugestoes = await response.json();
        const sugestao = sugestoes.find(s => s.id === sugestaoId);

        if (!sugestao) {
            throw new Error('Sugestão não encontrada');
        }

        // Abrir modal para confirmar e editar desconto
        abrirModalConfirmarSugestao(sugestao);
    } catch (error) {
        console.error('Erro ao aceitar sugestão:', error);
        showNotification('Erro ao aceitar sugestão', 'danger');
    }
}

/**
 * Abre modal para confirmar sugestão e editar desconto
 */
async function abrirModalConfirmarSugestao(sugestao) {
    const hoje = new Date().toISOString().split('T')[0];
    const amanhaDate = new Date();
    amanhaDate.setDate(amanhaDate.getDate() + 1);
    const amanha = amanhaDate.toISOString().split('T')[0];

    const modalHtml = `
        <div class="modal fade" id="modalConfirmarSugestao" tabindex="-1" aria-hidden="true">
            <div class="modal-dialog modal-lg">
                <div class="modal-content">
                    <div class="modal-header">
                        <h5 class="modal-title">
                            <i class="fas fa-check-circle text-success"></i> Confirmar Promoção
                        </h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Fechar"></button>
                    </div>
                    <div class="modal-body">
                        <div class="row mb-3">
                            <div class="col-md-6">
                                <label class="form-label"><strong>Produto</strong></label>
                                <p class="form-control-static">${escapeHtml(sugestao.nome_produto || '')}</p>
                            </div>
                            <div class="col-md-6">
                                <label class="form-label"><strong>Motivo</strong></label>
                                <p class="form-control-static">
                                    <span class="badge bg-info">${sugestao.motivo.replace(/_/g, ' ')}</span>
                                </p>
                            </div>
                        </div>

                        <div class="row mb-3">
                            <div class="col-md-6">
                                <label class="form-label"><strong>Preço Atual</strong></label>
                                <p class="form-control-static">${formatCurrency(sugestao.preco_atual || 0)}</p>
                            </div>
                            <div class="col-md-6">
                                <label class="form-label"><strong>Estoque Disponível</strong></label>
                                <p class="form-control-static">${escapeHtml(formatarEstoqueExibicaoTela(sugestao))}</p>
                            </div>
                        </div>

                        <hr>

                        <div class="row mb-3">
                            <div class="col-md-4">
                                <label for="descontoConfirmar" class="form-label">
                                    <strong>Desconto (%)</strong>
                                </label>
                                <div class="input-group">
                                    <input type="number" class="form-control" id="descontoConfirmar" 
                                        value="${Number(sugestao.desconto_percentual || 15).toFixed(2)}" 
                                        min="1" max="100" step="0.5">
                                    <span class="input-group-text">%</span>
                                </div>
                            </div>
                            <div class="col-md-4">
                                <label class="form-label"><strong>Preço Promocional</strong></label>
                                <p class="form-control-static" id="precoPromocionalDisplay">
                                    ${formatCurrency(sugestao.preco_sugerido || 0)}
                                </p>
                            </div>
                            <div class="col-md-4">
                                <label class="form-label"><strong>Economia</strong></label>
                                <p class="form-control-static text-success" id="economiaDisplay">
                                    ${formatCurrency((sugestao.preco_atual - sugestao.preco_sugerido) || 0)}
                                </p>
                            </div>
                        </div>

                        <hr>

                        <div class="row mb-3">
                            <div class="col-md-6">
                                <label for="dataInicioConfirmar" class="form-label"><strong>Data Início</strong></label>
                                <input type="date" class="form-control" id="dataInicioConfirmar" value="${hoje}">
                            </div>
                            <div class="col-md-6">
                                <label for="dataFimConfirmar" class="form-label"><strong>Data Fim</strong></label>
                                <input type="date" class="form-control" id="dataFimConfirmar" value="${amanha}">
                            </div>
                        </div>
                    </div>
                    <div class="modal-footer">
                        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancelar</button>
                        <button type="button" class="btn btn-success" onclick="confirmarSugestaoPromocao(${sugestao.id}, ${sugestao.produto_id}, ${sugestao.preco_atual})">
                            <i class="fas fa-check"></i> Criar Promoção
                        </button>
                    </div>
                </div>
            </div>
        </div>
    `;

    if (!$('#modal-container-sugestao').length) {
        $('body').append('<div id="modal-container-sugestao"></div>');
    }
    $('#modal-container-sugestao').html(modalHtml);

    const modal = new bootstrap.Modal(document.getElementById('modalConfirmarSugestao'));
    modal.show();

    // Atualizar preço promocional ao mudar desconto
    const precoAtualValue = sugestao.preco_atual || 0;
    $('#descontoConfirmar').on('change', function() {
        const desconto = parseFloat($(this).val()) || 0;
        const precoPromocional = (precoAtualValue * (1 - desconto / 100)).toFixed(2);
        const economia = (precoAtualValue - precoPromocional).toFixed(2);
        
        $('#precoPromocionalDisplay').text(formatCurrency(precoPromocional));
        $('#economiaDisplay').text(formatCurrency(economia));
    });
}

/**
 * Confirma e cria a promoção
 */
async function confirmarSugestaoPromocao(sugestaoId, produtoId, precoOriginal) {
    try {
        const desconto = parseFloat($('#descontoConfirmar').val()) || 15;
        const dataInicio = $('#dataInicioConfirmar').val();
        const dataFim = $('#dataFimConfirmar').val();

        if (!dataInicio || !dataFim) {
            showNotification('Preencha as datas de início e fim', 'warning');
            return;
        }

        if (new Date(dataInicio) > new Date(dataFim)) {
            showNotification('Data de fim não pode ser anterior à data de início', 'warning');
            return;
        }

        // Calcular preço promocional
        const precoPromocional = (precoOriginal * (1 - desconto / 100)).toFixed(2);

        // Criar promoção
        const responsePromocao = await fetch(`${API_URL}/produtos/promocoes`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
            },
            body: JSON.stringify({
                produto_id: produtoId,
                preco_original: precoOriginal,
                preco_promocional: precoPromocional,
                data_inicio: dataInicio,
                data_fim: dataFim
            })
        });

        if (!responsePromocao.ok) {
            throw new Error('Erro ao criar promoção');
        }

        const resultadoPromocao = await responsePromocao.json();

        // Marcar sugestão como aceita
        const responseSugestao = await fetch(`${API_URL}/produtos/promocoes/sugestoes/${sugestaoId}/processar`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
            },
            body: JSON.stringify({ acao: 'aceitar' })
        });

        if (!responseSugestao.ok) {
            console.warn('Sugestão não foi marcada como aceita, mas a promoção foi criada');
        }

        showNotification('Promoção criada e ativada com sucesso!', 'success');
        
        // Fechar modal
        bootstrap.Modal.getInstance(document.getElementById('modalConfirmarSugestao')).hide();
        
        // Recarregar dados
        carregarSugestoesPromocoes();
        carregarPromocoes('ativas');
        carregarDashboardPromocoes();
    } catch (error) {
        console.error('Erro ao confirmar sugestão:', error);
        showNotification('Erro ao criar promoção', 'danger');
    }
}

window.aceitarSugestaoPromocao = aceitarSugestaoPromocao;
window.confirmarSugestaoPromocao = confirmarSugestaoPromocao;

/**
 * Rejeita sugestão de promoção
 */
async function rejeitarSugestaoPromocao(sugestaoId) {
    try {
        const response = await fetch(`${API_URL}/produtos/promocoes/sugestoes/${sugestaoId}/processar`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
            },
            body: JSON.stringify({ acao: 'rejeitar' })
        });

        if (!response.ok) {
            throw new Error('Erro ao rejeitar sugestão');
        }

        showNotification('Sugestão rejeitada!', 'info');
        carregarSugestoesPromocoes();
    } catch (error) {
        console.error('Erro ao rejeitar sugestão:', error);
        showNotification('Erro ao rejeitar sugestão', 'danger');
    }
}

window.rejeitarSugestaoPromocao = rejeitarSugestaoPromocao;

/**
 * Encerra promoção ativa
 */
async function encerrarPromocao(promocaoId) {
    if (!confirm('Tem certeza que deseja encerrar esta promoção?')) {
        return;
    }

    try {
        const response = await fetch(`${API_URL}/produtos/promocoes/${promocaoId}/encerrar`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
            },
            body: JSON.stringify({ motivo_encerramento: 'Encerrada pelo usuário' })
        });

        if (!response.ok) {
            throw new Error('Erro ao encerrar promoção');
        }

        showNotification('Promoção encerrada com sucesso!', 'success');
        carregarPromocoes('ativas');
        carregarPromocoes('encerradas');
        carregarDashboardPromocoes();
    } catch (error) {
        console.error('Erro ao encerrar promoção:', error);
        showNotification('Erro ao encerrar promoção', 'danger');
    }
}

window.encerrarPromocao = encerrarPromocao;

/**
 * Verifica e encerra promoções expiradas manualmente
 */
async function verificarPromocoeExpiradas() {
    try {
        const response = await fetch(`${API_URL}/produtos/verificar-expiradas-agora`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
            }
        });

        if (!response.ok) {
            throw new Error('Erro ao verificar promoções expiradas');
        }

        const resultado = await response.json();
        
        showNotification(resultado.message, 'success');
        
        // Recarregar as listas de promoções
        carregarPromocoes('ativas');
        carregarPromocoes('encerradas');
        carregarDashboardPromocoes();
        carregarEstatisticasPromocoes();
        
    } catch (error) {
        console.error('Erro ao verificar promoções expiradas:', error);
        showNotification('Erro ao verificar promoções expiradas', 'danger');
    }
}

window.verificarPromocoeExpiradas = verificarPromocoeExpiradas;
/**
 * Gera sugestões automáticas (versão simples - sem parâmetros)
 * @deprecated Use gerarSugestoesAvancado() em vez disso
 */
async function gerarSugestoesPromocoes(options = { silent: false }) {
    try {
        const response = await fetch(`${API_URL}/produtos/promocoes/gerar-sugestoes`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
            },
            body: JSON.stringify({
                produto_ids: [],
                desconto_percentual: 15
            })
        });

        if (!response.ok) {
            throw new Error('Erro ao gerar sugestões');
        }

        const resultado = await response.json();
        if (!options.silent) {
            showNotification(resultado.message || `${resultado.total} sugestão(ões) gerada(s).`, resultado.total > 0 ? 'success' : 'info');
        }

        if (!options.silent) {
            carregarSugestoesPromocoes();
        }
        carregarDashboardPromocoes();

        return resultado;
    } catch (error) {
        console.error('Erro ao gerar sugestões:', error);
        if (!options.silent) {
            showNotification('Erro ao gerar sugestões', 'danger');
        }
        return null;
    }
}

window.gerarSugestoesPromocoes = gerarSugestoesPromocoes;

window.viewProduto = viewProduto;


// Escape HTML
function escapeHtml(text) {
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function formatarNumeroEstoqueProduto(numero, maxCasas = 3) {
    const qtd = Number(numero || 0);
    const factor = Math.pow(10, maxCasas);
    const arredondado = Math.round(qtd * factor) / factor;
    return String(parseFloat(arredondado.toFixed(maxCasas))).replace('.', ',');
}

function formatarEstoqueProduto(valor, unidade = '', opcoes = {}) {
    const numero = Number(valor || 0);
    const unidadeNorm = String(unidade || 'un').toLowerCase();
    const label = String(unidade || 'UN').toUpperCase();
    const fracionado = Boolean(opcoes.produtoFracionado);
    const usaDecimais = fracionado || unidadeVendaSuportaConversao(unidadeNorm);

    if (usaDecimais) {
        return `${formatarNumeroEstoqueProduto(numero, 3)} ${label}`;
    }

    return `${Math.round(numero)} ${label}`;
}

function montarTabelaEstoqueResumo(lista, classeLinha) {
  if (!lista.length) return '';

  return `
    <table class="table table-sm table-hover mb-0">
      <thead>
        <tr>
          <th>Produto</th>
          <th>Código</th>
          <th class="text-end">Estoque</th>
          <th class="text-end">Mínimo</th>
        </tr>
      </thead>
      <tbody>
        ${lista.map((p) => `
          <tr class="${classeLinha}">
            <td class="fw-semibold">${escapeHtml(p.nome || '')}</td>
            <td>${escapeHtml(p.codigo || '-')}</td>
            <td class="text-end fw-bold">${formatarColunaEstoqueLista(p)}</td>
            <td class="text-end">${formatarEstoqueProduto(p.estoque_minimo, p.unidade, { produtoFracionado: produtoUsaConversaoUnidades(p) })}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function montarListaEstoqueBaixoProdutos(criticos, proximos) {
  const listaCriticos = Array.isArray(criticos) ? criticos : [];
  const listaProximos = Array.isArray(proximos) ? proximos : [];

  if (!listaCriticos.length && !listaProximos.length) {
    return '<div class="text-muted">Nenhum alerta de estoque no momento.</div>';
  }

  let html = '<div class="d-flex flex-column gap-2">';

  if (listaCriticos.length) {
    html += `
      <div class="d-flex justify-content-between align-items-center">
        <span class="text-danger fw-semibold">Estoque no mínimo ou abaixo (${listaCriticos.length})</span>
        <button type="button" class="btn btn-sm btn-outline-danger" onclick="carregarRelatorioEstoqueProdutos('estoque_baixo')">Ver todos</button>
      </div>
    `;
  }

  if (listaProximos.length) {
    html += `
      <div class="d-flex justify-content-between align-items-center">
        <span class="text-warning-emphasis fw-semibold">Próximo do mínimo (${listaProximos.length})</span>
        <button type="button" class="btn btn-sm btn-outline-warning" onclick="carregarRelatorioEstoqueProdutos('proximo_minimo')">Ver todos</button>
      </div>
    `;
  }

  html += '</div>';
  return html;
}

function separarProdutosPorEstoque(produtos) {
  const criticos = [];
  const proximos = [];

  (produtos || []).forEach((p) => {
    const tipo = classificarEstoqueProduto(p);
    if (tipo === 'estoque_baixo') criticos.push(p);
    else if (tipo === 'proximo_minimo') proximos.push(p);
  });

  return { criticos, proximos };
}

async function carregarEstoqueBaixoProdutos() {
  const container = document.getElementById('listaEstoqueBaixoProdutos');
  if (!container) return;

  container.innerHTML = '<div class="text-muted">Carregando...</div>';

  const cache = window.produtosCache || window.produtosList || [];
  if (cache.length) {
    const { criticos, proximos } = separarProdutosPorEstoque(cache);
    container.innerHTML = montarListaEstoqueBaixoProdutos(criticos, proximos);
    return;
  }

  try {
    const response = await fetch(`${API_URL}/produtos/estoque/baixo?modo_fiscal=${modoFiscalQueryParam()}`, {
      headers: {
        Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
      }
    });
    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || 'Erro ao carregar estoque baixo.');
    }

    container.innerHTML = montarListaEstoqueBaixoProdutos(data, []);
  } catch (error) {
    console.error('Erro estoque baixo:', error);
    container.innerHTML = '<div class="text-danger">Erro ao carregar alertas de estoque.</div>';
  }
}

function inicializarCardEstoqueBaixo() {
  carregarEstoqueBaixoProdutos();
}

window.carregarEstoqueBaixoProdutos = carregarEstoqueBaixoProdutos;

function inicializarModalVencimentosProdutos() {
    if ($('#modalVencimentosProdutos').length) return;

    $('body').append(`
        <div class="modal fade" id="modalVencimentosProdutos" tabindex="-1" aria-hidden="true">
            <div class="modal-dialog modal-lg modal-dialog-scrollable">
                <div class="modal-content">
                    <div class="modal-header">
                        <h5 class="modal-title">Produtos vencidos ou próximos do vencimento</h5>
                        <button type="button" class="btn-close" onclick="fecharModalVencimentosProdutos()" aria-label="Fechar"></button>
                    </div>
                    <div class="modal-body">
                        <table class="table table-striped table-hover">
                            <thead>
                                <tr>
                                    <th>Produto</th>
                                    <th>${tituloColunaEstoqueLista()}</th>
                                    <th>Lote</th>
                                    <th>Validade</th>
                                    <th>Status</th>
                                </tr>
                            </thead>
                            <tbody id="listaVencimentosProdutos">
                                <tr>
                                    <td colspan="5">Carregando...</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        </div>
    `);
}

async function carregarVencimentosProdutos() {
    try {
        const modoFiscal = typeof modoFiscalQueryParam === 'function' ? modoFiscalQueryParam() : '0';
        const response = await fetch(`${API_URL}/produtos/vencimentos/alertas?dias=30&modo_fiscal=${modoFiscal}`, {
            headers: {
                Authorization: 'Bearer ' + (localStorage.getItem('token') || '')
            }
        });
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error || 'Erro ao carregar vencimentos');
        }

        $('#qtdProdutosVencidos').text(data.vencidos || 0);
        $('#qtdProdutosProximos').text(data.proximos || 0);

        renderizarListaVencimentosProdutos(data.produtos || []);
    } catch (error) {
        console.error('Erro ao carregar vencimentos:', error);
        $('#qtdProdutosVencidos').text('0');
        $('#qtdProdutosProximos').text('0');
    }
}

function renderizarListaVencimentosProdutos(produtos) {
    const tbody = $('#listaVencimentosProdutos');

    if (!tbody.length) return;

    if (!produtos.length) {
        tbody.html(`
            <tr>
                <td colspan="5" class="text-center text-muted">
                    Nenhum produto vencido ou próximo do vencimento.
                </td>
            </tr>
        `);
        return;
    }

    tbody.html(produtos.map((produto) => {
        const vencido = produto.status_validade === 'vencido';
        const statusTexto = vencido
            ? 'Vencido'
            : `Vence em ${produto.dias_para_vencer} dia(s)`;

        const linhaClasse = vencido ? 'table-danger' : 'table-warning';
        const badgeClasse = vencido ? 'bg-danger' : 'bg-warning text-dark';

        const validadeFormatada = produto.data_validade
            ? new Date(produto.data_validade + 'T00:00:00').toLocaleDateString('pt-BR')
            : '-';

        return `
            <tr class="${linhaClasse}">
                <td class="fw-semibold">${escapeHtml(produto.nome || '-')}</td>
                <td>${formatarEstoqueExibicaoTela(produto)}</td>
                <td>${escapeHtml(produto.lote || '-')}</td>
                <td>${validadeFormatada}</td>
                <td>
                    <span class="badge ${badgeClasse}">
                        ${statusTexto}
                    </span>
                </td>
            </tr>
        `;
    }).join(''));
}

function abrirModalVencimentosProdutos() {
    carregarVencimentosProdutos();
    const el = document.getElementById('modalVencimentosProdutos');
    if (el) {
        bootstrap.Modal.getOrCreateInstance(el).show();
    }
}

function fecharModalVencimentosProdutos() {
    const el = document.getElementById('modalVencimentosProdutos');
    if (el) {
        bootstrap.Modal.getInstance(el)?.hide();
    }
}

window.carregarVencimentosProdutos = carregarVencimentosProdutos;
window.abrirModalVencimentosProdutos = abrirModalVencimentosProdutos;
window.fecharModalVencimentosProdutos = fecharModalVencimentosProdutos;

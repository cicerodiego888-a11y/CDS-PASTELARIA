/**
 * Roteador do módulo CDS PDV (Frente de Caixa).
 */
window.CDS_MODULE = 'pdv';
window.CDS_DEFAULT_PAGE = 'pdv';

const CDS_PDV_LAZY_SCRIPTS = Object.freeze({
    caixa: '/pdv/js/caixa.js',
    clientes: '/pdv/js/clientes.js',
    reimpressao: '/pdv/js/vendas.js',
    entregas: '/pdv/js/entregas.js',
    'origens-venda': '/pdv/js/origens-venda.js'
});
const cdsPdvLazyScripts = new Map();

function carregarScriptPdvLazy(src) {
    const chave = String(src);
    if (cdsPdvLazyScripts.has(chave)) return cdsPdvLazyScripts.get(chave);
    const promessa = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = chave;
        script.async = false;
        script.dataset.cdsPdvLazy = 'true';
        script.onload = () => resolve(src);
        script.onerror = () => {
            script.remove();
            cdsPdvLazyScripts.delete(chave);
            reject(new Error(`Falha ao carregar módulo PDV: ${src}`));
        };
        document.head.appendChild(script);
    });
    cdsPdvLazyScripts.set(chave, promessa);
    return promessa;
}

async function abrirPaginaPdvLazy(page, loader) {
    const src = CDS_PDV_LAZY_SCRIPTS[page];
    if (src) {
        try {
            await carregarScriptPdvLazy(src);
        } catch (err) {
            showNotification(err.message || 'Falha ao carregar a tela.', 'danger');
            return;
        }
    }
    await loader();
}

function loadPage(page) {
    currentPage = page;

    if (!paginaPermitidaPorImplantacao(page)) {
        const msg = typeof mensagemModuloNaoContratado === 'function'
            ? mensagemModuloNaoContratado(page)
            : 'Módulo não contratado.';
        showNotification(msg, 'warning');
        if (page !== 'pdv') loadPage('pdv');
        return;
    }

    if (!usuarioTemPermissao(page)) {
        showNotification('Você não tem permissão para acessar esta página.', 'warning');
        if (page !== 'pdv') loadPage('pdv');
        return;
    }

    if (typeof ativarPdvFullscreen === 'function' && typeof desativarPdvFullscreen === 'function') {
        if (page === 'pdv') {
            ativarPdvFullscreen();
        } else {
            desativarPdvFullscreen();
            document.body.classList.remove('menu-open', 'pdv-mode');
        }
    }

    switch (page) {
        case 'pdv':
            return carregarPaginaHtml('pdv.html', function () {
                if (typeof loadPDV === 'function') loadPDV();
            });
        case 'consulta':
            return carregarPaginaHtml('pdv.html', function () {
                if (typeof loadPDV === 'function') {
                    loadPDV();
                    setTimeout(() => {
                        if (typeof abrirConsultaProdutosPDV === 'function') {
                            abrirConsultaProdutosPDV();
                        }
                    }, 300);
                }
            });
        case 'clientes':
            return abrirPaginaPdvLazy('clientes', async function () {
                if (typeof loadClientes === 'function') return loadClientes();
                $('#page-content').html('<div class="alert alert-danger">Erro ao carregar clientes.</div>');
            });
        case 'caixa':
            return abrirPaginaPdvLazy('caixa', async function () {
                if (typeof loadCaixa === 'function') return loadCaixa();
                $('#page-content').html('<div class="alert alert-danger">Erro ao carregar caixa.</div>');
            });
        case 'reimpressao':
        case 'vendas':
            return abrirPaginaPdvLazy('reimpressao', async function () {
                if (typeof loadVendas === 'function') return loadVendas();
                $('#page-content').html('<div class="alert alert-danger">Erro ao carregar reimpressão.</div>');
            });
        case 'entregas':
            return abrirPaginaPdvLazy('entregas', async function () {
                if (typeof loadEntregas === 'function') return loadEntregas();
                $('#page-content').html('<div class="alert alert-danger">Erro ao carregar entregas.</div>');
            });
        case 'origens-venda':
            return abrirPaginaPdvLazy('origens-venda', async function () {
                if (typeof loadOrigensVenda === 'function') return loadOrigensVenda();
                $('#page-content').html('<div class="alert alert-danger">Erro ao carregar origens da venda.</div>');
            });
        case 'configuracao-rede':
            if (typeof abrirModalConfiguracaoRede === 'function') {
                abrirModalConfiguracaoRede({ somenteSuperAdmin: true });
            }
            currentPage = 'pdv';
            $('.nav-link').removeClass('active');
            $('.nav-link[data-page="pdv"]').first().addClass('active');
            return;
        case 'nome-terminal-pdv':
            if (typeof abrirModalNomeTerminalPdv === 'function') {
                abrirModalNomeTerminalPdv({ somenteSuperAdmin: true });
            }
            currentPage = 'pdv';
            $('.nav-link').removeClass('active');
            $('.nav-link[data-page="pdv"]').first().addClass('active');
            return;
        case 'tef':
            // Atalho legado removido do menu — redireciona para reimpressão
            return loadPage('reimpressao');
        default:
            $('#page-content').html('<div class="alert alert-warning">Página não encontrada.</div>');
    }
}

$(document).ready(function () {
    inicializarShellModulo({ defaultPage: 'pdv' });
});

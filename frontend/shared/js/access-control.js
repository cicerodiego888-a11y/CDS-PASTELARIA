/**
 * Controle de acesso — fonte única de verdade (ERP + PDV).
 * Administrador → ERP (+ PDV via link)
 * Caixa → somente PDV
 */

const PERMISSOES_PAGINAS = {
    pdv: 'pdv',
    caixa: 'caixa',
    caixas: 'caixa',
    'fechamento-caixa': 'caixa',
    produtos: 'produtos',
    insumos: 'produtos',
    clientes: 'clientes',
    compras: 'compras',
    'central-entradas': 'compras',
    'central-diagnostico': 'compras',
    'dfe-auditoria': 'compras',
    fornecedores: 'fornecedores',
    vendas: 'vendas',
    entregas: 'vendas',
    faturamento: 'vendas',
    pedidos: 'pedidos_visualizar',
    mesas: 'mesas_acessar',
    'cozinha-kds': 'cozinha_visualizar',
    'bar-kds': 'cozinha_visualizar',
    'cozinha-gerencial': 'cozinha_visualizar',
    'cozinha-unidades': 'configuracoes',
    'cozinha-roteamento': 'configuracoes',
    'nfe-central': 'fiscal',
    'nfe-avulsa': 'fiscal',
    'nfe-monitor': 'fiscal',
    'nfe-fila': 'fiscal',
    'nfe-diagnostico': 'fiscal',
    'central-contabil': 'fiscal',
    consulta: 'pdv',
    reimpressao: 'vendas',
    'origens-venda': 'pdv',
    financeiro: 'financeiro',
    categorias: 'categorias',
    fiscal: 'fiscal',
    configuracoes: 'configuracoes',
    'importacao-inicial-produtos': 'configuracoes',
    equipamentos: 'configuracoes',
    'central-equipamentos': 'configuracoes',
    'laboratorio-equipamentos': 'configuracoes',
    licenca: 'configuracoes',
    dashboard: 'relatorios',
    monitoring: 'relatorios',
    usuarios: 'usuarios',
    relatorios: 'relatorios',
    auditoria: 'auditoria',
    'configuracoes-avancadas': 'configuracoes',
    estoque: 'produtos'
    // contagem-estoque: gate dedicado via podeAjustarEstoque (não usa chave produtos)
};

/** Permissões que habilitam acesso à retaguarda (ERP). */
const PERMISSOES_RETAGUARDA = new Set([
    'produtos', 'clientes', 'compras', 'fornecedores', 'vendas',
    'pedidos_visualizar', 'mesas_acessar', 'pedidos_enviar_cozinha',
    'cozinha_visualizar', 'cozinha_iniciar_preparacao',
    'cozinha_marcar_pronto', 'cozinha_confirmar_retirada',
    'pedidos_criar', 'pedidos_editar', 'pedidos_cancelar',
    'mesas_abrir_atendimento', 'mesas_encerrar_atendimento',
    'mesas_transferir_atendimento', 'mesas_administrar',
    'cozinha_voltar_aguardando', 'cozinha_concluir_preparacao',
    'cozinha_cancelar_item', 'cozinha_cancelar_rodada',
    'cozinha_gerenciar_turno', 'cozinha_gerenciar_configuracoes',
    'cozinha_gerenciar_estrutura', 'cozinha_gerenciar_impressao',
    'financeiro', 'categorias', 'fiscal', 'configuracoes', 'equipamentos', 'usuarios',
    'relatorios', 'auditoria', 'caixa', 'caixas'
]);

/** @deprecated Use PERMISSOES_RETAGUARDA — mantido para compatibilidade. */
const PERMISSOES_MODULO_ERP = PERMISSOES_RETAGUARDA;

const PERMISSOES_MODULO_PDV = new Set(['pdv', 'caixa', 'vendas', 'clientes', 'fiscal']);

function normalizarPermissoes(permissoes) {
    if (typeof permissoes === 'string') {
        return permissoes.split(',').map(p => String(p || '').trim()).filter(Boolean);
    }
    return Array.isArray(permissoes) ? permissoes : [];
}

function obterUsuarioLogado() {
    try {
        return JSON.parse(localStorage.getItem('user') || '{}');
    } catch (e) {
        return {};
    }
}

function obterPermissoesUsuario() {
    const user = obterUsuarioLogado();
    return {
        role: user.role || 'operador',
        perfil: String(user.perfil || 'USUARIO').trim().toUpperCase(),
        permissoes: normalizarPermissoes(user.permissoes)
    };
}

async function carregarSessaoVerificada() {
    const token = localStorage.getItem('token');
    if (!token) {
        localStorage.removeItem('user');
        return null;
    }
    try {
        const resposta = await fetch('/api/auth/sessao', {
            method: 'GET',
            headers: {
                Accept: 'application/json',
                Authorization: 'Bearer ' + token
            },
            cache: 'no-store'
        });
        if (!resposta.ok) throw { status: resposta.status };
        const dados = await resposta.json();
        if (!dados || dados.sucesso !== true || !dados.usuario) throw { status: 401 };
        localStorage.setItem('user', JSON.stringify(dados.usuario));
        window.dispatchEvent(new CustomEvent('cds-sessao-permissoes-recarregadas', {
            detail: dados.usuario
        }));
        return dados.usuario;
    } catch (erro) {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        try {
            document.cookie = 'cds_token=; Path=/; SameSite=Lax; Max-Age=0';
        } catch (_cookieErr) { /* ignore */ }
        if (window.CdsEmpresaContexto && typeof window.CdsEmpresaContexto.limpar === 'function') {
            window.CdsEmpresaContexto.limpar();
        }
        return null;
    }
}

function isSuperAdminUser() {
    return obterPermissoesUsuario().perfil === 'SUPER_ADMIN';
}

/**
 * Gestão de usuários no ERP (módulo Usuários).
 * Comportamento legado: apenas role === 'admin'.
 */
function podeGerenciarUsuariosSistema(user) {
    const u = user || obterUsuarioLogado();
    return (u.role || 'operador') === 'admin';
}

/**
 * Usuário pode acessar o módulo ERP / retaguarda.
 */
function podeAbrirERP(user) {
    const u = user || obterUsuarioLogado();
    const role = u.role || 'operador';
    const perfil = String(u.perfil || 'USUARIO').toUpperCase();

    if (role === 'admin') return true;
    if (['SUPER_ADMIN', 'ADMIN'].includes(perfil)) return true;

    const permissoes = normalizarPermissoes(u.permissoes);
    return permissoes.some(p => PERMISSOES_RETAGUARDA.has(p) && p !== 'pdv');
}

/**
 * Usuário pode acessar o módulo PDV.
 */
function podeAbrirPDV(user) {
    const u = user || obterUsuarioLogado();
    const role = String(u.role || '').trim().toLowerCase();
    const perfil = String(u.perfil || u.nivel || '').trim().toUpperCase();

    // Bypass administrativo — não herdar PDV só porque o usuário abre o ERP.
    if (role === 'admin' || ['SUPER_ADMIN', 'ADMIN'].includes(perfil)) return true;
    if (isUsuarioCaixa(u)) return true;

    const permissoes = normalizarPermissoes(u.permissoes);
    return permissoes.includes('pdv') || permissoes.includes('caixa');
}

/**
 * Verifica permissão específica de retaguarda (chave do backend).
 * Admin, SUPER_ADMIN e ADMIN têm bypass.
 */
function temPermissaoRetaguarda(permissao, user) {
    const u = user || obterUsuarioLogado();
    const role = u.role || 'operador';
    const perfil = String(u.perfil || 'USUARIO').toUpperCase();
    const permissoes = normalizarPermissoes(u.permissoes);

    if (role === 'admin') return true;
    if (['SUPER_ADMIN', 'ADMIN'].includes(perfil)) return true;
    if (!permissao || !PERMISSOES_RETAGUARDA.has(permissao)) return false;
    return permissoes.includes(permissao);
}

function isUsuarioAdministrador(user) {
    return podeAbrirERP(user);
}

function isUsuarioCaixa(user) {
    const u = user || obterUsuarioLogado();
    if (podeAbrirERP(u)) return false;

    const perfil = String(u.perfil || 'USUARIO').toUpperCase();
    if (perfil === 'CAIXA') return true;

    const permissoes = normalizarPermissoes(u.permissoes);
    if (!permissoes.length) return false;

    return permissoes.every(p => PERMISSOES_MODULO_PDV.has(p));
}

function podeAcessarModulo(modulo) {
    if (!localStorage.getItem('token')) return false;

    if (modulo === 'erp') {
        return podeAbrirERP();
    }

    if (modulo === 'pdv') {
        return podeAbrirPDV();
    }

    return false;
}

/** Ajuste manual de estoque — ADMIN ou SUPER_ADMIN (role admin incluso). */
function podeAjustarEstoque(user) {
    const u = user || obterUsuarioLogado();
    const perfil = String(u.perfil || u.nivel || '').trim().toUpperCase();
    return u.role === 'admin' || perfil === 'SUPER_ADMIN' || perfil === 'ADMIN';
}

/** Ações administrativas no financeiro — role admin. */
function podeAdministrarFinanceiro(user) {
    const u = user || obterUsuarioLogado();
    return (u.role || 'operador') === 'admin';
}

/** Autorização de desconto / supervisor no PDV. */
function usuarioEhSupervisor(user) {
    const u = user || obterUsuarioLogado();
    const perfil = String(u.perfil || u.nivel || '').trim().toUpperCase();
    return u.role === 'admin' || ['SUPER_ADMIN', 'ADMIN', 'SUPERVISOR'].includes(perfil);
}

function obterDestinoPosLogin(user) {
    const moduloPreferido = (() => {
        try {
            const params = new URLSearchParams(window.location.search);
            const queryModulo = params.get('modulo');
            if (queryModulo) {
                localStorage.setItem('cds_app_modulo', queryModulo);
                return queryModulo;
            }
        } catch (e) { /* ignore */ }
        return localStorage.getItem('cds_app_modulo') || window.CDS_APP_MODULO || '';
    })();

    try {
        const nextRaw = new URLSearchParams(window.location.search).get('next');
        const next = typeof destinoNavegacaoSeguro === 'function'
            ? destinoNavegacaoSeguro(nextRaw)
            : null;
        if (next) return next;
    } catch (_e) { /* ignore */ }

    if (moduloPreferido === 'pdv' && podeAbrirPDV(user)) return '/pdv';
    if (moduloPreferido === 'erp' && podeAbrirERP(user)) return '/erp';

    if (isUsuarioCaixa(user)) return '/pdv';
    if (podeAbrirERP(user)) return '/erp';
    if (podeAbrirPDV(user)) return '/pdv';
    return '/login';
}

/** Painel de diagnóstico da Central — ADMIN, SUPER_ADMIN ou SUPORTE. */
function usuarioPodeAcessarDiagnosticoCentral(user) {
    const u = user || obterUsuarioLogado();
    const perfil = String(u.perfil || '').toUpperCase();
    return u.role === 'admin' || ['SUPER_ADMIN', 'ADMIN', 'SUPORTE'].includes(perfil);
}

function usuarioTemPermissao(page) {
    const { role, perfil, permissoes } = obterPermissoesUsuario();

    // Assinatura sempre liberada para qualquer usuário autenticado poder renovar a licença.
    if (page === 'licenca') {
        return !!localStorage.getItem('token');
    }

    if (page === 'central-diagnostico' || page === 'dfe-auditoria') {
        return usuarioPodeAcessarDiagnosticoCentral();
    }

    if (page === 'cozinha-gerencial') {
        return String(role || '').trim().toLowerCase() === 'gerente'
            || ['GERENTE', 'SUPER_ADMIN'].includes(String(perfil || '').trim().toUpperCase());
    }

    if (page === 'usuarios') {
        return podeGerenciarUsuariosSistema();
    }

    // S07-2 / S07-3B — Gestão de unidades e roteamento: admin operacional (role admin OU perfil ADMIN/SUPER_ADMIN).
    // ACL de página mapeia para 'configuracoes'; API /api/cozinha exige recurso 'pedidos' (implantação).
    // Não liberar pedidos aqui — menu só para admin operacional; API continua sob exigirRecurso('pedidos').
    if (page === 'cozinha-unidades' || page === 'cozinha-roteamento') {
        const roleNorm = String(role || '').trim().toLowerCase();
        const perfilNorm = String(perfil || '').trim().toUpperCase();
        return roleNorm === 'admin' || perfilNorm === 'ADMIN' || perfilNorm === 'SUPER_ADMIN';
    }

    // Contagem física / ajuste de estoque — mesmo gate do backend (exigirPerfilAjusteEstoque).
    if (page === 'contagem-estoque') {
        return podeAjustarEstoque();
    }

    if (page === 'configuracoes-avancadas' || page === 'importacao-inicial-produtos' || page === 'configuracao-rede' || page === 'nome-terminal-pdv' || page === 'observabilidade' || page === 'mib-analytics' || page === 'enterprise-search' || page === 'knowledge-center' || page === 'cip-insights' || page === 'cds-copiloto') {
        return isSuperAdminUser();
    }

    if (role === 'admin') return true;
    if (role === 'supervisor') return true;

    const permissaoNecessaria = PERMISSOES_PAGINAS[page];
    if (!permissaoNecessaria) return false;

    return permissoes.includes(permissaoNecessaria);
}

function redirecionarSeModuloNegado(moduloAtual) {
    if (podeAcessarModulo(moduloAtual)) return false;

    // Qualquer autenticado pode abrir o ERP apenas para renovar a Assinatura.
    if (moduloAtual === 'erp' && localStorage.getItem('token')) {
        try {
            const params = new URLSearchParams(window.location.search);
            if (params.get('page') === 'licenca') return false;
        } catch (e) { /* ignore */ }
    }

    if (moduloAtual === 'erp' && podeAbrirPDV()) {
        window.location.replace('/pdv');
        return true;
    }

    if (moduloAtual === 'pdv' && podeAbrirERP()) {
        window.location.replace('/erp');
        return true;
    }

    localStorage.removeItem('token');
    localStorage.removeItem('user');
    try {
        document.cookie = 'cds_token=; Path=/; SameSite=Lax; Max-Age=0';
    } catch (_cookieErr) { /* ignore */ }
    if (window.CdsEmpresaContexto && typeof window.CdsEmpresaContexto.limpar === 'function') {
        window.CdsEmpresaContexto.limpar();
    } else {
        localStorage.removeItem('cds_empresa_id');
        localStorage.removeItem('cds_empresa');
    }
    window.location.replace('/login');
    return true;
}

window.obterUsuarioLogado = obterUsuarioLogado;
window.PERMISSOES_PAGINAS = PERMISSOES_PAGINAS;
window.PERMISSOES_RETAGUARDA = PERMISSOES_RETAGUARDA;
window.PERMISSOES_MODULO_ERP = PERMISSOES_MODULO_ERP;
window.obterPermissoesUsuario = obterPermissoesUsuario;
window.carregarSessaoVerificada = carregarSessaoVerificada;
window.isSuperAdminUser = isSuperAdminUser;
window.podeGerenciarUsuariosSistema = podeGerenciarUsuariosSistema;
window.podeAbrirERP = podeAbrirERP;
window.podeAbrirPDV = podeAbrirPDV;
window.temPermissaoRetaguarda = temPermissaoRetaguarda;
window.temPermissaoIndividual = function temPermissaoIndividual(permissao, user) {
    const u = user || obterUsuarioLogado();
    const role = String(u.role || '').trim().toLowerCase();
    const perfil = String(u.perfil || u.nivel || '').trim().toUpperCase();
    if (role === 'admin' || role === 'supervisor' ||
        ['SUPER_ADMIN', 'ADMIN'].includes(perfil)) return true;
    const permissoes = normalizarPermissoes(u.permissoes);
    return typeof permissao === 'string' && permissoes.includes(permissao);
};
window.usuarioTemPermissao = usuarioTemPermissao;
window.isUsuarioAdministrador = isUsuarioAdministrador;
window.isUsuarioCaixa = isUsuarioCaixa;
window.podeAcessarModulo = podeAcessarModulo;
window.podeAjustarEstoque = podeAjustarEstoque;
window.podeAdministrarFinanceiro = podeAdministrarFinanceiro;
window.usuarioEhSupervisor = usuarioEhSupervisor;
window.obterDestinoPosLogin = obterDestinoPosLogin;
window.usuarioTemPermissao = usuarioTemPermissao;
window.usuarioPodeAcessarDiagnosticoCentral = usuarioPodeAcessarDiagnosticoCentral;
window.redirecionarSeModuloNegado = redirecionarSeModuloNegado;

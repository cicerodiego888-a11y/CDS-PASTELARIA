/**
 * Módulo Usuários — gestão via /api/auth/usuarios
 */

let usuariosEmMemoria = new Map();

function getUsernameLogadoUsuarios() {
    try {
        return (typeof obterUsuarioLogado === 'function' ? obterUsuarioLogado() : {}).username || '';
    } catch (e) {
        return '';
    }
}

function escapeHtmlUsuarios(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (caractere) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[caractere]);
}

function idUsuarioSeguro(valor) {
    const id = Number(valor);
    return Number.isSafeInteger(id) && id > 0 ? String(id) : '';
}

function renderBlocosPermissoesUsuario(catalogo, selecionadas = []) {
    const selecionadasSet = new Set(Array.isArray(selecionadas) ? selecionadas : []);
    const grupos = Array.isArray(catalogo?.grupos) ? catalogo.grupos : [];

    return grupos.map((grupo) => {
        const permissoes = Array.isArray(grupo.permissoes) ? grupo.permissoes : [];
        const itens = permissoes.length
            ? permissoes.map((permissao) => {
                const id = escapeHtmlUsuarios(permissao.id);
                const selecionada = selecionadasSet.has(permissao.id);
                const estado = permissao.estado_integracao || 'efetiva';
                const selecionavel = permissao.selecionavel !== false;
                const preparada = estado === 'preparada';
                const badgeEstado = preparada
                    ? 'Preparada'
                    : estado === 'nao_integrada' ? 'Não integrada' : 'Efetiva';
                return `
                    <div class="col-md-6 mb-2">
                        <div class="form-check border rounded p-3 h-100">
                            <input
                                type="checkbox"
                                class="form-check-input permissao-usuario"
                                id="permissao_usuario_${id}"
                                value="${id}"
                                data-permission-name="${escapeHtmlUsuarios(permissao.nome)}"
                                ${selecionada ? 'checked' : ''}>
                            <label class="form-check-label fw-semibold" for="permissao_usuario_${id}">
                                ${escapeHtmlUsuarios(permissao.nome)}
                                <span class="badge ${selecionavel ? 'bg-success' : 'bg-secondary'} ms-1">
                                    ${badgeEstado}
                                </span>
                            </label>
                            <div class="small text-muted mt-1">${escapeHtmlUsuarios(permissao.descricao)}</div>
                            <div class="small mt-1"><strong>Módulo:</strong> ${escapeHtmlUsuarios(permissao.modulo)} · <strong>Operação:</strong> ${escapeHtmlUsuarios(permissao.operacao)}</div>
                            ${estado !== 'efetiva' ? '<div class="small text-warning mt-1">Registro selecionável; autorização operacional ainda não integrada.</div>' : ''}
                        </div>
                    </div>`;
            }).join('')
            : `<div class="col-12"><p class="small text-muted mb-0">${escapeHtmlUsuarios(grupo.observacao || 'Não há permissões individuais cadastradas neste grupo.')}</p></div>`;

        return `
            <section class="card mb-3">
                <div class="card-header bg-light fw-semibold">${escapeHtmlUsuarios(grupo.nome)}</div>
                <div class="card-body">
                    ${grupo.observacao && permissoes.length
                        ? `<p class="small text-muted">${escapeHtmlUsuarios(grupo.observacao)}</p>`
                        : ''}
                    <div class="row">${itens}</div>
                </div>
            </section>`;
    }).join('');
}

function renderLinhaUsuario(u, inativo = false) {
    const perfil = String(u.perfil || 'USUARIO').trim().toUpperCase();
    const userId = idUsuarioSeguro(u.id);
    let badgePerfil = 'bg-secondary';
    const labelsPerfil = {
        SUPER_ADMIN: ['bg-dark', 'SUPER ADMIN'],
        ADMIN: ['bg-danger', 'ADMIN'],
        USUARIO: ['bg-secondary', 'Usuário'],
        SUPORTE: ['bg-info', 'SUPORTE'],
        SUPERVISOR: ['bg-warning text-dark', 'SUPERVISOR'],
        GERENTE: ['bg-primary', 'GERENTE']
    };
    const [classePerfil, labelPerfil] = labelsPerfil[perfil] || ['bg-secondary', escapeHtmlUsuarios(perfil || 'USUÁRIO')];
    badgePerfil = classePerfil;

    let acoes = '';
    if (userId && podeGerenciarUsuariosSistema()) {
        acoes = u.username === getUsernameLogadoUsuarios()
            ? '<span class="text-muted small">você</span>'
            : (inativo
                ? `
                <button type="button" class="btn btn-sm btn-outline-success me-1" data-user-action="reactivate" data-user-id="${userId}" title="Reativar">
                    <i class="fas fa-user-check"></i>
                </button>
                <button type="button" class="btn btn-sm btn-outline-info me-1" data-user-action="report" data-user-id="${userId}" title="Relatório">
                    <i class="fas fa-chart-bar"></i>
                </button>
                <button type="button" class="btn btn-sm btn-outline-danger" data-user-action="delete" data-user-id="${userId}" title="Excluir permanentemente">
                    <i class="fas fa-trash"></i>
                </button>
            `
                : `
                <button type="button" class="btn btn-sm btn-outline-primary me-1" data-user-action="edit" data-user-id="${userId}" title="Editar">
                    <i class="fas fa-edit"></i>
                </button>
                <button type="button" class="btn btn-sm btn-outline-info me-1" data-user-action="report" data-user-id="${userId}" title="Relatório">
                    <i class="fas fa-chart-bar"></i>
                </button>
                <button type="button" class="btn btn-sm btn-outline-warning me-1" data-user-action="deactivate" data-user-id="${userId}" title="Desativar">
                    <i class="fas fa-user-slash"></i>
                </button>
                <button type="button" class="btn btn-sm btn-outline-danger" data-user-action="delete" data-user-id="${userId}" title="Excluir permanentemente">
                    <i class="fas fa-trash"></i>
                </button>
            `);
    }

    return `
        <tr>
            <td>${escapeHtmlUsuarios(u.nome || u.username)}</td>
            <td>${escapeHtmlUsuarios(u.username)}</td>
            <td><span class="badge ${badgePerfil}">${labelPerfil}</span></td>
            <td>${(u.permissoes || []).length} permissões individuais</td>
            <td>${u.created_at ? formatDateTime(u.created_at) : '-'}</td>
            <td class="text-nowrap">${acoes}</td>
        </tr>
    `;
}

function atualizarUsuariosEmMemoria(...listas) {
    usuariosEmMemoria = new Map();
    for (const usuario of listas.flat()) {
        const id = idUsuarioSeguro(usuario && usuario.id);
        if (id) usuariosEmMemoria.set(Number(id), usuario);
    }
}

function tratarAcaoUsuario(evento) {
    const alvo = evento.target;
    const botao = alvo && typeof alvo.closest === 'function'
        ? alvo.closest('[data-user-action]')
        : null;
    if (!botao) return;

    const id = Number(botao.dataset.userId);
    if (!Number.isSafeInteger(id) || id <= 0) return;
    evento.preventDefault();

    switch (botao.dataset.userAction) {
        case 'edit': {
            const usuario = usuariosEmMemoria.get(id);
            if (!usuario) {
                showNotification('Não foi possível localizar os dados atuais do usuário.', 'warning');
                return;
            }
            showModalNovoUsuario(usuario);
            break;
        }
        case 'report':
            abrirRelatorioUsuario(id);
            break;
        case 'deactivate':
            desativarUsuario(id);
            break;
        case 'reactivate':
            reativarUsuario(id);
            break;
        case 'delete':
            removerUsuario(id);
            break;
        default:
            break;
    }
}

if (typeof document !== 'undefined') {
    document.addEventListener('click', tratarAcaoUsuario);
}

function opcoesPerfilUsuario(usuario) {
    const perfisBase = [
        ['USUARIO', 'Usuário Comum'],
        ['ADMIN', 'Administrador (ADMIN)'],
        ['SUPER_ADMIN', 'Super Administrador']
    ];
    const perfilAtual = String(usuario?.perfil || 'USUARIO').trim().toUpperCase();
    const perfisAuxiliares = ['SUPORTE', 'SUPERVISOR', 'GERENTE'];
    if (perfisAuxiliares.includes(perfilAtual)) {
        perfisBase.push([perfilAtual, `${perfilAtual} (perfil existente)`]);
    }
    return perfisBase.map(([valor, rotulo]) => `
        <option value="${escapeHtmlUsuarios(valor)}" ${perfilAtual === valor ? 'selected' : ''}>
            ${escapeHtmlUsuarios(rotulo)}
        </option>`).join('');
}

function opcoesRoleUsuario(usuario) {
    const opcoes = [
        ['operador', 'Operador'],
        ['admin', 'Administrador']
    ];
    const roleAtual = String(usuario?.role || 'operador').trim();
    const roleNormalizada = roleAtual.toLowerCase();
    if (!['operador', 'admin'].includes(roleNormalizada) && ['supervisor', 'gerente'].includes(roleNormalizada)) {
        opcoes.push([roleAtual, `${roleAtual} (role existente)`]);
    }
    return opcoes.map(([valor, rotulo]) => `
        <option value="${escapeHtmlUsuarios(valor)}" ${roleAtual.toLowerCase() === valor.toLowerCase() ? 'selected' : ''}>
            ${escapeHtmlUsuarios(rotulo)}
        </option>`).join('');
}

function loadUsuarios() {
    if (!podeGerenciarUsuariosSistema()) {
        $('#page-content').html('<div class="alert alert-warning">Você não tem permissão para gerenciar usuários.</div>');
        return;
    }

    $.when(
        $.get(`${API_URL}/auth/usuarios`),
        $.get(`${API_URL}/auth/usuarios?status=inativos`)
    ).done(function (ativosResp, inativosResp) {
        const usuarios = ativosResp[0] || [];
        const usuariosInativos = inativosResp[0] || [];
        renderUsuarios(usuarios, usuariosInativos);
    }).fail(function () {
        $('#page-content').html('<div class="alert alert-danger">Erro ao carregar usuários!</div>');
    });
}

function renderUsuarios(usuarios, usuariosInativos) {
    atualizarUsuariosEmMemoria(usuarios, usuariosInativos || []);
    const qtdAtivos = usuarios.length;
    const qtdInativos = usuariosInativos.length;
    const dicaFechada = localStorage.getItem('usuarios-dica-seguranca-fechada') === '1';

    const botaoNovo = podeGerenciarUsuariosSistema()
        ? `<button type="button" class="btn btn-primary" onclick="showModalNovoUsuario()">
                <i class="fas fa-user-plus"></i> Novo usuário
           </button>`
        : '';

    const html = `
        <div class="usuarios-page">
            <div class="d-flex flex-wrap justify-content-between align-items-start gap-3 mb-4">
                <div>
                    <h4 class="mb-1"><i class="fas fa-user-shield text-primary"></i> Usuários do Sistema</h4>
                    <p class="text-muted mb-0">Gerencie logins, perfis e permissões de acesso ao ERP e PDV.</p>
                </div>
                ${botaoNovo}
            </div>

            <div class="row g-3 mb-4">
                <div class="col-md-4">
                    <div class="card shadow-sm h-100">
                        <div class="card-body">
                            <div class="text-muted small">Usuários ativos</div>
                            <div class="display-6 fw-bold text-primary">${qtdAtivos}</div>
                        </div>
                    </div>
                </div>
                <div class="col-md-4">
                    <div class="card shadow-sm h-100">
                        <div class="card-body">
                            <div class="text-muted small">Usuários desativados</div>
                            <div class="display-6 fw-bold">${qtdInativos}</div>
                        </div>
                    </div>
                </div>
                <div class="col-md-4">
                    ${dicaFechada ? '' : `
                    <div class="card shadow-sm h-100 border-info" id="card-dica-seguranca-usuarios">
                        <div class="card-body">
                            <div class="d-flex justify-content-between align-items-start gap-2">
                                <div>
                                    <div class="fw-semibold small mb-1">Dica de segurança</div>
                                    <p class="small text-muted mb-0">
                                        Operadores sem permissão específica precisam de senha de administrador para abrir caixa, sangria e suprimento.
                                    </p>
                                </div>
                                <button type="button" class="btn btn-sm btn-outline-secondary" onclick="fecharDicaSegurancaUsuarios()">Fechar</button>
                            </div>
                        </div>
                    </div>
                    `}
                </div>
            </div>

            <div class="card shadow-sm mb-4">
                <div class="card-header bg-white fw-semibold">
                    <i class="fas fa-users"></i> Usuários ativos
                </div>
                <div class="card-body">
                    <p class="text-muted small">
                        Desativar bloqueia o login, mas mantém o histórico — o usuário pode ser reativado depois.
                        Excluir remove o cadastro permanentemente do sistema.
                    </p>
                    <div class="table-responsive">
                        <table id="usuariosTable" class="table table-hover align-middle mb-0">
                            <thead class="table-light">
                                <tr>
                                    <th>Nome</th>
                                    <th>Login</th>
                                    <th>Perfil</th>
                                    <th>Permissões</th>
                                    <th>Cadastro</th>
                                    <th>Ações</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${usuarios.length ? usuarios.map(u => renderLinhaUsuario(u, false)).join('') : '<tr><td colspan="6" class="text-muted text-center py-4">Nenhum usuário ativo.</td></tr>'}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>

            ${usuariosInativos && usuariosInativos.length ? `
            <div class="card shadow-sm">
                <div class="card-header bg-white fw-semibold text-muted">
                    <i class="fas fa-user-slash"></i> Usuários desativados
                </div>
                <div class="card-body">
                    <div class="table-responsive">
                        <table id="usuariosInativosTable" class="table table-hover align-middle mb-0">
                            <thead class="table-light">
                                <tr>
                                    <th>Nome</th>
                                    <th>Login</th>
                                    <th>Perfil</th>
                                    <th>Permissões</th>
                                    <th>Cadastro</th>
                                    <th>Ações</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${usuariosInativos.map(u => renderLinhaUsuario(u, true)).join('')}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
            ` : ''}
        </div>
    `;

    $('#page-content').html(html);
}

function fecharDicaSegurancaUsuarios() {
    localStorage.setItem('usuarios-dica-seguranca-fechada', '1');
    $('#card-dica-seguranca-usuarios').fadeOut(200);
}

async function erroRespostaUsuarios(response, fallback) {
    try {
        const dados = await response.json();
        return new Error(dados.error || dados.erro || fallback);
    } catch (_) {
        return new Error(`${fallback} (HTTP ${response.status}).`);
    }
}

async function carregarPermissoesPorEmpresa(usuarioId, empresas, fetchFn = fetch) {
    const token = localStorage.getItem('token');
    const permissoes = {};
    await Promise.all(empresas.map(async (empresaId) => {
        const idEmpresa = Number(empresaId);
        if (!Number.isSafeInteger(idEmpresa) || idEmpresa <= 0) {
            throw new Error('A lista de empresas vinculadas contém um identificador inválido.');
        }
        const response = await fetchFn(
            `${API_URL}/auth/usuarios/${usuarioId}/empresas/${idEmpresa}/permissoes`,
            { headers: { Authorization: `Bearer ${token}` } }
        );
        if (!response.ok) {
            throw await erroRespostaUsuarios(response, `Falha ao carregar permissões da empresa ${idEmpresa}.`);
        }
        const dados = await response.json();
        if (!dados || !dados.permissoes || typeof dados.permissoes !== 'object' ||
            Array.isArray(dados.permissoes)) {
            throw new Error(`Resposta incompleta de permissões da empresa ${idEmpresa}.`);
        }
        permissoes[idEmpresa] = dados.permissoes;
    }));
    return permissoes;
}

function estadoPermissaoEmpresa(permissoes, permissao) {
    if (!Object.prototype.hasOwnProperty.call(permissoes || {}, permissao)) return 'HERDAR';
    return Number(permissoes[permissao]) === 1 ? 'PERMITIR' : 'NEGAR';
}

function renderBlocoPermissoesEmpresa(catalogo, empresaId, permissoesEmpresa) {
    const idEmpresa = idUsuarioSeguro(empresaId);
    if (!idEmpresa) throw new Error('O identificador da empresa é inválido.');
    const mapa = permissoesEmpresa || {};
    return catalogo.permissoes.map((permissao) => {
        const estado = estadoPermissaoEmpresa(mapa, permissao.id);
        const selecionavel = permissao.estado_integracao === 'efetiva' && permissao.selecionavel !== false;
        if (!selecionavel) {
            return `
                <div class="col-md-4 mb-2">
                    <div class="fw-semibold">${escapeHtmlUsuarios(permissao.nome)}</div>
                    <small class="d-block text-muted">${escapeHtmlUsuarios(permissao.descricao)}</small>
                    <small class="d-block text-muted">
                        Estado empresarial não aplicado; estado atual ${estado} registrado no catálogo do usuário.
                    </small>
                </div>`;
        }
        return `
            <div class="col-md-4 mb-2">
                <label class="form-label small fw-semibold" for="permissao_empresa_${idEmpresa}_${escapeHtmlUsuarios(permissao.id)}">
                    ${escapeHtmlUsuarios(permissao.nome)}
                </label>
                <select class="form-select form-select-sm permissao-empresa"
                    id="permissao_empresa_${idEmpresa}_${escapeHtmlUsuarios(permissao.id)}"
                    data-empresa="${idEmpresa}" data-permissao="${escapeHtmlUsuarios(permissao.id)}">
                    <option value="HERDAR" ${estado === 'HERDAR' ? 'selected' : ''}>Herdar permissão global</option>
                    <option value="PERMITIR" ${estado === 'PERMITIR' ? 'selected' : ''}>Permitir nesta empresa</option>
                    <option value="NEGAR" ${estado === 'NEGAR' ? 'selected' : ''}>Negar nesta empresa</option>
                </select>
                <small class="d-block text-muted">${escapeHtmlUsuarios(permissao.descricao)}</small>
            </div>`;
    }).join('');
}

async function salvarPermissoesPorEmpresa(usuarioId, alteracoes, fetchFn = fetch) {
    const idUsuario = idUsuarioSeguro(usuarioId);
    if (!idUsuario) throw new Error('O identificador do usuário é inválido.');
    if (!Array.isArray(alteracoes)) {
        throw new Error('A lista de permissões empresariais é inválida.');
    }
    const token = localStorage.getItem('token');
    const loteEmpresas = [];
    for (const alteracao of alteracoes) {
        const empresaId = Number(alteracao.empresaId);
        if (!Number.isSafeInteger(empresaId) || empresaId <= 0 || !Array.isArray(alteracao.permissoes)) {
            throw new Error('Uma permissão empresarial contém identificador inválido.');
        }
        const vistos = new Set();
        for (const item of alteracao.permissoes) {
            if (!item || typeof item.permissao !== 'string' || !item.permissao ||
                !['HERDAR', 'PERMITIR', 'NEGAR'].includes(item.estado) || vistos.has(item.permissao)) {
                throw new Error('O estado de uma permissão empresarial é inválido.');
            }
            vistos.add(item.permissao);
        }
        loteEmpresas.push({
            empresaId,
            permissoes: alteracao.permissoes
        });
    }
    const url = `${API_URL}/auth/usuarios/${idUsuario}/empresas/permissoes`;
    const response = await fetchFn(url, {
        method: 'PUT',
        headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ empresas: loteEmpresas })
    });
    if (!response.ok) {
        throw await erroRespostaUsuarios(response, 'Falha ao salvar o lote de permissões empresariais.');
    }
}

async function showModalNovoUsuario(usuario = null) {
    if (!podeGerenciarUsuariosSistema()) {
        showNotification('Você não tem permissão para gerenciar usuários.', 'warning');
        return;
    }

    const editando = !!usuario;
    const idEdicao = editando ? idUsuarioSeguro(usuario.id) : '';
    if (editando && !idEdicao) {
        showNotification('O identificador do usuário é inválido; a edição foi bloqueada.', 'warning');
        return;
    }
    const permissoesUsuario = usuario?.permissoes || [];

    let catalogoPermissoes;
    try {
        const resp = await fetch(`${API_URL}/auth/usuarios/catalogo-permissoes`, {
            headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
        });
        if (!resp.ok) {
            throw new Error('Não foi possível carregar o catálogo de permissões.');
        }
        catalogoPermissoes = await resp.json();
        if (!catalogoPermissoes || !Array.isArray(catalogoPermissoes.permissoes) ||
            !Array.isArray(catalogoPermissoes.grupos)) {
            throw new Error('O servidor retornou um catálogo de permissões inválido.');
        }
    } catch (erro) {
        console.error('Falha ao carregar o catálogo de permissões:', erro);
        showNotification(erro.message || 'Não foi possível carregar permissões.', 'warning');
        return;
    }

    // Sprint 01 — abrangência de empresas e vínculos do usuário em edição.
    let empresasTodas = [];
    let abrangenciaAtual = 'ESPECIFICAS';
    let empresasVinculadas = [];
    const permissoesPorEmpresa = {};
    try {
        const token = localStorage.getItem('token');
        const respEmp = await fetch(`${API_URL}/empresas?ativo=1`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!respEmp.ok) throw await erroRespostaUsuarios(respEmp, 'Falha ao carregar as empresas.');
        const dataEmp = await respEmp.json();
        if (!Array.isArray(dataEmp)) throw new Error('A resposta das empresas está incompleta.');
        empresasTodas = dataEmp;

        if (editando) {
            const respAbr = await fetch(`${API_URL}/auth/usuarios/${idEdicao}/abrangencia-empresa`, {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            if (!respAbr.ok) throw await erroRespostaUsuarios(respAbr, 'Falha ao carregar a abrangência empresarial.');
            const dataAbr = await respAbr.json();
            if (!dataAbr || !['TODAS', 'ESPECIFICAS'].includes(String(dataAbr.modo || '').toUpperCase()) ||
                !Array.isArray(dataAbr.empresas)) {
                throw new Error('A resposta da abrangência empresarial está incompleta.');
            }
            abrangenciaAtual = String(dataAbr.modo).toUpperCase();
            empresasVinculadas = dataAbr.empresas.map(Number);
            if (empresasVinculadas.some((idEmpresa) => !Number.isSafeInteger(idEmpresa) || idEmpresa <= 0)) {
                throw new Error('A lista de empresas vinculadas contém identificadores inválidos.');
            }
        }
        if (editando && abrangenciaAtual === 'ESPECIFICAS') {
            Object.assign(
                permissoesPorEmpresa,
                await carregarPermissoesPorEmpresa(idEdicao, empresasVinculadas)
            );
        }
    } catch (e) {
        console.error('Não foi possível carregar o contexto empresarial do usuário:', e);
        showNotification(e.message || 'Falha ao carregar permissões empresariais. A edição foi bloqueada.', 'warning');
        return;
    }

    const opcoesEmpresas = empresasTodas.map((e) => {
        const idEmpresa = idUsuarioSeguro(e && e.id);
        if (!idEmpresa) return '';
        return `
        <div class="form-check">
            <input class="form-check-input empresa-especifica-check" type="checkbox"
                id="emp_abr_${idEmpresa}" value="${idEmpresa}"
                ${(empresasVinculadas.includes(Number(idEmpresa)) || (!editando && Number(idEmpresa) === 1)) ? 'checked' : ''}>
            <label class="form-check-label" for="emp_abr_${idEmpresa}">
                ${escapeHtmlUsuarios(e.nome_fantasia || e.razao_social || `Empresa #${e.id}`)}
            </label>
        </div>`;
    }).join('');

    const blocosPermissoesEmpresa = empresasVinculadas.map((eid) => {
        const emp = empresasTodas.find((e) => Number(e.id) === Number(eid));
        const nomeEmp = emp ? (emp.nome_fantasia || emp.razao_social || `Empresa #${eid}`) : `Empresa #${eid}`;
        const mapa = permissoesPorEmpresa[eid] || {};
        return `
        <details class="border rounded p-2 mb-2" data-empresa-permissoes="${idUsuarioSeguro(eid)}">
            <summary class="fw-bold" style="cursor:pointer">Permissões — ${escapeHtmlUsuarios(nomeEmp)}</summary>
            <div class="row mt-2">
                ${renderBlocoPermissoesEmpresa(catalogoPermissoes, eid, mapa)}
            </div>
            <small class="text-muted">HERDAR usa a permissão global; PERMITIR e NEGAR gravam uma decisão explícita para esta empresa.</small>
        </details>`;
    }).join('');

    const modalHtml = `
        <div class="modal fade" id="novoUsuarioModal" tabindex="-1">
            <div class="modal-dialog modal-xl modal-dialog-scrollable">
                <div class="modal-content">
                    <div class="modal-header">
                        <h5 class="modal-title">${editando ? 'Editar usuário' : 'Novo usuário'}</h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                    </div>

                    <div class="modal-body">
                        <input type="hidden" id="usuario_id_edicao" value="${idEdicao}">

                        <div class="mb-3">
                            <label class="form-label">Nome completo</label>
                            <input
                                type="text"
                                class="form-control"
                                id="novo_usuario_nome"
                                value="${editando ? escapeHtmlUsuarios(usuario.nome || usuario.username) : ''}"
                                required>
                        </div>

                        <div class="mb-3">
                            <label class="form-label">Nome de usuário</label>
                            <input 
                                type="text" 
                                class="form-control" 
                                id="novo_usuario_login" 
                                value="${editando ? escapeHtmlUsuarios(usuario.username) : ''}"
                                ${editando ? 'disabled' : ''}
                            >
                        </div>

                        <div class="mb-3">
                            <label class="form-label">
                                Senha ${editando ? '<small class="text-muted">(deixe vazio para não alterar)</small>' : ''}
                            </label>
                            <input type="password" class="form-control" id="novo_usuario_senha" autocomplete="new-password">
                        </div>

                        <div class="mb-3">
                            <label class="form-label">Situação do cadastro</label>
                            <div>
                                <span class="badge ${usuario?.ativo === 0 ? 'bg-secondary' : 'bg-success'}">
                                    ${usuario?.ativo === 0 ? 'Desativado' : 'Ativo'}
                                </span>
                                <small class="text-muted ms-2">A situação é alterada pelas ações da lista de usuários.</small>
                            </div>
                        </div>

                        <div class="mb-3">
                            <label class="form-label">Tipo de Acesso (role)</label>
                            <select class="form-control" id="novo_usuario_role" onchange="togglePermissoesUsuario()">
                                ${opcoesRoleUsuario(usuario)}
                            </select>
                        </div>

                        <div class="mb-3">
                            <label class="form-label">Perfil de Permissão</label>
                            <select class="form-control" id="novo_usuario_perfil">
                                ${opcoesPerfilUsuario(usuario)}
                            </select>
                            <small class="text-muted">
                                SUPER_ADMIN: pode tudo | ADMIN: pode gerenciar usuários comuns | USUARIO: acesso limitado
                                ${['SUPORTE', 'SUPERVISOR', 'GERENTE'].includes(String(usuario?.perfil || '').toUpperCase())
                                    ? ` | ${escapeHtmlUsuarios(usuario.perfil)} é preservado sem conversão automática.`
                                    : ''}
                            </small>
                        </div>

                        <div class="mb-3" id="boxPodeAlterarSenhas">
                            <label class="form-check">
                                <input 
                                    type="checkbox" 
                                    class="form-check-input" 
                                    id="novo_usuario_pode_alterar_senhas"
                                    ${usuario?.pode_alterar_senhas ? 'checked' : ''}
                                >
                                <span class="form-check-label">
                                    Pode alterar senhas de outros usuários
                                </span>
                            </label>
                            <small class="text-muted d-block">
                                Apenas ADMINs com esta permissão podem alterar senhas de USUARIOs comuns
                            </small>
                        </div>

                        <div id="boxPermissoesUsuario">
                            <h6 class="fw-bold">Permissões individuais</h6>
                            <p id="avisoPermissoesRole" class="small text-info"></p>
                            <p class="small text-muted">
                                A seleção explícita é independente de role, perfil e licenciamento.
                                Permissões preparadas e não integradas podem ser registradas; sua autorização operacional é aplicada apenas quando houver consumidor integrado.
                            </p>
                            <div id="resumoPermissoesUsuario" class="alert alert-light border small"></div>
                            ${renderBlocosPermissoesUsuario(catalogoPermissoes, permissoesUsuario)}
                        </div>

                        <div class="mb-3" id="boxAbrangenciaEmpresas">
                            <label class="form-label fw-bold">Abrangência de empresas</label>
                            <div class="form-check">
                                <input class="form-check-input" type="radio" name="empresa_abrangencia"
                                    id="abr_todas" value="TODAS" ${abrangenciaAtual === 'TODAS' ? 'checked' : ''}>
                                <label class="form-check-label" for="abr_todas">Todas as empresas</label>
                                <small class="text-muted d-block">Opera em todas as empresas ativas, inclusive as futuras.</small>
                            </div>
                            <div class="form-check">
                                <input class="form-check-input" type="radio" name="empresa_abrangencia"
                                    id="abr_especificas" value="ESPECIFICAS" ${abrangenciaAtual !== 'TODAS' ? 'checked' : ''}>
                                <label class="form-check-label" for="abr_especificas">Empresas específicas</label>
                            </div>
                            <div id="boxEmpresasEspecificas" class="border rounded p-2 mt-2 ${abrangenciaAtual === 'TODAS' ? 'd-none' : ''}">
                                ${opcoesEmpresas || '<small class="text-muted">Nenhuma empresa ativa cadastrada.</small>'}
                                <small class="text-muted d-block mt-1">Sem empresa marcada, o usuário fica sem acesso empresarial.</small>
                            </div>
                        </div>

                        <div id="boxPermissoesPorEmpresa" class="mb-3 ${abrangenciaAtual === 'TODAS' || !editando ? 'd-none' : ''}">
                            <label class="form-label fw-bold">Permissões por empresa</label>
                            ${blocosPermissoesEmpresa || '<small class="text-muted">Selecione empresas específicas para configurar permissões por CNPJ.</small>'}
                        </div>

                        <div id="novo-usuario-erro" class="alert alert-danger py-2 d-none"></div>
                    </div>

                    <div class="modal-footer">
                        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancelar</button>
                        <button type="button" class="btn btn-primary" onclick="salvarNovoUsuario()">
                            ${editando ? 'Salvar alterações' : 'Cadastrar'}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    `;

    if (typeof limparModaisTravados === 'function') {
        limparModaisTravados();
    }

    $('#modal-container').html(modalHtml);
    $('#novoUsuarioModal').modal('show');
    togglePermissoesUsuario();
    atualizarResumoPermissoesUsuario();
    $('#boxPermissoesUsuario').on('change', '.permissao-usuario', atualizarResumoPermissoesUsuario);
    $('input[name="empresa_abrangencia"]').off('change.abrangencia').on('change.abrangencia', function () {
        const especificas = $('input[name="empresa_abrangencia"]:checked').val() === 'ESPECIFICAS';
        $('#boxEmpresasEspecificas').toggleClass('d-none', !especificas);
        $('#boxPermissoesPorEmpresa').toggleClass('d-none', !especificas || !$('#usuario_id_edicao').val());
    });
}

function salvarNovoUsuario() {
    if (!podeGerenciarUsuariosSistema()) {
        showNotification('Você não tem permissão para gerenciar usuários.', 'warning');
        return;
    }

    const idInformado = $('#usuario_id_edicao').val();
    const id = idInformado ? idUsuarioSeguro(idInformado) : '';
    const username = $('#novo_usuario_login').val().trim();
    const nome = $('#novo_usuario_nome').val().trim();
    const password = $('#novo_usuario_senha').val();
    const role = $('#novo_usuario_role').val();
    const perfil = $('#novo_usuario_perfil').val();
    const podeAlterarSenhas = $('#novo_usuario_pode_alterar_senhas').is(':checked') ? 1 : 0;

    const permissoes = $('.permissao-usuario:checked')
        .map(function () {
            return $(this).val();
        })
        .get();

    const $err = $('#novo-usuario-erro');
    $err.addClass('d-none').text('');

    if (!nome || (!id && (!username || !password))) {
        $err.removeClass('d-none').text('Preencha nome, usuário e senha.');
        return;
    }
    if (idInformado && !id) {
        $err.removeClass('d-none').text('O identificador do usuário é inválido.');
        return;
    }

    const abrangencia = $('input[name="empresa_abrangencia"]:checked').val() || 'ESPECIFICAS';
    const empresasSel = abrangencia === 'ESPECIFICAS'
        ? $('.empresa-especifica-check:checked').map(function () { return Number($(this).val()); }).get()
        : null;

    const payload = {
        username,
        nome,
        password,
        role,
        perfil,
        pode_alterar_senhas: podeAlterarSenhas,
        permissoes,
        empresa_abrangencia: abrangencia,
        ...(empresasSel ? { empresas: empresasSel } : {})
    };

    $.ajax({
        url: id ? `${API_URL}/auth/usuarios/${id}` : `${API_URL}/auth/usuarios`,
        method: id ? 'PUT' : 'POST',
        contentType: 'application/json',
        data: JSON.stringify(payload),
        success: async function (resp) {
            const uidSalvo = id || idUsuarioSeguro(resp && resp.id);
            if (!id && uidSalvo) {
                $('#usuario_id_edicao').val(uidSalvo);
                $('#novo_usuario_login').prop('disabled', true);
                $('#novoUsuarioModal .modal-title').text('Editar usuário');
                $('#novoUsuarioModal .modal-footer .btn-primary').text('Salvar alterações');
            }
            if (abrangencia === 'ESPECIFICAS') {
                if (!uidSalvo) {
                    $err.removeClass('d-none').text('Usuário salvo, mas a resposta não trouxe um identificador válido para as permissões empresariais.');
                    return;
                }
                try {
                    const alteracoesPorEmpresa = new Map();
                    $('.permissao-empresa:not(:disabled)').each(function () {
                        const empresaId = idUsuarioSeguro($(this).data('empresa'));
                        const permissao = $(this).data('permissao');
                        if (!empresaId || typeof permissao !== 'string' || !permissao) {
                            throw new Error('O formulário contém uma permissão empresarial inválida.');
                        }
                        if (!alteracoesPorEmpresa.has(empresaId)) {
                            alteracoesPorEmpresa.set(empresaId, { empresaId, permissoes: [] });
                        }
                        alteracoesPorEmpresa.get(empresaId).permissoes.push({
                            permissao,
                            estado: $(this).val()
                        });
                    });
                    await salvarPermissoesPorEmpresa(uidSalvo, [...alteracoesPorEmpresa.values()]);
                } catch (erro) {
                    $err.removeClass('d-none').text(`Dados do usuário salvos, mas ${erro.message}`);
                    showNotification('O usuário foi salvo, mas houve falha ao salvar permissões empresariais.', 'warning');
                    return;
                }
            }
            $('#novoUsuarioModal').modal('hide');
            showNotification(id ? 'Usuário atualizado com sucesso!' : 'Usuário cadastrado com sucesso!');
            loadUsuarios();
        },
        error: function (xhr) {
            $err.removeClass('d-none').text(
                xhr.responseJSON && xhr.responseJSON.error
                    ? xhr.responseJSON.error
                    : 'Erro ao salvar usuário.'
            );
        }
    });
}

function togglePermissoesUsuario() {
    const role = $('#novo_usuario_role').val();
    const aviso = role === 'admin'
        ? 'O role Administrador mantém os privilégios definidos pelas regras atuais do sistema; estas permissões individuais são registros separados.'
        : 'As permissões individuais são avaliadas separadamente do role, do perfil e do licenciamento.';
    $('#avisoPermissoesRole').text(aviso);
}

function atualizarResumoPermissoesUsuario() {
    const nomes = $('.permissao-usuario:checked')
        .map(function () {
            return $(this).data('permission-name');
        })
        .get();
    $('#resumoPermissoesUsuario').text(
        nomes.length
            ? `Selecionadas (${nomes.length}): ${nomes.join(', ')}`
            : 'Nenhuma permissão individual selecionada.'
    );
}

function obterBadgePermissao(perfil) {
    const p = String(perfil || '').trim().toUpperCase();

    if (p === 'SUPER_ADMIN') {
        return `<span class="badge bg-dark">SUPER ADMIN</span>`;
    }

    if (p === 'ADMIN') {
        return `<span class="badge bg-danger">ADMIN</span>`;
    }

    return `<span class="badge bg-secondary">OPERADOR</span>`;
}

async function carregarUsuarios() {
    if (!podeGerenciarUsuariosSistema()) return;

    try {
        const resposta = await fetch(`${API_URL}/auth/usuarios`, {
            headers: {
                'Authorization': `Bearer ${localStorage.getItem('token')}`
            }
        });

        if (!resposta.ok) {
            throw new Error('Erro ao carregar usuários.');
        }

        const usuarios = await resposta.json();
        renderizarUsuarios(usuarios);
    } catch (erro) {
        console.error('Erro ao carregar usuários:', erro);
    }
}

function renderizarUsuarios(usuarios) {
    atualizarUsuariosEmMemoria(usuarios);
    const tbody = document.querySelector('#usuariosTable tbody');
    if (!tbody) return;
    tbody.innerHTML = usuarios.map(u => renderLinhaUsuario(u, false)).join('');
}

async function desativarUsuario(id) {
    if (!podeGerenciarUsuariosSistema()) {
        showNotification('Você não tem permissão para gerenciar usuários.', 'warning');
        return;
    }
    if (!confirm('Deseja desativar este usuário? Ele não poderá mais fazer login, mas poderá ser reativado depois.')) return;

    try {
        const resposta = await fetch(`${API_URL}/auth/usuarios/${id}/desativar`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${localStorage.getItem('token')}`
            }
        });

        const dados = await resposta.json();

        if (!resposta.ok) {
            alert(dados.erro || dados.error || 'Erro ao desativar usuário.');
            return;
        }

        showNotification(dados.mensagem || 'Usuário desativado com sucesso.', 'success');
        loadUsuarios();
    } catch (erro) {
        console.error('Erro ao desativar usuário:', erro);
        alert('Erro ao desativar usuário.');
    }
}

async function reativarUsuario(id) {
    if (!podeGerenciarUsuariosSistema()) {
        showNotification('Você não tem permissão para gerenciar usuários.', 'warning');
        return;
    }
    if (!confirm('Deseja reativar este usuário?')) return;

    try {
        const resposta = await fetch(`${API_URL}/auth/usuarios/${id}/ativar`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${localStorage.getItem('token')}`
            }
        });

        const dados = await resposta.json();

        if (!resposta.ok) {
            alert(dados.erro || dados.error || 'Erro ao reativar usuário.');
            return;
        }

        showNotification(dados.mensagem || 'Usuário reativado com sucesso.', 'success');
        loadUsuarios();
    } catch (erro) {
        console.error('Erro ao reativar usuário:', erro);
        alert('Erro ao reativar usuário.');
    }
}

async function removerUsuario(id) {
    if (!podeGerenciarUsuariosSistema()) {
        showNotification('Você não tem permissão para gerenciar usuários.', 'warning');
        return;
    }
    if (!confirm('ATENÇÃO: esta ação exclui o usuário permanentemente do sistema. Deseja continuar?')) return;

    try {
        const resposta = await fetch(`${API_URL}/auth/usuarios/${id}`, {
            method: 'DELETE',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${localStorage.getItem('token')}`
            }
        });

        const dados = await resposta.json();

        if (!resposta.ok) {
            alert(dados.erro || dados.error || 'Erro ao excluir usuário.');
            return;
        }

        showNotification(dados.mensagem || 'Usuário excluído com sucesso.', 'success');
        loadUsuarios();
    } catch (erro) {
        console.error('Erro ao excluir usuário:', erro);
        alert('Erro ao excluir usuário.');
    }
}

function renderCardRelatorioUsuario(label, valor, sub = '') {
    return `
        <div class="col-md-3 col-sm-6">
            <div class="border rounded p-3 h-100 bg-light">
                <div class="text-muted small">${label}</div>
                <div class="fs-5 fw-semibold">${valor}</div>
                ${sub ? `<div class="small text-muted">${sub}</div>` : ''}
            </div>
        </div>
    `;
}

function renderTabelaRelatorioUsuario(colunas, linhas, vazio = 'Sem registros.') {
    if (!linhas || !linhas.length) {
        return `<p class="text-muted small mb-0">${vazio}</p>`;
    }
    return `
        <div class="table-responsive">
            <table class="table table-sm table-striped mb-0">
                <thead><tr>${colunas.map((c) => `<th>${c}</th>`).join('')}</tr></thead>
                <tbody>${linhas.join('')}</tbody>
            </table>
        </div>
    `;
}

async function abrirRelatorioUsuario(usuarioId) {
    if (!podeGerenciarUsuariosSistema()) {
        showNotification('Você não tem permissão para ver relatórios de usuários.', 'warning');
        return;
    }

    const modalHtml = `
        <div class="modal fade" id="relatorioUsuarioModal" tabindex="-1">
            <div class="modal-dialog modal-xl modal-dialog-scrollable">
                <div class="modal-content">
                    <div class="modal-header">
                        <h5 class="modal-title"><i class="fas fa-chart-bar text-info"></i> Relatório do usuário</h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                    </div>
                    <div class="modal-body" id="relatorio-usuario-conteudo">
                        <div class="text-center py-5 text-muted">
                            <i class="fas fa-spinner fa-spin fa-2x mb-2"></i>
                            <p>Carregando relatório...</p>
                        </div>
                    </div>
                    <div class="modal-footer">
                        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Fechar</button>
                    </div>
                </div>
            </div>
        </div>
    `;

    if (typeof limparModaisTravados === 'function') limparModaisTravados();
    $('#modal-container').html(modalHtml);
    $('#relatorioUsuarioModal').modal('show');

    try {
        const resp = await fetch(`${API_URL}/auth/usuarios/${usuarioId}/relatorio`, {
            headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }
        });
        const dados = await resp.json();
        if (!resp.ok) throw new Error(dados.error || 'Erro ao carregar relatório.');

        const v = dados.vendas || {};
        const c = dados.cancelamentos || {};
        const a = dados.autorizacoes || {};
        const cx = dados.caixa || {};
        const ac = dados.acesso || {};

        const linhasVendas = (v.recentes || []).map((item) => `
            <tr>
                <td>#${item.id}${item.codigo ? ` (${escapeHtmlUsuarios(item.codigo)})` : ''}</td>
                <td>${formatCurrency(item.total)}</td>
                <td>${escapeHtmlUsuarios(item.forma_pagamento || '-')}</td>
                <td>${item.data ? formatDateTime(item.data) : '-'}</td>
                <td>${item.cancelada ? '<span class="badge bg-danger">Cancelada</span>' : '<span class="badge bg-success">OK</span>'}</td>
            </tr>
        `);

        const linhasCancelamentos = (c.recentes || []).map((item) => `
            <tr>
                <td>${item.acao === 'devolver_venda' ? 'Devolução' : 'Cancelamento'}</td>
                <td>${item.referencia_id ? `#${item.referencia_id}` : '-'}</td>
                <td>${item.criado_em ? formatDateTime(item.criado_em) : '-'}</td>
                <td class="small">${escapeHtmlUsuarios(item.detalhes?.motivo || item.detalhes?.justificativa || '-')}</td>
            </tr>
        `);

        const linhasAutorizacoes = (a.recentes || []).map((item) => `
            <tr>
                <td>#${item.venda_id}</td>
                <td>${formatCurrency(item.total)}</td>
                <td>${formatCurrency(item.desconto)}</td>
                <td>${item.criado_em ? formatDateTime(item.criado_em) : '-'}</td>
            </tr>
        `);

        const linhasMes = (v.por_mes || []).map((item) => `
            <tr>
                <td>${item.mes}</td>
                <td>${item.quantidade}</td>
                <td>${formatCurrency(item.valor_total)}</td>
            </tr>
        `);

        const linhasAuditoria = (dados.auditoria_resumo || []).map((item) => `
            <tr>
                <td>${escapeHtmlUsuarios(item.acao)}</td>
                <td>${item.total}</td>
            </tr>
        `);

        $('#relatorio-usuario-conteudo').html(`
            <div class="mb-3">
                <h5 class="mb-1">${escapeHtmlUsuarios(dados.usuario?.username || '')}</h5>
                <span class="badge bg-secondary me-1">${escapeHtmlUsuarios(dados.usuario?.perfil || '')}</span>
                <span class="text-muted small">Cadastro: ${dados.usuario?.created_at ? formatDateTime(dados.usuario.created_at) : '-'}</span>
                ${ac.ultimo_login ? `<span class="text-muted small ms-2">Último login: ${formatDateTime(ac.ultimo_login)}</span>` : ''}
            </div>

            <h6 class="fw-semibold mb-3">Vendas</h6>
            <div class="row g-3 mb-4">
                ${renderCardRelatorioUsuario('Hoje', formatCurrency(v.dia?.valor_total || 0), `${v.dia?.quantidade || 0} venda(s)`)}
                ${renderCardRelatorioUsuario('Este mês', formatCurrency(v.mes?.valor_total || 0), `${v.mes?.quantidade || 0} venda(s)`)}
                ${renderCardRelatorioUsuario('Este ano', formatCurrency(v.ano?.valor_total || 0), `${v.ano?.quantidade || 0} venda(s)`)}
                ${renderCardRelatorioUsuario('Descontos no mês', formatCurrency(v.mes?.desconto_total || 0))}
            </div>

            <h6 class="fw-semibold mb-3">Cancelamentos, devoluções e autorizações</h6>
            <div class="row g-3 mb-4">
                ${renderCardRelatorioUsuario('Cancelamentos', c.via_auditoria || 0, `${formatCurrency(c.valor_cancelado || 0)} cancelados`)}
                ${renderCardRelatorioUsuario('Devoluções', dados.devolucoes?.total || 0)}
                ${renderCardRelatorioUsuario('Descontos autorizados', a.descontos_concedidos || 0, formatCurrency(a.valor_descontos || 0))}
                ${renderCardRelatorioUsuario('Logins registrados', ac.logins || 0)}
            </div>

            <h6 class="fw-semibold mb-3">Caixa</h6>
            <div class="row g-3 mb-4">
                ${renderCardRelatorioUsuario('Sangrias', cx.sangrias?.quantidade || 0, formatCurrency(cx.sangrias?.valor || 0))}
                ${renderCardRelatorioUsuario('Suprimentos', cx.suprimentos?.quantidade || 0, formatCurrency(cx.suprimentos?.valor || 0))}
                ${renderCardRelatorioUsuario('Sessões de caixa', cx.sessoes || 0)}
                ${renderCardRelatorioUsuario('Fechamentos', cx.fechamentos || 0)}
            </div>

            <div class="row g-4">
                <div class="col-lg-6">
                    <h6 class="fw-semibold">Vendas por mês (12 meses)</h6>
                    ${renderTabelaRelatorioUsuario(['Mês', 'Qtd', 'Total'], linhasMes)}
                </div>
                <div class="col-lg-6">
                    <h6 class="fw-semibold">Resumo de ações (auditoria)</h6>
                    ${renderTabelaRelatorioUsuario(['Ação', 'Total'], linhasAuditoria)}
                </div>
                <div class="col-lg-6">
                    <h6 class="fw-semibold">Últimas vendas</h6>
                    ${renderTabelaRelatorioUsuario(['Venda', 'Total', 'Pagamento', 'Data', 'Status'], linhasVendas)}
                </div>
                <div class="col-lg-6">
                    <h6 class="fw-semibold">Cancelamentos e devoluções recentes</h6>
                    ${renderTabelaRelatorioUsuario(['Tipo', 'Ref.', 'Data', 'Motivo'], linhasCancelamentos)}
                </div>
                <div class="col-12">
                    <h6 class="fw-semibold">Autorizações de desconto recentes</h6>
                    ${renderTabelaRelatorioUsuario(['Venda', 'Total', 'Desconto', 'Data'], linhasAutorizacoes, 'Nenhuma autorização de desconto registrada.')}
                </div>
            </div>
        `);
    } catch (erro) {
        $('#relatorio-usuario-conteudo').html(`<div class="alert alert-danger">${escapeHtmlUsuarios(erro.message || 'Erro ao carregar relatório.')}</div>`);
    }
}

if (typeof window !== 'undefined') {
    window.fecharDicaSegurancaUsuarios = fecharDicaSegurancaUsuarios;
    window.abrirRelatorioUsuario = abrirRelatorioUsuario;
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        escapeHtmlUsuarios,
        idUsuarioSeguro,
        renderBlocosPermissoesUsuario,
        renderLinhaUsuario,
        estadoPermissaoEmpresa,
        renderBlocoPermissoesEmpresa,
        opcoesPerfilUsuario,
        opcoesRoleUsuario,
        carregarPermissoesPorEmpresa,
        salvarPermissoesPorEmpresa,
        tratarAcaoUsuario
    };
}

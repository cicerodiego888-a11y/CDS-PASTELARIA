/**
 * PDV — cadastro de origens da venda (controle interno / cupom).
 */
(function (global) {
  'use strict';

  function apiBase() {
    if (typeof API_URL === 'string' && API_URL) return API_URL.replace(/\/$/, '');
    return '/api';
  }

  function headersJson() {
    if (global.CdsEmpresaContexto && typeof CdsEmpresaContexto.headersJson === 'function') {
      return CdsEmpresaContexto.headersJson();
    }
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${localStorage.getItem('token') || ''}`
    };
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function notificar(msg, tipo) {
    if (typeof showNotification === 'function') showNotification(msg, tipo || 'info');
  }

  async function carregarOrigens() {
    const resp = await fetch(`${apiBase()}/origens-venda`, { headers: headersJson() });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data.mensagem || data.error || 'Falha ao listar origens.');
    }
    return Array.isArray(data.origens) ? data.origens : [];
  }

  function renderLista(origens) {
    const linhas = (origens || []).map((o) => `
      <tr>
        <td><strong>${escapeHtml(o.codigo)}</strong></td>
        <td>${escapeHtml(o.nome)}</td>
        <td>
          <span class="badge ${o.ativo ? 'bg-success' : 'bg-secondary'}">
            ${o.ativo ? 'Ativo' : 'Inativo'}
          </span>
        </td>
        <td class="text-end">
          <button type="button" class="btn btn-sm btn-warning me-1" data-acao="editar" data-id="${Number(o.id)}">
            <i class="fas fa-edit"></i> Editar
          </button>
          ${o.ativo
            ? `<button type="button" class="btn btn-sm btn-outline-danger" data-acao="inativar" data-id="${Number(o.id)}">
                 Inativar
               </button>`
            : `<button type="button" class="btn btn-sm btn-outline-success" data-acao="ativar" data-id="${Number(o.id)}">
                 Ativar
               </button>`}
        </td>
      </tr>
    `).join('');

    $('#page-content').html(`
      <div class="card mt-3">
        <div class="card-header d-flex justify-content-between align-items-center flex-wrap gap-2">
          <div>
            <i class="fas fa-store"></i> Origens da venda
            <div class="small text-muted">Cadastro usado no cupom e na venda por valor. Não entra no XML fiscal.</div>
          </div>
          <button type="button" class="btn btn-primary btn-sm" id="btnNovaOrigemVenda">
            <i class="fas fa-plus"></i> Nova origem
          </button>
        </div>
        <div class="card-body">
          <div class="table-responsive">
            <table class="table table-striped table-hover align-middle mb-0">
              <thead>
                <tr>
                  <th style="width:90px">Código</th>
                  <th>Nome</th>
                  <th style="width:110px">Situação</th>
                  <th style="width:220px" class="text-end">Ações</th>
                </tr>
              </thead>
              <tbody id="origens-venda-tbody">
                ${linhas || '<tr><td colspan="4" class="text-muted">Nenhuma origem cadastrada.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      <div class="modal fade" id="modalOrigemVenda" tabindex="-1" aria-hidden="true">
        <div class="modal-dialog">
          <div class="modal-content">
            <div class="modal-header">
              <h5 class="modal-title" id="modalOrigemVendaTitulo">Nova origem</h5>
              <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Fechar"></button>
            </div>
            <div class="modal-body">
              <input type="hidden" id="origemVendaId">
              <div class="mb-3">
                <label class="form-label" for="origemVendaCodigo">Código numérico</label>
                <input type="text" class="form-control" id="origemVendaCodigo" maxlength="4" inputmode="numeric" placeholder="Ex.: 06">
              </div>
              <div class="mb-3">
                <label class="form-label" for="origemVendaNome">Nome</label>
                <input type="text" class="form-control" id="origemVendaNome" maxlength="80" placeholder="Ex.: MARKETPLACE X">
              </div>
              <div class="form-check">
                <input class="form-check-input" type="checkbox" id="origemVendaAtivo" checked>
                <label class="form-check-label" for="origemVendaAtivo">Ativo</label>
              </div>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Cancelar</button>
              <button type="button" class="btn btn-success" id="btnSalvarOrigemVenda">Salvar</button>
            </div>
          </div>
        </div>
      </div>
    `);

    $('#btnNovaOrigemVenda').on('click', () => abrirModal());
    $('#btnSalvarOrigemVenda').on('click', salvarOrigem);
    $('#origens-venda-tbody').on('click', 'button[data-acao]', async function onAcao() {
      const id = Number(this.getAttribute('data-id'));
      const acao = this.getAttribute('data-acao');
      const origem = (origens || []).find((o) => Number(o.id) === id);
      if (!origem) return;
      if (acao === 'editar') {
        abrirModal(origem);
        return;
      }
      try {
        if (acao === 'inativar') {
          await enviarPut(id, { nome: origem.nome, ativo: false });
          notificar('Origem inativada.', 'success');
        } else if (acao === 'ativar') {
          await enviarPut(id, { nome: origem.nome, ativo: true });
          notificar('Origem ativada.', 'success');
        }
        await loadOrigensVenda();
      } catch (err) {
        notificar(err.message || 'Falha ao atualizar origem.', 'danger');
      }
    });
  }

  function abrirModal(origem) {
    const editando = !!(origem && origem.id);
    $('#modalOrigemVendaTitulo').text(editando ? 'Editar origem' : 'Nova origem');
    $('#origemVendaId').val(editando ? origem.id : '');
    $('#origemVendaCodigo').val(editando ? origem.codigo : '').prop('disabled', editando);
    $('#origemVendaNome').val(editando ? origem.nome : '');
    $('#origemVendaAtivo').prop('checked', editando ? !!origem.ativo : true);
    const el = document.getElementById('modalOrigemVenda');
    if (global.bootstrap && bootstrap.Modal) {
      bootstrap.Modal.getOrCreateInstance(el).show();
    } else if (global.$) {
      $(el).modal('show');
    }
  }

  async function enviarPost(corpo) {
    const resp = await fetch(`${apiBase()}/origens-venda`, {
      method: 'POST',
      headers: headersJson(),
      body: JSON.stringify(corpo)
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.mensagem || data.error || 'Falha ao cadastrar.');
    return data.origem;
  }

  async function enviarPut(id, corpo) {
    const resp = await fetch(`${apiBase()}/origens-venda/${Number(id)}`, {
      method: 'PUT',
      headers: headersJson(),
      body: JSON.stringify(corpo)
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.mensagem || data.error || 'Falha ao atualizar.');
    return data.origem;
  }

  async function salvarOrigem() {
    const id = Number($('#origemVendaId').val() || 0);
    const codigo = String($('#origemVendaCodigo').val() || '').trim();
    const nome = String($('#origemVendaNome').val() || '').trim();
    const ativo = $('#origemVendaAtivo').is(':checked');
    if (!id && !codigo) {
      notificar('Informe o código numérico.', 'warning');
      return;
    }
    if (!nome) {
      notificar('Informe o nome da origem.', 'warning');
      return;
    }
    try {
      if (id) {
        await enviarPut(id, { nome, ativo });
        notificar('Origem atualizada.', 'success');
      } else {
        await enviarPost({ codigo, nome, ativo });
        notificar('Origem cadastrada.', 'success');
      }
      const el = document.getElementById('modalOrigemVenda');
      if (global.bootstrap && bootstrap.Modal) {
        const inst = bootstrap.Modal.getInstance(el);
        if (inst) inst.hide();
      } else if (global.$) {
        $(el).modal('hide');
      }
      await loadOrigensVenda();
    } catch (err) {
      notificar(err.message || 'Falha ao salvar origem.', 'danger');
    }
  }

  async function loadOrigensVenda() {
    try {
      const origens = await carregarOrigens();
      renderLista(origens);
    } catch (err) {
      $('#page-content').html(
        `<div class="alert alert-danger mt-3">${escapeHtml(err.message || 'Erro ao carregar origens.')}</div>`
      );
    }
  }

  global.loadOrigensVenda = loadOrigensVenda;
})(typeof window !== 'undefined' ? window : globalThis);

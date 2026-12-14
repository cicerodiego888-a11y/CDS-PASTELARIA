/**
 * CDS Centro de Configurações — shell UX RC3.2
 * Somente interface: não altera regras fiscais, APIs nem persistência.
 * Depende de funções existentes em configuracoes.js / fiscal.js.
 */
(function (global) {
  'use strict';

  const CATEGORIAS = Object.freeze([
    { id: 'empresa', icon: 'fa-building', label: 'Empresa', keywords: 'implantação tipo erp cfop csosn origem cest padrão fiscal empresa empresas cnpj configuração fiscal certificado digital' },
    { id: 'empresasCanalVenda', icon: 'fa-store', label: 'Empresas por Canal de Venda', keywords: 'canal de venda pdv empresa única matriz pedido expedição marketplace compra fácil' },
    { id: 'modulosLicenciados', icon: 'fa-puzzle-piece', label: 'Módulos Licenciados', keywords: 'pdv pedidos expedição faturamento entregas nfe nfce compra fácil marketplace crm invisibilidade' },
    { id: 'motores', icon: 'fa-brain', label: 'Motores Inteligentes', keywords: 'midp miip mib motor busca distribuição pagamentos ativar' },
    { id: 'equipamentos', icon: 'fa-cash-register', label: 'Equipamentos', keywords: 'tef pinpad equipamento' },
    { id: 'integracoes', icon: 'fa-plug', label: 'Integrações', keywords: 'pix tef pinpad automação bancária' },
    { id: 'licenciamentoCds', icon: 'fa-id-card', label: 'Licenciamento CDS', keywords: 'assinatura pix whatsapp renovação aviso dias mensagem qr code' },
    { id: 'seguranca', icon: 'fa-shield-alt', label: 'Segurança', keywords: 'confirmação fiscal tef manual certificado senha', fiscal: true },
    { id: 'bancoDados', icon: 'fa-database', label: 'Banco de Dados', keywords: 'rede ip porta cliente servidor local modo operação' },
    { id: 'performance', icon: 'fa-tachometer-alt', label: 'Performance', keywords: 'timeout retry sync performance' },
    { id: 'backup', icon: 'fa-hdd', label: 'Backup', keywords: 'backup restauração' },
    { id: 'implantacao', icon: 'fa-file-import', label: 'Implantação', keywords: 'importação inicial produtos xlsx migração implantação cliente base avançadas ferramentas' },
    { id: 'cozinhas', icon: 'fa-utensils', label: 'Cozinhas', keywords: 'cozinha roteamento kds unidade segmento ifood pedido online padrão gestão avançadas' },
    { id: 'diagnostico', icon: 'fa-stethoscope', label: 'Diagnóstico', keywords: 'central sync nsu scheduler logs debug sefaz saúde mib busca', fiscal: true }
  ]);

  let canaisVendaCache = [];
  let canalVendaEditandoId = null;

  function configPermiteFiscalUi() {
    if (typeof global.fiscalHabilitado === 'function' && global.fiscalHabilitado()) return true;
    try {
      const sel = document.querySelector('input[name="tipoImplantacao"]:checked');
      const tipo = String(sel && sel.value || (global.configuracaoAvancadaServidor && global.configuracaoAvancadaServidor.tipoImplantacao) || '').toUpperCase();
      return tipo === 'ERP_FISCAL' || tipo === 'ERP_MULTICAIXA';
    } catch (e) {
      return false;
    }
  }

  function categoriasVisiveis() {
    const fiscalOn = configPermiteFiscalUi();
    return CATEGORIAS.filter((c) => !c.fiscal || fiscalOn);
  }

  let estadoExecutivo = {
    empresa: '—',
    cnpj: '—',
    ambiente: null,
    certificado: null,
    central: null,
    contextoEmpresa: null,
    versao: '1.0.3',
    usuario: '—',
    ultimaAlteracao: '—'
  };

  function escapeHtml(value) {
    if (typeof global.escapeHtml === 'function') return global.escapeHtml(String(value ?? ''));
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function badge(texto, tone) {
    return `<span class="cds-cfg-badge cds-cfg-badge--${tone || 'neutral'}">${escapeHtml(texto)}</span>`;
  }

  function obterUsuarioNome() {
    try {
      const u = typeof global.obterUsuarioLogado === 'function' ? global.obterUsuarioLogado() : {};
      return u?.nome || u?.username || u?.usuario || '—';
    } catch {
      return '—';
    }
  }

  function toneAmbiente(code) {
    return Number(code) === 1 ? 'warn' : 'info';
  }

  function labelAmbiente(code) {
    return Number(code) === 1 ? 'Produção' : 'Homologação';
  }

  function renderKpi(id, label, value, detail, tone) {
    return `
      <div class="cds-cfg-kpi" data-exec-kpi="${escapeHtml(id)}">
        <div class="cds-cfg-kpi__head">
          <p class="cds-cfg-kpi__label">${escapeHtml(label)}</p>
          <span class="cds-cfg-dot" data-tone="${escapeHtml(tone || 'neutral')}"></span>
        </div>
        <p class="cds-cfg-kpi__value">${value}</p>
        <p class="cds-cfg-kpi__detail">${detail || ''}</p>
      </div>`;
  }

  function formatarCnpjExec(valor) {
    if (global.CdsEmpresaContexto && typeof global.CdsEmpresaContexto.formatarCnpj === 'function') {
      return global.CdsEmpresaContexto.formatarCnpj(valor);
    }
    return String(valor || '');
  }

  function renderKpiSefazContexto(ctx, tone) {
    if (!ctx || ctx.empresaId == null) {
      return renderKpi('sefaz', 'SEFAZ', badge('Empresa não selecionada', 'warn'),
        escapeHtml((ctx && ctx.mensagem) || 'Nenhuma matriz válida — selecione a empresa.'), 'warn');
    }
    const nome = ctx.razaoSocial || ctx.nomeFantasia || `Empresa #${ctx.empresaId}`;
    const ambTone = ctx.ambienteFiscal == null ? 'warn' : toneAmbiente(ctx.ambienteFiscal);
    const detalhe = `CNPJ: ${escapeHtml(formatarCnpjExec(ctx.cnpj) || '—')}${ctx.tipoEmpresa ? ` · ${escapeHtml(ctx.tipoEmpresa === 'MATRIZ' ? 'Matriz' : 'Filial')}` : ''}`;
    return renderKpi('sefaz', 'SEFAZ',
      `${escapeHtml(nome)}<br>${badge(ctx.ambienteLabel || '—', ambTone)}`,
      detalhe,
      ctx.ambienteFiscal == null ? 'warn' : tone);
  }

  function renderPainelExecutivo() {
    const e = estadoExecutivo;
    const amb = e.ambiente;
    const cert = e.certificado || {};
    const cen = e.central || {};
    const ctx = e.contextoEmpresa || null;
    const ambCode = amb != null ? Number(amb) : null;
    const certTone = cert.status === 'OK' ? 'ok' : (cert.status === 'A_VENCER' ? 'warn' : (cert.presente ? 'error' : 'neutral'));
    const certLabel = cert.status === 'OK' ? 'Válido' : (cert.status || (cert.presente ? 'Atenção' : 'Ausente'));
    const sefazOnline = cen.diagnostico?.ultimoErro ? 'warn' : 'ok';
    const syncLabel = cen.sincronizacao?.syncAutomaticaHabilitada ? 'Scheduler ativo' : 'Scheduler off';
    const fiscalUi = configPermiteFiscalUi();

    return `
      <div class="cds-cfg-exec" id="cdsCfgExecPanel" aria-label="Painel executivo da plataforma">
        ${renderKpi('empresa', 'Empresa', escapeHtml(e.empresa || '—'), `CNPJ ${escapeHtml(e.cnpj || '—')}`, e.cnpj && e.cnpj !== '—' ? 'ok' : 'warn')}
        ${fiscalUi ? `
        ${renderKpi('ambiente', 'Ambiente Fiscal', ambCode != null ? escapeHtml(labelAmbiente(ambCode)) : escapeHtml((ctx && ctx.ambienteLabel) || '—'), ctx && ctx.empresaId != null ? `Origem: configuração fiscal da empresa ${escapeHtml(String(ctx.empresaId))}` : 'Sem empresa resolvida', ambCode != null ? toneAmbiente(ambCode) : 'warn')}
        ${renderKpiSefazContexto(ctx, sefazOnline)}
        ${renderKpi('cert', 'Certificado Digital', badge(certLabel, certTone), cert.validade ? `Validade: ${escapeHtml(String(cert.validade).slice(0, 10))} · ${cert.diasRestantes != null ? cert.diasRestantes + ' dias' : ''}` : (cert.mensagem || 'Configure em Empresas'), certTone)}
        ${renderKpi('miip', 'MIIP', badge(cen.diagnostico?.versaoMiip || 'RC1', 'info'), 'Health via pipeline Central', 'ok')}
        ${renderKpi('plataforma', 'Motor SEFAZ', badge('RC1.1', 'prep'), 'Registry · Resolver · SoapTransport', 'ok')}
        ${renderKpi('central', 'Central Inteligente', badge(syncLabel, cen.sincronizacao?.syncAutomaticaHabilitada ? 'ok' : 'neutral'), cen.diagnostico?.ultimaSincronizacao ? `Última sync: ${escapeHtml(String(cen.diagnostico.ultimaSincronizacao).slice(0, 19).replace('T', ' '))}` : 'Consome config fiscal oficial', 'ok')}
        ` : ''}
        ${renderKpi('servicos', 'Serviços', badge('Operacional', 'ok'), fiscalUi ? 'Parser · Motor Fiscal · Financeiro · Equipamentos' : 'Financeiro · Equipamentos · Comercial', 'ok')}
      </div>`;
  }

  function renderNav(ativa) {
    const cats = categoriasVisiveis();
    const ativaOk = cats.some((c) => c.id === ativa) ? ativa : (cats[0] && cats[0].id);
    return cats.map((c) => `
      <button type="button" class="cds-cfg-nav__item${c.id === ativaOk ? ' is-active' : ''}"
        data-cfg-nav="${c.id}" data-cfg-keywords="${escapeHtml(c.keywords)} ${escapeHtml(c.label)}">
        <i class="fas ${c.icon}"></i><span>${escapeHtml(c.label)}</span>
      </button>`).join('');
  }

  function card(title, body, search, extraClass) {
    return `
      <div class="cds-cfg-card${extraClass ? ' ' + extraClass : ''}" data-cfg-search="${escapeHtml(search || title)}">
        <div class="cds-cfg-card__title">${title}</div>
        ${body}
      </div>`;
  }

  function renderPanes(config) {
    const tipo = String(config.tipoImplantacao || 'ERP_SEM_FISCAL').toUpperCase();
    const modo = String(config.modoOperacao || 'LOCAL').toUpperCase();
    const modoConfirmacaoFiscal = String(config.modo_confirmacao_fiscal || 'TEF').toUpperCase();
    const ipServidor = config.ipServidor || '';
    const porta = Number(config.porta) > 0 ? Number(config.porta) : 3001;
    const clienteServidorDisponivel = tipo === 'ERP_MULTICAIXA';
    const vendasEntregaOn = config.habilitar_vendas_entrega === true
      || (config.recursos && config.recursos.vendasEntrega === true);
    const faturamentoOn = (config.recursos && (config.recursos.expedicao === true || config.recursos.faturamento === true))
      || config.habilitar_expedicao === true
      || config.habilitar_faturamento === true;
    const midpOn = config.ativar_midp === true;
    const rec = config.recursos || {};
    const pdvOn = rec.pdv !== false && config.modulo_pdv !== false;
    const pedidosOn = rec.pedidos === true || (config.modulo_pedidos === true) || (config.modulo_pedidos == null && faturamentoOn);
    // Histórico acompanha PDV quando a flag ainda não foi definida.
    const historicoOn = rec.historicoVendas === true
      || config.modulo_historico_vendas === true
      || (rec.historicoVendas == null && config.modulo_historico_vendas == null && pdvOn);
    const nfeOn = rec.nfe === true || config.modulo_nfe === true;
    const nfceOn = rec.nfce === true || config.modulo_nfce === true;
    const compraFacilOn = config.modulo_compra_facil === true || rec.compraFacil === true;
    const marketplaceOn = config.modulo_marketplace === true || rec.marketplace === true;
    const crmOn = config.modulo_crm === true || rec.crm === true;
    const catalogoLicenciavel = Array.isArray(config.modulos_catalogo)
      ? config.modulos_catalogo
      : [];
    const idsJaRepresentados = new Set([
      'modulo_pdv',
      'modulo_historico_vendas',
      'modulo_pedidos',
      'habilitar_faturamento',
      'habilitar_expedicao',
      'habilitar_vendas_entrega',
      'modulo_nfe',
      'modulo_nfce',
      'modulo_compra_facil',
      'modulo_marketplace',
      'modulo_crm'
    ]);
    const licDias = Number(config.licenca_dias_aviso || 3);
    const licPix = config.licenca_chave_pix || '';
    const licWa = config.licenca_whatsapp_url || '';
    const licMsg = config.licenca_mensagem_renovacao
      || 'Sua assinatura do CDS Sistemas expira em {dias} dias.';
    const licPlano = config.licenca_plano || '';
    const fiscalUi = configPermiteFiscalUi();

    const modoOperacionalGlobal = String(config.modo_operacional_global || 'EMPRESA_SIMPLES').toUpperCase();
    const empresaOperacionalId = config.empresa_operacional_id != null ? Number(config.empresa_operacional_id) : '';
    const pdvModeloEmpresa = String(config.pdv_modelo_empresa || 'MULTIPLAS').toUpperCase() === 'UNICA'
      ? 'UNICA'
      : 'MULTIPLAS';
    const pdvEmpresaId = config.pdv_empresa_id != null ? Number(config.pdv_empresa_id) : '';

    return `
      <div class="cds-cfg-pane is-active" data-cfg-pane="empresa">
        <h2 class="cds-cfg-pane__title">Empresa</h2>
        <p class="cds-cfg-pane__sub">Tipo de implantação e padrões contábeis.${fiscalUi ? ' Cadastro fiscal oficial fica em Empresas → Configuração Fiscal.' : ''}</p>
        ${card('<i class="fas fa-sitemap"></i> Modo Operacional da Instalação', `
          <p class="cds-cfg-hint mb-3">Define como todos os módulos organizam o contexto empresarial. A alteração exige confirmação explícita ao salvar.</p>
          <div class="form-check mb-2" data-cfg-search="empresa simples única cnpj">
            <input class="form-check-input" type="radio" name="modoOperacionalGlobal" id="modoEmpresaSimples" value="EMPRESA_SIMPLES" ${modoOperacionalGlobal === 'EMPRESA_SIMPLES' ? 'checked' : ''}>
            <label class="form-check-label" for="modoEmpresaSimples"><strong>Empresa Simples</strong></label>
            <div class="small text-muted ms-4">Opera com uma única empresa operacional.</div>
          </div>
          <div class="form-check mb-3" data-cfg-search="multiempresa múltiplas empresas cnpj">
            <input class="form-check-input" type="radio" name="modoOperacionalGlobal" id="modoMultiempresa" value="MULTIEMPRESA" ${modoOperacionalGlobal === 'MULTIEMPRESA' ? 'checked' : ''}>
            <label class="form-check-label" for="modoMultiempresa"><strong>Multiempresa</strong></label>
            <div class="small text-muted ms-4">Permite operar várias empresas/CNPJs utilizando o contexto da empresa selecionada.</div>
          </div>
          <div id="cfgEmpresaOperacionalWrap" class="row g-2 ${modoOperacionalGlobal === 'EMPRESA_SIMPLES' ? '' : 'd-none'}">
            <div class="col-md-8" data-cfg-search="empresa operacional id cnpj">
              <label for="cfgEmpresaOperacionalId" class="cds-cfg-label">Empresa operacional</label>
              <select class="form-select form-select-sm" id="cfgEmpresaOperacionalId"
                data-empresa-salva="${empresaOperacionalId ? escapeHtml(String(empresaOperacionalId)) : ''}"
                data-qtd-empresas="0">
                ${empresaOperacionalId
                  ? `<option value="${escapeHtml(String(empresaOperacionalId))}" selected>Empresa #${escapeHtml(String(empresaOperacionalId))}</option>`
                  : '<option value="">Selecione a empresa operacional</option>'}
              </select>
              <div class="form-text">Obrigatório quando houver mais de uma empresa ativa. Empresa Simples opera com um único CNPJ.</div>
            </div>
          </div>
          <input type="hidden" id="cfgModoOperacionalAnterior" value="${escapeHtml(modoOperacionalGlobal)}">
        `, 'modo operacional global empresa simples multiempresa')}
        ${card('<i class="fas fa-layer-group"></i> Tipo de Implantação', `
          <div class="form-check mb-2" data-cfg-search="erp sem fiscal">
            <input class="form-check-input" type="radio" name="tipoImplantacao" id="tipoSemFiscal" value="ERP_SEM_FISCAL" ${tipo === 'ERP_SEM_FISCAL' ? 'checked' : ''}>
            <label class="form-check-label" for="tipoSemFiscal">ERP Sem Fiscal</label>
          </div>
          <div class="form-check mb-2" data-cfg-search="erp fiscal">
            <input class="form-check-input" type="radio" name="tipoImplantacao" id="tipoFiscal" value="ERP_FISCAL" ${tipo === 'ERP_FISCAL' ? 'checked' : ''}>
            <label class="form-check-label" for="tipoFiscal">ERP Fiscal</label>
          </div>
          <div class="form-check" data-cfg-search="multi-caixa multicaixa">
            <input class="form-check-input" type="radio" name="tipoImplantacao" id="tipoMulticaixa" value="ERP_MULTICAIXA" ${tipo === 'ERP_MULTICAIXA' ? 'checked' : ''}>
            <label class="form-check-label" for="tipoMulticaixa">ERP Multi-Caixa</label>
          </div>
        `, 'implantação tipo erp')}
        ${card('<i class="fas fa-city"></i> EMPRESAS', `
          <p class="cds-cfg-hint mb-2">Gestão MULTIEMPRESA: dados gerais, configuração fiscal e certificado por CNPJ.</p>
          <button type="button" class="btn btn-primary btn-sm" id="btnAbrirGestaoEmpresas">Empresas</button>
        `, 'empresas multiempresa cnpj fiscal')}
        ${fiscalUi ? `<div class="cds-cfg-note">Razão social, CNPJ, IE, configuração fiscal e certificado por empresa ficam em <strong>Empresas</strong>.</div>
        <div id="secaoPadraoFiscalEmpresa">
          ${card('<i class="fas fa-file-invoice"></i> Padrão Fiscal da Empresa', `
            <p class="cds-cfg-hint mb-3">Valores padrão para novos produtos. Não altera produtos já cadastrados.</p>
            <div class="row g-3">
              <div class="col-md-3" data-cfg-search="cfop">
                <label for="padraoCfop" class="cds-cfg-label">CFOP</label>
                <input type="text" class="form-control" id="padraoCfop" value="${escapeHtml(config.cfop_padrao || '')}" placeholder="Ex.: 5405">
              </div>
              <div class="col-md-3" data-cfg-search="csosn">
                <label for="padraoCsosn" class="cds-cfg-label">CSOSN</label>
                <input type="text" class="form-control" id="padraoCsosn" value="${escapeHtml(config.csosn_padrao || '')}" placeholder="Ex.: 500">
              </div>
              <div class="col-md-3" data-cfg-search="origem">
                <label for="padraoOrigem" class="cds-cfg-label">Origem</label>
                <input type="text" class="form-control" id="padraoOrigem" value="${escapeHtml(config.origem_padrao || '')}" placeholder="Ex.: 0">
              </div>
              <div class="col-md-3" data-cfg-search="cest">
                <label for="padraoCest" class="cds-cfg-label">CEST</label>
                <input type="text" class="form-control" id="padraoCest" value="${escapeHtml(config.cest_padrao || '')}" placeholder="Ex.: 0300100">
              </div>
            </div>
            <div class="cds-cfg-actions">
              <button type="button" class="btn btn-success btn-sm" onclick="salvarPadraoFiscalEmpresa()">
                <i class="fas fa-save"></i> Salvar padrão
              </button>
            </div>
          `, 'cfop csosn origem cest padrão fiscal')}
          ${card('<i class="fas fa-gift"></i> Entrada por Bonificação', `
            <p class="cds-cfg-hint mb-3">Parâmetros aplicados a itens bonificados (CFOP 5910/5949 ou tipo Bonificação).</p>
            <div class="row g-3">
              <div class="col-md-2" data-cfg-search="bonificação cfop">
                <label for="bonifCfopPadrao" class="cds-cfg-label">CFOP padrão</label>
                <input type="text" class="form-control" id="bonifCfopPadrao" maxlength="4"
                  value="${escapeHtml(config.entrada_bonificacao_cfop_padrao || '5910')}" placeholder="5910">
              </div>
              <div class="col-md-2" data-cfg-search="bonificação csosn cst">
                <label for="bonifCsosnPadrao" class="cds-cfg-label">CSOSN/CST padrão</label>
                <input type="text" class="form-control" id="bonifCsosnPadrao"
                  value="${escapeHtml(config.entrada_bonificacao_csosn_padrao || '')}" placeholder="Ex.: 400">
              </div>
              <div class="col-md-4" data-cfg-search="bonificação natureza operação">
                <label for="bonifNatureza" class="cds-cfg-label">Natureza da operação</label>
                <input type="text" class="form-control" id="bonifNatureza"
                  value="${escapeHtml(config.entrada_bonificacao_natureza || 'Bonificação recebida')}"
                  placeholder="Bonificação recebida">
              </div>
              <div class="col-md-2" data-cfg-search="bonificação estoque">
                <div class="form-check mt-4">
                  <input class="form-check-input" type="checkbox" id="bonifGerarEstoque"
                    ${config.entrada_bonificacao_gerar_estoque !== false ? 'checked' : ''}>
                  <label class="form-check-label" for="bonifGerarEstoque">Gerar estoque</label>
                </div>
              </div>
              <div class="col-md-2" data-cfg-search="bonificação custo">
                <div class="form-check mt-4">
                  <input class="form-check-input" type="checkbox" id="bonifAtualizarCusto"
                    ${config.entrada_bonificacao_atualizar_custo === true ? 'checked' : ''}>
                  <label class="form-check-label" for="bonifAtualizarCusto">Atualizar custo</label>
                </div>
              </div>
            </div>
            <div class="cds-cfg-actions">
              <button type="button" class="btn btn-success btn-sm" onclick="salvarPadraoFiscalEmpresa()">
                <i class="fas fa-save"></i> Salvar padrão
              </button>
            </div>
          `, 'bonificação brinde entrada estoque custo cfop')}
        </div>` : ''}
      </div>

      ${fiscalUi ? `
      <div class="cds-cfg-pane" data-cfg-pane="plataformaFiscalRuntime" style="display:none" aria-hidden="true">
        <h2 class="cds-cfg-pane__title">Runtime Fiscal</h2>
        <p class="cds-cfg-pane__sub">Visão somente leitura da plataforma (Registry, Resolver, Transport).</p>
        <div class="row g-3">
          <div class="col-md-6">${card('Registry', `<div class="cds-cfg-kpi__value">Ativo</div><p class="cds-cfg-hint mb-0">Catálogo de endpoints SEFAZ por modelo/operação/ambiente.</p>`, 'registry')}</div>
          <div class="col-md-6">${card('UrlResolver', `<div class="cds-cfg-kpi__value">Ativo</div><p class="cds-cfg-hint mb-0">Resolve URL a partir do contexto (recebe ambiente por parâmetro).</p>`, 'resolver')}</div>
          <div class="col-md-6">${card('SoapTransport', `<div class="cds-cfg-kpi__value">Ativo</div><p class="cds-cfg-hint mb-0">Transporte SOAP oficial. Sem edição nesta tela.</p>`, 'soap transport')}</div>
          <div class="col-md-6">${card('Enablement / Health', `${badge('RC1.1', 'prep')} ${badge('Somente leitura', 'neutral')}<p class="cds-cfg-hint mt-2 mb-0">Fallback e Confidence Score são internos da plataforma — não editáveis.</p>`, 'fallback confidence enablement health')}</div>
        </div>
        <div class="cds-cfg-note">Ambiente SEFAZ utilizado pelo motor: o mesmo da configuração fiscal da empresa (getFiscalConfig interno).</div>
      </div>

      <div class="cds-cfg-pane" data-cfg-pane="diagnostico">
        <h2 class="cds-cfg-pane__title">Diagnóstico</h2>
        <p class="cds-cfg-pane__sub">Central Inteligente e saúde da plataforma (somente leitura operacional).</p>
        <div class="mt-3" id="cdsCfgSecaoManifestacao">
          <div class="cds-cfg-card cds-cfg-card--manifestacao" id="cdsCfgCardManifestacao"
               data-cfg-search="manifestação destinatário ciência 210210 automática manual confirmação">
            <div class="cds-cfg-card__title"><i class="fas fa-file-signature"></i> Manifestação do Destinatário</div>
            <p class="cds-cfg-hint mb-3">
              Define como a Central Inteligente enviará o evento Ciência da Emissão (210210) durante o ciclo DF-e.
              Esta configuração afeta apenas futuras sincronizações.
            </p>
            <p class="cds-cfg-label mb-2">Modo da Manifestação</p>
            <div class="form-check mb-2" data-cfg-search="manifestação manual">
              <input class="form-check-input" type="radio" name="cdsPoliticaManifestacao" id="cdsManifManual" value="MANUAL">
              <label class="form-check-label" for="cdsManifManual">Manual</label>
            </div>
            <div class="form-check mb-2" data-cfg-search="manifestação automática ciência">
              <input class="form-check-input" type="radio" name="cdsPoliticaManifestacao" id="cdsManifAuto" value="AUTOMATICA_CIENCIA">
              <label class="form-check-label" for="cdsManifAuto">Automática (Ciência da Emissão)</label>
            </div>
            <div class="form-check mb-3" data-cfg-search="manifestação confirmação operador">
              <input class="form-check-input" type="radio" name="cdsPoliticaManifestacao" id="cdsManifConfirmar" value="CONFIRMAR_OPERADOR">
              <label class="form-check-label" for="cdsManifConfirmar">Solicitar confirmação do operador</label>
            </div>
            <div class="cds-cfg-note mb-3">
              Persistência oficial: <code>central_entradas_config</code> → <code>manifestacao_destinatario_politica</code>
              · API <code>PUT /api/central-entradas/configuracao</code>
            </div>
            <div class="cds-cfg-actions">
              <button type="button" class="btn btn-success btn-sm" id="btnSalvarPoliticaManifestacao">
                <i class="fas fa-save"></i> Salvar política
              </button>
              <span id="cdsManifSaveFeedback" class="cds-cfg-hint ms-2"></span>
            </div>
          </div>
        </div>
        <div class="cds-cfg-note">
          Ambiente, UF e certificado: origem em <strong>Empresas → Configuração Fiscal</strong>.
        </div>
        <div class="row g-3" id="cdsCfgCentralReadonly">
          <div class="col-md-6">${card('Ambiente (somente leitura)', `<div id="cdsCfgCentralAmbiente">—</div>`, 'ambiente produção homologação')}</div>
          <div class="col-md-6">${card('UF emitente (somente leitura)', `<div id="cdsCfgCentralUf">—</div>`, 'uf')}</div>
          <div class="col-md-6">${card('Certificado (visão)', `<div id="cdsCfgCentralCert">—</div>`, 'certificado')}</div>
          <div class="col-md-6">${card('Sincronização / Scheduler', `<div id="cdsCfgCentralSync">—</div>`, 'scheduler sync nsu timeout')}</div>
        </div>
        <div class="cds-cfg-actions">
          <button type="button" class="btn btn-primary btn-sm" id="btnAbrirConfigFiscalOficial">
            <i class="fas fa-building"></i> Abrir Empresas
          </button>
          <button type="button" class="btn btn-outline-secondary btn-sm" onclick="typeof loadPage==='function'&&loadPage('central-entradas')">
            <i class="fas fa-inbox"></i> Abrir Central Inteligente
          </button>
        </div>

        <hr class="my-4">
        <h3 class="h6 mb-2"><i class="fas fa-search me-1"></i> Motor Cognitivo de Busca (MIB)</h3>
        <p class="cds-cfg-hint mb-3">MIB-RC2.0 — aprendizado, fuzzy, sinônimos, ranking adaptativo e SearchAI.</p>
        <ul class="nav nav-tabs mb-3" id="mibDiagTabs" role="tablist">
          <li class="nav-item"><button class="nav-link active" data-mib-tab="basico" type="button">Geral</button></li>
          <li class="nav-item"><button class="nav-link" data-mib-tab="avancado" type="button">MIB Avançado</button></li>
          <li class="nav-item"><button class="nav-link" data-mib-tab="cognitivo" type="button">Cognitivo RC2</button></li>
        </ul>
        <div id="mibPaneBasico">
          <div class="row g-3" id="cdsCfgMibDiag">
            <div class="col-md-3">${card('Status', `<div class="cds-cfg-kpi__value" id="mibDiagStatus">—</div>`, 'mib health')}</div>
            <div class="col-md-3">${card('Tempo médio', `<div class="cds-cfg-kpi__value" id="mibDiagTempoMedio">—</div>`, 'mib tempo')}</div>
            <div class="col-md-3">${card('Cache Hit / Miss', `<div class="cds-cfg-kpi__value" id="mibDiagCache">—</div>`, 'mib cache')}</div>
            <div class="col-md-3">${card('Produtos em RAM', `<div class="cds-cfg-kpi__value" id="mibDiagProdutos">—</div>`, 'mib catalogo')}</div>
            <div class="col-md-3">${card('HotCache hits', `<div class="cds-cfg-kpi__value" id="mibDiagHot">—</div>`, 'mib hotcache')}</div>
            <div class="col-md-3">${card('Consultas / min', `<div class="cds-cfg-kpi__value" id="mibDiagCpm">—</div>`, 'mib consultas')}</div>
            <div class="col-md-3">${card('RAM (heap)', `<div class="cds-cfg-kpi__value" id="mibDiagRam">—</div>`, 'mib ram')}</div>
            <div class="col-md-3">${card('Versão catálogo', `<div class="cds-cfg-kpi__value" id="mibDiagVersao">—</div>`, 'mib versao')}</div>
          </div>
        </div>
        <div id="mibPaneAvancado" class="d-none">
          <div class="row g-3">
            <div class="col-md-3">${card('Tempo construção', `<div class="cds-cfg-kpi__value" id="mibAdvBuild">—</div>`, 'mib build')}</div>
            <div class="col-md-3">${card('Tempo médio SQL', `<div class="cds-cfg-kpi__value" id="mibAdvSql">—</div>`, 'mib sql')}</div>
            <div class="col-md-3">${card('Tempo médio Cache', `<div class="cds-cfg-kpi__value" id="mibAdvCacheMs">—</div>`, 'mib cache ms')}</div>
            <div class="col-md-3">${card('Swaps', `<div class="cds-cfg-kpi__value" id="mibAdvSwaps">—</div>`, 'mib swap')}</div>
            <div class="col-md-3">${card('Atualizações', `<div class="cds-cfg-kpi__value" id="mibAdvUpdates">—</div>`, 'mib updates')}</div>
            <div class="col-md-3">${card('HotCache size', `<div class="cds-cfg-kpi__value" id="mibAdvHotSize">—</div>`, 'mib hot size')}</div>
            <div class="col-md-3">${card('Estado Engine', `<div class="cds-cfg-kpi__value" id="mibAdvEstado">—</div>`, 'mib estado')}</div>
            <div class="col-md-3">${card('Last Swap', `<div class="cds-cfg-kpi__value small" id="mibAdvLastSwap">—</div>`, 'mib last swap')}</div>
          </div>
          <div class="mt-3" id="mibConfigForm">
            <h4 class="h6">Configurações</h4>
            <div class="row g-2">
              <div class="col-md-3"><label class="form-label small">Refresh (ms)</label><input type="number" class="form-control form-control-sm" id="mibCfgRefresh" min="50"></div>
              <div class="col-md-3"><label class="form-label small">Limite Cache</label><input type="number" class="form-control form-control-sm" id="mibCfgCache" min="50"></div>
              <div class="col-md-3"><label class="form-label small">Limite RAM (MB)</label><input type="number" class="form-control form-control-sm" id="mibCfgRam" min="128"></div>
              <div class="col-md-3"><label class="form-label small">HotCache</label><input type="number" class="form-control form-control-sm" id="mibCfgHot" min="10"></div>
            </div>
            <div class="form-check form-check-inline mt-2"><input class="form-check-input" type="checkbox" id="mibCfgAuto"><label class="form-check-label small" for="mibCfgAuto">Atualização automática</label></div>
            <div class="form-check form-check-inline mt-2"><input class="form-check-input" type="checkbox" id="mibCfgStats"><label class="form-check-label small" for="mibCfgStats">Estatísticas</label></div>
            <div class="form-check form-check-inline mt-2"><input class="form-check-input" type="checkbox" id="mibCfgBench"><label class="form-check-label small" for="mibCfgBench">Benchmark</label></div>
            <div class="form-check form-check-inline mt-2"><input class="form-check-input" type="checkbox" id="mibCfgDev"><label class="form-check-label small" for="mibCfgDev">Modo desenvolvimento</label></div>
            <button type="button" class="btn btn-sm btn-primary ms-2" id="btnMibSalvarConfig">Salvar config</button>
          </div>
          <pre class="small bg-light border rounded p-2 mt-2" id="mibHistBench" style="max-height:160px;overflow:auto">Histórico benchmark…</pre>
        </div>
        <div id="mibPaneCognitivo" class="d-none">
          <h4 class="h6">Motor Cognitivo</h4>
          <div class="form-check form-check-inline mt-1"><input class="form-check-input" type="checkbox" id="mibCfgAprendizado"><label class="form-check-label small" for="mibCfgAprendizado">Ativar Aprendizado</label></div>
          <div class="form-check form-check-inline mt-1"><input class="form-check-input" type="checkbox" id="mibCfgFuzzy"><label class="form-check-label small" for="mibCfgFuzzy">Ativar Fuzzy</label></div>
          <div class="form-check form-check-inline mt-1"><input class="form-check-input" type="checkbox" id="mibCfgSinonimos"><label class="form-check-label small" for="mibCfgSinonimos">Ativar Sinônimos</label></div>
          <div class="form-check form-check-inline mt-1"><input class="form-check-input" type="checkbox" id="mibCfgAutoCorr"><label class="form-check-label small" for="mibCfgAutoCorr">Ativar Auto Correção</label></div>
          <div class="row g-2 mt-2">
            <div class="col-md-3"><label class="form-label small">Sensibilidade Levenshtein</label><input type="number" class="form-control form-control-sm" id="mibCfgLevenshtein" min="1" max="5"></div>
            <div class="col-md-3"><label class="form-label small">Limite Histórico</label><input type="number" class="form-control form-control-sm" id="mibCfgHist" min="100"></div>
            <div class="col-md-3"><label class="form-label small">Retenção (dias)</label><input type="number" class="form-control form-control-sm" id="mibCfgRetencao" min="7"></div>
            <div class="col-md-3"><label class="form-label small">Limite Preferência</label><input type="number" class="form-control form-control-sm" id="mibCfgPref" min="2" max="20"></div>
          </div>
          <div class="cds-cfg-actions mt-3">
            <button type="button" class="btn btn-sm btn-primary" id="btnMibSalvarCognitivo">Salvar cognitivo</button>
            <button type="button" class="btn btn-sm btn-outline-secondary" id="btnMibRetrain">Retrain</button>
            <button type="button" class="btn btn-sm btn-outline-danger" id="btnMibResetLearn">Reset Aprendizado</button>
            <button type="button" class="btn btn-sm btn-outline-primary" onclick="typeof loadPage==='function'&&loadPage('mib-analytics')"><i class="fas fa-chart-bar"></i> MIB Analytics</button>
          </div>
        </div>
        <div class="cds-cfg-actions mt-2">
          <button type="button" class="btn btn-outline-primary btn-sm" id="btnMibAtualizarDiag"><i class="fas fa-sync"></i> Atualizar</button>
          <button type="button" class="btn btn-outline-secondary btn-sm" id="btnMibBenchmark"><i class="fas fa-tachometer-alt"></i> Benchmark</button>
          <button type="button" class="btn btn-outline-secondary btn-sm" id="btnMibRefresh"><i class="fas fa-bolt"></i> Refresh</button>
          <button type="button" class="btn btn-outline-secondary btn-sm" id="btnMibRecarregarCat"><i class="fas fa-database"></i> Rebuild</button>
          <button type="button" class="btn btn-outline-secondary btn-sm" id="btnMibHotRebuild"><i class="fas fa-fire"></i> HotCache</button>
        </div>
        <pre class="small bg-light border rounded p-2 mt-2 d-none" id="mibBenchmarkOut" style="max-height:220px;overflow:auto"></pre>
      </div>
      ` : ''}

      <div class="cds-cfg-pane" data-cfg-pane="equipamentos">
        <h2 class="cds-cfg-pane__title">Equipamentos</h2>
        <p class="cds-cfg-pane__sub">Atalhos para módulos de equipamentos (sem alterar regras).</p>
        ${card('<i class="fas fa-credit-card"></i> TEF e PinPad', `
          <p class="cds-cfg-hint">Configuração de adquirentes, APIs e PinPads.</p>
          <button type="button" class="btn btn-primary btn-sm" id="btnConfiguracaoTEF">
            <i class="fas fa-credit-card"></i> Abrir configuração TEF
          </button>
        `, 'tef pinpad equipamento')}
      </div>

      <div class="cds-cfg-pane" data-cfg-pane="integracoes">
        <h2 class="cds-cfg-pane__title">Integrações</h2>
        <p class="cds-cfg-pane__sub">Pix automático e TEF.</p>
        ${card('<i class="fas fa-qrcode"></i> Pix Automático', `
          <div class="form-check form-switch mb-3" data-cfg-search="pix automático">
            <input class="form-check-input" type="checkbox" id="togglePixAutomatico" onchange="alterarPixAutomatico()">
            <label class="form-check-label fw-bold" for="togglePixAutomatico">Ativar automação bancária Pix</label>
          </div>
          <p class="cds-cfg-hint">Quando ativado, o sistema gera QR Code Pix automático e confirma o pagamento.</p>
          <div id="containerBotaoPixAutomatico" style="display:none;">
            <button type="button" class="btn btn-success btn-sm" onclick="abrirModalPixAutomatico()">
              <i class="fas fa-qrcode"></i> Configurar Pix Automático
            </button>
          </div>
        `, 'pix')}
        ${card('<i class="fas fa-credit-card"></i> TEF', `
          <button type="button" class="btn btn-outline-primary btn-sm" id="btnConfiguracaoTEFIntegracoes">
            <i class="fas fa-credit-card"></i> Abrir TEF
          </button>
        `, 'tef')}
      </div>

      ${fiscalUi ? `
      <div class="cds-cfg-pane" data-cfg-pane="seguranca">
        <h2 class="cds-cfg-pane__title">Segurança</h2>
        <p class="cds-cfg-pane__sub">Confirmação fiscal no PDV. Certificado digital em Empresas.</p>
        ${card('Confirmação Fiscal', `
          <p class="cds-cfg-hint mb-2">Define como o PDV confirma o recebimento fiscal antes da NFC-e.</p>
          <div class="form-check" data-cfg-search="confirmação tef">
            <input class="form-check-input" type="radio" name="modoConfirmacaoFiscal" id="confirmacaoFiscalTef" value="TEF" ${modoConfirmacaoFiscal === 'TEF' ? 'checked' : ''}>
            <label class="form-check-label" for="confirmacaoFiscalTef">TEF</label>
          </div>
          <div class="form-check" data-cfg-search="confirmação manual">
            <input class="form-check-input" type="radio" name="modoConfirmacaoFiscal" id="confirmacaoFiscalManual" value="MANUAL" ${modoConfirmacaoFiscal === 'MANUAL' ? 'checked' : ''}>
            <label class="form-check-label" for="confirmacaoFiscalManual">Manual</label>
          </div>
        `, 'confirmação fiscal segurança')}
        <div class="cds-cfg-note">Certificado A1 e senha: edite em <strong>Empresas → Certificado Digital</strong>.</div>
      </div>
      ` : ''}

      <div class="cds-cfg-pane" data-cfg-pane="performance">
        <h2 class="cds-cfg-pane__title">Performance</h2>
        <p class="cds-cfg-pane__sub">Visão dos timeouts operacionais (editáveis na Central Inteligente).</p>
        <div id="cdsCfgPerformanceCards">
          ${card('Timeouts / Retries', `<div id="cdsCfgPerfTimeouts" class="text-muted">Carregando…</div>`, 'timeout retry performance')}
        </div>
        <div class="cds-cfg-actions">
          <button type="button" class="btn btn-outline-secondary btn-sm" onclick="typeof loadPage==='function'&&loadPage('central-entradas')">
            Ajustar na Central Inteligente
          </button>
        </div>
      </div>

      <div class="cds-cfg-pane" data-cfg-pane="backup">
        <h2 class="cds-cfg-pane__title">Backup</h2>
        <p class="cds-cfg-pane__sub">Rotinas de backup e manutenção da base (Super Usuário).</p>
        ${card('<i class="fas fa-database"></i> Backup e Manutenção', `
          <div class="d-flex flex-wrap gap-2 mb-2">
            <button type="button" id="btnBackupManual" class="btn btn-success btn-sm">
              <i class="fas fa-database"></i> Backup Manual DB
            </button>
            <button type="button" id="btnEscolherPasta" class="btn btn-info btn-sm" onclick="escolherPastaBackup()">
              <i class="fas fa-folder-open"></i> Escolher Pasta
            </button>
            <button type="button" class="btn btn-warning btn-sm" onclick="limparCache()">
              <i class="fas fa-trash"></i> Limpar Cache
            </button>
          </div>
          <div id="pastaAtual" class="cds-cfg-hint"></div>
          <div id="resultadoBackup" class="mt-2"></div>
        `, 'backup restauração pasta')}
      </div>

      <div class="cds-cfg-pane" data-cfg-pane="implantacao">
        <h2 class="cds-cfg-pane__title">Implantação</h2>
        <p class="cds-cfg-pane__sub">Ferramentas avançadas de implantação inicial do cliente (Super Usuário).</p>
        ${card('<i class="fas fa-file-excel text-success"></i> Importação Inicial de Produtos', `
          <p class="cds-cfg-hint mb-3">Importe produtos e registre o estoque inicial informado no arquivo XLSX.</p>
          <button type="button" class="btn btn-success btn-sm" id="btnAbrirImportacaoInicialProdutos"
            onclick="typeof loadPage==='function'&&loadPage('importacao-inicial-produtos')">
            <i class="fas fa-file-excel"></i> Abrir Importação Inicial de Produtos
          </button>
        `, 'importação inicial produtos xlsx implantação')}
        ${card('<i class="fas fa-database"></i> Próximas ferramentas', `
          <p class="cds-cfg-hint mb-2 text-muted">Em breve (não disponíveis nesta versão):</p>
          <ul class="cds-cfg-hint mb-0 text-muted">
            <li>Migração de Banco Antigo</li>
            <li>Importação de CSV</li>
            <li>Importação de XML</li>
          </ul>
        `, 'migração banco antigo csv xml futuro')}
      </div>

      <div class="cds-cfg-pane" data-cfg-pane="cozinhas">
        <h2 class="cds-cfg-pane__title">Cozinhas</h2>
        <p class="cds-cfg-pane__sub">Configurações avançadas de unidades e roteamento de pedidos entre cozinhas.</p>
        ${card('<i class="fas fa-route text-primary"></i> Gestão de Roteamento de Cozinhas', `
          <p class="cds-cfg-hint mb-3">
            Escolha o modo <strong>Cozinha padrão</strong> ou <strong>Cozinha por segmento</strong>
            (loja, iFood, pedido online) e associe as unidades ativas da empresa.
          </p>
          <button type="button" class="btn btn-primary btn-sm" id="btnAbrirCozinhaRoteamento"
            onclick="typeof loadPage==='function'&&loadPage('cozinha-roteamento')">
            <i class="fas fa-route"></i> Abrir Gestão de Roteamento
          </button>
        `, 'roteamento cozinha padrão segmento ifood pedido online')}
        ${card('<i class="fas fa-store"></i> Unidades de Cozinha', `
          <p class="cds-cfg-hint mb-3">Cadastre e ative/inative unidades operacionais da empresa.</p>
          <button type="button" class="btn btn-outline-primary btn-sm" id="btnAbrirCozinhaUnidades"
            onclick="typeof loadPage==='function'&&loadPage('cozinha-unidades')">
            <i class="fas fa-store"></i> Abrir Unidades
          </button>
        `, 'unidades cozinha cadastro ativo inativo')}
        ${card('<i class="fas fa-clock text-primary"></i> Metas e horários da cozinha', `
          <p class="cds-cfg-hint mb-3">Metas por unidade, com histórico versionado no backend.</p>
          <div class="row g-2">
            <div class="col-md-6">
              <label class="cds-cfg-label" for="cozinhaEmpresaContexto">Empresa</label>
              <select class="form-select form-select-sm" id="cozinhaEmpresaContexto"></select>
            </div>
            <div class="col-md-6">
              <label class="cds-cfg-label" for="cozinhaUnidadeContexto">Unidade</label>
              <select class="form-select form-select-sm" id="cozinhaUnidadeContexto"></select>
            </div>
            <div class="col-md-3">
              <label class="cds-cfg-label" for="cozinhaMetaPreparo">Meta de preparo (min)</label>
              <input type="number" min="1" class="form-control form-control-sm" id="cozinhaMetaPreparo">
            </div>
            <div class="col-md-3">
              <label class="cds-cfg-label" for="cozinhaMetaEspera">Meta de espera (min)</label>
              <input type="number" min="1" class="form-control form-control-sm" id="cozinhaMetaEspera">
            </div>
            <div class="col-md-3">
              <label class="cds-cfg-label" for="cozinhaHorarioAbertura">Abertura</label>
              <input type="time" class="form-control form-control-sm" id="cozinhaHorarioAbertura">
            </div>
            <div class="col-md-3">
              <label class="cds-cfg-label" for="cozinhaHorarioFechamento">Fechamento</label>
              <input type="time" class="form-control form-control-sm" id="cozinhaHorarioFechamento">
            </div>
          </div>
          <button type="button" class="btn btn-primary btn-sm mt-3" id="btnSalvarCozinhaConfiguracao">
            <i class="fas fa-save"></i> Salvar configuração da cozinha
          </button>
        `, 'cozinha meta preparo espera horário abertura fechamento configuração')}
      </div>

      <div class="cds-cfg-pane" data-cfg-pane="empresasCanalVenda">
        <h2 class="cds-cfg-pane__title">Empresas por Canal de Venda</h2>
        <p class="cds-cfg-pane__sub">Selecione a empresa de cada canal. O cadastro do CNPJ continua em Empresas. A resolução da venda não muda.</p>
        ${card('<i class="fas fa-city"></i> Empresas', `
          <p class="cds-cfg-hint mb-2">Cadastre ou abra um CNPJ já existente. O vínculo do canal usa essa empresa.</p>
          <button type="button" class="btn btn-outline-primary btn-sm" id="btnAbrirEmpresasCanalVenda">Cadastrar ou selecionar empresa</button>
        `, 'cadastrar empresa cnpj canal')}
        ${card('<i class="fas fa-store"></i> Canal PDV', `
          <p class="cds-cfg-hint mb-3">Exclusivo do PDV. Não altera o modo operacional global da instalação.</p>
          <div class="form-check mb-2" data-cfg-search="pdv múltiplas empresas">
            <input class="form-check-input" type="radio" name="pdvModeloEmpresa" id="pdvModeloMultiplas" value="MULTIPLAS" ${pdvModeloEmpresa === 'MULTIPLAS' ? 'checked' : ''}>
            <label class="form-check-label" for="pdvModeloMultiplas"><strong>Múltiplas empresas</strong></label>
            <div class="small text-muted ms-4">O PDV mantém a empresa escolhida na operação.</div>
          </div>
          <div class="form-check mb-3" data-cfg-search="pdv empresa única matriz">
            <input class="form-check-input" type="radio" name="pdvModeloEmpresa" id="pdvModeloUnica" value="UNICA" ${pdvModeloEmpresa === 'UNICA' ? 'checked' : ''}>
            <label class="form-check-label" for="pdvModeloUnica"><strong>Empresa única</strong></label>
            <div class="small text-muted ms-4">Todas as vendas do PDV usam a empresa selecionada.</div>
          </div>
          <div id="cfgPdvEmpresaWrap" class="row g-2 ${pdvModeloEmpresa === 'UNICA' ? '' : 'd-none'}">
            <div class="col-md-8" data-cfg-search="pdv empresa id cnpj canal">
              <label for="cfgPdvEmpresaId" class="cds-cfg-label">Empresa do canal PDV</label>
              <select class="form-select form-select-sm" id="cfgPdvEmpresaId"
                data-empresa-salva="${pdvEmpresaId ? escapeHtml(String(pdvEmpresaId)) : ''}">
                ${pdvEmpresaId
                  ? `<option value="${escapeHtml(String(pdvEmpresaId))}" selected>Empresa #${escapeHtml(String(pdvEmpresaId))}</option>`
                  : '<option value="">Selecione a empresa do PDV</option>'}
              </select>
              <div class="form-text">Obrigatório no modo Empresa única. Estoque e CNPJ fiscal seguem esta empresa.</div>
            </div>
          </div>
        `, 'canal pdv empresa única múltiplas')}
        ${card('<i class="fas fa-plus"></i> Novo canal', `
          <p class="cds-cfg-hint mb-3">O código fica estável. O CNPJ vem do cadastro da empresa, sem uma segunda ficha.</p>
          <div id="canalVendaModoEdicao" class="small text-primary mb-2 d-none">Editando canal existente. O código não pode ser alterado.</div>
          <div class="row g-2">
            <div class="col-md-4">
              <label class="cds-cfg-label" for="canalVendaNome">Nome</label>
              <input type="text" class="form-control form-control-sm" id="canalVendaNome" placeholder="Ex.: iFood">
            </div>
            <div class="col-md-3">
              <label class="cds-cfg-label" for="canalVendaCodigo">Código</label>
              <input type="text" class="form-control form-control-sm" id="canalVendaCodigo" placeholder="Ex.: IFOOD">
            </div>
            <div class="col-md-3">
              <label class="cds-cfg-label" for="canalVendaTipo">Tipo / origem</label>
              <input type="text" class="form-control form-control-sm" id="canalVendaTipo" placeholder="Ex.: Marketplace">
            </div>
            <div class="col-md-2 d-flex align-items-end">
              <div class="form-check mb-1">
                <input class="form-check-input" type="checkbox" id="canalVendaAtivo" checked>
                <label class="form-check-label" for="canalVendaAtivo">Ativo</label>
              </div>
            </div>
            <div class="col-md-8">
              <label class="cds-cfg-label" for="canalVendaEmpresa">Empresa responsável</label>
              <select class="form-select form-select-sm" id="canalVendaEmpresa">
                <option value="">Selecione a empresa</option>
              </select>
            </div>
            <div class="col-md-4">
              <label class="cds-cfg-label" for="canalVendaDescricao">Descrição</label>
              <input type="text" class="form-control form-control-sm" id="canalVendaDescricao">
            </div>
          </div>
          <button type="button" class="btn btn-primary btn-sm mt-3" id="btnSalvarCanalVenda">Salvar canal</button>
          <button type="button" class="btn btn-outline-secondary btn-sm mt-3 d-none" id="btnCancelarEdicaoCanalVenda">Cancelar edição</button>
        `, 'cadastrar canal ifood whatsapp delivery')}
        ${card('<i class="fas fa-link"></i> Vínculos', `
          <div id="canaisVendaAlerta" class="alert d-none" role="alert"></div>
          <button type="button" class="btn btn-outline-secondary btn-sm d-none mb-2" id="btnRecarregarCanaisVenda">Tentar novamente</button>
          <div class="row g-2 mb-2">
            <div class="col-md-5">
              <label class="visually-hidden" for="canalVendaBusca">Buscar canal</label>
              <input type="search" class="form-control form-control-sm" id="canalVendaBusca" placeholder="Buscar por nome ou código">
            </div>
            <div class="col-md-4">
              <label class="visually-hidden" for="canalVendaFiltroEmpresa">Filtrar por empresa</label>
              <select class="form-select form-select-sm" id="canalVendaFiltroEmpresa">
                <option value="">Todas as empresas</option>
                <option value="__SEM_EMPRESA__">Sem empresa</option>
              </select>
            </div>
            <div class="col-md-3">
              <label class="visually-hidden" for="canalVendaFiltroStatus">Filtrar por situação</label>
              <select class="form-select form-select-sm" id="canalVendaFiltroStatus">
                <option value="">Todas as situações</option>
                <option value="1">Ativos</option>
                <option value="0">Inativos</option>
              </select>
            </div>
          </div>
          <div class="table-responsive">
            <table class="table table-sm align-middle mb-0">
              <thead>
                <tr>
                  <th>Canal</th>
                  <th>Código</th>
                  <th>Empresa</th>
                  <th>CNPJ</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody id="listaCanaisVenda">
                <tr><td colspan="6" class="text-muted">Nenhum canal carregado.</td></tr>
              </tbody>
            </table>
          </div>
        `, 'vínculo canal empresa cnpj')}
      </div>

      <div class="cds-cfg-pane" data-cfg-pane="modulosLicenciados">
        <h2 class="cds-cfg-pane__title">Módulos Licenciados</h2>
        <p class="cds-cfg-pane__sub">Princípio da invisibilidade: módulo desligado desaparece de menus, APIs e widgets.</p>
        ${card('<i class="fas fa-puzzle-piece"></i> Checklist de módulos', `
          <p class="cds-cfg-hint mb-3">Desmarque para ocultar o módulo em todo o sistema (403 MODULO_NAO_LICENCIADO nas APIs).</p>
          <p class="cds-cfg-hint mb-3"><strong>Expedição</strong> é módulo comercial (Pedido → Venda). Não depende de Fiscal, NF-e ou NFC-e.</p>
          <div class="row g-2">
            <div class="col-md-6"><div class="form-check"><input class="form-check-input" type="checkbox" id="cfgModuloPdv" data-modulo-chave="modulo_pdv" ${pdvOn ? 'checked' : ''}><label class="form-check-label" for="cfgModuloPdv">PDV</label></div></div>
            <div class="col-md-6"><div class="form-check"><input class="form-check-input" type="checkbox" id="cfgModuloHistoricoVendas" data-modulo-chave="modulo_historico_vendas" ${historicoOn ? 'checked' : ''}><label class="form-check-label" for="cfgModuloHistoricoVendas">Histórico de Vendas</label></div></div>
            <div class="col-md-6"><div class="form-check"><input class="form-check-input" type="checkbox" id="cfgModuloPedidos" data-modulo-chave="modulo_pedidos" ${pedidosOn ? 'checked' : ''}><label class="form-check-label" for="cfgModuloPedidos">Pedidos</label></div></div>
            <div class="col-md-6"><div class="form-check"><input class="form-check-input" type="checkbox" id="cfgHabilitarFaturamento" data-modulo-chave="habilitar_expedicao" ${faturamentoOn ? 'checked' : ''}><label class="form-check-label" for="cfgHabilitarFaturamento">Expedição</label></div></div>
            <div class="col-md-6"><div class="form-check"><input class="form-check-input" type="checkbox" id="cfgHabilitarVendasEntrega" data-modulo-chave="habilitar_vendas_entrega" ${vendasEntregaOn ? 'checked' : ''}><label class="form-check-label" for="cfgHabilitarVendasEntrega">Entregas</label></div></div>
            <div class="col-md-6"><div class="form-check"><input class="form-check-input" type="checkbox" id="cfgModuloNfe" data-modulo-chave="modulo_nfe" ${nfeOn ? 'checked' : ''}><label class="form-check-label" for="cfgModuloNfe">NF-e</label></div></div>
            <div class="col-md-6"><div class="form-check"><input class="form-check-input" type="checkbox" id="cfgModuloNfce" data-modulo-chave="modulo_nfce" ${nfceOn ? 'checked' : ''}><label class="form-check-label" for="cfgModuloNfce">NFC-e</label></div></div>
            <div class="col-md-6"><div class="form-check"><input class="form-check-input" type="checkbox" id="cfgModuloCompraFacil" data-modulo-chave="modulo_compra_facil" ${compraFacilOn ? 'checked' : ''}><label class="form-check-label" for="cfgModuloCompraFacil">Compra Fácil</label></div></div>
            <div class="col-md-6"><div class="form-check"><input class="form-check-input" type="checkbox" id="cfgModuloMarketplace" data-modulo-chave="modulo_marketplace" ${marketplaceOn ? 'checked' : ''}><label class="form-check-label" for="cfgModuloMarketplace">Marketplace</label></div></div>
            <div class="col-md-6"><div class="form-check"><input class="form-check-input" type="checkbox" id="cfgModuloCrm" data-modulo-chave="modulo_crm" ${crmOn ? 'checked' : ''}><label class="form-check-label" for="cfgModuloCrm">CRM</label></div></div>
            ${catalogoLicenciavel.map((item) => {
              const jaExistente = idsJaRepresentados.has(item.chave)
                || item.chave === 'modulo_historico_vendas';
              if (jaExistente) return '';
              const ativo = config[item.chave] !== false
                && (!rec[item.recurso] || rec[item.recurso] !== false);
              const id = `cfg${item.chave.replace(/(^|_)([a-z])/g, (_, _sep, letra) => letra.toUpperCase())}`;
              return `<div class="col-md-6"><div class="form-check" data-modulo-catalogo="${escapeHtml(item.recurso)}"><input class="form-check-input" type="checkbox" id="${id}" data-modulo-chave="${escapeHtml(item.chave)}" ${ativo ? 'checked' : ''}><label class="form-check-label" for="${id}">${escapeHtml(item.label)}</label></div></div>`;
            }).join('')}
          </div>
          <div class="mt-3 ${vendasEntregaOn ? '' : 'opacity-50'}" id="cfgEntregaImpressaoBox">
            <div class="fw-semibold mb-2">Opções de Entrega</div>
            <div class="form-check"><input class="form-check-input" type="checkbox" id="cfgImpComprovanteEntrega" ${config.imprimir_comprovante_entrega !== false ? 'checked' : ''}><label class="form-check-label" for="cfgImpComprovanteEntrega">Comprovante de Entrega</label></div>
            <div class="form-check"><input class="form-check-input" type="checkbox" id="cfgImpComprovantePrestacao" ${config.imprimir_comprovante_prestacao !== false ? 'checked' : ''}><label class="form-check-label" for="cfgImpComprovantePrestacao">Comprovante de Prestação</label></div>
            <div class="form-check"><input class="form-check-input" type="checkbox" id="cfgImpDanfeEntrega" ${config.imprimir_danfe_nfce_entrega !== false ? 'checked' : ''}><label class="form-check-label" for="cfgImpDanfeEntrega">DANFE NFC-e</label></div>
            <div class="form-check"><input class="form-check-input" type="checkbox" id="cfgImpCupomNaoFiscalEntrega" ${config.imprimir_cupom_nao_fiscal_entrega === true ? 'checked' : ''}><label class="form-check-label" for="cfgImpCupomNaoFiscalEntrega">Cupom Não Fiscal</label></div>
            <div class="row g-2 mt-2">
              <div class="col-4"><label class="form-label small">Alerta aguardando (h)</label><input type="number" min="1" class="form-control form-control-sm" id="cfgAlertaAguardando" value="${Number(config.entrega_alerta_horas_aguardando || 2)}"></div>
              <div class="col-4"><label class="form-label small">Alerta reserva (h)</label><input type="number" min="1" class="form-control form-control-sm" id="cfgAlertaReserva" value="${Number(config.entrega_alerta_horas_reserva || 4)}"></div>
              <div class="col-4"><label class="form-label small">Alerta parado (h)</label><input type="number" min="1" class="form-control form-control-sm" id="cfgAlertaParado" value="${Number(config.entrega_alerta_horas_parado || 3)}"></div>
            </div>
          </div>
        `, 'módulos pdv histórico vendas pedidos expedição entregas nfe nfce')}
      </div>

      <div class="cds-cfg-pane" data-cfg-pane="licenciamentoCds">
        <h2 class="cds-cfg-pane__title">Licenciamento CDS</h2>
        <p class="cds-cfg-pane__sub">Aviso no login (não bloqueia). Preparado para renovação automática futura via PIX.</p>
        ${card('<i class="fas fa-id-card"></i> Central de Licenciamento', `
          <div class="row g-3">
            <div class="col-md-4" data-cfg-search="dias aviso">
              <label class="cds-cfg-label" for="cfgLicencaDiasAviso">Dias para aviso</label>
              <input type="number" min="1" max="30" class="form-control" id="cfgLicencaDiasAviso" value="${licDias}">
            </div>
            <div class="col-md-4" data-cfg-search="plano assinatura enterprise">
              <label class="cds-cfg-label" for="cfgLicencaPlano">Plano</label>
              <input type="text" class="form-control" id="cfgLicencaPlano" value="${escapeHtml(licPlano)}" placeholder="Ex.: Enterprise (ou deixe vazio para derivar)">
            </div>
            <div class="col-md-4" data-cfg-search="chave pix renovação copia cola">
              <label class="cds-cfg-label" for="cfgLicencaChavePix">PIX Renovação</label>
              <input type="text" class="form-control" id="cfgLicencaChavePix" value="${escapeHtml(licPix)}" placeholder="Chave PIX ou PIX Copia e Cola">
            </div>
            <div class="col-12" data-cfg-search="whatsapp">
              <label class="cds-cfg-label" for="cfgLicencaWhatsapp">WhatsApp Comercial (URL)</label>
              <input type="url" class="form-control" id="cfgLicencaWhatsapp" value="${escapeHtml(licWa)}" placeholder="https://wa.me/5588...">
            </div>
            <div class="col-12" data-cfg-search="mensagem renovação">
              <label class="cds-cfg-label" for="cfgLicencaMensagem">Mensagem de renovação</label>
              <textarea class="form-control" id="cfgLicencaMensagem" rows="2">${escapeHtml(licMsg)}</textarea>
              <small class="cds-cfg-hint">Use {dias} para o número de dias restantes. PIX: o QR Code é gerado automaticamente (QRCodeService).</small>
            </div>
          </div>
          <div class="cds-cfg-note mt-3">QR Code PIX gerado automaticamente (Hotfix RC1.1) — sem imagens estáticas. Preparado para PIX Dinâmico futuro.</div>
        `, 'licenciamento pix whatsapp renovação')}
      </div>

      <div class="cds-cfg-pane" data-cfg-pane="bancoDados">
        <h2 class="cds-cfg-pane__title">Banco de Dados</h2>
        <p class="cds-cfg-pane__sub">Rede e operação multi-estação.</p>
        <div id="bannerEstacaoClienteRemoto"></div>
        ${card('Modo de Operação', `
          <div class="form-check mb-2" data-cfg-search="banco local">
            <input class="form-check-input" type="radio" name="modoOperacao" id="modoLocal" value="LOCAL" ${modo === 'LOCAL' ? 'checked' : ''}>
            <label class="form-check-label" for="modoLocal">Banco Local</label>
          </div>
          <div class="form-check mb-2" data-cfg-search="cliente servidor">
            <input class="form-check-input" type="radio" name="modoOperacao" id="modoClienteServidor" value="CLIENTE_SERVIDOR" ${modo === 'CLIENTE_SERVIDOR' ? 'checked' : ''} ${clienteServidorDisponivel ? '' : 'disabled'}>
            <label class="form-check-label ${clienteServidorDisponivel ? '' : 'text-muted'}" for="modoClienteServidor">Cliente/Servidor</label>
          </div>
          <small class="cds-cfg-hint">Cliente/Servidor disponível apenas para ERP Multi-Caixa.</small>
          <div id="containerIpServidor" class="mt-3 mb-2">
            <label for="cfgIpServidor" class="cds-cfg-label">IP do Servidor</label>
            <input type="text" class="form-control" id="cfgIpServidor" value="${escapeHtml(ipServidor)}" placeholder="Ex.: 192.168.0.100" data-cfg-search="ip servidor">
          </div>
          <div class="mb-2" data-cfg-search="porta">
            <label for="cfgPorta" class="cds-cfg-label">Porta</label>
            <input type="number" class="form-control" id="cfgPorta" value="${escapeHtml(String(porta))}" min="1" max="65535">
          </div>
          <div id="containerVoltarServidorLocal" class="alert alert-warning mb-0 mt-3" style="display:none;">
            <div class="d-flex flex-wrap align-items-center justify-content-between gap-2">
              <div>
                <strong id="tituloModoRedeEstacaoInline">Estação em modo cliente</strong>
                <div class="small mb-0">
                  <span id="descricaoModoRedeEstacaoInline">Use o botão para voltar ao backend local deste computador.</span>
                  <span class="d-block mt-1">Servidor remoto: <span id="lblServidorRemotoEstacao">-</span></span>
                </div>
              </div>
              <button type="button" class="btn btn-primary btn-sm" id="btnVoltarServidorLocal" onclick="voltarServidorLocalEstacao()" disabled>
                <i class="fas fa-home"></i> Voltar ao servidor local
              </button>
            </div>
          </div>
          <div class="cds-cfg-actions">
            <button type="button" class="btn btn-outline-secondary btn-sm" id="btnConfiguracaoRede">
              <i class="fas fa-network-wired"></i> Painel de Rede
            </button>
          </div>
        `, 'rede ip porta cliente servidor')}
      </div>

      <div class="cds-cfg-pane" data-cfg-pane="motores">
        <h2 class="cds-cfg-pane__title">Motores Inteligentes</h2>
        <p class="cds-cfg-pane__sub">Infraestrutura oficial dos motores do Núcleo Transacional.</p>
        ${card('<i class="fas fa-money-check-alt"></i> MIDP — Distribuição de Pagamentos', `
          <p class="cds-cfg-hint mb-3">
            MIDP V1 — política oficial <strong>Preservar Dinheiro</strong> (Sprint 3.8C).
            Quando <strong>ativado</strong>, o Motor F×NF pode reduzir o Valor Fiscal Efetivo
            (dentro da faixa válida) para preservar dinheiro físico na parcela Não Fiscal.
            O MIDP apenas distribui os meios sobre esse resultado — não decide valores fiscais.
          </p>
          <div class="form-check" data-cfg-search="ativar midp motor pagamentos">
            <input class="form-check-input" type="checkbox" id="cfgAtivarMidp" ${midpOn ? 'checked' : ''}>
            <label class="form-check-label" for="cfgAtivarMidp">Ativar MIDP</label>
          </div>
          <small class="cds-cfg-hint d-block mt-2">Desativado = algoritmo 100% legado (Valor Fiscal Máximo).</small>
        `, 'midp motor distribuição pagamentos ativar')}
        ${card('<i class="fas fa-search"></i> MIB — Motor Cognitivo de Busca', `
          <p class="cds-cfg-hint mb-3">
            MIB-RC2.0 — aprendizado contínuo, fuzzy, sinônimos, ranking adaptativo e SearchAI.
            Diagnóstico em <strong>Diagnóstico</strong>; métricas em <strong>MIB Analytics</strong>.
          </p>
          <div class="cds-cfg-actions">
            <button type="button" class="btn btn-outline-primary btn-sm" id="btnCfgAbrirDiagMib">
              <i class="fas fa-stethoscope"></i> Abrir Diagnóstico MIB
            </button>
            <button type="button" class="btn btn-outline-secondary btn-sm" onclick="typeof loadPage==='function'&&loadPage('mib-analytics')">
              <i class="fas fa-brain"></i> MIB Analytics
            </button>
          </div>
        `, 'mib motor busca produtos cache ranking fuzzy aprendizado')}
      </div>
    `;
  }

  function hidratarPoliticaManifestacaoUi(politica) {
    const valor = ['MANUAL', 'AUTOMATICA_CIENCIA', 'CONFIRMAR_OPERADOR'].includes(politica)
      ? politica
      : 'MANUAL';
    document.querySelectorAll('input[name="cdsPoliticaManifestacao"]').forEach((el) => {
      el.checked = el.value === valor;
    });
  }

  async function salvarPoliticaManifestacaoCentro() {
    const selecionado = document.querySelector('input[name="cdsPoliticaManifestacao"]:checked');
    const politica = selecionado?.value || 'MANUAL';
    const feedback = document.getElementById('cdsManifSaveFeedback');
    if (feedback) feedback.textContent = 'Salvando…';

    try {
      const token = localStorage.getItem('token');
      const resp = await fetch(`${global.API_URL}/central-entradas/configuracao`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ sefaz: { politicaManifestacao: politica } })
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      hidratarPoliticaManifestacaoUi(data.sefaz?.politicaManifestacao || politica);
      if (feedback) feedback.textContent = '✔ Política salva';
      if (typeof global.showNotification === 'function') {
        global.showNotification('Política de Manifestação atualizada.', 'success');
      }
      await atualizarPainelExecutivo();
    } catch (err) {
      if (feedback) feedback.textContent = '';
      if (typeof global.showNotification === 'function') {
        global.showNotification(err.message || 'Falha ao salvar política', 'danger');
      }
    }
  }

  function focarCardManifestacao() {
    ativarCategoria('diagnostico');
    const tentar = (tentativa) => {
      const el = document.getElementById('cdsCfgCardManifestacao');
      if (el) {
        el.classList.add('is-highlight');
        try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch { /* ignore */ }
        setTimeout(() => el.classList.remove('is-highlight'), 4000);
        return;
      }
      if (tentativa < 12) {
        setTimeout(() => tentar(tentativa + 1), 250);
        return;
      }
      // Sem ampliar acesso: Diagnóstico é fiscal-gated; informar quando o card não existir no DOM.
      if (typeof global.showNotification === 'function') {
        global.showNotification(
          'A edição da Manifestação do Destinatário fica em Configurações → Diagnóstico '
          + '(disponível quando a interface fiscal estiver habilitada).',
          'warning'
        );
      }
    };
    setTimeout(() => tentar(0), 200);
  }

  function headersCfg() {
    const headers = { 'Content-Type': 'application/json' };
    const token = global.localStorage && global.localStorage.getItem('token');
    if (token) headers.Authorization = `Bearer ${token}`;
    return headers;
  }

  async function preencherEmpresasDoCanal() {
    const sel = document.getElementById('canalVendaEmpresa');
    const filtro = document.getElementById('canalVendaFiltroEmpresa');
    if (!sel && !filtro) return '';
    let lista = [];
    try {
      if (global.CdsEmpresaContexto && typeof global.CdsEmpresaContexto.listarDisponiveis === 'function') {
        lista = await global.CdsEmpresaContexto.listarDisponiveis();
      }
    } catch (erro) {
      return (erro && erro.message) || 'Não foi possível carregar as empresas.';
    }
    if (!Array.isArray(lista)) lista = [];
    const opcoes = lista.map((empresa) => {
      const id = Number(empresa && empresa.id);
      if (!Number.isInteger(id) || id <= 0) return '';
      return `<option value="${id}">${escapeHtml(rotuloEmpresaOperacionalCfg(empresa))}</option>`;
    }).join('');
    if (sel) sel.innerHTML = '<option value="">Selecione a empresa</option>' + opcoes;
    if (filtro) {
      filtro.innerHTML = '<option value="">Todas as empresas</option>'
        + '<option value="__SEM_EMPRESA__">Sem empresa</option>'
        + opcoes;
    }
    return '';
  }

  function mostrarEstadoCanais(tipo, texto) {
    const alerta = document.getElementById('canaisVendaAlerta');
    const tentar = document.getElementById('btnRecarregarCanaisVenda');
    const corpo = document.getElementById('listaCanaisVenda');
    if (alerta) {
      alerta.classList.toggle('d-none', !texto);
      alerta.classList.toggle('alert-danger', tipo === 'erro');
      alerta.classList.toggle('alert-warning', tipo === 'aviso');
      alerta.textContent = texto || '';
    }
    if (tentar) tentar.classList.toggle('d-none', tipo !== 'erro');
    if (tipo === 'erro' && corpo) {
      corpo.dataset.estado = 'erro';
      corpo.innerHTML = '<tr><td colspan="6">A listagem não foi carregada.</td></tr>';
    }
  }

  function renderizarCanaisVenda() {
    const corpo = document.getElementById('listaCanaisVenda');
    if (!corpo) return;
    const busca = String(document.getElementById('canalVendaBusca')?.value || '').trim().toLowerCase();
    const empresaFiltro = String(document.getElementById('canalVendaFiltroEmpresa')?.value || '');
    const statusFiltro = String(document.getElementById('canalVendaFiltroStatus')?.value || '');
    const seletorEmpresa = document.getElementById('canalVendaFiltroEmpresa');
    if (seletorEmpresa) {
      canaisVendaCache.forEach((canal) => {
        if (canal.empresa_id == null || Array.from(seletorEmpresa.options)
          .some((option) => String(option.value) === String(canal.empresa_id))) return;
        const invalida = document.createElement('option');
        invalida.value = String(canal.empresa_id);
        invalida.textContent = `Empresa #${canal.empresa_id} (vínculo inválido)`;
        seletorEmpresa.appendChild(invalida);
      });
    }
    const canais = canaisVendaCache.filter((canal) => {
      const texto = `${canal.nome || ''} ${canal.codigo || ''}`.toLowerCase();
      if (busca && !texto.includes(busca)) return false;
      if (empresaFiltro === '__SEM_EMPRESA__' && canal.empresa_id != null) return false;
      if (empresaFiltro && empresaFiltro !== '__SEM_EMPRESA__'
        && String(canal.empresa_id || '') !== empresaFiltro) return false;
      if (statusFiltro !== '' && String(Number(canal.ativo) === 1 ? 1 : 0) !== statusFiltro) return false;
      return true;
    });

    if (!canais.length) {
      const mensagem = canaisVendaCache.length
        ? 'Nenhum canal corresponde aos filtros.'
        : 'Nenhum canal cadastrado.';
      corpo.innerHTML = `<tr><td colspan="6" class="text-muted">${mensagem}</td></tr>`;
      return;
    }

    corpo.innerHTML = canais.map((canal) => {
      const id = Number(canal.id);
      const empresa = canal.nome_fantasia || canal.razao_social
        || (canal.empresa_id ? `Empresa #${canal.empresa_id}` : 'Sem empresa');
      const vinculoInvalido = canal.empresa_id != null && canal.empresa_vinculo_valido === false;
      const empresaCelula = `${escapeHtml(empresa)}${vinculoInvalido
        ? '<div class="small text-danger">Vínculo inválido</div>'
        : ''}`;
      const pdv = canal.codigo === 'PDV';
      const botaoHistorico = `<button type="button" class="btn btn-outline-info btn-sm" data-canal-historico="${id}">Histórico</button>`;
      const acao = pdv
        ? `<div class="d-flex flex-wrap gap-1"><span class="text-muted">Usa o bloco Canal PDV</span>${botaoHistorico}</div>`
        : `<div class="d-flex flex-wrap gap-1">
            <button type="button" class="btn btn-outline-primary btn-sm" data-canal-editar="${id}">Editar</button>
            <button type="button" class="btn btn-outline-secondary btn-sm" data-canal-alterar-status="${id}" data-ativo="${Number(canal.ativo) === 1 ? '0' : '1'}">${Number(canal.ativo) === 1 ? 'Inativar' : 'Reativar'}</button>
            ${botaoHistorico}
          </div>`;
      return `<tr data-canal-row="${id}">
        <td>${escapeHtml(canal.nome)}</td>
        <td>${escapeHtml(canal.codigo)}</td>
        <td>${empresaCelula}</td>
        <td>${escapeHtml(canal.cnpj || '—')}</td>
        <td>${Number(canal.ativo) === 1 ? 'Ativo' : 'Inativo'}</td>
        <td>${acao}</td>
      </tr>`;
    }).join('');

    corpo.querySelectorAll('[data-canal-editar]').forEach((botao) => {
      botao.addEventListener('click', () => editarCanalVenda(botao.getAttribute('data-canal-editar')));
    });
    corpo.querySelectorAll('[data-canal-alterar-status]').forEach((botao) => {
      botao.addEventListener('click', () => alterarStatusCanalVenda(
        botao.getAttribute('data-canal-alterar-status'),
        botao.getAttribute('data-ativo') === '1'
      ));
    });
    corpo.querySelectorAll('[data-canal-historico]').forEach((botao) => {
      botao.addEventListener('click', () => consultarHistoricoCanalVenda(
        botao.getAttribute('data-canal-historico')
      ));
    });
  }

  async function carregarCanaisVenda() {
    const corpo = document.getElementById('listaCanaisVenda');
    if (!corpo) return;
    const falhaEmpresas = await preencherEmpresasDoCanal();
    try {
      const resposta = await fetch(`${global.API_URL}/configuracoes-avancadas/canais-venda`, {
        headers: headersCfg()
      });
      let dados = {};
      try {
        dados = await resposta.json();
      } catch (_parse) {
        dados = {};
      }
      if (!resposta.ok) {
        throw new Error(dados.error || dados.erro || 'Não foi possível listar os canais.');
      }
      canaisVendaCache = Array.isArray(dados.canais) ? dados.canais : [];
      const avisos = [];
      if (falhaEmpresas) avisos.push(falhaEmpresas);
      if (Array.isArray(dados.avisos)) avisos.push(...dados.avisos.filter(Boolean));
      renderizarCanaisVenda();
      corpo.dataset.estado = 'carregado';
      mostrarEstadoCanais(avisos.length ? 'aviso' : '', avisos.join(' '));
    } catch (error) {
      canaisVendaCache = [];
      const texto = [falhaEmpresas, error.message].filter(Boolean).join(' ');
      mostrarEstadoCanais('erro', texto);
    }
  }

  function limparFormularioCanalVenda() {
    canalVendaEditandoId = null;
    ['canalVendaNome', 'canalVendaCodigo', 'canalVendaTipo', 'canalVendaDescricao'].forEach((id) => {
      const campo = document.getElementById(id);
      if (campo) campo.value = '';
    });
    const ativo = document.getElementById('canalVendaAtivo');
    if (ativo) ativo.checked = true;
    const codigo = document.getElementById('canalVendaCodigo');
    if (codigo) codigo.readOnly = false;
    const botaoSalvar = document.getElementById('btnSalvarCanalVenda');
    if (botaoSalvar) botaoSalvar.textContent = 'Salvar canal';
    document.getElementById('btnCancelarEdicaoCanalVenda')?.classList.add('d-none');
    document.getElementById('canalVendaModoEdicao')?.classList.add('d-none');
  }

  function editarCanalVenda(id) {
    const canal = canaisVendaCache.find((item) => Number(item.id) === Number(id));
    if (!canal || canal.codigo === 'PDV') return;
    canalVendaEditandoId = Number(canal.id);
    document.getElementById('canalVendaNome').value = canal.nome || '';
    document.getElementById('canalVendaCodigo').value = canal.codigo || '';
    document.getElementById('canalVendaCodigo').readOnly = true;
    document.getElementById('canalVendaTipo').value = canal.tipo_origem || '';
    document.getElementById('canalVendaDescricao').value = canal.descricao || '';
    document.getElementById('canalVendaAtivo').checked = Number(canal.ativo) === 1;
    const empresaSelect = document.getElementById('canalVendaEmpresa');
    if (canal.empresa_id != null && !Array.from(empresaSelect.options)
      .some((option) => String(option.value) === String(canal.empresa_id))) {
      const invalida = document.createElement('option');
      invalida.value = String(canal.empresa_id);
      invalida.textContent = `Empresa #${canal.empresa_id} (vínculo inválido)`;
      empresaSelect.appendChild(invalida);
    }
    empresaSelect.value = canal.empresa_id == null ? '' : String(canal.empresa_id);
    document.getElementById('canalVendaModoEdicao')?.classList.remove('d-none');
    document.getElementById('btnCancelarEdicaoCanalVenda')?.classList.remove('d-none');
    document.getElementById('btnSalvarCanalVenda').textContent = 'Salvar alterações';
    document.getElementById('canalVendaNome')?.focus();
  }

  async function salvarCanalVenda() {
    const editando = canalVendaEditandoId != null;
    if (editando && !global.confirm('Salvar as alterações deste canal?')) return;
    const corpo = {
      nome: document.getElementById('canalVendaNome')?.value || '',
      tipo_origem: document.getElementById('canalVendaTipo')?.value || '',
      descricao: document.getElementById('canalVendaDescricao')?.value || '',
      empresa_id: document.getElementById('canalVendaEmpresa')?.value || '',
      ativo: document.getElementById('canalVendaAtivo')?.checked !== false
    };
    if (!editando) corpo.codigo = document.getElementById('canalVendaCodigo')?.value || '';
    try {
      const url = editando
        ? `${global.API_URL}/configuracoes-avancadas/canais-venda/${canalVendaEditandoId}`
        : `${global.API_URL}/configuracoes-avancadas/canais-venda`;
      const resposta = await fetch(url, {
        method: editando ? 'PUT' : 'POST',
        headers: headersCfg(),
        body: JSON.stringify(corpo)
      });
      const dados = await resposta.json();
      if (!resposta.ok) throw new Error(dados.error || 'Não foi possível salvar o canal.');
      if (typeof global.showNotification === 'function') {
        global.showNotification(editando ? 'Canal de venda atualizado.' : 'Canal de venda salvo.', 'success');
      }
      limparFormularioCanalVenda();
      await carregarCanaisVenda();
    } catch (error) {
      if (typeof global.showNotification === 'function') global.showNotification(error.message, 'warning');
    }
  }

  async function alterarStatusCanalVenda(id, ativo) {
    const confirmacao = ativo
      ? 'Reativar este canal? Novas operações poderão resolvê-lo.'
      : 'Inativar este canal? O histórico de pedidos e vendas será preservado.';
    if (!global.confirm(confirmacao)) return;
    try {
      const resposta = await fetch(`${global.API_URL}/configuracoes-avancadas/canais-venda/${id}`, {
        method: 'PUT',
        headers: headersCfg(),
        body: JSON.stringify({ ativo })
      });
      const dados = await resposta.json();
      if (!resposta.ok) throw new Error(dados.error || 'Não foi possível alterar a situação do canal.');
      await carregarCanaisVenda();
    } catch (error) {
      if (typeof global.showNotification === 'function') global.showNotification(error.message, 'warning');
    }
  }

  function descreverMudancaHistorico(rotulo, anterior, novo, ativo = false) {
    const anteriorNormalizado = anterior == null ? null : String(anterior);
    const novoNormalizado = novo == null ? null : String(novo);
    if (anteriorNormalizado === novoNormalizado) return '';
    const mostrar = (valor) => {
      if (ativo) {
        if (valor == null) return '—';
        return Number(valor) === 1 ? 'Ativo' : 'Inativo';
      }
      return valor == null || valor === '' ? '—' : String(valor);
    };
    return `<div><strong>${rotulo}:</strong> ${escapeHtml(mostrar(anterior))} → ${escapeHtml(mostrar(novo))}</div>`;
  }

  async function consultarHistoricoCanalVenda(id) {
    try {
      const resposta = await fetch(
        `${global.API_URL}/configuracoes-avancadas/canais-venda/${id}/historico`,
        { headers: headersCfg() }
      );
      const dados = await resposta.json();
      if (!resposta.ok) throw new Error(dados.error || 'Não foi possível carregar o histórico.');
      const linha = document.querySelector(`[data-canal-row="${Number(id)}"]`);
      if (!linha) return;
      document.querySelector(`[data-canal-historico-row="${Number(id)}"]`)?.remove();
      const auditoria = Array.isArray(dados.auditoria) ? dados.auditoria : [];
      const detalhe = document.createElement('tr');
      detalhe.setAttribute('data-canal-historico-row', String(Number(id)));
      const conteudo = auditoria.length
        ? auditoria.map((evento) => {
          const mudancas = [
            descreverMudancaHistorico('Nome', evento.nome_anterior, evento.nome_novo),
            descreverMudancaHistorico('Descrição', evento.descricao_anterior, evento.descricao_nova),
            descreverMudancaHistorico('Tipo/origem', evento.tipo_origem_anterior, evento.tipo_origem_novo),
            descreverMudancaHistorico('Empresa', evento.empresa_anterior_id, evento.empresa_nova_id),
            descreverMudancaHistorico('Situação', evento.ativo_anterior, evento.ativo_novo, true)
          ].filter(Boolean).join('');
          return `<li class="mb-2"><div><strong>${escapeHtml(evento.criado_em || 'Data não informada')}</strong> · Usuário #${escapeHtml(evento.usuario_id || '—')}</div>${mudancas || '<div class="text-muted">Sem detalhes de alteração disponíveis.</div>'}</li>`;
        }).join('')
        : '<li>Nenhum histórico registrado.</li>';
      detalhe.innerHTML = `<td colspan="6"><ul class="mb-0 ps-3">${conteudo}</ul></td>`;
      linha.after(detalhe);
    } catch (error) {
      if (typeof global.showNotification === 'function') global.showNotification(error.message, 'warning');
    }
  }

  function atualizarFiltrosCanaisVenda() {
    renderizarCanaisVenda();
  }

  function configurarEventosCanaisVenda() {
    document.getElementById('canalVendaBusca')?.addEventListener('input', atualizarFiltrosCanaisVenda);
    document.getElementById('canalVendaFiltroEmpresa')?.addEventListener('change', atualizarFiltrosCanaisVenda);
    document.getElementById('canalVendaFiltroStatus')?.addEventListener('change', atualizarFiltrosCanaisVenda);
    document.getElementById('btnCancelarEdicaoCanalVenda')?.addEventListener('click', limparFormularioCanalVenda);
  }

  function ativarCategoria(id) {
    if (id === 'plataformaFiscal' || id === 'plataforma') {
      id = 'empresa';
    }
    const cats = categoriasVisiveis();
    const cat = cats.find((c) => c.id === id) || cats[0] || CATEGORIAS[0];
    document.querySelectorAll('[data-cfg-nav]').forEach((el) => {
      el.classList.toggle('is-active', el.getAttribute('data-cfg-nav') === cat.id);
    });
    document.querySelectorAll('[data-cfg-pane]').forEach((el) => {
      el.classList.toggle('is-active', el.getAttribute('data-cfg-pane') === cat.id);
    });
    try {
      sessionStorage.setItem('cds_cfg_tab', cat.id);
    } catch { /* ignore */ }
    if (cat.id === 'empresasCanalVenda') carregarCanaisVenda();
  }

  function pesquisarConfiguracao(termo) {
    const q = String(termo || '').trim().toLowerCase();
    document.querySelectorAll('.cds-cfg-card.is-highlight, .cds-cfg-field-hit').forEach((el) => {
      el.classList.remove('is-highlight', 'cds-cfg-field-hit');
    });
    document.querySelectorAll('[data-cfg-nav]').forEach((el) => el.classList.remove('is-match'));

    if (!q) return;

    const cats = categoriasVisiveis();
    let destino = null;
    for (const cat of cats) {
      const blob = `${cat.label} ${cat.keywords}`.toLowerCase();
      if (blob.includes(q)) {
        destino = cat.id;
        break;
      }
    }

    if (!destino) {
      document.querySelectorAll('[data-cfg-search]').forEach((el) => {
        const keys = (el.getAttribute('data-cfg-search') || '').toLowerCase();
        if (!destino && keys.includes(q)) {
          const pane = el.closest('[data-cfg-pane]');
          if (pane) {
            const paneId = pane.getAttribute('data-cfg-pane');
            if (cats.some((c) => c.id === paneId)) destino = paneId;
          }
        }
      });
    }

    if (destino) {
      ativarCategoria(destino);
      const nav = document.querySelector(`[data-cfg-nav="${destino}"]`);
      if (nav) nav.classList.add('is-match');
    }

    document.querySelectorAll('[data-cfg-search]').forEach((el) => {
      const pane = el.closest('[data-cfg-pane]');
      const paneId = pane && pane.getAttribute('data-cfg-pane');
      if (paneId && !cats.some((c) => c.id === paneId)) return;
      const keys = (el.getAttribute('data-cfg-search') || '').toLowerCase();
      if (keys.includes(q)) {
        el.classList.add('is-highlight', 'cds-cfg-field-hit');
        if (destino && el.closest(`[data-cfg-pane="${destino}"]`)) {
          try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch { /* ignore */ }
        }
      }
    });
  }

  function headersContextoEmpresa() {
    if (global.CdsEmpresaContexto && typeof global.CdsEmpresaContexto.headersJson === 'function') {
      return global.CdsEmpresaContexto.headersJson();
    }
    const token = localStorage.getItem('token');
    return token ? { Authorization: `Bearer ${token}` } : {};
  }

  async function atualizarPainelExecutivo() {
    const headers = headersContextoEmpresa();
    estadoExecutivo.usuario = obterUsuarioNome();
    const fiscalOn = configPermiteFiscalUi();

    if (fiscalOn) {
      try {
        const cenRes = await fetch(`${global.API_URL}/central-entradas/configuracao`, { headers });
        if (cenRes.ok) {
          const painel = await cenRes.json();
          const ctx = painel.contextoEmpresa || null;
          estadoExecutivo.central = painel;
          estadoExecutivo.contextoEmpresa = ctx;
          estadoExecutivo.certificado = painel.certificado || null;
          estadoExecutivo.empresa = ctx && ctx.empresaId != null
            ? (ctx.razaoSocial || ctx.nomeFantasia || `Empresa #${ctx.empresaId}`)
            : (ctx && ctx.mensagem) || 'Empresa não selecionada';
          estadoExecutivo.cnpj = ctx && ctx.cnpj ? formatarCnpjExec(ctx.cnpj) : '—';
          estadoExecutivo.ambiente = ctx ? ctx.ambienteFiscal : null;
          estadoExecutivo.ultimaAlteracao = painel.ambiente?.atualizadoEm
            || painel.diagnostico?.ultimaSincronizacao
            || estadoExecutivo.ultimaAlteracao;

          const ambEl = document.getElementById('cdsCfgCentralAmbiente');
          const ufEl = document.getElementById('cdsCfgCentralUf');
          const certEl = document.getElementById('cdsCfgCentralCert');
          const syncEl = document.getElementById('cdsCfgCentralSync');
          const perfEl = document.getElementById('cdsCfgPerfTimeouts');

          if (ambEl) {
            ambEl.innerHTML = `${badge(painel.ambiente?.label || '—', toneAmbiente(painel.ambiente?.codigo))}
              <div class="cds-cfg-hint mt-1">${escapeHtml(painel.ambiente?.origemLabel || 'Centro de Configurações')}</div>`;
          }
          if (ufEl) {
            ufEl.innerHTML = `<strong>${escapeHtml(painel.ambiente?.uf || '—')}</strong>
              <span class="cds-cfg-hint">Código ${escapeHtml(painel.ambiente?.codigoUf || '—')}</span>`;
          }
          if (certEl) {
            const c = painel.certificado || {};
            certEl.innerHTML = `${badge(c.status || 'AUSENTE', c.status === 'OK' ? 'ok' : 'warn')}
              <div class="cds-cfg-hint mt-1">${escapeHtml(c.mensagem || '')}</div>`;
          }
          if (syncEl) {
            const s = painel.sincronizacao || {};
            syncEl.innerHTML = `${badge(s.syncAutomaticaHabilitada ? 'Automática' : 'Manual', s.syncAutomaticaHabilitada ? 'ok' : 'neutral')}
              <div class="cds-cfg-hint mt-1">Intervalo: ${escapeHtml(String(s.syncIntervaloMinutos ?? '—'))} min · Max docs: ${escapeHtml(String(s.syncMaxDocumentos ?? '—'))}</div>`;
          }
          if (perfEl) {
            const sf = painel.sefaz || {};
            perfEl.innerHTML = `<div><strong>Timeout</strong>: ${escapeHtml(String(sf.timeoutMs ?? '—'))} ms</div>
              <div><strong>Max tentativas</strong>: ${escapeHtml(String(sf.maxTentativas ?? '—'))}</div>
              <div class="cds-cfg-hint">Edição em Central Inteligente → Configuração Enterprise</div>`;
          }

          hidratarPoliticaManifestacaoUi(painel.sefaz?.politicaManifestacao || 'MANUAL');
        }
      } catch { /* ignore */ }
    }

    const panel = document.getElementById('cdsCfgExecPanel');
    const wrap = document.getElementById('cdsCfgExecWrap');
    if (wrap) wrap.innerHTML = renderPainelExecutivo();

    const metaEmpresa = document.getElementById('cdsCfgMetaEmpresa');
    const metaUser = document.getElementById('cdsCfgMetaUsuario');
    const metaAlt = document.getElementById('cdsCfgMetaAlteracao');
    if (metaEmpresa) metaEmpresa.textContent = estadoExecutivo.empresa || '—';
    if (metaUser) metaUser.textContent = estadoExecutivo.usuario || '—';
    if (metaAlt) {
      const raw = estadoExecutivo.ultimaAlteracao;
      metaAlt.textContent = raw && raw !== '—'
        ? String(raw).slice(0, 19).replace('T', ' ')
        : '—';
    }

    void panel;
  }

  async function carregarDiagnosticoMib() {
    try {
      const token = localStorage.getItem('token');
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const [respH, respD, respS, respC] = await Promise.all([
        fetch(`${global.API_URL}/produtos/mib/health`, { headers }),
        fetch(`${global.API_URL}/produtos/mib/diagnostico`, { headers }),
        fetch(`${global.API_URL}/produtos/mib/statistics`, { headers }),
        fetch(`${global.API_URL}/produtos/mib/config`, { headers })
      ]);
      const h = await respH.json().catch(() => ({}));
      const d = await respD.json().catch(() => ({}));
      const s = await respS.json().catch(() => ({}));
      const cfg = await respC.json().catch(() => ({}));
      if (!respH.ok && !respD.ok) throw new Error(d.error || h.error || 'Falha MIB');

      const set = (id, v) => {
        const el = document.getElementById(id);
        if (el) el.textContent = v;
      };
      const adv = d.avancado || {};
      set('mibDiagStatus', h.status || '—');
      set('mibDiagTempoMedio', `${h.avgSearch ?? d.tempoMedioMs ?? 0} ms`);
      set('mibDiagCache', `${h.cacheHits ?? d.cacheHit ?? 0} / ${h.cacheMiss ?? d.cacheMiss ?? 0}`);
      set('mibDiagProdutos', String(h.catalogSize ?? d.produtosCarregados ?? 0));
      set('mibDiagHot', String(h.hotCacheHits ?? 0));
      set('mibDiagCpm', String(d.consultasPorMinuto ?? 0));
      set('mibDiagRam', `${h.memoryUsage?.heapUsed ?? d.usoRamMb?.heapUsed ?? '—'} MB`);
      set('mibDiagVersao', String(h.catalogVersion ?? adv.catalogVersion ?? 0));
      set('mibAdvBuild', `${adv.tempoConstrucaoMs ?? 0} ms`);
      set('mibAdvSql', `${adv.tempoMedioSql ?? s.tempoMedioSqlMs ?? 0} ms`);
      set('mibAdvCacheMs', `${adv.tempoMedioCache ?? s.tempoMedioCacheMs ?? 0} ms`);
      set('mibAdvSwaps', String(adv.swaps ?? s.swaps ?? 0));
      set('mibAdvUpdates', String(adv.atualizacoes ?? s.atualizacoesCatalogo ?? 0));
      set('mibAdvHotSize', String(adv.hotCache ?? 0));
      set('mibAdvEstado', String(adv.estadoEngine || h.status || '—'));
      set('mibAdvLastSwap', String(h.lastSwap || '—').slice(0, 19).replace('T', ' '));

      const hist = document.getElementById('mibHistBench');
      if (hist && Array.isArray(s.historicoBenchmark)) {
        hist.textContent = s.historicoBenchmark.length
          ? s.historicoBenchmark.slice(0, 8).map((b) => `${b.criado_em || ''} · ${(b.resultados || []).length} amostras`).join('\n')
          : 'Sem histórico de benchmark ainda.';
      }

      const bindNum = (id, val) => {
        const el = document.getElementById(id);
        if (el && val != null) el.value = val;
      };
      bindNum('mibCfgRefresh', cfg.tempoRefreshMs);
      bindNum('mibCfgCache', cfg.limiteCache);
      bindNum('mibCfgRam', cfg.limiteRamMb);
      bindNum('mibCfgHot', cfg.hotCacheSize);
      const chk = (id, v) => { const el = document.getElementById(id); if (el) el.checked = !!v; };
      chk('mibCfgAuto', cfg.ativarAtualizacaoAutomatica);
      chk('mibCfgStats', cfg.ativarEstatisticas);
      chk('mibCfgBench', cfg.ativarBenchmark);
      chk('mibCfgDev', cfg.modoDesenvolvimento);
      chk('mibCfgAprendizado', cfg.ativarAprendizado);
      chk('mibCfgFuzzy', cfg.ativarFuzzy);
      chk('mibCfgSinonimos', cfg.ativarSinonimos);
      chk('mibCfgAutoCorr', cfg.ativarAutoCorrecao);
      bindNum('mibCfgLevenshtein', cfg.sensibilidadeLevenshtein);
      bindNum('mibCfgHist', cfg.limiteHistorico);
      bindNum('mibCfgRetencao', cfg.tempoRetencaoDias);
      bindNum('mibCfgPref', cfg.limitePreferencia);
    } catch (err) {
      if (typeof global.showNotification === 'function') {
        global.showNotification(err.message || 'Falha ao carregar diagnóstico MIB', 'warning');
      }
    }
  }

  async function executarBenchmarkMib() {
    const out = document.getElementById('mibBenchmarkOut');
    if (out) {
      out.classList.remove('d-none');
      out.textContent = 'Executando benchmark…';
    }
    try {
      const token = localStorage.getItem('token');
      const resp = await fetch(`${global.API_URL}/produtos/mib/benchmark`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ termo: 'arroz', tamanhos: [10, 100, 1000, 10000] })
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      if (out) out.textContent = JSON.stringify(data, null, 2);
      await carregarDiagnosticoMib();
    } catch (err) {
      if (out) out.textContent = err.message || 'Falha no benchmark';
    }
  }

  function rotuloEmpresaOperacionalCfg(empresa) {
    if (!empresa) return '—';
    const nome = String(empresa.nome_fantasia || empresa.razao_social || '').trim();
    const cnpj = String(empresa.cnpj || '').trim();
    if (nome && cnpj) return `${nome} — ${cnpj}`;
    return nome || cnpj || (`Empresa #${empresa.id}`);
  }

  async function popularSelectEmpresaOperacional() {
    const sel = document.getElementById('cfgEmpresaOperacionalId');
    if (!sel) return;
    const salvo = String(sel.getAttribute('data-empresa-salva') || '').trim();
    let lista = [];
    try {
      if (global.CdsEmpresaContexto && typeof global.CdsEmpresaContexto.listarDisponiveis === 'function') {
        lista = await global.CdsEmpresaContexto.listarDisponiveis();
      }
    } catch (_e) {
      lista = [];
    }
    if (!Array.isArray(lista)) lista = [];
    sel.setAttribute('data-qtd-empresas', String(lista.length));
    sel.innerHTML = ['<option value="">Selecione a empresa operacional</option>']
      .concat(lista.map((e) => {
        const id = Number(e && e.id);
        if (!Number.isInteger(id) || id <= 0) return '';
        return `<option value="${id}">${escapeHtml(rotuloEmpresaOperacionalCfg(e))}</option>`;
      }))
      .join('');
    if (salvo && lista.some((e) => Number(e.id) === Number(salvo))) {
      sel.value = String(Number(salvo));
    } else if (lista.length === 1) {
      sel.value = String(Number(lista[0].id));
    } else {
      sel.value = '';
    }
  }

  function aplicarEstadoModoOperacionalGlobal() {
    const selecionado = String(
      document.querySelector('input[name="modoOperacionalGlobal"]:checked')?.value || 'EMPRESA_SIMPLES'
    ).toUpperCase();
    const wrap = document.getElementById('cfgEmpresaOperacionalWrap');
    if (wrap) {
      wrap.classList.toggle('d-none', selecionado !== 'EMPRESA_SIMPLES');
    }
  }

  async function popularSelectPdvEmpresa() {
    const sel = document.getElementById('cfgPdvEmpresaId');
    if (!sel) return;
    const salvo = String(sel.getAttribute('data-empresa-salva') || '').trim();
    let lista = [];
    try {
      if (global.CdsEmpresaContexto && typeof global.CdsEmpresaContexto.listarDisponiveis === 'function') {
        lista = await global.CdsEmpresaContexto.listarDisponiveis();
      }
    } catch (_e) {
      lista = [];
    }
    if (!Array.isArray(lista)) lista = [];
    sel.innerHTML = ['<option value="">Selecione a empresa do PDV</option>']
      .concat(lista.map((e) => {
        const id = Number(e && e.id);
        if (!Number.isInteger(id) || id <= 0) return '';
        return `<option value="${id}">${escapeHtml(rotuloEmpresaOperacionalCfg(e))}</option>`;
      }))
      .join('');
    if (salvo && lista.some((e) => Number(e.id) === Number(salvo))) {
      sel.value = String(Number(salvo));
    } else if (lista.length === 1) {
      sel.value = String(Number(lista[0].id));
    } else {
      sel.value = '';
    }
  }

  function aplicarEstadoPdvModeloEmpresa() {
    const selecionado = String(
      document.querySelector('input[name="pdvModeloEmpresa"]:checked')?.value || 'MULTIPLAS'
    ).toUpperCase();
    const wrap = document.getElementById('cfgPdvEmpresaWrap');
    if (wrap) {
      wrap.classList.toggle('d-none', selecionado !== 'UNICA');
    }
  }

  async function carregarContextosCozinha() {
    const token = localStorage.getItem('token');
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    try {
      const respEmp = await fetch(`${global.API_URL}/empresas/contexto/disponiveis`, { headers });
      const dataEmp = await respEmp.json();
      if (!respEmp.ok) throw new Error(dataEmp.error || dataEmp.mensagem || `HTTP ${respEmp.status}`);
      const empresas = Array.isArray(dataEmp) ? dataEmp
        : (Array.isArray(dataEmp.empresas) ? dataEmp.empresas : []);
      const selEmp = document.getElementById('cozinhaEmpresaContexto');
      if (selEmp) {
        selEmp.innerHTML = empresas.map(e =>
          `<option value="${escapeHtml(String(e.id))}">${escapeHtml(e.nome_fantasia || e.razao_social || `Empresa #${e.id}`)}</option>`
        ).join('');
      }
      const empresaId = selEmp?.value || (empresas[0] && String(empresas[0].id));
      if (empresaId) await carregarUnidadesCozinha(empresaId);
      else if (selEmp) selEmp.innerHTML = '';
    } catch (error) {
      console.warn('[COZINHA] Falha ao carregar contexto:', error);
    }
  }

  async function carregarUnidadesCozinha(empresaId) {
    const selUni = document.getElementById('cozinhaUnidadeContexto');
    if (!empresaId) {
      if (selUni) selUni.innerHTML = '';
      return;
    }
    const token = localStorage.getItem('token');
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const resp = await fetch(`${global.API_URL}/cozinha/unidades-disponiveis?empresa_id=${encodeURIComponent(empresaId)}`, { headers });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || data.mensagem || `HTTP ${resp.status}`);
    const unidades = Array.isArray(data.unidades) ? data.unidades : [];
    if (selUni) {
      selUni.innerHTML = unidades.map(u =>
        `<option value="${escapeHtml(String(u.id))}">${escapeHtml(u.codigo || `Unidade #${u.id}`)}</option>`
      ).join('');
    }
  }

  async function carregarConfiguracaoCozinha() {
    try {
      const token = localStorage.getItem('token');
      const empresaSel = document.getElementById('cozinhaEmpresaContexto')?.value;
      const unidadeSel = document.getElementById('cozinhaUnidadeContexto')?.value;
      if (!empresaSel || !unidadeSel) return;
      const params = new URLSearchParams();
      if (empresaSel) params.set('empresa_id', empresaSel);
      if (unidadeSel) params.set('unidade_id', unidadeSel);
      const resp = await fetch(`${global.API_URL}/cozinha/configuracoes${params.toString() ? `?${params}` : ''}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || data.mensagem || `HTTP ${resp.status}`);
      const cfg = data.config || {};
      const mapa = {
        cozinhaMetaPreparo: 'meta_preparo_minutos',
        cozinhaMetaEspera: 'meta_espera_minutos',
        cozinhaHorarioAbertura: 'horario_abertura',
        cozinhaHorarioFechamento: 'horario_fechamento'
      };
      Object.entries(mapa).forEach(([id, chave]) => {
        const el = document.getElementById(id);
        if (el) el.value = cfg[chave] != null ? String(cfg[chave]) : '';
      });
    } catch (error) {
      console.warn('[COZINHA] Falha ao carregar configuração:', error);
      if (typeof global.showNotification === 'function') {
        global.showNotification(error.message || 'Falha ao carregar configuração da cozinha.', 'danger');
      }
    }
  }

  async function salvarConfiguracaoCozinha() {
    const empresaId = document.getElementById('cozinhaEmpresaContexto')?.value;
    const unidadeId = document.getElementById('cozinhaUnidadeContexto')?.value;
    if (!empresaId || !unidadeId) throw new Error('Selecione uma empresa e uma unidade autorizadas.');
    const payload = { empresa_id: empresaId, unidade_id: unidadeId };
    const campos = {
      meta_preparo_minutos: 'cozinhaMetaPreparo',
      meta_espera_minutos: 'cozinhaMetaEspera',
      horario_abertura: 'cozinhaHorarioAbertura',
      horario_fechamento: 'cozinhaHorarioFechamento'
    };
    Object.entries(campos).forEach(([chave, id]) => {
      const valor = document.getElementById(id)?.value;
      if (valor != null && String(valor).trim() !== '') payload[chave] = valor;
    });
    if (Object.keys(payload).length === 2) {
      throw new Error('Preencha ao menos uma meta ou horário antes de salvar.');
    }
    const token = localStorage.getItem('token');
    const resp = await fetch(`${global.API_URL}/cozinha/configuracoes`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: JSON.stringify(payload)
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || data.mensagem || `HTTP ${resp.status}`);
    await carregarConfiguracaoCozinha();
  }

  function wireShell() {
    document.getElementById('btnVoltarTelaAnteriorCfg')?.addEventListener('click', () => {
      const anterior = global.CDS_ERP_PREVIOUS_PAGE;
      const destino = anterior && anterior !== 'configuracoes-avancadas'
        ? anterior
        : 'configuracoes';
      if (typeof global.loadPage === 'function') global.loadPage(destino);
    });

    document.querySelectorAll('[data-cfg-nav]').forEach((btn) => {
      btn.addEventListener('click', () => ativarCategoria(btn.getAttribute('data-cfg-nav')));
    });

    document.querySelectorAll('input[name="modoOperacionalGlobal"]').forEach((input) => {
      input.addEventListener('change', aplicarEstadoModoOperacionalGlobal);
    });
    aplicarEstadoModoOperacionalGlobal();

    document.querySelectorAll('input[name="pdvModeloEmpresa"]').forEach((input) => {
      input.addEventListener('change', aplicarEstadoPdvModeloEmpresa);
    });
    aplicarEstadoPdvModeloEmpresa();
    popularSelectPdvEmpresa();

    const search = document.getElementById('cdsCfgSearch');
    if (search) {
      let timer = null;
      search.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => pesquisarConfiguracao(search.value), 180);
      });
    }

    document.querySelectorAll('[data-mib-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.getAttribute('data-mib-tab');
        document.querySelectorAll('[data-mib-tab]').forEach((b) => b.classList.toggle('active', b === btn));
        document.getElementById('mibPaneBasico')?.classList.toggle('d-none', tab !== 'basico');
        document.getElementById('mibPaneAvancado')?.classList.toggle('d-none', tab !== 'avancado');
        document.getElementById('mibPaneCognitivo')?.classList.toggle('d-none', tab !== 'cognitivo');
      });
    });
    document.getElementById('btnMibAtualizarDiag')?.addEventListener('click', () => carregarDiagnosticoMib());
    document.getElementById('btnMibBenchmark')?.addEventListener('click', () => executarBenchmarkMib());
    const postMib = async (path, okMsg) => {
      try {
        const token = localStorage.getItem('token');
        const resp = await fetch(`${global.API_URL}${path}`, {
          method: 'POST',
          headers: token ? { Authorization: `Bearer ${token}` } : {}
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        if (typeof global.showNotification === 'function') {
          global.showNotification(okMsg(data), 'success');
        }
        await carregarDiagnosticoMib();
      } catch (err) {
        if (typeof global.showNotification === 'function') {
          global.showNotification(err.message || 'Falha MIB', 'danger');
        }
      }
    };
    document.getElementById('btnMibRefresh')?.addEventListener('click', () => {
      postMib('/produtos/mib/refresh', (d) => `Refresh MIB v${d.versao ?? '—'} (${d.produtos ?? 0} produtos)`);
    });
    document.getElementById('btnMibRecarregarCat')?.addEventListener('click', () => {
      postMib('/produtos/mib/rebuild', (d) => `Rebuild OK (${d.catalogo?.produtos ?? d.produtos ?? 0} produtos)`);
    });
    document.getElementById('btnMibHotRebuild')?.addEventListener('click', () => {
      postMib('/produtos/mib/hotcache/rebuild', (d) => `HotCache ${d.produtos ?? 0} produtos`);
    });
    const salvarConfigMib = async (body, msg) => {
      const token = localStorage.getItem('token');
      const resp = await fetch(`${global.API_URL}/produtos/mib/config`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify(body)
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      if (typeof global.showNotification === 'function') {
        global.showNotification(msg || 'Configuração MIB salva.', 'success');
      }
    };
    document.getElementById('btnMibSalvarConfig')?.addEventListener('click', async () => {
      try {
        await salvarConfigMib({
          tempoRefreshMs: Number(document.getElementById('mibCfgRefresh')?.value) || 400,
          limiteCache: Number(document.getElementById('mibCfgCache')?.value) || 300,
          limiteRamMb: Number(document.getElementById('mibCfgRam')?.value) || 512,
          hotCacheSize: Number(document.getElementById('mibCfgHot')?.value) || 100,
          ativarAtualizacaoAutomatica: !!document.getElementById('mibCfgAuto')?.checked,
          ativarEstatisticas: !!document.getElementById('mibCfgStats')?.checked,
          ativarBenchmark: !!document.getElementById('mibCfgBench')?.checked,
          modoDesenvolvimento: !!document.getElementById('mibCfgDev')?.checked
        });
      } catch (err) {
        if (typeof global.showNotification === 'function') {
          global.showNotification(err.message || 'Falha ao salvar config MIB', 'danger');
        }
      }
    });
    document.getElementById('btnMibSalvarCognitivo')?.addEventListener('click', async () => {
      try {
        await salvarConfigMib({
          ativarAprendizado: !!document.getElementById('mibCfgAprendizado')?.checked,
          ativarFuzzy: !!document.getElementById('mibCfgFuzzy')?.checked,
          ativarSinonimos: !!document.getElementById('mibCfgSinonimos')?.checked,
          ativarAutoCorrecao: !!document.getElementById('mibCfgAutoCorr')?.checked,
          sensibilidadeLevenshtein: Number(document.getElementById('mibCfgLevenshtein')?.value) || 2,
          limiteHistorico: Number(document.getElementById('mibCfgHist')?.value) || 5000,
          tempoRetencaoDias: Number(document.getElementById('mibCfgRetencao')?.value) || 180,
          limitePreferencia: Number(document.getElementById('mibCfgPref')?.value) || 3
        }, 'Configuração cognitiva MIB salva.');
      } catch (err) {
        if (typeof global.showNotification === 'function') {
          global.showNotification(err.message || 'Falha ao salvar config cognitiva', 'danger');
        }
      }
    });
    document.getElementById('btnMibRetrain')?.addEventListener('click', () => {
      postMib('/produtos/mib/retrain', () => 'Retrain MIB concluído');
    });
    document.getElementById('btnMibResetLearn')?.addEventListener('click', () => {
      if (!confirm('Zerar todo o aprendizado do MIB?')) return;
      postMib('/produtos/mib/reset-learning', () => 'Aprendizado MIB resetado');
    });
    document.getElementById('btnCfgAbrirDiagMib')?.addEventListener('click', () => {
      ativarCategoria('diagnostico');
      carregarDiagnosticoMib();
      try {
        document.getElementById('cdsCfgMibDiag')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch { /* ignore */ }
    });
    carregarDiagnosticoMib();

    document.getElementById('btnAbrirConfigFiscalOficial')?.addEventListener('click', () => {
      if (typeof global.loadPage === 'function') global.loadPage('empresas');
    });

    document.getElementById('btnSalvarPoliticaManifestacao')?.addEventListener('click', () => {
      void salvarPoliticaManifestacaoCentro();
    });

    document.getElementById('btnCdsCfgSalvar')?.addEventListener('click', () => {
      if (typeof global.salvarConfiguracoesAvancadas === 'function') {
        Promise.resolve(global.salvarConfiguracoesAvancadas()).then(() => atualizarPainelExecutivo());
        return;
      }
      if (typeof global.showNotification === 'function') {
        global.showNotification(
          'Não foi possível salvar: persistência de configurações avançadas indisponível.',
          'danger'
        );
      }
    });

    document.querySelectorAll('[data-modulo-chave]').forEach((checkbox) => {
      checkbox.addEventListener('change', async (ev) => {
        const input = ev.currentTarget;
        const chave = input.getAttribute('data-modulo-chave');
        const ativo = input.checked === true;
        input.checked = !ativo;
        const token = localStorage.getItem('token');
        const headers = {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        };
        try {
          const planoResp = await fetch(`${global.API_URL}/configuracoes-avancadas/modulos/plano`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ chave, ativo })
          });
          const plano = await planoResp.json();
          if (!planoResp.ok) throw new Error(plano.error || 'Não foi possível calcular as dependências.');
          const jaAtivas = Array.isArray(plano.dependencias_ja_habilitadas)
            ? plano.dependencias_ja_habilitadas.join(', ') : '';
          const aHabilitar = Array.isArray(plano.dependencias_a_habilitar)
            ? plano.dependencias_a_habilitar.join(', ') : '';
          const afetados = Array.isArray(plano.modulo_e_dependentes_afetados)
            ? plano.modulo_e_dependentes_afetados.join(', ') : '';
          const prerequisitosFiscais = Array.isArray(plano.prerequisitos_fiscais)
            ? plano.prerequisitos_fiscais.join(', ') : '';
          let mensagem = ativo
            ? `Habilitar ${plano.modulo_solicitado.label}?`
            : `Desabilitar ${plano.modulo_solicitado.label}?`;
          if (ativo && jaAtivas) mensagem += `\nJá habilitadas: ${jaAtivas}.`;
          if (ativo && aHabilitar) mensagem += `\nTambém serão habilitadas: ${aHabilitar}.`;
          if (ativo && prerequisitosFiscais) {
            mensagem += `\nPré-requisitos fiscais já disponíveis: ${prerequisitosFiscais}.`;
          }
          if (!ativo && afetados) mensagem += `\nMódulos dependentes afetados: ${afetados}.`;
          if (!global.confirm || !global.confirm(mensagem)) return;
          const aplicarResp = await fetch(`${global.API_URL}/configuracoes-avancadas/modulos/aplicar`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ chave, ativo, confirmado: true })
          });
          const resultado = await aplicarResp.json();
          if (!aplicarResp.ok) throw new Error(resultado.error || 'Não foi possível aplicar a alteração.');
          if (typeof global.loadConfiguracoesAvancadas === 'function') {
            global.loadConfiguracoesAvancadas();
          } else {
            input.checked = ativo;
          }
          if (typeof global.showNotification === 'function') {
            global.showNotification(resultado.message || 'Licenciamento atualizado.', 'success');
          }
        } catch (error) {
          input.checked = !ativo;
          if (typeof global.showNotification === 'function') {
            global.showNotification(error.message || 'Falha ao alterar módulo.', 'danger');
          }
        }
      });
    });

    document.getElementById('btnCdsCfgCancelar')?.addEventListener('click', () => {
      if (typeof global.loadConfiguracoesAvancadas === 'function') {
        global.loadConfiguracoesAvancadas();
      }
    });

    document.getElementById('btnCdsCfgRestaurar')?.addEventListener('click', () => {
      if (confirm('Descartar alterações não salvas e recarregar as configurações do servidor?')) {
        if (typeof global.loadConfiguracoesAvancadas === 'function') {
          global.loadConfiguracoesAvancadas();
        }
      }
    });

    const abrirTefLazy = async () => {
      try {
        if (typeof global.abrirConfiguracaoTEF !== 'function' && global.CdsErpLazyLoader) {
          await global.CdsErpLazyLoader.loadFeature('configuracao-tef');
        }
        if (typeof global.abrirConfiguracaoTEF === 'function') global.abrirConfiguracaoTEF();
      } catch (error) {
        console.error('[ERP LAZY] Falha ao carregar configuração TEF:', error);
        if (typeof global.showNotification === 'function') {
          global.showNotification('Não foi possível carregar a configuração TEF.', 'danger');
        }
      }
    };
    document.getElementById('btnAbrirGestaoEmpresas')?.addEventListener('click', () => {
      if (typeof global.loadPage === 'function') global.loadPage('empresas');
    });
    document.getElementById('btnAbrirEmpresasCanalVenda')?.addEventListener('click', () => {
      if (typeof global.loadPage === 'function') global.loadPage('empresas');
    });
    document.getElementById('btnSalvarCozinhaConfiguracao')?.addEventListener('click', async () => {
      try {
        await salvarConfiguracaoCozinha();
        if (typeof global.showNotification === 'function') {
          global.showNotification('Configuração da cozinha salva e versionada.', 'success');
        }
      } catch (error) {
        if (typeof global.showNotification === 'function') {
          global.showNotification(error.message || 'Falha ao salvar configuração da cozinha.', 'danger');
        }
      }
    });
    document.getElementById('cozinhaEmpresaContexto')?.addEventListener('change', async (ev) => {
      try {
        await carregarUnidadesCozinha(ev.target.value);
        await carregarConfiguracaoCozinha();
      } catch (error) {
        console.warn('[COZINHA] Falha ao trocar o contexto:', error);
        if (typeof global.showNotification === 'function') {
          global.showNotification(error.message || 'Falha ao carregar unidades da cozinha.', 'danger');
        }
      }
    });
    document.getElementById('cozinhaUnidadeContexto')?.addEventListener('change', () => {
      void carregarConfiguracaoCozinha();
    });
    void (async () => {
      await carregarContextosCozinha();
      await carregarConfiguracaoCozinha();
    })();
    configurarEventosCanaisVenda();
    document.getElementById('btnSalvarCanalVenda')?.addEventListener('click', salvarCanalVenda);
    document.getElementById('btnRecarregarCanaisVenda')?.addEventListener('click', carregarCanaisVenda);
    carregarCanaisVenda();
    document.getElementById('btnConfiguracaoTEF')?.addEventListener('click', abrirTefLazy);
    document.getElementById('btnConfiguracaoTEFIntegracoes')?.addEventListener('click', abrirTefLazy);
    document.getElementById('btnConfiguracaoRede')?.addEventListener('click', () => {
      if (typeof global.abrirModalConfiguracaoRede === 'function') global.abrirModalConfiguracaoRede();
    });

    let tab = 'empresa';
    try {
      tab = sessionStorage.getItem('cds_cfg_tab') || 'empresa';
    } catch { /* ignore */ }
    const legacyTabs = {
      geral: 'empresa',
      fiscal: 'diagnostico',
      avancado: 'modulosLicenciados',
      aparencia: 'empresa',
      central: 'diagnostico',
      plataforma: 'empresa',
      plataformaFiscal: 'empresa'
    };
    if (legacyTabs[tab]) tab = legacyTabs[tab];
    if (!CATEGORIAS.some((c) => c.id === tab)) tab = 'empresa';
    if (global.__CDS_CFG_FORCE_TAB) {
      let forced = global.__CDS_CFG_FORCE_TAB;
      global.__CDS_CFG_FORCE_TAB = null;
      if (legacyTabs[forced]) forced = legacyTabs[forced];
      if (CATEGORIAS.some((c) => c.id === forced)) tab = forced;
    }
    ativarCategoria(tab);

    const anchor = global.__CDS_CFG_FORCE_ANCHOR;
    global.__CDS_CFG_FORCE_ANCHOR = null;
    if (anchor === 'manifestacao') {
      focarCardManifestacao();
    }
  }

  function renderCentroConfiguracoesCDS(config) {
    global.configuracaoAvancadaServidor = config || {};
    estadoExecutivo.usuario = obterUsuarioNome();

    const html = `
      <div class="cds-cfg" id="cdsCentroConfiguracoes">
        <div class="cds-cfg-hero">
          <h1 class="cds-cfg-hero__title"><i class="fas fa-cogs"></i> Configurações do CDS Sistemas</h1>
          <p class="cds-cfg-hero__sub">Plataforma Inteligente de Gestão · Centro oficial de configuração</p>
          <div class="cds-cfg-hero__meta">
            <span><i class="fas fa-code-branch"></i> Versão <strong id="cdsCfgMetaVersao">1.0.3</strong></span>
            <span><i class="fas fa-building"></i> <strong id="cdsCfgMetaEmpresa">—</strong></span>
            <span><i class="fas fa-user"></i> <strong id="cdsCfgMetaUsuario">${escapeHtml(estadoExecutivo.usuario)}</strong></span>
            <span><i class="fas fa-clock"></i> Última alteração <strong id="cdsCfgMetaAlteracao">—</strong></span>
          </div>
          <div class="cds-cfg-hero__actions">
            <button type="button" class="btn btn-light btn-sm" id="btnCdsCfgSalvar"><i class="fas fa-save"></i> Salvar</button>
            <button type="button" class="btn btn-outline-light btn-sm" id="btnCdsCfgCancelar"><i class="fas fa-undo"></i> Cancelar</button>
            <button type="button" class="btn btn-outline-light btn-sm" id="btnCdsCfgRestaurar"><i class="fas fa-history"></i> Restaurar padrão</button>
            <div class="cds-cfg-search">
              <i class="fas fa-search"></i>
              <input type="search" class="form-control form-control-sm" id="cdsCfgSearch" placeholder="Pesquisar configuração..." autocomplete="off">
            </div>
          </div>
        </div>

        <div id="cdsCfgExecWrap">${renderPainelExecutivo()}</div>

        <form id="formConfigAvancadas" onsubmit="return false;">
          <div class="cds-cfg-shell">
            <nav class="cds-cfg-nav" aria-label="Categorias de configuração">
              <button type="button" class="btn btn-outline-secondary btn-sm w-100 mb-2" id="btnVoltarTelaAnteriorCfg">
                <i class="fas fa-arrow-left me-1"></i> Voltar
              </button>
              ${renderNav('empresa')}
            </nav>
            <div class="cds-cfg-main">${renderPanes(config || {})}</div>
          </div>
        </form>
      </div>
    `;

    $('#page-content').html(html);

    if (typeof global.configurarFormConfigAvancadas === 'function') {
      global.configurarFormConfigAvancadas();
    }
    if (typeof global.aplicarEstadoFormConfigAvancadas === 'function') {
      global.aplicarEstadoFormConfigAvancadas();
    }
    if (typeof global.carregarStatusPixAutomatico === 'function') {
      global.carregarStatusPixAutomatico();
    }

    wireShell();
    void popularSelectEmpresaOperacional();
    void popularSelectPdvEmpresa();
    atualizarPainelExecutivo();
    if (typeof global.setupBackupManualListener === 'function') {
      global.setupBackupManualListener();
    }
    if (typeof global.carregarPastaBackup === 'function') {
      global.carregarPastaBackup();
    }
  }

  global.CATEGORIAS_CDS_CFG = CATEGORIAS;
  global.renderCentroConfiguracoesCDS = renderCentroConfiguracoesCDS;
  global.atualizarPainelExecutivoCentroCfg = atualizarPainelExecutivo;
  global.ativarCategoriaCentroCfg = ativarCategoria;
  global.pesquisarConfiguracaoCentroCfg = pesquisarConfiguracao;
  global.focarCardManifestacaoCentroCfg = focarCardManifestacao;
  global.salvarPoliticaManifestacaoCentroCfg = salvarPoliticaManifestacaoCentro;

  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('cds-empresa-contexto-alterado', () => {
      if (document.getElementById('cdsCfgExecWrap')) atualizarPainelExecutivo();
    });
  }
})(typeof window !== 'undefined' ? window : global);

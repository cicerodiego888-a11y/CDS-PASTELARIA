const fs = require('fs');
const path = require('path');
const {
  validarModoOperacaoVenda,
  DEFAULT_MODO_OPERACAO_VENDA
} = require('../motores/muv/contratos');
const {
  validarModoOperacionalGlobal,
  DEFAULT_MODO_OPERACIONAL_GLOBAL,
  ModoOperacionalGlobal,
  CODIGO_MODO_OPERACIONAL_GLOBAL_INVALIDO
} = require('../core/modo-operacional/contratos');
const {
  modoGlobalParaModoVenda,
  modoVendaParaModoGlobal,
  sincronizarModoOperacaoVendaLegado
} = require('../core/modo-operacional/compatibilidadeModoVenda');
const { normalizarEmpresaOperacionalId } = require('../core/modo-operacional/PoliticaEmpresaSimples');

const DEFAULT_PDV_MODELO_EMPRESA = 'MULTIPLAS';
const PDV_MODELOS_EMPRESA = Object.freeze(['MULTIPLAS', 'UNICA']);

const CATALOGO_MODULOS_LICENCIADOS = Object.freeze([
  { chave: 'modulo_pdv', recurso: 'pdv', label: 'PDV', grupo: 'Comercial', depende: [] },
  { chave: 'modulo_historico_vendas', recurso: 'historicoVendas', label: 'Histórico de Vendas', grupo: 'Comercial', depende: ['pdv'] },
  { chave: 'modulo_pedidos', recurso: 'pedidos', label: 'Pedidos', grupo: 'Comercial', depende: ['expedicao'] },
  { chave: 'habilitar_expedicao', recurso: 'expedicao', label: 'Expedição', grupo: 'Comercial', depende: [] },
  { chave: 'habilitar_vendas_entrega', recurso: 'vendasEntrega', label: 'Entregas', grupo: 'Comercial', depende: ['expedicao'] },
  { chave: 'modulo_nfe', recurso: 'nfe', label: 'NF-e', grupo: 'Fiscal', depende: ['fiscal'] },
  { chave: 'modulo_nfce', recurso: 'nfce', label: 'NFC-e', grupo: 'Fiscal', depende: ['fiscal'] },
  { chave: 'modulo_compra_facil', recurso: 'compraFacil', label: 'Compra Fácil', grupo: 'Suprimentos', depende: [] },
  { chave: 'modulo_marketplace', recurso: 'marketplace', label: 'Marketplace', grupo: 'Comercial', depende: [] },
  { chave: 'modulo_crm', recurso: 'crm', label: 'CRM', grupo: 'Cadastros', depende: [] },
  { chave: 'modulo_dashboard', recurso: 'dashboard', label: 'Dashboard', grupo: 'Painel', depende: [] },
  { chave: 'modulo_mis', recurso: 'mis', label: 'MIS', grupo: 'Painel', depende: [] },
  { chave: 'modulo_monitoramento', recurso: 'monitoring', label: 'Central de Monitoramento', grupo: 'Painel', depende: ['fiscal'] },
  { chave: 'modulo_produtos', recurso: 'produtos', label: 'Produtos', grupo: 'Suprimentos', depende: [] },
  { chave: 'modulo_insumos', recurso: 'insumos', label: 'Insumos', grupo: 'Suprimentos', depende: ['produtos'] },
  { chave: 'modulo_categorias', recurso: 'categorias', label: 'Categorias', grupo: 'Suprimentos', depende: ['produtos'] },
  { chave: 'modulo_compras', recurso: 'compras', label: 'Compras', grupo: 'Suprimentos', depende: [] },
  { chave: 'modulo_central_entradas', recurso: 'centralEntradas', label: 'Central de Entradas', grupo: 'Suprimentos', depende: ['fiscal'] },
  { chave: 'modulo_contagem_estoque', recurso: 'contagemEstoque', label: 'Contagem Física', grupo: 'Estoque', depende: [] },
  { chave: 'modulo_financeiro', recurso: 'financeiro', label: 'Financeiro', grupo: 'Financeiro', depende: [] },
  { chave: 'modulo_contas_bancarias', recurso: 'contasBancarias', label: 'Contas Bancárias', grupo: 'Financeiro', depende: ['financeiro'] },
  { chave: 'modulo_multi_caixa', recurso: 'multiCaixa', label: 'Gerenciar Caixas', grupo: 'Financeiro', depende: [] },
  { chave: 'modulo_mesas', recurso: 'mesas', label: 'Controle de Mesas', grupo: 'Comercial', depende: ['pedidos'] },
  { chave: 'modulo_cozinha_kds', recurso: 'cozinhaKds', label: 'Cozinha (KDS)', grupo: 'Comercial', depende: ['pedidos'] },
  { chave: 'modulo_central_faturamento', recurso: 'centralFaturamento', label: 'Central de Faturamento', grupo: 'Comercial', depende: ['nfe', 'expedicao'] },
  { chave: 'modulo_caixa', recurso: 'caixa', label: 'Fechamento de Caixa', grupo: 'Comercial', depende: [] },
  { chave: 'modulo_clientes', recurso: 'clientes', label: 'Clientes', grupo: 'Cadastros', depende: [] },
  { chave: 'modulo_fornecedores', recurso: 'fornecedores', label: 'Fornecedores', grupo: 'Cadastros', depende: [] },
  { chave: 'modulo_central_contabil', recurso: 'centralContabil', label: 'Central Contábil', grupo: 'Fiscal', depende: ['fiscal'] },
  { chave: 'modulo_usuarios', recurso: 'usuarios', label: 'Usuários', grupo: 'Sistema', depende: [] },
  { chave: 'modulo_assinatura', recurso: 'licenca', label: 'Assinatura', grupo: 'Sistema', depende: [] },
  { chave: 'modulo_auditoria', recurso: 'auditoria', label: 'Auditoria', grupo: 'Sistema', depende: [] },
  { chave: 'modulo_observabilidade', recurso: 'observabilidade', label: 'Observabilidade', grupo: 'Sistema', depende: [] },
  { chave: 'modulo_central_equipamentos', recurso: 'centralEquipamentos', label: 'Central de Equipamentos', grupo: 'Equipamentos', depende: [] },
  { chave: 'modulo_laboratorio_equipamentos', recurso: 'laboratorioEquipamentos', label: 'Laboratório de Equipamentos', grupo: 'Equipamentos', depende: ['centralEquipamentos'] },
  { chave: 'modulo_enviar_balanca', recurso: 'enviarProdutosBalanca', label: 'Enviar Produtos para Balança', grupo: 'Equipamentos', depende: ['centralEquipamentos', 'produtos'] },
  { chave: 'modulo_central_diagnostico', recurso: 'centralDiagnostico', label: 'Saúde da Central', grupo: 'Fiscal', depende: ['fiscal'] },
  { chave: 'modulo_dfe_auditoria', recurso: 'dfeAuditoria', label: 'Auditoria DF-e', grupo: 'Fiscal', depende: ['fiscal'] },
  { chave: 'modulo_configuracoes_avancadas', recurso: 'configuracoesAvancadas', label: 'Centro de Configurações', grupo: 'Sistema', depende: [] },
  { chave: 'modulo_mib_analytics', recurso: 'mibAnalytics', label: 'MIB Analytics', grupo: 'Inteligência', depende: [] },
  { chave: 'modulo_enterprise_search', recurso: 'enterpriseSearch', label: 'Enterprise Search', grupo: 'Inteligência', depende: [] },
  { chave: 'modulo_knowledge_center', recurso: 'knowledgeCenter', label: 'Knowledge Center', grupo: 'Inteligência', depende: [] },
  { chave: 'modulo_cip_insights', recurso: 'cipInsights', label: 'CIP Insights', grupo: 'Inteligência', depende: [] },
  { chave: 'modulo_cds_copiloto', recurso: 'cdsCopiloto', label: 'CDS Copiloto', grupo: 'Inteligência', depende: [] }
]);

function detectarCicloDependenciasCatalogo() {
  const porRecurso = new Map(CATALOGO_MODULOS_LICENCIADOS.map((item) => [item.recurso, item]));
  const visitados = new Set();
  const pilha = new Set();
  const caminho = [];

  function visitar(recurso) {
    if (pilha.has(recurso)) {
      const inicio = caminho.indexOf(recurso);
      return caminho.slice(inicio).concat(recurso);
    }
    if (visitados.has(recurso)) return null;
    pilha.add(recurso);
    caminho.push(recurso);
    const item = porRecurso.get(recurso);
    for (const dep of item?.depende || []) {
      if (porRecurso.has(dep)) {
        const ciclo = visitar(dep);
        if (ciclo) return ciclo;
      }
    }
    caminho.pop();
    pilha.delete(recurso);
    visitados.add(recurso);
    return null;
  }

  for (const item of CATALOGO_MODULOS_LICENCIADOS) {
    const ciclo = visitar(item.recurso);
    if (ciclo) return ciclo;
  }
  return null;
}

function validarCatalogoDependencias() {
  const ciclo = detectarCicloDependenciasCatalogo();
  if (ciclo) {
    const err = new Error(`Ciclo de dependências detectado: ${ciclo.join(' -> ')}`);
    err.code = 'MODULOS_DEPENDENCIA_CICLO';
    err.ciclo = ciclo;
    throw err;
  }
}

function obterModuloCatalogoPorChave(chave) {
  return CATALOGO_MODULOS_LICENCIADOS.find((item) => item.chave === chave) || null;
}

function estadoModuloCatalogo(item, cfg) {
  if (!item) return false;
  return getRecursos(cfg).recursos[item.recurso] === true;
}

function fecharDependenciasRecursivas(recursoRaiz) {
  const porRecurso = new Map(CATALOGO_MODULOS_LICENCIADOS.map((item) => [item.recurso, item]));
  const resultado = new Set();
  function visitar(recurso) {
    if (resultado.has(recurso)) return;
    resultado.add(recurso);
    const item = porRecurso.get(recurso);
    for (const dep of item?.depende || []) {
      if (porRecurso.has(dep)) visitar(dep);
    }
  }
  visitar(recursoRaiz);
  return Array.from(resultado);
}

function fecharDependentesRecursivos(recursoRaiz) {
  const porDependencia = new Map();
  for (const item of CATALOGO_MODULOS_LICENCIADOS) {
    for (const dep of item.depende || []) {
      if (!porDependencia.has(dep)) porDependencia.set(dep, []);
      porDependencia.get(dep).push(item.recurso);
    }
  }
  const resultado = new Set();
  function visitar(recurso) {
    if (resultado.has(recurso)) return;
    resultado.add(recurso);
    for (const dependente of porDependencia.get(recurso) || []) visitar(dependente);
  }
  visitar(recursoRaiz);
  return Array.from(resultado);
}

function montarPlanoMudancaModulo(chave, ativo, cfgAtual) {
  validarCatalogoDependencias();
  const item = obterModuloCatalogoPorChave(chave);
  if (!item) {
    const err = new Error('Módulo não encontrado no catálogo oficial.');
    err.code = 'MODULO_CATALOGO_INEXISTENTE';
    throw err;
  }
  const atual = cfgAtual || readConfig();
  const habilitar = ativo === true;
  const recursosAfetados = habilitar
    ? fecharDependenciasRecursivas(item.recurso)
    : fecharDependentesRecursivos(item.recurso);
  const porRecurso = new Map(CATALOGO_MODULOS_LICENCIADOS.map((modulo) => [modulo.recurso, modulo]));
  const prerequisitosFiscais = [];
  if (habilitar) {
    for (const recurso of recursosAfetados) {
      const modulo = porRecurso.get(recurso);
      if (modulo?.depende?.includes('fiscal')) prerequisitosFiscais.push(modulo.label);
    }
  }
  const fiscalDisponivel = capacidadeFiscalDisponivel(atual);
  if (habilitar && prerequisitosFiscais.length > 0 && !fiscalDisponivel) {
    const err = new Error(
      `Pré-requisito fiscal não atendido para: ${prerequisitosFiscais.join(', ')}. `
      + 'Configure uma implantação ERP_FISCAL ou ERP_MULTICAIXA; o sistema não altera a configuração fiscal automaticamente.'
    );
    err.code = 'MODULO_PREREQUISITO_FISCAL_NAO_ATENDIDO';
    err.modulos = prerequisitosFiscais;
    throw err;
  }
  const alteracoes = [];
  for (const recurso of recursosAfetados) {
    const modulo = porRecurso.get(recurso);
    if (!modulo) continue;
    const estadoAtual = estadoModuloCatalogo(modulo, atual);
    if (estadoAtual !== habilitar) {
      alteracoes.push({
        chave: modulo.chave,
        recurso: modulo.recurso,
        label: modulo.label,
        estado: habilitar
      });
    }
  }
  return {
    modulo_solicitado: { chave: item.chave, recurso: item.recurso, label: item.label, estado: habilitar },
    prerequisitos_fiscais: prerequisitosFiscais,
    prerequisito_fiscal_disponivel: habilitar ? fiscalDisponivel : null,
    dependencias_ja_habilitadas: habilitar
      ? recursosAfetados.filter((recurso) => estadoModuloCatalogo(porRecurso.get(recurso), atual)).map((recurso) => porRecurso.get(recurso).label)
      : [],
    dependencias_a_habilitar: habilitar
      ? alteracoes.filter((alteracao) => alteracao.estado && alteracao.recurso !== item.recurso).map((alteracao) => alteracao.label)
      : [],
    modulo_e_dependentes_afetados: !habilitar
      ? recursosAfetados.map((recurso) => porRecurso.get(recurso)?.label).filter(Boolean)
      : [],
    alteracoes
  };
}

function aplicarPlanoMudancaModulo(chave, ativo, confirmado = false) {
  if (confirmado !== true) {
    const err = new Error('Confirmação explícita do Super Admin é obrigatória.');
    err.code = 'MODULOS_MUDANCA_SEM_CONFIRMACAO';
    throw err;
  }
  const atual = readConfig();
  const plano = montarPlanoMudancaModulo(chave, ativo === true, atual);
  const patch = {};
  for (const alteracao of plano.alteracoes) {
    patch[alteracao.chave] = alteracao.estado;
  }
  if (chave === 'habilitar_expedicao') patch.habilitar_faturamento = ativo === true;
  if (chave === 'habilitar_faturamento') patch.habilitar_expedicao = ativo === true;
  if (chave === 'habilitar_vendas_entrega') patch.habilitar_vendas_entrega = ativo === true;
  if (Object.keys(patch).length === 0) return { plano, config: atual };
  const salvo = saveConfig(Object.assign({}, atual, patch), {
    alteracaoLicenciamentoAutorizada: true,
    confirmado: true
  });
  return { plano, config: salvo };
}

function capacidadeFiscalDisponivel(cfg) {
  const tipo = String(cfg?.tipoImplantacao || '').toUpperCase();
  return tipo === 'ERP_FISCAL' || tipo === 'ERP_MULTICAIXA';
}

function chavesLicenciamentoPayload(payload) {
  const encontradas = [];
  if (!payload || typeof payload !== 'object') return encontradas;
  const aliases = new Set([
    'habilitar_vendas_entrega',
    'habilitar_expedicao',
    'habilitar_faturamento'
  ]);
  for (const item of CATALOGO_MODULOS_LICENCIADOS) aliases.add(item.chave);
  for (const chave of aliases) {
    if (Object.prototype.hasOwnProperty.call(payload, chave)) encontradas.push(chave);
  }
  return Array.from(new Set(encontradas));
}

function bloquearAlteracaoLicenciamentoGenerica(payload, atual = null) {
  const chaves = chavesLicenciamentoPayload(payload);
  if (chaves.length === 0) return;
  if (atual && typeof atual === 'object') {
    const alteradas = chaves.filter((chave) => {
      if (!Object.prototype.hasOwnProperty.call(payload, chave)) return false;
      if (!Object.prototype.hasOwnProperty.call(atual, chave)) return payload[chave] !== undefined;
      return payload[chave] !== atual[chave];
    });
    if (alteradas.length === 0) return;
    chaves.splice(0, chaves.length, ...alteradas);
  }
  const err = new Error(
    'Alterações de módulos licenciados não são permitidas neste endpoint. Use /modulos/plano e /modulos/aplicar.'
  );
  err.code = 'MODULOS_BYPASS_ENDPOINT_BLOQUEADO';
  err.chaves = chaves;
  throw err;
}

function normalizarPdvModeloEmpresa(valor) {
  if (valor === null || valor === undefined || String(valor).trim() === '') {
    return DEFAULT_PDV_MODELO_EMPRESA;
  }
  const normalizado = String(valor).toUpperCase().trim();
  if (!PDV_MODELOS_EMPRESA.includes(normalizado)) {
    const err = new Error('pdv_modelo_empresa inválido. Use MULTIPLAS ou UNICA.');
    err.code = 'PDV_MODELO_EMPRESA_INVALIDO';
    throw err;
  }
  return normalizado;
}

function normalizarPdvEmpresaId(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  const n = Number(valor);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

const LEGACY_CONFIG_PATH = path.join(__dirname, '..', '..', 'config', 'configuracoes.json');
const LEGACY_ELECTRON_PATHS = [
  path.join(__dirname, '..', '..', 'storage', 'config-servidor.json'),
  path.join(__dirname, '..', 'storage', 'config-servidor.json')
];

const MENSAGEM_RENOVACAO_PADRAO =
  'Sua assinatura do CDS Sistemas expira em {dias} dias.';

const DEFAULT = {
  tipoImplantacao: 'ERP_SEM_FISCAL',
  modoOperacao: 'LOCAL',
  ipServidor: '',
  porta: 3001,
  modo_confirmacao_fiscal: 'TEF',
  // Sprint 1 — módulo opcional (default OFF; zero impacto no PDV)
  habilitar_vendas_entrega: false,
  // Comercial — Expedição (Pedido → Venda via Núcleo). Independente de fiscal/NF-e/NFC-e.
  // habilitar_faturamento: chave legada (mesmo valor); NÃO significa módulo fiscal.
  habilitar_expedicao: false,
  habilitar_faturamento: false,
  // Sprint 3.9 — Módulos Licenciados (null = herda do tipo de implantação)
  modulo_pdv: true,
  modulo_pedidos: null,
  modulo_nfe: null,
  modulo_nfce: null,
  modulo_historico_vendas: null,
  modulo_compra_facil: false,
  modulo_marketplace: false,
  modulo_crm: false,
  modulo_dashboard: true,
  modulo_mis: true,
  modulo_monitoramento: true,
  modulo_produtos: true,
  modulo_insumos: true,
  modulo_categorias: true,
  modulo_compras: true,
  modulo_central_entradas: true,
  modulo_contagem_estoque: true,
  modulo_financeiro: true,
  modulo_contas_bancarias: true,
  modulo_multi_caixa: true,
  modulo_mesas: true,
  modulo_cozinha_kds: true,
  modulo_central_faturamento: true,
  modulo_caixa: true,
  modulo_clientes: true,
  modulo_fornecedores: true,
  modulo_central_contabil: true,
  modulo_usuarios: true,
  modulo_assinatura: true,
  modulo_auditoria: true,
  modulo_observabilidade: true,
  modulo_central_equipamentos: true,
  modulo_laboratorio_equipamentos: true,
  modulo_enviar_balanca: true,
  modulo_central_diagnostico: true,
  modulo_dfe_auditoria: true,
  modulo_configuracoes_avancadas: true,
  modulo_mib_analytics: true,
  modulo_enterprise_search: true,
  modulo_knowledge_center: true,
  modulo_cip_insights: true,
  modulo_cds_copiloto: true,
  // Sprint 3.1 — impressão inteligente
  imprimir_comprovante_entrega: true,
  imprimir_comprovante_prestacao: true,
  imprimir_danfe_nfce_entrega: true,
  imprimir_cupom_nao_fiscal_entrega: false,
  // Sprint 3.1 — alertas (horas)
  entrega_alerta_horas_aguardando: 2,
  entrega_alerta_horas_reserva: 4,
  entrega_alerta_horas_parado: 3,
  // Sprint 3.8A/B/C — MIDP V1 (política única PRESERVAR DINHEIRO quando ativar_midp=true)
  ativar_midp: false,
  // RC8.2 — MPFC (política fiscal comercial; default FIXA = comportamento atual)
  mpfc_modo: 'FIXA',
  mpfc_percentual_dinheiro_fiscal: 0,
  mpfc_margem_minima_sobre_custo: 20,
  mpfc_nunca_vender_abaixo_margem: false,
  // Sprint 3.9 — Licenciamento CDS (aviso no login; sem bloqueio novo)
  licenca_dias_aviso: 3,
  licenca_chave_pix: '',
  licenca_whatsapp_url: '',
  licenca_mensagem_renovacao: MENSAGEM_RENOVACAO_PADRAO,
  // Hotfix RC1.3 — plano exibido na Barra de Status (opcional; senão deriva do tipo)
  licenca_plano: '',
  // Sprint 04.02 — Motor Universal de Vendas (compatibilidade; derivado do modo global)
  modo_operacao_venda: DEFAULT_MODO_OPERACAO_VENDA,
  // Sprint 05.38.B — Modo Operacional Global oficial da instalação
  modo_operacional_global: DEFAULT_MODO_OPERACIONAL_GLOBAL,
  empresa_operacional_id: null,
  // CDS-PDV-EMPRESA-UNICA-02 — modelo exclusivo do PDV (independente do global)
  pdv_modelo_empresa: DEFAULT_PDV_MODELO_EMPRESA,
  pdv_empresa_id: null
};

const TIPOS = ['ERP_SEM_FISCAL', 'ERP_FISCAL', 'ERP_MULTICAIXA'];
const MODOS = ['LOCAL', 'CLIENTE_SERVIDOR'];
const MODOS_CONFIRMACAO_FISCAL = ['TEF', 'MANUAL'];

function getDbDir() {
  return process.env.DB_DIR || path.join(
    process.env.PROGRAMDATA || 'C:\\ProgramData',
    'MercantilFiscal',
    'dados'
  );
}

function getPersistentConfigDir() {
  const dir = path.join(getDbDir(), 'config');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function getConfigPath() {
  return path.join(getPersistentConfigDir(), 'configuracoes.json');
}

function getElectronConfigPath() {
  return path.join(getPersistentConfigDir(), 'config-servidor.json');
}

function getRecoveryFlagPath() {
  return path.join(getPersistentConfigDir(), 'forcar-modo-local.flag');
}

function criarFlagForcarModoLocal() {
  ensureConfigFile();
  const flagPath = getRecoveryFlagPath();
  fs.writeFileSync(flagPath, new Date().toISOString(), 'utf8');
  return flagPath;
}

function consumirFlagForcarModoLocal() {
  const flagPath = getRecoveryFlagPath();
  if (!fs.existsSync(flagPath)) return false;
  try {
    fs.unlinkSync(flagPath);
  } catch (e) {
    console.warn('Não foi possível remover flag de recuperação:', e.message);
  }
  voltarModoLocalEstacao();
  console.log('Recuperação: modo local aplicado via flag de emergência.');
  return true;
}

function readJsonFile(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8') || '{}');
  } catch (e) {
    console.warn(`Não foi possível ler ${filePath}:`, e.message);
    return null;
  }
}

function readLegacyElectronConfig() {
  for (const legacyPath of LEGACY_ELECTRON_PATHS) {
    const data = readJsonFile(legacyPath);
    if (data?.modo === 'cliente' && data.ipServidor) {
      return data;
    }
  }
  return null;
}

function buildConfigFromLegacyElectron(legacyElectron, baseConfig = {}) {
  const base = normalizeConfig(baseConfig);
  return normalizeConfig({
    tipoImplantacao: base.tipoImplantacao === 'ERP_SEM_FISCAL' ? 'ERP_MULTICAIXA' : base.tipoImplantacao,
    modoOperacao: 'CLIENTE_SERVIDOR',
    ipServidor: legacyElectron.ipServidor,
    porta: legacyElectron.porta || base.porta || DEFAULT.porta
  });
}

function migrateLegacyConfig() {
  const configPath = getConfigPath();

  if (fs.existsSync(configPath)) {
    return;
  }

  const legacyConfig = readJsonFile(LEGACY_CONFIG_PATH);
  if (legacyConfig) {
    const normalized = normalizeConfig(legacyConfig);
    fs.writeFileSync(configPath, JSON.stringify(normalized, null, 2), 'utf8');
    syncElectronConfig(normalized);
    console.log('Configuração migrada de', LEGACY_CONFIG_PATH, 'para', configPath);
    return;
  }

  const legacyElectron = readLegacyElectronConfig();
  if (legacyElectron) {
    const migrated = buildConfigFromLegacyElectron(legacyElectron);
    fs.writeFileSync(configPath, JSON.stringify(migrated, null, 2), 'utf8');
    syncElectronConfig(migrated);
    console.log('Configuração de rede migrada do arquivo legado para:', configPath);
    return;
  }

  fs.writeFileSync(configPath, JSON.stringify(DEFAULT, null, 2), 'utf8');
  syncElectronConfig(DEFAULT);
}

function ensureConfigFile() {
  migrateLegacyConfig();
  const configPath = getConfigPath();
  if (!fs.existsSync(configPath)) {
    fs.writeFileSync(configPath, JSON.stringify(DEFAULT, null, 2), 'utf8');
    syncElectronConfig(DEFAULT);
  }
  bootstrapModoOperacaoVenda();
  bootstrapModoOperacionalGlobal();
}

/**
 * Sprint 04.02 — idempotente. Insere modo_operacao_venda = EMPRESA_UNICA
 * somente se a chave estiver ausente ou vazia. Nunca sobrescreve MULTIEMPRESA
 * nem um valor já persistido (inclusive inválido — a leitura oficial denuncia).
 */
function bootstrapModoOperacaoVenda() {
  const configPath = getConfigPath();
  if (!fs.existsSync(configPath)) {
    const dir = path.dirname(configPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify(DEFAULT, null, 2), 'utf8');
    return DEFAULT.modo_operacao_venda;
  }

  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(configPath, 'utf8') || '{}');
  } catch (e) {
    console.warn('bootstrapModoOperacaoVenda: arquivo ilegível, não sobrescreve:', e.message);
    return DEFAULT.modo_operacao_venda;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return DEFAULT.modo_operacao_venda;
  }

  if (Object.prototype.hasOwnProperty.call(parsed, 'modo_operacao_venda')) {
    const raw = parsed.modo_operacao_venda;
    if (raw !== null && raw !== undefined && String(raw).trim() !== '') {
      return raw;
    }
  }

  parsed.modo_operacao_venda = DEFAULT.modo_operacao_venda;
  fs.writeFileSync(configPath, JSON.stringify(parsed, null, 2), 'utf8');
  return DEFAULT.modo_operacao_venda;
}

function lerModoOperacaoVendaPersistido() {
  bootstrapModoOperacaoVenda();
  const parsed = readJsonFile(getConfigPath()) || {};
  if (!Object.prototype.hasOwnProperty.call(parsed, 'modo_operacao_venda')
      || parsed.modo_operacao_venda == null
      || String(parsed.modo_operacao_venda).trim() === '') {
    return DEFAULT.modo_operacao_venda;
  }
  return validarModoOperacaoVenda(parsed.modo_operacao_venda);
}

/**
 * Sprint 05.38.B — bootstrap idempotente do modo operacional global.
 * Migra de modo_operacao_venda legado quando a chave global estiver ausente.
 */
function bootstrapModoOperacionalGlobal() {
  const configPath = getConfigPath();
  if (!fs.existsSync(configPath)) {
    return DEFAULT.modo_operacional_global;
  }

  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(configPath, 'utf8') || '{}');
  } catch (e) {
    console.warn('bootstrapModoOperacionalGlobal: arquivo ilegível:', e.message);
    return DEFAULT.modo_operacional_global;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return DEFAULT.modo_operacional_global;
  }

  let alterou = false;

  if (Object.prototype.hasOwnProperty.call(parsed, 'modo_operacional_global')) {
    const raw = parsed.modo_operacional_global;
    if (raw !== null && raw !== undefined && String(raw).trim() !== '') {
      try {
        parsed.modo_operacional_global = validarModoOperacionalGlobal(raw);
      } catch (e) {
        return parsed.modo_operacional_global;
      }
    }
  }

  if (!Object.prototype.hasOwnProperty.call(parsed, 'modo_operacional_global')
      || parsed.modo_operacional_global == null
      || String(parsed.modo_operacional_global).trim() === '') {
    try {
      const legadoValidado = validarModoOperacaoVenda(parsed.modo_operacao_venda);
      parsed.modo_operacional_global = modoVendaParaModoGlobal(legadoValidado);
      alterou = true;
    } catch (e) {
      return parsed.modo_operacional_global || DEFAULT.modo_operacional_global;
    }
  }

  const modoGlobal = validarModoOperacionalGlobal(parsed.modo_operacional_global);
  const modoVendaSync = sincronizarModoOperacaoVendaLegado(modoGlobal);
  if (parsed.modo_operacao_venda !== modoVendaSync) {
    parsed.modo_operacao_venda = modoVendaSync;
    alterou = true;
  }

  if (!Object.prototype.hasOwnProperty.call(parsed, 'empresa_operacional_id')) {
    parsed.empresa_operacional_id = null;
    alterou = true;
  }

  if (alterou) {
    fs.writeFileSync(configPath, JSON.stringify(parsed, null, 2), 'utf8');
  }

  return modoGlobal;
}

function lerModoOperacionalGlobalPersistido() {
  bootstrapModoOperacionalGlobal();
  const parsed = readJsonFile(getConfigPath()) || {};
  if (Object.prototype.hasOwnProperty.call(parsed, 'modo_operacional_global')
      && parsed.modo_operacional_global != null
      && String(parsed.modo_operacional_global).trim() !== '') {
    return validarModoOperacionalGlobal(parsed.modo_operacional_global);
  }
  if (Object.prototype.hasOwnProperty.call(parsed, 'modo_operacao_venda')
      && parsed.modo_operacao_venda != null
      && String(parsed.modo_operacao_venda).trim() !== '') {
    return modoVendaParaModoGlobal(validarModoOperacaoVenda(parsed.modo_operacao_venda));
  }
  return DEFAULT.modo_operacional_global;
}

/**
 * Leitura oficial do modo operacional global da instalação.
 */
function obterModoOperacionalGlobal(cfg) {
  if (cfg != null && typeof cfg === 'object') {
    if (Object.prototype.hasOwnProperty.call(cfg, 'modo_operacional_global')) {
      return validarModoOperacionalGlobal(cfg.modo_operacional_global);
    }
    if (Object.prototype.hasOwnProperty.call(cfg, 'modo_operacao_venda')) {
      return modoVendaParaModoGlobal(validarModoOperacaoVenda(cfg.modo_operacao_venda));
    }
  }
  return lerModoOperacionalGlobalPersistido();
}

/**
 * Leitura oficial do modo de venda (compatibilidade MUV).
 * Derivado do modo operacional global; valor legado inválido → MODO_OPERACAO_VENDA_INVALIDO.
 */
function obterModoOperacaoVenda(cfg) {
  try {
    return modoGlobalParaModoVenda(obterModoOperacionalGlobal(cfg));
  } catch (err) {
    if (err && err.code === CODIGO_MODO_OPERACIONAL_GLOBAL_INVALIDO) {
      const wrapped = new Error(err.message);
      wrapped.code = 'MODO_OPERACAO_VENDA_INVALIDO';
      throw wrapped;
    }
    throw err;
  }
}

function obterEmpresaOperacionalId(cfg) {
  if (cfg != null && typeof cfg === 'object'
      && Object.prototype.hasOwnProperty.call(cfg, 'empresa_operacional_id')) {
    return normalizarEmpresaOperacionalId(cfg.empresa_operacional_id);
  }
  const parsed = readJsonFile(getConfigPath()) || {};
  return normalizarEmpresaOperacionalId(parsed.empresa_operacional_id);
}

function validarAlteracaoModoOperacionalGlobal(atual, novoModo, confirmacao) {
  const atualNorm = validarModoOperacionalGlobal(atual);
  const novoNorm = validarModoOperacionalGlobal(novoModo);
  if (atualNorm === novoNorm) {
    return { alterou: false, modo: novoNorm };
  }
  if (confirmacao !== true) {
    const err = new Error(
      'Alterar o modo operacional exige confirmação explícita (confirmacao_modo_operacional: true).'
    );
    err.code = 'MODO_OPERACIONAL_ALTERACAO_REQUER_CONFIRMACAO';
    err.details = {
      modo_atual: atualNorm,
      modo_novo: novoNorm,
      aviso: 'Alterar o modo operacional pode modificar a forma como os módulos organizam os dados empresariais.'
    };
    throw err;
  }
  return { alterou: true, modo: novoNorm };
}

function normalizeModoOperacaoVendaCampo(valor) {
  if (valor === undefined || valor === null || valor === '') {
    return DEFAULT.modo_operacao_venda;
  }
  return String(valor).toUpperCase().trim();
}

function normalizePadraoFiscal(obj) {
  const origem = obj?.origem_padrao;
  return {
    cfop_padrao: obj?.cfop_padrao !== undefined && obj?.cfop_padrao !== null
      ? String(obj.cfop_padrao).trim()
      : '',
    csosn_padrao: obj?.csosn_padrao !== undefined && obj?.csosn_padrao !== null
      ? String(obj.csosn_padrao).trim()
      : '',
    origem_padrao: origem !== undefined && origem !== null
      ? String(origem).trim()
      : '',
    cest_padrao: obj?.cest_padrao !== undefined && obj?.cest_padrao !== null
      ? String(obj.cest_padrao).trim()
      : '',
    entrada_bonificacao_cfop_padrao: obj?.entrada_bonificacao_cfop_padrao !== undefined
      ? String(obj.entrada_bonificacao_cfop_padrao || '5910').trim()
      : '5910',
    entrada_bonificacao_csosn_padrao: obj?.entrada_bonificacao_csosn_padrao !== undefined
      ? String(obj.entrada_bonificacao_csosn_padrao || '').trim()
      : '',
    entrada_bonificacao_natureza: obj?.entrada_bonificacao_natureza !== undefined
      ? String(obj.entrada_bonificacao_natureza || 'Bonificação recebida').trim()
      : 'Bonificação recebida',
    entrada_bonificacao_atualizar_custo: normalizeBoolFlag(
      obj?.entrada_bonificacao_atualizar_custo,
      false
    ),
    entrada_bonificacao_gerar_estoque: normalizeBoolFlag(
      obj?.entrada_bonificacao_gerar_estoque,
      true
    )
  };
}

function normalizeModoConfirmacaoFiscal(valor) {
  const modo = String(valor || DEFAULT.modo_confirmacao_fiscal).toUpperCase().trim();
  return modo === 'MANUAL' ? 'MANUAL' : 'TEF';
}

function normalizeBoolFlag(valor, padrao = false) {
  if (valor === true || valor === 1 || valor === '1') return true;
  if (valor === false || valor === 0 || valor === '0') return false;
  const s = String(valor ?? '').trim().toLowerCase();
  if (s === 'true' || s === 'sim' || s === 'yes' || s === 'on') return true;
  if (s === 'false' || s === 'nao' || s === 'não' || s === 'no' || s === 'off') return false;
  return padrao === true;
}

/** Tri-state: null = herdar; true/false = explícito (Sprint 3.9). */
function normalizeTriStateFlag(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  return normalizeBoolFlag(valor, false);
}

function resolveModuloFlag(valor, herdado) {
  const tri = normalizeTriStateFlag(valor);
  if (tri === null) return herdado === true;
  return tri === true;
}

/**
 * RC8.0.3 — Expedição é módulo COMERCIAL.
 * Fonte: habilitar_expedicao (canônico) ou habilitar_faturamento (legado).
 * Nunca depende de tipoImplantacao, fiscal, nfe ou nfce.
 */
function resolverExpedicaoComercial(obj, padrao = DEFAULT.habilitar_expedicao) {
  if (obj && Object.prototype.hasOwnProperty.call(obj, 'habilitar_expedicao')) {
    return normalizeBoolFlag(obj.habilitar_expedicao, padrao);
  }
  if (obj && Object.prototype.hasOwnProperty.call(obj, 'habilitar_faturamento')) {
    return normalizeBoolFlag(obj.habilitar_faturamento, padrao);
  }
  return padrao === true;
}

function normalizeLicencaMensagem(valor) {
  const texto = String(valor ?? '').trim();
  return texto || MENSAGEM_RENOVACAO_PADRAO;
}

function normalizeConfig(obj) {
  const expedicaoComercial = resolverExpedicaoComercial(obj, DEFAULT.habilitar_expedicao);
  const modulosCatalogo = {};
  const chavesExistentes = new Set([
    'habilitar_vendas_entrega', 'habilitar_expedicao', 'habilitar_faturamento',
    'modulo_pdv', 'modulo_pedidos', 'modulo_nfe', 'modulo_nfce',
    'modulo_historico_vendas', 'modulo_compra_facil', 'modulo_marketplace', 'modulo_crm'
  ]);
  CATALOGO_MODULOS_LICENCIADOS.forEach((item) => {
    if (chavesExistentes.has(item.chave)) return;
    modulosCatalogo[item.chave] = normalizeBoolFlag(
      obj?.[item.chave],
      DEFAULT[item.chave] !== false
    );
  });
  return {
    tipoImplantacao: String(obj?.tipoImplantacao || DEFAULT.tipoImplantacao).toUpperCase(),
    modoOperacao: String(obj?.modoOperacao || DEFAULT.modoOperacao).toUpperCase(),
    ipServidor: String(obj?.ipServidor || '').trim(),
    porta: Number(obj?.porta || DEFAULT.porta),
    modo_confirmacao_fiscal: normalizeModoConfirmacaoFiscal(obj?.modo_confirmacao_fiscal),
    habilitar_vendas_entrega: normalizeBoolFlag(
      obj?.habilitar_vendas_entrega,
      DEFAULT.habilitar_vendas_entrega
    ),
    habilitar_expedicao: expedicaoComercial,
    // Legado: mesma flag comercial (API / checkbox antigos). Não é “faturamento fiscal”.
    habilitar_faturamento: expedicaoComercial,
    modulo_pdv: resolveModuloFlag(obj?.modulo_pdv, DEFAULT.modulo_pdv === true),
    modulo_pedidos: normalizeTriStateFlag(obj?.modulo_pedidos),
    modulo_nfe: normalizeTriStateFlag(obj?.modulo_nfe),
    modulo_nfce: normalizeTriStateFlag(obj?.modulo_nfce),
    modulo_historico_vendas: normalizeTriStateFlag(obj?.modulo_historico_vendas),
    modulo_compra_facil: normalizeBoolFlag(obj?.modulo_compra_facil, DEFAULT.modulo_compra_facil),
    modulo_marketplace: normalizeBoolFlag(obj?.modulo_marketplace, DEFAULT.modulo_marketplace),
    modulo_crm: normalizeBoolFlag(obj?.modulo_crm, DEFAULT.modulo_crm),
    ...modulosCatalogo,
    imprimir_comprovante_entrega: normalizeBoolFlag(
      obj?.imprimir_comprovante_entrega,
      DEFAULT.imprimir_comprovante_entrega
    ),
    imprimir_comprovante_prestacao: normalizeBoolFlag(
      obj?.imprimir_comprovante_prestacao,
      DEFAULT.imprimir_comprovante_prestacao
    ),
    imprimir_danfe_nfce_entrega: normalizeBoolFlag(
      obj?.imprimir_danfe_nfce_entrega,
      DEFAULT.imprimir_danfe_nfce_entrega
    ),
    imprimir_cupom_nao_fiscal_entrega: normalizeBoolFlag(
      obj?.imprimir_cupom_nao_fiscal_entrega,
      DEFAULT.imprimir_cupom_nao_fiscal_entrega
    ),
    entrega_alerta_horas_aguardando: Math.max(
      1,
      Number(obj?.entrega_alerta_horas_aguardando ?? DEFAULT.entrega_alerta_horas_aguardando) || 2
    ),
    entrega_alerta_horas_reserva: Math.max(
      1,
      Number(obj?.entrega_alerta_horas_reserva ?? DEFAULT.entrega_alerta_horas_reserva) || 4
    ),
    entrega_alerta_horas_parado: Math.max(
      1,
      Number(obj?.entrega_alerta_horas_parado ?? DEFAULT.entrega_alerta_horas_parado) || 3
    ),
    ativar_midp: normalizeBoolFlag(obj?.ativar_midp, DEFAULT.ativar_midp),
    mpfc_modo: String(obj?.mpfc_modo || DEFAULT.mpfc_modo).toUpperCase() === 'FLEXIVEL'
      ? 'FLEXIVEL'
      : 'FIXA',
    mpfc_percentual_dinheiro_fiscal: Math.min(
      100,
      Math.max(0, Number(obj?.mpfc_percentual_dinheiro_fiscal ?? DEFAULT.mpfc_percentual_dinheiro_fiscal) || 0)
    ),
    mpfc_margem_minima_sobre_custo: Math.max(
      0,
      Number(obj?.mpfc_margem_minima_sobre_custo ?? DEFAULT.mpfc_margem_minima_sobre_custo) || 0
    ),
    mpfc_nunca_vender_abaixo_margem: normalizeBoolFlag(
      obj?.mpfc_nunca_vender_abaixo_margem,
      DEFAULT.mpfc_nunca_vender_abaixo_margem
    ),
    licenca_dias_aviso: Math.min(30, Math.max(1, Number(obj?.licenca_dias_aviso ?? DEFAULT.licenca_dias_aviso) || 3)),
    licenca_chave_pix: String(obj?.licenca_chave_pix || '').trim(),
    licenca_whatsapp_url: String(obj?.licenca_whatsapp_url || '').trim(),
    licenca_mensagem_renovacao: normalizeLicencaMensagem(obj?.licenca_mensagem_renovacao),
    licenca_plano: String(obj?.licenca_plano || '').trim(),
    modo_operacao_venda: normalizeModoOperacaoVendaCampo(obj?.modo_operacao_venda),
    modo_operacional_global: obj?.modo_operacional_global != null && String(obj.modo_operacional_global).trim() !== ''
      ? String(obj.modo_operacional_global).toUpperCase().trim()
      : (obj?.modo_operacao_venda != null && String(obj.modo_operacao_venda).trim() !== ''
        ? modoVendaParaModoGlobal(obj.modo_operacao_venda)
        : DEFAULT.modo_operacional_global),
    empresa_operacional_id: normalizarEmpresaOperacionalId(obj?.empresa_operacional_id),
    pdv_modelo_empresa: (() => {
      try {
        return normalizarPdvModeloEmpresa(obj?.pdv_modelo_empresa);
      } catch (_e) {
        return DEFAULT_PDV_MODELO_EMPRESA;
      }
    })(),
    pdv_empresa_id: normalizarPdvEmpresaId(obj?.pdv_empresa_id),
    ...normalizePadraoFiscal(obj)
  };
}

function getModoConfirmacaoFiscal(cfg) {
  return normalizeModoConfirmacaoFiscal((cfg || readConfig()).modo_confirmacao_fiscal);
}

/** Sprint 3.8C — MIDP V1: quando true, Motor aplica Valor Fiscal Efetivo (política PRESERVAR DINHEIRO). */
function isMidpAtivado(cfg) {
  return normalizeBoolFlag((cfg || readConfig()).ativar_midp, DEFAULT.ativar_midp);
}

function getPadraoFiscal(cfg) {
  return normalizePadraoFiscal(cfg || readConfig());
}

function readConfig() {
  try {
    ensureConfigFile();
    const raw = fs.readFileSync(getConfigPath(), 'utf8');
    const parsed = JSON.parse(raw || '{}');
    return Object.assign({}, DEFAULT, normalizeConfig(parsed));
  } catch (e) {
    console.error('Erro ao ler configuracoes.json:', e.message);
    return Object.assign({}, DEFAULT);
  }
}

function getRecursos(cfg) {
  const config = normalizeConfig(cfg || readConfig());
  const tipo = config.tipoImplantacao;
  const modo = config.modoOperacao;
  const fiscalBase = tipo === 'ERP_FISCAL' || tipo === 'ERP_MULTICAIXA';

  // Documento fiscal — depende SOMENTE do tipo de implantação + módulos nfe/nfce
  const nfe = fiscalBase && resolveModuloFlag(config.modulo_nfe, true);
  const nfce = fiscalBase && resolveModuloFlag(config.modulo_nfce, true);

  // Fluxo comercial: Pedido → Expedição → (opcional) Documento Fiscal
  // expedicao NÃO herda de fiscal/nfe/nfce/tipoImplantacao.
  const expedicao = resolverExpedicaoComercial(config) === true;
  const pedidos = resolveModuloFlag(config.modulo_pedidos, expedicao);
  const pdv = resolveModuloFlag(config.modulo_pdv, true);
  // Histórico de Vendas: se não definido, acompanha o PDV (invisibilidade operacional).
  const historicoVendas = resolveModuloFlag(config.modulo_historico_vendas, pdv);

  const recursos = {
    // Sprint 3.9 — existência dos módulos (princípio da invisibilidade)
    pdv,
    pedidos,
    // RC8.0.3 — recurso canônico comercial
    expedicao,
    // Alias de API legado: /api/faturamento e exigirRecurso('faturamento') = Expedição comercial
    // (não confundir com “Faturamento” fiscal da nomenclatura RC8.0.1)
    faturamento: expedicao,
    vendasEntrega: config.habilitar_vendas_entrega === true,
    nfe,
    nfce,
    historicoVendas,
    compraFacil: config.modulo_compra_facil === true,
    marketplace: config.modulo_marketplace === true,
    crm: config.modulo_crm === true,
    fiscal: fiscalBase && (nfe || nfce),
    nfse: fiscalBase,
    multiCaixa: false,
    clienteServidor: false,
    terminaisPdv: false
  };

  CATALOGO_MODULOS_LICENCIADOS.forEach((item) => {
    if (Object.prototype.hasOwnProperty.call(recursos, item.recurso)) return;
    let habilitado = config[item.chave] !== false;
    for (const dep of item.depende || []) {
      if (dep === 'fiscal' && !recursos.fiscal) habilitado = false;
      if (dep === 'nfe' && !nfe) habilitado = false;
      if (dep === 'expedicao' && !expedicao) habilitado = false;
      if (dep === 'pedidos' && !pedidos) habilitado = false;
      if (dep === 'produtos' && config.modulo_produtos === false) habilitado = false;
      if (dep === 'centralEquipamentos' && config.modulo_central_equipamentos === false) habilitado = false;
      if (dep === 'financeiro' && config.modulo_financeiro === false) habilitado = false;
    }
    recursos[item.recurso] = habilitado;
  });

  if (tipo === 'ERP_MULTICAIXA') {
    recursos.multiCaixa = true;
    recursos.clienteServidor = true;
    recursos.terminaisPdv = true;
  }

  if (tipo === 'ERP_FISCAL' && modo === 'CLIENTE_SERVIDOR') {
    recursos.clienteServidor = false;
  }
  recursos.multiCaixa = tipo === 'ERP_MULTICAIXA'
    && config.modulo_multi_caixa !== false;

  return {
    tipoImplantacao: tipo,
    modoOperacao: modo,
    ipServidor: config.ipServidor,
    porta: config.porta,
    habilitar_vendas_entrega: config.habilitar_vendas_entrega === true,
    habilitar_expedicao: expedicao,
    habilitar_faturamento: expedicao,
    modulo_pdv: recursos.pdv,
    modulo_pedidos: pedidos,
    modulo_nfe: nfe,
    modulo_nfce: nfce,
    modulo_historico_vendas: historicoVendas,
    modulo_compra_facil: recursos.compraFacil,
    modulo_marketplace: recursos.marketplace,
    modulo_crm: recursos.crm,
    modulos_catalogo: CATALOGO_MODULOS_LICENCIADOS,
    ...Object.fromEntries(CATALOGO_MODULOS_LICENCIADOS
      .filter((item) => ![
        'habilitar_vendas_entrega', 'habilitar_expedicao', 'habilitar_faturamento',
        'modulo_pdv', 'modulo_pedidos', 'modulo_nfe', 'modulo_nfce',
        'modulo_historico_vendas', 'modulo_compra_facil', 'modulo_marketplace', 'modulo_crm'
      ].includes(item.chave))
      .map((item) => [
      item.chave,
      config[item.chave] !== false
    ])),
    licenca_dias_aviso: config.licenca_dias_aviso,
    licenca_chave_pix: config.licenca_chave_pix,
    licenca_whatsapp_url: config.licenca_whatsapp_url,
    licenca_mensagem_renovacao: config.licenca_mensagem_renovacao,
    recursos
  };
}

function getLicenciamentoCds(cfg) {
  const config = normalizeConfig(cfg || readConfig());
  return {
    dias_aviso: config.licenca_dias_aviso,
    // Hotfix RC1.1 — PIX Renovação (chave ou copia e cola)
    chave_pix: config.licenca_chave_pix,
    pix_renovacao: config.licenca_chave_pix,
    plano: config.licenca_plano,
    whatsapp_url: config.licenca_whatsapp_url,
    mensagem_renovacao: config.licenca_mensagem_renovacao,
    // Sprint 3.10 prep — renovação automática via PIX/webhook (não implementada)
    renovacao_automatica_preparada: true,
    renovacao_automatica_ativa: false
  };
}

function validateConfig(obj) {
  const errors = [];
  const config = normalizeConfig(obj);
  const { tipoImplantacao: tipo, modoOperacao: modo, ipServidor, porta } = config;

  if (!TIPOS.includes(tipo)) errors.push('tipoImplantacao inválido');
  if (!MODOS.includes(modo)) errors.push('modoOperacao inválido');

  if (!Number.isInteger(porta) || porta <= 0) errors.push('porta inválida');

  if (modo === 'CLIENTE_SERVIDOR' && !ipServidor) {
    errors.push('ipServidor obrigatório para modo CLIENTE_SERVIDOR');
  }

  if (tipo === 'ERP_FISCAL' && modo === 'CLIENTE_SERVIDOR') {
    errors.push('ERP Fiscal não suporta modo Cliente/Servidor');
  }

  if (modo === 'CLIENTE_SERVIDOR' && tipo !== 'ERP_MULTICAIXA') {
    errors.push('Modo Cliente/Servidor disponível apenas para ERP Multi-Caixa');
  }

  if (!MODOS_CONFIRMACAO_FISCAL.includes(config.modo_confirmacao_fiscal)) {
    errors.push('modo_confirmacao_fiscal inválido');
  }

  if (Object.prototype.hasOwnProperty.call(obj || {}, 'modo_operacao_venda')) {
    try {
      validarModoOperacaoVenda(obj.modo_operacao_venda);
    } catch (e) {
      errors.push('modo_operacao_venda inválido');
    }
  }

  if (Object.prototype.hasOwnProperty.call(obj || {}, 'modo_operacional_global')) {
    try {
      validarModoOperacionalGlobal(obj.modo_operacional_global);
    } catch (e) {
      errors.push('modo_operacional_global inválido');
    }
  }

  if (Object.prototype.hasOwnProperty.call(obj || {}, 'empresa_operacional_id')
      && obj.empresa_operacional_id != null
      && obj.empresa_operacional_id !== '') {
    const id = normalizarEmpresaOperacionalId(obj.empresa_operacional_id);
    if (id == null) {
      errors.push('empresa_operacional_id inválido');
    }
  }

  if (Object.prototype.hasOwnProperty.call(obj || {}, 'pdv_modelo_empresa')) {
    try {
      config.pdv_modelo_empresa = normalizarPdvModeloEmpresa(obj.pdv_modelo_empresa);
    } catch (e) {
      errors.push('pdv_modelo_empresa inválido');
    }
  }

  if (Object.prototype.hasOwnProperty.call(obj || {}, 'pdv_empresa_id')
      && obj.pdv_empresa_id != null
      && obj.pdv_empresa_id !== '') {
    const id = normalizarPdvEmpresaId(obj.pdv_empresa_id);
    if (id == null) {
      errors.push('pdv_empresa_id inválido');
    } else {
      config.pdv_empresa_id = id;
    }
  }

  if (config.pdv_modelo_empresa === 'UNICA' && config.pdv_empresa_id == null) {
    errors.push('pdv_empresa_id é obrigatório quando pdv_modelo_empresa = UNICA');
  }

  return { valid: errors.length === 0, errors, config };
}

function readElectronStationConfig() {
  const global = readConfig();
  const data = readJsonFile(getElectronConfigPath());
  const porta = Number.isInteger(Number(data?.porta)) && Number(data.porta) > 0
    ? Number(data.porta)
    : (global.porta || DEFAULT.porta);

  if (String(data?.modo || '').toLowerCase() === 'cliente' && String(data?.ipServidor || '').trim()) {
    return {
      modo: 'cliente',
      ipServidor: String(data.ipServidor).trim(),
      porta
    };
  }

  return {
    modo: 'local',
    ipServidor: '127.0.0.1',
    porta
  };
}

function saveElectronStationConfig({ modo, ipServidor, porta }) {
  const modoNormalizado = String(modo || 'local').trim().toLowerCase() === 'cliente' ? 'cliente' : 'local';
  const global = readConfig();
  const portaFinal = Number.isInteger(Number(porta)) && Number(porta) > 0
    ? Number(porta)
    : (global.porta || DEFAULT.porta);

  const payload = modoNormalizado === 'cliente'
    ? {
      modo: 'cliente',
      ipServidor: String(ipServidor || '').trim(),
      porta: portaFinal
    }
    : {
      modo: 'local',
      porta: portaFinal
    };

  if (payload.modo === 'cliente' && !payload.ipServidor) {
    throw new Error('IP do servidor é obrigatório no modo cliente.');
  }

  const electronPath = getElectronConfigPath();
  const dir = path.dirname(electronPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(electronPath, JSON.stringify(payload, null, 2), 'utf8');
  return payload;
}

function getModoRedeEstacaoElectron() {
  return readElectronStationConfig();
}

function syncElectronConfig(cfg) {
  const config = normalizeConfig(cfg);
  const modoRede = getModoRedeElectron(config);
  const payload = modoRede.modo === 'cliente'
    ? { modo: 'cliente', ipServidor: modoRede.ipServidor, porta: modoRede.porta }
    : { modo: 'local', porta: modoRede.porta };

  const electronPath = getElectronConfigPath();
  const dir = path.dirname(electronPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(electronPath, JSON.stringify(payload, null, 2), 'utf8');
  return payload;
}

function getModoRedeElectron(cfg) {
  const config = normalizeConfig(cfg || readConfig());
  const recursos = getRecursos(config).recursos;

  if (config.modoOperacao === 'CLIENTE_SERVIDOR' && recursos.clienteServidor) {
    return {
      modo: 'cliente',
      ipServidor: config.ipServidor,
      porta: config.porta
    };
  }

  return {
    modo: 'local',
    ipServidor: '127.0.0.1',
    porta: config.porta || DEFAULT.porta
  };
}

function reloadGlobalConfig() {
  const cfg = readConfig();
  global.CONFIGURACAO_AVANCADA = cfg;
  global.CONFIGURACAO_RECURSOS = getRecursos(cfg);
  return cfg;
}

function resolverModoGlobalParaSalvar(current, obj, validation) {
  const modoAtual = obterModoOperacionalGlobal(current);
  let modoNovo = modoAtual;
  const confirmacao = obj && obj.confirmacao_modo_operacional === true;

  if (Object.prototype.hasOwnProperty.call(obj || {}, 'modo_operacional_global')) {
    modoNovo = validarModoOperacionalGlobal(validation.config.modo_operacional_global);
  } else if (Object.prototype.hasOwnProperty.call(obj || {}, 'modo_operacao_venda')) {
    modoNovo = modoVendaParaModoGlobal(validarModoOperacaoVenda(obj.modo_operacao_venda));
  }

  if (modoNovo !== modoAtual) {
    validarAlteracaoModoOperacionalGlobal(modoAtual, modoNovo, confirmacao);
  }

  return modoNovo;
}

/**
 * CDS-PDV-EMPRESA-UNICA-04 — persiste config somente após validar empresa PDV UNICA (ativa).
 * Em falha, não chama saveConfig (nada é gravado).
 */
async function saveConfigComValidacaoPdv(obj, opts = {}) {
  const {
    validarPdvModeloEmpresaAntesDeSalvar
  } = require('./pdv/PdvModeloEmpresaService');
  await validarPdvModeloEmpresaAntesDeSalvar(obj || {}, {
    db: opts.db,
    configService: opts.configService || module.exports,
    current: opts.current,
    validarEmpresaPdv: opts.validarEmpresaPdv,
    empresaContexto: opts.empresaContexto
  });
  return saveConfig(obj);
}

function saveConfig(obj, opts = {}) {
  const validation = validateConfig(obj);
  if (!validation.valid) {
    const error = new Error(validation.errors.join('; '));
    error.details = validation.errors;
    throw error;
  }

  const pickBool = (src, key, normalized, cur) => (
    Object.prototype.hasOwnProperty.call(src || {}, key)
      ? normalized[key] === true
      : cur[key] === true
  );
  const pickNum = (src, key, normalized, cur, fallback) => (
    Object.prototype.hasOwnProperty.call(src || {}, key)
      ? Math.max(1, Number(normalized[key]) || fallback)
      : Math.max(1, Number(cur[key]) || fallback)
  );

  const current = readConfig();
  if (opts.alteracaoLicenciamentoAutorizada !== true
      || opts.confirmado !== true) {
    bloquearAlteracaoLicenciamentoGenerica(obj, current);
  }
  const modoGlobalSalvar = resolverModoGlobalParaSalvar(current, obj, validation);
  const toSave = {
    ...current,
    tipoImplantacao: validation.config.tipoImplantacao,
    modoOperacao: validation.config.modoOperacao,
    ipServidor: validation.config.ipServidor,
    porta: validation.config.porta,
    modo_confirmacao_fiscal: validation.config.modo_confirmacao_fiscal,
    habilitar_vendas_entrega: Object.prototype.hasOwnProperty.call(obj || {}, 'habilitar_vendas_entrega')
      ? validation.config.habilitar_vendas_entrega === true
      : current.habilitar_vendas_entrega === true,
    habilitar_expedicao: (
      Object.prototype.hasOwnProperty.call(obj || {}, 'habilitar_expedicao')
      || Object.prototype.hasOwnProperty.call(obj || {}, 'habilitar_faturamento')
    )
      ? validation.config.habilitar_expedicao === true
      : resolverExpedicaoComercial(current) === true,
    habilitar_faturamento: (
      Object.prototype.hasOwnProperty.call(obj || {}, 'habilitar_expedicao')
      || Object.prototype.hasOwnProperty.call(obj || {}, 'habilitar_faturamento')
    )
      ? validation.config.habilitar_expedicao === true
      : resolverExpedicaoComercial(current) === true,
    ativar_midp: pickBool(obj, 'ativar_midp', validation.config, current),
    mpfc_modo: Object.prototype.hasOwnProperty.call(obj || {}, 'mpfc_modo')
      ? validation.config.mpfc_modo
      : (current.mpfc_modo || DEFAULT.mpfc_modo),
    mpfc_percentual_dinheiro_fiscal: Object.prototype.hasOwnProperty.call(obj || {}, 'mpfc_percentual_dinheiro_fiscal')
      ? validation.config.mpfc_percentual_dinheiro_fiscal
      : (current.mpfc_percentual_dinheiro_fiscal != null
        ? current.mpfc_percentual_dinheiro_fiscal
        : DEFAULT.mpfc_percentual_dinheiro_fiscal),
    mpfc_margem_minima_sobre_custo: Object.prototype.hasOwnProperty.call(obj || {}, 'mpfc_margem_minima_sobre_custo')
      ? validation.config.mpfc_margem_minima_sobre_custo
      : (current.mpfc_margem_minima_sobre_custo != null
        ? current.mpfc_margem_minima_sobre_custo
        : DEFAULT.mpfc_margem_minima_sobre_custo),
    mpfc_nunca_vender_abaixo_margem: pickBool(obj, 'mpfc_nunca_vender_abaixo_margem', validation.config, current),
    modulo_pdv: Object.prototype.hasOwnProperty.call(obj || {}, 'modulo_pdv')
      ? validation.config.modulo_pdv === true
      : current.modulo_pdv !== false,
    modulo_pedidos: Object.prototype.hasOwnProperty.call(obj || {}, 'modulo_pedidos')
      ? validation.config.modulo_pedidos
      : current.modulo_pedidos,
    modulo_nfe: Object.prototype.hasOwnProperty.call(obj || {}, 'modulo_nfe')
      ? validation.config.modulo_nfe
      : current.modulo_nfe,
    modulo_nfce: Object.prototype.hasOwnProperty.call(obj || {}, 'modulo_nfce')
      ? validation.config.modulo_nfce
      : current.modulo_nfce,
    modulo_historico_vendas: Object.prototype.hasOwnProperty.call(obj || {}, 'modulo_historico_vendas')
      ? validation.config.modulo_historico_vendas
      : current.modulo_historico_vendas,
    modulo_compra_facil: pickBool(obj, 'modulo_compra_facil', validation.config, current),
    modulo_marketplace: pickBool(obj, 'modulo_marketplace', validation.config, current),
    modulo_crm: pickBool(obj, 'modulo_crm', validation.config, current),
    ...Object.fromEntries(CATALOGO_MODULOS_LICENCIADOS
      .filter((item) => ![
        'habilitar_vendas_entrega', 'habilitar_expedicao', 'habilitar_faturamento',
        'modulo_pdv', 'modulo_pedidos', 'modulo_nfe', 'modulo_nfce',
        'modulo_historico_vendas', 'modulo_compra_facil', 'modulo_marketplace', 'modulo_crm'
      ].includes(item.chave))
      .map((item) => [
        item.chave,
        pickBool(obj, item.chave, validation.config, current)
      ])),
    licenca_dias_aviso: Object.prototype.hasOwnProperty.call(obj || {}, 'licenca_dias_aviso')
      ? validation.config.licenca_dias_aviso
      : (current.licenca_dias_aviso || DEFAULT.licenca_dias_aviso),
    licenca_chave_pix: Object.prototype.hasOwnProperty.call(obj || {}, 'licenca_chave_pix')
      ? validation.config.licenca_chave_pix
      : (current.licenca_chave_pix || ''),
    licenca_whatsapp_url: Object.prototype.hasOwnProperty.call(obj || {}, 'licenca_whatsapp_url')
      ? validation.config.licenca_whatsapp_url
      : (current.licenca_whatsapp_url || ''),
    licenca_mensagem_renovacao: Object.prototype.hasOwnProperty.call(obj || {}, 'licenca_mensagem_renovacao')
      ? validation.config.licenca_mensagem_renovacao
      : normalizeLicencaMensagem(current.licenca_mensagem_renovacao),
    licenca_plano: Object.prototype.hasOwnProperty.call(obj || {}, 'licenca_plano')
      ? validation.config.licenca_plano
      : (current.licenca_plano || ''),
    imprimir_comprovante_entrega: pickBool(obj, 'imprimir_comprovante_entrega', validation.config, current),
    imprimir_comprovante_prestacao: pickBool(obj, 'imprimir_comprovante_prestacao', validation.config, current),
    imprimir_danfe_nfce_entrega: pickBool(obj, 'imprimir_danfe_nfce_entrega', validation.config, current),
    imprimir_cupom_nao_fiscal_entrega: pickBool(obj, 'imprimir_cupom_nao_fiscal_entrega', validation.config, current),
    entrega_alerta_horas_aguardando: pickNum(obj, 'entrega_alerta_horas_aguardando', validation.config, current, 2),
    entrega_alerta_horas_reserva: pickNum(obj, 'entrega_alerta_horas_reserva', validation.config, current, 4),
    entrega_alerta_horas_parado: pickNum(obj, 'entrega_alerta_horas_parado', validation.config, current, 3),
    modo_operacional_global: modoGlobalSalvar,
    empresa_operacional_id: Object.prototype.hasOwnProperty.call(obj || {}, 'empresa_operacional_id')
      ? normalizarEmpresaOperacionalId(validation.config.empresa_operacional_id)
      : normalizarEmpresaOperacionalId(current.empresa_operacional_id),
    modo_operacao_venda: sincronizarModoOperacaoVendaLegado(modoGlobalSalvar),
    pdv_modelo_empresa: Object.prototype.hasOwnProperty.call(obj || {}, 'pdv_modelo_empresa')
      ? normalizarPdvModeloEmpresa(validation.config.pdv_modelo_empresa)
      : normalizarPdvModeloEmpresa(current.pdv_modelo_empresa),
    pdv_empresa_id: (() => {
      const modelo = Object.prototype.hasOwnProperty.call(obj || {}, 'pdv_modelo_empresa')
        ? normalizarPdvModeloEmpresa(validation.config.pdv_modelo_empresa)
        : normalizarPdvModeloEmpresa(current.pdv_modelo_empresa);
      if (modelo !== 'UNICA') return null;
      if (Object.prototype.hasOwnProperty.call(obj || {}, 'pdv_empresa_id')) {
        return normalizarPdvEmpresaId(validation.config.pdv_empresa_id);
      }
      return normalizarPdvEmpresaId(current.pdv_empresa_id);
    })()
  };

  ensureConfigFile();
  const configPath = getConfigPath();
  const tempPath = `${configPath}.tmp`;
  try {
    fs.writeFileSync(tempPath, JSON.stringify(toSave, null, 2), 'utf8');
    fs.renameSync(tempPath, configPath);
  } catch (err) {
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    } catch (_) {}
    const wrapped = new Error(`Falha ao persistir configuracoes.json: ${err.message}`);
    wrapped.code = 'CONFIGURACOES_PERSISTENCIA_FALHOU';
    throw wrapped;
  }
  syncElectronConfig(toSave);
  reloadGlobalConfig();
  return toSave;
}

function savePadraoFiscal(obj) {
  const current = readConfig();
  const padrao = normalizePadraoFiscal(obj);
  const toSave = { ...current, ...padrao };

  ensureConfigFile();
  const configPath = getConfigPath();
  const tempPath = `${configPath}.tmp`;
  try {
    fs.writeFileSync(tempPath, JSON.stringify(toSave, null, 2), 'utf8');
    fs.renameSync(tempPath, configPath);
  } catch (err) {
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    } catch (_) {}
    const wrapped = new Error(`Falha ao persistir configuracoes.json: ${err.message}`);
    wrapped.code = 'CONFIGURACOES_PERSISTENCIA_FALHOU';
    throw wrapped;
  }
  reloadGlobalConfig();
  return toSave;
}

function recursoHabilitado(nomeRecurso) {
  const recursos = getRecursos().recursos;
  // RC8.0.3 — canônico = expedicao; faturamento = alias de API do módulo comercial
  if (nomeRecurso === 'expedicao' || nomeRecurso === 'faturamento') {
    return recursos.expedicao === true;
  }
  return recursos[nomeRecurso] === true;
}

/** RC8.0.0 — ponto único: módulo fiscal contratado (NF-e e/ou NFC-e). */
function fiscalHabilitado(cfg) {
  if (cfg) {
    return getRecursos(cfg).recursos.fiscal === true;
  }
  return recursoHabilitado('fiscal');
}

/** RC8.0.3 — Expedição (módulo comercial) contratada. Independente de fiscal. */
function expedicaoHabilitada(cfg) {
  if (cfg) {
    return getRecursos(cfg).recursos.expedicao === true;
  }
  return recursoHabilitado('expedicao');
}

function obterModoEstacaoLocal() {
  ensureConfigFile();
  return readElectronStationConfig();
}

function voltarModoLocalEstacao() {
  const current = readElectronStationConfig();
  return saveElectronStationConfig({
    modo: 'local',
    porta: current.porta || DEFAULT.porta
  });
}

function salvarModoEstacaoLocal({ modo, ipServidor, porta }) {
  const modoNormalizado = String(modo || 'local').trim().toLowerCase() === 'cliente' ? 'cliente' : 'local';
  const current = readConfig();

  if (modoNormalizado === 'cliente' && current.tipoImplantacao !== 'ERP_MULTICAIXA') {
    saveConfig({
      ...current,
      tipoImplantacao: 'ERP_MULTICAIXA',
      modoOperacao: current.modoOperacao,
      ipServidor: current.ipServidor,
      porta: current.porta,
      modo_confirmacao_fiscal: current.modo_confirmacao_fiscal
    });
  }

  return saveElectronStationConfig({
    modo: modoNormalizado,
    ipServidor: modoNormalizado === 'cliente' ? String(ipServidor || '').trim() : '',
    porta
  });
}

module.exports = {
  get CONFIG_PATH() { return getConfigPath(); },
  get ELECTRON_CONFIG_PATH() { return getElectronConfigPath(); },
  DEFAULT,
  MENSAGEM_RENOVACAO_PADRAO,
  TIPOS,
  MODOS,
  MODOS_CONFIRMACAO_FISCAL,
  getModoConfirmacaoFiscal,
  isMidpAtivado,
  normalizeModoConfirmacaoFiscal,
  getDbDir,
  getConfigPath,
  getElectronConfigPath,
  readConfig,
  saveConfig,
  saveConfigComValidacaoPdv,
  savePadraoFiscal,
  getPadraoFiscal,
  normalizePadraoFiscal,
  validateConfig,
  ensureConfigFile,
  bootstrapModoOperacaoVenda,
  bootstrapModoOperacionalGlobal,
  obterModoOperacionalGlobal,
  obterEmpresaOperacionalId,
  validarAlteracaoModoOperacionalGlobal,
  obterModoOperacaoVenda,
  obterPdvModeloEmpresa: () => {
    const cfg = readConfig();
    return {
      pdv_modelo_empresa: normalizarPdvModeloEmpresa(cfg.pdv_modelo_empresa),
      pdv_empresa_id: normalizarPdvEmpresaId(cfg.pdv_empresa_id)
    };
  },
  getRecursos,
  CATALOGO_MODULOS_LICENCIADOS,
  getLicenciamentoCds,
  resolveModuloFlag,
  montarPlanoMudancaModulo,
  aplicarPlanoMudancaModulo,
  detectarCicloDependenciasCatalogo,
  capacidadeFiscalDisponivel,
  chavesLicenciamentoPayload,
  getModoRedeElectron,
  getModoRedeEstacaoElectron,
  readElectronStationConfig,
  saveElectronStationConfig,
  syncElectronConfig,
  reloadGlobalConfig,
  recursoHabilitado,
  fiscalHabilitado,
  expedicaoHabilitada,
  resolverExpedicaoComercial,
  obterModoEstacaoLocal,
  voltarModoLocalEstacao,
  salvarModoEstacaoLocal,
  getRecoveryFlagPath,
  criarFlagForcarModoLocal,
  consumirFlagForcarModoLocal
};

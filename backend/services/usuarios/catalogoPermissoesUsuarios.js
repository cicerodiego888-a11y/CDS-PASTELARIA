'use strict';

const { CODIGOS_V4 } = require('../faturamento/permissoesComercialFiscalV4');

const GRUPOS = Object.freeze([
  { id: 'comercial', nome: 'Comercial' },
  { id: 'cozinha', nome: 'Cozinha', observacao: 'O acesso atual à Cozinha usa permissões existentes de Vendas; não há permissões individuais exclusivas deste módulo.' },
  { id: 'estoque', nome: 'Estoque' },
  { id: 'financeiro_caixa', nome: 'Financeiro e Caixa' },
  { id: 'fiscal', nome: 'Fiscal' },
  { id: 'administracao', nome: 'Administração' }
]);

const DEFINICOES_EFETIVAS = Object.freeze([
  ['pdv', 'Ponto de venda', 'Acessar as funções do ponto de venda.', 'comercial', 'PDV', 'Acessar o ponto de venda.'],
  ['vendas', 'Vendas', 'Acessar e operar as funções comerciais de vendas.', 'comercial', 'Vendas', 'Acessar as operações comerciais de vendas.'],
  ['pedidos_visualizar', 'Visualizar pedidos', 'Listar e consultar pedidos no Desktop e no Mobile.', 'comercial', 'Pedidos', 'Visualizar pedidos.'],
  ['mesas_acessar', 'Acessar mesas', 'Visualizar mesas e seus atendimentos no Desktop e no Mobile.', 'comercial', 'Mesas', 'Acessar mesas e atendimentos.'],
  ['pedidos_enviar_cozinha', 'Enviar pedido à Cozinha', 'Enviar um pedido para preparação ou despacho na Cozinha.', 'cozinha', 'Pedidos / Cozinha', 'Enviar pedido à Cozinha.'],
  ['cozinha_visualizar', 'Visualizar Cozinha', 'Visualizar o painel e a fila operacional da Cozinha.', 'cozinha', 'Cozinha', 'Visualizar painel da Cozinha.'],
  ['cozinha_iniciar_preparacao', 'Iniciar preparação', 'Iniciar a preparação de itens da fila da Cozinha.', 'cozinha', 'Cozinha', 'Iniciar preparação.'],
  ['cozinha_marcar_pronto', 'Marcar item como pronto', 'Alterar itens preparados para o estado pronto na Cozinha.', 'cozinha', 'Cozinha', 'Marcar item como pronto.'],
  ['cozinha_confirmar_retirada', 'Confirmar retirada', 'Confirmar a retirada de uma rodada ou itens preparados.', 'cozinha', 'Cozinha', 'Confirmar retirada.'],
  ['pedidos_criar', 'Criar pedidos', 'Criar pedidos e operações equivalentes de lançamento.', 'comercial', 'Pedidos', 'Criar pedidos.'],
  ['pedidos_editar', 'Editar pedidos', 'Editar pedidos e preparar operações de venda relacionadas.', 'comercial', 'Pedidos', 'Editar pedidos.'],
  ['pedidos_cancelar', 'Cancelar pedidos', 'Cancelar ou excluir pedidos conforme as regras existentes.', 'comercial', 'Pedidos', 'Cancelar pedidos.'],
  ['mesas_abrir_atendimento', 'Abrir atendimento de mesa', 'Abrir atendimento em uma mesa.', 'comercial', 'Mesas', 'Abrir atendimento.'],
  ['mesas_encerrar_atendimento', 'Encerrar atendimento de mesa', 'Encerrar atendimento aberto em uma mesa.', 'comercial', 'Mesas', 'Encerrar atendimento.'],
  ['mesas_transferir_atendimento', 'Transferir atendimento de mesa', 'Transferir atendimento entre mesas.', 'comercial', 'Mesas', 'Transferir atendimento.'],
  ['mesas_administrar', 'Administrar mesas', 'Criar e atualizar cadastros de mesa.', 'comercial', 'Mesas', 'Administrar mesas.'],
  ['cozinha_voltar_aguardando', 'Retornar item para aguardando', 'Retornar um item em preparo para aguardando.', 'cozinha', 'Cozinha', 'Retornar item para aguardando.'],
  ['cozinha_concluir_preparacao', 'Concluir preparação', 'Concluir a preparação ERP de um pedido.', 'cozinha', 'Cozinha', 'Concluir preparação.'],
  ['cozinha_cancelar_item', 'Cancelar item da Cozinha', 'Cancelar ou estornar operação individual de item da Cozinha.', 'cozinha', 'Cozinha', 'Cancelar item.'],
  ['cozinha_cancelar_rodada', 'Cancelar rodada da Cozinha', 'Cancelar uma rodada de preparação.', 'cozinha', 'Cozinha', 'Cancelar rodada.'],
  ['cozinha_gerenciar_turno', 'Gerenciar turno da Cozinha', 'Abrir e fechar turnos da Cozinha.', 'cozinha', 'Cozinha', 'Gerenciar turno.'],
  ['cozinha_gerenciar_configuracoes', 'Gerenciar configurações da Cozinha', 'Alterar configurações operacionais da Cozinha.', 'cozinha', 'Cozinha', 'Gerenciar configurações.'],
  ['cozinha_gerenciar_estrutura', 'Gerenciar estrutura da Cozinha', 'Administrar unidades, roteamento e canais da Cozinha.', 'cozinha', 'Cozinha', 'Gerenciar estrutura.'],
  ['cozinha_gerenciar_impressao', 'Gerenciar impressão da Cozinha', 'Administrar estações e reenvio de impressão da Cozinha.', 'cozinha', 'Cozinha', 'Gerenciar impressão.'],
  ['clientes', 'Clientes', 'Consultar e manter cadastros de clientes conforme as regras existentes.', 'comercial', 'Clientes', 'Acessar a área de clientes.'],
  ['gerenciar_faixa_atacado', 'Gerenciar faixas de atacado', 'Criar, alterar e excluir faixas de preço de atacado.', 'comercial', 'Produtos / Atacado', 'Gerenciar faixas de atacado.'],
  ['produtos', 'Produtos', 'Acessar as funções existentes de produtos e insumos.', 'estoque', 'Produtos e Insumos', 'Acessar a área de produtos e insumos.'],
  ['compras', 'Compras', 'Acessar as funções existentes de compras e entradas.', 'estoque', 'Compras', 'Acessar a área de compras.'],
  ['fornecedores', 'Fornecedores', 'Consultar e manter cadastros de fornecedores conforme as regras existentes.', 'estoque', 'Fornecedores', 'Acessar a área de fornecedores.'],
  ['categorias', 'Categorias', 'Gerenciar categorias de produtos.', 'estoque', 'Categorias', 'Acessar a área de categorias.'],
  ['financeiro', 'Financeiro', 'Acessar as funções existentes do módulo financeiro.', 'financeiro_caixa', 'Financeiro', 'Acessar a área financeira.'],
  ['caixa', 'Caixa', 'Acessar as funções existentes de consulta e operação de caixa.', 'financeiro_caixa', 'Caixa', 'Acessar a área de caixa.'],
  ['abrir_caixa', 'Abrir caixa', 'Autorizar a abertura de caixa.', 'financeiro_caixa', 'Caixa', 'Abrir caixa.'],
  ['sangria_caixa', 'Realizar sangria', 'Autorizar retiradas de numerário do caixa.', 'financeiro_caixa', 'Caixa', 'Realizar sangria de caixa.'],
  ['suprimento_caixa', 'Realizar suprimento', 'Autorizar entradas de numerário no caixa.', 'financeiro_caixa', 'Caixa', 'Realizar suprimento de caixa.'],
  ['fechar_caixa', 'Fechar caixa', 'Autorizar o fechamento do próprio caixa conforme as regras existentes.', 'financeiro_caixa', 'Caixa', 'Fechar caixa.'],
  ['consultar_caixa_terceiros', 'Consultar caixa de terceiros', 'Consultar caixas de outros operadores quando permitido pelo contexto empresarial.', 'financeiro_caixa', 'Caixa', 'Consultar caixa de terceiros.'],
  ['fechar_caixa_terceiros', 'Fechar caixa de terceiros', 'Autorizar o fechamento do caixa de outro operador quando permitido pelo contexto empresarial.', 'financeiro_caixa', 'Caixa', 'Fechar caixa de terceiros.'],
  ['fechar_caixa_excepcional', 'Fechamento excepcional de caixa', 'Autorizar o fluxo existente de fechamento excepcional.', 'financeiro_caixa', 'Caixa', 'Realizar fechamento excepcional.'],
  ['fiscal', 'Fiscal', 'Acessar as funções existentes do módulo fiscal.', 'fiscal', 'Fiscal', 'Acessar a área fiscal conforme as regras existentes.'],
  ['configuracoes', 'Configurações', 'Acessar as configurações existentes do sistema.', 'administracao', 'Configurações', 'Acessar configurações.'],
  ['usuarios', 'Gestão de usuários', 'Acessar a gestão de usuários, sujeita às proteções de perfil e às regras existentes.', 'administracao', 'Usuários', 'Acessar a gestão de usuários.'],
  ['relatorios', 'Relatórios', 'Acessar os relatórios existentes do sistema.', 'administracao', 'Relatórios', 'Acessar relatórios.'],
  ['auditoria', 'Auditoria', 'Consultar os registros de auditoria existentes.', 'administracao', 'Auditoria', 'Consultar auditoria.']
].map(([id, nome, descricao, grupo, modulo, operacao]) => ({
  id,
  nome,
  descricao,
  grupo,
  modulo,
  operacao,
  estado_integracao: 'efetiva',
  selecionavel: true
})));

const DEFINICOES_NAO_INTEGRADAS = Object.freeze([
  ['entrega_visualizar', 'Visualizar entregas', 'Identificador legado selecionável para registro. A autorização individual ainda não está aplicada às operações de entregas.', 'comercial', 'Entregas', 'Selecionar no cadastro; autorização operacional ainda não integrada.'],
  ['entrega_criar', 'Criar entregas', 'Identificador legado selecionável para registro. A autorização individual ainda não está aplicada às operações de entregas.', 'comercial', 'Entregas', 'Selecionar no cadastro; autorização operacional ainda não integrada.'],
  ['entrega_prestacao', 'Prestar contas de entrega', 'Identificador legado selecionável para registro. A autorização individual ainda não está aplicada às operações de entregas.', 'comercial', 'Entregas', 'Selecionar no cadastro; autorização operacional ainda não integrada.'],
  ['entrega_cancelar', 'Cancelar entregas', 'Identificador legado selecionável para registro. A autorização individual ainda não está aplicada às operações de entregas.', 'comercial', 'Entregas', 'Selecionar no cadastro; autorização operacional ainda não integrada.'],
  ['entrega_reabrir', 'Reabrir entregas', 'Identificador legado selecionável para registro. A autorização individual ainda não está aplicada às operações de entregas.', 'comercial', 'Entregas', 'Selecionar no cadastro; autorização operacional ainda não integrada.'],
  ['entrega_alterar_pagamento', 'Alterar pagamento da entrega', 'Identificador legado selecionável para registro. A autorização individual ainda não está aplicada às operações de entregas.', 'comercial', 'Entregas', 'Selecionar no cadastro; autorização operacional ainda não integrada.']
].map(([id, nome, descricao, grupo, modulo, operacao]) => ({
  id,
  nome,
  descricao,
  grupo,
  modulo,
  operacao,
  estado_integracao: 'nao_integrada',
  selecionavel: true
})));

const DEFINICOES_PREPARADAS = Object.freeze([
  ['expedicao_expedir', 'Expedir pedido', 'Permissão preparada selecionável para registro; a verificação operacional ainda não está integrada.', 'comercial', 'Expedição', 'Expedir pedidos.'],
  ['nfe_emitir', 'Emitir NF-e', 'Permissão preparada selecionável para registro; a verificação operacional ainda não está integrada.', 'fiscal', 'NF-e', 'Emitir NF-e.'],
  ['nfe_cancelar', 'Cancelar NF-e', 'Permissão preparada selecionável para registro; a verificação operacional ainda não está integrada.', 'fiscal', 'NF-e', 'Cancelar NF-e.'],
  ['nfe_reenviar', 'Reenviar NF-e', 'Permissão preparada selecionável para registro; a verificação operacional ainda não está integrada.', 'fiscal', 'NF-e', 'Reenviar NF-e.'],
  ['nfe_consultar', 'Consultar NF-e', 'Permissão preparada selecionável para registro; a verificação operacional ainda não está integrada.', 'fiscal', 'NF-e', 'Consultar situação de NF-e.'],
  ['nfe_exportar_xml', 'Exportar XML', 'Permissão preparada selecionável para registro; a verificação operacional ainda não está integrada.', 'fiscal', 'NF-e', 'Exportar XML.'],
  ['nfe_reimprimir_danfe', 'Reimprimir DANFE', 'Permissão preparada selecionável para registro; a verificação operacional ainda não está integrada.', 'fiscal', 'NF-e', 'Reimprimir DANFE.'],
  ['nfe_alterar_dados', 'Alterar dados fiscais', 'Permissão preparada selecionável para registro; a verificação operacional ainda não está integrada.', 'fiscal', 'NF-e', 'Alterar dados fiscais.'],
  ['nfe_acoes_lote', 'Ações fiscais em lote', 'Permissão preparada selecionável para registro; a verificação operacional ainda não está integrada.', 'fiscal', 'NF-e', 'Executar ações fiscais em lote.']
].map(([id, nome, descricao, grupo, modulo, operacao]) => ({
  id,
  nome,
  descricao,
  grupo,
  modulo,
  operacao,
  estado_integracao: 'preparada',
  selecionavel: true
})));

function criarCatalogo(permissoesDisponiveis, codigosV4 = CODIGOS_V4) {
  if (!Array.isArray(permissoesDisponiveis) || !Array.isArray(codigosV4)) {
    throw new TypeError('As listas de permissões devem ser arrays.');
  }

  const idsDisponiveis = new Set(permissoesDisponiveis);
  if (idsDisponiveis.size !== permissoesDisponiveis.length) {
    throw new Error('A lista de permissões disponíveis contém identificadores duplicados.');
  }

  const idsV4 = new Set(codigosV4);
  if (idsV4.size !== codigosV4.length) {
    throw new Error('A lista de permissões V4 contém identificadores duplicados.');
  }

  const idsConhecidos = new Set([
    ...DEFINICOES_EFETIVAS.map((permissao) => permissao.id),
    ...DEFINICOES_PREPARADAS.map((permissao) => permissao.id),
    ...DEFINICOES_NAO_INTEGRADAS.map((permissao) => permissao.id)
  ]);
  if (permissoesDisponiveis.some((id) => !idsConhecidos.has(id))) {
    throw new Error('Há permissões disponíveis sem metadados no catálogo de usuários.');
  }
  if (DEFINICOES_EFETIVAS.some((permissao) => !idsDisponiveis.has(permissao.id))) {
    throw new Error('O catálogo efetivo não corresponde à lista de permissões do backend.');
  }
  if (DEFINICOES_PREPARADAS.some((permissao) => !idsDisponiveis.has(permissao.id)) ||
      DEFINICOES_NAO_INTEGRADAS.some((permissao) => !idsDisponiveis.has(permissao.id))) {
    throw new Error('O catálogo não corresponde à lista completa de permissões do backend.');
  }
  if (DEFINICOES_PREPARADAS.length !== idsV4.size ||
      DEFINICOES_PREPARADAS.some((permissao) => !idsV4.has(permissao.id)) ||
      [...idsV4].some((id) => !DEFINICOES_PREPARADAS.some((permissao) => permissao.id === id))) {
    throw new Error('O catálogo preparado não corresponde à lista V4 do backend.');
  }

  const permissoes = [
    ...DEFINICOES_EFETIVAS,
    ...DEFINICOES_PREPARADAS,
    ...DEFINICOES_NAO_INTEGRADAS
  ]
    .filter((permissao) => idsDisponiveis.has(permissao.id))
    .map((permissao) => ({ ...permissao }));

  return {
    grupos: GRUPOS.map((grupo) => ({
      ...grupo,
      permissoes: permissoes.filter((permissao) => permissao.grupo === grupo.id)
    })),
    permissoes
  };
}

module.exports = {
  GRUPOS,
  DEFINICOES_EFETIVAS,
  DEFINICOES_PREPARADAS,
  DEFINICOES_NAO_INTEGRADAS,
  criarCatalogo
};

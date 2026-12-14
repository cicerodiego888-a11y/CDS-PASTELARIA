/**
 * Manifesto das migrations controladas do CDS Sistemas.
 *
 * Cada entrada descreve:
 *  - id: identificador estável (nome do arquivo sem extensão);
 *  - versao: ordem monotônica de aplicação;
 *  - arquivo: caminho relativo a backend/migrations/;
 *  - descricao: finalidade;
 *  - objetos: estrutura esperada após a aplicação, usada pelo runner para
 *    verificar compatibilidade, detectar aplicação parcial e adotar baseline.
 *
 * Regras (Parte B):
 *  - Toda alteração de schema exige entrada aqui + arquivo versionado.
 *  - O runner NUNCA aplica automaticamente no banco oficial.
 *  - Checksum SHA-256 do arquivo é registrado; divergência = migration alterada
 *    após aplicação (DIVERGENTE) e bloqueia nova aplicação.
 */
'use strict';

const TABELA = (nome) => ({ tipo: 'tabela', nome });
const INDICE = (nome) => ({ tipo: 'indice', nome });
const TRIGGER = (nome) => ({ tipo: 'trigger', nome });
const COLUNA = (tabela, nome) => ({ tipo: 'coluna', tabela, nome });

const MIGRATIONS = Object.freeze([
  {
    id: 's07-3a-cozinha-roteamento',
    versao: 1,
    arquivo: 's07-3a-cozinha-roteamento.sql',
    descricao: 'S07-3A — Configuração de roteamento de cozinhas por empresa.',
    objetos: [
      TABELA('cozinha_roteamento_config'),
      TABELA('cozinha_roteamento_segmentos'),
      INDICE('idx_cozinha_roteamento_seg_empresa')
    ]
  },
  {
    id: 's07-3c-cozinha-canais',
    versao: 2,
    arquivo: 's07-3c-cozinha-canais.sql',
    descricao: 'S07-3C — Canais dinâmicos de pedidos → destinos de cozinha.',
    objetos: [
      TABELA('cozinha_canais'),
      TABELA('cozinha_canal_destinos'),
      INDICE('idx_cozinha_canais_empresa'),
      INDICE('idx_cozinha_canal_destinos_empresa')
    ]
  },
  {
    id: 's07-3d-pedido-destino-cozinha',
    versao: 3,
    arquivo: 's07-3d-pedido-destino-cozinha.sql',
    descricao: 'S07-3D — Snapshot de resolução de destino de cozinha no pedido.',
    objetos: [
      COLUNA('pedidos', 'cozinha_canal_codigo'),
      COLUNA('pedidos', 'unidade_cozinha_destino_id'),
      COLUNA('pedidos', 'cozinha_resolucao_status'),
      INDICE('idx_pedidos_cozinha_destino'),
      INDICE('idx_pedidos_cozinha_resolucao')
    ]
  },
  {
    id: 's07-3e-pedido-despacho-kds',
    versao: 4,
    arquivo: 's07-3e-pedido-despacho-kds.sql',
    descricao: 'S07-3E — Controle de despacho do pedido comercial ao KDS.',
    objetos: [
      TABELA('cozinha_pedido_despachos'),
      COLUNA('cozinha_pedido_despachos', 'claim_token'),
      INDICE('idx_cozinha_pedido_despachos_status'),
      COLUNA('pedidos', 'cozinha_despacho_status'),
      COLUNA('pedidos', 'cozinha_despacho_rodada_id'),
      COLUNA('pedidos', 'cozinha_despacho_codigo')
    ]
  },
  {
    id: 's07-comanda-impressao',
    versao: 5,
    arquivo: 's07-comanda-impressao.sql',
    descricao: 'S07 — Snapshots e tentativas de impressão de comanda KDS.',
    objetos: [
      TABELA('cozinha_comanda_snapshots'),
      TABELA('cozinha_comanda_tentativas'),
      TRIGGER('cozinha_comanda_snapshot_vinculo'),
      TRIGGER('cozinha_comanda_snapshot_imutavel'),
      TRIGGER('cozinha_comanda_snapshot_nao_excluir'),
      TRIGGER('cozinha_comanda_snapshot_liberar'),
      INDICE('ux_cozinha_comanda_tentativa_em_andamento')
    ]
  }
]);

module.exports = { MIGRATIONS };

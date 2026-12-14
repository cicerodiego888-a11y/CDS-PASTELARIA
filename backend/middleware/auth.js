/**
 * Middleware central de autenticação e permissões — CDS Sistemas
 *
 * Implementação única de verificarToken (substitui duplicatas em server.js e rotas/auth.js).
 */

const jwt = require('jsonwebtoken');
const db = require('../database');
const { getJwtSecret } = require('../config/secrets');

// Origem única: backend/config/secrets.getJwtSecret().
// Em produção sem JWT_SECRET, getJwtSecret() lança (impede boot/auth silencioso com chave de dev).
const JWT_SECRET = getJwtSecret();

const PERMISSOES_DISPONIVEIS = [
  'pdv',
  'vendas',
  'pedidos_visualizar',
  'mesas_acessar',
  'pedidos_enviar_cozinha',
  'cozinha_visualizar',
  'cozinha_iniciar_preparacao',
  'cozinha_marcar_pronto',
  'cozinha_confirmar_retirada',
  'pedidos_criar',
  'pedidos_editar',
  'pedidos_cancelar',
  'mesas_abrir_atendimento',
  'mesas_encerrar_atendimento',
  'mesas_transferir_atendimento',
  'mesas_administrar',
  'cozinha_voltar_aguardando',
  'cozinha_concluir_preparacao',
  'cozinha_cancelar_item',
  'cozinha_cancelar_rodada',
  'cozinha_gerenciar_turno',
  'cozinha_gerenciar_configuracoes',
  'cozinha_gerenciar_estrutura',
  'cozinha_gerenciar_impressao',
  'produtos',
  'clientes',
  'compras',
  'fornecedores',
  'financeiro',
  'caixa',
  'abrir_caixa',
  'sangria_caixa',
  'suprimento_caixa',
  'fechar_caixa',
  // Sprint 03 — fechamento individual: permissões específicas de caixa de terceiros
  'consultar_caixa_terceiros',
  'fechar_caixa_terceiros',
  'fechar_caixa_excepcional',
  'fiscal',
  'configuracoes',
  'usuarios',
  'relatorios',
  'auditoria',
  'categorias',
  'gerenciar_faixa_atacado',
  // Sprint 1 — Vendas para Entrega
  'entrega_visualizar',
  'entrega_criar',
  'entrega_prestacao',
  'entrega_cancelar',
  'entrega_reabrir',
  'entrega_alterar_pagamento',
  // RC4.1.0 — Arquitetura Comercial/Fiscal V4 (catálogo preparado para perfis)
  'expedicao_expedir',
  'nfe_emitir',
  'nfe_cancelar',
  'nfe_reenviar',
  'nfe_consultar',
  'nfe_exportar_xml',
  'nfe_reimprimir_danfe',
  'nfe_alterar_dados',
  'nfe_acoes_lote'
];

const CDS_TOKEN_COOKIE = 'cds_token';

function lerCookie(req, nome) {
  const bruto = String(req.headers.cookie || '');
  if (!bruto) return null;
  const partes = bruto.split(';');
  for (let i = 0; i < partes.length; i += 1) {
    const parte = partes[i];
    const sep = parte.indexOf('=');
    if (sep <= 0) continue;
    const chave = parte.slice(0, sep).trim();
    if (chave !== nome) continue;
    const valor = parte.slice(sep + 1).trim();
    try {
      return decodeURIComponent(valor);
    } catch (_e) {
      return valor;
    }
  }
  return null;
}

function cabecalhoSetCookieToken(token) {
  return `${CDS_TOKEN_COOKIE}=${encodeURIComponent(String(token || ''))}; Path=/; SameSite=Lax; Max-Age=${8 * 60 * 60}`;
}

function cabecalhoClearCookieToken() {
  return `${CDS_TOKEN_COOKIE}=; Path=/; SameSite=Lax; Max-Age=0`;
}

function extrairToken(req) {
  const authHeader = req.headers['authorization'];
  const bearer = authHeader && authHeader.split(' ')[1];
  if (bearer) return bearer;
  // Navegação HTML não envia Authorization; cookie cobre o GET das páginas protegidas.
  if (!isApiRequest(req)) {
    return lerCookie(req, CDS_TOKEN_COOKIE);
  }
  return null;
}

function isApiRequest(req) {
  return req.originalUrl.startsWith('/api');
}

/**
 * Verifica JWT e popula req.user.
 * Páginas HTML sem token redirecionam para /login; APIs retornam JSON.
 */
function verificarToken(req, res, next) {
  const token = extrairToken(req);
  const api = isApiRequest(req);

  if (!token) {
    if (!api && req.accepts('html')) {
      const next = encodeURIComponent(req.originalUrl || '/');
      return res.redirect(`/login?next=${next}`);
    }
    return res.status(401).json({ error: 'Acesso negado', code: 'SESSAO_INVALIDA' });
  }

  let secret;
  try {
    secret = getJwtSecret();
  } catch (err) {
    return res.status(503).json({
      error: 'Autenticação indisponível: JWT_SECRET não configurado.',
      code: err.codigo || 'JWT_SECRET_AUSENTE_PRODUCAO'
    });
  }

  jwt.verify(token, secret, (err, user) => {
    if (err) {
      if (!api && req.accepts('html')) {
        const next = encodeURIComponent(req.originalUrl || '/');
        return res.redirect(`/login?next=${next}`);
      }
      return res.status(403).json({ error: 'Token inválido ou expirado', code: 'SESSAO_INVALIDA' });
    }

    req.user = user;
    next();
  });
}

function buscarPermissoesUsuario(usuarioId, callback) {
  db.all(
    `SELECT permissao FROM usuario_permissoes WHERE usuario_id = ? AND permitido = 1`,
    [usuarioId],
    (err, rows) => {
      if (err) return callback(err);
      callback(null, (rows || []).map((r) => r.permissao));
    }
  );
}

function exigirAdmin(req, res, next) {
  verificarToken(req, res, () => {
    db.get(
      'SELECT id, username, role, COALESCE(perfil, \'USUARIO\') as perfil, pode_alterar_senhas FROM usuarios WHERE id = ?',
      [req.user?.id],
      (err, usuario) => {
        if (err || !usuario) {
          return res.status(403).json({ error: 'Erro ao verificar permissões.' });
        }

        req.user.perfil = usuario.perfil;
        req.user.pode_alterar_senhas = usuario.pode_alterar_senhas;

        const isAdmin =
          req.user?.role === 'admin' ||
          usuario.perfil === 'ADMIN' ||
          usuario.perfil === 'SUPER_ADMIN';

        if (!isAdmin) {
          return res.status(403).json({ error: 'Apenas administradores podem executar esta ação.' });
        }

        next();
      }
    );
  });
}

function exigirSuperAdmin(req, res, next) {
  const perfilLogado = String(req.user?.perfil || '').toUpperCase();
  if (perfilLogado !== 'SUPER_ADMIN') {
    return res.status(403).json({
      erro: 'Apenas SUPER_ADMIN pode gerenciar usuários.'
    });
  }
  next();
}

function verificarPermissaoEspecifica(nomeDaPermissao) {
  return (req, res, next) => {
    verificarToken(req, res, () => {
      const perfil = String(req.user?.perfil || '').trim().toUpperCase();
      if (
        req.user?.role === 'admin' ||
        req.user?.role === 'supervisor' ||
        ['SUPER_ADMIN', 'ADMIN'].includes(perfil)
      ) {
        return next();
      }

      buscarPermissoesUsuario(req.user?.id, (err, permissoes) => {
        if (err) {
          return res.status(500).json({ error: 'Erro ao verificar permissões' });
        }

        if (Array.isArray(permissoes) && permissoes.includes(nomeDaPermissao)) {
          return next();
        }

        return res.status(403).json({
          error: `Acesso restrito: permissão "${nomeDaPermissao}" necessária.`
        });
      });
    });
  };
}

function verificarQualquerPermissaoEspecifica(nomesDasPermissoes) {
  const nomes = Array.isArray(nomesDasPermissoes) ? nomesDasPermissoes : [];
  return (req, res, next) => {
    verificarToken(req, res, () => {
      const perfil = String(req.user?.perfil || '').trim().toUpperCase();
      if (
        req.user?.role === 'admin' ||
        req.user?.role === 'supervisor' ||
        ['SUPER_ADMIN', 'ADMIN'].includes(perfil)
      ) {
        return next();
      }
      buscarPermissoesUsuario(req.user?.id, (err, permissoes) => {
        if (err) return res.status(500).json({ error: 'Erro ao verificar permissões' });
        if (Array.isArray(permissoes) && nomes.some((nome) => permissoes.includes(nome))) {
          return next();
        }
        return res.status(403).json({
          error: 'Acesso restrito: nenhuma das permissões operacionais necessárias foi concedida.',
          code: 'PERMISSAO_INSUFICIENTE'
        });
      });
    });
  };
}

function exigirDiagnosticoCentral(req, res, next) {
  verificarToken(req, res, () => {
    db.get(
      'SELECT id, username, role, COALESCE(perfil, \'USUARIO\') as perfil FROM usuarios WHERE id = ?',
      [req.user?.id],
      (err, usuario) => {
        if (err || !usuario) {
          return res.status(403).json({ error: 'Erro ao verificar permissões.' });
        }

        req.user.perfil = usuario.perfil;
        const perfil = String(usuario.perfil || '').toUpperCase();
        const permitido = req.user?.role === 'admin'
          || ['SUPER_ADMIN', 'ADMIN', 'SUPORTE'].includes(perfil);

        if (!permitido) {
          return res.status(403).json({
            error: 'Acesso restrito: apenas ADMIN, SUPER_ADMIN ou SUPORTE.'
          });
        }

        next();
      }
    );
  });
}

function exigirPerfilAjusteEstoque() {
  return (req, res, next) => {
    verificarToken(req, res, () => {
      const perfil = String(req.user?.perfil || '').trim().toUpperCase();
      if (req.user?.role === 'admin' || ['SUPER_ADMIN', 'ADMIN'].includes(perfil)) {
        return next();
      }
      return res.status(403).json({
        error: 'Acesso restrito: apenas SUPER_ADMIN ou ADMIN podem ajustar estoque.',
        code: 'AJUSTE_ESTOQUE_NAO_AUTORIZADO'
      });
    });
  };
}

module.exports = {
  JWT_SECRET,
  PERMISSOES_DISPONIVEIS,
  CDS_TOKEN_COOKIE,
  cabecalhoSetCookieToken,
  cabecalhoClearCookieToken,
  extrairToken,
  verificarToken,
  exigirAdmin,
  exigirSuperAdmin,
  verificarPermissaoEspecifica,
  verificarQualquerPermissaoEspecifica,
  exigirPerfilAjusteEstoque,
  exigirDiagnosticoCentral,
  buscarPermissoesUsuario
};

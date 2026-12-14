const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { gravarAuditoria } = require('../services/auditoria');
const db = require('../database');
const UsuarioEmpresaService = require('../services/empresas/UsuarioEmpresaService');
const { criarMiddlewareContextoEmpresa, exigirEmpresaAlvoDoContexto } = require('../services/fiscalNaoFiscal/empresaContexto');
const {
  validarUnidadeCozinhaNoLogin
} = require('../services/cozinha/cozinhaAuthUnidade');
const {
  JWT_SECRET,
  PERMISSOES_DISPONIVEIS,
  verificarToken,
  exigirAdmin,
  exigirSuperAdmin,
  verificarPermissaoEspecifica,
  exigirPerfilAjusteEstoque,
  buscarPermissoesUsuario,
  cabecalhoSetCookieToken,
  cabecalhoClearCookieToken
} = require('../middleware/auth');
const { exigirRecurso } = require('../middleware/validarRecursoImplantacao');
const { criarCatalogo: criarCatalogoPermissoesUsuarios } = require('../services/usuarios/catalogoPermissoesUsuarios');
const {
  salvarPermissoes: salvarPermissoesUsuario,
  listarPermissoes: listarPermissoesUsuario,
  validarPermissoesSelecionadas,
  validarPermissoesParaUsuario
} = require('../services/usuarios/PermissoesUsuarioService');

const PERFIS_USUARIO_CONHECIDOS = new Set([
  'SUPER_ADMIN',
  'ADMIN',
  'USUARIO',
  'SUPORTE',
  'SUPERVISOR',
  'GERENTE'
]);
const PERFIS_CRIACAO_USUARIO = new Set(['SUPER_ADMIN', 'ADMIN', 'USUARIO']);
const ROLES_CRIACAO_USUARIO = new Set(['admin', 'operador']);

function normalizarPerfilUsuario(valor) {
  if (typeof valor !== 'string' || !valor.trim()) return null;
  const perfil = valor.trim().toUpperCase();
  return PERFIS_USUARIO_CONHECIDOS.has(perfil) ? perfil : null;
}

function normalizarRoleUsuario(valor) {
  if (typeof valor !== 'string' || !valor.trim()) return null;
  return valor.trim().toLowerCase();
}

function permissaoInvalida(err) {
  return ['PERMISSOES_INVALIDAS', 'PERMISSAO_DESCONHECIDA', 'PERMISSAO_NAO_SELECIONAVEL'].includes(err?.code);
}

// Usuários é um módulo licenciável, mas alteração própria de senha permanece
// compartilhada pela autenticação e não depende da tela de gerenciamento.
router.use('/usuarios', (req, res, next) => {
  if (req.method === 'POST' && String(req.path || '').toLowerCase() === '/alterar-senha') {
    return next();
  }
  return exigirRecurso('usuarios')(req, res, next);
});

/** RC5.1.4 — jti de tokens de supervisor já consumidos (jti → expMs). */
const supervisorJtIsUsados = new Map();

function gerarSupervisorJti() {
  return crypto.randomUUID();
}

function limparSupervisorJtIsExpirados(agora = Date.now()) {
  for (const [jti, expMs] of supervisorJtIsUsados) {
    if (expMs != null && agora > expMs) {
      supervisorJtIsUsados.delete(jti);
    }
  }
}

/**
 * RC5.1.4 — registra uso único do jti. Retorna false se já estava utilizado.
 * @param {string} jti
 * @param {number} [expMs]
 * @returns {boolean}
 */
function registrarUsoSupervisorJti(jti, expMs) {
  if (!jti) return false;
  limparSupervisorJtIsExpirados();
  if (supervisorJtIsUsados.has(jti)) return false;
  supervisorJtIsUsados.set(
    jti,
    expMs != null ? Number(expMs) : Date.now() + 15 * 60 * 1000
  );
  return true;
}

/** Uso em testes — limpa o registro de jtis consumidos. */
function limparSupervisorTokensUsados() {
  supervisorJtIsUsados.clear();
}

function round3Escopo(n) {
  return Math.round(Number(n || 0) * 1000) / 1000;
}

/**
 * RC5.1.5 — normaliza escopo do token / operação.
 * Claims: pedido_id, produtos[], quantidades[] (aprovadas).
 * @param {object} raw
 * @returns {{ pedido_id: number|null, produtos: number[], quantidades: number[] }}
 */
function normalizarEscopoSupervisor(raw = {}) {
  const pedidoRaw = raw.pedido_id != null ? raw.pedido_id : raw.pedidoId;
  const pedidoId = pedidoRaw != null ? Number(pedidoRaw) : null;

  const pares = [];
  if (Array.isArray(raw.itens) && raw.itens.length) {
    for (const item of raw.itens) {
      pares.push({
        produto_id: Number(item.produto_id || item.produtoId),
        quantidade: round3Escopo(item.quantidade ?? item.quantidade_aprovada)
      });
    }
  } else {
    const produtos = Array.isArray(raw.produtos) ? raw.produtos : [];
    const quantidades = Array.isArray(raw.quantidades)
      ? raw.quantidades
      : (Array.isArray(raw.quantidades_aprovadas) ? raw.quantidades_aprovadas : []);
    for (let i = 0; i < produtos.length; i += 1) {
      const p = produtos[i];
      const q = quantidades[i];
      pares.push({
        produto_id: Number(p && typeof p === 'object' ? (p.produto_id || p.produtoId) : p),
        quantidade: round3Escopo(q && typeof q === 'object' ? (q.quantidade ?? q.quantidade_aprovada) : q)
      });
    }
  }

  const map = new Map();
  for (const par of pares) {
    if (!Number.isInteger(par.produto_id) || par.produto_id <= 0) continue;
    map.set(par.produto_id, round3Escopo((map.get(par.produto_id) || 0) + par.quantidade));
  }

  const agregados = [...map.entries()]
    .map(([produto_id, quantidade]) => ({ produto_id, quantidade }))
    .sort((a, b) => a.produto_id - b.produto_id);

  return {
    pedido_id: Number.isInteger(pedidoId) && pedidoId > 0 ? pedidoId : null,
    produtos: agregados.map((p) => p.produto_id),
    quantidades: agregados.map((p) => p.quantidade)
  };
}

function escoposSupervisorIguais(a, b) {
  if (!a || !b) return false;
  if (a.pedido_id !== b.pedido_id) return false;
  if (a.produtos.length !== b.produtos.length) return false;
  for (let i = 0; i < a.produtos.length; i += 1) {
    if (a.produtos[i] !== b.produtos[i]) return false;
    if (Math.abs(Number(a.quantidades[i]) - Number(b.quantidades[i])) > 1e-9) return false;
  }
  return true;
}

/**
 * RC5.1.5 — compara claims do token com a operação em execução.
 * @param {object} userPayload
 * @param {object} escopoOperacao
 */
function assertEscopoSupervisorToken(userPayload, escopoOperacao) {
  const tokenEscopo = normalizarEscopoSupervisor({
    pedido_id: userPayload.pedido_id,
    produtos: userPayload.produtos,
    quantidades: userPayload.quantidades != null
      ? userPayload.quantidades
      : userPayload.quantidades_aprovadas
  });
  const operacao = normalizarEscopoSupervisor(escopoOperacao);
  if (!escoposSupervisorIguais(tokenEscopo, operacao)) {
    const err = new Error('Token de autorização fora do escopo da operação.');
    err.code = 'TOKEN_FORA_DO_ESCOPO';
    throw err;
  }
}

function parsePositiveInteger(value) {
  const num = Number(value);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function auditarAcaoUsuario(req, acao, referenciaId, detalhes = {}) {
  const usuario = req.user || {};
  gravarAuditoria({
    usuario_id: usuario.id || null,
    usuario_nome: usuario.username || usuario.nome || null,
    modulo: 'usuarios',
    acao,
    referencia_tipo: 'usuario',
    referencia_id: referenciaId,
    detalhes: { ...detalhes, ip: req.ip || null },
    ip_requisicao: req.ip || null
  }).catch((auditErr) => console.error(`Erro ao gravar auditoria (${acao}):`, auditErr));
}

function responderErroInternoLogin(res, contexto, err) {
  console.error(`[LOGIN] ${contexto}:`, err);
  const mensagemBusy = err && /SQLITE_BUSY/i.test(String(err.message || ''));
  return res.status(mensagemBusy ? 503 : 500).json({
    error: mensagemBusy
      ? 'Banco de dados ocupado. Aguarde alguns segundos e tente novamente.'
      : 'Erro interno do servidor. Tente novamente.'
  });
}

function dbGetComRetry(sql, params, tentativasRestantes, callback) {
  db.get(sql, params, (err, row) => {
    if (err && /SQLITE_BUSY/i.test(String(err.message || '')) && tentativasRestantes > 0) {
      return setTimeout(
        () => dbGetComRetry(sql, params, tentativasRestantes - 1, callback),
        250
      );
    }
    callback(err, row);
  });
}

function finalizarLoginComUsuario(req, res, usuario) {
  buscarPermissoesUsuario(usuario.id, (errPerm, permissoes) => {
    if (errPerm) {
      return responderErroInternoLogin(res, 'ERRO PERMISSÕES', errPerm);
    }

    if (usuario.role === 'admin') {
      permissoes = PERMISSOES_DISPONIVEIS;
    }

    const terminalId = parsePositiveInteger(req.body?.terminal_id);
    const caixaSessaoId = parsePositiveInteger(req.body?.caixa_sessao_id);
    const unidadeCozinhaIdRaw = req.body?.unidade_cozinha_id != null
      ? req.body.unidade_cozinha_id
      : req.body?.unidadeCozinhaId;
    const empresaIdSessaoRaw = req.body?.empresa_id != null
      ? req.body.empresa_id
      : req.body?.empresaId;

    const emitirToken = (unidadeCozinhaId, extraDetalhe = {}) => {
      try {
        const token = jwt.sign(
          {
            id: usuario.id,
            usuario_id: usuario.id,
            username: usuario.username,
            nome: usuario.nome || usuario.username,
            role: usuario.role,
            perfil: usuario.perfil || 'USUARIO',
            permissoes,
            terminal_id: terminalId,
            caixa_sessao_id: caixaSessaoId,
            unidade_cozinha_id: unidadeCozinhaId
          },
          JWT_SECRET,
          { expiresIn: '8h' }
        );

        res.setHeader('Set-Cookie', cabecalhoSetCookieToken(token));
        res.json({
          token,
          user: {
            id: usuario.id,
            usuario_id: usuario.id,
            username: usuario.username,
            role: usuario.role,
            perfil: usuario.perfil || 'USUARIO',
            nome: usuario.nome || usuario.username,
            permissoes,
            terminal_id: terminalId,
            caixa_sessao_id: caixaSessaoId,
            unidade_cozinha_id: unidadeCozinhaId,
            troca_senha_obrigatoria: Number(usuario.troca_senha_obrigatoria) === 1
          },
          troca_senha_obrigatoria: Number(usuario.troca_senha_obrigatoria) === 1
        });

        gravarAuditoria({
          usuario_id: usuario.id,
          usuario_nome: usuario.username,
          modulo: 'auth',
          acao: 'login',
          referencia_tipo: 'usuario',
          referencia_id: usuario.id,
          detalhes: {
            ip: req.ip,
            username: usuario.username,
            unidade_cozinha_id: unidadeCozinhaId,
            ...extraDetalhe
          },
          ip_requisicao: req.ip || null
        }).catch((auditErr) => {
          console.error('Erro ao gravar auditoria de login:', auditErr);
        });
      } catch (tokenErr) {
        responderErroInternoLogin(res, 'ERRO TOKEN', tokenErr);
      }
    };

    const concluirLogin = (extraDetalhe = {}) => {
      // Valida unidade no cadastro ANTES de assinar o JWT (não confia no body).
      validarUnidadeCozinhaNoLogin({
        db,
        usuario,
        unidadeCozinhaIdRaw,
        empresaIdRaw: empresaIdSessaoRaw
      })
        .then((unidadeValidada) => {
          emitirToken(unidadeValidada, {
            ...extraDetalhe,
            unidade_cozinha_validada: unidadeValidada != null
          });
        })
        .catch((errUnidade) => {
          const status = errUnidade.statusCode || 403;
          const codigo = errUnidade.codigo || 'UNIDADE_NAO_AUTORIZADA';
          if (status >= 500) {
            return responderErroInternoLogin(res, 'ERRO UNIDADE COZINHA', errUnidade);
          }
          return res.status(status).json({
            success: false,
            error: errUnidade.message || 'Unidade de cozinha não autorizada.',
            mensagem: errUnidade.message || 'Unidade de cozinha não autorizada.',
            codigo
          });
        });
    };

    // Garante vínculo empresarial mínimo antes de qualquer módulo (PDV/ERP/Caixa).
    UsuarioEmpresaService.garantirAcessoEmpresarialMinimo(usuario, { db, user: usuario })
      .then((acesso) => {
        concluirLogin({
          empresas_disponiveis: Array.isArray(acesso.empresas) ? acesso.empresas.length : 0,
          empresas_vinculo_auto: !!acesso.healed
        });
      })
      .catch((errAcesso) => {
        console.error('Falha ao garantir acesso empresarial no login:', errAcesso);
        // Login não bloqueia por falha de vínculo; o seletor ainda tentará curar.
        // Unidade, se solicitada, ainda é validada em concluirLogin.
        concluirLogin({ empresas_vinculo_erro: errAcesso && errAcesso.message });
      });
  });
}

function isSupervisorPerfil(usuario) {
  const perfil = String(usuario?.perfil || '').trim().toUpperCase();
  return usuario?.role === 'admin' || ['SUPER_ADMIN', 'ADMIN', 'SUPERVISOR'].includes(perfil);
}

function verificarSupervisorToken(token, escopoOperacao = null) {
  return new Promise((resolve, reject) => {
    if (!token) {
      const err = new Error('Token de supervisor ausente.');
      err.code = 'AUTORIZACAO_REJEITADA';
      return reject(err);
    }

    // Verificação síncrona para check-and-set atômico do jti (RC5.1.4)
    let user;
    try {
      user = jwt.verify(token, JWT_SECRET);
    } catch (_) {
      const err = new Error('Token de supervisor inválido ou expirado.');
      err.code = 'AUTORIZACAO_REJEITADA';
      return reject(err);
    }

    if (!isSupervisorPerfil(user)) {
      const err = new Error('Usuário não possui permissão de supervisor.');
      err.code = 'AUTORIZACAO_REJEITADA';
      return reject(err);
    }

    const jti = user.jti;
    if (!jti) {
      const err = new Error('Token de supervisor sem identificador único.');
      err.code = 'AUTORIZACAO_REJEITADA';
      return reject(err);
    }

    // RC5.1.5 — valida escopo antes de consumir o jti
    if (escopoOperacao != null) {
      try {
        assertEscopoSupervisorToken(user, escopoOperacao);
      } catch (escopoErr) {
        return reject(escopoErr);
      }
    }

    const expMs = user.exp != null ? Number(user.exp) * 1000 : undefined;
    if (!registrarUsoSupervisorJti(jti, expMs)) {
      const err = new Error('Token de autorização já utilizado.');
      err.code = 'TOKEN_JA_UTILIZADO';
      return reject(err);
    }

    resolve(user);
  });
}

router.post('/supervisor/authorize', (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ error: 'Usuário e senha são obrigatórios' });
  }

  db.get(
    `SELECT * FROM usuarios WHERE username = ? AND COALESCE(ativo, 1) = 1`,
    [username],
    (err, usuario) => {
      if (err) {
        console.error('ERRO SQL LOGIN:', err);
        return res.status(500).json({
          error: 'Erro interno ao autenticar.'
        });
      }

      if (!usuario) {
        return res.status(401).json({ error: 'Usuário ou senha inválidos' });
      }

      const senhaValida = bcrypt.compareSync(password, usuario.password_hash);

      if (!senhaValida) {
        return res.status(401).json({ error: 'Usuário ou senha inválidos' });
      }

      if (!isSupervisorPerfil(usuario)) {
        return res.status(403).json({ error: 'Apenas supervisor pode autorizar este desconto.' });
      }

      const terminalId = parsePositiveInteger(req.body?.terminal_id);
      const caixaSessaoId = parsePositiveInteger(req.body?.caixa_sessao_id);

      // RC5.1.5 — escopo da operação autorizada (pedido + produtos + quantidades)
      const escopo = normalizarEscopoSupervisor(req.body || {});

      // RC5.1.4 — jti único; expiresIn permanece 15m
      const token = jwt.sign(
        {
          id: usuario.id,
          usuario_id: usuario.id,
          username: usuario.username,
          nome: usuario.nome || usuario.username,
          role: usuario.role,
          perfil: usuario.perfil || 'USUARIO',
          terminal_id: terminalId,
          caixa_sessao_id: caixaSessaoId,
          pedido_id: escopo.pedido_id,
          produtos: escopo.produtos,
          quantidades: escopo.quantidades
        },
        JWT_SECRET,
        { expiresIn: '15m', jwtid: gerarSupervisorJti() }
      );

      res.json({
        token,
        user: {
          id: usuario.id,
          usuario_id: usuario.id,
          username: usuario.username,
          nome: usuario.nome || usuario.username,
          role: usuario.role,
          perfil: usuario.perfil || 'USUARIO',
          terminal_id: terminalId,
          caixa_sessao_id: caixaSessaoId
        },
        escopo
      });
    }
  );
});

router.post('/login', (req, res) => {
  const { username, password } = req.body || {};

  if (!username || !password) {
    return res.status(400).json({ error: 'Usuário e senha são obrigatórios' });
  }

  if (typeof db.whenReady === 'function' && typeof db.isReady === 'function' && !db.isReady()) {
    return res.status(503).json({
      error: 'Sistema ainda inicializando. Aguarde alguns segundos e tente novamente.'
    });
  }

  dbGetComRetry(
    `SELECT * FROM usuarios WHERE username = ? AND COALESCE(ativo, 1) = 1`,
    [username],
    5,
    (err, usuario) => {
      if (err) {
        return responderErroInternoLogin(res, 'ERRO SQL LOGIN', err);
      }

      if (!usuario) {
        return res.status(401).json({ error: 'Usuário ou senha inválidos' });
      }

      if (!usuario.password_hash) {
        console.error('[LOGIN] Usuário sem password_hash:', usuario.username);
        return res.status(500).json({
          error: 'Conta de usuário incompleta. Contate o administrador.'
        });
      }

      let senhaValida = false;
      try {
        senhaValida = bcrypt.compareSync(password, usuario.password_hash);
      } catch (compareErr) {
        return responderErroInternoLogin(res, 'ERRO BCRYPT', compareErr);
      }

      if (!senhaValida) {
        return res.status(401).json({ error: 'Usuário ou senha inválidos' });
      }

      finalizarLoginComUsuario(req, res, usuario);
    }
  );
});

/**
 * Hotfix RC2.2 — detecta instalação em primeiro acesso (admin com troca obrigatória).
 * Público: usado pela tela de login para pré-preencher admin/1234.
 */
router.get('/primeiro-acesso', (req, res) => {
  db.get(
    `
      SELECT id, username
      FROM usuarios
      WHERE COALESCE(ativo, 1) = 1
        AND COALESCE(troca_senha_obrigatoria, 0) = 1
        AND LOWER(TRIM(username)) = 'admin'
      LIMIT 1
    `,
    [],
    (err, row) => {
      if (err) {
        return res.status(500).json({ error: 'Erro ao verificar primeiro acesso.' });
      }
      res.json({
        primeiro_acesso: Boolean(row),
        username: row ? 'admin' : null
      });
    }
  );
});

/**
 * Hotfix RC2.2 — troca de senha obrigatória no primeiro acesso.
 */
router.post('/primeiro-acesso/trocar-senha', verificarToken, (req, res) => {
  const usuarioId = req.user?.id || req.user?.usuario_id;
  const novaSenha = String(req.body?.nova_senha || req.body?.password || '').trim();
  const confirmar = String(req.body?.confirmar_senha || req.body?.confirmacao || '').trim();

  if (!usuarioId) {
    return res.status(401).json({ error: 'Não autenticado.' });
  }
  if (!novaSenha || novaSenha.length < 4) {
    return res.status(400).json({ error: 'Nova senha deve ter pelo menos 4 caracteres.' });
  }
  if (novaSenha !== confirmar) {
    return res.status(400).json({ error: 'Confirmação de senha não confere.' });
  }
  if (novaSenha === '1234') {
    return res.status(400).json({ error: 'Escolha uma senha diferente da senha inicial.' });
  }

  db.get(
    `SELECT id, username, troca_senha_obrigatoria FROM usuarios WHERE id = ? AND COALESCE(ativo, 1) = 1`,
    [usuarioId],
    (err, usuario) => {
      if (err) {
        return res.status(500).json({ error: 'Erro ao carregar usuário.' });
      }
      if (!usuario) {
        return res.status(404).json({ error: 'Usuário não encontrado.' });
      }
      if (Number(usuario.troca_senha_obrigatoria) !== 1) {
        return res.status(400).json({ error: 'Troca de senha no primeiro acesso não é necessária.' });
      }

      const hash = bcrypt.hashSync(novaSenha, 10);
      db.run(
        `UPDATE usuarios SET password_hash = ?, troca_senha_obrigatoria = 0 WHERE id = ?`,
        [hash, usuarioId],
        function updateErr(updateErr) {
          if (updateErr) {
            return res.status(500).json({ error: 'Falha ao atualizar senha.' });
          }

          gravarAuditoria({
            usuario_id: usuarioId,
            usuario_nome: usuario.username,
            modulo: 'auth',
            acao: 'primeiro_acesso_trocar_senha',
            referencia_tipo: 'usuario',
            referencia_id: usuarioId,
            detalhes: { username: usuario.username },
            ip_requisicao: req.ip || null
          }).catch(() => {});

          res.json({
            success: true,
            troca_senha_obrigatoria: false,
            message: 'Senha alterada com sucesso.'
          });
        }
      );
    }
  );
});

router.post('/verificar', verificarToken, (req, res) => {
  res.json({ valid: true, user: req.user });
});

router.post('/logout', verificarToken, (req, res) => {
  const usuario = req.user;
  gravarAuditoria({
    usuario_id: usuario?.id || null,
    usuario_nome: usuario?.username || usuario?.nome || null,
    modulo: 'auth',
    acao: 'logout',
    referencia_tipo: 'usuario',
    referencia_id: usuario?.id || null,
    detalhes: { ip: req.ip },
    ip_requisicao: req.ip || null
  }).catch((auditErr) => {
    console.error('Erro ao gravar auditoria de logout:', auditErr);
  });

  res.setHeader('Set-Cookie', cabecalhoClearCookieToken());
  res.json({ message: 'Logout realizado com sucesso' });
});

router.get('/permissoes-disponiveis', exigirAdmin, (req, res) => {
  res.json(PERMISSOES_DISPONIVEIS);
});

router.get('/usuarios/catalogo-permissoes', exigirAdmin, (req, res) => {
  res.json(criarCatalogoPermissoesUsuarios(PERMISSOES_DISPONIVEIS));
});

function filtroStatusUsuarios(status) {
  const s = String(status || 'ativos').toLowerCase();
  if (s === 'inativos') return 'WHERE COALESCE(ativo, 1) = 0';
  if (s === 'todos') return '';
  return 'WHERE COALESCE(ativo, 1) = 1';
}

router.get('/usuarios', verificarToken, (req, res) => {
  const filtro = filtroStatusUsuarios(req.query.status);

  db.all(
    `SELECT
        u.id,
        u.username,
        u.nome,
        u.role,
        COALESCE(u.perfil, 'USUARIO') as perfil,
        COALESCE(u.pode_alterar_senhas, 0) as pode_alterar_senhas,
        COALESCE(u.empresa_abrangencia, 'ESPECIFICAS') AS empresa_abrangencia,
        COALESCE(u.ativo, 1) AS ativo,
        u.created_at,
        COALESCE(GROUP_CONCAT(up.permissao), '') AS permissoes
     FROM usuarios u
     LEFT JOIN usuario_permissoes up ON up.usuario_id = u.id AND up.permitido = 1
     ${filtro}
     GROUP BY u.id
     ORDER BY u.username`,
    [],
    (err, usuarios) => {
      if (err) {
        return res.status(500).json({ error: 'Erro ao listar usuários.' });
      }

      const usuariosComPermissoes = (usuarios || []).map(u => ({
        ...u,
        permissoes: u.permissoes ? u.permissoes.split(',') : []
      }));

      res.json(usuariosComPermissoes);
    }
  );
});

router.post('/usuarios', exigirAdmin, (req, res) => {
  const username = String(req.body?.username || '').trim();
  const nome = String(req.body?.nome || username).trim() || username;
  const password = String(req.body?.password || '');
  const roleFoiInformada = req.body?.role != null && String(req.body.role).trim() !== '';
  const perfilFoiInformado = req.body?.perfil != null && String(req.body.perfil).trim() !== '';
  const roleInformada = roleFoiInformada ? normalizarRoleUsuario(req.body.role) : null;
  const perfilInformado = perfilFoiInformado ? normalizarPerfilUsuario(req.body.perfil) : null;
  const temPermissoes = Object.prototype.hasOwnProperty.call(req.body || {}, 'permissoes');
  const permissoes = temPermissoes ? req.body.permissoes : [];
  let role = roleInformada || 'operador';
  let perfil = perfilInformado || 'USUARIO';
  let podeAlterarSenhas = req.body?.pode_alterar_senhas === 1 || req.body?.pode_alterar_senhas === true ? 1 : 0;
  const abrangenciaFoiInformada = req.body?.empresa_abrangencia != null;
  let abrangencia = UsuarioEmpresaService.normalizarAbrangencia(req.body?.empresa_abrangencia);
  const empresasEspecificas = Array.isArray(req.body?.empresas)
    ? req.body.empresas.map((e) => Number(e && (e.empresa_id != null ? e.empresa_id : e.id != null ? e.id : e))).filter((n) => Number.isInteger(n) && n > 0)
    : null;

  if (!username || !password) {
    return res.status(400).json({ error: 'Usuário e senha são obrigatórios.' });
  }

  if (password.length < 4) {
    return res.status(400).json({ error: 'A senha deve ter pelo menos 4 caracteres.' });
  }

  if ((roleFoiInformada && !roleInformada) || (perfilFoiInformado && !perfilInformado)) {
    return res.status(400).json({ error: 'Perfil ou role inválido.' });
  }
  try {
    validarPermissoesSelecionadas(permissoes, PERMISSOES_DISPONIVEIS);
  } catch (err) {
    return res.status(400).json({ error: err.message, code: err.code });
  }
  const perfilLogado = String(req.user?.perfil || 'USUARIO').toUpperCase();
  if (perfil === 'SUPER_ADMIN' && perfilLogado !== 'SUPER_ADMIN') {
    return res.status(403).json({ error: 'Apenas SUPER_ADMIN pode criar outros SUPER_ADMINs.' });
  }

  db.get(
    `SELECT id, role, perfil, pode_alterar_senhas, empresa_abrangencia,
            COALESCE(ativo, 1) AS ativo
       FROM usuarios WHERE username = ?`,
    [username],
    async (errBusca, existente) => {
    if (errBusca) {
      return res.status(500).json({ error: 'Erro ao validar usuário.' });
    }

    if (existente && existente.ativo === 1) {
      return res.status(409).json({ error: 'Já existe um usuário ativo com esse login.' });
    }

    if (existente && existente.ativo === 0) {
      if (!roleFoiInformada) role = existente.role || role;
      else if (normalizarRoleUsuario(existente.role) === roleInformada) role = existente.role;
      if (!perfilFoiInformado) perfil = existente.perfil || perfil;
      else if (normalizarPerfilUsuario(existente.perfil) === perfilInformado) perfil = existente.perfil;
      if (req.body?.pode_alterar_senhas == null) {
        podeAlterarSenhas = Number(existente.pode_alterar_senhas) === 1 ? 1 : 0;
      }
      if (!abrangenciaFoiInformada) {
        abrangencia = UsuarioEmpresaService.normalizarAbrangencia(existente.empresa_abrangencia);
      }
    }

    if ((!ROLES_CRIACAO_USUARIO.has(role) &&
          !(existente && existente.ativo === 0 && normalizarRoleUsuario(role) === normalizarRoleUsuario(existente.role))) ||
        (!PERFIS_CRIACAO_USUARIO.has(perfil) &&
          !(existente && existente.ativo === 0 && normalizarPerfilUsuario(existente.perfil) === normalizarPerfilUsuario(perfil)))) {
      return res.status(400).json({ error: 'Role ou perfil auxiliar não pode ser atribuído a um novo usuário.' });
    }

    if (perfil === 'SUPER_ADMIN' && perfilLogado !== 'SUPER_ADMIN') {
      return res.status(403).json({ error: 'Apenas SUPER_ADMIN pode criar outros SUPER_ADMINs.' });
    }

    try {
      await validarPermissoesParaUsuario(
        db, existente && existente.ativo === 0 ? existente.id : null, permissoes, PERMISSOES_DISPONIVEIS
      );
    } catch (errPermissoes) {
      return res.status(permissaoInvalida(errPermissoes) ? 400 : 500).json({
        error: errPermissoes.message || 'Não foi possível validar as permissões.',
        code: errPermissoes.code || 'PERMISSOES_USUARIO_FALHOU'
      });
    }

    const hash = bcrypt.hashSync(password, 10);

    const finalizarCadastro = async (usuarioId) => {
      const detalhesCadastro = {
        username,
        nome,
        role,
        perfil,
        reativado: !!(existente && existente.ativo === 0)
      };

      // Vínculo empresarial do novo operador (Sprint 01):
      // - TODAS: não depende de vínculo (abrangência cobre todas as ativas).
      // - ESPECIFICAS: sincroniza EXATAMENTE as empresas informadas; lista
      //   ausente/vazia = zero vínculos = acesso bloqueado (sem auto-vínculo).
      let vinculosEmpresas = [];
      if (!UsuarioEmpresaService.administradorOperacional({ role, perfil })) {
        try {
          if (abrangencia === 'ESPECIFICAS') {
            await sincronizarEmpresasEspecificas(usuarioId, empresasEspecificas || [], { db });
            const vinculos = await UsuarioEmpresaService.listarVinculosDoUsuario(usuarioId, { db });
            vinculosEmpresas = vinculos
              .filter((v) => Number(v.ativo) === 1)
              .map((v) => v.empresa_id);
          }
          detalhesCadastro.empresas_vinculadas = vinculosEmpresas;
        } catch (errVinculo) {
          console.error('Falha ao vincular empresas ao novo operador:', errVinculo);
          return res.status(500).json({
            error: 'Usuário criado, mas não foi possível configurar as empresas. Tente novamente.',
            code: 'VINCULO_EMPRESA_FALHOU',
            id: usuarioId
          });
        }
      }

      // Persiste a abrangência (vínculos ESPECÍFICAS já sincronizados acima;
      // TODAS não depende de vínculo — não vira admin operacional).
      const abrangenciaFinal = abrangencia;
      if (!UsuarioEmpresaService.administradorOperacional({ role, perfil })) {
        try {
          await UsuarioEmpresaService.definirAbrangenciaEmpresa(usuarioId, abrangenciaFinal, { db });
        } catch (errAbr) {
          console.error('Falha ao configurar abrangência empresarial:', errAbr);
          return res.status(500).json({
            error: 'Usuário criado, mas a abrangência de empresas não foi gravada. Tente novamente.',
            code: 'ABRANGENCIA_FALHOU',
            id: usuarioId
          });
        }
      }
      detalhesCadastro.empresa_abrangencia = abrangenciaFinal;

      let permissoesSalvas;
      try {
        permissoesSalvas = await salvarPermissoesUsuario(
          db, usuarioId, permissoes, PERMISSOES_DISPONIVEIS
        );
      } catch (errPermissoes) {
        console.error('Falha ao salvar permissões do usuário:', errPermissoes);
        return res.status(permissaoInvalida(errPermissoes) ? 400 : 500).json({
          error: errPermissoes.message || 'Usuário criado, mas não foi possível salvar as permissões.',
          code: errPermissoes.code || 'PERMISSOES_USUARIO_FALHOU',
          id: usuarioId
        });
      }

      auditarAcaoUsuario(req, 'criar_usuario', usuarioId, {
        ...detalhesCadastro,
        permissoes: permissoesSalvas
      });
      return res.json({
        id: usuarioId,
        username,
        nome,
        role,
        perfil,
        pode_alterar_senhas: podeAlterarSenhas,
        permissoes: permissoesSalvas,
        empresas_vinculadas: detalhesCadastro.empresas_vinculadas || [],
        message: existente
          ? 'Usuário reativado com sucesso.'
          : role === 'admin'
            ? 'Usuário administrador cadastrado com sucesso.'
            : 'Usuário cadastrado com sucesso.'
      });
    };

    if (existente && existente.ativo === 0) {
      return db.run(
        `UPDATE usuarios
         SET password_hash = ?, role = ?, nome = ?, perfil = ?, pode_alterar_senhas = ?, ativo = 1,
             empresa_abrangencia = ?
         WHERE id = ?`,
        [hash, role, nome, perfil, podeAlterarSenhas, abrangencia, existente.id],
        function (errUpdate) {
          if (errUpdate) {
            return res.status(500).json({ error: 'Erro ao reativar usuário.' });
          }
          finalizarCadastro(existente.id);
        }
      );
    }

    db.run(
      `INSERT INTO usuarios (username, password_hash, role, nome, perfil, pode_alterar_senhas, ativo, empresa_abrangencia) VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
      [username, hash, role, nome, perfil, podeAlterarSenhas, abrangencia],
      function (errInsert) {
        if (errInsert) {
          return res.status(500).json({ error: 'Erro ao cadastrar usuário.' });
        }

        finalizarCadastro(this.lastID);
      }
    );
  });
});

const exigirContexto = criarMiddlewareContextoEmpresa(db, { obrigatorio: true });

/**
 * Sprint 01 — ESPECIFICAS: deixa ativos exatamente os vínculos informados
 * e inativa os demais. Lista vazia = nenhum vínculo (acesso bloqueado).
 */
async function sincronizarEmpresasEspecificas(usuarioId, empresaIds, opts = {}) {
  const { db: dbOp } = opts;
  const atuais = await UsuarioEmpresaService.listarVinculosDoUsuario(usuarioId, { db: dbOp });
  const desejadas = new Set((empresaIds || []).map(Number));
  for (const vinculo of atuais) {
    const eid = Number(vinculo.empresa_id);
    const deveAtivo = desejadas.has(eid);
    const estaAtivo = Number(vinculo.ativo) === 1;
    if (deveAtivo && !estaAtivo) {
      await UsuarioEmpresaService.vincularUsuarioEmpresa(usuarioId, { empresaId: eid }, { db: dbOp });
    } else if (!deveAtivo && estaAtivo) {
      await UsuarioEmpresaService.inativarVinculo(usuarioId, { empresaId: eid }, { db: dbOp });
    }
  }
  for (const eid of desejadas) {
    const jaTem = (atuais || []).some((v) => Number(v.empresa_id) === eid);
    if (!jaTem) {
      await UsuarioEmpresaService.vincularUsuarioEmpresa(usuarioId, { empresaId: eid }, { db: dbOp });
    }
  }
}

function responderErroVinculo(res, err) {
  const code = err && err.code ? err.code : 'ERRO_VINCULO';
  const STATUS_POR_CODIGO = {
    EMPRESA_OBRIGATORIA: 400,
    EMPRESA_NAO_ENCONTRADA: 404,
    EMPRESA_INATIVA: 400,
    EMPRESA_NAO_AUTORIZADA: 403,
    EMPRESA_ID_OBRIGATORIO: 400,
    USUARIO_OBRIGATORIO: 400,
    VINCULO_EMPRESA_DUPLICADO: 409,
    VINCULO_NAO_ENCONTRADO: 404,
    VINCULO_JA_INATIVO: 409
  };
  const status = Number(err && err.status) || STATUS_POR_CODIGO[code] || 500;
  const payload = {
    error: err && err.message ? err.message : 'Erro ao processar vínculo empresarial.',
    code
  };
  if (err && err.usuario_id != null) payload.usuario_id = err.usuario_id;
  if (err && err.empresa_id != null) payload.empresa_id = err.empresa_id;
  if (status >= 500) console.error('Erro em vínculo usuário-empresa:', err);
  return res.status(status).json(payload);
}

router.get('/usuarios/:id/empresas', exigirAdmin, exigirContexto, async (req, res) => {
  try {
    const lista = await UsuarioEmpresaService.listarVinculosDoUsuario(req.params.id, { db });
    return res.json(lista);
  } catch (err) {
    return responderErroVinculo(res, err);
  }
});

router.post('/usuarios/:id/empresas', exigirAdmin, exigirContexto, async (req, res) => {
  try {
    const empresaId = exigirEmpresaAlvoDoContexto(req.empresaId, req.body || {});
    const vinculo = await UsuarioEmpresaService.vincularUsuarioEmpresa(
      req.params.id,
      { empresaId },
      { db }
    );
    return res.status(201).json(vinculo);
  } catch (err) {
    return responderErroVinculo(res, err);
  }
});

router.patch('/usuarios/:id/empresas/:empresaId', exigirAdmin, exigirContexto, async (req, res) => {
  try {
    const empresaId = exigirEmpresaAlvoDoContexto(req.empresaId, req.params.empresaId);
    const ativo = req.body && req.body.ativo;
    if (Number(ativo) === 1) {
      const vinculo = await UsuarioEmpresaService.vincularUsuarioEmpresa(
        req.params.id,
        { empresaId },
        { db }
      );
      return res.json(vinculo);
    }
    const vinculo = await UsuarioEmpresaService.inativarVinculo(
      req.params.id,
      { empresaId },
      { db }
    );
    return res.json(vinculo);
  } catch (err) {
    return responderErroVinculo(res, err);
  }
});

router.delete('/usuarios/:id/empresas/:empresaId', exigirAdmin, exigirContexto, async (req, res) => {
  try {
    const empresaId = exigirEmpresaAlvoDoContexto(req.empresaId, req.params.empresaId);
    const vinculo = await UsuarioEmpresaService.inativarVinculo(
      req.params.id,
      { empresaId },
      { db }
    );
    return res.json(vinculo);
  } catch (err) {
    return responderErroVinculo(res, err);
  }
});

router.put('/usuarios/:id', exigirAdmin, (req, res) => {
  const id = Number(req.params.id);
  const nome = typeof req.body?.nome === 'string' ? req.body.nome.trim() : null;
  const roleFoiInformada = req.body?.role != null && String(req.body.role).trim() !== '';
  const perfilFoiInformado = req.body?.perfil != null && String(req.body.perfil).trim() !== '';
  const roleInformada = roleFoiInformada ? normalizarRoleUsuario(req.body.role) : null;
  const perfilInformado = perfilFoiInformado ? normalizarPerfilUsuario(req.body.perfil) : null;
  const temPermissoes = Object.prototype.hasOwnProperty.call(req.body || {}, 'permissoes');
  const permissoes = temPermissoes ? req.body.permissoes : null;
  const podeAlterarSenhasFoiInformado = Object.prototype.hasOwnProperty.call(req.body || {}, 'pode_alterar_senhas');
  const password = String(req.body?.password || '');
  const abrangenciaFoiInformada = Object.prototype.hasOwnProperty.call(req.body || {}, 'empresa_abrangencia');
  const abrangenciaInformada = abrangenciaFoiInformada
    ? UsuarioEmpresaService.normalizarAbrangencia(req.body.empresa_abrangencia)
    : null;
  const empresasEspecificas = Array.isArray(req.body?.empresas)
    ? req.body.empresas.map((e) => Number(e && (e.empresa_id != null ? e.empresa_id : e.id != null ? e.id : e))).filter((n) => Number.isInteger(n) && n > 0)
    : null;

  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'ID inválido.' });
  }
  if (req.body?.nome != null && !nome) {
    return res.status(400).json({ error: 'O nome do usuário não pode ficar vazio.' });
  }
  if ((roleFoiInformada && !roleInformada) || (perfilFoiInformado && !perfilInformado)) {
    return res.status(400).json({ error: 'Perfil ou role inválido.' });
  }
  if (temPermissoes) {
    try {
      validarPermissoesSelecionadas(permissoes, PERMISSOES_DISPONIVEIS);
    } catch (err) {
      return res.status(400).json({ error: err.message, code: err.code });
    }
  }
  if (password && password.length < 4) {
    return res.status(400).json({ error: 'A senha deve ter pelo menos 4 caracteres.' });
  }

  const perfilLogado = String(req.user?.perfil || 'USUARIO').toUpperCase();
  db.get('SELECT * FROM usuarios WHERE id = ?', [id], (errBusca, usuario) => {
    if (errBusca) {
      return res.status(500).json({ error: 'Erro ao localizar usuário.' });
    }
    if (!usuario) {
      return res.status(404).json({ error: 'Usuário não encontrado.' });
    }

    const executarAtualizacao = async () => {
      const roleExistente = normalizarRoleUsuario(usuario.role);
      let role = roleInformada || usuario.role || 'operador';
      if (roleInformada && roleExistente === roleInformada) role = usuario.role;
      const perfilExistente = normalizarPerfilUsuario(usuario.perfil);
      let perfil = perfilInformado || perfilExistente || usuario.perfil || 'USUARIO';
      if (perfilInformado && perfilExistente === perfilInformado) {
        perfil = usuario.perfil;
      }

      if (!ROLES_CRIACAO_USUARIO.has(role) && normalizarRoleUsuario(role) !== roleExistente) {
        return res.status(400).json({ error: 'Role auxiliar só pode ser preservada no usuário existente.' });
      }
      if (!PERFIS_CRIACAO_USUARIO.has(perfil) && perfil !== usuario.perfil &&
          normalizarPerfilUsuario(perfil) !== perfilExistente) {
        return res.status(400).json({ error: 'Perfil auxiliar só pode ser preservado no usuário existente.' });
      }
      if (perfil === 'SUPER_ADMIN' && perfilLogado !== 'SUPER_ADMIN') {
        return res.status(403).json({ error: 'Apenas SUPER_ADMIN pode definir perfil SUPER_ADMIN.' });
      }
      if (String(usuario.perfil || '').toUpperCase() === 'SUPER_ADMIN' && perfilLogado !== 'SUPER_ADMIN') {
        return res.status(403).json({ error: 'Apenas SUPER_ADMIN pode alterar outro SUPER_ADMIN.' });
      }

      const podeAlterarSenhas = podeAlterarSenhasFoiInformado
        ? (req.body.pode_alterar_senhas === 1 || req.body.pode_alterar_senhas === true ? 1 : 0)
        : (Number(usuario.pode_alterar_senhas) === 1 ? 1 : 0);
      const abrangencia = abrangenciaFoiInformada
        ? abrangenciaInformada
        : UsuarioEmpresaService.normalizarAbrangencia(usuario.empresa_abrangencia);

      if (temPermissoes) {
        await validarPermissoesParaUsuario(db, id, permissoes, PERMISSOES_DISPONIVEIS);
      }

      const params = password
        ? [
          role, nome, perfil, podeAlterarSenhas, bcrypt.hashSync(password, 10), id
        ]
        : [role, nome, perfil, podeAlterarSenhas, id];
      const sql = password
        ? `UPDATE usuarios SET role = ?, nome = COALESCE(?, nome), perfil = ?, pode_alterar_senhas = ?, password_hash = ? WHERE id = ?`
        : `UPDATE usuarios SET role = ?, nome = COALESCE(?, nome), perfil = ?, pode_alterar_senhas = ? WHERE id = ?`;
      await new Promise((resolve, reject) => {
        db.run(sql, params, (errUpdate) => (errUpdate ? reject(errUpdate) : resolve()));
      });

      const detalhesAtualizacao = {
        nome: nome || usuario.nome || usuario.username,
        role,
        perfil,
        pode_alterar_senhas: podeAlterarSenhas,
        senha_alterada: !!password,
        empresa_abrangencia: abrangencia
      };
      if (!UsuarioEmpresaService.administradorOperacional({ role, perfil })) {
        try {
          await UsuarioEmpresaService.definirAbrangenciaEmpresa(id, abrangencia, { db });
          if (abrangencia === 'ESPECIFICAS' && empresasEspecificas) {
            await sincronizarEmpresasEspecificas(id, empresasEspecificas, { db });
          }
          const vinculos = await UsuarioEmpresaService.listarVinculosDoUsuario(id, { db });
          detalhesAtualizacao.empresas_vinculadas = vinculos
            .filter((v) => Number(v.ativo) === 1)
            .map((v) => v.empresa_id);
        } catch (errVinculo) {
          console.error('Falha ao garantir vínculos na atualização do usuário:', errVinculo);
          return res.status(500).json({
            error: 'Usuário atualizado parcialmente, mas sem vínculo de empresa. Tente novamente.',
            code: 'VINCULO_EMPRESA_FALHOU'
          });
        }
      }

      let permissoesSalvas;
      try {
        permissoesSalvas = temPermissoes
          ? await salvarPermissoesUsuario(db, id, permissoes, PERMISSOES_DISPONIVEIS)
          : await listarPermissoesUsuario(db, id);
      } catch (errPermissoes) {
        console.error('Falha ao salvar permissões do usuário:', errPermissoes);
        return res.status(permissaoInvalida(errPermissoes) ? 400 : 500).json({
          error: errPermissoes.message || 'Usuário atualizado, mas não foi possível salvar as permissões.',
          code: errPermissoes.code || 'PERMISSOES_USUARIO_FALHOU'
        });
      }

      auditarAcaoUsuario(req, 'atualizar_usuario', id, {
        ...detalhesAtualizacao,
        permissoes: permissoesSalvas
      });
      return res.json({
        message: 'Usuário atualizado com sucesso.',
        nome: detalhesAtualizacao.nome,
        role,
        perfil,
        pode_alterar_senhas: podeAlterarSenhas,
        empresa_abrangencia: abrangencia,
        permissoes: permissoesSalvas,
        empresas_vinculadas: detalhesAtualizacao.empresas_vinculadas || []
      });
    };

    executarAtualizacao().catch((err) => {
      console.error('Falha ao atualizar usuário:', err);
      return res.status(permissaoInvalida(err) ? 400 : 500).json({
        error: err.message || 'Erro ao atualizar usuário.',
        code: err.code || 'ATUALIZACAO_USUARIO_FALHOU'
      });
    });
  });
});

router.patch('/usuarios/:id/desativar', verificarToken, exigirSuperAdmin, (req, res) => {
  const idUsuario = req.params.id;
  const perfilLogado = String(req.user?.perfil || '').toUpperCase();

  if (String(req.user.id) === String(idUsuario)) {
    return res.status(400).json({
      erro: 'Você não pode desativar seu próprio usuário.'
    });
  }

  db.run(
    `UPDATE usuarios SET ativo = 0 WHERE id = ?`,
    [idUsuario],
    function (err) {
      if (err) {
        console.error('Erro ao desativar usuário:', err);
        return res.status(500).json({ erro: 'Erro ao desativar usuário.' });
      }

      if (this.changes === 0) {
        return res.status(404).json({ erro: 'Usuário não encontrado.' });
      }

      auditarAcaoUsuario(req, 'desativar_usuario', idUsuario, { perfil_executor: perfilLogado });

      res.json({
        sucesso: true,
        mensagem: 'Usuário desativado com sucesso.'
      });
    }
  );
});

/* ---------------- Sprint 01 — abrangência e permissões por empresa --- */

router.get('/usuarios/:id/abrangencia-empresa', exigirAdmin, async (req, res) => {
  try {
    const out = await UsuarioEmpresaService.obterAbrangenciaEmpresa(req.params.id, { db });
    const vinculos = await UsuarioEmpresaService.listarVinculosDoUsuario(req.params.id, { db });
    return res.json({
      ...out,
      empresas: vinculos.filter((v) => Number(v.ativo) === 1).map((v) => v.empresa_id)
    });
  } catch (err) {
    return responderErroVinculo(res, err);
  }
});

router.put('/usuarios/:id/abrangencia-empresa', exigirAdmin, async (req, res) => {
  try {
    const modo = req.body && (req.body.modo != null ? req.body.modo : req.body.empresa_abrangencia);
    if (!UsuarioEmpresaService.ABRANGENCIAS_EMPRESA.includes(String(modo || '').trim().toUpperCase())) {
      return res.status(400).json({
        error: "Abrangência deve ser 'TODAS' ou 'ESPECIFICAS'.",
        code: 'ABRANGENCIA_INVALIDA'
      });
    }
    const out = await UsuarioEmpresaService.definirAbrangenciaEmpresa(req.params.id, modo, { db });
    return res.json(out);
  } catch (err) {
    return responderErroVinculo(res, err);
  }
});

router.get('/usuarios/:id/empresas/:empresaId/permissoes', exigirAdmin, exigirContexto, async (req, res) => {
  try {
    const empresaId = exigirEmpresaAlvoDoContexto(req.empresaId, req.params.empresaId);
    const out = await UsuarioEmpresaService.listarPermissoesEmpresa(
      req.params.id,
      { empresaId },
      { db }
    );
    return res.json(out);
  } catch (err) {
    return responderErroVinculo(res, err);
  }
});

router.put('/usuarios/:id/empresas/:empresaId/permissoes', exigirAdmin, exigirContexto, async (req, res) => {
  try {
    const empresaId = exigirEmpresaAlvoDoContexto(req.empresaId, req.params.empresaId);
    const out = await UsuarioEmpresaService.definirPermissoesEmpresa(
      req.params.id,
      { empresaId },
      req.body && req.body.permissoes,
      { db }
    );
    return res.json(out);
  } catch (err) {
    return responderErroVinculo(res, err);
  }
});

router.put('/usuarios/:id/empresas/permissoes', exigirAdmin, exigirContexto, async (req, res) => {
  try {
    const lote = req.body && (req.body.empresas || req.body.lote);
    if (!Array.isArray(lote) || lote.length === 0) {
      return res.status(400).json({
        error: 'O lote de permissões empresariais deve conter pelo menos uma empresa.',
        code: 'LOTE_PERMISSOES_EMPRESA_INVALIDO'
      });
    }
    for (const item of lote) {
      exigirEmpresaAlvoDoContexto(req.empresaId, item && item.empresaId);
    }
    const out = await UsuarioEmpresaService.definirLotePermissoesEmpresa(
      req.params.id,
      lote,
      { db }
    );
    return res.json(out);
  } catch (err) {
    return responderErroVinculo(res, err);
  }
});

router.put('/usuarios/:id/empresas/:empresaId/permissoes/:permissao', exigirAdmin, exigirContexto, async (req, res) => {
  try {
    const empresaId = exigirEmpresaAlvoDoContexto(req.empresaId, req.params.empresaId);
    const corpo = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
      ? req.body
      : null;
    if (!corpo) {
      return res.status(400).json({
        error: 'permitido deve ser 0, 1, false ou true.',
        code: 'PERMISSAO_EMPRESA_VALOR_INVALIDO'
      });
    }
    const possuiPermitido = Object.prototype.hasOwnProperty.call(corpo, 'permitido');
    const possuiAtivo = Object.prototype.hasOwnProperty.call(corpo, 'ativo');
    if (possuiPermitido && possuiAtivo) {
      return res.status(400).json({
        error: 'Informe permitido ou ativo, não ambos.',
        code: 'PERMISSAO_EMPRESA_VALOR_AMBIGUO'
      });
    }
    if (!possuiPermitido && !possuiAtivo) {
      return res.status(400).json({
        error: 'permitido deve ser 0, 1, false ou true.',
        code: 'PERMISSAO_EMPRESA_VALOR_INVALIDO'
      });
    }
    const permitido = possuiPermitido ? corpo.permitido : corpo.ativo;
    if (permitido !== 0 && permitido !== 1 && permitido !== false && permitido !== true) {
      return res.status(400).json({
        error: 'permitido deve ser 0, 1, false ou true.',
        code: 'PERMISSAO_EMPRESA_VALOR_INVALIDO'
      });
    }
    const out = await UsuarioEmpresaService.definirPermissaoEmpresa(
      req.params.id,
      { empresaId },
      req.params.permissao,
      permitido,
      { db }
    );
    return res.json(out);
  } catch (err) {
    return responderErroVinculo(res, err);
  }
});

router.patch('/usuarios/:id/ativar', verificarToken, exigirSuperAdmin, (req, res) => {
  const idUsuario = req.params.id;
  const perfilLogado = String(req.user?.perfil || '').toUpperCase();

  db.run(
    `UPDATE usuarios SET ativo = 1 WHERE id = ?`,
    [idUsuario],
    function (err) {
      if (err) {
        console.error('Erro ao reativar usuário:', err);
        return res.status(500).json({ erro: 'Erro ao reativar usuário.' });
      }

      if (this.changes === 0) {
        return res.status(404).json({ erro: 'Usuário não encontrado.' });
      }

      db.get(
        'SELECT id, role, perfil FROM usuarios WHERE id = ?',
        [idUsuario],
        async (errUser, usuarioAtivo) => {
          if (errUser) {
            console.error('Erro ao carregar usuário reativado:', errUser);
            return res.status(500).json({ erro: 'Erro ao reativar usuário.' });
          }

          let empresasVinculadas = [];
          try {
            // Sprint 01 — reativação não faz auto-vínculo implícito: ESPECÍFICAS
            // sem seleção permanece bloqueada até autorização explícita; TODAS
            // não depende de vínculo. Reporta apenas vínculos já existentes.
            if (usuarioAtivo && !UsuarioEmpresaService.administradorOperacional(usuarioAtivo)) {
              const vinculos = await UsuarioEmpresaService.listarVinculosDoUsuario(idUsuario, { db });
              empresasVinculadas = vinculos
                .filter((v) => Number(v.ativo) === 1)
                .map((v) => v.empresa_id);
            }
          } catch (errVinculo) {
            console.error('Falha ao consultar vínculos na reativação:', errVinculo);
          }

          auditarAcaoUsuario(req, 'reativar_usuario', idUsuario, {
            perfil_executor: perfilLogado,
            empresas_vinculadas: empresasVinculadas
          });

          res.json({
            sucesso: true,
            mensagem: 'Usuário reativado com sucesso.',
            empresas_vinculadas: empresasVinculadas
          });
        }
      );
    }
  );
});

router.delete('/usuarios/:id', verificarToken, exigirSuperAdmin, (req, res) => {
  const idUsuario = req.params.id;
  const perfilLogado = String(req.user?.perfil || '').toUpperCase();

  if (String(req.user.id) === String(idUsuario)) {
    return res.status(400).json({
      erro: 'Você não pode excluir seu próprio usuário.'
    });
  }

  db.serialize(() => {
    db.run(`DELETE FROM usuario_permissoes WHERE usuario_id = ?`, [idUsuario]);
    db.run(`UPDATE caixa_movimentacoes SET usuario_id = NULL WHERE usuario_id = ?`, [idUsuario]);
    db.run(`UPDATE vendas_canceladas SET usuario_id = NULL WHERE usuario_id = ?`, [idUsuario]);

    db.run(`DELETE FROM usuarios WHERE id = ?`, [idUsuario], function (err) {
      if (err) {
        console.error('Erro ao excluir usuário:', err);
        return res.status(500).json({ erro: 'Erro ao excluir usuário.' });
      }

      if (this.changes === 0) {
        return res.status(404).json({ erro: 'Usuário não encontrado.' });
      }

      auditarAcaoUsuario(req, 'excluir_usuario', idUsuario, { perfil_executor: perfilLogado });

      res.json({
        sucesso: true,
        mensagem: 'Usuário excluído permanentemente.'
      });
    });
  });
});

// Rota para alterar senha com verificação de permissões de perfil
router.post('/usuarios/alterar-senha', verificarToken, async (req, res) => {
  const { usuarioAlvoId, novaSenha } = req.body;
  const usuarioLogadoId = req.user?.id;

  if (!usuarioAlvoId || !novaSenha) {
    return res.status(400).json({ sucesso: false, mensagem: 'Dados incompletos.' });
  }

  if (novaSenha.length < 4) {
    return res.status(400).json({ sucesso: false, mensagem: 'A senha deve ter pelo menos 4 caracteres.' });
  }

  try {
    // Buscar dados do usuário logado
    const logado = await new Promise((resolve, reject) => {
      db.get('SELECT * FROM usuarios WHERE id = ?', [usuarioLogadoId], (err, row) => {
        if (err) return reject(err);
        resolve(row);
      });
    });

    if (!logado) {
      return res.status(401).json({ sucesso: false, mensagem: 'Usuário logado inválido.' });
    }

    // Buscar dados do usuário alvo
    const alvo = await new Promise((resolve, reject) => {
      db.get('SELECT * FROM usuarios WHERE id = ?', [usuarioAlvoId], (err, row) => {
        if (err) return reject(err);
        resolve(row);
      });
    });

    if (!alvo) {
      return res.status(404).json({ sucesso: false, mensagem: 'Usuário não encontrado.' });
    }

    // Verificar permissões
    const perfilLogado = logado.perfil || 'USUARIO';
    const perfilAlvo = alvo.perfil || 'USUARIO';
    const podeAlterarSenhas = logado.pode_alterar_senhas === 1;

    let podeAlterar = false;

    if (perfilLogado === 'SUPER_ADMIN') {
      // SUPER_ADMIN pode alterar qualquer usuário
      podeAlterar = true;
    } else if (perfilLogado === 'ADMIN' && podeAlterarSenhas) {
      // ADMIN com permissão pode alterar USUARIO comum
      if (perfilAlvo === 'USUARIO') {
        podeAlterar = true;
      }
    }

    // Usuário pode alterar sua própria senha
    if (usuarioLogadoId === usuarioAlvoId) {
      podeAlterar = true;
    }

    if (!podeAlterar) {
      return res.status(403).json({
        sucesso: false,
        mensagem: 'Você não tem permissão para alterar esta senha.'
      });
    }

    // Criptografar nova senha
    const senhaHash = bcrypt.hashSync(novaSenha, 10);

    // Atualizar senha
    await new Promise((resolve, reject) => {
      db.run(
        'UPDATE usuarios SET password_hash = ?, troca_senha_obrigatoria = 0 WHERE id = ?',
        [senhaHash, usuarioAlvoId],
        function(err) {
          if (err) return reject(err);
          resolve(this.changes);
        }
      );
    });

    auditarAcaoUsuario(req, 'alterar_senha', usuarioAlvoId, {
      alvo_username: alvo.username,
      propria_senha: usuarioLogadoId === usuarioAlvoId
    });

    res.json({ sucesso: true, mensagem: 'Senha alterada com sucesso.' });

  } catch (error) {
    console.error('Erro ao alterar senha:', error);
    res.status(500).json({ sucesso: false, mensagem: 'Erro interno do servidor.' });
  }
});

// Rota para obter perfil do usuário logado
router.get('/sessao', verificarToken, (req, res) => {
  const usuarioId = req.user?.id || req.user?.usuario_id;
  if (!usuarioId) {
    return res.status(401).json({ sucesso: false, code: 'SESSAO_INVALIDA' });
  }

  db.get(
    'SELECT id, username, nome, role, COALESCE(perfil, \'USUARIO\') AS perfil FROM usuarios WHERE id = ? AND COALESCE(ativo, 1) = 1',
    [usuarioId],
    (err, usuario) => {
      if (err) return res.status(500).json({ sucesso: false, error: 'Erro ao verificar sessão.' });
      if (!usuario) return res.status(401).json({ sucesso: false, code: 'SESSAO_INVALIDA' });

      buscarPermissoesUsuario(usuario.id, (erroPermissoes, permissoes) => {
        if (erroPermissoes) {
          return res.status(500).json({ sucesso: false, error: 'Erro ao carregar permissões.' });
        }
        const perfil = String(usuario.perfil || 'USUARIO').trim().toUpperCase();
        const role = String(usuario.role || '').trim().toLowerCase();
        const administrativo = role === 'admin' || ['SUPER_ADMIN', 'ADMIN'].includes(perfil);
        const permissoesEfetivas = administrativo
          ? PERMISSOES_DISPONIVEIS
          : (Array.isArray(permissoes) ? permissoes : []);

        res.json({
          sucesso: true,
          usuario: {
            id: usuario.id,
            usuario_id: usuario.id,
            username: usuario.username,
            nome: usuario.nome || usuario.username,
            role: usuario.role,
            perfil,
            permissoes: permissoesEfetivas
          }
        });
      });
    }
  );
});

router.get('/meu-perfil', verificarToken, (req, res) => {
  const usuarioId = req.user?.id;

  db.get(
    'SELECT id, username, nome, role, perfil, pode_alterar_senhas FROM usuarios WHERE id = ?',
    [usuarioId],
    (err, usuario) => {
      if (err || !usuario) {
        return res.status(404).json({ sucesso: false, mensagem: 'Usuário não encontrado.' });
      }

      res.json({
        sucesso: true,
        perfil: usuario.perfil || 'USUARIO',
        podeAlterarSenhas: usuario.pode_alterar_senhas === 1,
        usuario: {
          id: usuario.id,
          username: usuario.username,
          nome: usuario.nome,
          role: usuario.role
        }
      });
    }
  );
});

const { obterRelatorioUsuario } = require('../services/usuarioRelatorioService');

router.get('/usuarios/:id/relatorio', verificarToken, exigirAdmin, async (req, res) => {
  const usuarioId = parsePositiveInteger(req.params.id);
  if (!usuarioId) {
    return res.status(400).json({ error: 'ID de usuário inválido.' });
  }

  try {
    const relatorio = await obterRelatorioUsuario(usuarioId, {
      inicio: req.query.inicio || null,
      fim: req.query.fim || null
    });
    res.json(relatorio);
  } catch (err) {
    if (err.status === 404) {
      return res.status(404).json({ error: err.message });
    }
    console.error('Erro ao gerar relatório do usuário:', err);
    res.status(500).json({ error: 'Erro ao gerar relatório do usuário.' });
  }
});

module.exports = {
  router,
  verificarToken,
  exigirAdmin,
  exigirSuperAdmin,
  exigirPerfilAjusteEstoque,
  verificarSupervisorToken,
  isSupervisorPerfil,
  limparSupervisorTokensUsados,
  normalizarEscopoSupervisor,
  assertEscopoSupervisorToken,
  PERMISSOES_DISPONIVEIS,
  buscarPermissoesUsuario,
  verificarPermissaoEspecifica
};

/**
 * Login — autenticação.
 * Hotfix RC2.2 — primeiro acesso (admin/1234 + troca obrigatória).
 * Persistência do último acesso (usuário + senha) para login mais rápido em estação local.
 */
const API_URL = (() => {
  if (typeof window.API_URL === 'string' && window.API_URL.trim() !== '') {
    return window.API_URL;
  }

  const resolved = `${window.location.origin}/api`;
  window.API_URL = resolved;
  return resolved;
})();

const CDS_LOGIN_ULTIMO_USER_KEY = 'cds_login_ultimo_usuario';
const CDS_LOGIN_ULTIMO_PASS_KEY = 'cds_login_ultima_senha';

function salvarUltimoAcessoLogin(username, password) {
  try {
    const user = String(username || '').trim();
    if (!user) return;
    localStorage.setItem(CDS_LOGIN_ULTIMO_USER_KEY, user);
    localStorage.setItem(CDS_LOGIN_ULTIMO_PASS_KEY, String(password || ''));
  } catch (_) { /* ignore quota / private mode */ }
}

function carregarUltimoAcessoLogin() {
  try {
    const username = localStorage.getItem(CDS_LOGIN_ULTIMO_USER_KEY) || '';
    const password = localStorage.getItem(CDS_LOGIN_ULTIMO_PASS_KEY) || '';
    if (!username && !password) return false;
    if (username) $('#username').val(username);
    if (password) $('#password').val(password);
    return true;
  } catch (_) {
    return false;
  }
}

(function redirectIfLoggedIn() {
  const token = localStorage.getItem('token');
  if (!token) return;
  sincronizarCookieSessao(token);

  const user = (() => {
    try {
      return JSON.parse(localStorage.getItem('user') || '{}');
    } catch (e) {
      return {};
    }
  })();

  if (user && user.troca_senha_obrigatoria) {
    return;
  }

  const destino = typeof obterDestinoPosLogin === 'function'
    ? obterDestinoPosLogin(user)
    : '/erp';

  window.location.replace(destino);
})();

function invalidarContextoEmpresaDaSessaoAnterior() {
  try {
    if (window.CdsEmpresaContexto && typeof CdsEmpresaContexto.limpar === 'function') {
      CdsEmpresaContexto.limpar();
      return;
    }
    localStorage.removeItem('cds_empresa_id');
    localStorage.removeItem('cds_empresa');
  } catch (_) { /* sessão anterior não pode autorizar o próximo usuário */ }
}

function notificarSessaoCozinhaNoElectron(token) {
  try {
    if (!token) return Promise.resolve(null);
    if (!window.electronAPI
      || !window.electronAPI.cozinhaImpressao
      || typeof window.electronAPI.cozinhaImpressao.estabelecerSessao !== 'function') {
      return Promise.resolve(null);
    }
    return window.electronAPI.cozinhaImpressao.estabelecerSessao({ token })
      .catch(() => null);
  } catch (_e) {
    return Promise.resolve(null);
  }
}

function sincronizarCookieSessao(token) {
  try {
    if (token) {
      document.cookie = 'cds_token=' + encodeURIComponent(token) + '; Path=/; SameSite=Lax; Max-Age=' + String(8 * 60 * 60);
    } else {
      document.cookie = 'cds_token=; Path=/; SameSite=Lax; Max-Age=0';
    }
  } catch (_e) { /* ignore */ }
}

function concluirPosLogin(data) {
  invalidarContextoEmpresaDaSessaoAnterior();
  localStorage.setItem('token', data.token);
  localStorage.setItem('user', JSON.stringify(data.user));
  sincronizarCookieSessao(data.token);

  const destino = typeof obterDestinoPosLogin === 'function'
    ? obterDestinoPosLogin(data.user)
    : '/erp';

  // Retomada segura do Worker de impressão após nova autenticação (Electron).
  Promise.resolve(notificarSessaoCozinhaNoElectron(data.token)).finally(() => {
    if (window.LoginExperience && typeof LoginExperience.mostrarSplashEntrada === 'function') {
      LoginExperience.mostrarSplashEntrada(destino);
      return;
    }
    window.location.replace(destino);
  });
}

function mostrarPainelPrimeiroAcesso() {
  $('#loginForm').closest('.lx-card').attr('hidden', true);
  $('#primeiroAcessoPanel').prop('hidden', false);
  if (window.LoginExperience) {
    LoginExperience.setBotaoLoading(false);
  }
  setTimeout(() => $('#novaSenha').trigger('focus'), 50);
}

function esconderErroPrimeiroAcesso() {
  $('#primeiro-acesso-error').removeClass('is-visible').text('');
}

$('#loginForm').on('submit', function (e) {
  e.preventDefault();
  const username = $('#username').val().trim();
  const password = $('#password').val();
  const loginStartedAt = (window.CdsObsRum && typeof window.CdsObsRum.now === 'function')
    ? window.CdsObsRum.now()
    : Date.now();

  if (window.LoginExperience) {
    LoginExperience.limparErroLogin();
    LoginExperience.setBotaoLoading(true);
  } else {
    $('#login-error').addClass('d-none').text('');
    $('#btn-entrar').prop('disabled', true);
  }

  function publicarLoginDuration(ok, errorKind) {
    try {
      if (!window.CdsObsRum || typeof window.CdsObsRum.publish !== 'function') return;
      const endedAt = window.CdsObsRum.now();
      window.CdsObsRum.publish(window.CdsObsRum.EVENT.AUTH_LOGIN_DURATION, {
        origem: 'frontend.login',
        duracao_ms: endedAt - loginStartedAt,
        resultado: ok ? 'ok' : 'erro',
        ok: !!ok,
        payload: {
          phase: 'auth_login',
          ok: !!ok,
          error_kind: ok ? undefined : String(errorKind || 'login_failed').slice(0, 40)
        }
      });
    } catch (_) { /* RUM never blocks login */ }
  }

  $.ajax({
    url: `${API_URL}/auth/login`,
    method: 'POST',
    contentType: 'application/json',
    data: JSON.stringify({ username, password }),
    success: function (data) {
      salvarUltimoAcessoLogin(username, password);
      invalidarContextoEmpresaDaSessaoAnterior();
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      sincronizarCookieSessao(null);
      localStorage.setItem('token', data.token);
      localStorage.setItem('user', JSON.stringify(data.user));
      sincronizarCookieSessao(data.token);
      publicarLoginDuration(true);

      const precisaTrocar = !!(
        data.troca_senha_obrigatoria
        || (data.user && data.user.troca_senha_obrigatoria)
      );

      if (precisaTrocar) {
        mostrarPainelPrimeiroAcesso();
        return;
      }

      concluirPosLogin(data);
    },
    error: function (xhr) {
      publicarLoginDuration(false, xhr && xhr.status ? `http_${xhr.status}` : 'network');
      const msg = xhr.responseJSON && xhr.responseJSON.error
        ? xhr.responseJSON.error
        : 'Não foi possível entrar. Verifique o servidor.';

      if (window.LoginExperience) {
        LoginExperience.mostrarErroLogin(msg);
        LoginExperience.setBotaoLoading(false);
      } else {
        $('#login-error').removeClass('d-none').text(msg);
        $('#btn-entrar').prop('disabled', false);
      }
    },
    complete: function () {
      /* Botão permanece em loading no sucesso até o splash redirecionar. */
    }
  });
});

$('#primeiroAcessoForm').on('submit', function (e) {
  e.preventDefault();
  esconderErroPrimeiroAcesso();

  const nova = String($('#novaSenha').val() || '');
  const conf = String($('#confirmarSenha').val() || '');
  const token = localStorage.getItem('token') || '';

  if (nova.length < 4) {
    $('#primeiro-acesso-error').addClass('is-visible').text('Nova senha deve ter pelo menos 4 caracteres.');
    return;
  }
  if (nova !== conf) {
    $('#primeiro-acesso-error').addClass('is-visible').text('Confirmação de senha não confere.');
    return;
  }
  if (nova === '1234') {
    $('#primeiro-acesso-error').addClass('is-visible').text('Escolha uma senha diferente da senha inicial.');
    return;
  }

  $('#btn-salvar-senha').prop('disabled', true);

  $.ajax({
    url: `${API_URL}/auth/primeiro-acesso/trocar-senha`,
    method: 'POST',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token },
    data: JSON.stringify({ nova_senha: nova, confirmar_senha: conf }),
    success: function () {
      const user = (() => {
        try {
          return JSON.parse(localStorage.getItem('user') || '{}');
        } catch (err) {
          return {};
        }
      })();
      user.troca_senha_obrigatoria = false;
      localStorage.setItem('user', JSON.stringify(user));
      // Persiste a nova senha como último acesso
      salvarUltimoAcessoLogin(
        $('#username').val() || user.username || localStorage.getItem(CDS_LOGIN_ULTIMO_USER_KEY) || '',
        nova
      );
      concluirPosLogin({ token, user });
    },
    error: function (xhr) {
      const msg = (xhr.responseJSON && (xhr.responseJSON.error || xhr.responseJSON.mensagem))
        || 'Não foi possível alterar a senha.';
      $('#primeiro-acesso-error').addClass('is-visible').text(msg);
      $('#btn-salvar-senha').prop('disabled', false);
    }
  });
});

function aplicarAutofillPrimeiroAcesso() {
  $.ajax({
    url: `${API_URL}/auth/primeiro-acesso`,
    method: 'GET',
    success: function (data) {
      if (!data || !data.primeiro_acesso) {
        // Não é primeiro acesso — mantém/preenche último login salvo
        carregarUltimoAcessoLogin();
        return;
      }
      $('#username').val(data.username || 'admin');
      $('#password').val('1234');
      const btn = document.getElementById('btn-entrar');
      const pwd = document.getElementById('password');
      if (btn && typeof btn.focus === 'function') {
        btn.focus();
      } else if (pwd) {
        pwd.focus();
      }
    },
    error: function () {
      carregarUltimoAcessoLogin();
    }
  });
}

$(document).ready(function () {
  $('.modal-backdrop').remove();
  $('body').removeClass('modal-open').css('overflow', '').css('padding-right', '');
  document.body.classList.remove('pdv-mode', 'menu-open');
  $('*').css('pointer-events', '');
  $('body, html').css('pointer-events', 'auto');

  // Preenche imediatamente com o último acesso; primeiro acesso pode sobrescrever
  carregarUltimoAcessoLogin();
  aplicarAutofillPrimeiroAcesso();

  setTimeout(() => {
    if (!$('#username').val()) {
      const campoUsername = $('#username');
      if (campoUsername.length > 0) campoUsername[0].focus();
    } else if (!$('#password').val()) {
      const campoSenha = $('#password');
      if (campoSenha.length > 0) campoSenha[0].focus();
    } else {
      const btn = document.getElementById('btn-entrar');
      if (btn && typeof btn.focus === 'function') btn.focus();
    }
  }, 250);

  setTimeout(() => {
    if (window.electronAPI && window.electronAPI.forcarReflow) {
      window.electronAPI.forcarReflow();
    }
  }, 100);
});

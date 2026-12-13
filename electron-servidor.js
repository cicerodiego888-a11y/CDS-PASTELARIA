'use strict';

const http = require('http');

const PORTA_SERVIDOR_PADRAO = 3001;
const PORTA_KDS_PADRAO = 3002;

function obterPortaEfetiva(server, portaFallback) {
  const address = server.address();
  return address && typeof address === 'object' ? address.port : portaFallback;
}

function montarUrlLogin(baseUrl, modulo, hostname) {
  const moduloAplicacao = modulo === 'pdv' ? 'pdv' : 'erp';
  return `${baseUrl}/login?modulo=${moduloAplicacao}&estacao_hostname=${encodeURIComponent(hostname)}`;
}

function aguardarListening(server, timeout = 15000) {
  return new Promise((resolve, reject) => {
    if (!server) {
      reject(new Error('Servidor backend não foi inicializado.'));
      return;
    }

    if (server.listening) {
      resolve();
      return;
    }

    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Servidor não entrou em listening a tempo.'));
    }, timeout);

    function cleanup() {
      clearTimeout(timer);
      server.off('listening', onListening);
      server.off('error', onError);
    }

    function onListening() {
      cleanup();
      resolve();
    }

    function onError(error) {
      cleanup();
      reject(error);
    }

    server.once('listening', onListening);
    server.once('error', onError);
  });
}

function carregarJanelaComRobustez(window, url, timeout = 20000) {
  return new Promise((resolve, reject) => {
    let finalizado = false;
    const timer = setTimeout(() => finalizarComErro(new Error(`Timeout ao carregar ${url}`)), timeout);

    function cleanup() {
      clearTimeout(timer);
      window.webContents.off('did-finish-load', onFinish);
      window.webContents.off('did-fail-load', onFail);
    }

    function finalizarComSucesso() {
      if (finalizado) return;
      finalizado = true;
      cleanup();
      resolve();
    }

    function finalizarComErro(error) {
      if (finalizado) return;
      finalizado = true;
      cleanup();
      reject(error);
    }

    function onFinish() {
      finalizarComSucesso();
    }

    function onFail(_event, errorCode, errorDescription, validatedURL, isMainFrame) {
      if (!isMainFrame || errorCode === -3) return;
      finalizarComErro(new Error(`${errorDescription || 'Falha ao carregar página'} (${errorCode}) em ${validatedURL || url}`));
    }

    window.webContents.on('did-finish-load', onFinish);
    window.webContents.on('did-fail-load', onFail);
    window.loadURL(url).catch((error) => {
      const mensagem = String(error && error.message ? error.message : error);
      if (!mensagem.includes('ERR_ABORTED')) finalizarComErro(error);
    });
  });
}

function obterPortaPreferida(env = process.env) {
  const porta = Number.parseInt(env.PORT, 10);
  return Number.isFinite(porta) && porta > 0 ? porta : PORTA_SERVIDOR_PADRAO;
}

function obterPortaKds(env = process.env) {
  const porta = Number(env.CDS_KDS_LAN_PORT || PORTA_KDS_PADRAO);
  return Number.isInteger(porta) && porta >= 1 && porta <= 65535 ? porta : null;
}

async function encontrarPortaServidorDisponivel(
  portaInicial,
  checarPortaLivre,
  { tentativas = 20, portaKds = obterPortaKds() } = {}
) {
  if (!Number.isInteger(portaInicial) || portaInicial < 1 || portaInicial > 65535) {
    throw new RangeError('A porta inicial do servidor deve estar entre 1 e 65535.');
  }
  if (typeof checarPortaLivre !== 'function') {
    throw new TypeError('A verificação de disponibilidade da porta é obrigatória.');
  }
  if (!Number.isInteger(tentativas) || tentativas < 1) {
    throw new RangeError('O número de tentativas deve ser um inteiro positivo.');
  }

  let avaliadas = 0;
  for (let porta = portaInicial; porta <= 65535 && avaliadas < tentativas; porta += 1) {
    if (porta === portaKds) continue;
    avaliadas += 1;
    // eslint-disable-next-line no-await-in-loop
    if (await checarPortaLivre(porta)) return porta;
  }

  throw new Error(`Nenhuma porta disponível encontrada a partir de ${portaInicial}.`);
}

function testarServidorPrincipal(host, porta, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const portaNumerica = Number(porta);
    if (!host || !Number.isInteger(portaNumerica) || portaNumerica < 1 || portaNumerica > 65535) {
      resolve(false);
      return;
    }

    let finalizado = false;
    const concluir = (disponivel) => {
      if (finalizado) return;
      finalizado = true;
      resolve(disponivel);
    };

    const req = http.get({
      host: String(host),
      port: portaNumerica,
      path: '/api/ping',
      timeout: timeoutMs
    }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        concluir(false);
        return;
      }

      res.setEncoding('utf8');
      let corpo = '';
      res.on('data', (trecho) => {
        corpo += trecho;
        if (corpo.length > 1024) {
          res.destroy();
          concluir(false);
        }
      });
      res.on('end', () => {
        if (finalizado) return;
        try {
          concluir(JSON.parse(corpo).status === 'ok');
        } catch (_err) {
          concluir(false);
        }
      });
      res.on('error', () => concluir(false));
    });

    req.on('timeout', () => {
      req.destroy();
      concluir(false);
    });
    req.on('error', () => concluir(false));
  });
}

module.exports = {
  PORTA_SERVIDOR_PADRAO,
  PORTA_KDS_PADRAO,
  obterPortaEfetiva,
  montarUrlLogin,
  aguardarListening,
  carregarJanelaComRobustez,
  obterPortaPreferida,
  obterPortaKds,
  encontrarPortaServidorDisponivel,
  testarServidorPrincipal
};

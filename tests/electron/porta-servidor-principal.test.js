'use strict';

const { after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const express = require('express');
const {
  obterPortaEfetiva,
  montarUrlLogin,
  aguardarListening,
  carregarJanelaComRobustez,
  obterPortaPreferida,
  obterPortaKds,
  encontrarPortaServidorDisponivel,
  testarServidorPrincipal
} = require('../../electron-servidor');
const { criarServidorKds, interfacesIpv4 } = require('../../backend/cozinha-rede-local');

const ROOT = path.join(__dirname, '../..');

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function close(server) {
  return new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

describe('Seleção da porta do servidor principal Electron', () => {
  it('usa 3001 por padrão e respeita uma porta alternativa configurada', async () => {
    assert.equal(obterPortaPreferida({}), 3001);
    assert.equal(obterPortaPreferida({ PORT: '3100' }), 3100);
    assert.equal(obterPortaPreferida({ PORT: 'inválida' }), 3001);

    const portaPadrao = await encontrarPortaServidorDisponivel(
      obterPortaPreferida({}),
      async () => true,
      { portaKds: 3002 }
    );
    const portaAlternativa = await encontrarPortaServidorDisponivel(
      obterPortaPreferida({ PORT: '3100' }),
      async () => true,
      { portaKds: 3002 }
    );
    assert.equal(portaPadrao, 3001);
    assert.equal(portaAlternativa, 3100);
  });

  it('pula a porta KDS padrão quando a porta preferida está ocupada', async () => {
    const verificadas = [];
    const porta = await encontrarPortaServidorDisponivel(3001, async (candidata) => {
      verificadas.push(candidata);
      return candidata !== 3001;
    }, { portaKds: 3002 });

    assert.equal(porta, 3003);
    assert.deepEqual(verificadas, [3001, 3003]);
  });

  it('pula a porta KDS configurada mesmo quando PORT aponta para ela', async () => {
    const verificadas = [];
    const portaKds = obterPortaKds({ CDS_KDS_LAN_PORT: '3100' });
    const porta = await encontrarPortaServidorDisponivel(3100, async (candidata) => {
      verificadas.push(candidata);
      return true;
    }, { portaKds });

    assert.equal(porta, 3101);
    assert.deepEqual(verificadas, [3101]);
  });

  it('não escolhe a porta KDS entre os candidatos do servidor principal', async () => {
    const verificadas = [];
    const porta = await encontrarPortaServidorDisponivel(3001, async (candidata) => {
      verificadas.push(candidata);
      return candidata === 3003;
    }, { portaKds: 3002 });

    assert.equal(porta, 3003);
    assert.ok(!verificadas.includes(3002));
  });
});

describe('Validação do destino remoto Electron', () => {
  let servidores = [];

  after(async () => {
    await Promise.all(servidores.map(close));
    servidores = [];
  });

  it('aceita somente HTTP 200 com JSON status=ok na health-check remota', async () => {
    let resposta = {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'ok' })
    };
    const backend = http.createServer((req, res) => {
      if (req.url === '/api/ping') {
        res.writeHead(resposta.status, { 'Content-Type': resposta.contentType });
        res.end(resposta.body);
        return;
      }
      res.writeHead(404).end('Não encontrado.');
    });
    servidores.push(backend);
    const porta = await listen(backend);

    assert.equal(await testarServidorPrincipal('127.0.0.1', porta), true);
    assert.equal(await testarServidorPrincipal('', porta), false);

    const respostasInvalidas = [
      { nome: 'HTTP 500', status: 500, contentType: 'application/json', body: '{"status":"ok"}' },
      { nome: 'HTML', status: 200, contentType: 'text/html', body: '<html>login</html>' },
      { nome: 'JSON inválido', status: 200, contentType: 'application/json', body: '{invalid' },
      { nome: 'status diferente de ok', status: 200, contentType: 'application/json', body: '{"status":"degraded"}' }
    ];

    for (const caso of respostasInvalidas) {
      resposta = caso;
      assert.equal(await testarServidorPrincipal('127.0.0.1', porta), false, caso.nome);
    }
  });

  it('não confunde um 404 do gateway KDS com o backend principal', async () => {
    const app = express();
    const kds = criarServidorKds(app, () => []);
    servidores.push(kds);
    const porta = await listen(kds);

    assert.equal(await testarServidorPrincipal('127.0.0.1', porta), false);
  });

  it('mantém a rota /login apontada ao HTML existente do servidor principal', async () => {
    const backendSource = fs.readFileSync(path.join(ROOT, 'backend/server.js'), 'utf8');
    const frontendRoot = path.join(ROOT, 'frontend');
    const loginPath = path.join(frontendRoot, 'shared/login.html');
    assert.match(backendSource, /app\.get\('\/login'[\s\S]*?res\.sendFile\(path\.join\(frontendRoot,\s*'shared\/login\.html'\)\)/);
    assert.equal(fs.existsSync(loginPath), true);

    const app = express();
    app.get('/login', (_req, res) => res.sendFile(loginPath));
    const backend = http.createServer(app);
    servidores.push(backend);
    const porta = await listen(backend);
    const response = await fetch(`http://127.0.0.1:${porta}/login`);

    assert.equal(response.status, 200);
    assert.match(await response.text(), /login/i);
  });

  it('propaga a porta efetiva e entrega /login ao renderer', async () => {
    const backend = http.createServer();
    servidores.push(backend);
    const pronto = aguardarListening(backend, 1000);
    backend.listen(0, '127.0.0.1');
    await pronto;
    const porta = backend.address().port;

    const portaEfetiva = obterPortaEfetiva(backend, 3001);
    assert.equal(portaEfetiva, porta);

    const url = montarUrlLogin(`http://127.0.0.1:${portaEfetiva}`, 'erp', 'ESTAÇÃO 1');
    const webContents = new EventEmitter();
    let urlEntregue;
    const window = {
      webContents,
      loadURL: async (destino) => {
        urlEntregue = destino;
        queueMicrotask(() => webContents.emit('did-finish-load'));
      }
    };

    await carregarJanelaComRobustez(window, url);
    assert.equal(urlEntregue, `http://127.0.0.1:${porta}/login?modulo=erp&estacao_hostname=ESTA%C3%87%C3%83O%201`);
  });

  it('aguarda listening, propaga falha de bind e rejeita timeout de inicialização', async () => {
    const ocupado = http.createServer();
    const portaOcupada = await listen(ocupado);
    const falho = http.createServer();
    const falhaListening = aguardarListening(falho, 1000);
    falho.listen(portaOcupada, '127.0.0.1');
    await assert.rejects(falhaListening, (error) => error && error.code === 'EADDRINUSE');
    await close(ocupado);

    const nuncaPronto = new EventEmitter();
    nuncaPronto.listening = false;
    await assert.rejects(
      aguardarListening(nuncaPronto, 5),
      /Servidor não entrou em listening a tempo/
    );
  });

  it('mantém inicialização Electron conectada aos helpers de porta e navegação', () => {
    const entrypoints = ['electron.js', 'electron-common.js'];
    for (const arquivo of entrypoints) {
      const source = fs.readFileSync(path.join(ROOT, arquivo), 'utf8');
      assert.match(source, /encontrarPortaServidorDisponivel/);
      assert.match(source, /obterPortaEfetiva\(server,\s*obterPortaServidor\(\)\)/);
      assert.match(source, /montarUrlLoginServidor\(baseUrl,\s*modulo,\s*os\.hostname\(\)\)/);
      assert.match(source, /carregarJanelaComRobustez\(mainWindow,\s*url\)/);
      assert.match(source, /dialog\.showErrorBox\(/);
      assert.match(source, /app\.quit\(\)/);
    }

    const cliente = fs.readFileSync(path.join(ROOT, 'electron-rede-cliente.js'), 'utf8');
    assert.match(cliente, /testarServidorRemoto\(configServidor\.ipServidor,\s*configServidor\.porta\)/);
    assert.match(cliente, /abrirJanelaRemota\(urlBase,\s*configServidor\)/);
  });
});

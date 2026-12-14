/**
 * Cliente Web Push + reconexão do KDS (Android/PWA).
 * Não altera despacho/filas; apenas registra SW, subscription e reage a eventos.
 */
(function (root) {
  'use strict';

  const SW_URL = '/erp/kds-sw.js';
  const CHAVE_TAGS = 'cdsKdsPushTags';
  let audioCtx = null;
  let registrado = false;

  function apiBase() {
    if (typeof API_URL === 'string' && API_URL) return API_URL.replace(/\/$/, '');
    return '/api';
  }

  function headersJson() {
    if (root.CdsEmpresaContexto && typeof root.CdsEmpresaContexto.headersJson === 'function') {
      return root.CdsEmpresaContexto.headersJson();
    }
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${root.localStorage.getItem('token') || ''}`
    };
  }

  function lerTags() {
    try {
      const raw = root.sessionStorage.getItem(CHAVE_TAGS);
      const arr = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(arr) ? arr.map(String) : []);
    } catch (_e) {
      return new Set();
    }
  }

  function gravarTags(set) {
    try {
      root.sessionStorage.setItem(CHAVE_TAGS, JSON.stringify([...set].slice(-120)));
    } catch (_e) { /* ignore */ }
  }

  function marcarTag(tag) {
    if (!tag) return false;
    const tags = lerTags();
    if (tags.has(String(tag))) return false;
    tags.add(String(tag));
    gravarTags(tags);
    return true;
  }

  function urlBase64ParaUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = root.atob(base64);
    const saida = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) saida[i] = raw.charCodeAt(i);
    return saida;
  }

  function tocarAlerta() {
    try {
      if (root.navigator && typeof root.navigator.vibrate === 'function') {
        root.navigator.vibrate([300, 120, 300, 120, 500]);
      }
    } catch (_v) { /* ignore */ }
    try {
      const Ctx = root.AudioContext || root.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const agora = audioCtx.currentTime;
      [988, 1319, 1568].forEach((freq, i) => {
        const inicio = agora + i * 0.22;
        const osc = audioCtx.createOscillator();
        const ganho = audioCtx.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(freq, inicio);
        ganho.gain.setValueAtTime(0.0001, inicio);
        ganho.gain.exponentialRampToValueAtTime(0.55, inicio + 0.02);
        ganho.gain.exponentialRampToValueAtTime(0.0001, inicio + 0.2);
        osc.connect(ganho);
        ganho.connect(audioCtx.destination);
        osc.start(inicio);
        osc.stop(inicio + 0.22);
      });
    } catch (_a) { /* ignore */ }
  }

  async function registrarServiceWorker() {
    if (!('serviceWorker' in root.navigator)) {
      return { ok: false, codigo: 'SW_INDISPONIVEL' };
    }
    const reg = await root.navigator.serviceWorker.register(SW_URL, { scope: '/erp/' });
    await root.navigator.serviceWorker.ready;
    return { ok: true, registration: reg };
  }

  async function garantirPermissao() {
    if (!root.Notification) return 'unsupported';
    if (root.Notification.permission === 'granted') return 'granted';
    if (root.Notification.permission === 'denied') return 'denied';
    return root.Notification.requestPermission();
  }

  async function assinarPush(registration) {
    const perm = await garantirPermissao();
    if (perm !== 'granted') return { ok: false, codigo: 'PERMISSAO_NEGADA', permission: perm };
    if (!registration.pushManager) return { ok: false, codigo: 'PUSH_INDISPONIVEL' };

    const vapidResp = await root.fetch(`${apiBase()}/cozinha/push/vapid-public-key`, {
      headers: headersJson()
    });
    const vapid = await vapidResp.json().catch(() => ({}));
    if (!vapidResp.ok || !vapid.publicKey) {
      return { ok: false, codigo: 'VAPID_INDISPONIVEL' };
    }

    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ParaUint8Array(vapid.publicKey)
      });
    }

    const resp = await root.fetch(`${apiBase()}/cozinha/push/subscribe`, {
      method: 'POST',
      headers: headersJson(),
      body: JSON.stringify({ subscription })
    });
    if (!resp.ok) {
      const data = await resp.json().catch(() => ({}));
      return { ok: false, codigo: data.codigo || 'SUBSCRIBE_FALHA', mensagem: data.mensagem };
    }
    return { ok: true, subscription };
  }

  async function notificarLocal(info) {
    const tag = info && info.tag ? String(info.tag) : `kds-local-${Date.now()}`;
    if (!marcarTag(tag)) return { ok: false, duplicada: true };
    tocarAlerta();
    if (root.navigator.serviceWorker && root.navigator.serviceWorker.controller) {
      root.navigator.serviceWorker.controller.postMessage({
        tipo: 'KDS_MOSTRAR_LOCAL',
        titulo: (info && info.titulo) || 'Novo pedido na cozinha',
        corpo: (info && info.corpo) || 'Há um novo pedido no KDS.',
        tag,
        rodada_id: info && info.rodada_id,
        url: '/erp/',
        page: 'cozinha-kds'
      });
      return { ok: true, via: 'sw' };
    }
    if (root.Notification && root.Notification.permission === 'granted') {
      // eslint-disable-next-line no-new
      new root.Notification((info && info.titulo) || 'Novo pedido na cozinha', {
        body: (info && info.corpo) || 'Há um novo pedido no KDS.',
        tag,
        renotify: true
      });
      return { ok: true, via: 'notification' };
    }
    return { ok: true, via: 'som' };
  }

  function fingerprintRodadas(rodadas) {
    return (rodadas || [])
      .map((r) => `${r.id || r.rodada_id}:${(r.itens || []).length}`)
      .sort()
      .join('|');
  }

  function detectarNovasRodadas(anteriores, atuais) {
    const antes = new Set((anteriores || []).map((r) => String(r.id || r.rodada_id)));
    return (atuais || []).filter((r) => !antes.has(String(r.id || r.rodada_id)));
  }

  function ligarReconexao(aoReconectar) {
    if (typeof aoReconectar !== 'function') return () => {};
    const onVis = () => {
      if (!root.document.hidden) aoReconectar({ motivo: 'visibility' });
    };
    const onOnline = () => aoReconectar({ motivo: 'online' });
    const onFocus = () => aoReconectar({ motivo: 'focus' });
    root.document.addEventListener('visibilitychange', onVis);
    root.addEventListener('online', onOnline);
    root.addEventListener('focus', onFocus);
    return () => {
      root.document.removeEventListener('visibilitychange', onVis);
      root.removeEventListener('online', onOnline);
      root.removeEventListener('focus', onFocus);
    };
  }

  function ligarMensagensSw(aoMensagem) {
    if (!('serviceWorker' in root.navigator)) return () => {};
    const handler = (event) => {
      if (typeof aoMensagem === 'function') aoMensagem(event.data || {});
    };
    root.navigator.serviceWorker.addEventListener('message', handler);
    return () => root.navigator.serviceWorker.removeEventListener('message', handler);
  }

  async function iniciar() {
    if (registrado) return { ok: true, repetida: true };
    if (!root.isSecureContext && root.location.hostname !== 'localhost') {
      return { ok: false, codigo: 'CONTEXTO_INSEGURO' };
    }
    try {
      const sw = await registrarServiceWorker();
      if (!sw.ok) return sw;
      const push = await assinarPush(sw.registration);
      registrado = push.ok === true;
      return { ok: push.ok, push, registration: sw.registration };
    } catch (err) {
      return { ok: false, codigo: 'PUSH_ERRO', mensagem: err && err.message };
    }
  }

  root.CozinhaKdsPush = {
    iniciar,
    notificarLocal,
    marcarTag,
    fingerprintRodadas,
    detectarNovasRodadas,
    ligarReconexao,
    ligarMensagensSw,
    tocarAlerta
  };
})(typeof window !== 'undefined' ? window : globalThis);

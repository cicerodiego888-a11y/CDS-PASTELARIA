/**
 * Aviso sonoro/visual + retirada de pedidos prontos para o garçom no mobile.
 * Prioridade de 60s para quem lançou o pedido (servidor); alerta sonoro a cada 20s
 * enquanto houver item pendente na lista do aparelho.
 */
(function (root) {
  'use strict';

  const INTERVALO_MS = 5000;
  const ALERTA_SONORO_MS = 20000;
  const CHAVE_VISTOS = 'cdsGarcomProntosVistos';
  let timer = null;
  let timerAlerta = null;
  let emCurso = false;
  let audioCtx = null;
  let hostEl = null;
  let ultimoFingerprint = '';
  let itensPendentes = [];

  function temPermissao(permissao) {
    return typeof root.temPermissaoIndividual === 'function'
      && root.temPermissaoIndividual(permissao);
  }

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

  function escapar(valor) {
    return String(valor == null ? '' : valor)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function novaChave() {
    if (root.crypto && typeof root.crypto.randomUUID === 'function') {
      return root.crypto.randomUUID();
    }
    return `garcom-ret-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function lerVistos() {
    try {
      const raw = root.sessionStorage.getItem(CHAVE_VISTOS);
      const arr = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(arr) ? arr.map(String) : []);
    } catch (_e) {
      return new Set();
    }
  }

  function gravarVistos(set) {
    try {
      root.sessionStorage.setItem(CHAVE_VISTOS, JSON.stringify([...set].slice(-200)));
    } catch (_e) { /* ignore */ }
  }

  let keepAliveOsc = null;
  let keepAliveGain = null;

  function garantirAudioCtx() {
    const Ctx = root.AudioContext || root.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) audioCtx = new Ctx();
    return audioCtx;
  }

  /** Mantém a sessão de áudio viva com a tela apagada (Android/PWA). */
  function manterAudioVivo(ativo) {
    try {
      const ctx = garantirAudioCtx();
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        const p = ctx.resume();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
      if (!ativo) {
        if (keepAliveOsc) {
          try { keepAliveOsc.stop(); } catch (_s) { /* ignore */ }
          try { keepAliveOsc.disconnect(); } catch (_d) { /* ignore */ }
          keepAliveOsc = null;
          keepAliveGain = null;
        }
        return;
      }
      if (keepAliveOsc) return;
      keepAliveGain = ctx.createGain();
      keepAliveGain.gain.value = 0.0001;
      keepAliveOsc = ctx.createOscillator();
      keepAliveOsc.frequency.value = 40;
      keepAliveOsc.connect(keepAliveGain);
      keepAliveGain.connect(ctx.destination);
      keepAliveOsc.start();
    } catch (_k) { /* ignore */ }
  }

  /**
   * Notificação silenciosa opcional (não compete com o som).
   * Só se a permissão já estiver concedida — não pede na abertura.
   */
  function notificarSistemaOpcional(itensNovos) {
    try {
      if (!root.Notification || root.Notification.permission !== 'granted') return;
      const lista = Array.isArray(itensNovos) ? itensNovos : [];
      if (!lista.length) return;
      const primeiro = lista[0];
      const mesa = primeiro.mesa_numero != null
        ? String(primeiro.mesa_numero).padStart(2, '0')
        : '—';
      const titulo = lista.length === 1
        ? `Pedido pronto · Mesa ${mesa}`
        : `${lista.length} pedidos prontos na cozinha`;
      const corpo = lista.length === 1
        ? `${primeiro.produto_nome || 'Item'} — confirme a retirada`
        : 'Há itens prontos para retirada';
      // silent: true — evita o Android silenciar/roubar o AudioContext do alerta.
      const n = new root.Notification(titulo, {
        body: corpo,
        tag: 'cds-garcom-pronto',
        renotify: true,
        requireInteraction: true,
        silent: true
      });
      n.onclick = () => {
        try {
          if (root.focus) root.focus();
          n.close();
        } catch (_c) { /* ignore */ }
      };
    } catch (_n) { /* ignore */ }
  }

  function tocarAlerta(itensNovos) {
    try {
      if (root.navigator && typeof root.navigator.vibrate === 'function') {
        root.navigator.vibrate([300, 120, 300, 120, 300, 120, 500, 200, 500]);
      }
    } catch (_v) { /* ignore */ }
    try {
      const ctx = garantirAudioCtx();
      if (!ctx) return;
      const disparar = () => {
        manterAudioVivo(true);
        const agora = ctx.currentTime;
        const motivo = [988, 1319, 988, 1319, 1568];
        const passo = 0.32;
        const pausaEntreCiclos = 0.45;
        const ciclos = 3;
        for (let ciclo = 0; ciclo < ciclos; ciclo += 1) {
          const base = agora + ciclo * (motivo.length * passo + pausaEntreCiclos);
          motivo.forEach((freq, j) => {
            const inicio = base + j * passo;
            const osc = ctx.createOscillator();
            const ganho = ctx.createGain();
            osc.type = 'square';
            osc.frequency.setValueAtTime(freq, inicio);
            ganho.gain.setValueAtTime(0.0001, inicio);
            ganho.gain.exponentialRampToValueAtTime(0.6, inicio + 0.025);
            ganho.gain.setValueAtTime(0.6, inicio + 0.18);
            ganho.gain.exponentialRampToValueAtTime(0.0001, inicio + 0.28);
            osc.connect(ganho);
            ganho.connect(ctx.destination);
            osc.start(inicio);
            osc.stop(inicio + 0.3);
          });
        }
        // Notificação depois do som, e silenciosa, para não cortar o áudio.
        if (itensNovos && itensNovos.length) {
          setTimeout(() => notificarSistemaOpcional(itensNovos), 50);
        }
      };
      if (ctx.state === 'suspended') {
        Promise.resolve(ctx.resume()).then(disparar).catch(disparar);
      } else {
        disparar();
      }
    } catch (_a) { /* ignore */ }
  }

  function pararAlertaPeriodico() {
    if (timerAlerta) {
      clearInterval(timerAlerta);
      timerAlerta = null;
    }
    if (!itensPendentes.length) manterAudioVivo(false);
  }

  function iniciarAlertaPeriodico() {
    manterAudioVivo(true);
    if (timerAlerta) return;
    timerAlerta = setInterval(() => {
      if (itensPendentes.length > 0) tocarAlerta();
      else pararAlertaPeriodico();
    }, ALERTA_SONORO_MS);
  }

  function fingerprint(itens) {
    return (itens || []).map((it) => `${it.id}:${it.qty_pendente_millis || 0}`).sort().join('|');
  }

  function textoPrioridade(it) {
    const p = it && it.prioridade_garcom;
    if (!p) return '';
    if (p.eh_dono && p.exclusivo) {
      return `<div class="mg-pronto-card__prio">Seu pedido · exclusivo por mais ${escapar(p.segundos_restantes)}s</div>`;
    }
    if (p.liberado_equipe && !p.eh_dono) {
      return '<div class="mg-pronto-card__prio mg-pronto-card__prio--equipe">Liberado para a equipe</div>';
    }
    return '';
  }

  function garantirHost() {
    if (hostEl && hostEl.isConnected) return hostEl;
    hostEl = root.document.getElementById('mg-prontos');
    if (hostEl) return hostEl;
    hostEl = root.document.createElement('div');
    hostEl.id = 'mg-prontos';
    hostEl.className = 'mg-prontos';
    hostEl.hidden = true;
    const main = root.document.querySelector('main') || root.document.body;
    main.insertBefore(hostEl, main.firstChild);
    return hostEl;
  }

  function render(itens, { alertaNovo } = {}) {
    const host = garantirHost();
    if (!temPermissao('cozinha_confirmar_retirada')) {
      host.hidden = true;
      host.innerHTML = '';
      return;
    }
    if (!itens.length) {
      host.hidden = true;
      host.innerHTML = '';
      return;
    }
    host.hidden = false;
    const cards = itens.map((it) => `
      <article class="mg-pronto-card" data-item-id="${Number(it.id)}">
        <div class="mg-pronto-card__topo">
          <strong>Mesa ${escapar(it.mesa_numero == null ? '—' : String(it.mesa_numero).padStart(2, '0'))}</strong>
          <span>${escapar(it.qty_pendente)} ×</span>
        </div>
        <div class="mg-pronto-card__nome">${escapar(it.produto_nome)}</div>
        <div class="mg-pronto-card__meta">
          ${it.pedido_codigo ? `Pedido ${escapar(it.pedido_codigo)} · ` : ''}
          ${it.numero_comanda != null ? `Comanda ${escapar(it.numero_comanda)} · ` : ''}
          Rodada ${escapar(it.numero_rodada == null ? '—' : it.numero_rodada)}
        </div>
        ${textoPrioridade(it)}
        ${it.observacao ? `<div class="mg-pronto-card__obs">Obs.: ${escapar(it.observacao)}</div>` : ''}
        <button type="button" class="mp-btn mp-btn-primario mg-retirar" data-item-id="${Number(it.id)}">
          ${it.precisa_entrega_bebida ? 'Entregar e confirmar retirada' : 'Confirmar retirada'}
        </button>
      </article>
    `).join('');
    host.innerHTML = `
      <div class="mg-prontos__banner${alertaNovo ? ' mg-prontos__banner--pulse' : ''}" role="status" aria-live="assertive">
        <strong>${itens.length} pedido(s) pronto(s) na cozinha</strong>
        <span>Retire e confirme no aparelho. Aviso sonoro a cada 20s.</span>
      </div>
      <div class="mg-prontos__lista">${cards}</div>
    `;
  }

  async function consultar() {
    if (!temPermissao('cozinha_confirmar_retirada') || emCurso) return;
    emCurso = true;
    try {
      const resp = await root.fetch(`${apiBase()}/cozinha/garcom/prontos`, {
        headers: headersJson()
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        if (resp.status === 403 || resp.status === 404) {
          itensPendentes = [];
          pararAlertaPeriodico();
          render([]);
        }
        return;
      }
      const itens = Array.isArray(data.itens) ? data.itens : [];
      itensPendentes = itens;
      const vistos = lerVistos();
      const novos = itens.filter((it) => !vistos.has(String(it.id)));
      const fp = fingerprint(itens);
      const alertaNovo = novos.length > 0
        || (fp && fp !== ultimoFingerprint && itens.length > 0 && ultimoFingerprint !== '');
      if (novos.length > 0) {
        tocarAlerta(novos);
        novos.forEach((it) => vistos.add(String(it.id)));
        gravarVistos(vistos);
      }
      if (itens.length > 0) iniciarAlertaPeriodico();
      else pararAlertaPeriodico();
      ultimoFingerprint = fp;
      render(itens, { alertaNovo });
    } catch (_err) {
      /* rede: mantém último estado */
    } finally {
      emCurso = false;
    }
  }

  async function confirmarRetirada(itemId) {
    const id = Number(itemId);
    if (!Number.isInteger(id) || id <= 0) return;
    const btn = hostEl && hostEl.querySelector(`button.mg-retirar[data-item-id="${id}"]`);
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Confirmando…';
    }
    try {
      const resp = await root.fetch(`${apiBase()}/cozinha/garcom/itens/${id}/retirar`, {
        method: 'POST',
        headers: Object.assign({}, headersJson(), { 'Idempotency-Key': novaChave() }),
        body: JSON.stringify({ usar_saldo_pendente: true })
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        if (typeof root.showNotification === 'function') {
          root.showNotification(data.mensagem || data.error || 'Falha ao confirmar retirada.', 'danger');
        } else if (btn) {
          btn.textContent = data.mensagem || 'Falha na retirada';
          btn.disabled = false;
        }
        return;
      }
      await consultar();
    } catch (err) {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Confirmar retirada';
      }
      if (typeof root.showNotification === 'function') {
        root.showNotification(err.message || 'Sem conexão ao confirmar retirada.', 'danger');
      }
    }
  }

  function onClick(ev) {
    const btn = ev.target && ev.target.closest && ev.target.closest('button.mg-retirar');
    if (!btn) return;
    ev.preventDefault();
    confirmarRetirada(btn.getAttribute('data-item-id'));
  }

  function aoVisibilidade() {
    if (root.document && root.document.hidden) return;
    try {
      const ctx = garantirAudioCtx();
      if (ctx && ctx.state === 'suspended') {
        const p = ctx.resume();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
    } catch (_r) { /* ignore */ }
    if (itensPendentes.length > 0) {
      manterAudioVivo(true);
      tocarAlerta();
    }
    consultar();
  }

  function iniciar() {
    if (!root.document || !temPermissao('cozinha_confirmar_retirada')) return;
    garantirHost();
    if (!root.document.body.dataset.mgProntosBound) {
      root.document.body.dataset.mgProntosBound = '1';
      root.document.body.addEventListener('click', onClick);
      root.document.addEventListener('visibilitychange', aoVisibilidade);
      root.addEventListener('pageshow', aoVisibilidade);
      // Desbloqueia áudio no primeiro toque do operador (necessário no Android).
      const unlock = () => {
        manterAudioVivo(itensPendentes.length > 0);
        root.document.removeEventListener('pointerdown', unlock, true);
        root.document.removeEventListener('touchstart', unlock, true);
      };
      root.document.addEventListener('pointerdown', unlock, true);
      root.document.addEventListener('touchstart', unlock, true);
    }
    consultar();
    if (timer) clearInterval(timer);
    timer = setInterval(consultar, INTERVALO_MS);
  }

  function parar() {
    if (timer) clearInterval(timer);
    timer = null;
    pararAlertaPeriodico();
    manterAudioVivo(false);
  }

  if (root.document && !root.document.getElementById('mg-prontos-style')) {
    const style = root.document.createElement('style');
    style.id = 'mg-prontos-style';
    style.textContent = `
      .mg-prontos { margin: 12px 16px 0; }
      .mg-prontos__banner {
        display: flex; flex-direction: column; gap: 4px;
        padding: 12px 14px; border-radius: 12px;
        background: #0b5a3d; color: #fff; margin-bottom: 10px;
      }
      .mg-prontos__banner--pulse { animation: mgPulse 1.2s ease-in-out 2; }
      @keyframes mgPulse {
        0%,100% { transform: scale(1); }
        50% { transform: scale(1.02); box-shadow: 0 0 0 4px rgba(11,90,61,.25); }
      }
      .mg-prontos__lista { display: grid; gap: 10px; }
      .mg-pronto-card {
        background: #fff; border: 1px solid #d7e3dc; border-left: 5px solid #0b5a3d;
        border-radius: 12px; padding: 12px;
      }
      .mg-pronto-card__topo { display: flex; justify-content: space-between; font-weight: 700; }
      .mg-pronto-card__nome { margin-top: 6px; font-size: 1.05rem; font-weight: 700; }
      .mg-pronto-card__meta, .mg-pronto-card__obs { margin-top: 4px; font-size: .9rem; color: #445; }
      .mg-pronto-card__prio { margin-top: 6px; font-size: .85rem; font-weight: 600; color: #0b5a3d; }
      .mg-pronto-card__prio--equipe { color: #8a5a00; }
      .mg-pronto-card .mg-retirar { width: 100%; margin-top: 10px; min-height: 48px; }
    `;
    root.document.head.appendChild(style);
  }

  root.MobileGarcomProntos = { iniciar, parar, consultar, tocarAlerta };
})(typeof window !== 'undefined' ? window : globalThis);

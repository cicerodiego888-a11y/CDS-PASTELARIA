/**
 * CDS Copiloto — widget flutuante (PDV / Mobile / embeds)
 * Depende de AgentSDK (CdsAgentSDK).
 */
(function (global) {
  'use strict';

  const QUICK = [
    { q: 'Produtos sem estoque', label: 'Sem estoque' },
    { q: 'Buscar produto', label: 'Buscar' },
    { q: 'Fechar meu caixa', label: 'Fechar caixa' },
    { q: 'ajuda', label: 'Ajuda' }
  ];

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function sdk() {
    return global.CdsAgentSDK || global.AgentSDK;
  }

  /**
   * @param {{ origem?: string, container?: HTMLElement }} opts
   */
  function montarCdsCopilotoWidget(opts) {
    const origem = (opts && opts.origem) || global.CDS_MODULE || 'pdv';
    if (!localStorage.getItem('cia_sessao')) {
      localStorage.setItem('cia_sessao', `${origem}-${Date.now()}`);
    }

    if (document.getElementById('cdsCopilotoFab')) return;

    const style = document.createElement('style');
    style.textContent = `
      #cdsCopilotoFab{position:fixed;right:12px;bottom:46px;z-index:1050;border-radius:0;width:104px;height:128px;border:0;background:transparent;color:#fff;cursor:grab;padding:0;overflow:visible;touch-action:none;user-select:none}
      #cdsCopilotoFab.cdsinho-arrastando{cursor:grabbing;transform:none!important}
      #cdsCopilotoFab:hover{transform:translateY(-2px)}
      #cdsCopilotoFab .cdsinho-3d-slot{display:none!important}
      #cdsCopilotoFab .cdsinho-3d{width:100% !important;max-width:none !important;height:100% !important;aspect-ratio:auto !important}
      #cdsCopilotoFab .cdsinho-3d--indisponivel{display:none}
      #cdsCopilotoFab .fab-fallback{position:absolute;inset:0;display:flex;align-items:center;justify-content:center}
      #cdsCopilotoFab .fab-fallback img{display:block;width:100%;height:100%;object-fit:contain;object-position:center bottom;pointer-events:none;transform-origin:center bottom;animation:cdsinhoRespirar 3.2s ease-in-out infinite}
      @keyframes cdsinhoRespirar{0%,100%{transform:translateY(0) scale(1)}50%{transform:translateY(-2px) scale(1.012)}}
      @media(prefers-reduced-motion:reduce){#cdsCopilotoFab .fab-fallback img{animation:none}}
      #cdsCopilotoPanel{position:fixed;right:16px;bottom:186px;width:min(380px,calc(100vw - 24px));max-height:min(70vh,560px);z-index:1050;display:none;flex-direction:column;background:#fff;border:1px solid #e5e7eb;border-radius:12px;box-shadow:0 16px 40px rgba(0,0,0,.18);overflow:hidden}
      @media(max-width:600px){#cdsCopilotoFab{width:78px;height:96px;right:8px;bottom:48px}#cdsCopilotoPanel{right:12px;bottom:148px}}
      #cdsCopilotoPanel.open{display:flex}
      #cdsCopilotoPanel .cia-head{padding:10px 12px;background:#0f766e;color:#fff;display:flex;justify-content:space-between;align-items:center}
      #cdsCopilotoPanel .cia-body{flex:1;overflow:auto;padding:10px;background:#f8fafc;min-height:220px}
      #cdsCopilotoPanel .cia-quick{padding:6px 10px;border-bottom:1px solid #e5e7eb;display:flex;flex-wrap:wrap;gap:4px}
      #cdsCopilotoPanel .cia-foot{display:flex;gap:6px;padding:8px;border-top:1px solid #e5e7eb}
      #cdsCopilotoPanel .cia-foot input{flex:1;border:1px solid #cbd5e1;border-radius:8px;padding:8px}
      #cdsCopilotoPanel .msg{margin:0 0 8px;max-width:92%}
      #cdsCopilotoPanel .msg.user{margin-left:auto;text-align:right}
      #cdsCopilotoPanel .bubble{display:inline-block;padding:8px 10px;border-radius:10px;white-space:pre-wrap;font-size:13px;text-align:left}
      #cdsCopilotoPanel .msg.bot .bubble{background:#fff;border:1px solid #e5e7eb}
      #cdsCopilotoPanel .msg.user .bubble{background:#0f766e;color:#fff}
      #cdsCopilotoPanel .meta{font-size:11px;color:#64748b;margin-top:2px}
    `;
    document.head.appendChild(style);

    const fab = document.createElement('button');
    fab.id = 'cdsCopilotoFab';
    fab.type = 'button';
    fab.title = 'CDS Copiloto';
    fab.innerHTML = '<span class="fab-fallback" aria-hidden="true"><img src="/assets/cdsinho/cdsinho.png?v=cdsinho-ui-01" alt="CDSinho"></span>';
    const mascoteFallback = fab.querySelector('.fab-fallback img');
    if (mascoteFallback) {
      mascoteFallback.addEventListener('error', () => {
        if (mascoteFallback.dataset.fallbackAplicado) return;
        mascoteFallback.dataset.fallbackAplicado = '1';
        mascoteFallback.src = '/assets/cdsinho/model/cdsinho-fallback.svg?v=cdsinho-ui-01';
      });
    }

    const panel = document.createElement('div');
    panel.id = 'cdsCopilotoPanel';
    panel.innerHTML = `
      <div class="cia-head">
        <strong><i class="fas fa-robot me-1"></i>CDS Copiloto</strong>
        <button type="button" class="btn btn-sm btn-light py-0" id="ciaWidgetClose" aria-label="Fechar">×</button>
      </div>
      <div class="cia-quick" id="ciaWidgetQuick"></div>
      <div class="cia-body" id="ciaWidgetChat"></div>
      <div class="cia-foot">
        <input type="text" id="ciaWidgetInput" placeholder="Pergunte ao copiloto…" autocomplete="off">
        <button type="button" class="btn btn-sm btn-success" id="ciaWidgetSend">Enviar</button>
        <button type="button" class="btn btn-sm btn-warning d-none" id="ciaWidgetConfirm">OK</button>
      </div>
    `;

    const host = (opts && opts.container) || document.body;
    host.appendChild(fab);
    host.appendChild(panel);

    const chavePosicao = `cdsinho_posicao_${origem}`;
    let arrastando = false;
    let arrastou = false;
    let inicioX = 0;
    let inicioY = 0;
    let fabX = 0;
    let fabY = 0;

    const limitar = (valor, minimo, maximo) => Math.min(Math.max(valor, minimo), Math.max(minimo, maximo));

    function limitarFabAoViewport() {
      const margem = 8;
      const largura = fab.offsetWidth || 104;
      const altura = fab.offsetHeight || 128;
      const rect = fab.getBoundingClientRect();
      const esquerda = limitar(rect.left, margem, window.innerWidth - largura - margem);
      const topo = limitar(rect.top, margem, window.innerHeight - altura - margem);
      fab.style.left = `${Math.round(esquerda)}px`;
      fab.style.top = `${Math.round(topo)}px`;
      fab.style.right = 'auto';
      fab.style.bottom = 'auto';
    }

    function moverFab(esquerda, topo) {
      const margem = 8;
      const largura = fab.offsetWidth || 104;
      const altura = fab.offsetHeight || 128;
      fab.style.left = `${Math.round(limitar(esquerda, margem, window.innerWidth - largura - margem))}px`;
      fab.style.top = `${Math.round(limitar(topo, margem, window.innerHeight - altura - margem))}px`;
      fab.style.right = 'auto';
      fab.style.bottom = 'auto';
    }

    function posicionarPainel() {
      if (!panel.classList.contains('open')) return;
      const rect = fab.getBoundingClientRect();
      const larguraPainel = Math.min(380, window.innerWidth - 24);
      const alturaPainel = Math.min(panel.scrollHeight || 560, window.innerHeight - 24, 560);
      let esquerda = rect.left - larguraPainel - 12;
      if (esquerda < 8) esquerda = rect.right + 12;
      if (esquerda + larguraPainel > window.innerWidth - 8) esquerda = window.innerWidth - larguraPainel - 8;
      let topo = rect.top - alturaPainel;
      if (topo < 8) topo = rect.bottom + 12;
      if (topo + alturaPainel > window.innerHeight - 8) topo = window.innerHeight - alturaPainel - 8;
      panel.style.left = `${Math.round(limitar(esquerda, 8, window.innerWidth - larguraPainel - 8))}px`;
      panel.style.top = `${Math.round(limitar(topo, 8, window.innerHeight - alturaPainel - 8))}px`;
      panel.style.right = 'auto';
      panel.style.bottom = 'auto';
    }

    try {
      const salva = JSON.parse(localStorage.getItem(chavePosicao) || 'null');
      if (salva && Number.isFinite(salva.x) && Number.isFinite(salva.y)) {
        moverFab(salva.x, salva.y);
      }
    } catch (_e) { /* posição padrão se o armazenamento estiver indisponível */ }

    fab.addEventListener('pointerdown', (ev) => {
      if (ev.button !== undefined && ev.button !== 0) return;
      const rect = fab.getBoundingClientRect();
      arrastando = true;
      arrastou = false;
      inicioX = ev.clientX;
      inicioY = ev.clientY;
      fabX = rect.left;
      fabY = rect.top;
      fab.setPointerCapture?.(ev.pointerId);
    });

    fab.addEventListener('pointermove', (ev) => {
      if (!arrastando) return;
      const distanciaX = ev.clientX - inicioX;
      const distanciaY = ev.clientY - inicioY;
      if (!arrastou && Math.hypot(distanciaX, distanciaY) < 5) return;
      arrastou = true;
      fab.classList.add('cdsinho-arrastando');
      moverFab(fabX + distanciaX, fabY + distanciaY);
      posicionarPainel();
    });

    const finalizarArrasto = (ev) => {
      if (!arrastando) return;
      arrastando = false;
      fab.classList.remove('cdsinho-arrastando');
      try {
        if (fab.setPointerCapture && fab.hasPointerCapture?.(ev.pointerId)) {
          fab.releasePointerCapture(ev.pointerId);
        }
      } catch (_e) { /* captura já pode ter sido liberada pelo navegador */ }
      const rect = fab.getBoundingClientRect();
      try {
        localStorage.setItem(chavePosicao, JSON.stringify({ x: rect.left, y: rect.top }));
      } catch (_e) { /* não impede o arrasto */ }
    };

    fab.addEventListener('pointerup', finalizarArrasto);
    fab.addEventListener('pointercancel', finalizarArrasto);
    window.addEventListener('resize', () => {
      limitarFabAoViewport();
      posicionarPainel();
    });

    // Sprint CDSINHO-UI-01: imagem oficial provisória no FAB.
    // A implementação 3D permanece disponível para usos futuros.

    const quick = panel.querySelector('#ciaWidgetQuick');
    QUICK.forEach((item) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn-sm btn-outline-secondary';
      b.textContent = item.label;
      b.addEventListener('click', () => enviar(item.q));
      quick.appendChild(b);
    });

    let pendingConfirm = null;
    const chat = panel.querySelector('#ciaWidgetChat');

    const addMsg = (role, text, meta) => {
      const div = document.createElement('div');
      div.className = `msg ${role}`;
      div.innerHTML = `<div class="bubble">${esc(text)}</div>${meta ? `<div class="meta">${esc(meta)}</div>` : ''}`;
      chat.appendChild(div);
      chat.scrollTop = chat.scrollHeight;
    };

    addMsg('bot', 'Copiloto PDV pronto. Consultas via MIB/CIP — ações críticas pedem confirmação.');

    async function enviar(texto, confirmar) {
      const api = sdk();
      if (!api) {
        addMsg('bot', 'AgentSDK não carregado.');
        return;
      }
      const msg = String(texto || '').trim();
      if (!msg && !confirmar) return;
      if (msg && !confirmar) addMsg('user', msg);
      try {
        const data = await api.chat({
          mensagem: msg || 'confirmar',
          origem,
          confirmar: Boolean(confirmar),
          confirmacao_id: pendingConfirm
        });
        addMsg(
          'bot',
          data.resposta || JSON.stringify(data),
          [
            data.intent ? `intent=${data.intent}` : '',
            data.motores?.length ? data.motores.join(',') : '',
            data.requerConfirmacao ? 'confirmação' : ''
          ]
            .filter(Boolean)
            .join(' · ')
        );
        const btn = panel.querySelector('#ciaWidgetConfirm');
        if (data.requerConfirmacao) {
          pendingConfirm = data.confirmacao_id;
          btn?.classList.remove('d-none');
        } else {
          pendingConfirm = null;
          btn?.classList.add('d-none');
        }
      } catch (e) {
        addMsg('bot', e.message || 'Falha no copiloto');
      }
    }

    fab.addEventListener('click', () => {
      if (arrastou) {
        arrastou = false;
        return;
      }
      panel.classList.toggle('open');
      posicionarPainel();
    });
    panel.querySelector('#ciaWidgetClose')?.addEventListener('click', () => panel.classList.remove('open'));
    panel.querySelector('#ciaWidgetSend')?.addEventListener('click', () => {
      const input = panel.querySelector('#ciaWidgetInput');
      const v = input?.value;
      if (input) input.value = '';
      enviar(v);
    });
    panel.querySelector('#ciaWidgetInput')?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        panel.querySelector('#ciaWidgetSend')?.click();
      }
    });
    panel.querySelector('#ciaWidgetConfirm')?.addEventListener('click', () => enviar('confirmar', true));
  }

  /**
   * Monta o CDSinho 3D dentro do FAB. Carrega a fachada sob demanda se
   * necessário. O ícone fallback some quando o renderizador fica pronto;
   * se o 3D falhar, o fallback permanece (degradação graciosa).
   */
  function montarMascoteCdsinho(fab) {
    const tentar = () => {
      const facade = global.CDSinho3D;
      if (!facade || typeof facade.exibir !== 'function') return false;
      let api = null;
      // CDSinhoVivo é carregado em cadeia (async) pela fachada — ligar no
      // aoPronto (modelo pronto => libs carregadas) e também de forma
      // oportunista, cobrindo o caso de libs já em cache.
      const ligarVivo = () => {
        if (fab._cdsinhoVivo) return;
        if (api && global.CDSinhoVivo && typeof global.CDSinhoVivo.criarVivo === 'function') {
          const vivo = global.CDSinhoVivo.criarVivo({ api });
          global.CDSinhoVivo.vincularEventos(vivo, { elemento: fab });
          fab._cdsinhoVivo = vivo;
        }
      };
      api = facade.exibir(fab, {
        estado: 'idle',
        altura: '72px',
        aoPronto: () => {
          const fb = fab.querySelector('.fab-fallback');
          if (fb) fb.style.display = 'none';
          ligarVivo();
        },
        aoErro: (err) => {
          // fallback permanece visível, mas a falha fica registrada
          console.error('[CDS Copiloto][CDSinho3D] Mascote 3D indisponível, usando fallback:', err && err.message ? err.message : err);
        }
      });
      ligarVivo();
      if (api && api.pronto && typeof api.pronto.then === 'function') {
        api.pronto.then(ligarVivo).catch(() => {});
      }
      return true;
    };

    if (!tentar()) {
      const s = document.createElement('script');
      s.src = '/components/CDSinho3D.js?v=cdsinho-20261212-01';
      s.onload = () => {
        // garante CDSinhoVivo (carregado em cadeia pela fachada; fallback: script direto)
        if (global.CDSinho3D && !global.CDSinhoVivo) {
          const s2 = document.createElement('script');
          s2.src = '/components/cdsinho3d/CDSinhoVivo.js?v=cdsinho-20261212-01';
          s2.onload = () => tentar();
          s2.onerror = () => tentar();
          document.head.appendChild(s2);
        } else {
          tentar();
        }
      };
      s.onerror = () => { /* fallback permanece */ };
      document.head.appendChild(s);
    }
  }

  function initCdsCopilotoWidget() {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => montarCdsCopilotoWidget());
    } else {
      montarCdsCopilotoWidget();
    }
  }

  global.montarCdsCopilotoWidget = montarCdsCopilotoWidget;
  global.initCdsCopilotoWidget = initCdsCopilotoWidget;
})(typeof window !== 'undefined' ? window : globalThis);

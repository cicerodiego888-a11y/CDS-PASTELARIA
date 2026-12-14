/**
 * UX COMMAND CENTER 1.0 — componentes visuais do Dashboard.
 * Não altera APIs, KPIs calculados no backend nem regras de negócio.
 * Deriva apenas apresentação a partir do payload já carregado.
 */
(function (global) {
  'use strict';

  const PRIORIDADE = { danger: 0, warn: 1, info: 2 };

  function esc(texto) {
    if (texto === null || texto === undefined) return '';
    return String(texto)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function moeda(valor) {
    if (typeof formatarMoedaDashboard === 'function') {
      return formatarMoedaDashboard(valor);
    }
    return Number(valor || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function obterNomeUsuario() {
    let user = {};
    try {
      if (typeof obterUsuarioLogado === 'function') {
        user = obterUsuarioLogado() || {};
      } else {
        user = JSON.parse(localStorage.getItem('user') || '{}');
      }
    } catch (e) {
      user = {};
    }
    return user.nome || user.name || user.username || user.usuario || 'Gestor';
  }

  function saudacaoPorHora(date) {
    const h = date.getHours();
    if (h < 12) return 'Bom dia';
    if (h < 18) return 'Boa tarde';
    return 'Boa noite';
  }

  function dataCompletaPt(date) {
    const texto = date.toLocaleDateString('pt-BR', {
      weekday: 'long',
      day: '2-digit',
      month: 'long',
      year: 'numeric'
    });
    return texto.charAt(0).toUpperCase() + texto.slice(1);
  }

  function diasPeriodo(periodo) {
    if (!periodo || !periodo.inicio || !periodo.fim) return 1;
    const a = new Date(String(periodo.inicio) + 'T12:00:00');
    const b = new Date(String(periodo.fim) + 'T12:00:00');
    const diff = Math.round((b - a) / 86400000) + 1;
    return Math.max(diff, 1);
  }

  function fiscalPermitido() {
    if (typeof fiscalHabilitado === 'function') return fiscalHabilitado();
    if (typeof implantacaoPermiteFiscal === 'function') return implantacaoPermiteFiscal();
    return !!(global.CONFIG_IMPLANTACAO && global.CONFIG_IMPLANTACAO.recursos && global.CONFIG_IMPLANTACAO.recursos.fiscal);
  }

  function horaCompletaPt(date) {
    return date.toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });
  }

  let _relogioTimer = null;

  function atualizarRelogioHero(date) {
    const elClock = document.getElementById('ccHeroClock');
    if (!elClock) return;
    elClock.textContent = horaCompletaPt(date || new Date());
  }

  function iniciarRelogioHero() {
    atualizarRelogioHero();
    if (_relogioTimer) return;
    _relogioTimer = setInterval(function () {
      atualizarRelogioHero();
    }, 1000);
  }

  /* —— Componentes —— */

  function DashboardHero(opts) {
    const elGreeting = document.getElementById('ccHeroGreeting');
    const elDate = document.getElementById('ccHeroDate');
    const elStatus = document.getElementById('ccHeroStatus');
    const now = opts.now || new Date();

    if (elGreeting) {
      elGreeting.textContent = `${saudacaoPorHora(now)}, ${opts.nome || obterNomeUsuario()}`;
    }
    if (elDate) {
      elDate.textContent = dataCompletaPt(now);
    }
    atualizarRelogioHero(now);
    iniciarRelogioHero();
    if (elStatus) {
      const tone = opts.tone || 'ok';
      const label = opts.statusLabel || 'Operação estável';
      elStatus.dataset.tone = tone;
      elStatus.innerHTML = `<i class="fas fa-circle" style="font-size:0.45rem"></i> ${esc(label)}`;
    }
  }

  function DashboardSection() {
    /* Marcador estrutural — seções vivem no HTML. */
    return null;
  }

  function DashboardKPI(crescimentoTexto) {
    const el = document.getElementById('dashboardCrescimento');
    if (el) el.textContent = crescimentoTexto;
  }

  function calcularCrescimento(data) {
    const dias = diasPeriodo(data.periodo);
    const fatPeriodo = Number(data.faturamento || 0);
    const fatHoje = Number(data.faturamento_hoje || 0);
    const media = fatPeriodo / dias;
    if (media <= 0 && fatHoje <= 0) return '—';
    if (media <= 0) return '+100%';
    const pct = ((fatHoje - media) / media) * 100;
    const sinal = pct > 0 ? '+' : '';
    return `${sinal}${pct.toFixed(1).replace('.', ',')}%`;
  }

  function montarDetalhesEstoqueBaixo(lista) {
    return `<ul class="cc-alert__detail-list">${lista.map((p) => {
      const atual = typeof obterEstoqueExibicaoSimplesProduto === 'function'
        ? obterEstoqueExibicaoSimplesProduto(p)
        : Number(p.estoque_atual || 0);
      return `
      <li>
        <span class="cc-alert__detail-name">${esc(p.nome || 'Produto')}</span>
        <span class="cc-alert__detail-meta">${esc(atual)} / mín. ${esc(Number(p.estoque_minimo || 0))} ${esc(p.unidade || '')}</span>
      </li>`;
    }).join('')}</ul>`;
  }

  function DashboardAlert(itens) {
    const root = document.getElementById('ccAlertsList');
    if (!root) return;

    if (!itens || itens.length === 0) {
      root.innerHTML = '<div class="cc-alerts-empty"><i class="fas fa-check-circle me-1"></i> Nenhum alerta no momento. Operação sob controle.</div>';
      return;
    }

    const ordenados = itens.slice().sort((a, b) => {
      const pa = PRIORIDADE[a.priority] ?? 9;
      const pb = PRIORIDADE[b.priority] ?? 9;
      return pa - pb;
    });

    root.innerHTML = `<ul class="cc-alerts">${ordenados.map((item) => {
      const hasDetails = Boolean(item.detailsHtml);
      return `
      <li class="cc-alert${hasDetails ? ' cc-alert--expandable' : ''}"
          data-priority="${esc(item.priority || 'info')}"
          ${hasDetails ? 'role="button" tabindex="0" aria-expanded="false" title="Clique para ver os itens"' : ''}>
        <span class="cc-alert__icon"><i class="fas fa-exclamation-triangle"></i></span>
        <div class="cc-alert__body">
          <div class="cc-alert__text">
            ${esc(item.text)}
            ${hasDetails ? '<i class="fas fa-chevron-down cc-alert__chevron" aria-hidden="true"></i>' : ''}
          </div>
          ${hasDetails ? `<div class="cc-alert__details" hidden>${item.detailsHtml}</div>` : ''}
        </div>
        ${item.actionHtml || ''}
      </li>`;
    }).join('')}</ul>`;

    root.querySelectorAll('.cc-alert--expandable').forEach((el) => {
      const toggle = () => {
        const details = el.querySelector('.cc-alert__details');
        const open = !el.classList.contains('is-open');
        el.classList.toggle('is-open', open);
        el.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (details) details.hidden = !open;
      };
      el.addEventListener('click', (e) => {
        if (e.target.closest('.cc-alert__action')) return;
        toggle();
      });
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggle();
        }
      });
    });
  }

  function montarAlertas(data, vencExtras) {
    const itens = [];
    const estoque = data.estoque_baixo || [];
    const eq = data.equipamentos || {};
    const sync = data.sincronizacoes || {};
    const alerts = data.alerts || {};
    const pagar = data.contas_pagar || {};
    const vencidos = vencExtras?.vencidos || data.produtos_vencidos || [];
    const proximos = vencExtras?.proximos || data.produtos_proximo_vencimento || [];

    if (estoque.length > 0) {
      itens.push({
        priority: 'danger',
        text: `${estoque.length} produto(s) com estoque baixo`,
        detailsHtml: montarDetalhesEstoqueBaixo(estoque)
      });
    }
    if (Array.isArray(vencidos) && vencidos.length > 0) {
      itens.push({
        priority: 'danger',
        text: `${vencidos.length} produto(s) vencido(s)`
      });
    }
    if (Number(eq.offline || 0) > 0) {
      itens.push({
        priority: 'danger',
        text: `${eq.offline} equipamento(s) offline`
      });
    }
    if (Number(sync.erros || 0) > 0) {
      itens.push({
        priority: 'danger',
        text: `${sync.erros} erro(s) de sincronização`
      });
    }
    if (alerts.backup_atrasado) {
      itens.push({
        priority: 'danger',
        text: 'Backup atrasado (mais de 24 horas)'
      });
    }
    if (Array.isArray(proximos) && proximos.length > 0) {
      itens.push({
        priority: 'warn',
        text: `${proximos.length} produto(s) próximos do vencimento`
      });
    }
    if (Number(pagar.quantidade || 0) > 0) {
      itens.push({
        priority: 'warn',
        text: `${pagar.quantidade} conta(s) a pagar · ${moeda(pagar.total)}`
      });
    }
    if (Number(sync.pendentes || 0) > 0) {
      itens.push({
        priority: 'warn',
        text: `${sync.pendentes} sincronização(ões) pendente(s)`
      });
    }
    if (Number(alerts.delecoes_24h || 0) > 0) {
      itens.push({
        priority: 'warn',
        text: `${alerts.delecoes_24h} deleção(ões) nas últimas 24h`
      });
    }
    if (Array.isArray(alerts.persistentes)) {
      alerts.persistentes.forEach((a) => {
        itens.push({
          priority: 'warn',
          text: `${a.tipo || 'Alerta'}: ${a.descricao || 'Atenção necessária'}`,
          actionHtml: a.id
            ? `<div class="cc-alert__action"><button type="button" class="btn btn-sm btn-outline-success" onclick="resolverAlerta(${Number(a.id)})">Resolver</button></div>`
            : ''
        });
      });
    }
    if (Number(eq.fila || 0) > 0) {
      itens.push({
        priority: 'info',
        text: `${eq.fila} equipamento(s) com fila pendente`
      });
    }

    return itens;
  }

  const COZINHA_CHART_MAX = 20;
  let _cozinhaChart = null;
  const _cozinhaSerie = {
    labels: [],
    preparo: [],
    espera: [],
    fila: []
  };

  function formatarMinutosCozinha(valor) {
    if (valor == null || !Number.isFinite(Number(valor))) return '—';
    const n = Number(valor);
    return `${n.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 1 })} min`;
  }

  function montarStatusCozinhaTempos(metricas) {
    if (!metricas || metricas.disponivel === false) {
      return { tone: 'muted', status: 'Off', titulo: 'Cozinha indisponível' };
    }
    if (metricas.estado === 'FECHADA') {
      return { tone: 'muted', status: 'Fechada', titulo: 'Turno fechado' };
    }
    if (Number(metricas.atrasados || 0) > 0 || metricas.tom === 'warn') {
      return {
        tone: 'warn',
        status: Number(metricas.atrasados || 0) > 0
          ? `${Number(metricas.atrasados)} atraso(s)`
          : 'Atenção',
        titulo: 'Cozinha acima da meta'
      };
    }
    return { tone: 'ok', status: 'No ritmo', titulo: 'Cozinha no ritmo' };
  }

  function empurrarAmostraCozinha(metricas) {
    if (!metricas || metricas.disponivel === false) return;
    const agora = new Date();
    const label = agora.toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });
    const aberta = metricas.estado === 'ABERTA';
    _cozinhaSerie.labels.push(label);
    _cozinhaSerie.preparo.push(aberta && metricas.preparo_medio_minutos != null
      ? Number(metricas.preparo_medio_minutos)
      : null);
    _cozinhaSerie.espera.push(aberta && metricas.espera_media_minutos != null
      ? Number(metricas.espera_media_minutos)
      : null);
    _cozinhaSerie.fila.push(aberta
      ? Number(metricas.em_preparacao || 0) + Number(metricas.aguardando || 0)
      : 0);
    while (_cozinhaSerie.labels.length > COZINHA_CHART_MAX) {
      _cozinhaSerie.labels.shift();
      _cozinhaSerie.preparo.shift();
      _cozinhaSerie.espera.shift();
      _cozinhaSerie.fila.shift();
    }
  }

  function destruirGraficoCozinha() {
    if (_cozinhaChart && typeof _cozinhaChart.destroy === 'function') {
      _cozinhaChart.destroy();
    }
    _cozinhaChart = null;
  }

  function DashboardCozinhaGrafico(metricas) {
    const canvas = document.getElementById('ccCozinhaChart');
    if (!canvas) return;
    empurrarAmostraCozinha(metricas);

    const ChartLib = global.Chart;
    if (!ChartLib) {
      const wrap = canvas.parentElement;
      if (wrap && !wrap.querySelector('.cc-cozinha-chart__vazio')) {
        const msg = document.createElement('div');
        msg.className = 'cc-cozinha-chart__vazio';
        msg.textContent = 'Gráfico indisponível (Chart.js).';
        wrap.appendChild(msg);
      }
      return;
    }

    const dados = {
      labels: _cozinhaSerie.labels.slice(),
      datasets: [
        {
          label: 'Preparo (min)',
          data: _cozinhaSerie.preparo.slice(),
          borderColor: '#1d4ed8',
          backgroundColor: 'rgba(29, 78, 216, 0.12)',
          tension: 0.35,
          spanGaps: true,
          yAxisID: 'y'
        },
        {
          label: 'Espera (min)',
          data: _cozinhaSerie.espera.slice(),
          borderColor: '#b8860b',
          backgroundColor: 'rgba(184, 134, 11, 0.10)',
          tension: 0.35,
          spanGaps: true,
          yAxisID: 'y'
        },
        {
          label: 'Fila (itens)',
          data: _cozinhaSerie.fila.slice(),
          borderColor: '#0f766e',
          backgroundColor: 'rgba(15, 118, 110, 0.10)',
          tension: 0.35,
          yAxisID: 'y1'
        }
      ]
    };

    if (_cozinhaChart) {
      _cozinhaChart.data.labels = dados.labels;
      _cozinhaChart.data.datasets[0].data = dados.datasets[0].data;
      _cozinhaChart.data.datasets[1].data = dados.datasets[1].data;
      _cozinhaChart.data.datasets[2].data = dados.datasets[2].data;
      _cozinhaChart.update('none');
      return;
    }

    _cozinhaChart = new ChartLib(canvas, {
      type: 'line',
      data: dados,
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            position: 'bottom',
            labels: { boxWidth: 10, font: { size: 10 } }
          }
        },
        scales: {
          x: {
            ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 6, font: { size: 9 } },
            grid: { display: false }
          },
          y: {
            type: 'linear',
            position: 'left',
            title: { display: true, text: 'min', font: { size: 10 } },
            beginAtZero: true,
            ticks: { font: { size: 9 } }
          },
          y1: {
            type: 'linear',
            position: 'right',
            title: { display: true, text: 'itens', font: { size: 10 } },
            beginAtZero: true,
            grid: { drawOnChartArea: false },
            ticks: { precision: 0, font: { size: 9 } }
          }
        }
      }
    });
  }

  function htmlSetorFila(nome, icon, dados, aberta) {
    const aguardando = aberta ? Number((dados && dados.aguardando) || 0) : null;
    const preparo = aberta ? Number((dados && dados.em_preparacao) || 0) : null;
    const prontos = aberta ? Number((dados && dados.prontos_aguardando) || 0) : null;
    const fila = (aguardando || 0) + (preparo || 0) + (prontos || 0);
    const tone = !aberta ? 'muted' : (fila > 0 ? 'warn' : 'ok');
    const pill = !aberta ? '—' : (fila > 0 ? `${fila} na fila` : 'Livre');
    const cls = nome === 'BAR' ? 'cc-cozinha-setor cc-cozinha-setor--bar' : 'cc-cozinha-setor';
    return `
      <div class="${cls}">
        <div class="cc-cozinha-setor__head">
          <span><i class="fas ${esc(icon)}"></i>${esc(nome)}</span>
          <span class="cc-cozinha-setor__pill" data-tone="${esc(tone)}">${esc(pill)}</span>
        </div>
        <div class="cc-cozinha-setor__nums">
          <div>
            <span>Aguardando</span>
            <strong>${aberta ? esc(String(aguardando)) : '—'}</strong>
          </div>
          <div>
            <span>Em preparo</span>
            <strong>${aberta ? esc(String(preparo)) : '—'}</strong>
          </div>
          <div>
            <span>Prontos</span>
            <strong>${aberta ? esc(String(prontos)) : '—'}</strong>
          </div>
        </div>
      </div>
    `;
  }

  function DashboardCozinhaMetricas(metricas) {
    const root = document.getElementById('ccCozinhaMetricas');
    if (!root) return;

    const st = montarStatusCozinhaTempos(metricas);
    const agora = new Date();
    const hora = horaCompletaPt(agora);
    const aberta = !!(metricas && metricas.estado === 'ABERTA');
    const setores = (metricas && metricas.setores) || {};
    const prepAntigo = metricas && metricas.preparo_mais_antigo_em
      ? metricas.preparo_mais_antigo_em
      : null;
    let livePreparo = '—';
    if (prepAntigo) {
      const inicio = Date.parse(String(prepAntigo).replace(' ', 'T'));
      if (Number.isFinite(inicio)) {
        livePreparo = formatarMinutosCozinha((agora.getTime() - inicio) / 60000);
      }
    }
    const aguardandoTotal = Number((metricas && metricas.aguardando) || 0);
    const statusComFila = aberta && aguardandoTotal > 0 && st.tone === 'ok'
      ? { tone: 'warn', status: `${aguardandoTotal} aguardando`, titulo: 'Há pedidos aguardando' }
      : st;

    root.innerHTML = `
      <div class="cc-cozinha-metricas__head">
        <span><i class="fas fa-clock"></i> Indicadores do turno · ${esc(hora)}</span>
        <span class="cc-cozinha-metricas__badge" data-tone="${esc(statusComFila.tone)}" title="${esc(statusComFila.titulo)}">
          <span class="cc-health__dot"></span>${esc(statusComFila.status)}
        </span>
      </div>
      <div class="cc-cozinha-metricas__grid">
        <div class="cc-cozinha-kpi">
          <span class="cc-cozinha-kpi__label">Preparo médio</span>
          <strong>${esc(formatarMinutosCozinha(metricas && metricas.preparo_medio_minutos))}</strong>
          ${metricas && metricas.meta_preparo_minutos != null
            ? `<small>meta ${esc(formatarMinutosCozinha(metricas.meta_preparo_minutos))}</small>`
            : ''}
        </div>
        <div class="cc-cozinha-kpi">
          <span class="cc-cozinha-kpi__label">Espera média</span>
          <strong>${esc(formatarMinutosCozinha(metricas && metricas.espera_media_minutos))}</strong>
          ${metricas && metricas.meta_espera_minutos != null
            ? `<small>meta ${esc(formatarMinutosCozinha(metricas.meta_espera_minutos))}</small>`
            : ''}
        </div>
        <div class="cc-cozinha-kpi">
          <span class="cc-cozinha-kpi__label">Aguardando</span>
          <strong>${aberta ? esc(String(aguardandoTotal)) : '—'}</strong>
          <small>cozinha + bar</small>
        </div>
        <div class="cc-cozinha-kpi">
          <span class="cc-cozinha-kpi__label">Em preparo</span>
          <strong>${aberta ? esc(String(Number(metricas.em_preparacao || 0))) : '—'}</strong>
          <small>${prepAntigo ? `mais antigo ${esc(livePreparo)}` : 'fila ao vivo'}</small>
        </div>
      </div>
      <div class="cc-cozinha-setores" id="ccCozinhaSetores">
        ${htmlSetorFila('COZINHA', 'fa-utensils', setores.COZINHA, aberta)}
        ${htmlSetorFila('BAR', 'fa-glass-martini-alt', setores.BAR, aberta)}
      </div>
    `;

    DashboardCozinhaGrafico(metricas);
  }

  function DashboardTimeline(itens) {
    const root = document.getElementById('ccTimeline');
    if (!root) return;

    if (!itens || itens.length === 0) {
      root.innerHTML = '<div class="cc-timeline-empty">Sem eventos recentes para exibir.</div>';
      return;
    }

    root.innerHTML = `<ul class="cc-timeline">${itens.map((item) => `
      <li class="cc-timeline__item" data-kind="${esc(item.kind || 'info')}">
        <div class="cc-timeline__meta">${esc(item.meta)}</div>
        <p class="cc-timeline__text">${esc(item.text)}</p>
      </li>
    `).join('')}</ul>`;
  }

  function montarTimeline(data) {
    const itens = [];
    const vendasHoje = Number(data.vendas_hoje || 0);
    const fatHoje = data.faturamento_hoje;
    const mais = (data.mais_vendidos || data.produtos_mais_vendidos || []).slice(0, 2);
    const backups = (data.backups?.recentes || []).slice(0, 2);
    const formas = (data.vendas_por_forma_pagamento || []).slice(0, 2);
    const estoque = (data.estoque_baixo || []).slice(0, 2);
    const alerts = data.alerts || {};

    if (vendasHoje > 0) {
      itens.push({
        kind: 'ok',
        meta: 'Venda',
        text: `${vendasHoje} venda(s) hoje · ${moeda(fatHoje)}`
      });
    }

    mais.forEach((p) => {
      itens.push({
        kind: 'info',
        meta: 'Produto',
        text: `Mais vendido: ${p.nome || '—'}`
      });
    });

    formas.forEach((f) => {
      const label = typeof labelFormaPagamentoDashboard === 'function'
        ? labelFormaPagamentoDashboard(f.forma_pagamento)
        : (f.forma_pagamento || 'Pagamento');
      itens.push({
        kind: 'info',
        meta: 'NFC-e / Pagamento',
        text: `${label}: ${moeda(f.total)} (${Number(f.quantidade || 0)} venda(s))`
      });
    });

    estoque.forEach((p) => {
      itens.push({
        kind: 'warn',
        meta: 'Estoque',
        text: `Estoque baixo: ${p.nome || 'produto'}`
      });
    });

    backups.forEach((b) => {
      itens.push({
        kind: 'ok',
        meta: 'Backup',
        text: b.arquivo || 'Backup registrado'
      });
    });

    if (Number(alerts.delecoes_24h || 0) > 0) {
      itens.push({
        kind: 'danger',
        meta: 'Auditoria',
        text: `${alerts.delecoes_24h} deleção(ões) nas últimas 24h`
      });
    }

    if (Number(data.auditoria?.ultimos_7_dias || 0) > 0) {
      itens.push({
        kind: 'info',
        meta: 'Sistema',
        text: `${data.auditoria.ultimos_7_dias} ação(ões) nos últimos 7 dias`
      });
    }

    return itens.slice(0, 10);
  }

  function DashboardOperationCard(id, summary, tone) {
    const sumEl = document.getElementById(id + 'Summary');
    const dotEl = document.getElementById(id + 'Dot');
    if (sumEl) sumEl.textContent = summary;
    if (dotEl) dotEl.dataset.tone = tone || 'ok';
  }

  function atualizarOperacao(data, alertas) {
    const vendasHoje = Number(data.vendas_hoje || 0);
    const receber = data.contas_receber || {};
    const pagar = data.contas_pagar || {};
    const temAlertaCritico = alertas.some((a) => a.priority === 'danger');
    const temAlertaWarn = alertas.some((a) => a.priority === 'warn');
    const fiscalOk = fiscalPermitido();

    DashboardOperationCard(
      'ccOpPdv',
      `${vendasHoje} venda(s) hoje · ${moeda(data.faturamento_hoje)}`,
      vendasHoje > 0 ? 'ok' : 'muted'
    );

    DashboardOperationCard(
      'ccOpFin',
      `Receber ${moeda(receber.total)} · Pagar ${moeda(pagar.total)}`,
      Number(pagar.quantidade || 0) > 0 ? 'warn' : 'ok'
    );

    DashboardOperationCard(
      'ccOpCompras',
      'Entradas e pedidos de compra',
      'ok'
    );

    if (fiscalOk) {
      DashboardOperationCard(
        'ccOpFiscal',
        'Documentos e emissão fiscal',
        'ok'
      );

      DashboardOperationCard(
        'ccOpCentral',
        'Documentos e XML de entrada',
        temAlertaCritico || temAlertaWarn ? 'warn' : 'ok'
      );
    }

    return { temAlertaCritico, temAlertaWarn };
  }

  function statusEmpresa(alertas) {
    const danger = alertas.filter((a) => a.priority === 'danger').length;
    const warn = alertas.filter((a) => a.priority === 'warn').length;
    if (danger > 0) {
      return { tone: 'danger', label: `${danger} item(ns) exigem ação` };
    }
    if (warn > 0) {
      return { tone: 'warn', label: `${warn} ponto(s) de atenção` };
    }
    return { tone: 'ok', label: 'Empresa sob controle' };
  }

  let _ultimoPayload = null;
  let _vencExtras = { proximos: null, vencidos: null };

  function atualizarCommandCenter(data) {
    if (!data) return;
    _ultimoPayload = data;

    const alertas = montarAlertas(data, _vencExtras);
    const status = statusEmpresa(alertas);

    DashboardHero({
      nome: obterNomeUsuario(),
      tone: status.tone,
      statusLabel: status.label
    });

    if (typeof aplicarIdentidadeVisualCds === 'function') {
      aplicarIdentidadeVisualCds();
    } else if (typeof BrandService !== 'undefined') {
      document.querySelectorAll('[data-brand="nome"]').forEach((el) => {
        el.textContent = BrandService.NOME;
      });
      document.querySelectorAll('[data-brand="slogan"]').forEach((el) => {
        el.innerHTML = BrandService.SLOGAN.replace(', ', ',<br>');
      });
    }

    DashboardKPI(calcularCrescimento(data));
    DashboardAlert(alertas);
    DashboardCozinhaMetricas(data.cozinha_tempos || null);
    DashboardTimeline(montarTimeline(data));
    atualizarOperacao(data, alertas);
  }

  function atualizarCommandCenterCozinhaTempos(metricas) {
    if (_ultimoPayload) {
      _ultimoPayload = Object.assign({}, _ultimoPayload, { cozinha_tempos: metricas || null });
    }
    DashboardCozinhaMetricas(metricas || null);
  }

  function atualizarCommandCenterVencimentos(proximos, vencidos) {
    _vencExtras = {
      proximos: Array.isArray(proximos) ? proximos : [],
      vencidos: Array.isArray(vencidos) ? vencidos : []
    };
    if (_ultimoPayload) {
      atualizarCommandCenter(_ultimoPayload);
    }
  }

  function abrirModuloDashboard(page) {
    if (page === 'pdv') {
      const recursos = (typeof obterRecursosImplantacao === 'function') ? obterRecursosImplantacao() : {};
      if (recursos.pdv === false) {
        if (typeof showNotification === 'function') {
          showNotification('Módulo PDV não está licenciado.', 'warning');
        }
        return;
      }
      window.location.href = (typeof urlPdvLegadoOficial === 'function')
        ? urlPdvLegadoOficial()
        : '/pdv';
      return;
    }
    if (typeof paginaPermitidaPorImplantacao === 'function' && !paginaPermitidaPorImplantacao(page)) {
      if (typeof showNotification === 'function') {
        showNotification('Módulo não disponível nesta implantação.', 'warning');
      }
      return;
    }
    if (typeof loadPage === 'function') {
      loadPage(page);
    }
  }

  global.DashboardHero = DashboardHero;
  global.DashboardSection = DashboardSection;
  global.DashboardKPI = DashboardKPI;
  global.DashboardCozinhaMetricas = DashboardCozinhaMetricas;
  global.DashboardCozinhaGrafico = DashboardCozinhaGrafico;
  global.DashboardAlert = DashboardAlert;
  global.DashboardTimeline = DashboardTimeline;
  global.DashboardOperationCard = DashboardOperationCard;
  global.atualizarCommandCenter = atualizarCommandCenter;
  global.atualizarCommandCenterVencimentos = atualizarCommandCenterVencimentos;
  global.atualizarCommandCenterCozinhaTempos = atualizarCommandCenterCozinhaTempos;
  global.destruirGraficoCozinhaDashboard = destruirGraficoCozinha;
  global.abrirModuloDashboard = abrirModuloDashboard;
})(window);

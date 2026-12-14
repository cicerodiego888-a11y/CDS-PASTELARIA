'use strict';

function escapar(valor) {
  return String(valor == null || valor === '' ? 'Não disponível' : valor)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function partesDataHoraLocal(valor) {
  if (valor == null || valor === '') {
    return { data: 'Não disponível', hora: 'Não disponível', completo: 'Não disponível' };
  }
  const texto = String(valor).trim().replace(' ', 'T');
  const iso = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(texto) ? texto : `${texto}Z`;
  const instante = new Date(iso);
  if (Number.isNaN(instante.getTime())) {
    return { data: 'Não disponível', hora: 'Não disponível', completo: 'Não disponível' };
  }
  const partes = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Fortaleza',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(instante);
  const valores = Object.fromEntries(partes.map(({ type, value }) => [type, value]));
  const data = `${valores.day}/${valores.month}/${valores.year}`;
  const hora = `${valores.hour}:${valores.minute}:${valores.second}`;
  return { data, hora, completo: `${data} ${hora}` };
}

function formatarDataHoraLocal(valor) {
  return partesDataHoraLocal(valor).completo;
}

function textoQuantidade(valor) {
  const quantidade = Number(valor);
  if (!Number.isFinite(quantidade) || quantidade <= 0) return '0';
  const numero = quantidade / 1000;
  return Number.isInteger(numero) ? String(numero) : String(numero).replace('.', ',');
}

function normalizarSetor(raw) {
  const valor = String(raw == null ? '' : raw).trim().toUpperCase();
  return valor === 'BAR' ? 'BAR' : (valor === 'COZINHA' ? 'COZINHA' : null);
}

function setorDoItem(item) {
  const bruto = item && (
    item.setor_destino != null ? item.setor_destino
      : (item.setor != null ? item.setor
        : (item.destino_setor != null ? item.destino_setor : item.destino))
  );
  if (bruto != null && String(bruto).trim() !== '') {
    const valor = String(bruto).trim().toUpperCase();
    if (valor === 'NENHUM') return null;
    if (valor === 'BAR' || valor === 'COZINHA') return valor;
  }
  // Alinhado a cozinhaSetores.setorDoTipoItem: PASTEL e OUTRO → COZINHA.
  const tipo = String(item && (item.tipo_item || item.tipo_cozinha) || '').trim().toUpperCase();
  if (tipo === 'BEBIDA') return 'BAR';
  if (tipo === 'PASTEL' || tipo === 'OUTRO') return 'COZINHA';
  return null;
}

function setoresDaComanda(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.itens)) return [];
  const setores = new Set();
  snapshot.itens.forEach((item) => {
    const setor = setorDoItem(item);
    if (setor) setores.add(setor);
  });
  return ['COZINHA', 'BAR'].filter((setor) => setores.has(setor));
}

function itensDoSetor(snapshot, setor) {
  const alvo = normalizarSetor(setor);
  return snapshot.itens.filter((item) => setorDoItem(item) === alvo);
}

function icone(nome) {
  const comuns = 'xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
  if (nome === 'chef') {
    return `<svg ${comuns} width="14" height="14"><path d="M8 14c-2.5 0-4-1.8-4-4 0-1.5.8-2.8 2-3.4C6.2 4.5 7.9 3.5 10 3.5c.7 0 1.4.1 2 .4.6-.3 1.3-.4 2-.4 2.1 0 3.8 1 4 2.1 1.2.6 2 1.9 2 3.4 0 2.2-1.5 4-4 4"/><path d="M7 14v5a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-5"/><path d="M9 19h6"/></svg>`;
  }
  if (nome === 'hash') {
    return `<svg ${comuns}><path d="M5 9h14M5 15h14M10 4 8 20M16 4l-2 16"/></svg>`;
  }
  if (nome === 'doc') {
    return `<svg ${comuns}><path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M9 13h6M9 17h6"/></svg>`;
  }
  if (nome === 'camadas') {
    return `<svg ${comuns}><path d="m12 3 9 5-9 5-9-5 9-5z"/><path d="m3 12 9 5 9-5"/><path d="m3 16 9 5 9-5"/></svg>`;
  }
  if (nome === 'pessoa') {
    return `<svg ${comuns}><circle cx="12" cy="8" r="3.5"/><path d="M5 19c1.8-3 4-4.5 7-4.5S17.2 16 19 19"/></svg>`;
  }
  if (nome === 'calendario') {
    return `<svg ${comuns}><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18"/></svg>`;
  }
  if (nome === 'relogio') {
    return `<svg ${comuns}><circle cx="12" cy="12" r="8"/><path d="M12 8v5l3 2"/></svg>`;
  }
  if (nome === 'balao') {
    return `<svg ${comuns}><path d="M4 5h16v10H9l-5 4V5z"/></svg>`;
  }
  if (nome === 'cloche') {
    return `<svg ${comuns}><path d="M4 17h16"/><path d="M6 17a6 6 0 0 1 12 0"/><path d="M12 5v2"/><circle cx="12" cy="4" r="1"/><path d="M9 10c.8-.8 1.8-1.2 3-1.2s2.2.4 3 1.2"/></svg>`;
  }
  return '';
}

function htmlComanda(snapshot, opcoes = {}) {
  if (!snapshot || !Array.isArray(snapshot.itens) || !snapshot.itens.length) {
    throw new Error('Snapshot sem itens.');
  }
  const setorOpcao = normalizarSetor(opcoes.setor);
  const setorSnapshot = normalizarSetor(snapshot.setor_destino);
  const setor = setorOpcao || setorSnapshot || 'COZINHA';
  let itensSetor = setorOpcao || setorSnapshot
    ? itensDoSetor(snapshot, setor)
    : snapshot.itens.slice();
  if (setorOpcao || setorSnapshot) {
    if (!itensSetor.length) throw new Error(`Snapshot sem itens para ${setor}.`);
  } else {
    const ordem = { BEBIDA: 0, PASTEL: 1, OUTRO: 2 };
    itensSetor.sort((a, b) => (
      (ordem[String(a.tipo_item || '').toUpperCase()] ?? 2)
      - (ordem[String(b.tipo_item || '').toUpperCase()] ?? 2)
    ));
  }

  const comandasSetor = [...new Set(itensSetor.map((item) => item.numero_comanda))];
  const larguraMm = Number(opcoes.largura_mm) === 58 ? 58 : 80;
  const larguraCss = `${larguraMm}mm`;
  const modoSetor = Boolean(setorOpcao || setorSnapshot);
  const quando = partesDataHoraLocal(snapshot.enviada_em);
  const tituloSetor = setor === 'BAR' ? 'COMANDA DO BAR' : 'COMANDA DA COZINHA';
  const estabelecimento = snapshot.estabelecimento_nome
    || snapshot.empresa_nome_fantasia
    || snapshot.empresa_nome
    || snapshot.nome_fantasia
    || snapshot.razao_social;

  const itensHtml = itensSetor.map((item) => {
    const quantidade = textoQuantidade(item.qty_solicitada_millis);
    const componentes = Array.isArray(item.ingredientes) ? item.ingredientes : [];
    const ingredientes = componentes
      .filter((ing) => (modoSetor ? Number(ing.selecionado) === 1 : true))
      .filter((ing) => (modoSetor ? ing.classificacao !== 'OPCIONAL_COM_ADICIONAL' : true));
    const adicionais = (Array.isArray(item.ingredientes) ? item.ingredientes : [])
      .filter((ing) => Number(ing.selecionado) === 1)
      .filter((ing) => ing.classificacao === 'OPCIONAL_COM_ADICIONAL');
    const ingredientesHtml = ingredientes.length
      ? `<div class="ingredientes"><span>Ingredientes:</span> ${ingredientes.map((ing) => {
        const estado = Number(ing.selecionado) !== 1
          ? 'Não selecionado: '
          : ing.classificacao === 'OBRIGATORIO_OCULTO'
            ? ''
            : 'Opcional selecionado: ';
        return `${estado}${escapar(ing.nome)}`;
      }).join(', ')}.</div>`
      : '';
    const composicaoLegada = !modoSetor && String(item.tipo_item || '').toUpperCase() === 'PASTEL'
      && item.composicao_confiavel === false
      ? '<div class="composicao-legada">Composição confiável não registrada para este pastel.</div>'
      : (!modoSetor && !['BEBIDA', 'PASTEL', 'OUTRO'].includes(String(item.tipo_item || '').toUpperCase())
        ? '<div class="composicao-legada">Classificação e composição não registradas neste envio.</div>'
        : '');
    const adicionaisHtml = adicionais.length
      ? `<div class="adicionais"><strong>Adicionais</strong>${adicionais.map((ing) => {
        const qtd = textoQuantidade(ing.quantidade_snapshot_millis);
        return `<div>+ ${escapar(qtd)} × ${escapar(ing.nome)}</div>`;
      }).join('')}</div>`
      : '';
    const observacaoHtml = item.observacao
      ? `<div class="observacao">${icone('balao')}<span><strong>Obs.:</strong> ${escapar(item.observacao)}</span></div>`
      : '';
    return `<article class="item">
      <div class="quantidade"><strong>${escapar(quantidade)}</strong><span>x</span></div>
      <div class="produto">
        <h2>${escapar(item.nome)}</h2>
        ${ingredientesHtml}${composicaoLegada}${adicionaisHtml}${observacaoHtml}
      </div>
    </article>`;
  }).join('');

  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
    <meta name="viewport" content="width=${larguraMm * 10}">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
    <style>
      @page{margin:2.5mm;size:${larguraCss} auto}
      *{box-sizing:border-box}
      html,body{width:${larguraCss};max-width:${larguraCss};margin:0;padding:0;background:#fff;color:#000;
        font-family:Arial,"Helvetica Neue",Helvetica,sans-serif}
      .comanda{width:100%;padding:1mm 1.5mm 2.5mm;font-size:10pt;line-height:1.2}
      .topo{text-align:center;padding:1mm 0 2mm}
      .marca{font-size:13.5pt;font-weight:900;letter-spacing:-.2px;line-height:1.05;text-transform:uppercase;
        overflow-wrap:anywhere}
      .faixa-titulo{display:flex;align-items:center;justify-content:center;gap:2mm;margin-top:2.2mm;
        background:#000;color:#fff;border-radius:2.2mm;padding:2.1mm 2.4mm}
      .faixa-titulo svg{flex:0 0 auto;color:#fff}
      .faixa-titulo strong{font-size:12.5pt;font-weight:900;letter-spacing:.2px;text-transform:uppercase}
      .cabecalho{display:grid;grid-template-columns:28mm 1fr;gap:2.2mm;margin-top:2.4mm;align-items:stretch}
      .mesa{border:.65mm solid #000;border-radius:2.2mm;text-align:center;padding:2mm 1mm;min-height:24mm;
        display:flex;flex-direction:column;justify-content:center}
      .mesa span{display:block;font-size:8pt;font-weight:800;letter-spacing:.8px;text-transform:uppercase}
      .mesa strong{display:block;margin-top:.4mm;font-size:28pt;line-height:.95;font-weight:900}
      .dados{display:flex;flex-direction:column;justify-content:center;gap:1.1mm;font-size:9.2pt;font-weight:700}
      .dado{display:flex;align-items:flex-start;gap:1.4mm;overflow-wrap:anywhere}
      .dado svg{flex:0 0 auto;margin-top:.4mm}
      .dado .rotulo{font-weight:800}
      .quando{display:flex;flex-wrap:wrap;gap:2mm 3mm}
      .coluna{display:grid;grid-template-columns:18mm 1fr;margin-top:2.6mm;background:#000;color:#fff;
        border-radius:1.2mm;padding:1.4mm 1.6mm;font-size:8.5pt;font-weight:900;letter-spacing:.4px;text-transform:uppercase}
      .item{display:grid;grid-template-columns:18mm 1fr;gap:0;border-bottom:.4mm dotted #000;padding:2.2mm 0;
        break-inside:avoid;overflow-wrap:anywhere}
      .item:last-of-type{border-bottom:.4mm dotted #000}
      .quantidade{display:flex;align-items:flex-start;justify-content:center;gap:.6mm;padding-top:.4mm;
        font-size:18pt;font-weight:900;line-height:1}
      .quantidade span{font-size:12pt;font-weight:800;margin-top:2mm}
      .produto{border-left:.45mm solid #000;padding-left:2.2mm}
      .produto h2{margin:0 0 1mm;font-size:12.5pt;line-height:1.05;font-weight:900;text-transform:uppercase}
      .ingredientes,.composicao-legada,.adicionais{font-size:8.8pt;line-height:1.25;margin-top:.6mm}
      .ingredientes span{font-weight:700}
      .adicionais{margin-top:1mm}
      .observacao{display:flex;align-items:flex-start;gap:1.2mm;margin-top:1.4mm;border:.5mm solid #000;
        border-radius:1.6mm;padding:1.2mm 1.4mm;font-size:8.8pt}
      .observacao svg{flex:0 0 auto;margin-top:.2mm}
      .obs-geral{margin-top:2mm;border:.5mm solid #000;border-radius:1.6mm;padding:1.4mm;font-size:9pt}
      .rodape{display:grid;grid-template-columns:1fr auto;gap:2mm;align-items:center;border-top:.7mm solid #000;
        margin-top:2.8mm;padding-top:2mm}
      .preparar{display:flex;align-items:center;gap:1.4mm;font-size:8.6pt;font-weight:900;text-transform:uppercase;
        border-right:.45mm solid #000;padding-right:2mm;margin-right:.5mm}
      .marca-rodape{font-size:8pt;font-weight:900;letter-spacing:-.2px;text-align:right;line-height:1.1}
      .marca-rodape small{display:block;font-size:5.5pt;font-weight:700;letter-spacing:.3px}
      @media print{html,body{width:${larguraCss};height:auto}.comanda{padding-bottom:1mm}}
    </style></head>
    <body><main class="comanda">
      <header class="topo">
        <div class="marca">${escapar(estabelecimento)}</div>
        <div class="faixa-titulo">${icone('chef')}<strong>${escapar(tituloSetor)}</strong></div>
      </header>
      <section class="cabecalho">
        <div class="mesa"><span>Mesa</span><strong>${escapar(snapshot.mesa_numero)}</strong></div>
        <div class="dados">
          <div class="dado">${icone('hash')}<span><span class="rotulo">Comanda:</span> ${escapar(comandasSetor.join(', '))}</span></div>
          <div class="dado">${icone('doc')}<span><span class="rotulo">Pedido:</span> ${escapar(snapshot.pedido_codigo || snapshot.pedido_id)}</span></div>
          <div class="dado">${icone('camadas')}<span><span class="rotulo">Rodada:</span> ${escapar(snapshot.numero_rodada)}</span></div>
          <div class="dado">${icone('pessoa')}<span><span class="rotulo">Garçom:</span> ${escapar(snapshot.garcom)}</span></div>
          <div class="dado quando">
            <span class="dado">${icone('calendario')}<span>${escapar(quando.data)}</span></span>
            <span class="dado">${icone('relogio')}<span>${escapar(quando.hora)}</span></span>
          </div>
        </div>
      </section>
      <div class="coluna"><span>Qtde</span><span>Produto</span></div>
      ${itensHtml}
      ${snapshot.observacao_geral ? `<div class="obs-geral"><strong>Observação geral:</strong> ${escapar(snapshot.observacao_geral)}</div>` : ''}
      <footer class="rodape">
        <div class="preparar">${icone('cloche')}<span>Preparar com atenção</span></div>
        <div class="marca-rodape">CDS Sistemas®<small>PLATAFORMA INTELIGENTE DE GESTÃO</small></div>
      </footer>
    </main></body></html>`;
}

function htmlComandas(snapshot, opcoes = {}) {
  return setoresDaComanda(snapshot).map((setor) => ({
    setor,
    html: htmlComanda(snapshot, { ...opcoes, setor })
  }));
}

module.exports = { htmlComanda, htmlComandas, setoresDaComanda, setorDoItem, formatarDataHoraLocal };

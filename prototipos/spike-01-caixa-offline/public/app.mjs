// Interface do caixa (spike). Objetivo: validar leitor HID + venda offline + sincronização, não a UX final.
import { uuidv7 } from './lib/ids.mjs';
import { lerEtiquetaBalanca, montarEtiquetaBalanca } from './lib/balanca.mjs';
import { criarOutbox, criarTransporteHttp, esperaExponencial, ESTADO } from './lib/outbox.mjs';
import { abrirBanco, aplicarMudancas, gravarMeta, lerMeta, produtoPorCodigo, storageIndexedDb, todos } from './lib/db.mjs';

const $ = (id) => document.getElementById(id);
const transporte = criarTransporteHttp('');
const estado = { db: null, outbox: null, venda: [], online: false, falhas: 0, timer: null };

const dinheiro = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const quantidade = (mil, unidade) => (unidade === 'kg'
  ? `${(mil / 1000).toLocaleString('pt-BR', { minimumFractionDigits: 3 })} kg`
  : `${mil / 1000} un`);
// Regra de arredondamento ainda pendente (RN-VEN-05): aqui, arredondamento comum ao centavo.
const subtotal = (mil, precoCentavos) => Math.round((mil * precoCentavos) / 1000);
const normalizar = (s) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

function log(msg) {
  const li = document.createElement('li');
  li.textContent = `${new Date().toLocaleTimeString('pt-BR')} — ${msg}`;
  $('log').prepend(li);
}

function aviso(msg, erro = false) {
  $('aviso').textContent = msg;
  $('aviso').className = erro ? 'aviso erro' : 'aviso';
}

function configBalanca() {
  return { prefixo: '2', digitosProduto: Number($('b-produto').value), digitosValor: 5, tipoValor: $('b-tipo').value };
}

// ---------- Leitor de código de barras ----------
const leitura = { tempos: [], timerSemEnter: null };

$('codigo').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    concluirLeitura(true);
  } else if (e.key.length === 1) {
    leitura.tempos.push(performance.now());
  }
});

$('codigo').addEventListener('input', () => {
  if (!$('sem-enter').checked) return;
  clearTimeout(leitura.timerSemEnter);
  leitura.timerSemEnter = setTimeout(() => {
    const valor = $('codigo').value.trim();
    if (/^\d{8,14}$/.test(valor) && mediaIntervalo() < 50) concluirLeitura(false);
  }, 120);
});

function mediaIntervalo() {
  const t = leitura.tempos;
  if (t.length < 2) return Infinity;
  return (t.at(-1) - t[0]) / (t.length - 1);
}

function concluirLeitura(viaEnter) {
  const texto = $('codigo').value.trim();
  const media = mediaIntervalo();
  $('d-codigo').textContent = texto || '(vazio)';
  $('d-chars').textContent = texto.length;
  $('d-intervalo').textContent = Number.isFinite(media) ? `${media.toFixed(1)} ms` : '—';
  $('d-enter').textContent = viaEnter ? 'sim' : 'não (pausa)';
  $('d-tipo').textContent = Number.isFinite(media) && media < 50 ? 'provável leitor' : 'provável digitação';
  $('codigo').value = '';
  leitura.tempos = [];
  if (texto) adicionarPorTexto(texto).catch((e) => aviso(e.message, true));
}

async function adicionarPorTexto(texto) {
  let produto;
  let quantidadeMil = 1000;
  let origem = 'LEITOR';
  let subtotalFixo = null;

  if (/^\d+$/.test(texto)) {
    const etiqueta = lerEtiquetaBalanca(texto, configBalanca());
    if (etiqueta) {
      produto = await produtoPorCodigo(estado.db, `balanca:${etiqueta.codigoProduto}`);
      origem = 'ETIQUETA_BALANCA';
      if (produto && etiqueta.quantidadeMil !== undefined) quantidadeMil = etiqueta.quantidadeMil;
      if (produto && etiqueta.precoTotalCentavos !== undefined) {
        subtotalFixo = etiqueta.precoTotalCentavos;
        quantidadeMil = Math.round((etiqueta.precoTotalCentavos * 1000) / produto.preco_centavos);
      }
    } else {
      produto = await produtoPorCodigo(estado.db, texto);
    }
  } else {
    const alvo = normalizar(texto);
    produto = (await todos(estado.db, 'produtos')).find((p) => normalizar(p.nome).includes(alvo));
    origem = 'BUSCA';
  }

  if (!produto) return aviso(`Código não cadastrado: ${texto}`, true);

  if (produto.unidade === 'kg' && origem !== 'ETIQUETA_BALANCA') {
    const resposta = prompt(`Peso de ${produto.nome} em kg`, '1,000');
    const kg = Number(String(resposta ?? '').replace(',', '.'));
    if (!(kg > 0)) return aviso('Peso inválido — item não adicionado', true);
    quantidadeMil = Math.round(kg * 1000);
  }

  const existente = origem !== 'ETIQUETA_BALANCA' && produto.unidade === 'un'
    && estado.venda.find((i) => i.produto.id === produto.id && i.origem !== 'ETIQUETA_BALANCA');
  if (existente) {
    existente.quantidadeMil += quantidadeMil;
    existente.subtotal = subtotal(existente.quantidadeMil, produto.preco_centavos);
  } else {
    estado.venda.push({
      produto, quantidadeMil, origem, codigo: texto,
      subtotal: subtotalFixo ?? subtotal(quantidadeMil, produto.preco_centavos),
    });
  }
  aviso(`${produto.nome} adicionado`);
  renderizarVenda();
}

// ---------- Venda ----------
function renderizarVenda() {
  $('itens').replaceChildren(...estado.venda.map((item, i) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${item.produto.nome}</td><td>${quantidade(item.quantidadeMil, item.produto.unidade)}</td>`
      + `<td>${dinheiro(item.produto.preco_centavos)}/${item.produto.unidade}</td><td>${dinheiro(item.subtotal)}</td>`
      + `<td><button type="button" data-remover="${i}">✕</button></td>`;
    return tr;
  }));
  $('total').textContent = dinheiro(estado.venda.reduce((s, i) => s + i.subtotal, 0));
}

$('itens').addEventListener('click', (e) => {
  const i = e.target.dataset.remover;
  if (i !== undefined) { estado.venda.splice(Number(i), 1); renderizarVenda(); }
});

$('cancelar').addEventListener('click', () => { estado.venda = []; renderizarVenda(); aviso('Venda cancelada (não afeta estoque)'); });
$('finalizar').addEventListener('click', finalizar);
document.addEventListener('keydown', (e) => { if (e.key === 'F2') { e.preventDefault(); finalizar(); } });

async function finalizar() {
  if (estado.venda.length === 0) return aviso('Nenhum item na venda', true);
  const forma = $('forma').value;
  const itens = estado.venda.map((i) => ({
    produto_id: i.produto.id, nome_snapshot: i.produto.nome, unidade_snapshot: i.produto.unidade,
    quantidade_mil: i.quantidadeMil, preco_unitario_centavos: i.produto.preco_centavos,
    subtotal_centavos: i.subtotal, origem_leitura: i.origem, codigo_lido: i.codigo,
  }));
  const total = itens.reduce((s, i) => s + i.subtotal_centavos, 0);
  // Fiado sem cliente: o spike não tem cadastro de clientes (RN-FIA-01 exige cliente no sistema real).
  const op = await estado.outbox.registrar('VENDA_CONCLUIDA', { venda_id: uuidv7(), forma_pagamento: forma, total_centavos: total, itens });
  log(`Venda #${op.sequencia} gravada localmente (${dinheiro(total)}, ${forma})`);
  estado.venda = [];
  renderizarVenda();
  aviso('Venda finalizada');
  await renderizarEstoque();
  agendarSync(0);
}

// ---------- Estoque exibido = saldo do servidor − operações locais ainda não confirmadas ----------
async function renderizarEstoque() {
  const [produtos, saldos, ops] = await Promise.all([todos(estado.db, 'produtos'), todos(estado.db, 'saldos'), todos(estado.db, 'outbox')]);
  const pendente = new Map();
  for (const op of ops.filter((o) => o.estado !== ESTADO.CONFIRMADA)) {
    for (const item of op.payload.itens ?? []) pendente.set(item.produto_id, (pendente.get(item.produto_id) ?? 0) + item.quantidade_mil);
  }
  const saldoServidor = new Map(saldos.map((s) => [s.produto_id, s.quantidade_mil]));
  $('estoque').replaceChildren(...produtos.map((p) => {
    const exibido = (saldoServidor.get(p.id) ?? 0) - (pendente.get(p.id) ?? 0);
    const tr = document.createElement('tr');
    const codigos = [...p.codigos, p.codigo_balanca ? `balança ${p.codigo_balanca}` : null].filter(Boolean).join(', ');
    tr.innerHTML = `<td>${p.nome}</td><td>${p.unidade}</td><td>${dinheiro(p.preco_centavos)}</td>`
      + `<td class="${exibido < 0 ? 'negativo' : ''}">${quantidade(exibido, p.unidade)}</td><td><code>${codigos}</code></td>`;
    return tr;
  }));
  $('sim-produto').replaceChildren(...produtos.map((p) => new Option(p.nome, p.id)));
  const banana = produtos.find((p) => p.codigo_balanca);
  const exemplos = produtos.flatMap((p) => p.codigos);
  if (banana) exemplos.push(montarEtiquetaBalanca(banana.codigo_balanca, 1350, { ...configBalanca(), tipoValor: 'peso' }));
  $('exemplos').textContent = exemplos.join('  ·  ') + '  ·  abacaxi (busca por nome)';
}

// ---------- Sincronização ----------
function agendarSync(ms) {
  clearTimeout(estado.timer);
  estado.timer = setTimeout(() => {
    const ciclo = () => sincronizar();
    // Web Locks: evita duas abas sincronizando ao mesmo tempo.
    (navigator.locks ? navigator.locks.request('sync-caixa', ciclo) : ciclo());
  }, ms);
}

async function sincronizar() {
  try {
    const resumo = await estado.outbox.sincronizar();
    if (resumo.enviadas) log(`Push: ${resumo.confirmadas} confirmada(s), ${resumo.erros} erro(s)`);
    for (const c of resumo.conflitos) log(`⚠ Conflito ${c.tipo}: ${c.descricao}`);
    let cursor = (await lerMeta(estado.db, 'cursor')) ?? 0;
    for (;;) {
      const r = await transporte.pull(cursor);
      if (r.mudancas.length) await aplicarMudancas(estado.db, r.mudancas, r.cursor);
      for (const m of r.mudancas.filter((x) => x.tipo === 'PEDIDO')) log(`🛒 Pedido online ${m.dados.id} recebido`);
      cursor = r.cursor;
      if (!r.ha_mais) break;
    }
    estado.online = true;
    estado.falhas = 0;
  } catch (e) {
    if (estado.online || estado.falhas === 0) log(`Sem conexão com o servidor: ${e.message}`);
    estado.online = false;
    estado.falhas++;
  } finally {
    await renderizarStatus();
    await renderizarEstoque();
    agendarSync(estado.online ? 15000 : esperaExponencial(estado.falhas - 1));
  }
}

async function renderizarStatus() {
  const c = await estado.outbox.contar();
  $('conexao').textContent = estado.online ? '🟢 Online' : '🟠 Offline';
  $('conexao').className = `selo ${estado.online ? 'ok' : 'alerta'}`;
  const pend = c.PENDENTE + c.ENVIANDO;
  $('pendencias').textContent = `${pend} pendente(s) · ${c.ERRO} erro(s) · ${c.CONFIRMADA} confirmada(s)`;
  $('pendencias').className = `selo ${c.ERRO ? 'erro' : pend ? 'alerta' : 'ok'}`;
  try {
    const r = await fetch('/api/_sim/estado');
    $('estado-servidor').textContent = JSON.stringify(await r.json(), null, 2);
  } catch {
    $('estado-servidor').textContent = '(servidor inacessível)';
  }
}

// ---------- Simulação e emergência ----------
document.querySelectorAll('[data-modo]').forEach((b) => b.addEventListener('click', async () => {
  await fetch('/api/_sim/rede', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ modo: b.dataset.modo }) });
  log(`Simulação: rede em modo "${b.dataset.modo}"`);
  agendarSync(0);
}));

$('sim-pedido').addEventListener('click', async () => {
  const quantidade_mil = Math.round(Number($('sim-qtd').value) * 1000);
  const r = await fetch('/api/_sim/pedido-online', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ produto_id: $('sim-produto').value, quantidade_mil }),
  });
  const corpo = await r.json();
  log(r.ok ? `Site vendeu (pedido ${corpo.id})` : `Site recusou: ${corpo.erro}`);
  agendarSync(0);
});

$('exportar').addEventListener('click', async () => {
  const pend = (await todos(estado.db, 'outbox')).filter((o) => o.estado !== ESTADO.CONFIRMADA);
  const url = URL.createObjectURL(new Blob([JSON.stringify(pend, null, 2)], { type: 'application/json' }));
  Object.assign(document.createElement('a'), { href: url, download: `pendencias-${Date.now()}.json` }).click();
  URL.revokeObjectURL(url);
});

// Mantém o foco no campo de leitura (o leitor "digita" onde o foco estiver).
document.addEventListener('click', (e) => {
  if (!e.target.closest('input, select, textarea')) $('codigo').focus();
});

window.addEventListener('online', () => agendarSync(0));

// ---------- Início ----------
async function iniciar() {
  estado.db = await abrirBanco();
  let dispositivoId = await lerMeta(estado.db, 'dispositivo_id');
  if (!dispositivoId) {
    dispositivoId = uuidv7();
    await gravarMeta(estado.db, 'dispositivo_id', dispositivoId);
  }
  estado.outbox = criarOutbox({ storage: storageIndexedDb(estado.db), transporte, dispositivoId });

  if (navigator.storage?.persist) {
    const persistente = await navigator.storage.persist();
    const { usage = 0, quota = 0 } = (await navigator.storage.estimate?.()) ?? {};
    $('armazenamento').textContent = `${persistente ? '🔒 persistente' : '⚠ não persistente'} · ${(usage / 1024).toFixed(0)} KB de ${(quota / 1048576).toFixed(0)} MB`;
    $('armazenamento').className = `selo ${persistente ? 'ok' : 'alerta'}`;
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch((e) => log(`SW: ${e.message}`));

  log(`Dispositivo ${dispositivoId.slice(0, 8)}… iniciado`);
  await renderizarEstoque();
  await renderizarStatus();
  agendarSync(0);
}

iniciar().catch((e) => aviso(`Falha ao iniciar: ${e.message}`, true));

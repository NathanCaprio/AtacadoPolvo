/* =========================================================================
   Vendas por vendedor — página para o gestor ver quanto cada vendedor
   vendeu (este mês, último dia, semana passada, mês passado e mês a mês).

   Lê do Empresarius (só login e GET, como sempre):
       GET PedidosVendas/List?emissaoInicio=..&emissaoFim=..   12 meses

   Conta pedidos de venda não cancelados, pela data de emissão. Fora:
   transferência entre lojas e o CNPJ do Polvo. Pedido sem vendedor no ERP
   aparece numa linha própria ("Sem vendedor"), para a equipe corrigir.

   Saída:
   - vendas-vendedores.html em VENDAS_PASTA (padrão dados/vendas/), aberto,
     para ver neste PC;
   - a mesma página CIFRADA no GitHub Pages (pasta vendas/ do repositório da
     lista de licitações), como a de clientes parados: o link com a chave
     (VENDAS_LINK + VENDAS_CHAVE) é sempre o mesmo, a página é que muda;
   - WhatsApp só na segunda (resumo da semana passada + link), ou com --aviso.

       npm run vendas                  atualiza a página (e avisa se for segunda)
       npm run vendas -- --aviso       manda o resumo hoje
       npm run vendas -- --sem-aviso   só grava o HTML local (não publica)

   .env:
       VENDAS_LINK=https://<usuario>.github.io/licitacoes/vendas/
       VENDAS_CHAVE=<32 bytes em base64url>   gerar com
           node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
       VENDAS_PAGINA_REPO (padrão: LICITACOES_PAGINA_REPO)

   Agendador: tarefa "Atacado Polvo - Vendas", seg a sáb 7h45.
   ========================================================================= */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const erp = require('./erp');
const { mandarWhats } = require('./licitacoes');
const { publicarCifrada } = require('./pagina-cifrada');

const RAIZ = path.join(__dirname, '..');
const PASTA = () => process.env.VENDAS_PASTA || path.join(RAIZ, 'dados', 'vendas');
const CNPJ_POLVO = '37418777';           // raiz do CNPJ: as duas lojas
const LIMITE_WHATS = 700;                // mensagem maior chega cortada (~740)
const SEM_VENDEDOR = 'Sem vendedor';
const TOP_CLIENTES = 15;

const DIA = 864e5;
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const soDigitos = s => String(s || '').replace(/\D/g, '');
const diaDe = iso => String(iso || '').slice(0, 10);
const somaDias = (d, n) => new Date(Date.parse(d) + n * DIA).toISOString().slice(0, 10);
const diaSemana = d => new Date(Date.parse(d)).getUTCDay();
const inicioMes = d => d.slice(0, 8) + '01';
const fimMes = d => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7), 0)).toISOString().slice(0, 10);
const mesAnterior = d => somaDias(inicioMes(d), -1).slice(0, 8) + '01';
const nomeMes = d => `${MESES[+d.slice(5, 7) - 1]}/${d.slice(2, 4)}`;
const dataCurta = d => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const dataBr = d => `${dataCurta(d)}/${d.slice(0, 4)}`;
const reais = v => 'R$ ' + Math.round(v).toLocaleString('pt-BR');
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const hojeBrasilia = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

/* ---- Nomes ------------------------------------------------------------------- */

const PARTICULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);

// 'RAFAEL GALANTE CORREA' -> 'Rafael Galante Correa'; vazio -> 'Sem vendedor'.
function nomeVendedor(bruto) {
  const s = String(bruto || '').trim().replace(/\s+/g, ' ');
  if (!s) return SEM_VENDEDOR;
  return s.toLowerCase().split(' ')
    .map((p, i) => i && PARTICULAS.has(p) ? p : p.charAt(0).toUpperCase() + p.slice(1)).join(' ');
}

// Para o WhatsApp: primeiro nome + o seguinte que não for "de/da...".
function nomeCurto(nome) {
  if (nome === SEM_VENDEDOR) return nome;
  const [primeiro, ...resto] = nome.split(' ');
  const seguinte = resto.find(p => !PARTICULAS.has(p));
  return seguinte ? `${primeiro} ${seguinte}` : primeiro;
}

const nomeCliente = p => String(p.pessoasNomeFantasia || p.pessoasRazaoSocial || 'Cliente sem nome').trim();

/* ---- Contas ------------------------------------------------------------------ */

const validos = pedidos => pedidos.filter(p => p && diaDe(p.dataEmissao)
  && p.cancelado !== 'S' && !/CANCELADO/i.test(p.statusDescricao || '')
  && !/TRANSF/i.test(p.naturezasNotasFiscaisDescricao || '')
  && !soDigitos(p.pessoasCNPJ).startsWith(CNPJ_POLVO));

// Quem vendeu quanto entre de e ate (inclusive). "Sem vendedor" sempre por último.
// primeira: cliente -> dia da primeira compra registrada (para contar clientes novos).
function ranking(lista, de, ate, primeira = new Map()) {
  const mapa = new Map();
  const geral = { porCliente: new Map(), porDia: new Map(), pagamentos: new Map(), novos: new Set() };
  let total = 0, pedidos = 0, comissao = 0;
  const somar = (m, k, valor, extra = {}) => {
    const x = m.get(k) || { ...extra, total: 0, pedidos: 0 };
    x.total += valor; x.pedidos++; m.set(k, x); return x;
  };
  for (const p of lista) {
    const dia = diaDe(p.dataEmissao);
    if (dia < de || dia > ate) continue;
    const valor = Number(p.valorTotal) || 0;
    const nome = nomeVendedor(p.vendedoresRazaoSocial);
    const chave = p.pessoasId || nomeCliente(p);
    const pagamento = String(p.condicoesPagamentosDescricao || '').trim() || 'Não informado';
    const novo = (primeira.get(chave) || dia) >= de;
    if (!mapa.has(nome)) mapa.set(nome, { nome, total: 0, pedidos: 0, comissao: 0, maior: 0, porCliente: new Map(),
      dias: new Set(), novos: new Set(), pagamentos: new Map(), lista: [] });
    const v = mapa.get(nome);
    v.total += valor; v.pedidos++; v.comissao += Number(p.valorComissao) || 0; v.maior = Math.max(v.maior, valor);
    v.dias.add(dia);
    if (novo) { v.novos.add(chave); geral.novos.add(chave); }
    somar(v.porCliente, chave, valor, { nome: nomeCliente(p) });
    somar(v.pagamentos, pagamento, valor, { nome: pagamento });
    v.lista.push({ numero: p.pedido, dia, cliente: nomeCliente(p), valor, pagamento, status: String(p.statusDescricao || '').trim() });
    const c = somar(geral.porCliente, chave, valor, { nome: nomeCliente(p), vendedores: new Set() });
    c.vendedores.add(nome);
    somar(geral.porDia, dia, valor);
    somar(geral.pagamentos, pagamento, valor, { nome: pagamento });
    total += valor; pedidos++; comissao += Number(p.valorComissao) || 0;
  }
  const ordem = m => [...m.values()].sort((a, b) => b.total - a.total);
  const linhas = [...mapa.values()].map(v => ({
    nome: v.nome, total: v.total, pedidos: v.pedidos, clientes: v.porCliente.size, novos: v.novos.size,
    ticket: v.total / v.pedidos, parte: total ? v.total / total : 0, semVendedor: v.nome === SEM_VENDEDOR,
    comissao: v.comissao, maior: v.maior, dias: v.dias.size,
    porCliente: ordem(v.porCliente), pagamentos: ordem(v.pagamentos),
    lista: v.lista.sort((a, b) => b.dia.localeCompare(a.dia) || (b.numero || 0) - (a.numero || 0))
  })).sort((a, b) => a.semVendedor - b.semVendedor || b.total - a.total);
  return {
    de, ate, total, pedidos, comissao, clientes: geral.porCliente.size, novos: geral.novos.size,
    dias: geral.porDia.size, porDia: geral.porDia, pagamentos: ordem(geral.pagamentos),
    porCliente: ordem(geral.porCliente).map(c => ({ ...c, vendedores: [...c.vendedores] })), linhas
  };
}

function analisar({ pedidos, hoje }) {
  const lista = validos(pedidos);
  const dias = lista.map(p => diaDe(p.dataEmissao)).sort();
  const inicioDados = dias[0] || hoje;
  const primeira = new Map();
  for (const p of lista) {
    const chave = p.pessoasId || nomeCliente(p), dia = diaDe(p.dataEmissao);
    if (!primeira.has(chave) || dia < primeira.get(chave)) primeira.set(chave, dia);
  }
  const rk = (de, ate) => ranking(lista, de, ate, primeira);

  // Este mês x mesmo pedaço do mês passado (dia 1 até o mesmo dia).
  const mesAnt = mesAnterior(hoje);
  const mesmoDiaAnt = [mesAnt.slice(0, 8) + hoje.slice(8, 10), fimMes(mesAnt)].sort()[0];
  // Último dia com venda antes de hoje (segunda pega a sexta/sábado).
  const ultimoDia = dias.filter(d => d < hoje).pop();
  const segunda = somaDias(hoje, -((diaSemana(hoje) + 6) % 7));
  const mesRetrasado = mesAnterior(mesAnt);

  const abas = [
    { id: 'mes', titulo: 'Este mês', faixa: `${dataCurta(inicioMes(hoje))} a ${dataCurta(hoje)}`,
      atual: rk(inicioMes(hoje), hoje),
      antes: rk(mesAnt, mesmoDiaAnt), rotuloAntes: `mesmo período de ${nomeMes(mesAnt)}` },
    ultimoDia && { id: 'dia', titulo: 'Último dia', faixa: `${SEMANA[diaSemana(ultimoDia)]} ${dataCurta(ultimoDia)}`,
      atual: rk(ultimoDia, ultimoDia) },
    { id: 'semana', titulo: 'Semana passada', faixa: `${dataCurta(somaDias(segunda, -7))} a ${dataCurta(somaDias(segunda, -1))}`,
      atual: rk(somaDias(segunda, -7), somaDias(segunda, -1)),
      antes: rk(somaDias(segunda, -14), somaDias(segunda, -8)), rotuloAntes: 'semana anterior' },
    { id: 'mespassado', titulo: 'Mês passado', faixa: nomeMes(mesAnt),
      atual: rk(mesAnt, fimMes(mesAnt)),
      antes: rk(mesRetrasado, fimMes(mesRetrasado)), rotuloAntes: nomeMes(mesRetrasado) }
  ].filter(Boolean);

  // Mês a mês (até 12 meses), vendedores na ordem do total do período.
  const meses = [];
  for (let m = inicioMes(hoje); meses.length < 12 && m >= inicioMes(inicioDados); m = mesAnterior(m)) meses.unshift(m);
  const geral = rk(meses[0], hoje);
  const mesAMes = {
    meses,
    linhas: geral.linhas.map(l => ({ nome: l.nome, semVendedor: l.semVendedor, total: l.total, porMes: meses.map(() => 0), pedidosMes: meses.map(() => 0) })),
    totais: meses.map(() => 0),
    pedidosTotais: meses.map(() => 0),
    pedidos: geral.pedidos,
    total: geral.total
  };
  const indice = new Map(mesAMes.linhas.map((l, i) => [l.nome, i]));
  for (const p of lista) {
    const i = meses.indexOf(inicioMes(diaDe(p.dataEmissao)));
    if (i < 0) continue;
    const valor = Number(p.valorTotal) || 0;
    const l = mesAMes.linhas[indice.get(nomeVendedor(p.vendedoresRazaoSocial))];
    l.porMes[i] += valor; l.pedidosMes[i]++;
    mesAMes.totais[i] += valor; mesAMes.pedidosTotais[i]++;
  }

  return { hoje, inicioDados, abas, mesAMes };
}

/* ---- WhatsApp ---------------------------------------------------------------- */

function resumo(r) {
  const semana = r.abas.find(a => a.id === 'semana');
  const mes = r.abas.find(a => a.id === 'mes');
  const cab = `*Vendas por vendedor:* semana ${semana.faixa}, ${reais(semana.atual.total)} em ${semana.atual.pedidos} pedidos.`;
  const fimMes = ` Mês até agora: ${reais(mes.atual.total)}.`;
  const fim = r.link ? ` Página completa: ${r.link}` : '';
  let texto = cab;
  for (const [i, l] of semana.atual.linhas.entries()) {
    const linha = l.semVendedor
      ? ` ${SEM_VENDEDOR}: ${reais(l.total)} (${l.pedidos})`
      : ` ${i + 1}) ${nomeCurto(l.nome)} ${reais(l.total)} (${l.pedidos})`;
    if ((texto + linha + fimMes + fim).length > LIMITE_WHATS) break;
    texto += linha;
  }
  if (!semana.atual.pedidos) texto = `*Vendas por vendedor:* nenhum pedido na semana ${semana.faixa}.`;
  return texto + fimMes + fim;
}

/* ---- Página ------------------------------------------------------------------ */

function variacao(atual, antes) {
  if (!antes) return atual ? '<span class="up">novo</span>' : '';
  const v = Math.round((atual / antes - 1) * 100);
  return `<span class="${v >= 0 ? 'up' : 'down'}">${v >= 0 ? '+' : '−'}${Math.abs(v)}%</span>`;
}

const pct = (v, max) => max > 0 ? Math.round(Math.min(1, Math.max(0, v / max)) * 100) : 0;
const qtd = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

// Barras verticais só com CSS (a página não roda script); o title mostra o
// valor ao passar o mouse ou segurar o dedo. Rótulo só no maior.
function grafico(titulo, pontos) {
  const maior = Math.max(...pontos.map(p => p.valor), 0);
  if (!maior || pontos.length < 2) return '';
  const topo = pontos.reduce((a, b) => b.valor > a.valor ? b : a);
  return `<figure class="graf"><figcaption><b>${titulo}</b> <small>maior: ${esc(topo.dica)}</small></figcaption>
<div class="barras">${pontos.map(p => `<span class="col" title="${esc(p.dica)}"><i class="h${pct(p.valor, maior)}"></i></span>`).join('')}</div>
<div class="eixo">${pontos.map(p => `<span>${p.eixo}</span>`).join('')}</div></figure>`;
}

function graficoDias(rk) {
  if (rk.de === rk.ate) return '';
  const curto = dias(rk.de, rk.ate) <= 7;
  const pontos = [];
  for (let d = rk.de; d <= rk.ate; d = somaDias(d, 1)) {
    const x = rk.porDia.get(d) || { total: 0, pedidos: 0 };
    const dd = +d.slice(8, 10);
    pontos.push({ valor: x.total, dica: `${SEMANA[diaSemana(d)]} ${dataCurta(d)}: ${reais(x.total)} (${qtd(x.pedidos, 'pedido', 'pedidos')})`,
      eixo: curto ? `${SEMANA[diaSemana(d)]}<br>${dd}` : (dd === 1 || dd % 5 === 0 ? dd : '') });
  }
  return grafico('Vendas por dia', pontos);
}
const dias = (de, ate) => Math.round((Date.parse(ate) - Date.parse(de)) / DIA) + 1;

// Lista de barras horizontais com nome e valor (formas de pagamento, clientes).
function barrasH(itens, extra = () => '') {
  const maior = itens[0]?.total || 0;
  return itens.map(i => `<div class="hb"><div class="topo"><span>${esc(i.nome)}${extra(i)}</span><span class="valor">${reais(i.total)} <small>(${i.pedidos})</small></span></div>
<div class="barra fina"><i class="w${pct(i.total, maior)}"></i></div></div>`).join('\n');
}

function indicadores(aba) {
  const { atual: a, antes } = aba;
  const caixa = (rotulo, valor, sub = '') => `<div class="kpi"><small>${rotulo}</small><b>${valor}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
  const ant = antes && antes.pedidos ? antes : null;
  return `<div class="kpis">
${caixa('Vendido', reais(a.total), antes ? `${aba.rotuloAntes}: ${reais(antes.total)} ${variacao(a.total, antes.total)}` : '')}
${caixa('Pedidos', a.pedidos, ant ? `antes: ${ant.pedidos} ${variacao(a.pedidos, ant.pedidos)}` : '')}
${caixa('Ticket médio', reais(a.total / a.pedidos), ant ? `antes: ${reais(ant.total / ant.pedidos)}` : '')}
${caixa('Clientes', a.clientes, a.novos ? `${qtd(a.novos, 'novo', 'novos')} (1ª compra)` : 'nenhum novo')}
${a.dias > 1 ? caixa('Dias com venda', a.dias, `média ${reais(a.total / a.dias)} por dia`) : ''}
${a.comissao ? caixa('Comissão', reais(a.comissao)) : ''}
</div>`;
}

function cartaoVendedor(l, aba, pos, maior, doAntes) {
  const { antes } = aba;
  const clientes = l.porCliente.slice(0, TOP_CLIENTES).map(c =>
    `<li><span>${esc(c.nome)}</span><b>${reais(c.total)}</b>${c.pedidos > 1 ? ` <small>(${c.pedidos})</small>` : ''}</li>`).join('');
  const mais = l.porCliente.length > TOP_CLIENTES ? `<li class="mais">e mais ${l.porCliente.length - TOP_CLIENTES} cliente(s)</li>` : '';
  const pedidos = l.lista.slice(0, 100).map(p => `<tr><td>${p.numero ?? ''}</td><td>${dataCurta(p.dia)}</td><td class="cli">${esc(p.cliente)}</td>
<td>${reais(p.valor)}${!p.status || /^FINALIZADO$/i.test(p.status) ? '' : ` <span class="tag">${esc(p.status.toLowerCase())}</span>`}</td><td class="pg">${esc(p.pagamento)}</td></tr>`).join('');
  const antesV = doAntes.get(l.nome) || 0;
  const comp = antes ? `<small class="comp">${aba.rotuloAntes}: ${reais(antesV)} ${variacao(l.total, antesV)}</small>` : '';
  const extras = l.pedidos ? [
    l.comissao ? `comissão ${reais(l.comissao)}` : '',
    `maior pedido ${reais(l.maior)}`,
    l.novos ? qtd(l.novos, 'cliente novo', 'clientes novos') : '',
    aba.atual.de !== aba.atual.ate ? `vendeu em ${qtd(l.dias, 'dia', 'dias')}` : ''
  ].filter(Boolean).join(' · ') : '';
  return `<div class="v${l.semVendedor ? ' sem' : ''}">
  <div class="topo"><span class="nome">${l.semVendedor ? '' : `${pos}. `}${esc(l.nome)}</span><span class="valor">${reais(l.total)}</span></div>
  <div class="barra"><i class="w${pct(l.total, maior)}"></i></div>
  <small>${qtd(l.pedidos, 'pedido', 'pedidos')} · ticket médio ${reais(l.ticket)} · ${qtd(l.clientes, 'cliente', 'clientes')} · ${Math.round(l.parte * 100)}% do total</small>
  ${extras ? `<small>${extras}</small>` : ''}
  ${comp}
  ${l.semVendedor ? '<small class="aviso">Pedidos lançados no ERP sem vendedor: vale corrigir para a venda contar para alguém.</small>' : ''}
  ${l.pedidos ? `<details><summary>Clientes (${l.clientes})</summary><ol>${clientes}${mais}</ol></details>
  <details><summary>Pedidos (${l.pedidos})</summary><div class="rolar"><table class="ped">
<thead><tr><th>Nº</th><th>Data</th><th>Cliente</th><th>Valor</th><th>Pagamento</th></tr></thead><tbody>${pedidos}</tbody></table></div>
${l.lista.length > 100 ? `<p class="mais">Mostrando os 100 mais recentes.</p>` : ''}</details>
  <details><summary>Formas de pagamento</summary>${barrasH(l.pagamentos)}</details>` : ''}
</div>`;
}

function painelPeriodo(aba) {
  const { atual, antes } = aba;
  if (!atual.pedidos) return '<p class="vazio">Nenhum pedido neste período.</p>';
  const doAntes = new Map((antes?.linhas || []).map(l => [l.nome, l.total]));
  // Quem vendeu no período de comparação e agora não: aparece com R$ 0.
  const zerados = (antes?.linhas || []).filter(l => !l.semVendedor && !atual.linhas.some(a => a.nome === l.nome))
    .map(l => ({ nome: l.nome, total: 0, pedidos: 0, clientes: 0, ticket: 0, parte: 0, semVendedor: false, porCliente: [], lista: [], pagamentos: [] }));
  const linhas = [...atual.linhas.filter(l => !l.semVendedor), ...zerados, ...atual.linhas.filter(l => l.semVendedor)];
  const maior = Math.max(...atual.linhas.filter(l => !l.semVendedor).map(l => l.total), 0) || atual.linhas[0].total;
  let pos = 0;
  const topClientes = atual.porCliente.slice(0, 10);
  return `${indicadores(aba)}
${graficoDias(atual)}
<h2>Vendedores</h2>
${linhas.map(l => cartaoVendedor(l, aba, l.semVendedor ? 0 : ++pos, maior, doAntes)).join('\n')}
<h2>Maiores clientes</h2>
<div class="bloco">${barrasH(topClientes, c => ` <small class="quem">${esc(c.vendedores.map(nomeCurto).join(', '))}</small>`)}</div>
<h2>Formas de pagamento</h2>
<div class="bloco">${barrasH(atual.pagamentos)}</div>`;
}

function painelMeses(m) {
  const cel = v => v ? reais(v).replace('R$ ', '') : '–';
  const tabela = (titulo, campo, totais, total, fmt) => `<h2>${titulo}</h2>
<div class="rolar"><table>
<thead><tr><th>Vendedor</th>${m.meses.map(d => `<th>${nomeMes(d)}</th>`).join('')}<th>Total</th></tr></thead>
<tbody>
${m.linhas.map(l => `<tr${l.semVendedor ? ' class="sem"' : ''}><th>${esc(l.nome)}</th>${l[campo].map(v => `<td>${fmt(v)}</td>`).join('')}<td><b>${fmt(l[campo].reduce((s, v) => s + v, 0))}</b></td></tr>`).join('\n')}
</tbody>
<tfoot><tr><th>Total</th>${totais.map(v => `<td>${fmt(v)}</td>`).join('')}<td><b>${fmt(total)}</b></td></tr></tfoot>
</table></div>`;
  const pontos = m.meses.map((d, i) => ({ valor: m.totais[i], eixo: nomeMes(d),
    dica: `${nomeMes(d)}: ${reais(m.totais[i])} (${qtd(m.pedidosTotais[i], 'pedido', 'pedidos')})` }));
  const ticket = m.meses.map((d, i) => m.pedidosTotais[i] ? reais(m.totais[i] / m.pedidosTotais[i]) : '–');
  return `${grafico('Vendas por mês', pontos)}
${tabela('Valor vendido (R$)', 'porMes', m.totais, m.total, cel)}
${tabela('Pedidos', 'pedidosMes', m.pedidosTotais, m.pedidos, v => v || '–')}
<h2>Ticket médio</h2>
<div class="rolar"><table><thead><tr>${m.meses.map(d => `<th>${nomeMes(d)}</th>`).join('')}</tr></thead>
<tbody><tr>${ticket.map(t => `<td>${t}</td>`).join('')}</tr></tbody></table></div>`;
}

/* HTML da página (é ele que vai cifrado). Sem script: a casca decifra e troca
   o documento, e script dentro dele não rodaria. As abas são só CSS (rádio). */
function htmlPagina(r, agora = new Date()) {
  const hora = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }).format(agora);
  const abas = [...r.abas.map(a => ({ id: a.id, titulo: a.titulo, faixa: a.faixa, corpo: painelPeriodo(a) })),
    { id: 'meses', titulo: 'Mês a mês', faixa: '', corpo: painelMeses(r.mesAMes) }];
  const larguras = Array.from({ length: 101 }, (_, i) => `.w${i}{width:${i}%}.h${i}{height:${i}%}`).join('');
  const mostrar = abas.map(a => `#a-${a.id}:checked~.paineis #p-${a.id}`).join(',');
  const marcar = abas.map(a => `#a-${a.id}:checked~.abas label[for="a-${a.id}"]`).join(',');
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">
<title>Vendas por vendedor ${dataCurta(r.hoje)}</title>
<style>
  body { font: 15px/1.4 'Segoe UI', Arial, sans-serif; color: #1d2433; max-width: 820px; margin: 0 auto; padding: 18px 14px; }
  h1 { font-size: 22px; margin: 0 0 2px; } .sub { color: #556; margin: 0 0 14px; font-size: 13px; }
  input[type=radio] { position: absolute; opacity: 0; pointer-events: none; }
  .abas { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
  .abas label { border: 1px solid #d5dbe5; border-radius: 999px; padding: 6px 12px; cursor: pointer; font-weight: 600; font-size: 14px; }
  .abas label small { font-weight: 400; color: #667; }
  ${marcar} { background: #1d2433; color: #fff; border-color: #1d2433; }
  ${marcar.replace(/label\[for="a-(\w+)"\]/g, 'label[for="a-$1"] small')} { color: #c9cfdb; }
  .painel { display: none; } ${mostrar} { display: block; }
  .resumo { margin: 0 0 10px; } .resumo b { font-size: 20px; }
  h2 { font-size: 16px; margin: 20px 0 6px; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; margin-bottom: 14px; }
  .kpi { border: 1px solid #d5dbe5; border-radius: 10px; padding: 8px 10px; }
  .kpi b { display: block; font-size: 19px; } .kpi small { display: block; color: #556; font-size: 12px; }
  .graf { margin: 0 0 6px; } .graf figcaption { font-size: 14px; margin-bottom: 6px; } .graf figcaption small { color: #556; }
  .barras { display: flex; align-items: flex-end; gap: 2px; height: 110px; border-bottom: 1px solid #c9cfdb; }
  .col { flex: 1; height: 100%; display: flex; align-items: flex-end; cursor: default; }
  .col i { display: block; width: 100%; background: #7b2fe3; border-radius: 4px 4px 0 0; }
  .col:hover i { background: #4f1a99; }
  .eixo { display: flex; gap: 2px; margin-top: 3px; } .eixo span { flex: 1; text-align: center; font-size: 10px; color: #667; line-height: 1.2; white-space: nowrap; }
  .bloco { border: 1px solid #d5dbe5; border-radius: 10px; padding: 6px 12px; }
  .hb { padding: 4px 0; font-size: 14px; } .hb .topo { font-weight: 400; } .hb small { color: #667; }
  .barra.fina { height: 5px; margin: 3px 0 0; }
  .quem { font-size: 12px; }
  .ped { font-size: 12px; margin-top: 4px; } .ped .cli { text-align: left; max-width: 180px; overflow: hidden; text-overflow: ellipsis; }
  .ped .pg { text-align: left; color: #556; } .ped th { text-align: left; }
  .tag { background: #fff4e5; color: #9a5b00; border-radius: 4px; padding: 0 5px; font-size: 11px; }
  p.mais { color: #667; font-size: 12px; margin: 4px 0; }
  .v { border: 1px solid #d5dbe5; border-radius: 10px; padding: 10px 12px; margin: 8px 0; }
  .v small { display: block; color: #556; font-size: 13px; }
  .topo { display: flex; justify-content: space-between; gap: 10px; font-weight: 600; }
  .valor { white-space: nowrap; }
  .barra { background: #eef0f5; border-radius: 4px; height: 8px; margin: 6px 0; overflow: hidden; }
  .barra i { display: block; height: 100%; background: #7b2fe3; border-radius: 4px; }
  .sem { background: #f6f7f9; } .sem .barra i { background: #98a2b3; } .sem .nome { font-style: italic; }
  .aviso { color: #b42318 !important; }
  .up { color: #128c4a; font-weight: 600; } .down { color: #b42318; font-weight: 600; } .comp { color: #556; }
  details { margin-top: 6px; } summary { cursor: pointer; color: #7b2fe3; font-size: 13px; font-weight: 600; }
  ol { margin: 6px 0 0; padding-left: 22px; font-size: 13px; } li span { margin-right: 6px; } li.mais { list-style: none; color: #667; }
  .vazio { color: #667; }
  .rolar { overflow-x: auto; } table { border-collapse: collapse; font-size: 13px; white-space: nowrap; }
  th, td { padding: 6px 8px; border-bottom: 1px solid #e3e7ee; text-align: right; } tbody th, tfoot th, thead th:first-child { text-align: left; }
  thead th { color: #556; font-weight: 600; } tfoot th, tfoot td { font-weight: 700; border-bottom: 0; }
  tr.sem th { font-style: italic; }
  footer { color: #667; font-size: 12px; margin-top: 18px; }
  ${larguras}
</style></head><body>
<h1>Vendas por vendedor</h1>
<p class="sub">Atualizado em ${dataBr(r.hoje)} às ${hora}.</p>
${abas.map((a, i) => `<input type="radio" name="aba" id="a-${a.id}"${i ? '' : ' checked'}>`).join('')}
<nav class="abas">${abas.map(a => `<label for="a-${a.id}">${a.titulo}${a.faixa ? ` <small>${a.faixa}</small>` : ''}</label>`).join('')}</nav>
<div class="paineis">
${abas.map(a => `<section class="painel" id="p-${a.id}">\n${a.corpo}\n</section>`).join('\n')}
</div>
<footer>Pedidos de venda do Empresarius pela data de emissão, sem os cancelados e sem transferência entre lojas.
O ERP tem vendas desde ${dataBr(r.inicioDados)}. Ticket médio = valor ÷ pedidos. Cliente novo = primeira compra
registrada no ERP caiu no período. Comissão = valor de comissão gravado no pedido. Passe o mouse (ou segure o dedo)
numa barra do gráfico para ver o valor do dia.</footer>
</body></html>`;
}

/* Devolve o link com a chave, ou null se desligado. Lança erro. */
function publicarPagina(html) {
  return publicarCifrada({
    repo: process.env.VENDAS_PAGINA_REPO || process.env.LICITACOES_PAGINA_REPO,
    base: process.env.VENDAS_LINK,
    chave: process.env.VENDAS_CHAVE,
    pasta: 'vendas',
    html
  });
}

/* ---- Rodada ------------------------------------------------------------------ */

async function rodar({ publicar = true, avisar = null, log = console.log } = {}) {
  if (!erp.configurado()) throw new Error('Defina ERP_EMAIL e ERP_SENHA no .env (e ERP_AUTO=0).');
  const hoje = hojeBrasilia();
  if (avisar === null) avisar = publicar && diaSemana(hoje) === 1;
  let inicio = inicioMes(hoje);                      // 12 meses, contando o atual
  for (let i = 0; i < 11; i++) inicio = mesAnterior(inicio);

  const pedidos = await erp.lerErp(`/PedidosVendas/List?emissaoInicio=${inicio}&emissaoFim=${hoje}`);
  if (!Array.isArray(pedidos)) throw new Error('o ERP devolveu a lista num formato inesperado');
  // Lista vazia é quase certamente problema do lado de lá (ou permissão).
  if (!pedidos.length) throw new Error('o ERP não devolveu nenhum pedido de venda');

  const r = { ...analisar({ pedidos, hoje }), pedidos: pedidos.length, arquivo: null, link: null };
  const mes = r.abas[0].atual;
  log(`Pedidos lidos: ${pedidos.length} | este mês: ${reais(mes.total)} em ${mes.pedidos} pedidos`);

  const html = htmlPagina(r);
  fs.mkdirSync(PASTA(), { recursive: true });
  r.arquivo = path.join(PASTA(), 'vendas-vendedores.html');
  fs.writeFileSync(r.arquivo, html);
  log(`Página local: ${r.arquivo}`);

  if (publicar) {
    try { r.link = await publicarPagina(html); log(r.link ? 'Página publicada.' : 'Página não publicada (falta VENDAS_LINK/VENDAS_CHAVE).'); }
    catch (e) { console.warn(`[vendas] página falhou: ${e.message}`); }
  }
  if (avisar) r.avisado = await mandarWhats(resumo(r));
  return r;
}

module.exports = { rodar, analisar, ranking, resumo, htmlPagina, publicarPagina, nomeVendedor, nomeCurto };

/* ---- Terminal --------------------------------------------------------------- */

if (require.main === module) {
  const publicar = !process.argv.includes('--sem-aviso');
  const avisar = !publicar ? false : process.argv.includes('--aviso') ? true : null;
  require('./rodadas').registrarRodada('vendas', () => rodar({ publicar, avisar })).catch(e => {
    console.error(e.message);
    process.exit(1);   // o vigia avisa no WhatsApp
  });
}

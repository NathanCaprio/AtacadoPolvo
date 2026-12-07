/* =========================================================================
   Robô semanal de clientes parados — quem comprava com frequência e sumiu.

   Uma vez por semana (Agendador do Windows), o robô:

   1. Lê o ERP (login + 2 GETs, com pausa entre eles):
        GET PedidosVendas/List?emissaoInicio=..&emissaoFim=..   pedidos de 12 meses
        GET Pessoas/ListClientes                                 telefone de reserva
      O usuário do ERP precisa de Vendas → Pedidos e Cadastros → Pessoas nas
      permissões (liberadas em 03/12/2026). O Empresarius só tem vendas a
      partir de 25/08/2026: antes disso a lista volta vazia.
   2. Fora da conta: pedido cancelado, transferência entre lojas e o próprio
      CNPJ do Polvo. Venda de balcão sem cadastro não vira pedido com cliente,
      então não entra.
   3. Cliente fixo = comprou em pelo menos MIN_COMPRAS dias diferentes.
      Parado = está sem comprar há mais que o dobro do intervalo médio dele
      (e há pelo menos CLIENTES_PARADOS_MIN_DIAS). Quem comprava a cada 10
      dias acende com 21; quem comprava a cada 25, com 50.
   4. Planilha clientes-parados-AAAA-MM-DD.xlsx em CLIENTES_PARADOS_PASTA,
      ordenada pelo gasto médio por mês, com telefone e contato.
   5. Página no GitHub Pages (mesmo repositório da lista de licitações, pasta
      clientes/), CIFRADA como a do robô de preços (server/pagina-cifrada.js):
      lista com telefone clicável (ligar/WhatsApp) e botão para baixar a
      planilha. O repositório é público; sem chave válida, não publica.
   6. Resumo no WhatsApp (os mesmos números do robô de licitações): quantos,
      quanto gastavam, os maiores e o link da página. Telefone e CNPJ nunca
      vão no texto do WhatsApp, só dentro da página cifrada e da planilha.

   Variáveis (.env):
       ERP_EMAIL / ERP_SENHA        usuário do ERP (o mesmo do site)
       ERP_AUTO=0                   OBRIGATÓRIO junto com as credenciais
       CLIENTES_PARADOS_PASTA       onde salvar a planilha (padrão dados/clientes-parados)
       CLIENTES_PARADOS_MIN_DIAS    piso de dias sem comprar (21)
       CLIENTES_PARADOS_PAUSA_MS    pausa entre chamadas ao ERP (2000)
       LICITACOES_WHATS             números do aviso
       CLIENTES_PARADOS_LINK        endereço da página no GitHub Pages
                                    (https://nathancaprio.github.io/licitacoes/clientes/)
       CLIENTES_PARADOS_CHAVE       chave da página cifrada (32 bytes em base64url:
                                    node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))")
       CLIENTES_PARADOS_PAGINA_REPO clone local do repositório (padrão: LICITACOES_PAGINA_REPO)

   Uso:
       npm run clientes-parados                 rodada completa com aviso
       npm run clientes-parados -- --sem-aviso  sem WhatsApp
   ========================================================================= */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const erp = require('./erp');
const { mandarWhats } = require('./licitacoes');
const { xlsx } = require('./planilha-tray');
const { publicarCifrada } = require('./pagina-cifrada');

const RAIZ = path.join(__dirname, '..');
const PASTA = () => process.env.CLIENTES_PARADOS_PASTA || path.join(RAIZ, 'dados', 'clientes-parados');
const MIN_DIAS = () => Number(process.env.CLIENTES_PARADOS_MIN_DIAS || 21);
const PAUSA_MS = () => Number(process.env.CLIENTES_PARADOS_PAUSA_MS ?? 2000);
const MIN_COMPRAS = 3;
const CNPJ_POLVO = '37418777';           // raiz do CNPJ: as duas lojas
const LIMITE_WHATS = 700;                // mensagem maior chega cortada (~740)

const DIA = 864e5;
const esperar = ms => new Promise(r => setTimeout(r, ms));
const soDigitos = s => String(s || '').replace(/\D/g, '');
const diaDe = iso => String(iso || '').slice(0, 10);
const dias = (de, ate) => Math.round((Date.parse(ate) - Date.parse(de)) / DIA);
const dataBr = d => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const reais = v => 'R$ ' + Math.round(v).toLocaleString('pt-BR');
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Data de hoje no calendário de Brasília (AAAA-MM-DD).
const hojeBrasilia = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

function telefoneDe(pedidos, cliente) {
  for (const p of [...pedidos].reverse()) if (soDigitos(p.telefone).length >= 8) return p.telefone.trim();
  for (const k of ['telefone1', 'telefone2', 'telefone3']) {
    if (cliente && soDigitos(cliente[k]).length >= 8) return cliente[k].trim();
  }
  return '';
}

/* Recebe as listas cruas do ERP e devolve os fixos e os parados (do maior
   gasto mensal para o menor). Função pura, para os testes. */
function analisar({ pedidos, clientes = [], hoje, minDias = 21 }) {
  const fichas = new Map(clientes.filter(c => c && c.id).map(c => [c.id, c]));
  const validos = pedidos.filter(p => p && p.pessoasId && diaDe(p.dataEmissao)
    && p.cancelado !== 'S' && !/CANCELADO/i.test(p.statusDescricao || '')
    && !/TRANSF/i.test(p.naturezasNotasFiscaisDescricao || '')
    && !soDigitos(p.pessoasCNPJ).startsWith(CNPJ_POLVO));

  const porCliente = new Map();
  for (const p of validos) {
    if (!porCliente.has(p.pessoasId)) porCliente.set(p.pessoasId, []);
    porCliente.get(p.pessoasId).push(p);
  }

  let fixos = 0;
  const parados = [];
  for (const [id, lista] of porCliente) {
    lista.sort((a, b) => diaDe(a.dataEmissao).localeCompare(diaDe(b.dataEmissao)));
    const datas = [...new Set(lista.map(p => diaDe(p.dataEmissao)))];
    if (datas.length < MIN_COMPRAS) continue;
    fixos++;

    const primeira = datas[0], ultima = datas[datas.length - 1];
    const intervalo = dias(primeira, ultima) / (datas.length - 1);
    const semComprar = dias(ultima, hoje);
    const limite = Math.max(2 * intervalo, minDias);
    if (semComprar <= limite) continue;

    const total = lista.reduce((s, p) => s + (Number(p.valorTotal) || 0), 0);
    // Meses entre a 1ª compra e a última (o tempo parado não entra).
    const meses = Math.max(1, dias(primeira, ultima) / 30);
    const ult = lista[lista.length - 1];
    const ficha = fichas.get(id);
    parados.push({
      id,
      nome: (ult.pessoasNomeFantasia || ult.pessoasRazaoSocial || '').trim() || '(sem nome)',
      razaoSocial: (ult.pessoasRazaoSocial || '').trim(),
      documento: ult.pessoasCNPJ || (ficha && ficha.cnpj) || '',
      telefone: telefoneDe(lista, ficha),
      contato: (ult.pessoasContatosNome || '').trim(),
      email: (ult.email || (ficha && ficha.emailNFe) || '').trim(),
      vendedor: (ult.vendedoresRazaoSocial || '').trim(),
      ultimaCompra: ultima,
      semComprar,
      intervalo: Math.round(intervalo),
      compras: datas.length,
      mensal: total / meses,
      // Cruzou o limite nos últimos 7 dias: não estava na lista da semana passada.
      novo: semComprar - limite <= 7
    });
  }
  parados.sort((a, b) => b.mensal - a.mensal);
  return { clientes: porCliente.size, fixos, parados };
}

const COLUNAS = [
  ['Cliente', c => c.nome],
  ['Razão social', c => c.razaoSocial],
  ['CNPJ/CPF', c => c.documento],
  ['Telefone', c => c.telefone],
  ['Contato', c => c.contato],
  ['E-mail', c => c.email],
  ['Última compra', c => dataBr(c.ultimaCompra)],
  ['Dias sem comprar', c => c.semComprar],
  ['Comprava a cada (dias)', c => c.intervalo],
  ['Compras no período', c => c.compras],
  ['Gasto médio por mês (R$)', c => Math.round(c.mensal)],
  ['Vendedor', c => c.vendedor],
  ['Novo nesta semana', c => c.novo ? 'Sim' : ''],
  ['Retorno (anotar)', () => '']
];
const planilha = parados => xlsx([COLUNAS.map(c => c[0]), ...parados.map(p => COLUNAS.map(c => c[1](p)))]);

function resumo(r) {
  const cab = '*Clientes parados (semanal):*';
  if (!r.parados.length) return `${cab} nenhum cliente fixo parado esta semana (${r.fixos} acompanhados).`;

  const soma = r.parados.reduce((s, p) => s + p.mensal, 0);
  const novos = r.parados.filter(p => p.novo).length;
  const inicio = `${cab} ${r.parados.length} cliente(s) que compravam com frequência pararam` +
    `${novos ? ` (${novos} novo(s) esta semana)` : ''}. Juntos gastavam ${reais(soma)}/mês. Maiores:`;
  const fim = r.link ? ` Lista com telefones: ${r.link}`
    : ` Telefones na planilha ${path.basename(r.arquivo)} (pasta ${path.basename(PASTA())}).`;

  let meio = '';
  for (const [i, p] of r.parados.entries()) {
    const linha = ` ${i + 1}) ${p.nome.slice(0, 40)}: ${reais(p.mensal)}/mês, ${p.semComprar} dias sem comprar` +
      ` (comprava a cada ${p.intervalo})${p.novo ? ' [novo]' : ''};`;
    if ((inicio + meio + linha + fim).length > LIMITE_WHATS) break;
    meio += linha;
  }
  return inicio + meio + fim;
}

/* ---- Página (cifrada) no GitHub Pages ---------------------------------------- */

// Link do WhatsApp: número brasileiro sem DDI ganha o 55.
function linkWhats(tel) {
  const d = soDigitos(tel).replace(/^0+/, '');
  if (d.length < 10) return '';
  return `https://wa.me/${d.startsWith('55') && d.length >= 12 ? d : '55' + d}`;
}

/* HTML da lista (é ele que vai cifrado). Sem script: a casca decifra e troca
   o documento, e script dentro dele não rodaria. A planilha vai embutida no
   botão de download (data:), para abrir no celular sem acesso a este PC. */
function htmlPagina(r, xlsxBuf) {
  const dia = r.hoje ? dataBr(r.hoje) : '';
  const soma = r.parados.reduce((s, p) => s + p.mensal, 0);
  const cartao = (p, i) => {
    const wa = linkWhats(p.telefone);
    const tel = soDigitos(p.telefone);
    return `<article class="c">
  <h2>${i + 1}. ${esc(p.nome)}${p.novo ? ' <span class="novo">novo</span>' : ''}</h2>
  ${p.razaoSocial && p.razaoSocial !== p.nome ? `<p class="rs">${esc(p.razaoSocial)}${p.documento ? ` · ${esc(p.documento)}` : ''}</p>` : p.documento ? `<p class="rs">${esc(p.documento)}</p>` : ''}
  <p class="num"><b>${reais(p.mensal)}/mês</b> · ${p.semComprar} dias sem comprar · comprava a cada ${p.intervalo} dias</p>
  <p>Última compra: ${dataBr(p.ultimaCompra)} · ${p.compras} compras no período${p.vendedor ? ` · vendedor: ${esc(p.vendedor)}` : ''}</p>
  ${p.contato ? `<p>Contato: ${esc(p.contato)}</p>` : ''}
  <p class="acoes">${tel ? `<a class="b" href="tel:${tel}">Ligar ${esc(p.telefone)}</a>` : '<span class="sem">sem telefone</span>'}${wa ? ` <a class="b w" href="${wa}">WhatsApp</a>` : ''}${p.email ? ` <a class="b l" href="mailto:${esc(p.email)}">E-mail</a>` : ''}</p>
</article>`;
  };
  const baixar = xlsxBuf ? `<a class="b x" download="clientes-parados-${esc(r.hoje)}.xlsx"
    href="data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${xlsxBuf.toString('base64')}">Baixar planilha (Excel)</a>` : '';
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">
<title>Clientes parados ${dia}</title>
<style>
  body { font: 15px/1.4 'Segoe UI', Arial, sans-serif; color: #1d2433; max-width: 820px; margin: 0 auto; padding: 18px 14px; }
  h1 { font-size: 22px; margin: 0 0 4px; } .sub { color: #556; margin: 0 0 12px; }
  .c { border: 1px solid #d5dbe5; border-radius: 10px; padding: 12px 14px; margin: 10px 0; }
  .c h2 { font-size: 17px; margin: 0 0 4px; } .c p { margin: 3px 0; } .rs { color: #667; font-size: 13px; }
  .num b { color: #b42318; } .novo { background: #7b2fe3; color: #fff; border-radius: 6px; padding: 1px 7px; font-size: 12px; vertical-align: middle; }
  .acoes { margin-top: 8px !important; display: flex; flex-wrap: wrap; gap: 8px; }
  .b { display: inline-block; background: #1d2433; color: #fff; text-decoration: none; border-radius: 8px; padding: 8px 12px; font-weight: 600; }
  .b.w { background: #128c4a; } .b.l { background: #556; } .b.x { background: #7b2fe3; margin: 4px 0 8px; } .sem { color: #667; }
  footer { color: #667; font-size: 12px; margin-top: 18px; }
</style></head><body>
<h1>Clientes parados — ${dia}</h1>
<p class="sub">${r.parados.length} cliente(s) que compravam com frequência pararam. Juntos gastavam ${reais(soma)}/mês.
  Ordem: quem gastava mais primeiro.</p>
${baixar}
${r.parados.map(cartao).join('\n')}
<footer>Cliente fixo = comprou em ${MIN_COMPRAS}+ dias diferentes nos últimos 12 meses. Parado = sem comprar há mais que o dobro
do intervalo médio dele (e há pelo menos ${MIN_DIAS()} dias). Dados do Empresarius (pedidos de venda).
A planilha tem a coluna "Retorno (anotar)" para registrar o contato.</footer>
</body></html>`;
}

/* Devolve o link com a chave, ou null se desligado. Lança erro. */
async function publicarPagina(r, xlsxBuf) {
  return publicarCifrada({
    repo: process.env.CLIENTES_PARADOS_PAGINA_REPO || process.env.LICITACOES_PAGINA_REPO,
    base: process.env.CLIENTES_PARADOS_LINK,
    chave: process.env.CLIENTES_PARADOS_CHAVE,
    pasta: 'clientes',
    html: htmlPagina(r, xlsxBuf)
  });
}

async function rodar({ avisar = true, log = console.log } = {}) {
  if (!erp.configurado()) throw new Error('Defina ERP_EMAIL e ERP_SENHA no .env (e ERP_AUTO=0; veja o topo de server/clientes-parados.js).');
  const hoje = hojeBrasilia();
  const inicio = new Date(Date.parse(hoje) - 365 * DIA).toISOString().slice(0, 10);

  const pedidos = await erp.lerErp(`/PedidosVendas/List?emissaoInicio=${inicio}&emissaoFim=${hoje}`);
  await esperar(PAUSA_MS());
  const clientes = await erp.lerErp('/Pessoas/ListClientes');
  if (!Array.isArray(pedidos) || !Array.isArray(clientes)) throw new Error('o ERP devolveu as listas num formato inesperado');
  // Lista vazia é quase certamente problema do lado de lá (ou permissão).
  if (!pedidos.length) throw new Error('o ERP não devolveu nenhum pedido de venda');

  const r = { ...analisar({ pedidos, clientes, hoje, minDias: MIN_DIAS() }), hoje, pedidos: pedidos.length, arquivo: null, link: null };
  log(`Pedidos: ${pedidos.length} | clientes: ${r.clientes} | fixos: ${r.fixos} | parados: ${r.parados.length}`);

  if (r.parados.length) {
    fs.mkdirSync(PASTA(), { recursive: true });
    r.arquivo = path.join(PASTA(), `clientes-parados-${hoje}.xlsx`);
    const xlsxBuf = planilha(r.parados);
    fs.writeFileSync(r.arquivo, xlsxBuf);
    log(`Planilha: ${r.arquivo}`);
    if (avisar) {
      try { r.link = await publicarPagina(r, xlsxBuf); if (r.link) log('Página publicada.'); }
      catch (e) { console.warn(`[clientes-parados] página falhou: ${e.message}`); }
    }
  }
  if (avisar) r.avisado = await mandarWhats(resumo(r));
  return r;
}

module.exports = { rodar, analisar, resumo, planilha, htmlPagina, publicarPagina, linkWhats };

/* ---- Terminal --------------------------------------------------------------- */

if (require.main === module) {
  const avisar = !process.argv.includes('--sem-aviso');
  require('./rodadas').registrarRodada('clientes-parados', () => rodar({ avisar })).catch(async e => {
    console.error(e.message);
    if (avisar) await mandarWhats(`*Robô de clientes parados:* a rodada da semana falhou (${String(e.message).slice(0, 150)}).`).catch(() => {});
    process.exit(1);
  });
}

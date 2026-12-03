/* =========================================================================
   Robô semanal de produtos na Tray — acha no ERP o que falta na loja.

   A integração nativa Tray↔Empresarius NÃO cria produto na Tray: só vincula
   (DE>PARA) e manda preço, estoque e pedidos (conferido no código da tela
   Lojas Virtuais → Tray do Empresarius em 01/12/2026). Cadastrar pela API da
   Tray exige chave do setor de Parcerias, que a loja não tem. Então, uma vez
   por semana (Agendador do Windows), o robô:

   1. Lê o ERP (login + GETs, devagar):
        GET Produtos/List?origem=M&situacao=A   ativos do ERP
        GET Tray/Produtos                        o que está na Tray e o vínculo
        GET Produtos/Mercadorias/:id             ficha de cada novo (foto),
                                                 no máximo PRODUTOS_TRAY_MAX_FICHAS
   2. Novos = ativos sem vínculo e sem produto na Tray com a Referência igual
      ao código (ou ao código de barras). Sem preço no ERP fica de fora.
      Monta importar-AAAA-MM-DD.xlsx (modelo "Polvo - ERP", server/planilha-tray.js)
      em PRODUTOS_TRAY_PASTA. A equipe importa: painel da Tray → Importar
      produtos do Excel → modelo "Polvo - ERP" (ver tray-tema/PRODUTOS.md).
      Enquanto não importar, o produto aparece de novo na semana seguinte.
   3. Vínculo: produto da Tray sem vínculo cuja Referência é o código (ou o
      código de barras) de exatamente 1 ativo do ERP que ainda não está
      vinculado a outro. É a ÚNICA escrita no ERP fora da regra "só login e
      GET", autorizada pelo usuário em 01/12/2026, e só vale com par único.
      É a mesma chamada da tela Lojas Virtuais → Tray → Produtos (conferida na
      aba Rede em 03/12/2026): PUT Tray/Produtos/Vincule/<idErp>?trayId=<idTray>,
      sem corpo, resposta {"message":"ok"}. METODO_VINCULO = '' desliga e o
      robô só lista os pares no resumo.
   4. Resumo no WhatsApp (os mesmos números do robô de licitações).

   Variáveis (.env):
       ERP_EMAIL / ERP_SENHA     usuário do ERP (o mesmo do site)
       ERP_AUTO=0                OBRIGATÓRIO junto com as credenciais: sem ele
                                 o `npm start` volta a sincronizar o site com
                                 o ERP a cada 12 h (o que levou ao bloqueio)
       PRODUTOS_TRAY_PASTA       onde salvar a planilha (padrão dados/produtos-tray)
       PRODUTOS_TRAY_MAX_FICHAS  fichas lidas por rodada (60)
       PRODUTOS_TRAY_PAUSA_MS    pausa entre chamadas ao ERP (2000)
       LICITACOES_WHATS          números do aviso

   Uso:
       npm run produtos-tray                 rodada completa com aviso
       npm run produtos-tray -- --sem-aviso  sem WhatsApp
   ========================================================================= */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const erp = require('./erp');
const { db } = require('./db');
const { mandarWhats } = require('./licitacoes');
const { gtinValido, nomesUnicos, planilha } = require('./planilha-tray');

/* Método HTTP de Tray/Produtos/Vincule/:idErp?trayId=..., o mesmo que a tela
   do Empresarius manda ao salvar um vínculo. Vazio = vínculo desligado. */
const METODO_VINCULO = 'PUT';

const RAIZ = path.join(__dirname, '..');
const PASTA = () => process.env.PRODUTOS_TRAY_PASTA || path.join(RAIZ, 'dados', 'produtos-tray');
const MAX_FICHAS = () => Number(process.env.PRODUTOS_TRAY_MAX_FICHAS || 60);
const PAUSA_MS = () => Number(process.env.PRODUTOS_TRAY_PAUSA_MS ?? 2000);
const MAX_VINCULOS = 200;                 // por rodada, para não martelar o ERP
const RAW = 'https://raw.githubusercontent.com/NathanCaprio/AtacadoPolvo/main/assets/img/produtos/';

const esperar = ms => new Promise(r => setTimeout(r, ms));
const hoje = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);   // Brasília
const texto = v => v == null ? '' : String(v).trim();

const porGrupo = new Map(erp.GRUPOS.map(g => [g.erp, g]));
const categoria = grupo => (porGrupo.get(erp.chave(grupo)) || { nome: 'Diversos' }).nome;

/* Nome/descrição ajustados no painel antigo (produtos_site) valem também na Tray. */
function ajustesDoSite() {
  try {
    return new Map(db.prepare('SELECT erp_id, nome, descricao, foto_oculta FROM produtos_site').all()
      .map(r => [r.erp_id, r]));
  } catch { return new Map(); }
}

/* ---- 1. Comparação (pura, testada) ------------------------------------------ */

/** ativos: Produtos/List; tray: Tray/Produtos. Devolve novos, pares para
    vincular e os ambíguos (mais de um ativo com o mesmo código). */
function comparar(ativos, tray) {
  const vinculados = new Set(tray.map(t => t.produtosId).filter(Boolean));
  const refs = new Set(tray.map(t => texto(t.referencia)).filter(Boolean));
  const codigos = p => [texto(p.codigo), texto(p.mercadorias && p.mercadorias.codigoBarras)].filter(Boolean);

  const novos = ativos.filter(p => !vinculados.has(p.id) && !codigos(p).some(c => refs.has(c)));

  const indice = new Map();
  for (const p of ativos) {
    if (vinculados.has(p.id)) continue;
    for (const c of new Set(codigos(p))) {
      if (!indice.has(c)) indice.set(c, new Map());
      indice.get(c).set(p.id, p);
    }
  }
  const vincular = [], ambiguos = [], semPar = [];
  const usados = new Set();
  for (const t of tray) {
    if (t.produtosId) continue;
    const achados = indice.get(texto(t.referencia));
    if (!achados) { semPar.push(t); continue; }
    if (achados.size !== 1) { ambiguos.push(t); continue; }
    const [p] = achados.values();
    if (usados.has(p.id)) { ambiguos.push(t); continue; }      // dois da Tray no mesmo do ERP
    usados.add(p.id);
    vincular.push({ tray: t, erp: p });
  }
  return { novos, vincular, ambiguos, semPar };
}

/** Linha da planilha da Tray para um produto do ERP. */
function itemPlanilha(p, ajuste = {}, foto = '') {
  const ref = texto(p.codigo);
  const barras = texto(p.mercadorias && p.mercadorias.codigoBarras);
  return {
    id: p.id, ref,
    nome: (ajuste.nome || erp.nomeSite(p.descricao).replace(/&(\p{Ll})/gu, (_, c) => '&' + c.toUpperCase())).slice(0, 200),
    descricao: ajuste.descricao || '',
    categoria: categoria(p.gruposProdutos && p.gruposProdutos.descricao),
    preco: Math.round(Number(p.precoVenda) * 100) / 100,
    estoque: Math.max(0, Math.floor(Number(p.mercadorias && p.mercadorias.quantidadeAtualEstoque) || 0)),
    marca: '', ncm: '',                     // a lista nova do ERP não traz
    ean: gtinValido(ref) ? ref : (gtinValido(barras) ? barras : ''),
    foto
  };
}

/* ---- 2. Foto -------------------------------------------------------------------- */

/* A Tray só aceita JPEG pelo link da planilha: WebP com nome .jpg e PNG
   foram descartados sem aviso nas importações de outubro. Confere os bytes. */
async function ehJpeg(url) {
  try {
    const r = await fetch(url, { headers: { Range: 'bytes=0-15' }, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) return false;
    const b = Buffer.from(await r.arrayBuffer());
    return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  } catch { return false; }
}

/* Foto local (npm run fotos) vale pelo link do GitHub, que só existe depois
   do push; a do ERP vem da ficha. */
async function fotoDe(p, ajuste) {
  const local = path.join(RAIZ, 'assets', 'img', 'produtos', p.id + '.jpg');
  if (!ajuste.foto_oculta && fs.existsSync(local)) return RAW + p.id + '.jpg';
  const ficha = await erp.lerErp('/Produtos/Mercadorias/' + encodeURIComponent(p.id));
  const [url] = erp.fotosValidas(ficha && ficha.produtosFotos);
  return url && await ehJpeg(url) ? url : '';
}

/* ---- 3. Vínculo (única escrita no ERP) ------------------------------------------ */

async function vincularUm({ tray, erp: p }) {
  const url = `${erp.URL_ERP}/Tray/Produtos/Vincule/${encodeURIComponent(p.id)}?trayId=${encodeURIComponent(tray.id)}`;
  const r = await fetch(url, {
    method: METODO_VINCULO,
    headers: { Accept: 'application/json', Authorization: await erp.autorizacaoErp() },
    signal: AbortSignal.timeout(30_000)
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
}

/* ---- Rodada ------------------------------------------------------------------- */

async function rodar({ avisar = true, log = console.log } = {}) {
  if (!erp.configurado()) throw new Error('Defina ERP_EMAIL e ERP_SENHA no .env (e ERP_AUTO=0; veja o topo de server/produtos-tray.js).');
  const pausa = PAUSA_MS();

  const lista = await erp.lerErp('/Produtos/List?origem=M&situacao=A');
  await esperar(pausa);
  const tray = await erp.lerErp('/Tray/Produtos');
  if (!Array.isArray(lista) || !Array.isArray(tray)) throw new Error('o ERP devolveu as listas num formato inesperado');
  const ativos = lista.filter(p => p && typeof p.id === 'string' && p.descricao && (p.situacao == null || p.situacao === 'A'));
  // Lista vazia é quase certamente problema do lado de lá; nada a fazer com ela.
  if (!ativos.length) throw new Error('o ERP não devolveu nenhum produto ativo');

  const { novos, vincular, ambiguos, semPar } = comparar(ativos, tray);
  log(`ERP: ${ativos.length} ativos | Tray: ${tray.length} | novos: ${novos.length} | a vincular: ${vincular.length}` +
    ` | ambíguos: ${ambiguos.length} | sem par no ERP: ${semPar.length}`);

  // Planilha dos novos (os sem preço ficam de fora e entram no resumo).
  const ajustes = ajustesDoSite();
  const semPreco = novos.filter(p => !(Number(p.precoVenda) > 0));
  const itens = [];
  let fichas = 0;
  for (const p of novos.filter(p => Number(p.precoVenda) > 0)) {
    const ajuste = ajustes.get(p.id) || {};
    let foto = '';
    if (fichas < MAX_FICHAS()) {
      fichas++;
      await esperar(pausa);
      try { foto = await fotoDe(p, ajuste); } catch (e) { log(`ficha ${p.codigo}: ${e.message}`); }
    }
    itens.push(itemPlanilha(p, ajuste, foto));
  }
  itens.sort((a, b) => a.categoria.localeCompare(b.categoria) || a.nome.localeCompare(b.nome));
  nomesUnicos(itens);

  let arquivo = null;
  if (itens.length) {
    fs.mkdirSync(PASTA(), { recursive: true });
    arquivo = path.join(PASTA(), `importar-${hoje()}.xlsx`);
    fs.writeFileSync(arquivo, planilha(itens));
    log(`Planilha: ${arquivo}`);
  }

  // Vínculo por código, só par único.
  const feitos = [], falhas = [];
  if (METODO_VINCULO) {
    for (const par of vincular.slice(0, MAX_VINCULOS)) {
      await esperar(pausa);
      try { await vincularUm(par); feitos.push(par); }
      catch (e) { falhas.push(par); log(`vínculo ${par.tray.referencia}: ${e.message}`); }
    }
    if (vincular.length) log(`Vinculados no Empresarius: ${feitos.length} de ${vincular.length}`);
  }

  const r = {
    ativos: ativos.length, naTray: tray.length, novos: itens, semPreco, arquivo,
    vincular, vinculados: feitos, falhasVinculo: falhas, ambiguos, semPar,
    vinculoLigado: !!METODO_VINCULO
  };
  if (avisar) r.avisado = await mandarWhats(resumo(r));
  return r;
}

function resumo(r) {
  const partes = ['*Produtos na Tray (semanal):*'];
  if (r.novos.length) {
    const comFoto = r.novos.filter(i => i.foto).length;
    partes.push(`${r.novos.length} produto(s) novo(s) no ERP (${comFoto} com foto). Planilha pronta: ` +
      `${path.basename(r.arquivo)} (pasta ${PASTA()}). Importar no painel da Tray: Importar produtos do Excel → modelo "Polvo - ERP".` +
      ' Confira os nomes antes.');
  } else partes.push('nada novo no ERP esta semana.');
  if (r.semPreco.length) partes.push(`${r.semPreco.length} sem preço no ERP ficaram fora: ${r.semPreco.slice(0, 5).map(p => p.codigo).join(', ')}${r.semPreco.length > 5 ? '…' : ''}.`);
  if (r.vinculoLigado) {
    if (r.vinculados.length) partes.push(`${r.vinculados.length} vinculado(s) no Empresarius.`);
    if (r.falhasVinculo.length) partes.push(`${r.falhasVinculo.length} vínculo(s) falharam: vincular na tela.`);
  } else if (r.vincular.length) {
    partes.push(`${r.vincular.length} na Tray sem vínculo, com par certo no ERP: vincular na tela (Lojas Virtuais → Tray → Produtos).`);
  }
  if (r.ambiguos.length) partes.push(`${r.ambiguos.length} sem vínculo com código repetido no ERP: vincular na tela.`);
  return partes.join(' ');
}

module.exports = { rodar, comparar, itemPlanilha, resumo, METODO_VINCULO };

/* ---- Terminal --------------------------------------------------------------- */

if (require.main === module) {
  const avisar = !process.argv.includes('--sem-aviso');
  rodar({ avisar }).catch(async e => {
    console.error(e.message);
    if (avisar) await mandarWhats(`*Robô de produtos da Tray:* a rodada da semana falhou (${String(e.message).slice(0, 150)}).`).catch(() => {});
    process.exit(1);
  });
}

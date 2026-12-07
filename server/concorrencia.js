/* =========================================================================
   Robô de preços da concorrência — coleta e relatório quinzenal.

   O que comparar vem da planilha concorrencia/pares.csv (abre no Excel):
   uma linha por par "produto nosso x produto do concorrente", com o ID do
   produto em cada loja. Montar e conferir os pares é trabalho de gente (o
   nome sozinho engana: "sabão em pó" casa com sabão em barra); o robô só lê
   os preços. Colunas que ele usa:
       ID Polvo            id do produto na nossa loja Tray
       Concorrente         nome da loja
       ID no concorrente   id do produto lá (só loja lida pelo site: Jale)
       Produto no concorrente  nome do produto lá (o "similar" compara a embalagem por ele)
       Tipo                "mesmo" (mesmo produto e embalagem) ou "similar"
       Conferido           "não" tira o par da conta; vazio ou "sim" vale
       Preço anotado, Data da anotação   pesquisa manual (ver abaixo)
   Linha sem concorrente só guarda o histórico do nosso preço.

   Dois tipos de concorrente:
   - lido pelo site (LOJAS: Jale, Tray com API pública): o robô busca o preço;
   - pesquisa manual (qualquer outro nome na coluna Concorrente, ex.: Tudo
     Limpo): loja do nosso porte que não publica preço. A equipe pede
     orçamento ou visita e anota preço e data na planilha; o robô junta ao
     histórico e avisa quando a pesquisa passa de CONCORRENCIA_VALIDADE_PESQUISA
     dias (fica fora da conta até ser refeita). Concorrente novo = só linhas
     novas na planilha.

   Como funciona uma rodada (npm run concorrencia, seg e qui pelo Agendador):
   1. Lê o preço de cada produto da planilha, um pedido por produto (GET,
      com pausa): nossa loja e Jale pela API pública da vitrine Tray
      (/web_api/products/:id). Os preços anotados entram no dia da anotação.
   2. Grava em concorrencia_precos (server/db.js), um preço por dia.
   3. Concorrente que baixou o preço CONCORRENCIA_ALERTA_PCT% ou mais desde a
      coleta anterior: avisa na hora no WhatsApp (uma vez).
   4. Passados CONCORRENCIA_DIAS_RELATORIO dias do último relatório (ou com
      --relatorio): monta o relatório, gera o PDF, publica a página cifrada
      (publicarPagina) e manda o resumo no WhatsApp com o link dela.

   Comparação: par "mesmo" compara o preço direto. Par "similar" compara pelo
   preço por metro, litro, kg, folha ou unidade, tirado do nome (embalagem());
   se as embalagens não se comparam, o par aparece no PDF mas fica fora da
   conta. Diferença de até MARGEM_EMPATE conta como empate.

   Variáveis (.env):
       CONCORRENCIA_PARES            planilha (concorrencia/pares.csv)
       CONCORRENCIA_PDF_PASTA        onde salvar o PDF do relatório (sem ela, não gera)
       CONCORRENCIA_DIAS_RELATORIO   dias entre relatórios (14)
       CONCORRENCIA_ALERTA_PCT       queda que gera aviso na hora (10)
       CONCORRENCIA_VALIDADE_PESQUISA  dias que um preço anotado vale (45)
       LICITACOES_WHATS              os mesmos números do robô de licitações
       CONCORRENCIA_LINK             endereço da página do relatório no GitHub Pages
                                     (https://nathancaprio.github.io/licitacoes/precos/)
       CONCORRENCIA_CHAVE            chave da página cifrada (32 bytes em base64url:
                                     node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))")
       CONCORRENCIA_PAGINA_REPO      clone local do repositório (padrão: LICITACOES_PAGINA_REPO)
       CONCORRENCIA_JALE_URL, TRAY_LOJA_URL,
       CONCORRENCIA_PAUSA_MS, CONCORRENCIA_HOJE                para os testes

   Uso no terminal:
       npm run concorrencia                    coleta; relatório se for dia
       npm run concorrencia -- --relatorio     coleta e manda o relatório agora
       npm run concorrencia -- --sem-aviso     coleta sem mandar nada
   ========================================================================= */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { db } = require('./db');
const { mandarWhats } = require('./licitacoes');
const { imprimirPdf } = require('./licitacoes-pdf');
const { paginaCifrada, publicarCifrada } = require('./pagina-cifrada');

const ARQUIVO_PARES = process.env.CONCORRENCIA_PARES || path.join(__dirname, '..', 'concorrencia', 'pares.csv');
const PAUSA_MS = Number(process.env.CONCORRENCIA_PAUSA_MS ?? 400);
const DIAS_RELATORIO = Number(process.env.CONCORRENCIA_DIAS_RELATORIO || 14);
const ALERTA_PCT = Number(process.env.CONCORRENCIA_ALERTA_PCT || 10);
const VALIDADE_PESQUISA = Number(process.env.CONCORRENCIA_VALIDADE_PESQUISA || 45);
const MARGEM_EMPATE = 0.03;
const FALHAS_SEGUIDAS = 3;          // loja que falha 3 vezes seguidas fica para a próxima rodada

// Lojas lidas pelo site (API pública da vitrine Tray). As de pesquisa manual
// não ficam aqui: vêm da planilha, com chave "manual:<nome>".
const semBarra = u => u.replace(/\/+$/, '');
const LOJAS = {
  polvo: { nome: 'Polvo', url: semBarra(process.env.TRAY_LOJA_URL || 'https://www.atacadopolvo.com.br') },
  jale: { nome: 'Jale', url: semBarra(process.env.CONCORRENCIA_JALE_URL || 'https://www.jaledistribuidora.com.br') }
};
const CONCORRENTES = Object.keys(LOJAS).filter(k => k !== 'polvo');

// Brasília (UTC-3, sem horário de verão).
const hoje = () => process.env.CONCORRENCIA_HOJE || new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const ddmm = dia => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
const pausa = () => new Promise(ok => setTimeout(ok, PAUSA_MS));
const semAcento = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/* ---- Planilha de pares ------------------------------------------------------ */

// CSV do Excel brasileiro: ";" e aspas. Salvo como "CSV UTF-8" vem com BOM;
// "CSV (separado por vírgulas)" sai em Windows-1252.
function decodificar(buf) {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.toString('utf8', 3);
  const utf8 = buf.toString('utf8');
  return utf8.includes('�') ? new TextDecoder('windows-1252').decode(buf) : utf8;
}

function lerCsv(texto) {
  const primeira = texto.split(/\r?\n/, 1)[0];
  const sep = primeira.split(';').length >= primeira.split(',').length ? ';' : ',';
  const linhas = [];
  let linha = [], campo = '', aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (aspas) {
      if (c !== '"') campo += c;
      else if (texto[i + 1] === '"') { campo += '"'; i++; }
      else aspas = false;
    } else if (c === '"') aspas = true;
    else if (c === sep) { linha.push(campo); campo = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i++;
      linha.push(campo); linhas.push(linha); linha = []; campo = '';
    } else campo += c;
  }
  if (campo || linha.length) { linha.push(campo); linhas.push(linha); }
  return linhas.filter(l => l.some(c => c.trim()));
}

const COLUNAS = {
  'categoria': 'categoria', 'id polvo': 'idPolvo', 'produto polvo': 'produtoPolvo',
  'concorrente': 'concorrente', 'id no concorrente': 'ref', 'produto no concorrente': 'produtoLoja',
  'tipo': 'tipo', 'conferido': 'conferido', 'link': 'link',
  'preco anotado': 'precoAnotado', 'data da anotacao': 'dataAnotacao'
};

/** "R$ 13,90", "13,90", "1.234,50" ou "13.90" → número; null se não der. */
function lerPreco(s) {
  let t = String(s || '').replace(/r\$|\s/gi, '');
  if (!t) return null;
  t = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
  const v = Number(t);
  return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null;
}

/** "25/11/2026", "25/11/26", "25/11" (ano de hoje) ou "2026-11-25" → "2026-11-25"; null se não der. */
function lerData(s, referencia = hoje()) {
  const t = String(s || '').trim();
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return valida(m[1], m[2], m[3]);
  m = t.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/);
  if (!m) return null;
  const ano = !m[3] ? referencia.slice(0, 4) : m[3].length === 2 ? '20' + m[3] : m[3];
  return valida(ano, m[2], m[1]);
  function valida(a, me, d) {
    const iso = `${a}-${String(me).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    return new Date(iso + 'T12:00:00Z').toISOString().slice(0, 10) === iso ? iso : null;
  }
}

const nomeLoja = k => LOJAS[k]?.nome || k.replace(/^manual:/, '');

function lerPares(arquivo = ARQUIVO_PARES) {
  if (!fs.existsSync(arquivo)) throw new Error(`planilha de pares não encontrada: ${arquivo}`);
  const [cabecalho = [], ...linhas] = lerCsv(decodificar(fs.readFileSync(arquivo)));
  const idx = {};
  cabecalho.forEach((c, i) => { const k = COLUNAS[semAcento(c).trim().replace(/\?$/, '')]; if (k) idx[k] = i; });
  for (const [k, nome] of [['idPolvo', 'ID Polvo'], ['concorrente', 'Concorrente'], ['ref', 'ID no concorrente']]) {
    if (idx[k] == null) throw new Error(`a planilha ${path.basename(arquivo)} não tem a coluna "${nome}"`);
  }
  const produtos = new Map(), pares = [], avisos = [], manuais = new Map();
  const dia = hoje();
  for (const l of linhas) {
    const v = k => idx[k] == null ? '' : String(l[idx[k]] ?? '').trim();
    const id = v('idPolvo');
    if (!/^\d+$/.test(id)) continue;
    if (!produtos.has(id)) produtos.set(id, { id, nome: v('produtoPolvo'), categoria: v('categoria') || 'Outros' });
    const concorrente = v('concorrente');
    if (!concorrente || /^(nao|n|errado|x)$/.test(semAcento(v('conferido')))) continue;
    const par = {
      idPolvo: id, produtoLoja: v('produtoLoja'), link: v('link'),
      tipo: semAcento(v('tipo')).includes('mesmo') ? 'mesmo' : 'similar'
    };
    const site = CONCORRENTES.find(k => semAcento(concorrente).includes(k));
    if (site) {
      if (!v('ref')) continue;
      pares.push({ ...par, loja: site, lojaNome: LOJAS[site].nome, ref: v('ref') });
      continue;
    }
    // Pesquisa manual. A loja é pelo nome (sem acento/maiúscula); o par é
    // pelo nosso produto. Linha ainda sem preço anotado entra sem preço.
    const chave = semAcento(concorrente).replace(/[^a-z0-9]+/g, ' ').trim();
    if (!manuais.has(chave)) manuais.set(chave, concorrente);
    const preco = lerPreco(v('precoAnotado')), data = lerData(v('dataAnotacao'), dia);
    const anotado = preco != null && data != null && data <= dia;
    if (v('precoAnotado') && !anotado) {
      avisos.push(`preço anotado sem data válida (ou data no futuro): ${concorrente}, produto ${id} — "${v('precoAnotado')}" em "${v('dataAnotacao')}"`);
    }
    pares.push({ ...par, loja: `manual:${manuais.get(chave)}`, lojaNome: manuais.get(chave), ref: id,
      manual: anotado ? { preco, data } : null });
  }
  return { produtos: [...produtos.values()], pares, avisos };
}

/* ---- Embalagem: quanto vem no pacote --------------------------------------- */

// Produtos em que o número do nome é tamanho, não quantidade ("saco 100L",
// "copo 200ml", "rodo 60cm"): conta por unidade.
const POR_UNIDADE = /^(kit |fd )?(sacos?|sacolas?|copos?|potes?|luvas?|guardanapos?|esponjas?|panos?|flanelas?|mops?|refil|vassouras?|rodos?)\b/;
const UNIDADE = { m: 'metro', l: 'litro', kg: 'kg', folha: 'folha', un: 'unidade' };

/** { unidade, total } do pacote, pelo nome: "Rolão 300m c/8 Rolos" → 2.400 m. */
function embalagem(nome) {
  const n = semAcento(nome).replace(/(\d)\.(\d{3})(?!\d)/g, '$1$2').replace(/(\d),(\d)/g, '$1.$2');
  const rolos = n.match(/\b(\d+) ?x ?(\d+(?:\.\d+)?) ?m\b/);          // "4x30m"
  if (rolos) return { unidade: 'm', total: rolos[1] * rolos[2] };
  const contagem = n.match(/\b(\d+) ?(?:un|und|unid|unidades|rolos|panos|pares|pcs)\b/) || n.match(/\bc\/ ?(\d+)\b/);
  const q = contagem ? Number(contagem[1]) : 1;
  if (POR_UNIDADE.test(n)) return { unidade: 'un', total: q };
  const m = n.match(/(\d+(?:\.\d+)?) ?(?:m|mt|mts|metros?)\b/);
  if (m) return { unidade: 'm', total: m[1] * q };
  const f = n.match(/\b(\d+) ?(?:f|fl|fls|folhas)\b/);
  if (f) return { unidade: 'folha', total: f[1] * q };
  const l = n.match(/(\d+(?:\.\d+)?) ?(ml|l|lt|lts|litros?)\b/);
  if (l) return { unidade: 'l', total: (l[2] === 'ml' ? l[1] / 1000 : Number(l[1])) * q };
  const g = n.match(/(\d+(?:\.\d+)?) ?(kg|g)\b/);
  if (g) return { unidade: 'kg', total: (g[2] === 'g' ? g[1] / 1000 : Number(g[1])) * q };
  return { unidade: 'un', total: q };
}

/** Diferença do nosso preço para o deles (+0.1 = estamos 10% mais caros). */
function comparar(tipo, nosso, deles) {
  if (nosso?.preco == null || deles?.preco == null) return { dif: null, base: 'sem preço' };
  if (tipo === 'mesmo') return { dif: nosso.preco / deles.preco - 1, base: 'preço' };
  const a = embalagem(nosso.nome), b = embalagem(deles.nome);
  if (a.unidade !== b.unidade || !(a.total > 0) || !(b.total > 0)) return { dif: null, base: 'embalagem diferente' };
  const dif = (nosso.preco / a.total) / (deles.preco / b.total) - 1;
  return { dif, base: Math.abs(a.total - b.total) < 1e-9 ? 'preço' : `por ${UNIDADE[a.unidade]}` };
}

/* ---- Coleta ------------------------------------------------------------------ */

async function pedirJson(url) {
  const r = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; AtacadoPolvo-precos/1.0)' },
    signal: AbortSignal.timeout(30 * 1000)
  });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${new URL(url).host} respondeu ${r.status}`);
  // A vitrine da Tray responde em ISO-8859-1.
  const latin = /iso-8859-1|latin1/i.test(r.headers.get('content-type') || '');
  return JSON.parse(new TextDecoder(latin ? 'latin1' : 'utf-8').decode(await r.arrayBuffer()));
}

// Preço de promoção vale quando é menor que o cheio.
async function precoTray(loja, id) {
  const p = (await pedirJson(`${loja.url}/web_api/products/${encodeURIComponent(id)}`))?.Product;
  if (!p) return { nome: null, preco: null, disponivel: 0 };
  const cheio = Number(p.price) || null, promo = Number(p.promotional_price) || 0;
  return {
    nome: String(p.name || '').slice(0, 200),
    preco: cheio && promo > 0 && promo < cheio ? promo : cheio,
    disponivel: String(p.available) === '1' ? 1 : 0
  };
}

async function coletar(dia, { produtos, pares }) {
  // Preço igual ao já gravado no dia mantém o "já avisado".
  const gravar = db.prepare(`
    INSERT INTO concorrencia_precos (dia, loja, ref, nome, preco, disponivel) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (dia, loja, ref) DO UPDATE SET nome = excluded.nome, preco = excluded.preco,
      disponivel = excluded.disponivel,
      alertado = CASE WHEN concorrencia_precos.preco IS excluded.preco THEN concorrencia_precos.alertado ELSE 0 END`);

  // Pesquisa manual: o preço anotado entra no dia da anotação. Anotação nova
  // na planilha vira mais um ponto do histórico; a antiga fica no banco.
  let anotados = 0;
  for (const p of pares) {
    if (!p.manual) continue;
    gravar.run(p.manual.data, p.loja, p.ref, p.produtoLoja || produtos.find(x => x.id === p.idPolvo)?.nome || '', p.manual.preco, 1);
    anotados++;
  }

  const alvos = [...produtos.map(p => ['polvo', p.id])];
  const vistos = new Set();
  for (const p of pares) {
    if (!LOJAS[p.loja] || vistos.has(p.loja + ':' + p.ref)) continue;
    vistos.add(p.loja + ':' + p.ref);
    alvos.push([p.loja, p.ref]);
  }
  let lidos = 0;
  const falhas = {}, seguidas = {};
  for (const [loja, ref] of alvos) {
    if (seguidas[loja] >= FALHAS_SEGUIDAS) { (falhas[loja] ||= []).push(`${ref}: pulado`); continue; }
    try {
      const ler = () => precoTray(LOJAS[loja], ref);
      // Rede que pisca ("fetch failed") ganha uma segunda tentativa.
      const r = await ler().catch(async e => {
        if (!/fetch failed|timeout|aborted/i.test(e.message)) throw e;
        await new Promise(ok => setTimeout(ok, Math.max(PAUSA_MS, 50) * 5));
        return ler();
      });
      gravar.run(dia, loja, ref, r.nome, r.preco, r.disponivel);
      lidos++; seguidas[loja] = 0;
    } catch (e) {
      (falhas[loja] ||= []).push(`${ref}: ${e.message}`);
      seguidas[loja] = (seguidas[loja] || 0) + 1;
    }
    if (PAUSA_MS) await pausa();
  }
  return { lidos, anotados, falhas };
}

/* ---- Leitura do histórico ---------------------------------------------------- */

// Último preço conhecido até o dia (se a coleta de hoje falhou, vale o anterior).
const sqlUltimo = db.prepare(`SELECT dia, nome, preco, disponivel, alertado FROM concorrencia_precos
                               WHERE loja = ? AND ref = ? AND dia <= ? ORDER BY dia DESC LIMIT 1`);
const ultimo = (loja, ref, dia) => sqlUltimo.get(loja, ref, dia) || null;

/* Concorrente que baixou ALERTA_PCT% ou mais desde a coleta anterior e ainda
   não foi avisado. Compara com o último preço de outro dia.               */
function quedas(dia, { produtos, pares }) {
  const anterior = db.prepare(`SELECT dia, preco FROM concorrencia_precos
                                WHERE loja = ? AND ref = ? AND dia < ? AND preco IS NOT NULL ORDER BY dia DESC LIMIT 1`);
  const nomes = new Map(produtos.map(p => [p.id, p.nome]));
  const lista = [], vistos = new Set();
  for (const par of pares) {
    const chave = par.loja + ':' + par.ref;
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    const agora = db.prepare('SELECT nome, preco, alertado FROM concorrencia_precos WHERE dia = ? AND loja = ? AND ref = ?')
      .get(dia, par.loja, par.ref);
    if (!agora || agora.preco == null || agora.alertado) continue;
    const antes = anterior.get(par.loja, par.ref, dia);
    if (!antes || agora.preco > antes.preco * (1 - ALERTA_PCT / 100)) continue;
    const nosso = ultimo('polvo', par.idPolvo, dia);
    lista.push({
      par, nome: agora.nome || par.produtoLoja, antes: antes.preco, agora: agora.preco,
      nosso: nosso?.preco ?? null, nossoNome: nosso?.nome || nomes.get(par.idPolvo)
    });
  }
  return lista;
}

const ultimoRelatorio = () => db.prepare(`SELECT dia FROM concorrencia_rodadas
                                           WHERE relatorio = 1 ORDER BY id DESC LIMIT 1`).get() || null;

// Um dia de folga: a tarefa roda seg e qui; se o PC estava desligado na
// segunda e rodou na terça, o próximo volta para a segunda.
function relatorioPendente(dia) {
  const u = ultimoRelatorio();
  return !u || (Date.parse(dia) - Date.parse(u.dia)) / 864e5 >= DIAS_RELATORIO - 1;
}

/* ---- Relatório ------------------------------------------------------------------ */

function montarRelatorio(dia, { produtos, pares }, diaBase = null) {
  const nossos = new Map(produtos.map(p => {
    const u = ultimo('polvo', p.id, dia);
    return [p.id, { ...p, nome: u?.nome || p.nome, preco: u?.preco ?? null, desde: u?.dia }];
  }));
  const idade = d => (Date.parse(dia) - Date.parse(d)) / 864e5;
  const linhas = pares.map(par => {
    const nosso = nossos.get(par.idPolvo);
    const u = ultimo(par.loja, par.ref, dia);
    const deles = u && { nome: u.nome || par.produtoLoja, preco: u.preco, disponivel: u.disponivel, desde: u.dia };
    const antes = diaBase ? ultimo(par.loja, par.ref, diaBase) : null;
    const manual = !LOJAS[par.loja];
    // Preço anotado velho fica fora da conta até a pesquisa ser refeita.
    const vencida = manual && !!u && idade(u.dia) > VALIDADE_PESQUISA;
    const c = vencida ? { dif: null, base: `pesquisa vencida (${ddmm(u.dia)})` } : comparar(par.tipo, nosso, deles);
    if (manual && u && !vencida) c.base += ` (anotado ${ddmm(u.dia)})`;
    return {
      par, loja: par.lojaNome, categoria: nosso.categoria, nosso, deles, manual, vencida,
      sumiu: !manual && !!u && u.nome == null, emFalta: !manual && !!u && u.nome != null && !u.disponivel,
      antes: antes?.preco ?? null, ...c
    };
  });
  // Lojas na ordem: pesquisa manual (nosso porte) primeiro, depois as do site.
  const lojas = [...new Set(pares.map(p => p.loja))].sort((a, b) => (LOJAS[a] ? 1 : 0) - (LOJAS[b] ? 1 : 0));
  const pesquisas = lojas.filter(k => !LOJAS[k]).map(k => {
    const ls = linhas.filter(l => l.par.loja === k);
    const datas = ls.map(l => l.deles?.desde).filter(Boolean).sort();
    return { nome: nomeLoja(k), itens: ls.length, anotados: datas.length, ultima: datas.at(-1) || null,
      vencida: !!datas.length && ls.every(l => !l.deles || l.vencida) };
  });
  const comparados = linhas.filter(l => l.dif != null);
  const media = ls => ls.length ? ls.reduce((s, l) => s + l.dif, 0) / ls.length : null;
  const grupo = ls => ({ n: ls.length, media: media(ls) });
  // Mesmo produto primeiro (é onde dá para agir), depois a maior diferença.
  const ordem = sinal => (a, b) => (a.par.tipo === 'mesmo' ? 0 : 1) - (b.par.tipo === 'mesmo' ? 0 : 1) || sinal * (b.dif - a.dif);
  return {
    dia, diaBase, linhas, pesquisas,
    produtos: produtos.length,
    // O índice de cada loja separa "mesmo produto" de "similar": marca
    // diferente tem qualidade diferente e distorce a média.
    porLoja: lojas.map(k => {
      const ls = comparados.filter(l => l.par.loja === k);
      const datas = ls.map(l => l.deles.desde).sort();
      return { nome: nomeLoja(k), manual: !LOJAS[k], pesquisa: LOJAS[k] ? null : datas.at(-1) || null,
        mesmo: grupo(ls.filter(l => l.par.tipo === 'mesmo')), similar: grupo(ls.filter(l => l.par.tipo !== 'mesmo')) };
    }).filter(g => g.mesmo.n + g.similar.n),
    porCategoria: [...new Set(comparados.map(l => `${l.categoria} x ${l.loja}`))].map(nome =>
      ({ nome, ...grupo(comparados.filter(l => `${l.categoria} x ${l.loja}` === nome)) })).sort((a, b) => b.media - a.media),
    caros: comparados.filter(l => l.dif > MARGEM_EMPATE).sort(ordem(1)),
    baratos: comparados.filter(l => l.dif < -MARGEM_EMPATE).sort(ordem(-1)),
    empates: comparados.filter(l => Math.abs(l.dif) <= MARGEM_EMPATE),
    semComparacao: linhas.filter(l => l.dif == null && l.deles?.preco != null && l.nosso?.preco != null),
    mudancas: linhas.filter(l => l.antes != null && l.deles?.preco != null && Math.abs(l.deles.preco / l.antes - 1) >= 0.02)
      .sort((a, b) => a.deles.preco / a.antes - b.deles.preco / b.antes),
    // O mesmo produto do concorrente pode estar em dois pares: aparece uma vez.
    emFalta: linhas.filter((l, i) => (l.sumiu || l.emFalta) &&
      linhas.findIndex(o => o.par.loja === l.par.loja && o.par.ref === l.par.ref) === i)
  };
}

const reais = v => v == null ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\s/g, ' ');
const pct = d => d == null ? '—' : (d > 0 ? '+' : d < 0 ? '−' : '') + Math.abs(Math.round(d * 100)) + '%';
const curto = (s, n = 42) => { s = String(s || ''); return s.length > n ? s.slice(0, n - 1).trim() + '…' : s; };

/* Resumo do WhatsApp. Curto de propósito: a mensagem longa chegou cortada
   perto de 740 caracteres (o WhatsApp esconde o resto atrás de "Ler mais"
   ou o CallMeBot corta), e o link do relatório ficava no fim. Agora o link
   vem logo no começo e as listas encolhem até caber em MAX_WHATS.        */
const MAX_WHATS = Number(process.env.CONCORRENCIA_WHATS_MAX || 700);

function textoRelatorio(r) {
  const topo = [`*Preços da concorrência* — ${ddmm(r.dia)}`];
  if (r.link) topo.push(`Relatório completo e PDF: ${r.link}`);
  topo.push('');
  const posicao = g => Math.abs(g.media) <= MARGEM_EMPATE ? 'empatados'
    : `*${Math.abs(Math.round(g.media * 100))}% ${g.media > 0 ? 'acima' : 'abaixo'}*`;
  for (const g of r.porLoja) {
    const ps = [];
    if (g.mesmo.n) ps.push(`mesmo produto ${posicao(g.mesmo)} (${g.mesmo.n})`);
    if (g.similar.n) ps.push(`similares ${posicao(g.similar)} (${g.similar.n})`);
    topo.push(`${g.nome}${g.pesquisa ? ` (pesquisa de ${ddmm(g.pesquisa)})` : ''}: ${ps.join(', ')}.`);
  }

  const linha = l => `• ${curto(l.nosso.nome, 30)}: ${reais(l.nosso.preco)} x ${reais(l.deles.preco)} ${l.loja} (${pct(l.dif)})`;
  const mesmo = ls => ls.filter(l => l.par.tipo === 'mesmo'), similar = ls => ls.filter(l => l.par.tipo !== 'mesmo');
  const listas = [
    { titulo: '*Mais caros (mesmo produto):*', itens: mesmo(r.caros), n: 5, min: 1 },
    { titulo: '*Similares bem mais caros:*', itens: similar(r.caros), n: 2, min: 0 },
    { titulo: '*Mais baratos (dá para subir?):*', itens: r.baratos, n: 3, min: 1 }
  ];

  const rodape = [];
  if (r.diaBase) {
    const baixou = r.mudancas.filter(l => l.deles.preco < l.antes).length, subiu = r.mudancas.length - baixou;
    rodape.push(`*Desde ${ddmm(r.diaBase)}:* ` + (r.mudancas.length
      ? `${baixou} ${baixou === 1 ? 'baixou' : 'baixaram'} e ${subiu} ${subiu === 1 ? 'subiu' : 'subiram'} na concorrência.`
      : 'a concorrência não mexeu nos preços.'));
  }
  if (r.emFalta.length) {
    rodape.push(`*Em falta no concorrente:* ${r.emFalta.length} ${r.emFalta.length === 1 ? 'item' : 'itens'} (lista no relatório).`);
  }
  for (const p of r.pesquisas || []) {
    if (!p.anotados) rodape.push(`_Pesquisa ${p.nome}: ainda sem preços anotados na planilha._`);
    else if (p.vencida) rodape.push(`_Pesquisa ${p.nome}: vencida (última em ${ddmm(p.ultima)}), hora de refazer._`);
  }
  if (r.falhas && Object.keys(r.falhas).length) {
    rodape.push(`_Sem leitura hoje: ${Object.keys(r.falhas).map(nomeLoja).join(', ')} (vale o último preço)._`);
  }
  if (!r.link && r.pdf) rodape.push(`Relatório completo: ${path.basename(r.pdf)} (pasta ${path.basename(path.dirname(r.pdf))}).`);

  const montar = () => [...topo,
    ...listas.filter(x => x.itens.length && x.n).flatMap(x => ['', x.titulo, ...x.itens.slice(0, x.n).map(linha)]),
    ...(rodape.length ? ['', ...rodape] : [])].join('\n');
  // Até caber, tira linhas da lista menos importante primeiro: similares,
  // depois mais baratos e, por último, mais caros no mesmo produto.
  let texto = montar();
  while (texto.length > MAX_WHATS) {
    const lista = [listas[1], listas[2], listas[0]].find(x => Math.min(x.n, x.itens.length) > x.min);
    if (!lista) break;
    lista.n = Math.min(lista.n, lista.itens.length) - 1;
    texto = montar();
  }
  return texto;
}

function textoQuedas(lista) {
  const linhas = lista.slice(0, 8).map(q =>
    `• ${q.par.lojaNome}: ${curto(q.nome)} de ${reais(q.antes)} para *${reais(q.agora)}* (${pct(q.agora / q.antes - 1)}). ` +
    `O nosso: ${reais(q.nosso)}.`);
  return [`*Concorrência baixou preço*`, ...linhas, lista.length > 8 ? `…e mais ${lista.length - 8}.` : ''].filter(Boolean).join('\n');
}

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* HTML do relatório. web: versão da página (cabe no celular, fora do Google,
   botão de salvar em PDF); a impressão continua igual à do PDF. data-rotulo
   vira o rótulo da célula quando a tabela empilha no celular.              */
function htmlRelatorio(r, { web = false } = {}) {
  const tabela = (titulo, ls, extra = '') => !ls.length ? '' : `
    <h2>${esc(titulo)} <small>(${ls.length})</small></h2>${extra}
    <table><thead><tr><th>Categoria</th><th>Nosso produto</th><th class="n">Nosso</th><th>Concorrente</th>
      <th class="n">Deles</th><th class="n">Diferença</th><th>Base</th></tr></thead><tbody>
    ${ls.map(l => `<tr><td class="cat">${esc(l.categoria)}</td><td class="prod">${esc(l.nosso.nome)}</td><td class="n" data-rotulo="Nosso">${reais(l.nosso.preco)}</td>
      <td class="prod">${esc(l.loja)}: ${l.par.link ? `<a href="${esc(l.par.link)}">${esc(l.deles?.nome)}</a>` : esc(l.deles?.nome)}${l.par.tipo === 'similar' ? ' <i>(similar)</i>' : ''}</td>
      <td class="n" data-rotulo="Deles">${reais(l.deles?.preco)}</td><td class="n ${l.dif > MARGEM_EMPATE ? 'ruim' : l.dif < -MARGEM_EMPATE ? 'bom' : ''}" data-rotulo="Diferença">${pct(l.dif)}</td>
      <td class="base">${esc(l.base)}</td></tr>`).join('')}
    </tbody></table>`;
  const indices = r.porLoja.flatMap(g => [['mesmo produto', g.mesmo], ['similares', g.similar]]
    .filter(([, x]) => x.n).map(([rotulo, x]) =>
      `<div class="card"><b>${pct(x.media)}</b><span>Polvo x ${esc(g.nome)}, ${rotulo}<br>${x.n} produtos${g.pesquisa ? `, pesquisa de ${ddmm(g.pesquisa)}` : ''}</span></div>`)).join('');
  const categorias = !r.porCategoria.length ? '' : `<h2>Por categoria</h2><table><thead><tr><th>Categoria x concorrente</th>
    <th class="n">Produtos</th><th class="n">Polvo em média</th></tr></thead><tbody>${r.porCategoria.map(g =>
      `<tr><td class="prod">${esc(g.nome)}</td><td class="n" data-rotulo="Produtos">${g.n}</td><td class="n ${g.media > MARGEM_EMPATE ? 'ruim' : g.media < -MARGEM_EMPATE ? 'bom' : ''}" data-rotulo="Polvo em média">${pct(g.media)}</td></tr>`).join('')}</tbody></table>`;
  const mudancas = !r.mudancas.length ? '' : `<h2>Mudanças na concorrência desde ${ddmm(r.diaBase)} <small>(${r.mudancas.length})</small></h2>
    <table><thead><tr><th>Concorrente</th><th>Produto</th><th class="n">Antes</th><th class="n">Agora</th><th class="n">Variação</th><th class="n">O nosso</th></tr></thead><tbody>
    ${r.mudancas.map(l => `<tr><td class="cat">${esc(l.loja)}</td><td class="prod">${esc(l.deles.nome)}</td><td class="n" data-rotulo="Antes">${reais(l.antes)}</td><td class="n" data-rotulo="Agora">${reais(l.deles.preco)}</td>
      <td class="n" data-rotulo="Variação">${pct(l.deles.preco / l.antes - 1)}</td><td class="n" data-rotulo="O nosso">${reais(l.nosso.preco)}</td></tr>`).join('')}</tbody></table>`;
  const falta = !r.emFalta.length ? '' : `<h2>Em falta ou fora do site do concorrente <small>(${r.emFalta.length})</small></h2>
    <p>Chance de venda: quem compra lá não acha esses itens.</p><ul>${r.emFalta.map(l =>
      `<li>${esc(l.loja)}: ${esc(l.deles?.nome || l.par.produtoLoja)} — ${l.sumiu ? 'saiu do site' : 'sem estoque'} (nosso: ${esc(l.nosso.nome)}, ${reais(l.nosso.preco)})</li>`).join('')}</ul>`;
  const falhas = (r.falhas && Object.keys(r.falhas).length
    ? `<p class="aviso">Sem leitura nesta coleta: ${esc(Object.keys(r.falhas).map(nomeLoja).join(', '))}. Nesses, vale o último preço conhecido.</p>` : '') +
    (r.pesquisas || []).filter(p => !p.anotados || p.vencida).map(p => `<p class="aviso">Pesquisa ${esc(p.nome)}: ${!p.anotados
      ? 'ainda sem preços anotados na planilha (colunas "Preço anotado" e "Data da anotação").'
      : `vencida (última em ${ddmm(p.ultima)}, mais de ${VALIDADE_PESQUISA} dias); fica fora da conta até ser refeita.`}</p>`).join('');
  const cabecaWeb = web ? '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="robots" content="noindex, nofollow">' : '';
  const cssWeb = web ? `
  @media screen { body { max-width: 1200px; margin: 0 auto; padding: 20px 16px; font-size: 13px; background: #fff; } }
  .topo { display: flex; align-items: center; gap: 12px; }
  .imprimir { margin-left: auto; background: #7b2fe3; color: #fff; border: 0; border-radius: 8px; padding: 9px 14px; font: inherit; font-weight: 600; cursor: pointer; }
  @media print { .imprimir { display: none; } }
  @media screen and (max-width: 760px) {
    body { font-size: 14px; padding: 14px 12px; }
    .topo { flex-wrap: wrap; } h1 { font-size: 20px; } .imprimir { margin-left: 0; width: 100%; }
    .cards { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .card { min-width: 0; padding: 8px 10px; flex-direction: column; align-items: flex-start; gap: 2px; } .card b { font-size: 20px; } .card span { font-size: 12px; }
    thead { display: none; }
    table, tbody, td { display: block; }
    tr { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 14px; padding: 10px 0; border-bottom: 1px solid #e3e7ee; }
    td { border: 0; padding: 0; } td.prod { flex-basis: 100%; } td.cat, td.base { color: #667; font-size: 12px; }
    td.n { text-align: left; } td.n::before { content: attr(data-rotulo) ": "; color: #667; font-weight: normal; }
  }` : '';
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">${cabecaWeb}<title>Preços da concorrência ${ddmm(r.dia)}</title>
<style>
  @page { size: A4 landscape; margin: 12mm; }
  body { font: 10.5px/1.35 'Segoe UI', Arial, sans-serif; color: #1d2433; }
  h1 { font-size: 20px; margin: 0 0 2px; } h2 { font-size: 14px; margin: 18px 0 6px; break-after: avoid; }
  h2 small { color: #667; font-weight: normal; } .sub { color: #556; margin: 0 0 12px; }
  .cards { display: flex; gap: 10px; } .card { border: 1px solid #d5dbe5; border-radius: 8px; padding: 8px 14px; display: flex; gap: 10px; align-items: center; }
  .card b { font-size: 22px; } .card span { color: #556; }
  table { width: 100%; border-collapse: collapse; } th, td { text-align: left; padding: 3px 6px; border-bottom: 1px solid #e3e7ee; vertical-align: top; }
  th { background: #f1f4f8; font-weight: 600; } tr { break-inside: avoid; } .n { text-align: right; white-space: nowrap; }
  .ruim { color: #b42318; font-weight: 600; } .bom { color: #067647; font-weight: 600; }
  a { color: inherit; } .aviso { background: #fff4e5; padding: 6px 10px; border-radius: 6px; }
  footer { margin-top: 16px; color: #667; font-size: 9px; }${cssWeb}
</style></head><body>
<div class="topo"><h1>Preços da concorrência — ${ddmm(r.dia)}/${r.dia.slice(0, 4)}</h1>${web ? '<button class="imprimir" onclick="print()">Salvar PDF</button>' : ''}</div>
<p class="sub">Curva A do Atacado Polvo (${r.produtos} produtos) contra ${esc(r.porLoja.map(g => g.nome).join(' e ') || 'os concorrentes')}.
  Diferença positiva = o nosso está mais caro.</p>
<div class="cards">${indices}</div>${falhas}
${tabela('Mais caros que o concorrente', r.caros)}
${tabela('Mais baratos que o concorrente (espaço para subir?)', r.baratos)}
${tabela('Empatados (até 3%)', r.empates)}
${categorias}${mudancas}${falta}
${tabela('Sem comparação (embalagem diferente ou pesquisa vencida; conferir na planilha)', r.semComparacao)}
<footer>Jale: preços lidos no site, sem login, à vista e sem frete (promoção vale quando aparece no site). ${esc(r.pesquisas?.map(p => p.nome).join(', ') || '')}${r.pesquisas?.length ? ': preços anotados pela equipe (orçamento ou visita), na data indicada. ' : ''}"Mesmo" = mesmo produto e embalagem;
"similar" = outra marca, comparada pelo preço por metro, litro, kg, folha ou unidade quando dá. Pares em concorrencia/pares.csv.</footer>
</body></html>`;
}

async function gerarPdf(r) {
  const pasta = process.env.CONCORRENCIA_PDF_PASTA;
  if (!pasta) return null;
  return imprimirPdf(htmlRelatorio(r), path.join(pasta, `Preços da concorrência ${r.dia}.pdf`));
}

/* ---- Página no GitHub Pages (criptografada) ------------------------------------------

   Vai no mesmo repositório da lista de licitações (público), na pasta
   PASTA_PAGINA. O relatório mostra a nossa estratégia de preço, então a
   página publicada é cifrada (server/pagina-cifrada.js); a chave
   (CONCORRENCIA_CHAVE) vai no link do WhatsApp depois do "#".             */

const PASTA_PAGINA = 'precos';

/* Devolve o link com a chave, ou null se desligado (sem repositório, link
   ou chave válida: nunca publica o relatório aberto). Lança erro.        */
async function publicarPagina(r) {
  return publicarCifrada({
    repo: process.env.CONCORRENCIA_PAGINA_REPO || process.env.LICITACOES_PAGINA_REPO,
    base: process.env.CONCORRENCIA_LINK,
    chave: process.env.CONCORRENCIA_CHAVE,
    pasta: PASTA_PAGINA,
    html: htmlRelatorio(r, { web: true })
  });
}

/* ---- Rodada ----------------------------------------------------------------------- */

async function rodar({ avisar = true, forcarRelatorio = false } = {}) {
  const dia = hoje();
  const planilha = lerPares();
  for (const a of planilha.avisos) console.warn(`[concorrencia] ${a}`);
  const rodada = db.prepare('INSERT INTO concorrencia_rodadas (dia, pares) VALUES (?, ?)')
    .run(dia, planilha.pares.length).lastInsertRowid;
  try {
    const coleta = await coletar(dia, planilha);
    if ((coleta.falhas.polvo || []).length >= planilha.produtos.length) {
      throw new Error(`não consegui ler os preços da nossa loja (${coleta.falhas.polvo[0]})`);
    }

    let alertas = 0;
    const qs = quedas(dia, planilha);
    if (qs.length && avisar && await mandarWhats(textoQuedas(qs))) {
      const marcar = db.prepare('UPDATE concorrencia_precos SET alertado = 1 WHERE dia = ? AND loja = ? AND ref = ?');
      for (const q of qs) marcar.run(dia, q.par.loja, q.par.ref);
      alertas = qs.length;
    }

    let relatorio = null, mandou = false;
    if (forcarRelatorio || relatorioPendente(dia)) {
      relatorio = montarRelatorio(dia, planilha, ultimoRelatorio()?.dia);
      relatorio.falhas = coleta.falhas;
      try { relatorio.pdf = await gerarPdf(relatorio); } catch (e) { console.warn(`[concorrencia] PDF falhou: ${e.message}`); }
      if (avisar) {
        try { relatorio.link = await publicarPagina(relatorio); } catch (e) { console.warn(`[concorrencia] página falhou: ${e.message}`); }
      }
      relatorio.texto = textoRelatorio(relatorio);
      // Sem WhatsApp configurado, o PDF já conta como relatório entregue.
      if (avisar) mandou = await mandarWhats(relatorio.texto) || (!process.env.LICITACOES_WHATS && !!relatorio.pdf);
    }

    const nFalhas = Object.values(coleta.falhas).reduce((s, f) => s + f.length, 0);
    db.prepare(`UPDATE concorrencia_rodadas SET fim = datetime('now'), situacao = 'ok', lidos = ?, falhas = ?,
                 alertas = ?, relatorio = ?, mensagem = ? WHERE id = ?`)
      .run(coleta.lidos, nFalhas, alertas, mandou ? 1 : 0,
        nFalhas ? Object.entries(coleta.falhas).map(([k, f]) => `${k}: ${f[0]}`).join('; ').slice(0, 500) : null, rodada);
    return { dia, pares: planilha.pares.length, produtos: planilha.produtos.length, lidos: coleta.lidos, anotados: coleta.anotados,
      falhas: coleta.falhas, quedas: qs, alertas, relatorio, mandou };
  } catch (e) {
    db.prepare(`UPDATE concorrencia_rodadas SET fim = datetime('now'), situacao = 'erro', mensagem = ? WHERE id = ?`)
      .run(String(e.message).slice(0, 500), rodada);
    throw e;
  }
}

module.exports = { rodar, lerPares, embalagem, comparar, montarRelatorio, textoRelatorio, htmlRelatorio, paginaCifrada, publicarPagina, LOJAS };

/* ---- Terminal ------------------------------------------------------------------------ */

async function principal() {
  const args = process.argv.slice(2);
  const avisar = !args.includes('--sem-aviso');
  let r;
  try {
    r = await rodar({ avisar, forcarRelatorio: args.includes('--relatorio') });
  } catch (e) {
    if (avisar) await mandarWhats(`*Robô de preços:* a coleta falhou (${String(e.message).slice(0, 150)}). ` +
      'Ele tenta de novo na próxima; se repetir, confira a internet do PC.').catch(() => false);
    throw e;
  }
  console.log(`${r.lidos} preços lidos nos sites, ${r.anotados} anotados na planilha (${r.produtos} produtos nossos, ${r.pares} pares), ` +
    `${r.quedas.length} quedas na concorrência (${r.alertas} avisadas).`);
  for (const [loja, f] of Object.entries(r.falhas)) console.log(`Falhas em ${nomeLoja(loja)}: ${f.length} (${f[0]})`);
  if (r.relatorio) {
    console.log(`\nRelatório ${r.mandou ? 'enviado' : 'gerado (não enviado)'}:\n\n${r.relatorio.texto}`);
    if (r.relatorio.pdf) console.log(`\nPDF: ${r.relatorio.pdf}`);
  } else {
    const u = ultimoRelatorio();
    console.log(`Relatório: o último foi em ${u ? ddmm(u.dia) : '?'}; o próximo sai ${DIAS_RELATORIO} dias depois (ou use --relatorio).`);
  }
}

if (require.main === module) {
  require('./rodadas').registrarRodada('concorrencia', principal)
    .catch(e => { console.error(e.message); process.exit(1); });
}

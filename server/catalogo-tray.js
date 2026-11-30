/* =========================================================================
   Catálogo da loja na Tray — o que o Polvo vende de verdade.

   Usado pelo robô de licitações (server/licitacoes.js) para dizer se um item
   de edital é "nosso" e qual produto da loja corresponde a ele. Vem da API
   pública da vitrine da Tray (/web_api/products, a mesma que o tema usa;
   sem login, 50 por página). A cada rodada baixa de novo e grava uma cópia
   em dados/catalogo-tray.json: se a Tray estiver fora, usa a última cópia.

   Como compara (casar):
   - edital e produto passam por palavras(): sem acento, sem número, sem
     "de/para/com", sem prefixo "LOTE 21 -", abreviação expandida (cx, pct);
   - a 1ª palavra do item ("detergente") tem que ser a 1ª de algum produto;
   - se ela sozinha não diz o produto (GENERICAS: papel, saco, copo...), uma
     das 3 palavras seguintes também tem que estar nesse produto ("papel
     higiênico" casa, "papel de presente" não);
   - se não achou pela 1ª palavra, vale um produto que tenha a 1ª e a 2ª em
     qualquer posição ("toalha interfolha" → "Papel Toalha Interfolha").
   Palavras comparadas pelos 8 primeiros caracteres, sem plural.

   Variáveis: TRAY_LOJA_URL (https://www.atacadopolvo.com.br),
              CATALOGO_TRAY (arquivo da cópia; os testes apontam outro).
   ========================================================================= */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const URL_LOJA = (process.env.TRAY_LOJA_URL || 'https://www.atacadopolvo.com.br').replace(/\/+$/, '');
const ARQUIVO = process.env.CATALOGO_TRAY || path.join(__dirname, '..', 'dados', 'catalogo-tray.json');

const normalizar = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/&amp;/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();

const ABREVIACOES = { cx: 'caixa', pct: 'pacote', fd: 'fardo', hig: 'higienico', desc: 'descartavel',
  descart: 'descartavel', liq: 'liquido', bco: 'branco' };
// Nome que o edital usa para o que a loja chama de outro jeito.
const SINONIMOS = { odorizador: 'aromatizador', desodorizador: 'aromatizador', desodorizante: 'aromatizador',
  borrifador: 'pulverizador' };
// O mesmo, para expressões (texto já normalizado). A loja diz "Saco Alvejado"
// e "Pano ... Alvejado" para pano de chão, "Pano Flanela", "Esponja de Aço".
const FRASES = [
  [/\bpanos? (de |para )?chao\b/g, 'pano alvejado'],
  [/\b(la|palha) de aco\b/g, 'esponja aco'],
  [/\besponjas? dupla face\b/g, 'esponja multiuso'],
  [/\bmascaras? descartave(l|is)\b/g, 'mascara tripla'],
  [/(^| )(?<!pano )flanelas?\b/g, '$1pano flanela']
];
const VAZIAS = new Set(['de', 'da', 'do', 'das', 'dos', 'para', 'p', 'c', 'com', 'sem', 'e', 'em', 'a', 'o',
  'kit', 'par', 'jogo', 'conjunto', 'tipo', 'unidade', 'un', 'und', 'material', 'cor', 'marca', 'ref']);
const PREFIXO = /^((lote|item|grupo|cod(igo)?( [a-z]+)?) )?\d+[a-z]?( especificacao)? /;

// Primeira palavra que sozinha não diz o produto.
const GENERICAS = new Set(['papel', 'saco', 'copo', 'pano', 'caixa', 'refil', 'porta', 'fita', 'pote', 'tampa',
  'rolo', 'bobina', 'cabo', 'pasta', 'plastico', 'embalagem', 'gel', 'bloco', 'protetor', 'aparelho', 'mata',
  'anti', 'suporte', 'disco', 'placa', 'spray', 'espuma', 'borracha', 'escova', 'filtro', 'agua', 'limpa',
  'colher', 'garfo', 'faca', 'prato', 'bandeja', 'oleo', 'lenco', 'toalha', 'frasco', 'marcador', 'etiqueta',
  'pedra', 'tela', 'valvula', 'gancho', 'capa', 'fio', 'corda', 'lona', 'carrinho', 'pedal', 'mangueira',
  'extensao', 'oculos', 'bota', 'caneta', 'lapis', 'peneira', 'vinagre', 'cola', 'tesoura',
  'aerosol', 'liquido', 'super', 'mega', 'pa', 'palito', 'acido', 'adesivo', 'espremedor', 'acendedor',
  'espatula', 'quadro', 'isca', 'vaso', 'folha', 'panela', 'kit']);

// Palavra que não serve para confirmar a cabeça genérica: "copo de vidro
// transparente" não vira copo descartável só porque o produto é transparente.
const FRACAS = new Set(['tampa', 'plastico', 'plastica', 'branco', 'branca', 'transparente', 'grande', 'pequeno',
  'pequena', 'medio', 'media', 'liquido', 'resistente', 'cabo', 'longo', 'curto', 'uso', 'geral',
  'novo', 'nova', 'qualidade', 'primeira', 'simples', 'comum', 'unitario', 'embalagem', 'pacote', 'caixa',
  'rolo', 'celulose', 'preto', 'preta', 'azul', 'verde', 'amarelo', 'colorido', 'reforcado', 'mesa']);
// Material que o item exige: produto de outro material não serve ("garfo de
// inox" não é o garfo descartável; "espátula de silicone" não é a de inox).
// O do cabo não conta: "vassoura com cabo de madeira" é uma vassoura.
const RE_MATERIAL = /(?<!\bcabos? (de |em )?)\b(inox|aco|vidro|porcelana|ceramica|silicone|madeira|aluminio)\b/g;
// Produto com uma destas palavras só serve para item que também a tenha:
// "álcool em gel 70%" é o bactericida, não o "Álcool em Gel Acendedor".
const EXCLUSIVAS = ['acendedor', 'piscina'];

const palavras = s => FRASES.reduce((t, [re, por]) => t.replace(re, por), normalizar(s).replace(PREFIXO, ''))
  .split(' ')
  .map(w => SINONIMOS[ABREVIACOES[w] || w] || ABREVIACOES[w] || w)
  .filter(w => w.length > 1 && !VAZIAS.has(w) && !/^\d/.test(w));

// "higienicos" e "higienico", "vidros" e "vidro": mesmo radical.
const radical = w => (w.length > 4 ? w.replace(/(oes|aes|es|s)$/, '') : w).slice(0, 8);

/* ---- Índice ------------------------------------------------------------------ */

function indice(produtos) {
  const porCabeca = new Map();   // radical da 1ª palavra -> produtos
  const porRadical = new Map();  // qualquer radical -> produtos
  for (const p of produtos) {
    const ws = palavras(p.nome);
    if (!ws.length) continue;
    const item = { nome: p.nome, ordem: ws.map(radical), radicais: new Set(ws.map(radical)) };
    const cabeca = radical(ws[0]);
    if (!porCabeca.has(cabeca)) porCabeca.set(cabeca, []);
    porCabeca.get(cabeca).push(item);
    for (const r of item.radicais) {
      if (!porRadical.has(r)) porRadical.set(r, []);
      porRadical.get(r).push(item);
    }
  }
  return { porCabeca, porRadical, total: produtos.length };
}

/** Nome do produto da loja que corresponde ao item do edital, ou null. */
function casar(idx, descricao) {
  const todas = palavras(descricao);
  const ws = todas.slice(0, 6);
  if (!ws.length) return null;
  const [r1, ...resto] = ws.map(radical);
  const generica = GENERICAS.has(ws[0]) || GENERICAS.has(ws[0].replace(/s$/, ''));
  // Palavras que dizem o produto depois da cabeça (sem repetir a cabeça nem
  // as fracas): "saco plástico para lixo" -> ["lixo"].
  const fortes = resto.slice(0, 3).filter(r => r !== r1 && !FRACAS.has(r));
  const inicio = FRASES.reduce((t, [re, por]) => t.replace(re, por), normalizar(descricao).replace(PREFIXO, ''))
    .split(' ').slice(0, 12).join(' ');
  const materiais = [...new Set((inicio.match(RE_MATERIAL) || []))];
  const itemTem = new Set(todas.map(radical));
  const serve = p => materiais.every(m => p.radicais.has(m)) &&
    EXCLUSIVAS.every(x => !p.radicais.has(radical(x)) || itemTem.has(radical(x)));

  const mesmos = (idx.porCabeca.get(r1) || []).filter(serve);
  if (mesmos.length) {
    // Cabeça genérica: uma das 2 primeiras palavras fortes tem que estar no
    // produto ("refil para esfregão mop" acha "Refil Mop").
    const confirma = fortes.slice(0, 2);
    const candidatos = generica ? mesmos.filter(p => confirma.some(r => p.radicais.has(r))) : mesmos;
    // O que tem mais palavras em comum com o item vem primeiro.
    const nota = p => resto.filter(r => p.radicais.has(r)).length;
    if (candidatos.length) return candidatos.reduce((a, b) => (nota(b) > nota(a) ? b : a)).nome;
  }

  // Outra ordem: "toalha interfolha" em "Papel Toalha Interfolha". Só quando
  // a cabeça do item é a 2ª palavra do produto (em "Pasta Plástica Folha
  // Ofício A4" a folha é detalhe da pasta) e com as duas palavras fortes
  // seguintes (ou a única que houver).
  if (fortes.length) {
    const exigidas = [r1, ...fortes.slice(0, 2)];
    const achado = (idx.porRadical.get(r1) || []).find(p =>
      p.ordem[1] === r1 && serve(p) && exigidas.every(r => p.radicais.has(r)));
    if (achado) return achado.nome;
  }
  return null;
}

/* ---- Download ---------------------------------------------------------------- */

async function baixar() {
  const produtos = [];
  for (let pagina = 1; pagina <= 100; pagina++) {
    const r = await fetch(`${URL_LOJA}/web_api/products?limit=50&page=${pagina}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(30 * 1000)
    });
    if (!r.ok) throw new Error(`Tray respondeu ${r.status} no catálogo`);
    // A vitrine da Tray responde em ISO-8859-1.
    const j = JSON.parse(new TextDecoder('latin1').decode(await r.arrayBuffer()));
    for (const { Product: p } of j.Products || []) {
      if (p && p.name) produtos.push({ id: String(p.id), nome: String(p.name).slice(0, 200) });
    }
    if (!j.Products?.length || pagina * 50 >= Number(j.paging?.total || 0)) break;
    await new Promise(ok => setTimeout(ok, 200));
  }
  if (!produtos.length) throw new Error('catálogo da Tray veio vazio');
  fs.mkdirSync(path.dirname(ARQUIVO), { recursive: true });
  fs.writeFileSync(ARQUIVO, JSON.stringify(produtos));
  return produtos;
}

/** Índice do catálogo: baixado agora, ou a última cópia; null se nenhum dos dois. */
async function carregar(log = console.warn) {
  try {
    return { ...indice(await baixar()), origem: 'tray' };
  } catch (e) {
    try {
      const copia = JSON.parse(fs.readFileSync(ARQUIVO, 'utf8'));
      log(`[catalogo] ${e.message}; usando a cópia de ${fs.statSync(ARQUIVO).mtime.toLocaleDateString('pt-BR')}`);
      return { ...indice(copia), origem: 'copia' };
    } catch {
      log(`[catalogo] ${e.message} e sem cópia local; os itens ficam pela lista de tipos`);
      return null;
    }
  }
}

module.exports = { carregar, indice, casar, palavras };

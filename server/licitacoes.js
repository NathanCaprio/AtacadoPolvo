/* =========================================================================
   Robô de licitações — compras públicas abertas que o Polvo pode vender.

   Fonte única: o PNCP (Portal Nacional de Contratações Públicas). Pela Lei
   14.133 todo órgão publica lá a compra, mesmo quando a disputa roda em
   outro portal (Portal de Compras Públicas, Pregão Banrisul, Compras RS...).
   A API de consulta é pública, sem login: https://pncp.gov.br/api/consulta

   Como funciona uma rodada:
   1. Lê todas as compras com proposta aberta na UF (pregão, dispensa,
      concorrência), página a página.
   2. Fica com as que têm cara de produto de limpeza no objeto (TIPOS e
      PALAVRAS_OBJETO) e descarta serviço (IGNORAR_OBJETO: dedetização,
      mão de obra, caixa d'água...).
   3. Abre os itens de cada uma e conta quantos são coisa que vendemos e
      quantos são reservados a ME/EPP (exclusivo ou cota reservada).
   4. Grava em licitacoes (server/db.js) sem perder a situação que o painel
      deu; manda no WhatsApp as novas que têm item nosso.

   Onde mexer:
       TIPOS            o que vendemos (um item conta como "nosso" se casar)
       PALAVRAS_OBJETO  palavras do objeto que puxam a compra para análise
       IGNORAR_OBJETO   o que nunca interessa (serviço)

   Variáveis:
       LICITACOES_UF              UF (RS)
       LICITACOES_AUTO=1          o servidor busca sozinho (sem isso, só pelo
                                  botão do painel ou npm run licitacoes)
       LICITACOES_INTERVALO_HORAS de quanto em quanto tempo (24)
       LICITACOES_WHATS           fone:chave do CallMeBot, vírgula entre
                                  vários (5551999990000:123456)
       LICITACOES_PDF_PASTA       salva ali o PDF do dia (server/licitacoes-pdf.js)
       LICITACOES_PAGINA_REPO     publica a lista no GitHub Pages (clone local)
       LICITACOES_LISTA_LINK      link da página, no fim do aviso
       PNCP_URL, LICITACOES_WHATS_URL, LICITACOES_PAUSA_MS   para os testes

   Uso no terminal:
       npm run licitacoes                     busca e avisa no WhatsApp
       npm run licitacoes -- --sem-aviso      busca sem mandar nada
       npm run licitacoes -- --teste-whats    só manda uma mensagem de teste
   ========================================================================= */

'use strict';

const { db } = require('./db');
const catalogo = require('./catalogo-tray');
const pdf = require('./licitacoes-pdf');

const URL_PNCP = (process.env.PNCP_URL || 'https://pncp.gov.br/api').replace(/\/+$/, '');
const URL_WHATS = process.env.LICITACOES_WHATS_URL || 'https://api.callmebot.com/whatsapp.php';
const UF = String(process.env.LICITACOES_UF || 'RS').toUpperCase();
const PAUSA_MS = Number(process.env.LICITACOES_PAUSA_MS ?? 500);   // gentileza com o PNCP
const POR_PAGINA = 50;

// 6 pregão eletrônico, 8 dispensa, 7 pregão presencial, 4 concorrência eletrônica.
const MODALIDADES = [6, 8, 7, 4];

// Rodada que ficou "rodando" porque o processo caiu no meio. Só as de mais de
// 1 h: o servidor e o npm run licitacoes podem estar rodando ao mesmo tempo.
db.prepare(`UPDATE licitacoes_buscas SET situacao = 'erro', mensagem = 'interrompida (o processo parou no meio)'
             WHERE situacao = 'rodando' AND inicio < datetime('now', '-1 hour')`).run();

// Reservado a ME/EPP no PNCP: 1 = participação exclusiva, 3 = cota reservada.
const BENEFICIO_ME_EPP = new Set([1, 3]);

/* ---- Vocabulário ------------------------------------------------------------
   Tudo comparado depois de normalizar(): minúsculo, sem acento, só letras e
   números separados por um espaço ("D'ÁGUA" vira "d agua").              */

const normalizar = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/* O que vendemos, pelos grupos do ERP (GRUPOS em server/erp.js). Cada linha é
   um trecho de regex. objeto: false = conta como item nosso, mas sozinho no
   objeto não puxa a compra (café, caneta e pilha trariam muita compra que
   não é de limpeza). Sem \b no fim o trecho vale como prefixo ("vassour"
   pega vassoura e vassourão); palavra curta leva \b para "cera" não pegar
   "cerâmica" nem "rodo" pegar "rodovia".                                 */
const TIPOS = [
  // Limpeza e lavanderia
  'detergente', 'desinfetante', 'agua sanitaria', 'alvejante', 'cloro\\b', 'hipoclorito',
  'limpador', 'limpa (vidros?|aluminio|pisos?|inox|forno|porcelanato|azulejos?|pedras?)',
  'multi ?uso', 'desengordurante', 'desincrustante', 'saponaceo', 'sapolio', 'cera\\b',
  'lustra moveis', 'removedor', 'creolina', '(?<!sem )alcool\\b', 'sabao', 'lava (roupas?|loucas?)',
  'amaciante', 'tira manchas', 'sanitizante', 'quaternario', 'neutralizador',
  // Papéis
  'papel (higienico|toalha|interfolha)', 'toalha (de papel|interfolha|bobina)', 'guardanapo',
  'lenco (de papel|umedecido)',
  // Descartáveis e embalagens
  'copos? (descartave|plastico|de papel|termico)', 'pratos? descartave', 'talher',
  '(garfos?|facas?|colher(es)?) descartave', 'canudo', 'marmit(a|ex)s? (descartave|de aluminio|aluminio|isopor|plastic)','potes? (descartave|plastico)',
  'embalage(m|ns) (descartave|aluminio|isopor|plastica)', 'filme (pvc|plastico)', 'papel aluminio',
  'mexedor', 'bandeja (descartavel|isopor)',
  // Sacos e sacolas
  'sacos? (de |para )?lixo', 'sacos? (plastico|alvejado|de rafia|para residuo)', 'sacola',
  // Como o catálogo do governo escreve (CATMAT: "SACO, MATERIAL:POLIETILENO...",
  // "TOALHA PAPEL", "COPO 200ML"): só como item, porque no objeto são vagos.
  ['sacos?\\b', false], ['copos?\\b(?! (de |em )?(vidro|aco|inox|porcelana|ceramica|vidro))', false],
  ['toalha (de )?papel', false], ['filtro de papel', false], ['estopa', false],
  ['(garfos?|facas?|colher(es)?) (plastic|descartave)', false],
  ['pratos? (plastico|isopor|de papel)', false], ['oleo de peroba', false],
  ['lustra(dor)? (de )?moveis', false], ['desengraxante', false], ['lenco\\b', false],
  ['(prendedor|pregador)(es)? de roupa', false], ['porta ?toalha', false], ['repelente', false],
  ['naftalina', false], ['anti ?mofo', false], ['galao', false], ['kit (de )?limpeza', false],
  ['contain?er de lixo', false],
  // Vassouras, baldes, lixeiras
  'vassour', 'rodos?\\b', 'pa (de lixo|coletora|plastica)', 'esfregao', 'escovao', 'desentupidor',
  'mops?\\b', 'refil (mop|para mop)', 'baldes?\\b', 'bacias?\\b', 'cestos?\\b', 'lixeira',
  'coletor(es)? (de lixo|seletivo|de residuos)',
  // Panos e esponjas
  'panos?\\b', 'flanela', 'perfex', 'microfibra', 'esponja', 'fibra (de limpeza|abrasiva|limpeza)',
  '(la|palha) de aco',
  // Higiene, sanitários, aromatizantes
  'sabonete', 'alcool (em )?gel', 'pastilha sanitaria', 'bloco sanitario', 'desodorizador',
  'aromatizante', 'odorizador', 'purificador de ar', 'neutralizador de odor',
  // Dispensers
  'dispens(er|ador)', 'pulverizador', 'borrifador', 'saboneteira', 'porta (papel|copos?)',
  'toalheiro',
  // EPI, inseticida, piscina
  'inseticida', 'algicida', 'clarificante',
  // Só como item (sozinhos no objeto não puxam a compra)
  ['luvas?', false], ['mascara descartavel', false], ['avental', false], ['touca', false],
  ['shampoo', false], ['creme dental', false], ['escova', false], ['frasco', false],
  ['cafe\\b', false], ['acucar', false], ['adocante', false], ['cha\\b', false],
  ['filtro (de |para )?cafe', false], ['papel (a4|sulfite|oficio)', false], ['caneta', false],
  ['grampeador', false], ['bobina', false], ['fita adesiva', false], ['pilha', false],
  ['lampadas? (de )?(led|fluorescente|incandescente|tubular|bulbo|halogena)', false],['caixa organizadora', false]
].map(t => Array.isArray(t) ? { re: t[0], objeto: t[1] } : { re: t, objeto: true });

const RE_ITEM = new RegExp(`\\b(${TIPOS.map(t => t.re).join('|')})`);

// Palavras genéricas do objeto que puxam a compra, além dos TIPOS.
const PALAVRAS_OBJETO = [
  'limpeza', 'higiene', 'higienizacao', 'saneantes?', 'descartave(l|is)', 'copa e cozinha',
  'copa\\b', 'zeladoria', 'lavanderia'
];
const RE_OBJETO = new RegExp(`\\b(${PALAVRAS_OBJETO.concat(TIPOS.filter(t => t.objeto).map(t => t.re)).join('|')})`);

// Serviço, nunca produto. Vence o RE_OBJETO.
const IGNORAR_OBJETO = new RegExp('\\b(' + [
  'servicos? (continuos? )?de (limpeza|higienizacao|conservacao|dedetizacao|lavanderia|coleta|zeladoria|copeiragem)',
  'prestacao de servicos?', 'mao de obra', 'postos? de trabalho', 'dedetiza', 'desinset',
  'desratiza', 'descupiniza', 'caixas? d agua', 'limpeza (urbana|de vias|de terrenos?|de fossas?|de bocas?)',
  'coleta de (lixo|residuos)', 'locacao', 'manutencao predial', 'agricultura familiar',
  'combustive(l|is)', 'caminh(ao|oes)', 'veiculos?', 'compactador', 'execucao de servicos?',
  'hidrojateamento', 'pintura', 'engenharia', 'arquitetura', 'concessao', 'permissao (ou concessao )?de uso',
  'nao alcoolic',
  // Saúde, veterinária e cozinha industrial: "descartável", "balde" e "cesto"
  // aparecem, mas é instrumental médico, remédio ou eletrodoméstico.
  'instrumental', 'material (medico )?hospitalar', 'medico hospitalar', 'especulo', 'laringoscop',
  'veterinari', 'medicamentos?', 'refeic(ao|oes)', 'cooktop', 'refrigerador', 'eletrodomestic',
  // Brinde com a marca do órgão (camiseta, sacola impressa): não é o nosso negócio.
  'camisetas?', 'personalizad'
].join('|') + ')');

/** A compra tem cara de produto que vendemos? */
function objetoInteressa(objeto) {
  const t = normalizar(objeto);
  return RE_OBJETO.test(t) && !IGNORAR_OBJETO.test(t);
}

/* Item é "nosso" se um TIPO aparece nas 5 primeiras palavras da descrição:
   "PAPEL A4", "PAR DE LUVA PARA LIMPEZA" e "KIT MOP GIRATÓRIO" sim;
   "ESPÉCULO NASAL..." e "CREME DE LEITE. EMBALAGEM COM 200 G" não — o resto
   da descrição é especificação e engana. Antes, tira o prefixo de
   lote/item/código ("LOTE 21 - ", "Código GHC: 3707 Especificação: ").   */
const PREFIXO_ITEM = /^((lote|item|grupo|cod(igo)?( [a-z]+)?) )?\d+[a-z]?( especificacao)? /;
const itemNosso = descricao => RE_ITEM.test(
  normalizar(descricao).replace(PREFIXO_ITEM, '').split(' ').slice(0, 5).join(' '));

/* ---- PNCP ---------------------------------------------------------------- */

const esperar = ms => new Promise(ok => setTimeout(ok, ms));

/** GET com 4 tentativas. 204 = consulta sem resultado (o PNCP não manda []).
    429 = pedidos demais: espera o Retry-After (ou 20 s, 40 s, 60 s). */
async function pedirPncp(caminho) {
  let ultimo;
  for (let tentativa = 1; tentativa <= 4; tentativa++) {
    let espera = PAUSA_MS * 5 * tentativa;
    try {
      const r = await fetch(URL_PNCP + caminho, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(45 * 1000)
      });
      if (r.status === 204) return null;
      if (r.ok) return await r.json();
      ultimo = new Error(`PNCP respondeu ${r.status} em ${caminho.split('?')[0]}`);
      if (r.status === 429) {
        const pedido = Number(r.headers.get('retry-after'));
        espera = Math.min(pedido > 0 ? pedido * 1000 : PAUSA_MS * 66 * tentativa, 120 * 1000);
      } else if (r.status < 500) break;                       // erro nosso: tentar de novo não ajuda
    } catch (e) {
      ultimo = new Error(`PNCP fora do ar (${e.name === 'TimeoutError' ? 'demorou demais' : e.message})`);
    }
    if (tentativa < 4) await esperar(espera);
  }
  throw ultimo;
}

const aaaammdd = d => d.toISOString().slice(0, 10).replace(/-/g, '');

/** Todas as compras com proposta aberta na UF, numa modalidade. */
async function comprasAbertas(modalidade) {
  const ate = aaaammdd(new Date(Date.now() + 180 * 864e5));
  const compras = [];
  for (let pagina = 1; pagina <= 200; pagina++) {
    const r = await pedirPncp(`/consulta/v1/contratacoes/proposta?dataFinal=${ate}` +
      `&codigoModalidadeContratacao=${modalidade}&uf=${UF}&pagina=${pagina}&tamanhoPagina=${POR_PAGINA}`);
    if (!r || !Array.isArray(r.data)) break;
    compras.push(...r.data);
    if (pagina >= (r.totalPaginas || 1)) break;
    await esperar(PAUSA_MS);
  }
  return compras;
}

/* Item é nosso se casa com um produto da loja na Tray (server/catalogo-tray.js);
   "produto" guarda qual. Sem catálogo (Tray fora e sem cópia), vale a lista
   TIPOS — melhor um palpite que nenhum aviso.                            */
const classificador = idx => idx
  ? descricao => { const produto = catalogo.casar(idx, descricao); return { nosso: !!produto, produto }; }
  : descricao => ({ nosso: itemNosso(descricao), produto: null });

async function itensDa(c, classificar) {
  const itens = [];
  for (let pagina = 1; pagina <= 10; pagina++) {
    const r = await pedirPncp(`/pncp/v1/orgaos/${c.orgaoEntidade.cnpj}/compras/${c.anoCompra}/` +
      `${c.sequencialCompra}/itens?pagina=${pagina}&tamanhoPagina=500`);
    if (!Array.isArray(r) || !r.length) break;
    itens.push(...r);
    if (r.length < 500) break;
  }
  return itens.map(i => ({
    n: i.numeroItem,
    descricao: String(i.descricao || '').replace(/\s+/g, ' ').trim().slice(0, 200),
    quantidade: i.quantidade ?? null,
    unidade: String(i.unidadeMedida || '').slice(0, 30),
    valor: i.valorUnitarioEstimado ?? null,
    ...classificar(i.descricao),
    meEpp: BENEFICIO_ME_EPP.has(Number(i.tipoBeneficio)) ||
           /exclusiva|cota reservada/i.test(i.tipoBeneficioNome || '')
  }));
}

/* Reclassifica os itens já gravados das compras abertas: produto novo na loja
   (ou regra nova de comparação) vale também para o que já foi achado, sem
   pedir nada ao PNCP. Uma que passa a ter item nosso e ainda não foi avisada
   entra no próximo aviso.                                                 */
function reclassificar(classificar) {
  // Filtro de objeto mudou (IGNORAR_OBJETO novo): a que já estava gravada e
  // agora não passa sai da lista como descartada, se ninguém mexeu nela.
  for (const l of db.prepare(`SELECT id, objeto FROM licitacoes WHERE situacao = 'nova' AND encerramento > ?`)
    .all(agoraBrasilia())) {
    if (!objetoInteressa(l.objeto)) db.prepare(`UPDATE licitacoes SET situacao = 'descartada' WHERE id = ?`).run(l.id);
  }
  const abertas = db.prepare(`SELECT id, itens FROM licitacoes WHERE itens IS NOT NULL AND encerramento > ?`)
    .all(agoraBrasilia());
  const salvar = db.prepare('UPDATE licitacoes SET itens = ?, itens_nossos = ?, valor_nosso = ? WHERE id = ?');
  for (const l of abertas) {
    const itens = JSON.parse(l.itens).map(i => ({ ...i, ...classificar(i.descricao) }));
    salvar.run(JSON.stringify(itens), itens.filter(i => i.nosso).length, valorNosso(itens), l.id);
  }
}

/* Quanto dá para faturar: soma quantidade x preço estimado dos itens nossos.
   null quando nenhum item nosso tem os dois (orçamento sigiloso, chamada
   pública sem quantidade).                                                */
function valorNosso(itens) {
  const comPreco = itens.filter(i => i.nosso && Number(i.valor) > 0 && Number(i.quantidade) > 0);
  return comPreco.length ? Math.round(comPreco.reduce((s, i) => s + i.valor * i.quantidade, 0)) : null;
}

/* ---- Rodada ---------------------------------------------------------------- */

// Hora de Brasília no mesmo formato do PNCP ("2026-12-10T08:30:00"). O Brasil
// não tem mais horário de verão, então -3 h fixo.
const agoraBrasilia = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 19);

const linkPncp = c => `https://pncp.gov.br/app/editais/${c.orgaoEntidade.cnpj}/${c.anoCompra}/${c.sequencialCompra}`;

let emAndamento = null;

/** Uma rodada inteira. Uma por vez: se já tem uma rodando, devolve a mesma. */
function buscar({ avisar = true } = {}) {
  if (!emAndamento) {
    emAndamento = rodar(avisar).finally(() => { emAndamento = null; });
  }
  return emAndamento;
}

async function rodar(avisar) {
  const inicio = Date.now();
  const { lastInsertRowid: idBusca } = db.prepare('INSERT INTO licitacoes_buscas DEFAULT VALUES').run();
  try {
    let lidas = 0;
    const candidatas = new Map();
    const falhas = [];
    for (const m of MODALIDADES) {
      let compras;
      try {
        compras = await comprasAbertas(m);
      } catch (e) {
        falhas.push(e.message);          // uma modalidade fora não joga fora as outras
        continue;
      }
      lidas += compras.length;
      for (const c of compras) {
        if (c.numeroControlePNCP && objetoInteressa(c.objetoCompra)) candidatas.set(c.numeroControlePNCP, c);
      }
    }
    if (falhas.length === MODALIDADES.length) throw new Error(falhas[0]);

    const idx = await catalogo.carregar();
    const classificar = classificador(idx);

    const existente = db.prepare('SELECT id, atualizado_pncp FROM licitacoes WHERE id_pncp = ?');
    let novas = 0;
    let falhasItens = 0;
    for (const c of candidatas.values()) {
      const antes = existente.get(c.numeroControlePNCP);
      const versao = c.dataAtualizacaoGlobal || c.dataAtualizacao || '';
      if (antes && antes.atualizado_pncp === versao) continue;    // nada mudou: nem abre os itens

      let itens = null;
      try {
        await esperar(PAUSA_MS);
        itens = await itensDa(c, classificar);
      } catch {
        falhasItens++;                                             // tenta de novo na próxima rodada
      }
      gravar(c, itens, itens ? versao : '');
      if (!antes) novas++;
    }
    reclassificar(classificar);

    // PDF do dia (LICITACOES_PDF_PASTA) e página no GitHub (LICITACOES_PAGINA_REPO)
    // antes do aviso, que leva o link da página. Falha aqui não para a busca.
    const lista = abertasQueValem();
    const opcoesLista = { hoje: agoraBrasilia().slice(0, 10), distanciaKm, uf: UF };
    let arquivoPdf = null, pagina = null, erroPdf = '', erroPagina = '';
    try {
      arquivoPdf = await pdf.gerarPdf(lista, opcoesLista);
    } catch (e) {
      erroPdf = `PDF: ${e.message}`;
      console.warn(`[licitacoes] ${erroPdf}`);
    }
    try {
      pagina = await pdf.publicarPagina(lista, opcoesLista);
    } catch (e) {
      erroPagina = `página: ${e.message}`;
      console.warn(`[licitacoes] ${erroPagina}`);
    }

    const avisadas = avisar ? await avisarNovas() : 0;

    // Quem ganhou as que já fecharam. Falha aqui não derruba a busca: o que
    // não leu hoje fica para amanhã.
    let resultados = { lidos: 0, pedidos: 0 }, resumidas = 0, erroResultados = '';
    try {
      resultados = await coletarResultados(classificar);
      if (avisar) resumidas = await resumirResultados();
      if (avisar) await avisarCertidoes();
      if (avisar) await avisarVaga();
    } catch (e) {
      erroResultados = `resultados: ${e.message}`;
    }

    const segundos = Math.round((Date.now() - inicio) / 1000);
    db.prepare(`UPDATE licitacoes_buscas SET fim = datetime('now'), situacao = 'ok', lidas = ?,
                candidatas = ?, novas = ?, avisadas = ?, mensagem = ? WHERE id = ?`)
      .run(lidas, candidatas.size, novas, avisadas, [
        falhas.length ? `${falhas.length} modalidade(s) não leram: ${falhas[0]}` : '',
        falhasItens ? `${falhasItens} compra(s) sem itens; tenta de novo na próxima` : '',
        !idx ? 'sem catálogo da Tray: itens pela lista de tipos'
          : idx.origem === 'copia' ? 'Tray fora: catálogo da última cópia' : '',
        resultados.lidos ? `${resultados.lidos} resultado(s) de item lido(s)` : '',
        resumidas ? `resumo de ${resumidas} resultado(s) no WhatsApp` : '',
        erroResultados,
        erroPdf,
        erroPagina
      ].filter(Boolean).join(' · ') || null, idBusca);
    return { lidas, candidatas: candidatas.size, novas, avisadas, segundos, produtos: idx ? idx.total : 0,
             resultados: resultados.lidos, resumidas, pdf: arquivoPdf, pagina };
  } catch (e) {
    db.prepare(`UPDATE licitacoes_buscas SET fim = datetime('now'), situacao = 'erro', mensagem = ?
                WHERE id = ?`).run(String(e.message).slice(0, 300), idBusca);
    throw e;
  }
}

/* Insere ou atualiza o que vem do PNCP. situacao e avisada são do painel e
   do aviso: uma retificação do edital não pode zerar o que já foi tratado. */
function gravar(c, itens, versao) {
  const conta = f => itens ? itens.filter(f).length : null;
  db.prepare(`
    INSERT INTO licitacoes (id_pncp, orgao, unidade, municipio, uf, modalidade, numero, objeto,
                            valor_estimado, srp, abertura, encerramento, link_pncp, link_origem,
                            itens, total_itens, itens_nossos, itens_me_epp, atualizado_pncp)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (id_pncp) DO UPDATE SET
      orgao = excluded.orgao, unidade = excluded.unidade, municipio = excluded.municipio,
      modalidade = excluded.modalidade, numero = excluded.numero, objeto = excluded.objeto,
      valor_estimado = excluded.valor_estimado, srp = excluded.srp, abertura = excluded.abertura,
      encerramento = excluded.encerramento, link_origem = excluded.link_origem,
      itens = COALESCE(excluded.itens, licitacoes.itens),
      total_itens = COALESCE(excluded.total_itens, licitacoes.total_itens),
      itens_nossos = COALESCE(excluded.itens_nossos, licitacoes.itens_nossos),
      itens_me_epp = COALESCE(excluded.itens_me_epp, licitacoes.itens_me_epp),
      atualizado_pncp = excluded.atualizado_pncp, atualizada_em = datetime('now')
  `).run(
    c.numeroControlePNCP,
    String(c.orgaoEntidade?.razaoSocial || '').slice(0, 200),
    String(c.unidadeOrgao?.nomeUnidade || '').slice(0, 200),
    String(c.unidadeOrgao?.municipioNome || '').slice(0, 100),
    String(c.unidadeOrgao?.ufSigla || UF).slice(0, 2),
    String(c.modalidadeNome || '').slice(0, 60),
    String(c.numeroCompra || '').slice(0, 40),
    String(c.objetoCompra || '').replace(/\s+/g, ' ').trim().slice(0, 1000),
    typeof c.valorTotalEstimado === 'number' ? c.valorTotalEstimado : null,
    c.srp ? 1 : 0,
    c.dataAberturaProposta || null,
    c.dataEncerramentoProposta || null,
    linkPncp(c),
    /^https?:\/\//.test(c.linkSistemaOrigem || '') ? c.linkSistemaOrigem.slice(0, 500) : null,
    itens ? JSON.stringify(itens) : null,
    itens ? itens.length : null,
    conta(i => i.nosso),
    conta(i => i.meEpp),
    versao
  );
}

/* ---- WhatsApp (CallMeBot) ---------------------------------------------------
   Grátis, sem conta de empresa no Meta: cada número libera o envio uma vez
   mandando "I allow callmebot to send me messages" para o contato do
   CallMeBot e recebe uma chave (apikey). Só chega no próprio número de quem
   liberou — serve para avisar a equipe, não para falar com cliente.      */

function destinos() {
  return String(process.env.LICITACOES_WHATS || '').split(',')
    .map(s => s.trim().split(':')).filter(([fone, chave]) => /^\d{10,15}$/.test(fone || '') && chave)
    .map(([fone, chave]) => ({ fone, chave }));
}

/* O CallMeBot responde 200 (ou 210, "na fila") até quando recusa, com o
   motivo no corpo. Só vale como enviada se o corpo confirmar. Limite do
   plano grátis: 16 mensagens a cada 4 h por número; passando disso ele
   segura, agrupa e manda depois — por isso o aviso junta várias licitações
   numa mensagem (MAX_MENSAGEM).                                          */
async function mandarWhats(texto) {
  const lista = destinos();
  if (!lista.length) return false;
  let algum = false;
  for (const { fone, chave } of lista) {
    try {
      const url = `${URL_WHATS}?phone=${fone}&text=${encodeURIComponent(texto)}&apikey=${encodeURIComponent(chave)}`;
      const r = await fetch(url, { signal: AbortSignal.timeout(30 * 1000) });
      const corpo = (await r.text()).replace(/<[^>]+>/g, ' ');
      if (r.ok && /queued|message sent|added into the queue/i.test(corpo)) algum = true;
      else console.warn(`[licitacoes] WhatsApp para ...${fone.slice(-4)} recusou (${r.status}): ` +
        corpo.replace(/\s+/g, ' ').replace(chave, '<chave>').trim().slice(-200));
    } catch (e) {
      console.warn(`[licitacoes] WhatsApp para ...${fone.slice(-4)} falhou: ${e.message}`);
    }
  }
  return algum;
}

const reais = v => v == null ? null
  : 'R$ ' + Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 0 });
const dataCurta = iso => iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)} ${iso.slice(11, 16)}` : '?';

// "(hoje)", "(amanhã)", "(em 5 dias)" pelo dia do calendário em Brasília.
function quando(iso) {
  const dias = Math.round((Date.parse(iso.slice(0, 10)) - Date.parse(agoraBrasilia().slice(0, 10))) / 864e5);
  return dias <= 0 ? 'hoje' : dias === 1 ? 'amanhã' : `em ${dias} dias`;
}

/* Distância aproximada de estrada a partir da loja (Porto Alegre): linha reta
   entre as coordenadas do município (server/municipios-rs.json, base pública
   do IBGE via kelvins/municipios-brasileiros) x 1,3, o fator típico de
   estrada no RS — Caxias dá ~125 km (são 127). null se o nome não bater.  */
const MUNICIPIOS = require('./municipios-rs.json');
const ORIGEM = MUNICIPIOS[normalizar(process.env.LICITACOES_ORIGEM || 'Porto Alegre')];
function distanciaKm(municipio) {
  const destino = MUNICIPIOS[normalizar(municipio)];
  if (!destino || !ORIGEM) return null;
  const rad = g => g * Math.PI / 180;
  const [la1, lo1] = ORIGEM.map(rad), [la2, lo2] = destino.map(rad);
  const a = Math.sin((la2 - la1) / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin((lo2 - lo1) / 2) ** 2;
  return Math.round(2 * 6371 * Math.asin(Math.sqrt(a)) * 1.3 / 10) * 10;
}
const distanciaTexto = m => { const d = distanciaKm(m); return d == null ? '' : d <= 40 ? ' (região)' : ` (~${d} km)`; };

// "R$ 9.500", "R$ 380 mil", "R$ 2,4 mi": curto para caber na mensagem.
function reaisCurto(v) {
  if (v == null) return null;
  if (v >= 1e6) return `R$ ${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
  if (v >= 1e4) return `R$ ${Math.round(v / 1e3)} mil`;
  return reais(v);
}

/* Um bloco por licitação. Sem o link da disputa (a página do edital no PNCP
   aponta para ele): cada caractere conta para caber mais por mensagem.
   "(R$ 380 mil)" é o valor só dos itens nossos; o do edital inteiro vem
   depois, como referência. Dispensa leva selo (*DISPENSA*): fica aberta só uns 3 dias
   úteis e some no meio dos pregões.                                      */
const ehDispensa = m => /^dispensa/i.test(String(m || '').trim());
const blocoDoAviso = l => [
  `*${l.municipio}*${distanciaTexto(l.municipio)} · ` +
    (ehDispensa(l.modalidade) ? '*DISPENSA*' : l.modalidade),
  l.objeto.length > 110 ? l.objeto.slice(0, 107) + '...' : l.objeto,
  `${l.itens_nossos} de ${l.total_itens} itens nossos` +
    (l.valor_nosso ? ` (${reaisCurto(l.valor_nosso)})` : '') +
    (l.itens_me_epp ? ` · ${l.itens_me_epp} só ME/EPP` : ''),
  `Até ${dataCurta(l.encerramento)} (${quando(l.encerramento)})` +
    (l.valor_estimado ? ` · edital ${reaisCurto(l.valor_estimado)}` : ''),
  textoDesconto(l.id_pncp),
  l.link_pncp
].filter(Boolean).join('\n');

/* Vale avisar? Compra grande com 1 item nosso em 60 é ruído: precisa de
   pelo menos MIN_ITENS itens nossos ou MIN_PARTE dos itens. A que não passa
   fica no banco (e conta de novo se o catálogo crescer).                 */
const MIN_ITENS = Number(process.env.LICITACOES_MIN_ITENS || 5);
const MIN_PARTE = Number(process.env.LICITACOES_MIN_PARTE || 0.25);
const relevante = l => l.itens_nossos >= MIN_ITENS || l.itens_nossos / (l.total_itens || 1) >= MIN_PARTE;

/* O mesmo processo às vezes sai duas vezes no PNCP (dois números de
   controle): mesmo órgão, mesmo objeto, mesmo prazo = um aviso só.      */
// Uma das cópias costuma vir com "[Portal de Compras Públicas] - " na frente.
const chaveDuplicada = l => [l.id_pncp.split('-')[0],
  normalizar(l.objeto).replace(/^portal de compras publicas /, '').slice(0, 150), l.encerramento].join('|');

/* As abertas que valem a pena, sem duplicadas, a que fecha antes primeiro:
   a lista do PDF e do terminal (o aviso usa as mesmas regras, só das novas). */
function abertasQueValem() {
  const vistas = new Set();
  return listar().filter(l => l.aberta && l.itens_nossos > 0 && l.situacao === 'nova' && relevante(l))
    .filter(l => { const k = chaveDuplicada(l); return !vistas.has(k) && vistas.add(k); });
}

/* Rodapé do aviso com o link da lista completa (página no GitHub Pages). */
function rodapeLista() {
  const link = String(process.env.LICITACOES_LISTA_LINK || '').trim();
  return link ? `\n\nLista completa (${abertasQueValem().length} abertas): ${link}` : '';
}

const cabecalho = (total, parte, partes) =>
  `*Licitações novas no ${UF}* (${total})` + (partes > 1 ? ` · ${parte}/${partes}` : '');

/* Novas com item nosso, abertas, que ainda não foram para o WhatsApp. */
function pendentesDeAviso() {
  return db.prepare(`
    SELECT id, id_pncp, municipio, modalidade, objeto, total_itens, itens_nossos, itens_me_epp,
           valor_nosso, encerramento, valor_estimado, link_pncp, link_origem
      FROM licitacoes
     WHERE avisada = 0 AND itens_nossos > 0 AND encerramento > ? AND situacao = 'nova'
     ORDER BY encerramento, id
  `).all(agoraBrasilia()).filter(relevante);
}

/* Manda TODAS as novas com item nosso que ainda estão abertas (o WhatsApp é o
   único lugar onde a equipe vê a lista), a que fecha antes primeiro, juntando
   blocos até MAX_MENSAGEM caracteres por mensagem — o texto vai na URL do
   CallMeBot, e o plano grátis só entrega na hora 16 mensagens a cada 4 h.
   Mensagem recusada para todos os números para aqui: o resto vai na próxima
   rodada. Devolve quantas foram avisadas.                                 */
const MAX_MENSAGEM = Number(process.env.LICITACOES_WHATS_MAX || 2000);

async function avisarNovas() {
  if (!destinos().length) return 0;
  const todas = pendentesDeAviso();

  // Duplicadas viram uma só; os ids de todas são marcados juntos.
  const porChave = new Map();
  for (const l of todas) {
    const k = chaveDuplicada(l);
    if (porChave.has(k)) porChave.get(k).ids.push(l.id);
    else porChave.set(k, { ...l, ids: [l.id] });
  }
  const pendentes = [...porChave.values()];
  if (!pendentes.length) return 0;

  const rodape = rodapeLista();
  const grupos = [];
  let atual = null;
  for (const l of pendentes) {
    const bloco = blocoDoAviso(l);
    if (!atual || atual.tamanho + bloco.length + 2 > MAX_MENSAGEM - 60 - rodape.length) {   // 60: cabeçalho
      atual = { blocos: [], ids: [], tamanho: 0 };
      grupos.push(atual);
    }
    atual.blocos.push(bloco);
    atual.ids.push(...l.ids);
    atual.tamanho += bloco.length + 2;
  }

  const marcar = db.prepare('UPDATE licitacoes SET avisada = 1 WHERE id = ?');
  let avisadas = 0;
  for (const [i, g] of grupos.entries()) {
    if (i) await esperar(PAUSA_MS * 6);           // o CallMeBot não gosta de rajada
    const texto = cabecalho(pendentes.length, i + 1, grupos.length) + '\n\n' + g.blocos.join('\n\n') +
      (i === grupos.length - 1 ? rodape : '');
    if (!await mandarWhats(texto)) break;
    for (const id of g.ids) marcar.run(id);
    avisadas += g.ids.length;
  }
  return avisadas;
}

/* A busca roda sozinha às 8h: se der erro (PNCP fora, sem internet), a equipe
   fica sabendo pelo mesmo WhatsApp — senão o silêncio parece "nada novo". */
/* ---- Resultados: quem ganhou e por quanto ------------------------------------
   Depois que uma licitação acompanhada fecha, o órgão publica no PNCP o
   vencedor de cada item (um pedido por item). O robô lê só os itens nossos,
   no máximo MAX_PEDIDOS_RESULTADOS pedidos por dia (o resto fica para o dia
   seguinte), e desiste de uma compra 90 dias depois do prazo.

   Serve para duas coisas:
   - no aviso de licitação nova: quanto abaixo do estimado os vencedores
     costumam ficar naquele órgão (mesmo item, mesma unidade: comparação
     justa, ao contrário de comparar preço entre editais diferentes);
   - resumo semanal no WhatsApp: quem levou cada licitação avisada, com que
     desconto, e se fomos nós (LICITACOES_CNPJ).                         */

const MAX_PEDIDOS_RESULTADOS = Number(process.env.LICITACOES_MAX_RESULTADOS || 300);
// Item que terminou sem vencedor: 3 anulado/revogado/cancelado, 4 deserto, 5 fracassado.
const ITEM_SEM_VENCEDOR = new Set([3, 4, 5]);

const partesDoId = id => {          // "88830609000139-1-000488/2026"
  const [cnpj, , resto] = id.split('-');
  const [seq, ano] = resto.split('/');
  return { cnpj, ano, seq: Number(seq) };
};

async function coletarResultados(classificar) {
  const agora = agoraBrasilia();
  const corte = new Date(Date.now() - 3 * 3600e3 - 90 * 864e5).toISOString().slice(0, 19);
  const fechadas = db.prepare(`
    SELECT id, id_pncp, itens, encerramento FROM licitacoes
     WHERE resultados_lidos = 0 AND itens_nossos > 0 AND encerramento < ? ORDER BY encerramento
  `).all(agora);
  const jaLido = db.prepare('SELECT 1 FROM licitacoes_resultados WHERE id_pncp = ? AND item = ?');
  const guardar = db.prepare(`
    INSERT OR REPLACE INTO licitacoes_resultados (id_pncp, item, descricao, produto, quantidade, unidade,
      valor_estimado, valor_vencedor, fornecedor, cnpj_fornecedor, porte, data_resultado)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const encerrar = db.prepare('UPDATE licitacoes SET resultados_lidos = 1 WHERE id = ?');

  let pedidos = 0, lidos = 0;
  for (const l of fechadas) {
    if (pedidos >= MAX_PEDIDOS_RESULTADOS) break;
    if (l.encerramento < corte) { encerrar.run(l.id); continue; }

    const { cnpj, ano, seq } = partesDoId(l.id_pncp);
    const base = `/pncp/v1/orgaos/${cnpj}/compras/${ano}/${seq}/itens`;
    let situacao;
    try {
      await esperar(PAUSA_MS);
      pedidos++;
      situacao = new Map((await pedirPncp(`${base}?pagina=1&tamanhoPagina=500`) || [])
        .map(i => [i.numeroItem, i]));
    } catch {
      continue;
    }

    let faltam = 0;
    for (const it of JSON.parse(l.itens || '[]').filter(i => i.nosso)) {
      if (jaLido.get(l.id_pncp, it.n)) continue;
      const s = situacao.get(it.n);
      if (s && !s.temResultado && ITEM_SEM_VENCEDOR.has(Number(s.situacaoCompraItem))) continue;
      if (!s || !s.temResultado || pedidos >= MAX_PEDIDOS_RESULTADOS) { faltam++; continue; }
      let r;
      try {
        await esperar(PAUSA_MS);
        pedidos++;
        r = ((await pedirPncp(`${base}/${it.n}/resultados`)) || [])
          .filter(x => !x.dataCancelamento)
          .sort((a, b) => (a.ordemClassificacaoSrp || 1) - (b.ordemClassificacaoSrp || 1))[0];
      } catch { /* fica para amanhã */ }
      if (!r) { faltam++; continue; }
      guardar.run(l.id_pncp, it.n, it.descricao, it.produto || classificar(it.descricao).produto || null,
        r.quantidadeHomologada ?? it.quantidade ?? null, it.unidade || null, it.valor ?? null,
        r.valorUnitarioHomologado ?? null, String(r.nomeRazaoSocialFornecedor || '').slice(0, 150),
        String(r.niFornecedor || ''), r.porteFornecedorNome || null, r.dataResultado || null);
      lidos++;
    }
    if (!faltam) encerrar.run(l.id);
  }
  return { lidos, pedidos };
}

/* Desconto médio dos vencedores sobre o preço estimado, nos itens nossos já
   homologados daquele órgão. Ignora razão absurda (erro de unidade no
   edital: vencedor 10x acima ou 95% abaixo). null com menos de 5 itens.  */
function descontoDoOrgao(idPncp) {
  const cnpj = idPncp.split('-')[0];
  const r = db.prepare(`
    SELECT COUNT(*) AS n, AVG(1 - valor_vencedor / valor_estimado) AS d
      FROM licitacoes_resultados
     WHERE id_pncp LIKE ? AND valor_estimado > 0 AND valor_vencedor > 0
       AND valor_vencedor / valor_estimado BETWEEN 0.05 AND 3
  `).get(`${cnpj}-%`);
  return r.n >= 5 ? { itens: r.n, desconto: r.d } : null;
}

function textoDesconto(idPncp) {
  const d = descontoDoOrgao(idPncp);
  if (!d) return '';
  const pct = Math.round(Math.abs(d.desconto) * 100);
  return `Nesse órgão os vencedores ficaram ${pct}% ${d.desconto >= 0 ? 'abaixo' : 'acima'} do estimado (${d.itens} itens)`;
}

/* Resumo de resultados: um por semana (segunda-feira, ou LICITACOES_DIA_RESUMO
   = 0 a 6, "todos" nos testes). Entra cada licitação avisada cujos itens
   nossos já foram todos lidos e que tem pelo menos um vencedor.          */
const CNPJ_POLVO = String(process.env.LICITACOES_CNPJ || '').replace(/\D/g, '');

async function resumirResultados() {
  const dia = process.env.LICITACOES_DIA_RESUMO || '1';
  if (dia !== 'todos' && new Date(Date.now() - 3 * 3600e3).getUTCDay() !== Number(dia)) return 0;
  const prontas = db.prepare(`
    SELECT l.id, l.id_pncp, l.municipio, l.objeto FROM licitacoes l
     WHERE l.resultados_lidos = 1 AND l.resumida = 0 AND l.avisada = 1
       AND EXISTS (SELECT 1 FROM licitacoes_resultados r WHERE r.id_pncp = l.id_pncp)
     ORDER BY l.encerramento
  `).all();
  if (!prontas.length) return 0;

  const itensDa = db.prepare(`SELECT valor_estimado, valor_vencedor, fornecedor, cnpj_fornecedor, porte
                                FROM licitacoes_resultados WHERE id_pncp = ?`);
  const blocos = prontas.map(l => {
    const rs = itensDa.all(l.id_pncp);
    const comPreco = rs.filter(r => r.valor_estimado > 0 && r.valor_vencedor > 0 &&
                                    r.valor_vencedor / r.valor_estimado >= 0.05 && r.valor_vencedor / r.valor_estimado <= 3);
    const desconto = comPreco.length
      ? Math.round(comPreco.reduce((s, r) => s + (1 - r.valor_vencedor / r.valor_estimado), 0) / comPreco.length * 100)
      : null;
    const porFornecedor = new Map();
    for (const r of rs) {
      const f = porFornecedor.get(r.fornecedor) || { n: 0, porte: r.porte };
      f.n++;
      porFornecedor.set(r.fornecedor, f);
    }
    const [nome, top] = [...porFornecedor.entries()].sort((a, b) => b[1].n - a[1].n)[0];
    const nossos = CNPJ_POLVO ? rs.filter(r => r.cnpj_fornecedor === CNPJ_POLVO).length : 0;
    return [
      `*${l.municipio}* · ${l.objeto.length > 70 ? l.objeto.slice(0, 67) + '...' : l.objeto}`,
      (rs.length === 1 ? '1 item nosso homologado' : `${rs.length} itens nossos homologados`) +
        (desconto != null ? ` · ${Math.abs(desconto)}% ${desconto >= 0 ? 'abaixo' : 'acima'} do estimado` : ''),
      nossos ? `*Ganhamos ${nossos === 1 ? '1 item' : `${nossos} itens`}!*`
        : `Mais levou: ${nome}${top.porte ? ` (${top.porte})` : ''}, ${top.n === 1 ? '1 item' : `${top.n} itens`}`
    ].join('\n');
  });

  let enviadas = 0;
  const marcar = db.prepare('UPDATE licitacoes SET resumida = 1 WHERE id = ?');
  let lote = [], tamanho = 0;
  const mandarLote = async () => {
    if (!lote.length) return true;
    if (!await mandarWhats(`*Resultados das licitações* (${prontas.length})\n\n` + lote.map(x => x.bloco).join('\n\n'))) return false;
    for (const x of lote) marcar.run(x.id);
    enviadas += lote.length;
    lote = []; tamanho = 0;
    return true;
  };
  for (const [i, bloco] of blocos.entries()) {
    if (tamanho + bloco.length > MAX_MENSAGEM - 60 && !await mandarLote()) return enviadas;
    lote.push({ id: prontas[i].id, bloco });
    tamanho += bloco.length + 2;
  }
  await mandarLote();
  return enviadas;
}

/* ---- Certidões ----------------------------------------------------------------
   Sem certidão em dia a empresa é inabilitada mesmo com o melhor preço. As
   validades ficam no .env (mudam a cada renovação):
       LICITACOES_CERTIDOES=CND Federal=2027-03-10;FGTS=2026-12-20;CNDT=2027-05-01
   Avisa 15, 7, 3 e 1 dia antes, no dia e todo dia depois de vencida (até a
   data nova entrar no .env). Sem estado: decide pela data de hoje.       */
const AVISAR_DIAS = new Set([15, 7, 3, 1, 0]);

function certidoes() {
  return String(process.env.LICITACOES_CERTIDOES || '').split(';').map(s => s.trim()).filter(Boolean)
    .map(s => { const i = s.lastIndexOf('='); return { nome: s.slice(0, i).trim(), validade: s.slice(i + 1).trim() }; })
    .filter(c => c.nome && /^\d{4}-\d{2}-\d{2}$/.test(c.validade));
}

function textoCertidoes(hoje = agoraBrasilia().slice(0, 10)) {
  const linhas = [];
  for (const c of certidoes()) {
    const dias = Math.round((Date.parse(c.validade) - Date.parse(hoje)) / 864e5);
    const data = `${c.validade.slice(8, 10)}/${c.validade.slice(5, 7)}`;
    if (dias < 0) linhas.push(`*${c.nome}: VENCIDA desde ${data}*`);
    else if (AVISAR_DIAS.has(dias)) linhas.push(`${c.nome}: vence ${dias === 0 ? 'hoje' : dias === 1 ? 'amanhã' : `em ${dias} dias`} (${data})`);
  }
  return linhas.length
    ? '*Certidões da empresa*\n' + linhas.join('\n') + '\nSem certidão em dia, a empresa é inabilitada na licitação. Depois de renovar, atualize a data no .env (LICITACOES_CERTIDOES).'
    : '';
}

async function avisarCertidoes() {
  const texto = textoCertidoes();
  return texto ? mandarWhats(texto) : false;
}

/* ---- Vaga no CallMeBot ------------------------------------------------------
   Quando o CallMeBot lota, a página de ativação esconde o número do robô
   ("+34********", "The bot is currently full") e quem tenta ativar não
   recebe a chave. LICITACOES_ESPERA_VAGA lista quem está esperando
   (51996921995, vírgula entre vários). Enquanto algum deles não estiver no
   LICITACOES_WHATS, a rodada olha a página e, se o número aparecer, avisa
   todo dia até a chave nova entrar no .env. Sem estado; falha é silenciosa. */
const URL_CALLMEBOT = process.env.LICITACOES_CALLMEBOT_PAGINA ||
  'https://www.callmebot.com/blog/free-api-whatsapp-messages/';

const fimDoFone = s => String(s).replace(/\D/g, '').slice(-8);   // ignora 55, DDD e o 9 extra

function esperandoVaga() {
  const ativos = new Set(destinos().map(d => fimDoFone(d.fone)));
  return String(process.env.LICITACOES_ESPERA_VAGA || '').split(',').map(s => s.trim())
    .filter(s => s.replace(/\D/g, '').length >= 8 && !ativos.has(fimDoFone(s)));
}

/* Número do robô se a página mostrar um inteiro; null se lotado/ilegível. */
function numeroDoBot(html) {
  const texto = String(html).replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ');
  if (/currently full/i.test(texto)) return null;
  const m = texto.match(/\+\s?34[\d\s-]{9,13}\d/);
  return m ? m[0].replace(/\s+/g, ' ').trim() : null;
}

async function avisarVaga() {
  const esperando = esperandoVaga();
  if (!esperando.length) return false;
  try {
    const r = await fetch(URL_CALLMEBOT, { signal: AbortSignal.timeout(30 * 1000) });
    const numero = r.ok ? numeroDoBot(await r.text()) : null;
    if (!numero) return false;
    return mandarWhats(`*Abriu vaga no CallMeBot!* Salve o contato ${numero} e mande ` +
      `"I allow callmebot to send me messages" de ${esperando.join(', ')}. A chave chega em ` +
      'até 2 min; passe para o .env (LICITACOES_WHATS). Aviso todo dia até a chave entrar.');
  } catch (e) {
    console.warn(`[licitacoes] página do CallMeBot: ${e.message}`);
    return false;
  }
}

function avisarFalha(e) {
  return mandarWhats(`*Robô de licitações:* a busca de hoje falhou (${String(e.message).slice(0, 150)}). ` +
    'Ele tenta de novo na próxima; se repetir, confira a internet do PC.').catch(() => false);
}

/* ---- Agenda e painel ------------------------------------------------------- */

const intervaloHoras = () => Number(process.env.LICITACOES_INTERVALO_HORAS || 24);

/* Confere de hora em hora se já passou o intervalo desde a última rodada
   (gravada no banco), então reiniciar o servidor não dispara busca nova. */
function agendar(log = console.log) {
  if (process.env.LICITACOES_AUTO !== '1') return null;
  const conferir = () => {
    const u = db.prepare(`SELECT inicio FROM licitacoes_buscas WHERE situacao <> 'erro'
                           ORDER BY id DESC LIMIT 1`).get();
    const passou = !u || Date.now() - Date.parse(u.inicio.replace(' ', 'T') + 'Z') >= intervaloHoras() * 3600e3;
    if (!passou || emAndamento) return;
    buscar().then(
      r => log(`[licitacoes] ${r.lidas} compras lidas, ${r.candidatas} de limpeza, ${r.novas} novas, ${r.avisadas} no WhatsApp (${r.segundos}s)`),
      e => { log(`[licitacoes] busca falhou: ${e.message}`); avisarFalha(e); }
    );
  };
  setTimeout(conferir, 60 * 1000).unref();          // depois do boot, sem pesar nele
  return setInterval(conferir, 3600e3).unref();
}

function situacao() {
  const colunas = 'id, inicio, fim, situacao, lidas, candidatas, novas, avisadas, mensagem';
  return {
    uf: UF,
    automatico: process.env.LICITACOES_AUTO === '1',
    intervaloHoras: intervaloHoras(),
    whatsapp: destinos().length > 0,
    rodando: !!emAndamento,
    historico: db.prepare(`SELECT ${colunas} FROM licitacoes_buscas ORDER BY id DESC LIMIT 5`).all()
  };
}

/** Lista do painel: abertas e as que fecharam há menos de 30 dias. */
function listar() {
  const corte = new Date(Date.now() - 3 * 3600e3 - 30 * 864e5).toISOString().slice(0, 19);
  return db.prepare(`
    SELECT id, id_pncp, orgao, unidade, municipio, modalidade, numero, objeto, valor_estimado,
           srp, abertura, encerramento, link_pncp, link_origem, total_itens, itens_nossos,
           itens_me_epp, valor_nosso, situacao, avisada, achada_em
      FROM licitacoes WHERE encerramento >= ? OR situacao IN ('participar', 'ganha')
     ORDER BY encerramento LIMIT 1000
  `).all(corte).map(l => ({ ...l, aberta: l.encerramento > agoraBrasilia() }));
}

function itens(id) {
  const l = db.prepare('SELECT itens FROM licitacoes WHERE id = ?').get(id);
  return l ? JSON.parse(l.itens || '[]') : null;
}

const SITUACOES = ['nova', 'analisando', 'participar', 'descartada', 'ganha', 'perdida'];

function mudarSituacao(id, situacao) {
  if (!SITUACOES.includes(situacao)) return { erro: 'Situação inválida.' };
  const l = db.prepare('SELECT municipio, numero FROM licitacoes WHERE id = ?').get(id);
  if (!l) return null;
  db.prepare('UPDATE licitacoes SET situacao = ? WHERE id = ?').run(situacao, id);
  return { id, situacao, municipio: l.municipio, numero: l.numero };
}

module.exports = {
  buscar, agendar, situacao, listar, itens, mudarSituacao, mandarWhats,
  abertasQueValem, objetoInteressa, itemNosso, normalizar, distanciaKm, textoCertidoes, numeroDoBot,
  esperandoVaga, SITUACOES
};

/* ---- Terminal --------------------------------------------------------------- */

async function principal() {
  const args = process.argv.slice(2);
  if (args.includes('--teste-whats')) {
    if (!destinos().length) throw new Error('Defina LICITACOES_WHATS=fone:chave no .env (veja o topo deste arquivo).');
    const ok = await mandarWhats('Teste do robô de licitações do Atacado Polvo: o aviso está funcionando.');
    console.log(ok ? 'Mensagem enviada.' : 'O CallMeBot não aceitou: confira o fone e a chave.');
    return;
  }
  console.log(`Buscando compras públicas abertas no ${UF} (PNCP)...`);
  const avisar = !args.includes('--sem-aviso');
  let r;
  try {
    r = await buscar({ avisar });
  } catch (e) {
    if (avisar) await avisarFalha(e);
    throw e;
  }
  // Rodada diária sem nada novo: avisa, para o silêncio não parecer falha.
  if (avisar && !r.avisadas && destinos().length && !pendentesDeAviso().length) {
    await mandarWhats(`*Licitações no ${UF}:* nenhuma nova hoje.` + rodapeLista());
  }
  console.log(`${r.lidas} compras abertas lidas, ${r.candidatas} de limpeza, ${r.novas} novas, ${r.produtos} produtos da loja comparados, ` +
    `${r.avisadas} mandadas no WhatsApp (${r.segundos}s).`);
  // A lista inteira das que valem a pena (as mesmas regras do aviso).
  if (r.pdf) console.log(`PDF: ${r.pdf}`);
  if (r.pagina) console.log(`Página no GitHub: ${r.pagina}`);
  const abertas = abertasQueValem();
  console.log(`\n${abertas.length} abertas que valem a pena:`);
  for (const l of abertas) {
    console.log(`- ${dataCurta(l.encerramento)} | ${l.municipio}${distanciaTexto(l.municipio)} | ${l.itens_nossos}/${l.total_itens} nossos` +
      (l.valor_nosso ? ` (${reaisCurto(l.valor_nosso)})` : '') +
      (l.itens_me_epp ? `, ${l.itens_me_epp} ME/EPP` : '') + ` | ${l.objeto.slice(0, 70)}`);
  }
}

if (require.main === module) {
  // O teste do WhatsApp não é rodada: não conta para o vigia (server/vigia.js).
  const { registrarRodada } = require('./rodadas');
  (process.argv.includes('--teste-whats') ? principal() : registrarRodada('licitacoes', principal))
    .catch(e => { console.error(e.message); process.exit(1); });
}

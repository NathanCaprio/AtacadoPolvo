/* =========================================================================
   Testes do robô de licitações (server/licitacoes.js).

       node --test server/licitacoes.test.js

   Sobe o servidor de verdade num banco temporário, apontado (PNCP_URL) para
   um PNCP falso local e (LICITACOES_WHATS_URL) para um CallMeBot falso. O
   PNCP de verdade não entra em teste: a suíte não pode depender da internet
   nem gastar o limite de pedidos dele.

   O que importa travar:
   - serviço de limpeza e compra que não é nossa ficam de fora;
   - itens nossos e ME/EPP contados certo;
   - a situação dada no painel sobrevive a uma retificação do edital;
   - o WhatsApp recebe cada licitação uma vez só, e só as que têm item nosso;
   - itens que falharam são lidos de novo na rodada seguinte;
   - o PNCP só recebe GET;
   - rotas de admin respondem 401/403 como as outras.
   ========================================================================= */

'use strict';

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let processo, pncpFalso, whatsFalso, trayFalsa, BASE, banco, copiaCatalogo;

/* ---- PNCP falso ------------------------------------------------------------- */

// Datas no formato do PNCP (hora de Brasília, sem fuso), daqui a N dias.
const emDias = n => new Date(Date.now() - 3 * 3600e3 + n * 864e5).toISOString().slice(0, 19);

function compra(seq, municipio, objeto, extra = {}) {
  return {
    numeroControlePNCP: `88000000000100-1-${String(seq).padStart(6, '0')}/2026`,
    orgaoEntidade: { cnpj: '88000000000100', razaoSocial: `MUNICIPIO DE ${municipio.toUpperCase()}` },
    unidadeOrgao: { municipioNome: municipio, ufSigla: 'RS', nomeUnidade: 'PREFEITURA' },
    anoCompra: 2026, sequencialCompra: seq, numeroCompra: `${seq}/2026`,
    modalidadeNome: 'Pregão - Eletrônico', objetoCompra: objeto, srp: true,
    valorTotalEstimado: 12345.6, dataAberturaProposta: emDias(-2),
    dataEncerramentoProposta: emDias(10), dataAtualizacaoGlobal: '2026-11-01T10:00:00',
    linkSistemaOrigem: 'https://disputa.exemplo.gov.br/edital/' + seq,
    ...extra
  };
}

const item = (n, descricao, tipoBeneficio = 4) => ({
  numeroItem: n, descricao, quantidade: 10, unidadeMedida: 'UN', valorUnitarioEstimado: 5.5,
  tipoBeneficio, tipoBeneficioNome: { 1: 'Participação exclusiva para ME/EPP', 3: 'Cota reservada para ME/EPP', 4: 'Sem benefício' }[tipoBeneficio]
});

const pncp = {
  chamadas: [],
  itensComDefeito: true,    // a compra 5 responde 500 nos itens até isto virar false
  pregao: [
    [compra(1, 'Caxias do Sul', 'Aquisição de materiais de limpeza e higiene'),
     compra(2, 'Viamão', 'Prestação de serviços contínuos de limpeza com mão de obra'),
     compra(3, 'Pelotas', 'Aquisição de gêneros alimentícios para a merenda')],
    [compra(4, 'Santa Maria', 'Aquisição de material de higiene hospitalar')]
  ],
  dispensa: [compra(5, 'Panambi', 'Aquisição de sacos de lixo', { modalidadeNome: 'Dispensa' }),
    // Quatro dispensas que fecham antes da de Caxias: com ela são 5 avisos,
    // que não cabem numa mensagem só (POR_MENSAGEM = 4).
    ...[6, 7, 8, 9].map(n => compra(n, `Cidade ${n}`, 'Aquisição de detergente',
      { modalidadeNome: 'Dispensa', dataEncerramentoProposta: emDias(n - 4) }))],
  itens: {
    1: [item(1, 'DETERGENTE LÍQUIDO NEUTRO 500ML', 1), item(2, 'PAPEL HIGIÊNICO ROLÃO 300M', 3),
        item(3, 'ESPÉCULO NASAL INFANTIL')],
    4: [item(1, 'ESPÉCULO NASAL ADULTO'), item(2, 'CATETER NASAL')],
    5: [item(1, 'SACO PLÁSTICO PARA LIXO 100L PRETO', 1)],
    6: [item(1, 'DETERGENTE NEUTRO 5L')], 7: [item(1, 'DETERGENTE NEUTRO 5L')],
    8: [item(1, 'DETERGENTE NEUTRO 5L')], 9: [item(1, 'DETERGENTE NEUTRO 5L')]
  },
  // Vencedor publicado: resultados[compra][item] = { valor, fornecedor, cnpj, porte }.
  resultados: {}
};

function responder(res, status, corpo) {
  if (status === 204) { res.writeHead(204); return res.end(); }
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(corpo));
}

function tratarPncp(req, res) {
  pncp.chamadas.push([req.method, req.url]);
  const url = new URL(req.url, 'http://x');
  if (req.method !== 'GET') return responder(res, 405, {});

  if (url.pathname === '/api/consulta/v1/contratacoes/proposta') {
    const pagina = Number(url.searchParams.get('pagina'));
    const mod = url.searchParams.get('codigoModalidadeContratacao');
    if (url.searchParams.get('uf') !== 'RS') return responder(res, 204);
    const paginas = mod === '6' ? pncp.pregao : mod === '8' ? [pncp.dispensa] : [];
    if (!paginas[pagina - 1]) return responder(res, 204);
    return responder(res, 200, { data: paginas[pagina - 1], totalPaginas: paginas.length, numeroPagina: pagina });
  }

  const m = /^\/api\/pncp\/v1\/orgaos\/\d+\/compras\/2026\/(\d+)\/itens$/.exec(url.pathname);
  if (m) {
    if (m[1] === '5' && pncp.itensComDefeito) return responder(res, 500, {});
    const ganhos = pncp.resultados[m[1]] || {};
    const itens = (pncp.itens[m[1]] || []).map(i => ({ ...i, temResultado: !!ganhos[i.numeroItem],
      situacaoCompraItem: ganhos[i.numeroItem] ? 2 : 1 }));
    return responder(res, 200, url.searchParams.get('pagina') === '1' ? itens : []);
  }

  const r = /^\/api\/pncp\/v1\/orgaos\/\d+\/compras\/2026\/(\d+)\/itens\/(\d+)\/resultados$/.exec(url.pathname);
  if (r) {
    const g = pncp.resultados[r[1]]?.[r[2]];
    if (!g) return responder(res, 204);
    return responder(res, 200, [{ numeroItem: Number(r[2]), valorUnitarioHomologado: g.valor, quantidadeHomologada: 10,
      nomeRazaoSocialFornecedor: g.fornecedor, niFornecedor: g.cnpj, porteFornecedorNome: g.porte,
      ordemClassificacaoSrp: 1, dataResultado: '2026-11-20', dataCancelamento: null }]);
  }
  responder(res, 404, {});
}

const whats = { pedidos: [], recusar: false };   // recusar: responde 200 com erro no corpo

/* Vitrine da Tray falsa: /web_api/products em ISO-8859-1, 50 por página,
   como a de verdade. fora = responde 503 (testa a cópia local).          */
const tray = {
  fora: false,
  produtos: ['Detergente Neutro 500ml Ypê', 'Papel Higiênico Rolão 300m c/8 Rolos', 'Saco de Lixo 100L Preto 100un',
    'Água Sanitária 5L Clean Vale', 'Garfo Refeição Cristal 50un', 'Kit Pano 40x67 Alvejado c/ 4un']
    .map((name, i) => ({ Product: { id: String(i + 1), name } }))
};
function tratarTray(req, res) {
  const url = new URL(req.url, 'http://x');
  if (tray.fora || url.pathname !== '/web_api/products') { res.writeHead(503); return res.end(); }
  const pagina = Number(url.searchParams.get('page') || 1);
  const corpo = JSON.stringify({ paging: { total: tray.produtos.length, page: pagina, limit: 50 },
    Products: tray.produtos.slice((pagina - 1) * 50, pagina * 50) });
  res.writeHead(200, { 'Content-Type': 'application/json; charset=ISO-8859-1' });
  res.end(Buffer.from(corpo, 'latin1'));
}

/* ---- Infra ---------------------------------------------------------------- */

function portaLivre() {
  return new Promise(resolve => {
    const s = http.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

function criarCliente() {
  let cookie = '';
  return async function req(caminho, { metodo = 'GET', corpo } = {}) {
    const res = await fetch(BASE + caminho, {
      method: metodo,
      headers: {
        ...(corpo ? { 'Content-Type': 'application/json' } : {}),
        ...(cookie ? { Cookie: cookie } : {})
      },
      body: corpo ? JSON.stringify(corpo) : undefined
    });
    for (const c of res.headers.getSetCookie()) {
      const [par] = c.split(';');
      cookie = par.endsWith('=') ? '' : par;
    }
    const texto = await res.text();
    let dados = texto;
    try { dados = JSON.parse(texto); } catch { /* não é JSON */ }
    return { status: res.status, dados };
  };
}

let sequencia = 0;
async function novaConta() {
  const req = criarCliente();
  const email = `lic${++sequencia}.${Date.now()}@exemplo.com`;
  const r = await req('/api/auth/cadastrar', {
    metodo: 'POST', corpo: { nome: 'Teste Licitação', email, senha: 'senhaboa123' }
  });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  return { req, email };
}

async function novoAdmin() {
  const conta = await novaConta();
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(banco);
  db.prepare(`UPDATE clientes SET papel = 'admin' WHERE email = ?`).run(conta.email);
  db.close();
  return conta.req;
}

/** Dispara uma busca e espera ela terminar. Devolve a lista final. */
async function buscar(admin) {
  const r = await admin('/api/admin/licitacoes/buscar', { metodo: 'POST' });
  assert.equal(r.status, 202, JSON.stringify(r.dados));
  for (let i = 0; i < 200; i++) {
    const s = await admin('/api/admin/licitacoes');
    if (!s.dados.busca.rodando) return s.dados;
    await new Promise(ok => setTimeout(ok, 50));
  }
  throw new Error('a busca não terminou a tempo');
}

const porMunicipio = (lista, nome) => lista.licitacoes.find(l => l.municipio === nome);

before(async () => {
  trayFalsa = http.createServer(tratarTray);
  await new Promise(ok => trayFalsa.listen(0, '127.0.0.1', ok));
  copiaCatalogo = path.join(os.tmpdir(), `polvo-catalogo-${process.pid}-${Date.now()}.json`);
  pncpFalso = http.createServer(tratarPncp);
  await new Promise(ok => pncpFalso.listen(0, '127.0.0.1', ok));
  whatsFalso = http.createServer((req, res) => {
    whats.pedidos.push(new URL(req.url, 'http://x'));
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(whats.recusar ? '<p>APIKey is invalid. Please check it.</p>'
      : '<p>Message queued. You will receive it in a few seconds.</p>');
  });
  await new Promise(ok => whatsFalso.listen(0, '127.0.0.1', ok));

  banco = path.join(os.tmpdir(), `polvo-lic-${process.pid}-${Date.now()}.db`);
  const porta = await portaLivre();
  BASE = `http://127.0.0.1:${porta}`;

  processo = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    env: {
      ...process.env,
      BANCO: banco,
      TRAY_LOJA_URL: `http://127.0.0.1:${trayFalsa.address().port}`,
      CATALOGO_TRAY: copiaCatalogo,
      PORTA: String(porta),
      PNCP_URL: `http://127.0.0.1:${pncpFalso.address().port}/api`,
      LICITACOES_WHATS: '5551999990000:chave123',
      LICITACOES_WHATS_URL: `http://127.0.0.1:${whatsFalso.address().port}/whatsapp.php`,
      LICITACOES_PAUSA_MS: '0',
      LICITACOES_WHATS_MAX: '660',   // cabem 3 blocos curtos + o link do PDF por mensagem
      LICITACOES_DIA_RESUMO: 'todos',     // resumo de resultados em qualquer dia
      LICITACOES_CNPJ: '37.418.777/0001-80',
      LICITACOES_AUTO: '0',
      LICITACOES_UF: 'RS',
      LICITACOES_PDF_PASTA: '',          // sem Edge nos testes
      LICITACOES_PAGINA_REPO: '',        // sem push nos testes (o git tem teste próprio)
      LICITACOES_LISTA_LINK: 'https://polvo.github.io/licitacoes/',
      ERP_EMAIL: '', ERP_SENHA: '',
      BACKUP_AUTO: '0',
      LIMITE_CADASTRO: '500',
      LIMITE_LOGIN: '500'
    },
    stdio: 'ignore'
  });

  for (let i = 0; i < 50; i++) {
    try { await fetch(BASE + '/api/auth/eu'); return; } catch { await new Promise(ok => setTimeout(ok, 100)); }
  }
  throw new Error('o servidor não subiu');
});

after(() => {
  processo?.kill();
  pncpFalso?.close();
  whatsFalso?.close();
  trayFalsa?.close();
  try { fs.unlinkSync(copiaCatalogo); } catch { /* pode não existir */ }
  for (const sufixo of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(banco + sufixo); } catch { /* Windows segura o arquivo um instante */ }
  }
});

/* ---- Testes ------------------------------------------------------------------ */

describe('rotas de admin', () => {
  test('sem login: 401; cliente comum: 403', async () => {
    const anonimo = criarCliente();
    assert.equal((await anonimo('/api/admin/licitacoes')).status, 401);
    assert.equal((await anonimo('/api/admin/licitacoes/buscar', { metodo: 'POST' })).status, 401);

    const { req } = await novaConta();
    assert.equal((await req('/api/admin/licitacoes')).status, 403);
    assert.equal((await req('/api/admin/licitacoes/buscar', { metodo: 'POST' })).status, 403);
    assert.equal((await req('/api/admin/licitacoes/1', { metodo: 'PATCH', corpo: { situacao: 'nova' } })).status, 403);
    assert.equal((await req('/api/admin/licitacoes/1/itens')).status, 403);
  });
});

describe('busca no PNCP', () => {
  let admin, primeira;

  before(async () => {
    admin = await novoAdmin();
    primeira = await buscar(admin);
  });

  test('fica só com compra de produto que vendemos', () => {
    const nomes = primeira.licitacoes.map(l => l.municipio).filter(m => !m.startsWith('Cidade ')).sort();
    assert.deepEqual(nomes, ['Caxias do Sul', 'Panambi', 'Santa Maria']);   // sem serviço nem merenda
  });

  test('conta itens nossos e reservados a ME/EPP', () => {
    const caxias = porMunicipio(primeira, 'Caxias do Sul');
    assert.equal(caxias.total_itens, 3);
    assert.equal(caxias.itens_nossos, 2);
    assert.equal(caxias.itens_me_epp, 2);      // exclusivo + cota reservada
    assert.equal(caxias.aberta, true);
    assert.equal(caxias.situacao, 'nova');
    assert.match(caxias.link_pncp, /^https:\/\/pncp\.gov\.br\/app\/editais\/88000000000100\/2026\/1$/);

    assert.equal(porMunicipio(primeira, 'Santa Maria').itens_nossos, 0);
    assert.equal(porMunicipio(primeira, 'Panambi').total_itens, null);   // itens falharam
  });

  test('histórico da busca registra contagens e a falha dos itens', () => {
    const h = primeira.busca.historico[0];
    assert.equal(h.situacao, 'ok');
    assert.equal(h.lidas, 9);
    assert.equal(h.candidatas, 7);
    assert.equal(h.novas, 7);
    assert.equal(h.avisadas, 5);
    assert.match(h.mensagem, /1 compra\(s\) sem itens/);
    assert.equal(primeira.busca.whatsapp, true);
  });

  test('WhatsApp: todas as que têm item nosso, juntadas até o limite de tamanho, a mais urgente primeiro', () => {
    assert.equal(whats.pedidos.length, 2);
    const [p1, p2] = whats.pedidos;
    assert.equal(p1.searchParams.get('phone'), '5551999990000');
    assert.equal(p1.searchParams.get('apikey'), 'chave123');

    const t1 = p1.searchParams.get('text');
    assert.match(t1, /^\*Licitações novas no RS\* \(5\) · 1\/2\n/);
    assert.ok(t1.length <= 660, String(t1.length));
    assert.deepEqual(t1.match(/Cidade \d/g), ['Cidade 6', 'Cidade 7', 'Cidade 8']);
    assert.match(t1, /\(em 2 dias\)/);              // Cidade 6: emDias(6 - 4)
    assert.match(t1, /\*Cidade 6\*[^\n]* · \*DISPENSA\*\n/);   // selo da dispensa
    assert.doesNotMatch(t1, /· Dispensa/);

    const t2 = p2.searchParams.get('text');
    assert.match(t2, /^\*Licitações novas no RS\* \(5\) · 2\/2\n/);
    assert.deepEqual(t2.match(/Cidade \d|Caxias do Sul/g), ['Cidade 9', 'Caxias do Sul']);
    // (R$ 110) = só os 2 itens nossos: 10 un x R$ 5,50 cada.
    assert.match(t2, /2 de 3 itens nossos \(R\$ 110\) · 2 só ME\/EPP/);
    assert.match(t2, /edital R\$ 12 mil/);
    assert.match(t2, /\*Caxias do Sul\* \(~130 km\) · Pregão - Eletrônico\n/);   // pregão sem selo
    assert.match(t2, /\(em 10 dias\)/);
    assert.match(t2, /https:\/\/pncp\.gov\.br\/app\/editais\/88000000000100\/2026\/1/);
    // O link da lista vai só no fim da última mensagem.
    assert.match(t2, /\n\nLista completa \(\d+ abertas\): https:\/\/polvo\.github\.io\/licitacoes\/$/);
    assert.doesNotMatch(t1, /Lista completa/);
    assert.doesNotMatch(t1 + t2, /Santa Maria|Panambi|painel|disputa\.exemplo/);
  });

  test('itens de uma compra; 404 para id que não existe', async () => {
    const caxias = porMunicipio(primeira, 'Caxias do Sul');
    const r = await admin(`/api/admin/licitacoes/${caxias.id}/itens`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.dados.itens.map(i => [i.nosso, i.meEpp]), [[true, true], [true, true], [false, false]]);
    // Cada item nosso diz qual produto da loja (Tray) corresponde a ele.
    assert.deepEqual(r.dados.itens.map(i => i.produto),
      ['Detergente Neutro 500ml Ypê', 'Papel Higiênico Rolão 300m c/8 Rolos', null]);
    assert.equal((await admin('/api/admin/licitacoes/999999/itens')).status, 404);
  });

  test('catálogo da Tray: grava cópia e usa ela quando a Tray está fora', async () => {
    const copia = JSON.parse(fs.readFileSync(copiaCatalogo, 'utf8'));
    assert.equal(copia.length, tray.produtos.length);
    assert.equal(copia[0].nome, 'Detergente Neutro 500ml Ypê');           // acento lido certo (latin1)

    tray.fora = true;
    try {
      const r = await buscar(admin);
      assert.match(r.busca.historico[0].mensagem, /Tray fora: catálogo da última cópia/);
      assert.equal(porMunicipio(r, 'Caxias do Sul').itens_nossos, 2);   // continua pelo catálogo
    } finally {
      tray.fora = false;
    }
  });

  test('situação: valida, grava e entra na auditoria', async () => {
    const caxias = porMunicipio(primeira, 'Caxias do Sul');
    assert.equal((await admin(`/api/admin/licitacoes/${caxias.id}`, { metodo: 'PATCH', corpo: { situacao: 'xpto' } })).status, 400);
    assert.equal((await admin('/api/admin/licitacoes/999999', { metodo: 'PATCH', corpo: { situacao: 'nova' } })).status, 404);
    const r = await admin(`/api/admin/licitacoes/${caxias.id}`, { metodo: 'PATCH', corpo: { situacao: 'participar' } });
    assert.equal(r.status, 200);
    assert.equal(r.dados.situacao, 'participar');

    const aud = await admin('/api/admin/auditoria');
    const acoes = aud.dados.registros.map(a => a.acao);
    assert.ok(acoes.includes('licitacao_situacao'));
    assert.ok(acoes.includes('licitacoes_buscar'));
  });

  test('segunda rodada: retificação mantém a situação, relê itens que falharam, não repete aviso', async () => {
    const caxias = pncp.pregao[0][0];
    caxias.dataEncerramentoProposta = emDias(15);           // edital retificado
    caxias.dataAtualizacaoGlobal = '2026-11-20T10:00:00';
    pncp.itensComDefeito = false;

    const segunda = await buscar(admin);
    const c = porMunicipio(segunda, 'Caxias do Sul');
    assert.equal(c.situacao, 'participar');
    assert.equal(c.encerramento, caxias.dataEncerramentoProposta);
    assert.equal(segunda.busca.historico[0].novas, 0);

    const panambi = porMunicipio(segunda, 'Panambi');
    assert.equal(panambi.total_itens, 1);
    assert.equal(panambi.itens_nossos, 1);

    assert.equal(whats.pedidos.length, 3);
    const texto = whats.pedidos[2].searchParams.get('text');
    assert.match(texto, /^\*Licitações novas no RS\* \(1\)\n/);   // sem "1/1"
    assert.match(texto, /Panambi/);
    assert.doesNotMatch(texto, /Caxias do Sul|Santa Maria|Cidade/);
  });

  test('CallMeBot recusou (200 com erro no corpo): não marca, manda na rodada seguinte', async () => {
    pncp.dispensa.push(compra(10, 'Cidade Nova', 'Aquisição de detergente', { modalidadeNome: 'Dispensa' }));
    pncp.itens[10] = [item(1, 'DETERGENTE NEUTRO 5L')];
    const antes = whats.pedidos.length;

    whats.recusar = true;
    const recusada = await buscar(admin);
    assert.equal(recusada.busca.historico[0].avisadas, 0);
    assert.equal(porMunicipio(recusada, 'Cidade Nova').avisada, 0);

    whats.recusar = false;
    const aceita = await buscar(admin);
    assert.equal(aceita.busca.historico[0].avisadas, 1);
    assert.equal(porMunicipio(aceita, 'Cidade Nova').avisada, 1);
    assert.match(whats.pedidos.at(-1).searchParams.get('text'), /Cidade Nova/);
    assert.equal(whats.pedidos.length, antes + 2);
  });

  test('aviso: pula compra com quase nada nosso e junta o processo publicado duas vezes', async () => {
    // 1 item nosso em 10: abaixo de 5 itens e de 25% -> não avisa.
    pncp.dispensa.push(compra(11, 'Cidade Pouca', 'Aquisição de material de limpeza e ferramentas',
      { modalidadeNome: 'Dispensa' }));
    pncp.itens[11] = [item(1, 'DETERGENTE NEUTRO 5L'),
      ...Array.from({ length: 9 }, (_, n) => item(n + 2, `CHAVE DE FENDA ${n}`))];
    // O mesmo processo com dois números de controle; uma cópia com o prefixo
    // do Portal de Compras Públicas (como o de Pontão no PNCP de verdade).
    for (const [n, prefixo] of [[12, ''], [13, '[Portal de Compras Públicas] - ']]) {
      pncp.dispensa.push(compra(n, 'Cidade Dupla', prefixo + 'Aquisição de água sanitária',
        { modalidadeNome: 'Dispensa' }));
      pncp.itens[n] = [item(1, 'ÁGUA SANITÁRIA 5L')];
    }
    tray.produtos.push({ Product: { id: '99', name: 'Água Sanitária 5L Clean Vale' } });
    const antes = whats.pedidos.length;

    const depois = await buscar(admin);
    assert.equal(whats.pedidos.length, antes + 1);
    const texto = whats.pedidos.at(-1).searchParams.get('text');
    assert.equal(texto.match(/Cidade Dupla/g).length, 1);
    assert.match(texto, /^\*Licitações novas no RS\* \(1\)\n/);
    assert.doesNotMatch(texto, /Cidade Pouca/);
    // As duas cópias ficam marcadas; a pouco relevante continua esperando.
    assert.deepEqual(depois.licitacoes.filter(l => l.municipio === 'Cidade Dupla').map(l => l.avisada), [1, 1]);
    assert.equal(porMunicipio(depois, 'Cidade Pouca').avisada, 0);
    assert.equal(porMunicipio(depois, 'Cidade Pouca').itens_nossos, 1);
  });

  test('resultados: lê quem ganhou, manda o resumo e usa o desconto do órgão no aviso seguinte', async () => {
    // Fecham Caxias (2 itens nossos) e as Cidades 6 a 9 (1 cada): 6 itens.
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(banco);
    db.prepare(`UPDATE licitacoes SET encerramento = ? WHERE municipio IN
                ('Caxias do Sul', 'Cidade 6', 'Cidade 7', 'Cidade 8', 'Cidade 9')`).run(emDias(-2));
    db.close();
    // Estimado R$ 5,50; vencedor R$ 4,40 = 20% abaixo. Um item de Caxias é nosso (CNPJ do Polvo).
    const concorrente = { valor: 4.4, fornecedor: 'LIMPA TUDO LTDA', cnpj: '11111111000111', porte: 'ME' };
    pncp.resultados[1] = { 1: { ...concorrente, cnpj: '37418777000180', fornecedor: 'POLVO' }, 2: concorrente };
    for (const n of [6, 7, 8, 9]) pncp.resultados[n] = { 1: concorrente };
    const antes = whats.pedidos.length;

    await buscar(admin);
    const textos = whats.pedidos.slice(antes).map(p => p.searchParams.get('text'));
    const resumo = textos.join('\n\n');
    assert.match(resumo, /\*Resultados das licitações\* \(5\)/);
    assert.match(resumo, /\*Caxias do Sul\*[^\n]*\n2 itens nossos homologados · 20% abaixo do estimado\n\*Ganhamos 1 item!\*/);
    assert.match(resumo, /\*Cidade 6\*[^\n]*\n1 item nosso homologado · 20% abaixo do estimado\nMais levou: LIMPA TUDO LTDA \(ME\), 1 item/);

    // Nova compra do mesmo órgão: o aviso traz o desconto dos vencedores ali.
    pncp.dispensa.push(compra(14, 'Cidade Seguinte', 'Aquisição de detergente', { modalidadeNome: 'Dispensa' }));
    pncp.itens[14] = [item(1, 'DETERGENTE NEUTRO 5L')];
    const antes2 = whats.pedidos.length;
    await buscar(admin);
    const aviso = whats.pedidos.slice(antes2).map(p => p.searchParams.get('text')).join('\n');
    assert.match(aviso, /Cidade Seguinte[\s\S]*Nesse órgão os vencedores ficaram 20% abaixo do estimado \(6 itens\)/);
    assert.doesNotMatch(aviso, /Resultados das licitações/);               // resumo não repete
  });

  test('busca que falha avisa no WhatsApp (npm run licitacoes)', async () => {
    const antes = whats.pedidos.length;
    const bancoFalha = path.join(os.tmpdir(), `polvo-lic-falha-${process.pid}-${Date.now()}.db`);
    const saida = await new Promise(ok => {
      const p = spawn(process.execPath, ['--no-warnings', path.join(__dirname, 'licitacoes.js')], {
        env: { ...process.env, BANCO: bancoFalha, PNCP_URL: 'http://127.0.0.1:1/api', LICITACOES_PAUSA_MS: '0',
               LICITACOES_WHATS: '5551999990000:chave123',
               LICITACOES_WHATS_URL: `http://127.0.0.1:${whatsFalso.address().port}/whatsapp.php` }
      });
      p.on('exit', codigo => ok(codigo));
    });
    for (const sufixo of ['', '-wal', '-shm']) { try { fs.unlinkSync(bancoFalha + sufixo); } catch { /* ok */ } }
    assert.equal(saida, 1);
    assert.equal(whats.pedidos.length, antes + 1);
    assert.match(whats.pedidos.at(-1).searchParams.get('text'), /busca de hoje falhou \(PNCP fora do ar/);
  });

  test('rodada diária sem nada novo avisa "nenhuma nova hoje" (npm run licitacoes)', async () => {
    const antes = whats.pedidos.length;
    const saida = await new Promise(ok => {
      const p = spawn(process.execPath, ['--no-warnings', path.join(__dirname, 'licitacoes.js')], {
        env: { ...process.env, BANCO: banco,      // banco dos testes: tudo já foi avisado
               TRAY_LOJA_URL: `http://127.0.0.1:${trayFalsa.address().port}`, CATALOGO_TRAY: copiaCatalogo,
               PNCP_URL: `http://127.0.0.1:${pncpFalso.address().port}/api`, LICITACOES_PAUSA_MS: '0',
               LICITACOES_WHATS: '5551999990000:chave123',
               LICITACOES_WHATS_URL: `http://127.0.0.1:${whatsFalso.address().port}/whatsapp.php`,
               LICITACOES_PDF_PASTA: '', LICITACOES_PAGINA_REPO: '', LICITACOES_UF: 'RS',
               LICITACOES_LISTA_LINK: 'https://polvo.github.io/licitacoes/' },
        stdio: 'ignore'
      });
      p.on('exit', codigo => ok(codigo));
    });
    assert.equal(saida, 0);
    assert.ok(whats.pedidos.length > antes);
    const texto = whats.pedidos.at(-1).searchParams.get('text');
    assert.match(texto, /^\*Licitações no RS:\* nenhuma nova hoje\.\n\nLista completa \(\d+ abertas\): https:\/\/polvo/);
  });

  test('o PNCP só recebe GET', () => {
    assert.ok(pncp.chamadas.length > 0);
    assert.deepEqual([...new Set(pncp.chamadas.map(([m]) => m))], ['GET']);
  });
});

describe('comparação com o catálogo da Tray', () => {
  const { indice, casar } = require('./catalogo-tray');
  const idx = indice(['Detergente 5L Actualy Neutro', 'Papel Higiênico Rolão Florax 300m', 'Papel Toalha Interfolhado Montana',
    'Saco de Lixo 100L Premium Preto', 'Kit Pano 40x67 Alvejado c/ 4un', 'Esponja de Aço Nobre', 'Pano Flanela Branca 28x38cm',
    'Garfo Refeição Especial Cristal 50un', 'Copo 200ml Transparente Copobel 100un', 'Vassoura de Nylon',
    'Pasta Plástica Folha Ofício A4 Azul', 'Desengripante Spray 300ml', 'Desengordurante Multiuso 500ml',
    'Ácido Oxálico 1kg', 'Refil Mop Triangular Microfibra', 'Água Sanitária 5L Clean Vale',
    'Álcool em Gel Acendedor Flops 5L', 'Álcool em Gel 70 Bactericida Flops 500ml'].map(nome => ({ nome })));

  test('acha o produto da loja pelo nome do edital', () => {
    for (const [edital, produto] of [
      ['DETERGENTE LÍQUIDO NEUTRO 500ML', 'Detergente 5L Actualy Neutro'],
      ['LOTE 14 - Papel Higiênico Folha Dupla', 'Papel Higiênico Rolão Florax 300m'],
      ['SACO PLÁSTICO PARA LIXO 100L PRETO', 'Saco de Lixo 100L Premium Preto'],
      ['Toalha interfolhada de papel 2 dobras', 'Papel Toalha Interfolhado Montana'],   // outra ordem
      ['PANO DE CHÃO 100% algodão', 'Kit Pano 40x67 Alvejado c/ 4un'],                  // nome da loja
      ['Lã de aço 25g', 'Esponja de Aço Nobre'],
      ['FLANELA BRANCA PARA LIMPEZA', 'Pano Flanela Branca 28x38cm'],
      ['VASSOURA DE NYLON COM CABO DE MADEIRA', 'Vassoura de Nylon'],                   // madeira é do cabo
      ['REFIL PARA ESFREGAO MOP', 'Refil Mop Triangular Microfibra'],
      ['DESENGRIPANTE SPRAY 300ML', 'Desengripante Spray 300ml'],
      ['ÁGUA SANITÁRIA 1L', 'Água Sanitária 5L Clean Vale'],
      ['ÁLCOOL EM GEL 70% 500ML', 'Álcool em Gel 70 Bactericida Flops 500ml'],        // não o acendedor
      ['Álcool gel acendedor para churrasqueira', 'Álcool em Gel Acendedor Flops 5L']
    ]) assert.equal(casar(idx, edital), produto, edital);
  });

  test('não casa o que só parece', () => {
    for (const edital of ['Garfo de mesa (refeição); em aço inox', 'COPO DE VIDRO TRANSPARENTE 350ML',
      'Papel Manteiga material: celulose vegetal', 'Folha A4 180g pct 100', 'Ácido acético 5%', 'Água mineral 500ml',
      'Espéculo nasal infantil', 'Papel de presente']) {
      assert.equal(casar(idx, edital), null, edital);
    }
  });
});

describe('vocabulário', () => {
  // Carrega o módulo num banco próprio, sem encostar no do servidor.
  process.env.BANCO = path.join(os.tmpdir(), `polvo-lic-voc-${process.pid}-${Date.now()}.db`);
  const { objetoInteressa, itemNosso, distanciaKm, textoCertidoes } = require('./licitacoes');

  test('certidões: avisa 15/7/3/1/0 dias antes e todo dia depois de vencida', () => {
    process.env.LICITACOES_CERTIDOES = 'CND Federal=2026-12-20; FGTS=2026-12-12;CNDT=2026-12-01;Estadual=2027-06-30';
    try {
      const t = textoCertidoes('2026-12-05');
      assert.match(t, /^\*Certidões da empresa\*/);
      assert.match(t, /CND Federal: vence em 15 dias \(20\/12\)/);
      assert.match(t, /FGTS: vence em 7 dias \(12\/12\)/);
      assert.match(t, /\*CNDT: VENCIDA desde 01\/12\*/);
      assert.doesNotMatch(t, /Estadual/);
      assert.equal(textoCertidoes('2026-11-01'), '');                     // nada perto de vencer
      assert.match(textoCertidoes('2026-12-11'), /FGTS: vence amanhã/);
    } finally {
      delete process.env.LICITACOES_CERTIDOES;
    }
  });

  test('vaga no CallMeBot: só vale número inteiro, e só para quem ainda não tem chave', () => {
    const { numeroDoBot, esperandoVaga } = require('./licitacoes');
    assert.equal(numeroDoBot('<p>Add +34******** ... The bot is currently full. Please check back</p>'), null);
    assert.equal(numeroDoBot('<b>Add the phone number</b> <strong>+34 644 59 71 67</strong> into'), '+34 644 59 71 67');
    assert.equal(numeroDoBot('<p>+34********</p>'), null);
    const antes = { ...process.env };
    try {
      process.env.LICITACOES_WHATS = '555195266894:111';
      process.env.LICITACOES_ESPERA_VAGA = '51 99692-1995, 5551 9526-6894';
      assert.deepEqual(esperandoVaga(), ['51 99692-1995']);            // o 2º já tem chave (sem o 9)
      process.env.LICITACOES_WHATS += ',555196921995:222';
      assert.deepEqual(esperandoVaga(), []);
    } finally {
      for (const k of ['LICITACOES_WHATS', 'LICITACOES_ESPERA_VAGA']) {
        if (antes[k] == null) delete process.env[k]; else process.env[k] = antes[k];
      }
    }
  });

  test('PDF: separa por dia de fechamento, escapa o texto do órgão e resume', () => {
    const { htmlDaLista } = require('./licitacoes-pdf');
    const l = (municipio, encerramento, extra = {}) => ({ municipio, encerramento, modalidade: 'Pregão - Eletrônico',
      objeto: '[Portal de Compras Públicas] - MATERIAL DE LIMPEZA <b>', total_itens: 10, itens_nossos: 8,
      itens_me_epp: 0, valor_nosso: 25000, link_pncp: 'https://pncp.gov.br/app/editais/1/2026/1', ...extra });
    const html = htmlDaLista([
      l('Esteio', '2026-12-01T08:00:00'), l('Quaraí', '2026-12-01T09:00:00', { itens_me_epp: 3, valor_nosso: 2.4e6 }),
      l('Caxias do Sul', '2026-12-04T14:00:00', { valor_nosso: null })
    ], { hoje: '2026-11-30', distanciaKm });
    assert.match(html, /Fecham amanhã · terça, 01\/12/);
    assert.match(html, /Fecham em 4 dias · sexta, 04\/12/);
    assert.equal(html.match(/class="dia"/g).length, 2);
    assert.match(html, /Material de limpeza &lt;b&gt;/);       // sem o prefixo do portal, escapado
    assert.doesNotMatch(html, /limpeza <b>/i);
    assert.match(html, /região · Pregão Eletrônico/);
    assert.match(html, /R\$ 2,4 mi/);                            // soma do resumo
    assert.match(html, /<b>2<\/b><span>até 150 km/);
    assert.match(htmlDaLista([], { hoje: '2026-11-30', distanciaKm }), /Nenhuma licitação aberta/);
    assert.doesNotMatch(html, /viewport|noindex|Salvar PDF/);      // o PDF não leva nada da web

    const web = htmlDaLista([l('Esteio', '2026-12-01T08:00:00')], { hoje: '2026-11-30', distanciaKm, web: true });
    assert.match(web, /<meta name="viewport"/);
    assert.match(web, /<meta name="robots" content="noindex, nofollow">/);
    assert.match(web, /<button class="imprimir" onclick="print\(\)">Salvar PDF<\/button>/);
    assert.match(web, /max-width: 760px/);
  });

  test('página: grava, faz commit e push no repositório da lista; sem mudança, não comita', async () => {
    const { execFileSync } = require('node:child_process');
    const { publicarPagina } = require('./licitacoes-pdf');
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'polvo-pagina-'));
    const remoto = path.join(pasta, 'remoto.git'), clone = path.join(pasta, 'clone');
    const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();
    git('init', '-q', '--bare', '-b', 'main', remoto);
    git('clone', '-q', remoto, clone);
    git('-C', clone, 'config', 'user.name', 'Teste');
    git('-C', clone, 'config', 'user.email', 'teste@exemplo.invalid');
    git('-C', clone, 'checkout', '-q', '-b', 'main');
    const antes = process.env.LICITACOES_PAGINA_REPO;
    try {
      const opcoes = { hoje: '2026-11-30', distanciaKm };
      delete process.env.LICITACOES_PAGINA_REPO;
      assert.equal(await publicarPagina([], opcoes), null);                // desligada
      process.env.LICITACOES_PAGINA_REPO = path.join(pasta, 'nao-existe');
      await assert.rejects(publicarPagina([], opcoes), /não é um repositório git/);

      process.env.LICITACOES_PAGINA_REPO = clone;
      assert.equal(await publicarPagina([], opcoes), 'publicada');
      assert.match(git('--git-dir', remoto, 'log', '--format=%s', 'main'), /^Licitações abertas em 2026-11-30$/);
      assert.match(git('--git-dir', remoto, 'show', 'main:index.html'), /noindex/);
      assert.equal(git('--git-dir', remoto, 'show', 'main:robots.txt'), 'User-agent: *\nDisallow: /');
      assert.equal(await publicarPagina([], opcoes), 'sem mudança');
      assert.equal(git('--git-dir', remoto, 'rev-list', '--count', 'main'), '1');
    } finally {
      if (antes == null) delete process.env.LICITACOES_PAGINA_REPO; else process.env.LICITACOES_PAGINA_REPO = antes;
      fs.rmSync(pasta, { recursive: true, force: true });
    }
  });

  test('distância de Porto Alegre pelo nome do município (com acento e apóstrofo)', () => {
    assert.equal(distanciaKm('Porto Alegre'), 0);
    assert.equal(distanciaKm('Caxias do Sul'), 130);
    assert.ok(distanciaKm('Quaraí') > 500);
    assert.ok(distanciaKm("Sant'Ana do Livramento") > 400);
    assert.equal(distanciaKm('Cidade Inventada'), null);
  });
  after(() => {
    for (const sufixo of ['', '-wal', '-shm']) {
      try { fs.unlinkSync(process.env.BANCO + sufixo); } catch { /* aberto neste processo */ }
    }
  });

  test('objeto: produto entra, serviço e o que não vendemos ficam fora', () => {
    for (const o of ['Aquisição de materiais de limpeza e higiene', 'Fornecimento de materiais para copa e cozinha',
                     'Registro de preços de sacos de lixo', 'AQUISIÇÃO DE PAPEL HIGIÊNICO E PAPEL TOALHA']) {
      assert.equal(objetoInteressa(o), true, o);
    }
    for (const o of ['Prestação de serviços contínuos de limpeza e conservação',
                     'Serviço de limpeza de caixas d’água e dedetização', 'Aquisição de combustíveis: gasolina e álcool',
                     'Aquisição de café e açúcar', 'Aquisição de caminhão coletor compactador de lixo',
                     'REFEIÇÕES PRONTAS TIPO MARMITEX',
                     'Aquisição de espéculo nasal infantil, descartável, espaçador valvulado',
                     'Instrumental Médico Hospitalar (BALDE, BANDEJA E OUTROS)',
                     'Fornecimento de medicamentos, desinfetantes e vacinas de uso veterinário',
                     'Aquisição de sacolas plásticas personalizadas para a farmácia',
                     'Cooktop elétrico, forno, caixa de gordura inox com cesto removível']) {
      assert.equal(objetoInteressa(o), false, o);
    }
  });

  test('item: casa pelo começo da descrição, sem pegar palavra parecida', () => {
    for (const i of ['DETERGENTE LÍQUIDO NEUTRO 500ML', 'Rodo de espuma 40cm', 'Pano de chão alvejado',
                     'ÁLCOOL ETÍLICO 70%', 'Papel A4 75g', 'Luva de procedimento M',
                     'LOTE 16 - Saco de lixo 100 L preto', 'SACO, MATERIAL:POLIETILENO, COR:PRETA',
                     'PAR DE LUVA PARA LIMPEZA TAMANHO M', 'Código GHC: 3707 Especificação: Detergente',
                     'TOALHA PAPEL, ABSORVENTE, 2 ROLOS', 'Copo 200ml']) {
      assert.equal(itemNosso(i), true, i);
    }
    for (const i of ['Espéculo nasal infantil', 'Cerâmica para piso', 'Rodovia', 'Chave de fenda', 'Alface',
                     'Dipirona 500mg comprimido revestido, embalado em saco plástico',
                     'CREME DE LEITE. EMBALAGEM LONGA VIDA', 'Lençol de elástico branco', 'Copo de vidro 200 ml',
                     'REFEIÇÃO PRONTA TIPO MARMITEX - 400 GRAMAS', 'Lâmpada - Laringoscópio, Tipo: LED',
                     'Bebida láctea sem álcool']) {
      assert.equal(itemNosso(i), false, i);
    }
  });
});

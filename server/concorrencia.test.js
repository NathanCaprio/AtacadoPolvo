/* =========================================================================
   Testes do robô de preços da concorrência (server/concorrencia.js).

       node --test server/concorrencia.test.js

   Roda o robô de verdade (npm run concorrencia) num banco temporário,
   apontado para lojas falsas locais (nossa Tray e Jale na Tray) e um
   CallMeBot falso. As lojas de verdade não entram em teste.

   O que importa travar:
   - a planilha do Excel é lida em UTF-8 ou Windows-1252, e "não" tira o par;
   - pesquisa manual: preço anotado entra no dia da anotação; sem preço ou
     vencida, o relatório avisa e deixa fora da conta;
   - a embalagem sai certa do nome (preço por metro, litro, unidade);
   - o primeiro relatório sai logo; o seguinte só depois de 14 dias;
   - queda forte de preço avisa na hora, uma vez só;
   - loja fora do ar não derruba o relatório; a nossa fora derruba e avisa;
   - as lojas só recebem GET.
   ========================================================================= */

'use strict';

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'polvo-concorrencia-'));
process.env.BANCO = path.join(pasta, 'teste.db');
const ARQ_PARES = path.join(pasta, 'pares.csv');
const conc = require('./concorrencia');

let servidor, BASE;
const pedidos = [], mensagens = [];
const fora = { polvo: false, jale: false };

/* ---- Lojas falsas -------------------------------------------------------------- */

const lojas = {
  polvo: {
    1: { name: 'Copo 200ml Branco Dudigo 100un', price: '7.99', promotional_price: '0', available: '1' },
    2: { name: 'Papel Higiênico Rolão 300m c/8 Rolos', price: '59.90', promotional_price: '0', available: '1' },
    3: { name: 'Água Sanitária Qboa 5L', price: '19.99', promotional_price: '17.99', available: '1' },
    4: { name: 'Detergente 5L Neutro', price: '16.99', promotional_price: '0', available: '1' }
  },
  jale: {
    10: { name: 'COPO 200 ML DUDIGO BRANCO C/100UN', price: '6.29', promotional_price: '0', available: '1' },
    // 500 m em 4 rolos = 2.000 m; o nosso tem 2.400 m.
    11: { name: 'PAPEL HIGIENICO ROLAO ELAJ 500M C/4 ROLOS', price: '40.00', promotional_price: '0', available: '1' },
    12: { name: 'DETERGENTE AQUAFAST NEUTRO 5 LITROS', price: '30.90', promotional_price: '0', available: '0' }
  }
};

function responder(req, res) {
  pedidos.push({ metodo: req.method, url: req.url });
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/whatsapp.php') {
    mensagens.push(u.searchParams.get('text'));
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end('<p>Message queued. You will receive it in a few seconds.</p>');
  }
  const tray = u.pathname.match(/^\/(polvo|jale)\/web_api\/products\/(\d+)$/);
  if (tray) {
    if (fora[tray[1]]) { res.writeHead(500); return res.end('erro'); }
    const p = lojas[tray[1]][tray[2]];
    // A vitrine da Tray responde em ISO-8859-1.
    res.writeHead(p ? 200 : 404, { 'Content-Type': 'application/json; charset=ISO-8859-1' });
    return res.end(Buffer.from(JSON.stringify(p ? { Product: { id: tray[2], ...p } } : { message: 'No records found' }), 'latin1'));
  }
  res.writeHead(404); res.end();
}

// Planilha como o Excel salva em "CSV (separado por vírgulas)": Windows-1252.
const PLANILHA = [
  'Categoria;ID Polvo;Produto Polvo;Concorrente;ID no concorrente;Produto no concorrente;Tipo;Conferido?;Link;Preço anotado;Data da anotação',
  'Descartáveis;1;Copo 200ml Branco Dudigo 100un;Jale;10;COPO 200 ML DUDIGO BRANCO C/100UN;mesmo;sim;;;',
  'Descartáveis;1;Copo 200ml Branco Dudigo 100un;Tudo Limpo;;Copo 200ml Dudigo;mesmo;;;5,00;31/02/2026',
  'Papéis;2;"Papel Higiênico Rolão 300m c/8 Rolos";Jale;11;PAPEL HIGIENICO ROLAO ELAJ 500M C/4 ROLOS;similar;;;;',
  // Pesquisa manual (loja do nosso porte, sem preço no site).
  'Limpeza;3;Água Sanitária Qboa 5L;TUDO LIMPO;;Água Sanitária Qboa 5L;mesmo;;;R$ 13,90;25/11/2026',
  'Limpeza;4;Detergente 5L Neutro;Jale;12;DETERGENTE AQUAFAST NEUTRO 5 LITROS;similar;;;;',
  'Limpeza;4;Detergente 5L Neutro;Jale;13;DETERGENTE QUE SAIU DO SITE 5L;similar;;;;',
  'Limpeza;4;Detergente 5L Neutro;Jale;99;PRODUTO ERRADO;mesmo;não;;;',
  'Limpeza;4;Detergente 5L Neutro;Loja Nova;;"Detergente; 5L";mesmo;;;;'
].join('\r\n');

function robo(dia, args = []) {
  return new Promise(ok => {
    const p = spawn(process.execPath, ['--no-warnings', path.join(__dirname, 'concorrencia.js'), ...args], {
      env: {
        ...process.env, BANCO: process.env.BANCO, CONCORRENCIA_PARES: ARQ_PARES, CONCORRENCIA_HOJE: dia,
        CONCORRENCIA_PAUSA_MS: '0', CONCORRENCIA_PDF_PASTA: '', TRAY_LOJA_URL: `${BASE}/polvo`,
        CONCORRENCIA_CHAVE: '', LICITACOES_PAGINA_REPO: '', CONCORRENCIA_PAGINA_REPO: '',   // página tem teste próprio
        CONCORRENCIA_JALE_URL: `${BASE}/jale`,
        LICITACOES_WHATS: '5551999990000:chave', LICITACOES_WHATS_URL: `${BASE}/whatsapp.php`
      }
    });
    let saida = '';
    p.stdout.on('data', d => { saida += d; });
    p.stderr.on('data', d => { saida += d; });
    p.on('close', codigo => ok({ codigo, saida }));
  });
}

before(async () => {
  fs.writeFileSync(ARQ_PARES, Buffer.from(PLANILHA, 'latin1'));
  servidor = http.createServer(responder);
  await new Promise(ok => servidor.listen(0, '127.0.0.1', ok));
  BASE = `http://127.0.0.1:${servidor.address().port}`;
});

after(() => {
  servidor?.close();
  try { fs.rmSync(pasta, { recursive: true, force: true }); } catch { /* banco aberto no Windows */ }
});

/* ---- Peças ----------------------------------------------------------------------- */

describe('planilha e embalagem', () => {
  test('lê o CSV do Excel em Windows-1252, ignora par "não"; outro nome = pesquisa manual', () => {
    const { produtos, pares, avisos } = conc.lerPares(ARQ_PARES);
    assert.equal(produtos.length, 4);
    assert.equal(produtos[2].nome, 'Água Sanitária Qboa 5L');
    // "Tudo Limpo" e "TUDO LIMPO" são a mesma loja (vale o 1º nome escrito).
    assert.deepEqual(pares.map(p => `${p.loja}:${p.ref}:${p.tipo}`), [
      'jale:10:mesmo', 'manual:Tudo Limpo:1:mesmo', 'jale:11:similar', 'manual:Tudo Limpo:3:mesmo',
      'jale:12:similar', 'jale:13:similar', 'manual:Loja Nova:4:mesmo']);
    assert.deepEqual(pares[3].manual, { preco: 13.9, data: '2026-11-25' });
    assert.equal(pares[1].manual, null);                 // 31/02 não existe
    assert.equal(avisos.length, 1);
    assert.match(avisos[0], /sem data válida.*Tudo Limpo, produto 1.*31\/02\/2026/);
  });

  test('planilha salva como CSV UTF-8 (com BOM) dá o mesmo resultado', () => {
    const utf8 = path.join(pasta, 'utf8.csv');
    fs.writeFileSync(utf8, '﻿' + PLANILHA);
    assert.deepEqual(conc.lerPares(utf8).pares, conc.lerPares(ARQ_PARES).pares);
  });

  test('planilha sem a coluna do ID dá erro claro', () => {
    const ruim = path.join(pasta, 'ruim.csv');
    fs.writeFileSync(ruim, 'Produto;Preço\r\nCopo;1,00\r\n');
    assert.throws(() => conc.lerPares(ruim), /coluna "ID Polvo"/);
  });

  test('embalagem pelo nome', () => {
    const casos = {
      'Papel Higiênico Rolão Florax 300m c/8 Rolos Premium': ['m', 2400],
      'Papel Higiênico Residencial Suell 4x30m': ['m', 120],
      'PAPEL HIGIENICO FOLHA DUPLA CLARA 30M PAC 12 ROLOS': ['m', 360],
      'Papel Toalha Interfolhado Sulfit 100% Celulose 1000f': ['folha', 1000],
      'Fd Papel Toalha Inter. Vip Plus 28g 1.000 Folhas': ['folha', 1000],
      'Detergente 500ml Ype Neutro': ['l', 0.5],
      'DETERGENTE AQUAFAST NEUTRO 5 LITROS': ['l', 5],
      'Álcool em Gel 70 Bactericida Flops 4,4kg': ['kg', 4.4],
      'Saco de Lixo 100L Premium Preto 04mc 100un Wl': ['un', 100],
      'Copo 200ml Branco Descartável Dudigo 100un': ['un', 100],
      'Luva de Vinil M Nobre - Caixa c/ 100': ['un', 100],
      'Vassoura de Nylon': ['un', 1]
    };
    for (const [nome, [unidade, total]] of Object.entries(casos)) {
      const e = conc.embalagem(nome);
      assert.equal(e.unidade, unidade, nome);
      assert.ok(Math.abs(e.total - total) < 1e-9, `${nome}: ${e.total}`);
    }
  });

  test('comparar: mesmo pelo preço, similar pelo preço por unidade de medida', () => {
    assert.equal(conc.comparar('mesmo', { preco: 11, nome: 'A' }, { preco: 10, nome: 'B' }).dif.toFixed(2), '0.10');
    const r = conc.comparar('similar', { preco: 60, nome: 'Rolão 300m c/8 rolos' }, { preco: 40, nome: 'ROLAO 500M C/4 ROLOS' });
    assert.equal(r.base, 'por metro');
    assert.equal(r.dif.toFixed(3), '0.250');       // 0,025/m x 0,02/m
    assert.equal(conc.comparar('similar', { preco: 1, nome: 'Bobina c/ 6 rolos' }, { preco: 1, nome: 'BOBINA 200 METROS' }).dif, null);
  });
});

/* ---- Rodadas ------------------------------------------------------------------------ */

describe('rodadas', () => {
  test('1ª rodada: coleta tudo e manda o relatório na hora', async () => {
    const { codigo, saida } = await robo('2026-12-01');
    assert.equal(codigo, 0, saida);
    assert.equal(mensagens.length, 1);
    const m = mensagens[0];
    assert.match(m, /Preços da concorrência\* — 01\/12/);
    // Pesquisa manual (nosso porte) vem antes da loja lida pelo site.
    assert.match(m, /\n\nTudo Limpo \(pesquisa de 25\/11\): mesmo produto \*29% acima\* \(1\)\.\nJale: mesmo produto \*27% acima\* \(1\), similares \*10% abaixo\* \(2\)\./);
    assert.match(m, /Água Sanitária Qboa 5L: R\$ 17,99 x R\$ 13,90 Tudo Limpo/);   // promoção vale
    // Um sem estoque e um que saiu do site.
    assert.match(m, /Em falta no concorrente:\* 2 itens/);
    assert.match(m, /Pesquisa Loja Nova: ainda sem preços anotados na planilha/);
    assert.doesNotMatch(m, /PRODUTO ERRADO/);
  });

  test('3 dias depois: sem relatório; queda forte na Jale avisa uma vez só', async () => {
    lojas.jale[10].price = '5.49';                   // −12,7%
    mensagens.length = 0;
    let r = await robo('2026-12-04');
    assert.equal(r.codigo, 0, r.saida);
    assert.equal(mensagens.length, 1);
    assert.match(mensagens[0], /Concorrência baixou preço/);
    assert.match(mensagens[0], /Jale: COPO 200 ML DUDIGO.* de R\$ 6,29 para \*R\$ 5,49\* \(−13%\)\. O nosso: R\$ 7,99/);

    r = await robo('2026-12-04');                    // de novo no mesmo dia
    assert.equal(r.codigo, 0, r.saida);
    assert.equal(mensagens.length, 1);
    assert.match(r.saida, /próximo sai 14 dias depois/);
  });

  test('14 dias depois: relatório com as mudanças desde o anterior', async () => {
    mensagens.length = 0;
    const { codigo, saida } = await robo('2026-12-15');
    assert.equal(codigo, 0, saida);
    assert.equal(mensagens.length, 1);
    assert.match(mensagens[0], /Desde 01\/12:\* 1 baixou e 0 subiram na concorrência/);
  });

  test('Jale fora do ar: relatório sai com o último preço e avisa; desiste dela depois de 3 falhas', async () => {
    fora.jale = true;
    mensagens.length = 0;
    const antes = pedidos.length;
    const { codigo, saida } = await robo('2026-12-16', ['--relatorio']);
    fora.jale = false;
    assert.equal(codigo, 0, saida);
    assert.match(mensagens[0], /Sem leitura hoje: Jale/);
    assert.match(mensagens[0], /COPO|Copo 200ml/);
    // 4 produtos da Jale na planilha: 3 falhas seguidas e o 4º nem é pedido.
    const naJale = pedidos.slice(antes).filter(p => p.url.startsWith('/jale/')).length;
    assert.equal(naJale, 3);
  });

  test('nossa loja fora do ar: a rodada falha e avisa no WhatsApp', async () => {
    fora.polvo = true;
    mensagens.length = 0;
    const { codigo, saida } = await robo('2026-12-17');
    fora.polvo = false;
    assert.equal(codigo, 1);
    assert.match(saida, /não consegui ler os preços da nossa loja/);
    assert.match(mensagens[0], /Robô de preços:\* a coleta falhou/);
  });

  test('--sem-aviso não manda nada nem conta como relatório', async () => {
    mensagens.length = 0;
    const { codigo, saida } = await robo('2026-12-18', ['--sem-aviso', '--relatorio']);
    assert.equal(codigo, 0, saida);
    assert.equal(mensagens.length, 0);
    assert.match(saida, /Relatório gerado \(não enviado\)/);
    assert.match(saida, /preços lidos nos sites, 1 anotados na planilha/);
  });

  test('pesquisa manual com mais de 45 dias: fica fora da conta e o relatório pede para refazer', async () => {
    mensagens.length = 0;
    const { codigo, saida } = await robo('2027-01-20', ['--relatorio']);
    assert.equal(codigo, 0, saida);
    const m = mensagens[0];
    assert.match(m, /Pesquisa Tudo Limpo: vencida \(última em 25\/11\), hora de refazer/);
    assert.doesNotMatch(m, /\nTudo Limpo \(pesquisa/);
    assert.doesNotMatch(m, /x R\$ 13,90 Tudo Limpo/);
  });

  test('página: relatório cifrado no repositório; abre só com a chave do link', async () => {
    const { execFileSync } = require('node:child_process');
    const crypto = require('node:crypto');
    const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();
    const remoto = path.join(pasta, 'remoto.git'), clone = path.join(pasta, 'clone');
    git('init', '-q', '--bare', '-b', 'main', remoto);
    git('clone', '-q', remoto, clone);
    git('-C', clone, 'config', 'user.name', 'Teste');
    git('-C', clone, 'config', 'user.email', 'teste@exemplo.invalid');
    git('-C', clone, 'checkout', '-q', '-b', 'main');

    const r = conc.montarRelatorio('2026-12-18', conc.lerPares(ARQ_PARES), '2026-12-01');
    const env = ['CONCORRENCIA_PAGINA_REPO', 'CONCORRENCIA_LINK', 'CONCORRENCIA_CHAVE'];
    const antes = env.map(k => process.env[k]);
    try {
      process.env.CONCORRENCIA_PAGINA_REPO = clone;
      process.env.CONCORRENCIA_LINK = 'https://exemplo.github.io/licitacoes/precos/';
      process.env.CONCORRENCIA_CHAVE = 'curta';
      assert.equal(await conc.publicarPagina(r), null);          // chave inválida: nunca publica aberto

      const chave = crypto.randomBytes(32);
      process.env.CONCORRENCIA_CHAVE = chave.toString('base64url');
      const link = await conc.publicarPagina(r);
      assert.equal(link, `https://exemplo.github.io/licitacoes/precos/#k=${chave.toString('base64url')}`);
      assert.equal(git('--git-dir', remoto, 'log', '--format=%s', 'main'), 'Atualiza página');

      const publicada = git('--git-dir', remoto, 'show', 'main:precos/index.html');
      assert.match(publicada, /noindex/);
      assert.doesNotMatch(publicada, /Dudigo|Jale|Tudo Limpo|concorrência/i);

      // Decifra como o navegador (WebCrypto), com a chave do link.
      const b64 = s => Buffer.from(s, 'base64');
      const [, iv, dados] = publicada.match(/iv: b\('([^']+)'\) \}, chave, b\('([^']+)'\)/);
      const k = await crypto.webcrypto.subtle.importKey('raw', chave, 'AES-GCM', false, ['decrypt']);
      const html = new TextDecoder().decode(await crypto.webcrypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(iv) }, k, b64(dados)));
      assert.equal(html, conc.htmlRelatorio(r, { web: true }));
      assert.match(html, /Salvar PDF/);
      assert.match(html, /COPO 200 ML DUDIGO/);

      // Chave errada não abre.
      const errada = await crypto.webcrypto.subtle.importKey('raw', crypto.randomBytes(32), 'AES-GCM', false, ['decrypt']);
      await assert.rejects(crypto.webcrypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(iv) }, errada, b64(dados)));
    } finally {
      env.forEach((k, i) => { if (antes[i] == null) delete process.env[k]; else process.env[k] = antes[i]; });
    }
  });

  test('resumo do WhatsApp: link na 2ª linha e texto curto (mensagem longa chegava cortada)', () => {
    const r = conc.montarRelatorio('2026-12-18', conc.lerPares(ARQ_PARES), '2026-12-01');
    r.link = 'https://exemplo.github.io/licitacoes/precos/#k=' + 'x'.repeat(43);
    const t = conc.textoRelatorio(r);
    assert.equal(t.split('\n')[1], `Relatório completo e PDF: ${r.link}`);
    assert.ok(t.length <= 700, `${t.length} caracteres`);
    // Com muitos itens, encolhe as listas, mas fica pelo menos 1 "mais caro".
    const caro = r.caros[0];
    r.caros = Array.from({ length: 20 }, () => caro);
    r.baratos = Array.from({ length: 20 }, () => caro);
    const longo = conc.textoRelatorio(r);
    assert.ok(longo.length <= 700, `${longo.length} caracteres`);
    assert.match(longo, /Mais caros \(mesmo produto\):\*\n• /);
  });

  test('as lojas só recebem GET', () => {
    assert.ok(pedidos.length > 20);
    assert.deepEqual([...new Set(pedidos.map(p => p.metodo))], ['GET']);
  });
});

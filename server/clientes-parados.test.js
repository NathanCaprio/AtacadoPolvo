/* =========================================================================
   Testes do robô semanal de clientes parados (server/clientes-parados.js).

       node --test server/clientes-parados.test.js

   Roda o robô de verdade contra um ERP falso local, num banco temporário.

   O que importa travar:
   - parado = 3+ dias de compra e sem comprar há mais que 2x o intervalo
     médio (com piso de dias); cancelado, transferência e o CNPJ do Polvo
     ficam fora;
   - o ERP só recebe login e GET;
   - o WhatsApp não leva telefone nem CNPJ e cabe em 700 caracteres;
   - a planilha sai como XLSX na pasta configurada;
   - a página no GitHub vai cifrada (repositório público) e abre só com a
     chave do link; o link vai no WhatsApp no lugar do nome da planilha.
   ========================================================================= */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'polvo-clientes-parados-'));
process.env.BANCO = path.join(pasta, 'teste.db');
process.env.CLIENTES_PARADOS_PASTA = path.join(pasta, 'saida');
process.env.CLIENTES_PARADOS_PAUSA_MS = '0';
process.env.ERP_EMAIL = 'robo@teste';
process.env.ERP_SENHA = 'x';
delete process.env.LICITACOES_WHATS;
for (const k of ['LICITACOES_PAGINA_REPO', 'CLIENTES_PARADOS_PAGINA_REPO', 'CLIENTES_PARADOS_LINK', 'CLIENTES_PARADOS_CHAVE']) delete process.env[k];

const HOJE = '2026-12-03';
const pedido = (pessoasId, data, valor, extra = {}) => ({
  pessoasId, dataEmissao: data + 'T00:00:00', valorTotal: valor, cancelado: 'N',
  statusDescricao: 'FINALIZADO', naturezasNotasFiscaisDescricao: 'VENDA',
  pessoasRazaoSocial: `EMPRESA ${pessoasId.toUpperCase()} LTDA`, pessoasNomeFantasia: `Loja ${pessoasId}`,
  pessoasCNPJ: '11.222.333/0001-44', telefone: '(51) 99999-0000', ...extra
});
// a cada 10 dias, última em 01/11 (32 dias): parado
const SEMANAL = ['2026-10-02', '2026-10-12', '2026-10-22', '2026-11-01'].map(d => pedido('a', d, 1000));
const PEDIDOS = [
  ...SEMANAL,
  // a cada 10 dias, última em 23/11 (10 dias): ativo
  ...['2026-11-03', '2026-11-13', '2026-11-23'].map(d => pedido('b', d, 500)),
  // só 2 compras: não é fixo
  ...['2026-09-01', '2026-09-15'].map(d => pedido('c', d, 300)),
  // a cada ~15 dias, última em 10/10 (54 dias): parado; 2 pedidos no mesmo dia contam 1 compra
  ...['2026-08-25', '2026-09-10', '2026-09-24', '2026-10-10', '2026-10-10'].map(d => pedido('d', d, 200, { telefone: '' })),
  // parado, mas com um pedido cancelado mais recente que não conta
  ...['2026-09-01', '2026-09-11', '2026-09-21'].map(d => pedido('e', d, 100)),
  pedido('e', '2026-11-30', 100, { cancelado: 'S', statusDescricao: 'CANCELADO' }),
  // transferência entre lojas (próprio CNPJ): fora
  ...['2026-09-01', '2026-09-05', '2026-09-09'].map(d => pedido('polvo', d, 9000, {
    pessoasCNPJ: '37.418.777/0002-61', naturezasNotasFiscaisDescricao: 'TRANFERÊNCIA ENTRE LOJAS (5156/6152)'
  }))
];
const CLIENTES = [{ id: 'd', telefone1: '(51) 3333-4444', cnpj: '', emailNFe: 'd@x.com' }];
const token = 'x.' + Buffer.from(JSON.stringify({ exp: 4102444800 })).toString('base64url') + '.y';

const chamadas = [];
let servidor, robo;
before(async () => {
  servidor = http.createServer((req, res) => {
    chamadas.push([req.method, req.url]);
    const json = d => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: d })); };
    if (req.method === 'POST' && req.url === '/api/Auth/Login') return json({ token });
    if (req.method === 'GET' && req.url.startsWith('/api/PedidosVendas/List?')) return json(PEDIDOS);
    if (req.method === 'GET' && req.url === '/api/Pessoas/ListClientes') return json(CLIENTES);
    res.writeHead(404); res.end();
  });
  await new Promise(r => servidor.listen(0, '127.0.0.1', r));
  process.env.ERP_URL = `http://127.0.0.1:${servidor.address().port}/api`;
  robo = require('./clientes-parados');
});
after(() => {
  servidor?.close();
  try { fs.rmSync(pasta, { recursive: true, force: true }); } catch { /* banco aberto no Windows */ }
});

test('analisar: parado = 3+ compras e sem comprar há mais que 2x o intervalo', () => {
  const r = robo.analisar({ pedidos: PEDIDOS, clientes: CLIENTES, hoje: HOJE, minDias: 21 });
  assert.equal(r.fixos, 4);                                   // a, b, d, e (c tem 2; polvo fora)
  assert.deepEqual(r.parados.map(p => p.id).sort(), ['a', 'd', 'e']);
  const a = r.parados.find(p => p.id === 'a');
  assert.equal(a.intervalo, 10);
  assert.equal(a.semComprar, 32);
  assert.equal(a.compras, 4);
  assert.equal(Math.round(a.mensal), 4000);                   // R$ 4.000 em 30 dias
  assert.equal(r.parados[0].id, 'a', 'ordem: maior gasto mensal primeiro');
  const d = r.parados.find(p => p.id === 'd');
  assert.equal(d.compras, 4, 'dois pedidos no mesmo dia contam uma compra');
  assert.equal(d.telefone, '(51) 3333-4444', 'sem telefone no pedido, usa o do cadastro');
  assert.equal(r.parados.find(p => p.id === 'e').ultimaCompra, '2026-09-21', 'cancelado não conta');
});

test('analisar: piso de dias segura quem compra muito seguido', () => {
  const r = robo.analisar({ pedidos: SEMANAL, hoje: '2026-11-15', minDias: 21 });
  assert.equal(r.parados.length, 0);                          // 14 dias < 21, embora > 2x10
  assert.equal(robo.analisar({ pedidos: SEMANAL, hoje: '2026-11-15', minDias: 7 }).parados.length, 0);
  assert.equal(robo.analisar({ pedidos: SEMANAL, hoje: '2026-11-23', minDias: 7 }).parados.length, 1);
});

test('rodada: planilha na pasta, ERP só com login e GET', async () => {
  const r = await robo.rodar({ avisar: false, log: () => {} });
  assert.equal(r.parados.length, 3);
  assert.ok(r.arquivo && fs.existsSync(r.arquivo));
  assert.ok(fs.readFileSync(r.arquivo).subarray(0, 2).equals(Buffer.from('PK')), 'XLSX é um zip');
  for (const [metodo, url] of chamadas) {
    assert.ok(metodo === 'GET' || (metodo === 'POST' && url === '/api/Auth/Login'), `${metodo} ${url}`);
  }
});

test('resumo: sem telefone nem CNPJ e até 700 caracteres', () => {
  const muitos = Array.from({ length: 40 }, (_, i) => ({
    nome: 'Cliente com nome bem comprido número ' + i, mensal: 1000 - i, semComprar: 40, intervalo: 10,
    novo: i % 2 === 0, telefone: '(51) 99999-0000', documento: '11.222.333/0001-44'
  }));
  const texto = robo.resumo({ parados: muitos, fixos: 50, arquivo: 'x/clientes-parados-2026-12-03.xlsx' });
  assert.ok(texto.length <= 700, `tem ${texto.length}`);
  assert.doesNotMatch(texto, /99999|0001-44/);
  assert.match(texto, /40 cliente\(s\)/);
  assert.match(robo.resumo({ parados: [], fixos: 12 }), /nenhum cliente fixo parado/);
});

test('página: lista cifrada no repositório; abre só com a chave do link', async () => {
  const { execFileSync } = require('node:child_process');
  const crypto = require('node:crypto');
  const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();
  const remoto = path.join(pasta, 'remoto.git'), clone = path.join(pasta, 'clone');
  git('init', '-q', '--bare', '-b', 'main', remoto);
  git('clone', '-q', remoto, clone);
  git('-C', clone, 'config', 'user.name', 'Teste');
  git('-C', clone, 'config', 'user.email', 'teste@exemplo.invalid');
  git('-C', clone, 'checkout', '-q', '-b', 'main');

  const r = { ...robo.analisar({ pedidos: PEDIDOS, clientes: CLIENTES, hoje: HOJE }), hoje: HOJE };
  const xlsx = robo.planilha(r.parados);
  try {
    process.env.CLIENTES_PARADOS_PAGINA_REPO = clone;
    process.env.CLIENTES_PARADOS_LINK = 'https://exemplo.github.io/licitacoes/clientes/';
    process.env.CLIENTES_PARADOS_CHAVE = 'curta';
    assert.equal(await robo.publicarPagina(r, xlsx), null);            // chave inválida: nunca publica aberto

    const chave = crypto.randomBytes(32);
    process.env.CLIENTES_PARADOS_CHAVE = chave.toString('base64url');
    const link = await robo.publicarPagina(r, xlsx);
    assert.equal(link, `https://exemplo.github.io/licitacoes/clientes/#k=${chave.toString('base64url')}`);
    assert.equal(git('--git-dir', remoto, 'log', '--format=%s', 'main'), 'Atualiza página');

    const publicada = git('--git-dir', remoto, 'show', 'main:clientes/index.html');
    assert.match(publicada, /noindex/);
    assert.doesNotMatch(publicada, /Loja a|EMPRESA|99999|0001-44|parados/i);

    const b64 = s => Buffer.from(s, 'base64');
    const [, iv, dados] = publicada.match(/iv: b\('([^']+)'\) \}, chave, b\('([^']+)'\)/);
    const k = await crypto.webcrypto.subtle.importKey('raw', chave, 'AES-GCM', false, ['decrypt']);
    const html = new TextDecoder().decode(await crypto.webcrypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(iv) }, k, b64(dados)));
    assert.equal(html, robo.htmlPagina(r, xlsx));
    assert.match(html, /Loja a/);
    assert.ok(html.includes('href="https://wa.me/5551999990000"'));
    assert.match(html, /href="tel:5133334444"/);                      // telefone de reserva da ficha
    assert.ok(html.includes(xlsx.toString('base64')), 'planilha embutida no botão de download');
    assert.doesNotMatch(html, /<script/i);

    // No WhatsApp, o link entra no lugar do nome da planilha.
    const texto = robo.resumo({ ...r, arquivo: 'x/clientes-parados-2026-12-03.xlsx', link });
    assert.ok(texto.endsWith(link) && texto.length <= 700, texto);
  } finally {
    for (const k of ['CLIENTES_PARADOS_PAGINA_REPO', 'CLIENTES_PARADOS_LINK', 'CLIENTES_PARADOS_CHAVE']) delete process.env[k];
  }
});

test('linkWhats: DDI 55 quando falta; fixo/curto sem link', () => {
  assert.equal(robo.linkWhats('(51) 99999-0000'), 'https://wa.me/5551999990000');
  assert.equal(robo.linkWhats('+55 51 99999-0000'), 'https://wa.me/5551999990000');
  assert.equal(robo.linkWhats('051 99999-0000'), 'https://wa.me/5551999990000');
  assert.equal(robo.linkWhats('9999-0000'), '');
});

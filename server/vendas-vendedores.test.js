/* =========================================================================
   Testes da página de vendas por vendedor (server/vendas-vendedores.js).

       node --test server/vendas-vendedores.test.js

   Roda contra um ERP falso local, num banco temporário. O que importa travar:
   - períodos certos (este mês x mesmo pedaço do mês passado, semana
     seg-dom anterior, mês passado, último dia com venda);
   - cancelado, transferência e o CNPJ do Polvo ficam fora; pedido sem
     vendedor vira a linha "Sem vendedor", sempre por último;
   - o ERP só recebe login e GET;
   - o WhatsApp cabe em 700 caracteres e não leva nome de cliente nem CNPJ;
   - a página vai cifrada (repositório público), sem script dentro.
   ========================================================================= */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'polvo-vendas-'));
process.env.BANCO = path.join(pasta, 'teste.db');
process.env.VENDAS_PASTA = path.join(pasta, 'saida');
process.env.ERP_EMAIL = 'robo@teste';
process.env.ERP_SENHA = 'x';
delete process.env.LICITACOES_WHATS;
for (const k of ['LICITACOES_PAGINA_REPO', 'VENDAS_PAGINA_REPO', 'VENDAS_LINK', 'VENDAS_CHAVE']) delete process.env[k];

const HOJE = '2026-12-15';   // terça
const pedido = (vendedor, data, valor, cliente = 'a', extra = {}) => ({
  pessoasId: cliente, dataEmissao: data + 'T00:00:00', valorTotal: valor, cancelado: 'N',
  statusDescricao: 'FINALIZADO', naturezasNotasFiscaisDescricao: 'VENDA', vendedoresRazaoSocial: vendedor,
  pessoasNomeFantasia: `Loja ${cliente}`, pessoasCNPJ: '11.222.333/0001-44', ...extra
});
const PEDIDOS = [
  // este mês
  pedido('RAFAEL GALANTE CORREA', '2026-12-02', 1000, 'a'),
  pedido('RAFAEL GALANTE CORREA', '2026-12-12', 500, 'b'),
  pedido('MARIA FERNANDA GIRARDI FLECK', '2026-12-08', 2000, 'c'),
  pedido('', '2026-12-09', 300, 'd'),
  pedido('CAUA DE OLIVEIRA OLIVEIRA', '2026-12-10', 999, 'e', { cancelado: 'S', statusDescricao: 'CANCELADO' }),
  pedido('POLVO', '2026-12-11', 9000, 'polvo', {
    pessoasCNPJ: '37.418.777/0002-61', naturezasNotasFiscaisDescricao: 'TRANFERÊNCIA ENTRE LOJAS (5156/6152)' }),
  // mês passado: até dia 15 entra na comparação; depois, não
  pedido('RAFAEL GALANTE CORREA', '2026-11-05', 800, 'a'),
  pedido('CAUA DE OLIVEIRA OLIVEIRA', '2026-11-10', 400, 'e'),
  pedido('RAFAEL GALANTE CORREA', '2026-11-20', 700, 'a'),
  // outubro
  pedido('MARIA FERNANDA GIRARDI FLECK', '2026-10-03', 1500, 'c')
];
const token = 'x.' + Buffer.from(JSON.stringify({ exp: 4102444800 })).toString('base64url') + '.y';

const chamadas = [];
let servidor, robo;
before(async () => {
  servidor = http.createServer((req, res) => {
    chamadas.push([req.method, req.url]);
    const json = d => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: d })); };
    if (req.method === 'POST' && req.url === '/api/Auth/Login') return json({ token });
    if (req.method === 'GET' && req.url.startsWith('/api/PedidosVendas/List?')) return json(PEDIDOS);
    res.writeHead(404); res.end();
  });
  await new Promise(r => servidor.listen(0, '127.0.0.1', r));
  process.env.ERP_URL = `http://127.0.0.1:${servidor.address().port}/api`;
  robo = require('./vendas-vendedores');
});
after(() => {
  servidor?.close();
  try { fs.rmSync(pasta, { recursive: true, force: true }); } catch { /* banco aberto no Windows */ }
});

const aba = (r, id) => r.abas.find(a => a.id === id);
const resumoLinhas = rk => rk.linhas.map(l => [l.nome, l.total, l.pedidos]);

test('nomes: caixa de título, "de/da" minúsculo, vazio = Sem vendedor', () => {
  assert.equal(robo.nomeVendedor(' CAUA DE  OLIVEIRA OLIVEIRA '), 'Caua de Oliveira Oliveira');
  assert.equal(robo.nomeVendedor(''), 'Sem vendedor');
  assert.equal(robo.nomeCurto('Caua de Oliveira Oliveira'), 'Caua Oliveira');
  assert.equal(robo.nomeCurto('Rafael Galante Correa'), 'Rafael Galante');
  assert.equal(robo.nomeCurto('Polvo'), 'Polvo');
});

test('este mês: cancelado e transferência fora; Sem vendedor por último', () => {
  const r = robo.analisar({ pedidos: PEDIDOS, hoje: HOJE });
  const mes = aba(r, 'mes');
  assert.deepEqual(resumoLinhas(mes.atual), [
    ['Maria Fernanda Girardi Fleck', 2000, 1],
    ['Rafael Galante Correa', 1500, 2],
    ['Sem vendedor', 300, 1]
  ]);
  assert.equal(mes.atual.total, 3800);
  assert.equal(mes.atual.clientes, 4);
  const rafael = mes.atual.linhas[1];
  assert.equal(rafael.ticket, 750);
  assert.deepEqual(rafael.porCliente.map(c => c.nome), ['Loja a', 'Loja b']);
  assert.deepEqual(rafael.lista.map(p => p.dia), ['2026-12-12', '2026-12-02'], 'pedidos do mais recente ao mais antigo');
  assert.equal(rafael.novos, 1, 'Loja a já comprou em novembro; Loja b é nova');
  assert.equal(rafael.maior, 1000);
  assert.equal(mes.atual.dias, 4);
  assert.equal(mes.atual.porDia.get('2026-12-08').total, 2000);
  // comparação: 01 a 15/11 (o pedido de 20/11 fica fora)
  assert.deepEqual([mes.antes.de, mes.antes.ate], ['2026-11-01', '2026-11-15']);
  assert.equal(mes.antes.total, 1200);
});

test('períodos: semana seg-dom anterior, mês passado e último dia com venda', () => {
  const r = robo.analisar({ pedidos: PEDIDOS, hoje: HOJE });
  const semana = aba(r, 'semana');
  assert.deepEqual([semana.atual.de, semana.atual.ate], ['2026-12-07', '2026-12-13']);
  assert.equal(semana.atual.total, 2800);                         // 08, 09 e 12/12
  assert.deepEqual([aba(r, 'mespassado').atual.total, aba(r, 'mespassado').antes.total], [1900, 1500]);
  assert.equal(aba(r, 'dia').faixa, 'sáb 12/12');
  // mês a mês: de outubro (primeiro pedido) a dezembro
  assert.deepEqual(r.mesAMes.meses, ['2026-10-01', '2026-11-01', '2026-12-01']);
  assert.deepEqual(r.mesAMes.totais, [1500, 1900, 3800]);
  // dia 31 sem par no mês anterior: compara até o fim dele
  assert.equal(aba(robo.analisar({ pedidos: PEDIDOS, hoje: '2026-12-31' }), 'mes').antes.ate, '2026-11-30');
});

test('página: sem script; quem vendeu antes e agora não aparece com R$ 0', () => {
  const r = robo.analisar({ pedidos: PEDIDOS, hoje: HOJE });
  const html = robo.htmlPagina(r);
  assert.doesNotMatch(html, /<script/i);
  assert.match(html, /Caua de Oliveira Oliveira<\/span><span class="valor">R\$ 0</);
  assert.match(html, /Sem vendedor/);
  assert.match(html, /<summary>Pedidos \(2\)<\/summary>/);
  assert.match(html, /Vendas por dia/);
  assert.match(html, /Maiores clientes/);
  assert.match(html, /<input type="radio" name="aba" id="a-mes" checked>/);
});

test('resumo: até 700 caracteres, sem cliente nem CNPJ', () => {
  const muitos = [];
  for (let i = 0; i < 60; i++) muitos.push(pedido(`VENDEDOR NUMERO ${i} DA SILVA`, '2026-12-08', 100 + i, 'x' + i));
  const r = robo.analisar({ pedidos: [...PEDIDOS, ...muitos], hoje: HOJE });
  const texto = robo.resumo({ ...r, link: 'https://exemplo.github.io/licitacoes/vendas/#k=' + 'a'.repeat(43) });
  assert.ok(texto.length <= 700, `tem ${texto.length}`);
  assert.ok(texto.endsWith('#k=' + 'a'.repeat(43)));
  assert.doesNotMatch(texto, /Loja|0001-44/);
  const curto = robo.resumo(robo.analisar({ pedidos: PEDIDOS, hoje: HOJE }));
  assert.match(curto, /semana 07\/12 a 13\/12, R\$ 2\.800 em 3 pedidos\. 1\) Maria Fernanda R\$ 2\.000 \(1\) 2\) Rafael Galante R\$ 500 \(1\) Sem vendedor: R\$ 300 \(1\)/);
});

test('rodada: HTML local, ERP só com login e GET', async () => {
  const r = await robo.rodar({ publicar: false, log: () => {} });
  assert.ok(r.arquivo && fs.existsSync(r.arquivo));
  assert.equal(r.avisado, undefined, 'sem publicar não manda WhatsApp');
  for (const [metodo, url] of chamadas) {
    assert.ok(metodo === 'GET' || (metodo === 'POST' && url === '/api/Auth/Login'), `${metodo} ${url}`);
  }
});

test('publicação: cifrada no repositório; sem chave válida não publica', async () => {
  const { execFileSync } = require('node:child_process');
  const crypto = require('node:crypto');
  const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();
  const remoto = path.join(pasta, 'remoto.git'), clone = path.join(pasta, 'clone');
  git('init', '-q', '--bare', '-b', 'main', remoto);
  git('clone', '-q', remoto, clone);
  git('-C', clone, 'config', 'user.name', 'Teste');
  git('-C', clone, 'config', 'user.email', 'teste@exemplo.invalid');
  git('-C', clone, 'checkout', '-q', '-b', 'main');

  const html = robo.htmlPagina(robo.analisar({ pedidos: PEDIDOS, hoje: HOJE }));
  try {
    process.env.VENDAS_PAGINA_REPO = clone;
    process.env.VENDAS_LINK = 'https://exemplo.github.io/licitacoes/vendas/';
    process.env.VENDAS_CHAVE = 'curta';
    assert.equal(await robo.publicarPagina(html), null);

    const chave = crypto.randomBytes(32);
    process.env.VENDAS_CHAVE = chave.toString('base64url');
    const link = await robo.publicarPagina(html);
    assert.equal(link, `https://exemplo.github.io/licitacoes/vendas/#k=${chave.toString('base64url')}`);
    const publicada = git('--git-dir', remoto, 'show', 'main:vendas/index.html');
    assert.doesNotMatch(publicada, /Rafael|Loja a|Sem vendedor/);
  } finally {
    for (const k of ['VENDAS_PAGINA_REPO', 'VENDAS_LINK', 'VENDAS_CHAVE']) delete process.env[k];
  }
});

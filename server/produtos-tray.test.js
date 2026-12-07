/* =========================================================================
   Testes do robô semanal de produtos na Tray (server/produtos-tray.js).

       node --test server/produtos-tray.test.js

   Roda o robô de verdade contra um ERP falso local, num banco temporário.

   O que importa travar:
   - novo = ativo do ERP sem vínculo e sem Referência igual na Tray (código
     ou código de barras); sem preço fica fora da planilha;
   - vínculo só com par único (código repetido no ERP = ambíguo);
   - o ERP só recebe login, GET e o PUT do vínculo dos pares únicos;
   - a planilha sai como XLSX na pasta configurada.
   ========================================================================= */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'polvo-produtos-tray-'));
process.env.BANCO = path.join(pasta, 'teste.db');
process.env.PRODUTOS_TRAY_PASTA = path.join(pasta, 'saida');
process.env.PRODUTOS_TRAY_PAUSA_MS = '0';
process.env.ERP_EMAIL = 'robo@teste';
process.env.ERP_SENHA = 'x';
delete process.env.LICITACOES_WHATS;

const chamadas = [];
const produto = (id, codigo, preco, extra = {}) => ({
  id, codigo, descricao: `PRODUTO ${id.toUpperCase()} 5L`, precoVenda: preco, situacao: 'A',
  gruposProdutos: { descricao: 'LIMPEZA' },
  mercadorias: { codigoBarras: '', quantidadeAtualEstoque: 7 }, ...extra
});
const ATIVOS = [
  produto('novo', '1234', 10.5),
  produto('sempreco', '4321', 0),
  produto('ligado', '1111', 5),
  produto('naoligado', '2222', 5),
  produto('dup1', '555', 5),
  produto('dup2', '555', 6),
  produto('porbarras', '3333', 5, { mercadorias: { codigoBarras: '7890000000001', quantidadeAtualEstoque: 1 } })
];
const TRAY = [
  { id: 't1', referencia: '1111', produtosId: 'ligado' },
  { id: 't2', referencia: '2222', produtosId: null },
  { id: 't3', referencia: '555', produtosId: null },
  { id: 't4', referencia: '999', produtosId: null },
  { id: 't5', referencia: '7890000000001', produtosId: null }
];
const token = 'x.' + Buffer.from(JSON.stringify({ exp: 4102444800 })).toString('base64url') + '.y';

let servidor, robo;
before(async () => {
  servidor = http.createServer((req, res) => {
    chamadas.push([req.method, req.url]);
    const json = d => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: d })); };
    if (req.method === 'POST' && req.url === '/api/Auth/Login') return json({ token });
    if (req.method === 'GET' && req.url === '/api/Produtos/List?origem=M&situacao=A') return json(ATIVOS);
    if (req.method === 'GET' && req.url === '/api/Tray/Produtos') return json(TRAY);
    if (req.method === 'GET' && req.url.startsWith('/api/Produtos/Mercadorias/')) return json({ produtosFotos: [] });
    if (req.method === 'PUT' && req.url.startsWith('/api/Tray/Produtos/Vincule/')) {
      res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"message":"ok"}');
    }
    res.writeHead(404); res.end();
  });
  await new Promise(r => servidor.listen(0, '127.0.0.1', r));
  process.env.ERP_URL = `http://127.0.0.1:${servidor.address().port}/api`;
  robo = require('./produtos-tray');
});
after(() => {
  servidor?.close();
  try { fs.rmSync(pasta, { recursive: true, force: true }); } catch { /* banco aberto no Windows */ }
});

test('rodada: novos na planilha, pares únicos para vincular, ERP só com login e GET', async () => {
  const r = await robo.rodar({ log: () => {} });

  assert.deepEqual(r.novos.map(i => i.ref), ['1234']);
  assert.equal(r.novos[0].categoria, 'Limpeza');
  assert.equal(r.novos[0].preco, 10.5);
  assert.equal(r.novos[0].estoque, 7);
  assert.deepEqual(r.semPreco.map(p => p.codigo), ['4321']);

  // 2222 casa pelo código; 7890000000001 pelo código de barras; 555 é ambíguo; 999 não existe no ERP.
  assert.deepEqual(r.vincular.map(v => [v.tray.id, v.erp.id]), [['t2', 'naoligado'], ['t5', 'porbarras']]);
  assert.deepEqual(r.ambiguos.map(t => t.id), ['t3']);
  assert.deepEqual(r.semPar.map(t => t.id), ['t4']);

  // A única escrita no ERP: PUT do vínculo, só nos pares únicos.
  assert.equal(r.vinculoLigado, true);
  assert.equal(r.vinculados.length, 2);
  assert.deepEqual(r.falhasVinculo, []);
  const escritas = chamadas.filter(([metodo, url]) => !(metodo === 'GET' || url === '/api/Auth/Login'));
  assert.deepEqual(escritas, [
    ['PUT', '/api/Tray/Produtos/Vincule/naoligado?trayId=t2'],
    ['PUT', '/api/Tray/Produtos/Vincule/porbarras?trayId=t5']
  ]);

  assert.ok(r.arquivo && r.arquivo.startsWith(process.env.PRODUTOS_TRAY_PASTA));
  assert.equal(fs.readFileSync(r.arquivo).subarray(0, 2).toString(), 'PK');

  const msg = robo.resumo(r);
  assert.match(msg, /1 produto\(s\) novo\(s\)/);
  assert.match(msg, /2 vinculado\(s\) no Empresarius/);
  assert.match(msg, /1 sem preço/);
});

test('comparar: produto já na Tray pelo código de barras não é novo', () => {
  const ativos = [produto('a', '10', 1, { mercadorias: { codigoBarras: '789' } })];
  const { novos } = robo.comparar(ativos, [{ id: 't', referencia: '789', produtosId: null }]);
  assert.deepEqual(novos, []);
});

test('comparar: dois da Tray no mesmo produto do ERP não vinculam', () => {
  const ativos = [produto('a', '10', 1, { mercadorias: { codigoBarras: '789' } })];
  const tray = [{ id: 't1', referencia: '10', produtosId: null }, { id: 't2', referencia: '789', produtosId: null }];
  const r = robo.comparar(ativos, tray);
  assert.deepEqual(r.vincular.map(v => v.tray.id), ['t1']);
  assert.deepEqual(r.ambiguos.map(t => t.id), ['t2']);
});

test('vínculo usa o mesmo método da tela do Empresarius (PUT, conferido em 03/12/2026)', () => {
  assert.equal(robo.METODO_VINCULO, 'PUT');
});

test('nome: "s/ Po g" vira "sem Pó G" (acerto que era feito à mão)', () => {
  const { nomeSite } = require('./erp');
  assert.equal(nomeSite('CAIXA DE LUVA DE VINIL S/ PO G VABENE 100UN'), 'Caixa de Luva de Vinil sem Pó G Vabene 100un');
  assert.equal(nomeSite('LUVA LATEX C/ PO M'), 'Luva Látex com Pó M');
  assert.equal(nomeSite('SABAO EM PO 1KG'), 'Sabão em Po 1kg');   // PO sozinho continua sem acento
});

test('peso: papel em rolo pelos metros e rolos, não pela gramatura ("18g")', () => {
  const { pesoGramas } = require('./planilha-tray');
  assert.equal(pesoGramas('Papel Higiênico Rolão Polvo Branco Luxo 8 Rolos 300m 18g'), 4660);
  assert.equal(pesoGramas('Papel Higiênico Rolão Polvo Folha Dupla Extra Luxo 8 Rolos 300m'), 7780);
  assert.equal(pesoGramas('Papel Higiênico Rolão 300m c/8 Rolos'), 4660);
  assert.equal(pesoGramas('Dispenser Papel Higiênico Rolão 300m 500m Branco Street'), 300);
  assert.equal(pesoGramas('Detergente 5L'), 5400);
});

/* =========================================================================
   Testes do vigia dos robôs (server/vigia.js) e do registro das rodadas
   (server/rodadas.js).

       node --test server/vigia.test.js

   Banco temporário e um CallMeBot falso local (LICITACOES_WHATS_URL). O
   Agendador do Windows não é lido: cada teste passa o estado dele.

   O que importa travar:
   - cada robô é cobrado pelo último horário dele (diário, seg/qui, segunda);
   - 'rodando' recente é ok, 'rodando' velho é processo morto no meio;
   - erro seguido de rodada boa não é problema;
   - tarefa desativada/apagada no Agendador avisa;
   - nada errado = silêncio, menos o "tudo certo" da segunda;
   - a mesma mensagem não sai duas vezes no mesmo dia.
   ========================================================================= */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'polvo-vigia-'));
process.env.BANCO = path.join(pasta, 'teste.db');
process.env.LICITACOES_WHATS = '5551999990000:chave';
process.env.VIGIA_DIA_RESUMO = '1';

const enviadas = [];
let whats;

const H = 3600e3;
// Hora de Brasília -> ms. 07/12/2026 é segunda-feira.
const em = (dia, hora, minuto = 0) => Date.parse(`${dia}T00:00:00Z`) + (hora + 3) * H + minuto * 60e3;
const iso = ms => new Date(ms).toISOString();
const rodada = (robo, ms, situacao = 'ok', mensagem = null) => ({ robo, inicio: iso(ms), situacao, mensagem });
const tarefas = (extra = {}) => Object.fromEntries(require('./vigia').ROBOS.map(r =>
  [r.tarefa, { nome: r.tarefa, estado: 'Ready', resultado: 0, ultima: '2026-11-01T12:00:00Z', ...(extra[r.id] || {}) }]));

// Todos rodaram bem na segunda 07/12 de manhã.
const SEGUNDA_OK = [
  rodada('produtos-tray', em('2026-12-07', 7, 30)),
  rodada('vendas', em('2026-12-07', 7, 45)),
  rodada('licitacoes', em('2026-12-07', 8)),
  rodada('concorrencia', em('2026-12-07', 8, 30)),
  rodada('clientes-parados', em('2026-12-07', 9))
];

let vigia, db;

before(async () => {
  whats = http.createServer((req, res) => {
    enviadas.push(new URL(req.url, 'http://x').searchParams.get('text'));
    res.end('Message queued');
  });
  await new Promise(ok => whats.listen(0, '127.0.0.1', ok));
  process.env.LICITACOES_WHATS_URL = `http://127.0.0.1:${whats.address().port}/whatsapp.php`;
  vigia = require('./vigia');
  ({ db } = require('./db'));
});

after(() => {
  whats?.close();
  try { fs.rmSync(pasta, { recursive: true, force: true }); } catch { /* banco aberto no Windows */ }
});

const problemas = c => Object.fromEntries(c.filter(x => x.problema).map(x => [x.robo.id, x.problema]));

test('horário cobrado: o último que já passou da folga de 2 h', () => {
  const [lic, conc, prod] = vigia.ROBOS;
  assert.equal(iso(vigia.ultimoHorario(lic, em('2026-12-07', 12))), iso(em('2026-12-07', 8)));
  // 9h: a rodada das 8h ainda tem folga; cobra a de ontem.
  assert.equal(iso(vigia.ultimoHorario(lic, em('2026-12-07', 9))), iso(em('2026-12-06', 8)));
  // Quarta: concorrência cobra a de segunda; quinta 12h, a de quinta.
  assert.equal(iso(vigia.ultimoHorario(conc, em('2026-12-09', 12))), iso(em('2026-12-07', 8, 30)));
  assert.equal(iso(vigia.ultimoHorario(conc, em('2026-12-10', 12))), iso(em('2026-12-10', 8, 30)));
  // Domingo: produtos cobra a segunda anterior.
  assert.equal(iso(vigia.ultimoHorario(prod, em('2026-12-13', 12))), iso(em('2026-12-07', 7, 30)));
});

test('tudo rodado depois do horário = sem problema', () => {
  assert.deepEqual(problemas(vigia.conferir(SEGUNDA_OK, em('2026-12-07', 12), tarefas())), {});
  // Terça: licitações precisa da de terça; os semanais seguem valendo.
  assert.deepEqual(problemas(vigia.conferir(SEGUNDA_OK, em('2026-12-08', 12), {})), { licitacoes: 'nao-rodou', vendas: 'nao-rodou' });
});

test('não rodou, morreu no meio, falhou; rodando há pouco é ok', () => {
  const agora = em('2026-12-07', 12);
  const rodadas = [
    rodada('vendas', em('2026-12-07', 7, 45)),
    rodada('licitacoes', em('2026-12-07', 9, 31), 'rodando'),          // janela fechada
    rodada('concorrencia', em('2026-12-07', 11, 30), 'rodando'),       // ainda rodando
    rodada('clientes-parados', em('2026-12-07', 9), 'erro', 'ERP fora do ar')
  ];
  const c = vigia.conferir(rodadas, agora, {});
  assert.deepEqual(problemas(c), { licitacoes: 'nao-terminou', 'produtos-tray': 'nao-rodou', 'clientes-parados': 'falhou' });
  const texto = vigia.textoAviso(c, agora);
  assert.match(texto, /3 robôs com problema/);
  assert.match(texto, /Licitações:\* começou seg 07\/12 9h31 e não terminou/);
  assert.match(texto, /Produtos na Tray:\* não rodou desde seg 07\/12 7h30/);
  assert.match(texto, /ERP fora do ar/);
});

test('erro seguido de rodada boa não é problema', () => {
  const rodadas = [...SEGUNDA_OK, rodada('licitacoes', em('2026-12-07', 9), 'erro', 'PNCP fora')];
  rodadas.sort((a, b) => a.inicio.localeCompare(b.inicio));
  assert.deepEqual(problemas(vigia.conferir(rodadas, em('2026-12-07', 12), {})), {});
});

test('Agendador: tarefa desativada ou apagada avisa; resultado bom cobre rodada sem registro', () => {
  const agora = em('2026-12-07', 12);
  const ag = tarefas({ concorrencia: { estado: 'Disabled' } });
  delete ag['Atacado Polvo - Clientes Parados'];
  assert.deepEqual(problemas(vigia.conferir(SEGUNDA_OK, agora, ag)), { concorrencia: 'desativada', 'clientes-parados': 'sem-tarefa' });

  // Sem nada no banco: vale o "terminou bem" do Agendador depois do horário.
  const ag2 = tarefas({
    licitacoes: { resultado: 0xC000013A, ultima: iso(em('2026-12-07', 9, 31)) },
    concorrencia: { resultado: 0, ultima: iso(em('2026-12-07', 9, 31)) },
    'produtos-tray': { resultado: 0x41301 }
  });
  const c = vigia.conferir([], agora, ag2);
  assert.deepEqual(problemas(c), { licitacoes: 'nao-rodou', 'clientes-parados': 'nao-rodou', vendas: 'nao-rodou' });
  assert.match(vigia.textoAviso(c, agora), /Agendador: interrompido: janela fechada ou PC desligado \(seg 07\/12 9h31\)/);

  // Robô que já grava rodadas: o 0 do Agendador (conhost --headless devolve
  // sempre 0) não cobre a falta de registro depois do horário.
  const antigas = [rodada('concorrencia', em('2026-12-03', 8, 30))];
  assert.equal(problemas(vigia.conferir(antigas, agora, ag2)).concorrencia, 'nao-rodou');
});

test('silêncio sem problema; "tudo certo" só na segunda', () => {
  assert.match(vigia.textoAviso(vigia.conferir(SEGUNDA_OK, em('2026-12-07', 12), {}), em('2026-12-07', 12)), /tudo certo/);
  const terca = [...SEGUNDA_OK, rodada('vendas', em('2026-12-08', 7, 45)), rodada('licitacoes', em('2026-12-08', 8))];
  assert.equal(vigia.textoAviso(vigia.conferir(terca, em('2026-12-08', 12), {}), em('2026-12-08', 12)), null);
});

test('rodar: manda no WhatsApp uma vez por dia a mesma mensagem', async () => {
  const agora = em('2026-12-08', 12);
  const r1 = await vigia.rodar({ agoraMs: agora, agendador: {} });
  assert.equal(r1.mandou, true);
  assert.match(enviadas.at(-1), /^\*Vigia dos robôs:\* 5 robôs com problema/);
  const r2 = await vigia.rodar({ agoraMs: agora + H, agendador: {} });
  assert.equal(r2.mandou, false);
  assert.equal(r2.jaMandada, true);
  assert.equal(enviadas.length, 1);
  // --sem-aviso: confere, não manda.
  const r3 = await vigia.rodar({ avisar: false, agoraMs: em('2026-12-09', 12), agendador: {} });
  assert.equal(r3.mandou, false);
  assert.equal(enviadas.length, 1);
});

test('registrarRodada grava ok e erro', async () => {
  const { registrarRodada } = require('./rodadas');
  assert.equal(await registrarRodada('teste-ok', async () => 42), 42);
  await assert.rejects(registrarRodada('teste-erro', async () => { throw new Error('quebrou'); }), /quebrou/);
  const linhas = db.prepare("SELECT robo, situacao, mensagem, fim FROM robos_rodadas WHERE robo LIKE 'teste-%' ORDER BY id").all();
  assert.deepEqual(linhas.map(l => [l.robo, l.situacao, l.mensagem]), [['teste-ok', 'ok', null], ['teste-erro', 'erro', 'quebrou']]);
  assert.ok(linhas.every(l => l.fim));
});

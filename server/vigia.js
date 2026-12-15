/* =========================================================================
   Vigia dos robôs: confere se cada robô do Agendador rodou e terminou bem
   depois do último horário dele, e avisa no WhatsApp (os números do
   LICITACOES_WHATS) só quando algo deu errado.

   Os robôs já avisam quando falham, mas não quando nem chegam a rodar
   (tarefa desativada, PC sem rede, .env quebrado) ou quando o processo é
   morto no meio (janela do console fechada, PC desligado): é isso que o
   vigia pega. A fonte é a tabela robos_rodadas (server/rodadas.js); o
   Agendador do Windows entra só para dizer se a tarefa está desativada e
   qual foi o último resultado dela.

   Problemas:
   - não rodou: nenhuma rodada desde o último horário (mais FOLGA);
   - não terminou: começou e ficou 'rodando' mais que TRAVADA (o Agendador
     mata em 2 h; janela fechada também deixa assim);
   - falhou: terminou com erro e não houve rodada boa depois;
   - tarefa desativada ou apagada no Agendador.

   Manda no máximo uma vez a mesma mensagem por dia. Na segunda-feira, sem
   problema nenhum, manda "tudo certo", para o silêncio do vigia não esconder
   o próprio vigia parado (VIGIA_DIA_RESUMO, 0 = domingo; -1 desliga).

   Uso no terminal:
       npm run vigia                  confere e avisa no WhatsApp
       npm run vigia -- --sem-aviso   só mostra na tela

   Agendador: tarefa "Atacado Polvo - Vigia", todo dia às 12h, SEM "executar
   assim que possível" (no boot os robôs atrasados rodam juntos e o vigia
   veria todos 'rodando'). Horário de robô mudou no Agendador? Mude ROBOS.
   ========================================================================= */

'use strict';

const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { db } = require('./db');
const { mandarWhats } = require('./licitacoes');

// dias: 0 = domingo. Hora de Brasília, igual ao gatilho da tarefa.
const ROBOS = [
  { id: 'licitacoes', nome: 'Licitações', tarefa: 'Atacado Polvo - Licitacoes', dias: [0, 1, 2, 3, 4, 5, 6], hora: 8, minuto: 0, comando: 'npm run licitacoes' },
  { id: 'concorrencia', nome: 'Preços da concorrência', tarefa: 'Atacado Polvo - Concorrencia', dias: [1, 4], hora: 8, minuto: 30, comando: 'npm run concorrencia' },
  { id: 'produtos-tray', nome: 'Produtos na Tray', tarefa: 'Atacado Polvo - Produtos Tray', dias: [1], hora: 7, minuto: 30, comando: 'npm run produtos-tray' },
  { id: 'clientes-parados', nome: 'Clientes parados', tarefa: 'Atacado Polvo - Clientes Parados', dias: [1], hora: 9, minuto: 0, comando: 'npm run clientes-parados' },
  { id: 'vendas', nome: 'Vendas por vendedor', tarefa: 'Atacado Polvo - Vendas', dias: [1, 2, 3, 4, 5, 6], hora: 7, minuto: 45, comando: 'npm run vendas' }
];

const HORA = 3600e3;
const FOLGA_MS = 2 * HORA;      // tempo para a rodada acontecer depois do horário
const TRAVADA_MS = 2 * HORA;    // 'rodando' há mais que isso = morreu no meio
const BRASILIA = -3 * HORA;     // sem horário de verão desde 2019
const DIA_RESUMO = Number(process.env.VIGIA_DIA_RESUMO ?? 1);
const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

/* ---- Horários ---------------------------------------------------------------- */

// Relógio de Brasília como Date em UTC (usar só getUTC*).
const local = ms => new Date(ms + BRASILIA);
const diaBrasilia = ms => local(ms).toISOString().slice(0, 10);

function quando(ms) {
  const d = local(ms);
  const p = n => String(n).padStart(2, '0');
  return `${SEMANA[d.getUTCDay()]} ${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)} ` +
    `${d.getUTCHours()}h${d.getUTCMinutes() ? p(d.getUTCMinutes()) : ''}`;
}

// Último horário do robô que já passou da folga (em ms, UTC).
function ultimoHorario(robo, agoraMs) {
  const hoje = local(agoraMs);
  for (let volta = 0; volta <= 8; volta++) {
    const meiaNoite = Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth(), hoje.getUTCDate() - volta);
    if (!robo.dias.includes(new Date(meiaNoite).getUTCDay())) continue;
    const ms = meiaNoite + robo.hora * HORA + robo.minuto * 60e3 - BRASILIA;
    if (ms <= agoraMs - FOLGA_MS) return ms;
  }
  return null;
}

/* ---- Agendador do Windows ---------------------------------------------------- */

const RESULTADOS = {
  0: 'terminou bem',
  1: 'terminou com erro',
  0x41301: 'rodando agora',
  0x41303: 'nunca rodou',
  0x41306: 'parado pelo limite de tempo',
  0xC000013A: 'interrompido: janela fechada ou PC desligado'
};
const resultadoTexto = c => RESULTADOS[c] || `código 0x${(Number(c) >>> 0).toString(16).toUpperCase()}`;

// { 'Atacado Polvo - X': { estado, resultado, ultima, proxima } }. {} = não deu para ler.
function lerAgendador() {
  if (process.platform !== 'win32' || process.env.VIGIA_AGENDADOR === '0') return {};
  const script = "Get-ScheduledTask -TaskName 'Atacado Polvo*' | ForEach-Object { $i = $_ | Get-ScheduledTaskInfo; " +
    "[pscustomobject]@{ nome = $_.TaskName; estado = [string]$_.State; resultado = $i.LastTaskResult; " +
    "ultima = $(if ($i.LastRunTime) { $i.LastRunTime.ToUniversalTime().ToString('o') }); " +
    "proxima = $(if ($i.NextRunTime) { $i.NextRunTime.ToUniversalTime().ToString('o') }) } } | ConvertTo-Json -Compress";
  try {
    const saida = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
      { encoding: 'utf8', timeout: 60e3, windowsHide: true }).trim();
    if (!saida) return {};
    const lista = [].concat(JSON.parse(saida));
    return Object.fromEntries(lista.map(t => [t.nome, t]));
  } catch (e) {
    console.warn(`[vigia] não deu para ler o Agendador: ${e.message.split('\n')[0]}`);
    return {};
  }
}

/* ---- Conferência ------------------------------------------------------------- */

/* rodadas: linhas de robos_rodadas em ordem de início. agendador: {} quando não
   deu para ler (aí só vale o banco). Devolve um item por robô. */
function conferir(rodadas, agoraMs, agendador = {}) {
  const leuAgendador = Object.keys(agendador).length > 0;
  return ROBOS.map(robo => {
    const minhas = rodadas.filter(r => r.robo === robo.id);
    const ultimaOk = minhas.filter(r => r.situacao === 'ok').at(-1) || null;
    const tarefa = agendador[robo.tarefa] || null;
    const base = { robo, ultimaOk, tarefa };
    if (leuAgendador && !tarefa) return { ...base, problema: 'sem-tarefa' };
    if (tarefa?.estado === 'Disabled') return { ...base, problema: 'desativada' };
    const horario = ultimoHorario(robo, agoraMs);
    if (horario == null) return base;
    const desde = minhas.filter(r => Date.parse(r.inicio) >= horario);
    if (desde.some(r => r.situacao === 'ok')) return base;
    const ultima = desde.at(-1);
    // Rodando agora pelo Agendador (ainda não gravou): ok. "Terminou bem" do
    // Agendador só vale para robô que nunca gravou rodada (de antes do vigia):
    // as tarefas rodam por "conhost --headless", que devolve sempre 0.
    if (!ultima && tarefa && (tarefa.resultado === 0x41301 ||
      (!minhas.length && tarefa.resultado === 0 && Date.parse(tarefa.ultima) >= horario))) return base;
    if (!ultima) return { ...base, problema: 'nao-rodou', horario };
    if (ultima.situacao === 'rodando') {
      return agoraMs - Date.parse(ultima.inicio) < TRAVADA_MS ? base : { ...base, problema: 'nao-terminou', rodada: ultima };
    }
    return { ...base, problema: 'falhou', rodada: ultima };
  });
}

function linhaProblema(c) {
  const { robo, tarefa } = c;
  let t = `- *${robo.nome}:* `;
  if (c.problema === 'sem-tarefa') t += `a tarefa "${robo.tarefa}" sumiu do Agendador.`;
  else if (c.problema === 'desativada') t += 'a tarefa está desativada no Agendador.';
  else if (c.problema === 'nao-rodou') t += `não rodou desde ${quando(c.horario)}.`;
  else if (c.problema === 'nao-terminou') t += `começou ${quando(Date.parse(c.rodada.inicio))} e não terminou.`;
  else t += `falhou ${quando(Date.parse(c.rodada.inicio))} (${String(c.rodada.mensagem || 'sem mensagem').slice(0, 120)}).`;
  // O Agendador explica o "não rodou"/"não terminou" (ex.: janela fechada).
  if (tarefa && ['nao-rodou', 'nao-terminou'].includes(c.problema) && ![0, 0x41301].includes(tarefa.resultado)) {
    t += ` Agendador: ${resultadoTexto(tarefa.resultado)}` +
      (tarefa.ultima && Date.parse(tarefa.ultima) > Date.parse('2000-01-01') ? ` (${quando(Date.parse(tarefa.ultima))})` : '') + '.';
  }
  return t + ` Rodar à mão: ${robo.comando}`;
}

function textoAviso(conferencia, agoraMs) {
  const problemas = conferencia.filter(c => c.problema);
  if (problemas.length) {
    return `*Vigia dos robôs:* ${problemas.length === 1 ? '1 robô com problema' : `${problemas.length} robôs com problema`}.\n` +
      problemas.map(linhaProblema).join('\n');
  }
  if (local(agoraMs).getUTCDay() !== DIA_RESUMO) return null;
  return '*Vigia dos robôs:* tudo certo. Última rodada boa: ' +
    conferencia.map(c => `${c.robo.nome} ${c.ultimaOk ? quando(Date.parse(c.ultimaOk.inicio)) : 'nunca'}`).join('; ') + '.';
}

/* Confere, avisa e grava a própria rodada ('vigia'). A mesma mensagem não sai
   duas vezes no mesmo dia (o vigia pode rodar de novo à mão). */
async function rodar({ avisar = true, agoraMs = Date.now(), agendador = lerAgendador() } = {}) {
  const rodadas = db.prepare('SELECT * FROM robos_rodadas WHERE robo <> ? AND inicio >= ? ORDER BY inicio, id')
    .all('vigia', new Date(agoraMs - 30 * 24 * HORA).toISOString());
  const conferencia = conferir(rodadas, agoraMs, agendador);
  const texto = textoAviso(conferencia, agoraMs);
  const hoje = diaBrasilia(agoraMs);
  const jaMandada = texto && db.prepare("SELECT inicio FROM robos_rodadas WHERE robo = 'vigia' AND mensagem = ?")
    .all(texto).some(r => diaBrasilia(Date.parse(r.inicio)) === hoje);
  const mandou = Boolean(texto && avisar && !jaMandada && await mandarWhats(texto));
  db.prepare("INSERT INTO robos_rodadas (robo, inicio, fim, situacao, mensagem) VALUES ('vigia', ?, ?, 'ok', ?)")
    .run(new Date(agoraMs).toISOString(), new Date().toISOString(), mandou ? texto : null);
  return { conferencia, texto, mandou, jaMandada: Boolean(jaMandada) };
}

module.exports = { rodar, conferir, textoAviso, ultimoHorario, resultadoTexto, ROBOS };

/* ---- Terminal ---------------------------------------------------------------- */

async function principal() {
  const avisar = !process.argv.includes('--sem-aviso');
  // Logo depois de ligar o PC os robôs atrasados ainda estão subindo.
  const espera = 10 * 60 - os.uptime();
  if (espera > 0 && process.env.VIGIA_ESPERA !== '0') {
    console.log(`PC ligado há pouco: esperando ${Math.ceil(espera / 60)} min antes de conferir...`);
    await new Promise(ok => setTimeout(ok, espera * 1000));
  }
  const r = await rodar({ avisar });
  for (const c of r.conferencia) {
    const ultima = c.ultimaOk ? quando(Date.parse(c.ultimaOk.inicio))
      : c.tarefa?.ultima ? `${quando(Date.parse(c.tarefa.ultima))}, pelo Agendador` : 'nunca';
    console.log(c.problema ? linhaProblema(c).replace(/\*/g, '') : `- ${c.robo.nome}: ok (última rodada boa: ${ultima})`);
  }
  if (!r.texto) console.log('\nNada para avisar hoje.');
  else console.log(r.mandou ? '\nAviso mandado no WhatsApp.' : r.jaMandada ? '\nEsse aviso já foi hoje.' : '\nAviso não mandado.');
}

if (require.main === module) {
  principal().catch(async e => {
    console.error(e.message);
    if (!process.argv.includes('--sem-aviso')) {
      await mandarWhats(`*Vigia dos robôs:* a conferência falhou (${String(e.message).slice(0, 150)}).`).catch(() => {});
    }
    process.exit(1);
  });
}

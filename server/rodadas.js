/* =========================================================================
   Registro das rodadas dos robôs (tabela robos_rodadas), lido pelo vigia
   (server/vigia.js).

   Cada robô, quando roda pelo terminal ou pelo Agendador, chama
   registrarRodada('nome', () => trabalho()): grava o início, depois 'ok' ou
   'erro' com a mensagem. Janela fechada ou Ctrl+C viram 'erro'
   (interrompido); processo morto sem aviso nenhum fica 'rodando' para sempre,
   e o vigia trata isso como "começou e não terminou".
   ========================================================================= */

'use strict';

const { db } = require('./db');

const SINAIS = ['SIGINT', 'SIGHUP', 'SIGBREAK', 'SIGTERM'];

async function registrarRodada(robo, trabalho) {
  const { lastInsertRowid: id } = db.prepare('INSERT INTO robos_rodadas (robo, inicio) VALUES (?, ?)')
    .run(robo, new Date().toISOString());
  const fechar = (situacao, mensagem = null) => db.prepare(
    "UPDATE robos_rodadas SET fim = ?, situacao = ?, mensagem = ? WHERE id = ? AND situacao = 'rodando'")
    .run(new Date().toISOString(), situacao, mensagem == null ? null : String(mensagem).slice(0, 300), id);
  // No Windows, fechar a janela do console manda SIGHUP e dá poucos segundos
  // antes de matar: só dá tempo de gravar.
  const interromper = sinal => { fechar('erro', `interrompido (${sinal}: janela fechada ou Ctrl+C)`); process.exit(130); };
  for (const s of SINAIS) process.once(s, interromper);
  try {
    const r = await trabalho();
    fechar('ok');
    return r;
  } catch (e) {
    fechar('erro', e?.message || e);
    throw e;
  } finally {
    for (const s of SINAIS) process.removeListener(s, interromper);
  }
}

module.exports = { registrarRodada };

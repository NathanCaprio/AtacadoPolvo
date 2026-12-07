/* =========================================================================
   Página cifrada no GitHub Pages — usada pelos robôs cujo conteúdo não pode
   ficar aberto num repositório público (preços da concorrência, clientes
   parados).

   A página publicada é só uma casca com o HTML cifrado (AES-256-GCM); a
   chave vai no link do WhatsApp depois do "#", parte que o navegador nunca
   manda ao servidor. Quem abre o repositório ou acha a página sem o link
   completo vê só "link incompleto". Sem chave válida, nunca publica.
   ========================================================================= */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

/** Chave de 32 bytes em base64url, ou null se faltar/for inválida. */
function lerChave(valor) {
  const chave = Buffer.from(String(valor || '').trim(), 'base64url');
  return chave.length === 32 ? chave : null;
}

/** Casca HTML com o conteúdo cifrado; o navegador decifra com a chave do link. */
function paginaCifrada(html, chave) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', chave, iv);
  const dados = Buffer.concat([c.update(html, 'utf8'), c.final(), c.getAuthTag()]);   // a WebCrypto espera a tag no fim
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer"><title>Relatório</title>
<style>body { font: 16px 'Segoe UI', Arial, sans-serif; color: #1d2433; margin: 40px 16px; text-align: center; }</style>
</head><body><p id="msg">Abrindo…</p>
<script>
(async () => {
  const b = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const msg = t => { document.getElementById('msg').textContent = t; };
  try {
    const k = new URLSearchParams(location.hash.slice(1)).get('k');
    if (!k) return msg('Link incompleto: abra pelo link que chegou no WhatsApp.');
    const chave = await crypto.subtle.importKey('raw', b(k), 'AES-GCM', false, ['decrypt']);
    const html = new TextDecoder().decode(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b('${iv.toString('base64')}') }, chave, b('${dados.toString('base64')}')));
    const novo = new DOMParser().parseFromString(html, 'text/html');
    document.replaceChild(document.adoptNode(novo.documentElement), document.documentElement);
  } catch (e) { msg('Não consegui abrir o relatório: o link está incompleto ou é de um relatório antigo.'); }
})();
</script></body></html>`;
}

const git = (repo, args) => new Promise((ok, falha) =>
  execFile('git', ['-C', repo, ...args], { timeout: 120 * 1000, windowsHide: true },
    (e, saida, erro) => e ? falha(new Error(`git ${args[0]}: ${(erro || e.message).trim().slice(-200)}`)) : ok(saida)));

/* Grava <pasta>/index.html cifrado no clone local do repositório, commit +
   push. Devolve o link com a chave, ou null se desligado (sem repositório,
   link ou chave válida). Lança erro.                                      */
async function publicarCifrada({ repo, base, chave, pasta, html }) {
  base = String(base || '').trim();
  chave = lerChave(chave);
  if (!repo || !base || !chave) return null;
  if (!fs.existsSync(path.join(repo, '.git'))) throw new Error(`${repo} não é um repositório git`);
  fs.mkdirSync(path.join(repo, pasta), { recursive: true });
  const arquivo = `${pasta}/index.html`;
  fs.writeFileSync(path.join(repo, arquivo), paginaCifrada(html, chave));
  await git(repo, ['add', arquivo]);
  // Mensagem neutra: o histórico do repositório é público.
  await git(repo, ['commit', '-q', '-m', 'Atualiza página', '--', arquivo]);
  await git(repo, ['push', '-q', 'origin', 'HEAD']);
  return `${base.replace(/#.*$/, '')}#k=${chave.toString('base64url')}`;
}

module.exports = { lerChave, paginaCifrada, publicarCifrada };

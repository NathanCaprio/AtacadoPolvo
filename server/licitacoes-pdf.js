/* =========================================================================
   PDF diário das licitações abertas (server/licitacoes.js chama a cada busca).

   Monta um HTML (A4 deitado, separado por dia de fechamento) e imprime com o
   Edge que já vem no Windows (--headless --print-to-pdf): zero dependência.
   Sai sempre no mesmo arquivo, LICITACOES_PDF_PASTA/"Licitações abertas no
   RS.pdf", substituído todo dia.

   A mesma lista também vira página no GitHub Pages (publicarPagina), que é
   o link que vai no fim do aviso do WhatsApp (LICITACOES_LISTA_LINK).

   Variáveis:
       LICITACOES_PDF_PASTA     onde salvar o PDF (sem ela, não gera)
       LICITACOES_PAGINA_REPO   clone local do repositório da página (sem ela, não publica)
       LICITACOES_LISTA_LINK    link da lista; vai no fim do aviso do WhatsApp
       LICITACOES_EDGE          caminho do msedge.exe, se não estiver no padrão
   ========================================================================= */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ddmm = iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

function reaisCurto(v) {
  if (v == null) return '—';
  if (v >= 1e6) return `R$ ${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
  if (v >= 1e4) return `R$ ${Math.round(v / 1e3)} mil`;
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
}

function objetoCurto(s) {
  s = String(s || '').replace(/^\[Portal de Compras Públicas\]\s*-\s*/i, '');
  s = s.charAt(0) + s.slice(1).toLowerCase();           // muitos vêm em CAIXA ALTA
  return s.length > 120 ? s.slice(0, 117) + '…' : s;
}

/* lista: as abertas que valem aviso, já sem duplicadas e por prazo.
   distanciaKm: (municipio) => km | null. hoje: 'AAAA-MM-DD' (Brasília). */
function htmlDaLista(lista, { hoje, distanciaKm, uf = 'RS', web = false }) {
  const dias = iso => Math.round((Date.parse(iso.slice(0, 10)) - Date.parse(hoje)) / 864e5);
  const km = m => { const d = distanciaKm(m); return d == null ? '—' : d <= 40 ? 'região' : `~${d} km`; };
  const rotuloDia = iso => {
    const d = dias(iso);
    const semana = SEMANA[new Date(iso.slice(0, 10) + 'T12:00:00Z').getUTCDay()];
    return `${d <= 0 ? 'Fecham hoje' : d === 1 ? 'Fecham amanhã' : `Fecham em ${d} dias`} · ${semana}, ${ddmm(iso)}`;
  };
  const total = lista.reduce((s, l) => s + (l.valor_nosso || 0), 0);
  const perto = lista.filter(l => (distanciaKm(l.municipio) ?? Infinity) <= 150).length;
  let logo = '';
  try {
    logo = 'data:image/svg+xml;base64,' +
      fs.readFileSync(path.join(__dirname, '..', 'assets', 'img', 'logo-mark.svg')).toString('base64');
  } catch { /* sem logo */ }

  let linhas = '', dia = '';
  for (const l of lista) {
    if (l.encerramento.slice(0, 10) !== dia) {
      dia = l.encerramento.slice(0, 10);
      linhas += `<tr class="dia"><td colspan="7">${rotuloDia(l.encerramento)}</td></tr>`;
    }
    const parte = Math.min(100, Math.round(l.itens_nossos / (l.total_itens || 1) * 100));
    linhas += `<tr>
      <td class="hora">${l.encerramento.slice(11, 16)}</td>
      <td><b>${esc(l.municipio)}</b><span class="sub">${km(l.municipio)} · ${esc(String(l.modalidade || '').replace('Pregão - ', 'Pregão '))}</span></td>
      <td class="obj">${esc(objetoCurto(l.objeto))}</td>
      <td class="num" data-rotulo="Itens nossos"><b>${l.itens_nossos}</b> de ${l.total_itens}<div class="barra"><i style="width:${parte}%"></i></div></td>
      <td class="num" data-rotulo="Valor nosso">${reaisCurto(l.valor_nosso)}</td>
      <td class="num" data-rotulo="Só ME/EPP">${l.itens_me_epp ? `<span class="me">${l.itens_me_epp}</span>` : '—'}</td>
      <td class="link"><a href="${esc(l.link_pncp)}">abrir edital</a></td></tr>`;
  }
  if (!lista.length) linhas = '<tr><td colspan="7" class="vazio">Nenhuma licitação aberta com itens nossos hoje.</td></tr>';

  // Versão web (GitHub Pages): cabe no celular, fica fora do Google e tem
  // botão de salvar em PDF. A impressão continua igual à do PDF.
  const cabecaWeb = web ? '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="robots" content="noindex, nofollow">' : '';
  const cssWeb = web ? `
@media screen { body { max-width: 1200px; margin: 0 auto; padding: 20px 16px; font-size: 10.5pt; background: #fff; } }
.imprimir { margin-left: auto; background: #7b2fe3; color: #fff; border: 0; border-radius: 8px; padding: 9px 14px; font: inherit; font-weight: 600; cursor: pointer; }
@media print { .imprimir { display: none; } }
@media screen and (max-width: 760px) {
  body { font-size: 14px; padding: 14px 12px; }
  header { flex-wrap: wrap; gap: 10px; }
  header img { width: 36px; height: 36px; }
  h1 { font-size: 20px; }
  .imprimir { margin-left: 0; width: 100%; }
  .resumo { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  thead { display: none; }
  table, tbody, td { display: block; }
  tr { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; padding: 10px 0; border-bottom: 1px solid #eee9f5; }
  tr.dia { padding: 0; border: 0; margin-top: 14px; }
  tr.dia td { flex: 1; border-radius: 6px; padding: 6px 10px; }
  td { border: 0; padding: 0; }
  td.hora { min-width: 44px; }
  td.hora + td { flex: 1; }
  td.obj { flex-basis: 100%; width: auto; }
  td.num { text-align: left; font-size: 13px; }
  td.num::before { content: attr(data-rotulo) ": "; color: #6f6782; }
  td.num .barra { display: none; }
  td.link { flex-basis: 100%; }
  td.link a { display: inline-block; padding: 4px 0; font-weight: 600; }
}` : '';
  const botao = web ? '<button class="imprimir" onclick="print()">Salvar PDF</button>' : '';

  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">${cabecaWeb}<title>Licitações abertas no ${uf}</title><style>
@page { size: A4 landscape; margin: 12mm 11mm 14mm; }
* { box-sizing: border-box; }
body { font-family: "Segoe UI", Arial, sans-serif; color: #1d1530; font-size: 9.5pt; margin: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
header { display: flex; align-items: center; gap: 14px; border-bottom: 3px solid #7b2fe3; padding-bottom: 10px; margin-bottom: 12px; }
header img { width: 46px; height: 46px; }
h1 { font-size: 19pt; margin: 0; color: #7b2fe3; letter-spacing: -.3px; }
header p { margin: 2px 0 0; color: #5d5470; }
.resumo { display: flex; gap: 10px; margin-bottom: 12px; }
.resumo div { flex: 1; background: #f2eafe; border-radius: 8px; padding: 8px 12px; }
.resumo b { display: block; font-size: 15pt; color: #5a1fb0; }
.resumo span { color: #5d5470; font-size: 8.5pt; }
table { width: 100%; border-collapse: collapse; }
thead { display: table-header-group; }
thead th { text-align: left; font-size: 8pt; text-transform: uppercase; letter-spacing: .4px; color: #5d5470; border-bottom: 1px solid #d9d2e6; padding: 4px 6px; }
td { padding: 5px 6px; border-bottom: 1px solid #eee9f5; vertical-align: top; }
tr { page-break-inside: avoid; }
tr.dia td { background: #7b2fe3; color: #fff; font-weight: 600; font-size: 9pt; padding: 4px 8px; border: 0; }
.hora { font-weight: 600; white-space: nowrap; color: #5a1fb0; }
.sub { display: block; color: #6f6782; font-size: 8pt; }
.obj { width: 40%; color: #3a3150; }
.num, th.num { white-space: nowrap; text-align: right; }
.barra { height: 4px; background: #eee9f5; border-radius: 2px; margin-top: 3px; }
.barra i { display: block; height: 4px; background: #7b2fe3; border-radius: 2px; }
.me { background: #e3f6ea; color: #17733a; border-radius: 10px; padding: 1px 7px; font-weight: 600; }
.vazio { text-align: center; color: #6f6782; padding: 24px; }
a { color: #7b2fe3; white-space: nowrap; }
footer { margin-top: 10px; color: #6f6782; font-size: 8pt; line-height: 1.45; }${cssWeb}
</style></head><body>
<header>${logo ? `<img src="${logo}" alt="">` : ''}<div><h1>Licitações abertas no ${uf}</h1>
<p>Atacado Polvo · atualizado em ${ddmm(hoje)}/${hoje.slice(0, 4)} · fonte: PNCP (Portal Nacional de Contratações Públicas)</p></div>${botao}</header>
<section class="resumo">
<div><b>${lista.length}</b><span>licitações abertas com itens nossos</span></div>
<div><b>${reaisCurto(total)}</b><span>soma estimada dos itens nossos</span></div>
<div><b>${lista.filter(l => l.itens_me_epp).length}</b><span>com itens só para ME/EPP (podemos)</span></div>
<div><b>${perto}</b><span>até 150 km de Porto Alegre</span></div>
</section>
<table><thead><tr><th>Hora</th><th>Cidade</th><th>O que compram</th><th class="num">Itens nossos</th><th class="num">Valor nosso</th><th class="num">Só ME/EPP</th><th>Edital</th></tr></thead>
<tbody>${linhas}</tbody></table>
<footer>Hora = limite para mandar a proposta. "Itens nossos" = itens do edital que casam com produtos da nossa loja na Tray. "Valor nosso" = quantidade × preço estimado pelo órgão nesses itens ("—" quando o órgão não informou). "Só ME/EPP" = itens exclusivos ou com cota reservada para micro e pequena empresa.</footer>
</body></html>`;
}

function acharEdge() {
  return [process.env.LICITACOES_EDGE,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => p && fs.existsSync(p)) || null;
}

/* Gera o PDF e devolve o caminho final, ou lança erro. Imprime num arquivo
   temporário e só depois copia por cima do da pasta: se o Edge falhar no
   meio, o PDF de ontem continua inteiro. Perfil próprio (--user-data-dir)
   para não esbarrar no Edge que a pessoa tiver aberto.                     */
async function gerarPdf(lista, opcoes) {
  const pasta = process.env.LICITACOES_PDF_PASTA;
  if (!pasta) return null;
  return imprimirPdf(htmlDaLista(lista, opcoes), path.join(pasta, `Licitações abertas no ${opcoes.uf || 'RS'}.pdf`));
}

/* Imprime um HTML em PDF pelo Edge e devolve o destino (também usado pelo
   robô de concorrência, server/concorrencia.js). Lança erro.              */
async function imprimirPdf(conteudo, destino) {
  const edge = acharEdge();
  if (!edge) throw new Error('Edge não encontrado (defina LICITACOES_EDGE)');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'polvo-pdf-'));
  try {
    const html = path.join(tmp, 'pagina.html');
    const pdf = path.join(tmp, 'pagina.pdf');
    fs.writeFileSync(html, conteudo);
    await new Promise((ok, falha) => execFile(edge, [
      '--headless=new', '--disable-gpu', '--no-pdf-header-footer', '--no-first-run',
      `--user-data-dir=${path.join(os.tmpdir(), 'polvo-edge-pdf')}`,
      `--print-to-pdf=${pdf}`, 'file:///' + html.replace(/\\/g, '/')
    ], { timeout: 90 * 1000, windowsHide: true }, e => e && !fs.existsSync(pdf) ? falha(e) : ok()));
    if (!fs.existsSync(pdf) || fs.statSync(pdf).size < 1000) throw new Error('o Edge não gerou o PDF');

    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.copyFileSync(pdf, destino);                     // aberto no leitor? lança EBUSY
    return destino;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/* Página no GitHub Pages: LICITACOES_PAGINA_REPO é um clone local de um
   repositório só para isso (ex.: NathanCaprio/licitacoes, Pages na main).
   Grava index.html, faz commit e push com o git e as credenciais deste PC.
   Devolve 'publicada', 'sem mudança' ou null (desligado); lança erro.    */
const git = (repo, args) => new Promise((ok, falha) =>
  execFile('git', ['-C', repo, ...args], { timeout: 120 * 1000, windowsHide: true },
    (e, saida, erro) => e ? falha(new Error(`git ${args[0]}: ${(erro || e.message).trim().slice(-200)}`)) : ok(saida)));

async function publicarPagina(lista, opcoes) {
  const repo = process.env.LICITACOES_PAGINA_REPO;
  if (!repo) return null;
  if (!fs.existsSync(path.join(repo, '.git'))) throw new Error(`${repo} não é um repositório git`);
  fs.writeFileSync(path.join(repo, 'index.html'), htmlDaLista(lista, { ...opcoes, web: true }));
  fs.writeFileSync(path.join(repo, 'robots.txt'), 'User-agent: *\nDisallow: /\n');
  await git(repo, ['add', 'index.html', 'robots.txt']);
  if (!(await git(repo, ['status', '--porcelain'])).trim()) return 'sem mudança';
  await git(repo, ['commit', '-q', '-m', `Licitações abertas em ${opcoes.hoje}`]);
  await git(repo, ['push', '-q', 'origin', 'HEAD']);
  return 'publicada';
}

module.exports = { htmlDaLista, gerarPdf, imprimirPdf, publicarPagina };

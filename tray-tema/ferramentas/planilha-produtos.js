// Monta a planilha de importação da Tray com os produtos novos.
// Uso: node tray-tema/ferramentas/planilha-produtos.js <raiz do repo> <mercadorias.json> <saida-dir> [so-estes.csv]
// 07/10/2026: 469 (500 - 31 que já existiam). 16/10/2026 (plano maior): só os da
// lista produtos-fora-da-tray.csv (1ª coluna = código), sem limite: LIMITE_NOVOS=9999.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { DatabaseSync } = require('node:sqlite');
const { gtinValido, nomesUnicos, planilha } = require('../../server/planilha-tray');

const [RAIZ, MERC, SAIDA, SO_ESTES] = process.argv.slice(2);
const LIMITE_NOVOS = Number(process.env.LIMITE_NOVOS) || 469;
const SO = SO_ESTES ? new Set(fs.readFileSync(SO_ESTES, 'utf8').split(/\r?\n/).slice(1).map(l => l.split(';')[0]).filter(Boolean)) : null;
const RAW = 'https://raw.githubusercontent.com/NathanCaprio/AtacadoPolvo/main/assets/img/produtos/';

// nomeSite/GRUPOS/frase de server/erp.js sem abrir o banco pelo db.js (que migra).
const fonte = fs.readFileSync(path.join(RAIZ, 'server/erp.js'), 'utf8')
  + '\n;module.exports.__ = { nomeSite, frase, GRUPOS, chave: typeof chave === "function" ? chave : null };';
const mod = { exports: {} };
vm.runInThisContext(`(function (require, module, exports, __dirname, process) {${fonte}\n})`)(
  (n) => n === './db' ? { db: { prepare: () => ({ run() {}, get() {}, all: () => [] }), exec() {} } } : require(n), mod, mod.exports, path.join(RAIZ, 'server'), process);
const { nomeSite, GRUPOS, chave } = mod.exports.__;

const db = new DatabaseSync(path.join(RAIZ, 'dados/polvo.db'), { readOnly: true });
const local = new Map(db.prepare(`SELECT e.erp_id, e.fotos, s.nome AS nome_site, s.descricao, s.foto_oculta
  FROM produtos_erp e LEFT JOIN produtos_site s ON s.erp_id = e.erp_id`).all().map(r => [r.erp_id, r]));

const JA_NA_TRAY = new Set(fs.readFileSync(path.join(RAIZ, 'tray-tema/PRODUTOS.md'), 'utf8')
  .match(/^\| \d{8,13} /gm).map(s => s.replace(/\D/g, '')).concat(['7898556040334']));

const porGrupo = new Map(GRUPOS.map(g => [g.erp, g]));
const nomeCategoria = (grupo) => {
  const g = porGrupo.get(chave(grupo));
  return g ? g.nome : 'Diversos';
};

const merc = JSON.parse(fs.readFileSync(MERC, 'utf8')).data.filter(x => x.situacao === 'A');
const candidatos = [];
const fora = [];
for (const x of merc) {
  const ref = String(x.codigo);
  if (JA_NA_TRAY.has(ref) || (SO && !SO.has(ref))) continue;
  const l = local.get(x.id) || {};
  const fotosErp = l.fotos ? JSON.parse(l.fotos) : [];
  const temLocal = !l.foto_oculta && fs.existsSync(path.join(RAIZ, 'assets/img/produtos', x.id + '.jpg'));
  const WEBP = new Set(fs.existsSync(path.join(SAIDA, 'webp.json')) ? JSON.parse(fs.readFileSync(path.join(SAIDA, 'webp.json'), 'utf8')) : []);
  // WebP do ERP: vale a cópia em JPEG de assets/img/produtos/, se houver.
  const foto = (WEBP.has(ref) ? '' : fotosErp[0]) || (temLocal ? RAW + x.id + '.jpg' : '');
  const estoque = Math.max(0, Math.floor(x.quantidadeAtualEstoque || 0));
  const item = {
    id: x.id, ref, nomeErp: x.descricao,
    nome: (l.nome_site || nomeSite(x.descricao).replace(/&(\p{Ll})/gu, (_, c) => '&' + c.toUpperCase())).slice(0, 200),
    descricao: l.descricao || '',
    categoria: nomeCategoria(x.gruposProdutosDescricao || ''),
    preco: Math.round(x.precoVenda * 100) / 100,
    estoque, foto, fotoErp: !!fotosErp[0],
    marca: x.marcasProdutosDescricao ? nomeSite(x.marcasProdutosDescricao) : '',
    ncm: (x.ncm || '').replace(/\D/g, ''),
    ean: gtinValido(ref) ? ref : (gtinValido(x.codigoBarras || '') ? x.codigoBarras : ''),
    valor: x.precoVenda * estoque
  };
  if (!(item.preco > 0)) { fora.push({ ...item, motivo: 'sem preço' }); continue; }
  candidatos.push(item);
}

// Prioridade: com estoque e foto > com estoque > com foto > resto; dentro, maior valor em estoque.
// Rodízio entre categorias para a loja não ficar só com Limpeza.
const nivel = (i) => (i.estoque > 0 ? 0 : 2) + (i.foto ? 0 : 1);
const escolhidos = [];
for (let n = 0; n <= 3 && escolhidos.length < LIMITE_NOVOS; n++) {
  const filas = new Map();
  for (const i of candidatos.filter(c => nivel(c) === n).sort((a, b) => b.valor - a.valor)) {
    if (!filas.has(i.categoria)) filas.set(i.categoria, []);
    filas.get(i.categoria).push(i);
  }
  // Proporcional ao tamanho de cada categoria: a próxima vaga vai para a fila
  // que tem a menor fração já escolhida.
  const total = new Map([...filas].map(([k, f]) => [k, f.length]));
  const pegos = new Map([...filas.keys()].map(k => [k, 0]));
  while (escolhidos.length < LIMITE_NOVOS && [...filas.values()].some(f => f.length)) {
    const [k] = [...filas].filter(([, f]) => f.length)
      .sort(([a], [b]) => pegos.get(a) / total.get(a) - pegos.get(b) / total.get(b))[0];
    escolhidos.push(filas.get(k).shift()); pegos.set(k, pegos.get(k) + 1);
  }
}
const sel = new Set(escolhidos);
for (const c of candidatos) if (!sel.has(c)) fora.push({ ...c, motivo: 'limite do plano' });

nomesUnicos(escolhidos);
fs.mkdirSync(SAIDA, { recursive: true });
fs.writeFileSync(path.join(SAIDA, 'importar.xlsx'), planilha(escolhidos));
fs.writeFileSync(path.join(SAIDA, 'escolhidos.json'), JSON.stringify(escolhidos, null, 1));
fs.writeFileSync(path.join(SAIDA, 'fora.json'), JSON.stringify(fora, null, 1));
const cont = (a, f) => a.filter(f).length;
console.log(`escolhidos ${escolhidos.length} (com estoque ${cont(escolhidos, i => i.estoque > 0)}, com foto ${cont(escolhidos, i => i.foto)}, foto ERP ${cont(escolhidos, i => i.fotoErp)}, com EAN ${cont(escolhidos, i => i.ean)}) | fora ${fora.length}`);
console.log([...escolhidos.reduce((m, i) => m.set(i.categoria, (m.get(i.categoria) || 0) + 1), new Map())].map(([k, v]) => `${k}:${v}`).join(' | '));

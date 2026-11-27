// Acha os produtos ativos do ERP que ainda não estão na Tray e converte a lista para o
// formato que o planilha-produtos.js lê (o do mercadorias.json de 07/10/2026).
// Uso: node tray-tema/ferramentas/novos-do-erp.js <produtos-list.json> <mercadorias-antigo.json> <tray-produtos.json> <saida-dir>
// - produtos-list.json: resposta de GET Produtos/List?origem=M&situacao=A, que a tela
//   Lojas Virtuais → Tray → Produtos do Empresarius carrega ao abrir o diálogo "vincular".
// - tray-produtos.json: resposta de GET Tray/Produtos, que a mesma tela carrega ao abrir.
// - mercadorias-antigo.json: .playwright-mcp/mercadorias.json (07/10); dá marca e NCM, que a
//   lista nova não traz.
// Sai: <saida>/mercadorias-conv.json e <saida>/so-estes.csv (4º argumento do planilha-produtos.js).
const fs = require('node:fs');
const [NOVO, VELHO, TRAY, SAIDA] = process.argv.slice(2);
const lista = JSON.parse(fs.readFileSync(NOVO, 'utf8')).data;
const velho = new Map(JSON.parse(fs.readFileSync(VELHO, 'utf8')).data.map(x => [x.id, x]));
const tray = JSON.parse(fs.readFileSync(TRAY, 'utf8')).data;
const vinculados = new Set(tray.map(x => x.produtosId).filter(Boolean));
const refs = new Set(tray.map(x => String(x.referencia)));

const data = lista.map(x => {
  const v = velho.get(x.id) || {};
  return {
    id: x.id, situacao: 'A', descricao: x.descricao, codigo: x.codigo, precoVenda: x.precoVenda,
    codigoBarras: x.mercadorias?.codigoBarras || '',
    quantidadeAtualEstoque: x.mercadorias?.quantidadeAtualEstoque || 0,
    gruposProdutosDescricao: x.gruposProdutos?.descricao || '',
    marcasProdutosDescricao: v.marcasProdutosDescricao || '', ncm: v.ncm || '',
    novo: !velho.has(x.id)
  };
});
const faltam = data.filter(x => !vinculados.has(x.id) && !refs.has(String(x.codigo)));

fs.mkdirSync(SAIDA, { recursive: true });
fs.writeFileSync(SAIDA + '/mercadorias-conv.json', JSON.stringify({ message: 'ok', data }));
fs.writeFileSync(SAIDA + '/so-estes.csv', 'codigo\n' + faltam.map(x => x.codigo).join('\n') + '\n');
for (const x of faltam.sort((a, b) => a.gruposProdutosDescricao.localeCompare(b.gruposProdutosDescricao)))
  console.log([x.codigo, x.descricao, x.gruposProdutosDescricao, x.precoVenda, x.quantidadeAtualEstoque, x.novo ? 'novo' : 'reativado'].join(' ; '));
console.log(`ERP ativos ${data.length} | Tray ${tray.length} | faltam ${faltam.length}`);

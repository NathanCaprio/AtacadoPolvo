/* =========================================================================
   Planilha de importação da Tray (modelo "Polvo - ERP", colunas A–P).

   Usada pelo robô semanal (server/produtos-tray.js) e pela ferramenta manual
   tray-tema/ferramentas/planilha-produtos.js. No painel da Tray: Importar
   produtos do Excel → modelo "Polvo - ERP" → identificador = Referência
   ("Nenhuma ação" para quem não está no arquivo). Mesma Referência atualiza,
   não duplica (ver tray-tema/PRODUTOS.md).

   Item: { ref, nome, ean, categoria, descricao, preco, estoque, marca, ncm, foto }
   ========================================================================= */

'use strict';

const zlib = require('node:zlib');

function gtinValido(c) {
  if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(c)) return false;
  const d = c.split('').map(Number); const v = d.pop();
  const s = d.reverse().reduce((t, n, i) => t + n * (i % 2 ? 1 : 3), 0);
  return (10 - (s % 10)) % 10 === v;
}

// Peso/medidas estimados pelo nome (o ERP não tem peso). A Tray usa no frete.
function pesoGramas(nome) {
  const n = nome.toUpperCase().replace(',', '.');
  let m;
  // Papel higiênico em rolo: o "18g" do nome é gramatura (g/m²), não peso.
  // ~1,9 g por metro de rolo de 10 cm (folha dupla ~3,2) + embalagem.
  if (/PAPEL HIGI|ROL[AÃ]O/.test(n) && !/DISPENSER|SUPORTE/.test(n) && (m = n.match(/(\d+)\s*M\b/))) {
    const rolos = +(n.match(/(\d+)\s*ROLOS?\b/) || n.match(/C\/\s*(\d+)\b/) || [0, 1])[1];
    return Math.round(rolos * +m[1] * (/FOLHA DUPLA|\bF\.\s?D\b/.test(n) ? 3.2 : 1.9) + 100);
  }
  if ((m = n.match(/(\d+(?:\.\d+)?)\s*(L|LT|LTS|LITROS?)\b/))) return Math.round(+m[1] * 1080);
  if ((m = n.match(/(\d+(?:\.\d+)?)\s*ML\b/))) return Math.round(+m[1] * 1.15 + 20);
  if ((m = n.match(/(\d+(?:\.\d+)?)\s*KG\b/))) return Math.round(+m[1] * 1050);
  if ((m = n.match(/(\d+(?:\.\d+)?)\s*(G|GR)\b/))) return Math.round(+m[1] * 1.1 + 10);
  return 300;
}
function medidas(g) {
  if (g <= 500) return [10, 15, 20];
  if (g <= 2000) return [25, 15, 20];
  if (g <= 6000) return [30, 25, 25];
  return [40, 40, 30];
}

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const COLUNAS = [
  ['Referência (código fornecedor)', i => i.ref],
  ['Nome do produto', i => i.nome],
  ['Código EAN/GTIN/UPC', i => i.ean],
  ['Nome da categoria - nível 1', i => i.categoria],
  ['HTML da descrição completa', i => `<p>${esc(i.descricao || `${i.nome}. Compre no atacado com preço de distribuidor na Atacado Polvo.`)}</p>`],
  ['Preço de venda em reais', i => i.preco],
  ['Estoque do produto', i => i.estoque],
  ['Marca', i => i.marca],
  ['NCM do produto', i => i.ncm],
  ['Peso do produto (gramas)', i => pesoGramas(i.nome)],
  ['Altura (cm)', i => medidas(pesoGramas(i.nome))[0]],
  ['Largura (cm)', i => medidas(pesoGramas(i.nome))[1]],
  ['Comprimento (cm)', i => medidas(pesoGramas(i.nome))[2]],
  ['Endereço da imagem principal do produto', i => i.foto],
  ['Exibir na loja', () => 'Sim'],
  ['Exibir produto ativo', () => 'Sim']
];

/* Nomes repetidos confundem a vinculação por nome; acrescenta o código. */
function nomesUnicos(itens) {
  const vezes = new Map();
  for (const i of itens) vezes.set(i.nome, (vezes.get(i.nome) || 0) + 1);
  for (const i of itens) if (vezes.get(i.nome) > 1) i.nome = `${i.nome} (${i.ref})`;
  return itens;
}

const planilha = itens => xlsx([COLUNAS.map(c => c[0]), ...itens.map(i => COLUNAS.map(c => c[1](i)))]);

/* XLSX mínimo: uma planilha, strings inline, números como número. */
function xlsx(rows) {
  const col = (n) => { let s = ''; n++; while (n) { s = String.fromCharCode(65 + (n - 1) % 26) + s; n = Math.floor((n - 1) / 26); } return s; };
  const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const sheet = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
    + rows.map((r, ri) => `<row r="${ri + 1}">` + r.map((v, ci) => {
      const ref = col(ci) + (ri + 1);
      if (typeof v === 'number') return `<c r="${ref}"><v>${v}</v></c>`;
      return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
    }).join('') + '</row>').join('') + '</sheetData></worksheet>';
  const arquivos = {
    '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Produtos" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': sheet
  };
  const partes = [], central = []; let pos = 0;
  for (const [n, txt] of Object.entries(arquivos)) {
    const nome = Buffer.from(n), bruto = Buffer.from(txt, 'utf8'), comp = zlib.deflateRawSync(bruto), crc = zlib.crc32(bruto);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(0x21, 12); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(bruto.length, 22); lh.writeUInt16LE(nome.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(0x21, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(bruto.length, 24); ch.writeUInt16LE(nome.length, 28); ch.writeUInt32LE(pos, 42);
    partes.push(lh, nome, comp); central.push(ch, nome); pos += 30 + nome.length + comp.length;
  }
  const tam = central.reduce((t, b) => t + b.length, 0), n = Object.keys(arquivos).length;
  const fim = Buffer.alloc(22); fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(n, 8); fim.writeUInt16LE(n, 10); fim.writeUInt32LE(tam, 12); fim.writeUInt32LE(pos, 16);
  return Buffer.concat([...partes, ...central, fim]);
}

module.exports = { gtinValido, pesoGramas, medidas, COLUNAS, nomesUnicos, planilha, xlsx };

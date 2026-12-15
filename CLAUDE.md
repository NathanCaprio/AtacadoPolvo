# Atacado Polvo — guia rápido para o Claude

Site institucional (HTML/CSS/JS puro, sem build) + backend Node 22 puro
(`node:http`, `node:sqlite`, `node:crypto`). **Zero dependências** — não
instale pacotes nem proponha frameworks.

## Economia de tokens (regras)
- **Não leia o README.md inteiro** (30 KB). Use `grep -n "^#" README.md` e leia só a seção necessária.
- **Não leia `assets/css/style.css` inteiro** (1545 linhas). Faça grep pelo seletor/token.
- `server/api.js` (850 linhas): as rotas estão na tabela `ROTAS` no fim do arquivo; ache o handler por grep.
- Prefira Grep/`sed -n` com intervalo de linhas a abrir arquivos inteiros.
- Não abra imagens em `assets/img/`, nem `dados/` e `backups/` (fora do git).
- Respostas curtas; não repita código que já está no arquivo, mostre só o trecho alterado.
- Só rode `npm test` quando mexer em `server/` ou `consumo.js`.

## Comandos
```bash
npm start      # http://127.0.0.1:3000 (PORTA=8080 para trocar); lê .env (credenciais do ERP, fora do git)
npm test       # node --test server/*.test.js testes/*.test.js
npm run criar-admin -- "Nome" email@x.com
npm run backup | backups | exportar | restaurar
npm run fotos  # busca foto para quem não tem no ERP (ver server/fotos.js)
npm run tema-zip  # empacota tray-tema/ em tray-tema.zip para subir na Tray
npm run lp        # monta as landing pages da Tray (tray-tema/lp/*.json -> lp/dist/)
npm run licitacoes  # busca licitações abertas no RS (PNCP) e avisa no WhatsApp (--sem-aviso, --teste-whats)
npm run concorrencia  # preços da concorrência; relatório a cada 14 dias no WhatsApp (--relatorio, --sem-aviso)
npm run produtos-tray # semanal: produtos novos do ERP -> planilha da Tray + vínculo (sem WhatsApp)
npm run clientes-parados # semanal: clientes fixos que pararam de comprar -> planilha + aviso no WhatsApp (--sem-aviso)
npm run vendas    # seg-sáb: vendas por vendedor -> página cifrada; resumo no WhatsApp só na segunda (--aviso, --sem-aviso)
npm run vigia     # diário 12h: avisa no WhatsApp robô que não rodou, morreu no meio ou falhou (--sem-aviso)
```
Sincronização do site com o ERP **desligada** desde 02/10/2026 (o Empresarius
bloqueou por excesso de chamadas). Não religar: `ERP_AUTO=0` no `.env` é
obrigatório enquanto `ERP_EMAIL`/`ERP_SENHA` estiverem lá (usados só pelo robô
semanal de produtos, que faz poucas chamadas). O catálogo vem da Tray.

## Onde fica cada coisa
| Quero mudar... | Arquivo |
|---|---|
| Telefone, WhatsApp, endereço, redes | `assets/js/config.js` (único lugar; injetado via `data-site`, `data-wpp`, `data-tel`...) |
| Catálogo de produtos | vem do ERP: `server/erp.js` (sync, grupos→categorias) → `/catalogo-erp.js`; `assets/js/data.js` = exemplo + itens da calculadora. Ver `INTEGRACAO-ERP.md` |
| Foto de produto sem foto no ERP | `npm run fotos` (`server/fotos.js`, busca no Bing) → `assets/img/produtos/<uuid>.jpg`; foto do ERP vence; painel esconde (`produtos_site.foto_oculta`); revisão visual com `--folha`/`--revisar` |
| Nome/descrição de produto no site | painel, aba "Produtos no site" → tabela `produtos_site` (nunca no ERP); acentos automáticos em `ACENTOS` (`server/erp.js`) |
| Coeficientes da calculadora | `assets/js/consumo.js` (novo segmento: bloco em `SEGMENTOS` + lista `SEGMENTOS` em `server/api.js`; id novo em `add()` também entra em `ITENS`) |
| Item da calculadora → produto do ERP | painel, aba "Calculadora" → tabela `calculadora_ligacoes`; troca feita em `linhaDoItem` (`consumo.js`, usado também por `consumo-evento.js`) |
| Tema, menu, reveal, FAQ | `assets/js/main.js` |
| Descontos dos planos recorrentes | `assets/js/config.js` (`descontoMensal/Semestral/Anual`) + números escritos em `recorrencia.html` |
| Filtros/orçamento do catálogo | `assets/js/catalogo.js` |
| Busca do cabeçalho (lupa, sugestões, atalho `/`) | `initBusca` em `assets/js/main.js` (injetada em todas as páginas menos admin). A regra de busca é uma só, `window.BUSCA` no `main.js`, usada também pelo `filtrar` do `catalogo.js`; testes em `testes/busca.test.js`; CSS seção 34 |
| Formulário de landing (lead) | `assets/js/lead.js` |
| Ligar/desligar as calculadoras | `calculadoraAtiva` em `config.js` (hoje `false`). Desligadas: some tudo com `data-calculadora` (link novo para elas precisa do atributo), as páginas mandam para o catálogo e saem do `sitemap.xml` (entradas comentadas lá) |
| Pop-up do cupom de 1ª compra | `assets/js/cupom.js` (valor/liga-desliga em `config.js`; rota `POST /api/cupom`) |
| Orçamento enviado ao cliente (link público, cliente edita/aprova) | editor em `assets/js/admin.js` (`#editor-proposta`); página `orcamento.js`; rotas `/api/proposta/:token` e `/api/admin/orcamentos/:id/proposta` |
| Robô de licitações (PNCP, aviso no WhatsApp; a aba do painel existe mas a equipe não usa) | `server/licitacoes.js` (que compra entra: `TIPOS`/`PALAVRAS_OBJETO`/`IGNORAR_OBJETO`); "item nosso" = casa com produto da loja Tray, `server/catalogo-tray.js` (API pública `/web_api/products`); `npm run licitacoes`; roda todo dia 8h pelo Agendador do Windows. Ver README "Licitações" |
| Robô de preços da concorrência (relatório a cada 14 dias no WhatsApp + PDF + página cifrada no GitHub Pages, chave no `#` do link) | `server/concorrencia.js`; pares "nosso x concorrente" em `concorrencia/pares.csv` (a equipe confere no Excel; o robô não casa sozinho); lê Jale (Tray) pelo site; lojas do nosso porte (Tudo Limpo) por pesquisa manual, com colunas "Preço anotado" e "Data da anotação" na planilha; `npm run concorrencia` (`--relatorio`, `--sem-aviso`); Agendador seg/qui 8h30. Ver README "Concorrência" |
| Robô semanal de produtos ERP → Tray (planilha de importação + vínculo; sem WhatsApp, pedido do usuário) | `server/produtos-tray.js` (lê o ERP com `lerErp` de `server/erp.js`; planilha "Polvo - ERP" em `server/planilha-tray.js`, a mesma da ferramenta manual `tray-tema/ferramentas/planilha-produtos.js`); Agendador seg 7h30. A integração do Empresarius não cria produto na Tray e a API da Tray exige chave de Parcerias: por isso planilha. Ver README "Produtos na Tray" |
| Robô semanal de clientes parados (fixo = 3+ compras; parado = sem comprar há > 2x o intervalo dele) | `server/clientes-parados.js` (lê `PedidosVendas/List` e `Pessoas/ListClientes`; planilha em `CLIENTES_PARADOS_PASTA` + página cifrada no GitHub Pages com o link no WhatsApp, via `server/pagina-cifrada.js`, a mesma do robô de preços; texto do WhatsApp sem telefone/CNPJ); Agendador seg 9h. Ver README "Clientes parados" |
| Vendas por vendedor (página para o gestor; "Sem vendedor" = pedido sem vendedor no ERP) | `server/vendas-vendedores.js` (lê `PedidosVendas/List`, campo `vendedoresRazaoSocial`; HTML em `dados/vendas/` + página cifrada `vendas/` via `server/pagina-cifrada.js`); Agendador seg-sáb 7h45. Ver README "Vendas por vendedor" |
| Vigia dos robôs (rodou? morreu no meio? falhou?) | `server/vigia.js` (horários em `ROBOS`, iguais aos do Agendador); cada robô grava a rodada com `registrarRodada` (`server/rodadas.js`) → tabela `robos_rodadas`. Robô agendado novo entra nos dois. Ver README "Vigia dos robôs" |
| Rotas/validação/rate limit da API | `server/api.js` |
| Auditoria do painel (quem fez o quê) | `registrar()` em `server/api.js` → tabela `auditoria` (`server/db.js`); rótulos em `ACAO` (`admin.js`). Ação admin nova que muda/exporta dado deve chamar `registrar()` |
| Senha (scrypt), sessão, cookie | `server/auth.js` |
| Schema SQLite / migrações | `server/db.js` (banco em `dados/polvo.db`) |
| Servidor estático, headers, ETag | `server/server.js` |
| **Loja Tray (migração em curso)** | `tray-tema/` — ler `tray-tema/CLAUDE.md` (fluxo de envio, onde fica cada coisa, pendências). ZIP: `npm run tema-zip` (`server/tema-zip.js`) |

Páginas: `index`, `produtos`, `calculadora`, `condominios`/`escolas` (SEO),
`recorrencia` (planos com desconto, origem `recorrencia`), `restaurantes`/`hoteis`/`pets` (SEO discreto: só link na lista Navegação do rodapé, fora do menu),
`sobre`, `contato`, `entrar`, `recuperar`, `conta`, `admin`, `privacidade`, `404`.
Cada página tem seu JS homônimo em `assets/js/`.

## Armadilhas conhecidas
- **Header:** o `backdrop-filter` fica no `.header::before`, nunca no `.header` — senão o menu mobile (`.nav` fixed < 900px) quebra.
- **Calculadora não mostra preço**, de propósito.
- Testes de `server/` sobem servidor real com banco temporário; não usar mocks.
- Rotas de admin exigem 401/403 corretos e travas anti-lockout (último admin) — testes cobrem isso.
- Nova LP: `data-segmento` do form precisa estar em `SEGMENTOS` (`server/api.js`) + rótulo em `admin.js` + `.selo--*`/`.funil-barra--*` no CSS + `sitemap.xml`.
- `npm test` pode pegar um Node antigo de uma pasta acima; use `node --test "server/*.test.js" "testes/*.test.js"`.
- **Estático é lista de permissão** (`caminhoPublico` em `server/server.js`): só raiz com `.html/.xml/.txt/.ico/.webmanifest` e `assets/`. Arquivo público em pasta nova → `PASTAS_PUBLICAS`. Nunca voltar para lista de bloqueio (furava com `%64ados`/maiúscula no Windows).
- **CSP sem `unsafe-inline`** (script e style): nada de `style=""`, `<style>` ou `<script>` inline no HTML nem em `innerHTML`. Ajuste pontual = classe `u-*` (CSS seção 35); valor calculado = `el.style.setProperty`. `testes/estilos.test.js` trava.
- **API recusa POST/PUT/PATCH/DELETE com `Origin`/`Sec-Fetch-Site` de outro site** (403). Fetch do front é same-origin, então não afeta.
- **ERP: só login e GET.** Nunca chamar rota que grave no Empresarius; `server/erp.test.js` trava isso.
  Única exceção (autorizada pelo usuário em 01/12/2026): o vínculo DE>PARA Tray↔ERP em `server/produtos-tray.js`,
  só com par único por código (`PUT Tray/Produtos/Vincule/<idErp>?trayId=<idTray>`, o mesmo da tela); `server/produtos-tray.test.js` trava isso.
- Textos, nomes de funções e comentários são em **português**; mantenha o padrão.

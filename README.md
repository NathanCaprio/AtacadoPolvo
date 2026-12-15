# Atacado Polvo — site institucional

Site institucional em HTML, CSS e JavaScript puro, **sem build e sem dependências**,
com um backend em Node 22 (também sem dependências) para contas de cliente e
painel administrativo.

As páginas públicas abrem com duplo clique em qualquer `.html`. Para login e
painel, suba o servidor.

```bash
npm start          # sobe em http://127.0.0.1:3000
npm test           # 103 testes (backend + modelo de consumo)
npm run criar-admin -- "Seu Nome" voce@exemplo.com
```

## Estrutura

```
.
├── index.html            Home
├── produtos.html         Catálogo filtrável + lista de orçamento
├── calculadora.html      Calculadora de consumo mensal (condomínio e escola)
├── condominios.html      Landing de SEO — síndicos e administradoras
├── escolas.html          Landing de SEO — diretores e mantenedores
├── sobre.html            Institucional (história, valores, linha do tempo)
├── contato.html          Formulário, canais, endereços e FAQ
├── entrar.html           Login e cadastro
├── recuperar.html        Redefinição de senha por link
├── conta.html            Área do cliente
├── admin.html            Painel administrativo
├── privacidade.html      Política de privacidade (LGPD)
├── 404.html              Página de erro (servida com status 404)
├── robots.txt            Indexação: libera o público, barra conta/API
├── sitemap.xml           Só as páginas públicas
├── package.json          Só scripts — o projeto não tem dependências
├── server/               Backend (Node puro, ver abaixo)
├── testes/               Testes do que roda no navegador (o modelo de consumo)
└── assets/
    ├── css/style.css     Design system completo (tokens, componentes, responsivo)
    ├── img/              Logo (2 recortes), favicon e capa de compartilhamento
    │   └── loja/         Fotos reais das duas unidades (webp)
    └── js/
        ├── config.js     >>> DADOS DA LOJA. Edite só aqui.
        ├── data.js       Catálogo mock + gerador de arte SVG dos produtos
        ├── main.js       Tema, menu, scroll reveal, contadores, FAQ
        ├── catalogo.js   Filtros, busca, ordenação, orçamento
        ├── consumo.js    >>> COEFICIENTES DE CONSUMO. Ajuste os números aqui.
        ├── calculadora.js Tela da calculadora (monta campos, recalcula, exporta)
        ├── contato.js    Validação e máscaras do formulário
        ├── lead.js       Formulário de cotação das landings
        ├── auth.js       Cliente da API + botão de conta no header
        ├── entrar.js     Tela de login/cadastro
        ├── recuperar.js  Redefinição de senha
        ├── conta.js      Área do cliente
        └── admin.js      Painel administrativo
```

## Identidade visual

A paleta e a marca seguem o Instagram [@atacadopolvo](https://www.instagram.com/atacadopolvo/).

| Token | Valor | Uso |
|---|---|---|
| `--brand` | `#7B2FE3` | violeta da marca — botões, links, ícones |
| `--brand-700` | `#551AA6` | violeta escuro — hover e gradientes |
| `--purple` | `#C026D3` | magenta secundário — realces e gradientes |
| `--accent` | `#FFC91E` | dourado — selos, destaques, bolhas |
| `--ink` | `#1B0733` | ameixa profunda — texto e fundos escuros |

A marca é a **vetorização da própria foto de perfil do Instagram** (o traço foi
extraído do bitmap, não redesenhado). Ela existe em dois recortes, porque o desenho
completo tem detalhe demais para tamanhos pequenos:

| Arquivo | viewBox | Onde usar |
|---|---|---|
| `logo-mark.svg` | `-4 -4 520 332` (~1,56:1) | hero e peças grandes, acima de ~150px |
| `logo-head.svg` | `126 -6 262 262` (quadrado) | header, rodapé e qualquer uso a 40px |
| `favicon.svg` | quadrado | aba do navegador — cabeça branca sobre violeta |

- Os três compartilham **o mesmo `path`**; o que muda é só o `viewBox`. Se
  reexportar o traço, troque o `d` nos três.
- `logo-mark.svg` é **largo**: mantenha altura fixa com `width:auto` (ou o inverso),
  nunca force um quadrado. `logo-head.svg` é quadrado e serve para caixas 1:1.
- Não use `logo-mark.svg` abaixo de ~120px — as oito ferramentas viram um borrão.
- O traço original do Instagram é chapado em `#541c54`; aqui sai em `#7B2FE3` para
  acompanhar a paleta e continuar legível no tema escuro.
- **Imagem de compartilhamento** (`assets/img/og-cover.png`, 1200x630): usada no
  `og:image` de todas as páginas. O caminho é absoluto e aponta para
  `www.atacadopolvo.com.br`; troque pelo domínio real junto com as `canonical`.
- **Lockup**: "ATACADO DA LIMPEZA" em caixa alta acima de "POLVO", como no perfil.
  Abaixo de 620px só o "POLVO" aparece.
- **Tipografia**: Montserrat (700/800/900) nos títulos, Inter no corpo.
- O tema escuro usa a mesma paleta em ameixa profunda — os tokens estão
  duplicados em `@media (prefers-color-scheme: dark)` e em `:root[data-theme="dark"]`.

## Primeiros ajustes (antes de publicar)

1. **`assets/js/config.js`** — os dados de contato vieram do Instagram (WhatsApp,
   as duas unidades, horários, área de entrega). Os campos marcados com
   `CONFERIR` continuam com valor de exemplo e precisam ser confirmados:
   `email`, `cep`, `bairro2`, `razaoSocial`, `cnpj`, `fundacao` e `pedidoMinimo`.
   Esses valores sobrescrevem o texto das páginas em tempo de execução, então é
   o único lugar a editar.
2. **`assets/js/data.js`** — ajuste o catálogo real (nome, embalagem, caixa, categoria).
3. **Fotos dos produtos** — o catálogo ainda usa ilustrações SVG geradas por código
   (`data.js` → `artProduto`). As fotos das **lojas** já são reais (veja abaixo); o que
   falta é foto de produto.
4. **SEO** — as URLs `canonical`, `og:url` e o JSON-LD (inclusive o que `produto.js`
   monta) usam `https://www.atacadopolvo.com.br/` como exemplo; troque pelo domínio
   real antes de publicar (`grep -rl atacadopolvo.com.br --include=*.html --include=*.js --include=*.xml .`).
5. **Depoimentos** — os nomes em `index.html`, `condominios.html` e `escolas.html`
   são de exemplo. Troque por depoimentos reais (ou remova a seção).
6. **História em `sobre.html`** — o galpão de 120 m², o Fiorino, a lista de trinta
   mercearias e o ano de fundação são texto de protótipo. Agora eles aparecem **ao lado
   de fotos reais das lojas**, o que dá ar de verdade a um texto que ninguém conferiu.
   Corrija ou remova antes de publicar.

## Fotos e mapas das lojas

As fotos das duas unidades estão em `assets/img/loja/`, em **webp** (as treze somam
~700 KB). O nome diz a unidade e o assunto: `medianeira-papel.webp`,
`bento-vassouras.webp`, `*-fachada.webp`.

| Onde | O que aparece |
|---|---|
| `index.html` | corredor de papel, no lugar do antigo "espaço reservado" |
| `sobre.html` | fachada da Medianeira + seção "Por dentro" com as duas galerias |
| `contato.html` | fachada de cada unidade acima do respectivo mapa |

Foto de prateleira cheia é o argumento que texto nenhum substitui para quem compra
volume: síndico e diretor querem ver estoque de verdade antes de confiar a reposição
do prédio a um fornecedor novo. Por isso as galerias mostram corredor e pilha, não
close de produto.

- **A grade tem colunas fixas (3), não `auto-fit`**, e a contagem de fotos fecha as
  duas galerias em duas linhas exatas. Ao acrescentar ou tirar foto, mantenha a conta
  fechando (uma foto deitada com `.galeria-item--larga` vale por duas células).
- **Foto com etiqueta de preço fica de fora.** Preço legível numa foto do site vira
  compromisso que desatualiza — e é justamente a conversa que a cotação deveria ter.
- Toda foto leva `loading="lazy"`, `width`/`height` e `alt` descritivo.

Os mapas são os `iframe` do Google Maps, um por unidade, com o endereço e um link
"Como chegar" que abre a rota já traçada. **Eles exigiram um `frame-src` no CSP**
(`server/server.js`) — sem ele o mapa fica em branco, e só quando servido pelo
servidor, o que torna o defeito invisível para quem testa abrindo o HTML do disco.
Há teste travando que esse `frame-src` continue valendo só para o Maps.

## Páginas de SEO por segmento

`condominios.html` e `escolas.html` são landings independentes, cada uma com:

- `<title>`, `meta description` e `canonical` próprios, com a cidade no texto
- `H1` focado na persona (síndico / diretor) e no termo de busca
- JSON-LD de `Service` (com `areaServed` e `audience`) e de `FAQPage`
- seções de dor → solução → kit por ambiente → como funciona → prova → FAQ → CTA
- CTAs de WhatsApp com mensagem já preenchida para aquele segmento
- link interno cruzado entre as duas e para o catálogo filtrado por categoria

Na home, a seção **"Para o seu segmento"** aponta para as duas, e ambas estão
no menu e no rodapé de todas as páginas.

### Landings discretas (restaurantes, hotéis, pets)

`restaurantes.html`, `hoteis.html` e `pets.html` seguem o mesmo molde, com
duas diferenças de propósito:

- **não entram no menu nem na home** — o único link para elas é a lista
  "Navegação" do rodapé de todas as páginas (e o `sitemap.xml`);
- **não têm depoimentos nem convite para a calculadora** — a calculadora só
  conhece condomínio e escola, e depoimento só entra quando for de cliente real.

Os segmentos `restaurante`, `hotel` e `pet` estão em `SEGMENTOS` de
`server/api.js` e têm rótulo e cor no painel (`admin.js` / `.selo--*`).

Para criar outra landing, copie uma delas e troque: `title`/`description`/`canonical`,
o `H1`, o JSON-LD, os cards de kit, as perguntas do FAQ e o `data-segmento` do
formulário (que precisa existir em `SEGMENTOS`, senão o lead chega sem segmento).

## Pedido recorrente com desconto

`recorrencia.html` vende a compra programada em três planos por prazo de
compromisso — **Mensal** (sem fidelidade), **Semestral** e **Anual** — mais um
bloco "sob medida" para redes e volume alto. A frequência de entrega (semanal,
quinzenal ou mensal) é escolhida à parte, em qualquer plano.

- **Os percentuais moram em `assets/js/config.js`** (`descontoMensal`,
  `descontoSemestral`, `descontoAnual`, marcados CONFERIR) e entram na tela via
  `data-site`. O HTML também traz os números escritos, para o buscador; se
  mudar o desconto, vale atualizar os dois.
- Os benefícios de cada plano e as respostas do FAQ (pular entrega, prazo para
  ajustar a lista, reajuste avisado com 30 dias) são **promessas comerciais**:
  confira antes de publicar.
- O formulário grava com `origem='recorrencia'` e pergunta o tipo de negócio
  num `<select name="segmento">` — `lead.js` usa esse valor quando existe e cai
  no `data-segmento` do formulário quando não. Plano e frequência vão no corpo
  da mensagem.
- Os botões "Quero o plano X" marcam o plano no formulário (`recorrencia.js`).
- Link na lista "Navegação" do rodapé e no `sitemap.xml`; fora do menu do topo.

## Calculadora de consumo

`calculadora.html` responde a pergunta que trava a compra antes do preço:
**"quanto eu preciso por mês?"**. Quem não sabe a quantidade não pede
orçamento — pede "uma tabela de preços", que é o pedido que não vira venda.
A pessoa informa o porte (unidades, torres e banheiros comuns; ou alunos,
salas, banheiros e turnos) e recebe na tela a lista mensal item a item, com a
quantidade e a embalagem de venda.

A lista tem três saídas, porque são três pessoas diferentes:

| Saída | Para quem |
|---|---|
| Lista de orçamento | quem quer ajustar as quantidades antes de pedir — cai em `produtos.html#orcamento` com a gaveta aberta |
| WhatsApp | quem resolve na conversa; a mensagem já vai montada |
| Imprimir / PDF | o síndico que leva para a assembleia e a escola que anexa ao processo de compra |

Abaixo do resultado há o formulário de cotação de sempre (`lead.js`), com a
estimativa num campo escondido: o lead chega no painel com a lista inteira no
corpo da mensagem, e o vendedor responde sem ter que perguntar o porte.

### Onde mexer nos números

Tudo mora em `assets/js/consumo.js`, que é só aritmética. Cada item tem um
**driver** e um coeficiente por mês:

- **condomínio** — o driver é a área comum, não o morador (o apartamento compra
  o próprio material). Papel, sabonete e desinfetante saem do número de
  banheiros comuns; "unidades" quase só aparece no saco de lixo da coleta.
- **escola** — o driver é o aluno (papel, sabonete, copo). Turno a mais **não**
  multiplica isso, porque o aluno já foi contado uma vez; multiplica a
  frequência de limpeza de piso e banheiro.
- acima de 60 unidades ou 400 alunos, parte dos produtos prontos vira
  concentrado em galão e bombona — é onde o custo por litro cai.
- vassoura, rodo e balde saem numa lista separada, de troca trimestral, para
  não inflar o pedido do mês.

O arquivo roda no navegador e no Node, e `testes/consumo.test.js` trava os dois
jeitos de ele quebrar em silêncio: um id que sai do catálogo (a linha sumiria
da estimativa sem erro nenhum) e um coeficiente que deixa de acompanhar o porte.

**Não há preço na calculadora, de propósito.** Preço de atacado depende do
volume fechado, da forma de pagamento e da recorrência; um preço de tabela ali
sairia maior que o real e queimaria a cotação.

### Para acrescentar um segmento (empresas, hotéis)

Escreva um bloco em `SEGMENTOS` com os campos e a função de cálculo, e
acrescente o valor à lista `SEGMENTOS` de `server/api.js`. A tela se monta
sozinha a partir da declaração — não há HTML nem CSS por segmento.

## O que já funciona

- Tema claro/escuro com detecção do sistema e alternância manual (salva em `localStorage`)
- Menu mobile, header sticky, animação de entrada ao rolar, contadores animados
- Catálogo com filtro por categoria, busca, ordenação e deep link (`produtos.html?cat=limpeza`, vários grupos com `?cat=papeis,sacos-de-lixo`, busca com `&busca=5l`)
- Lista de orçamento persistida no navegador, que gera uma mensagem pronta de WhatsApp
- Calculadora de consumo mensal por porte, que vira lista de orçamento, mensagem
  de WhatsApp, folha impressa ou lead com a estimativa anexada
- Formulário com validação e máscaras de telefone e CNPJ
- Acessibilidade: skip link, foco visível, `aria-*` nos componentes interativos,
  respeito a `prefers-reduced-motion`
- Responsivo de 320px até desktop, e folha de estilo para impressão
- Contas de cliente: cadastro, login, edição de dados e troca de senha
- Painel admin: métricas, orçamentos, mensagens e clientes, em abas
- Orçamentos e mensagens de contato gravados no banco (inclusive de visitante
  sem conta, o que revela carrinho abandonado)
- Cliente vê os próprios orçamentos e a situação de cada um na área da conta
- Fotos reais das duas lojas e mapa de cada unidade na página de contato
- `robots.txt`, `sitemap.xml` e página 404 própria
- Política de privacidade e aceite obrigatório nos formulários (LGPD)
- Cópia de segurança do banco automática, verificada a cada geração
- 103 testes automatizados cobrindo backend, recuperação de senha, LGPD, backup
  e o modelo de consumo da calculadora

## Uma armadilha no header

O blur do header fica num `::before`, e **não** no `.header`. Isso é de propósito:
`backdrop-filter` transforma o elemento em bloco de contenção para descendentes
`position:fixed`, e o `.nav` vira `fixed` abaixo de 900px. Com o filtro no
`.header`, o menu mobile era medido pelo header e abria com ~106px de altura em vez
da tela toda. Se for mexer nesse trecho, não devolva o `backdrop-filter` para o
`.header`.

## Backend

Node 22 puro, **sem nenhuma dependência**: `node:http` para o servidor,
`node:sqlite` para o banco e `node:crypto` para senha e sessão. O mesmo
processo serve o site estático e a API, na mesma origem.

```bash
node server/server.js              # http://127.0.0.1:3000
PORTA=8080 node server/server.js   # outra porta
```

O site continua abrindo com duplo clique sem o servidor — nesse caso o botão
de conta some e o resto funciona igual.

> **Live Server do VS Code não serve.** Ele entrega os arquivos, mas não tem a
> API: qualquer POST volta **405** e o login não funciona. As telas de conta só
> funcionam pela porta do `server.js` (3000 por padrão), não pela 5500. As
> páginas detectam isso e avisam na tela em vez de dar um erro sem sentido.

### Primeiro acesso

Não existe admin embutido. Crie o seu (a senha é pedida escondida, não vai
como argumento para não ficar no histórico do shell):

```bash
node server/cli.js criar-admin "Seu Nome" voce@exemplo.com
node server/cli.js promover voce@exemplo.com   # promove conta já existente
node server/cli.js listar
```

### Arquivos

```
server/
├── server.js   HTTP, arquivos estáticos, cabeçalhos de segurança, ETag
├── api.js      rotas, validação, rate limit
├── auth.js     scrypt, sessões, cookie
├── db.js       schema SQLite
├── cli.js      criar-admin / promover / listar
└── backup.js   cópia, export, restauração
dados/polvo.db  banco (criado no primeiro boot; fora do git)
backups/        cópias e exports (fora do git)
```

### Rotas

| Método | Rota | O que faz |
|---|---|---|
| POST | `/api/auth/cadastrar` | cria conta e já abre sessão |
| POST | `/api/auth/entrar` | login |
| POST | `/api/auth/sair` | logout |
| GET | `/api/auth/eu` | quem está logado |
| PATCH | `/api/auth/eu` | edita nome, telefone e empresa |
| PATCH | `/api/auth/senha` | troca a senha e derruba as outras sessões |
| GET | `/api/admin/resumo` | contagens do painel |
| GET | `/api/admin/clientes` | lista de clientes |
| PATCH | `/api/admin/clientes/:id` | muda papel, ativa ou desativa |
| DELETE | `/api/admin/clientes/:id` | remove a conta |
| POST | `/api/auth/recuperar` | pede link de redefinição (responde igual para e-mail que existe ou não) |
| GET | `/api/auth/recuperar?token=` | confere se o link ainda vale, sem gastá-lo |
| POST | `/api/auth/redefinir` | redefine a senha com o token e já abre sessão |
| GET | `/api/auth/eu/dados` | exporta os próprios dados em JSON (LGPD) |
| DELETE | `/api/auth/eu` | exclui a própria conta (exige a senha) |
| POST | `/api/admin/clientes/:id/recuperacao` | gera link de redefinição para repassar ao cliente |
| GET | `/api/admin/exportar?tipo=` | baixa CSV de `mensagens`, `orcamentos`, `clientes` ou `auditoria` |
| GET | `/api/admin/auditoria` | últimos 300 registros de quem fez o quê no painel (só leitura) |

Telas: `entrar.html`, `recuperar.html`, `conta.html` e `admin.html` (as quatro
com `noindex`).

#### Como o cliente chega na conta

A conta é **caminho secundário de propósito**: quem compra atacado quer cotação,
não criar senha. O funil principal continua sendo catálogo/calculadora →
orçamento → WhatsApp. Mas ela precisa ser achável, e havia um buraco — até
então a única porta de entrada era um ícone sem rótulo no header, e nenhuma
página mencionava que a área existia.

São três entradas, em ordem de descoberta:

1. **Rodapé de todas as páginas** — "Área do cliente", no fim da lista de
   navegação. É onde as pessoas procuram.
2. **Header** — o botão que `auth.js` injeta agora sai com o rótulo "Entrar".
   O texto some abaixo de 1140px (`.conta-btn--entrar`), onde o cabeçalho já
   está no limite com sete itens de menu; ali volta a ser só o ícone.
3. **Depois de enviar um orçamento** — a gaveta troca para um estado de
   confirmação com o convite "quer acompanhar este e os próximos pedidos?".

O convite é o ponto importante: é o único momento em que a conta tem motivo.
Ele só aparece para quem **não** está logado e só quando há backend — sem API
(HTML aberto do disco) levaria a uma tela que não funciona.

O estado de confirmação da gaveta (`#drawer-enviado`) é ganho separado: antes
o envio não dava retorno nenhum, a gaveta ficava idêntica e parecia que nada
tinha acontecido. **A lista não é apagada no envio** — o pedido ainda não foi
aceito pela loja, e quem fecha o WhatsApp sem mandar precisa reencontrar o que
montou. Reabrir a gaveta sempre volta para a lista.

> Testando no Live Server (porta 5500) o botão de conta **não aparece**, porque
> não há API para responder quem está logado. É proposital. O fluxo de conta só
> existe pela porta do `server.js`.

### Como a segurança está feita

- **Senha**: scrypt (N=16384) com salt por usuário; comparação com
  `timingSafeEqual`. O login roda um scrypt descartável quando o e-mail não
  existe, para o tempo de resposta não revelar quais e-mails estão cadastrados
  — **um** scrypt, contra um hash descartável calculado uma vez só (gerar um a
  cada pedido custava o dobro e denunciava o e-mail pelo tempo).
- **Senha óbvia é recusada** (`senhaFraca` em `server/auth.js`): além do mínimo
  de 8, barra as mais comuns (`12345678`, `senha123`…), caractere repetido e
  senha igual ao e-mail. Vale no cadastro, na troca, na redefinição e no
  `criar-admin`.
- **Sessão**: token aleatório de 32 bytes em cookie `HttpOnly; SameSite=Lax`.
  No banco fica só o **sha256** do token, então vazar o banco não entrega as
  sessões. Validade de 30 dias para cliente e **7 para admin**, com limpeza de
  vencidas de hora em hora. Entrar de novo apaga do banco a sessão que o
  navegador já tinha. Em produção o cookie se chama `__Host-polvo_sessao` e
  leva `Secure` (o prefixo impede subdomínio ou rede insegura de plantar a
  sessão) — por isso, ao ligar `NODE_ENV=production`, todo mundo precisa
  entrar de novo uma vez.
- **Timeouts**: 15 s para os cabeçalhos e 30 s para o pedido inteiro (os
  padrões do Node, 60 s e 5 min, deixam segurar conexões abertas de propósito).
  O teto de tentativas para de crescer quando estoura, para não virar
  vazamento de memória sob ataque.
- **CSRF**: `SameSite=Lax` com API na mesma origem. Se um dia a API for para
  outro domínio, isso deixa de bastar e precisa de token anti-CSRF.
- **Rate limit**: 10 logins / 15 min e 5 cadastros / hora por IP, em memória.
  Vale por instância — rodando em mais de um processo, precisa ir para o banco.
- **Auditoria** (tabela `auditoria`, aba "Auditoria" do painel): grava quem
  fez o quê — entrada e senha errada em conta de admin, troca/redefinição de
  senha de admin, mudança de papel, exclusões, links de senha gerados,
  planilhas baixadas, propostas, produtos, calculadora e sincronização do ERP,
  além de `criar-admin`/`promover` pelo terminal (aparecem como `terminal`).
  Só INSERT: nenhuma rota apaga; o que passa de 1 ano sai sozinho (tem IP,
  que é dado pessoal). Ler listas e marcar mensagem como lida não entram.
  Ação nova no painel → chamar `registrar()` no handler e pôr o rótulo em
  `ACAO` (`assets/js/admin.js`).
- **Trava anti-lockout**: não dá para rebaixar, desativar ou remover o último
  admin ativo, nem remover a própria conta.
- **CSRF, segunda camada**: todo pedido que muda estado (`POST`/`PUT`/`PATCH`/
  `DELETE` na API) é recusado com 403 se o navegador mandar `Origin` de outro
  site (ou `null`) ou `Sec-Fetch-Site: cross-site`/`same-site`. Cobre o que o
  `SameSite=Lax` não cobre: subdomínio, navegador antigo e login CSRF. Atrás de
  proxy que reescreve o `Host`, a origem de `SITE_URL` também é aceita.
- **Estáticos — lista do que pode sair, não do que é proibido**: só arquivo na
  raiz com extensão de página (`.html`, `.xml`, `.txt`, `.ico`,
  `.webmanifest`) e o que está dentro de `assets/`. O caminho é decodificado e
  normalizado antes da checagem, e `\`, `:`, segmento começando com ponto ou
  terminado em ponto/espaço são recusados. Pasta pública nova precisa entrar
  em `PASTAS_PUBLICAS` (`server/server.js`). Cabeçalhos: CSP (com
  `object-src 'none'`), `nosniff`,
  `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`,
  `Cross-Origin-Opener-Policy` e, com `NODE_ENV=production`, HSTS.
- **Corpo grande** dá 413; **cookie ou `Host` malformado** não derrubam nada.
- **Rate limit também na senha com sessão aberta**: trocar senha e excluir a
  conta conferem a senha atual, então seguem o mesmo teto do login — senão uma
  sessão roubada viraria força bruta da senha.
- **Proxy**: o rate limit usa o IP do socket. Atrás de nginx/Caddy, ligue
  `PROXY_CONFIAVEL=1` para usar o último salto do `X-Forwarded-For`; sem
  proxy, **não** ligue (qualquer um trocaria o cabeçalho e furaria o limite).

> **Revisão de segurança de 01/10/2026.** A lista de bloqueio antiga era
> conferida antes do `decodeURIComponent` e diferenciava maiúsculas — no
> Windows, `/Dados/polvo.db`, `/%64ados/polvo.db`, `/backups/...`,
> `/SERVER/db.js`, `README.md` etc. eram baixáveis por qualquer visitante (o
> banco traz hash de senha, cadastro e leads). Também, um único pedido com
> `Host: [` derrubava o processo. As duas coisas estão corrigidas e cobertas
> por teste em `server/api.test.js` ("caminho disfarçado", "Host malformado").
> Se este servidor chegou a ficar acessível fora da máquina antes disso, trate
> o banco como vazado: force a troca de senha dos admins e troque a senha do
> ERP do `.env`.
- **`frame-src`**: o CSP libera `https://www.google.com` e mais nada, por causa dos
  mapas das lojas em `contato.html`. `frame-ancestors 'none'` continua valendo, então
  o site embute o Maps mas ninguém embute o site. Um teste falha se esse `frame-src`
  virar curinga — é o tipo de folga que não quebra nada visivelmente.
- A tabela do painel é montada com `textContent`, nunca `innerHTML`: nome e
  empresa vêm do cadastro do cliente e são conteúdo não confiável.

### Recuperação de senha

Mesmo desenho das sessões: o token de 32 bytes só existe em claro dentro do
link; no banco (tabela `recuperacoes`) fica o sha256 dele. Vale 1 hora, morre
ao ser usado e um pedido novo invalida o anterior — link velho parado numa
caixa de entrada deixa de valer. A rota responde 200 tanto para e-mail
cadastrado quanto para inexistente, senão a tela vira um verificador de quem é
cliente da empresa. Redefinir derruba todas as sessões abertas e abre uma nova
só para quem acabou de provar o acesso.

> **Não há envio de e-mail** — o projeto não tem dependências e o SMTP ainda
> não foi contratado. Hoje o link chega ao cliente por dois caminhos, os dois
> manuais: impresso no console do servidor, e gerado sob demanda pelo admin no
> painel (botão "Link de senha" na aba Clientes, que abre um prompt para copiar
> e mandar no WhatsApp). Quando houver SMTP, o único ponto a mexer é
> `entregarLink()` em `server/api.js`.

`RECUPERACAO_NO_CORPO=1` devolve o link na própria resposta, para
desenvolvimento e testes — é ignorada com `NODE_ENV=production`, e há teste
provando que a trava de produção vence a variável.

### Direitos do titular, consentimento e origem do lead

- **Direitos do titular (LGPD).** `GET /api/auth/eu/dados` devolve cadastro,
  orçamentos, mensagens e sessões como arquivo para download.
  `DELETE /api/auth/eu` exclui a conta: pede a senha de novo, apaga o cadastro
  e limpa nome, e-mail, telefone, empresa e CNPJ das mensagens ligadas a ela.
  As linhas de mensagem e orçamento permanecem sem dono
  (`ON DELETE SET NULL`), porque o histórico comercial e o relatório por
  segmento não são dado pessoal. A trava do último admin também vale aqui.
  Os dois botões estão na área da conta.
- **Consentimento.** `mensagens.aceite_em` guarda quando a pessoa marcou o
  aceite da política. O carimbo é do servidor, não do navegador. É o que
  administradora de condomínio e escola pedem ao auditar fornecedor. No painel,
  cada mensagem mostra "aceite registrado" ou "sem aceite" — o segundo aparece
  em lead antigo, de antes do checkbox existir.
- **Origem do lead.** `mensagens.origem` e `mensagens.segmento` gravam de onde
  o pedido veio (listas fechadas, validadas no servidor). São dois recortes
  porque são duas decisões: **segmento** diz quem pediu (condomínio, escola) e
  responde onde insistir no conteúdo; **origem** diz o que fez pedir (a landing,
  a calculadora, o rodapé) e responde qual peça do site está puxando lead. O
  painel mostra os dois como barras, em "De onde vêm os pedidos" e "O que fez a
  pessoa pedir", e `GET /api/admin/resumo` devolve em `porSegmento` e
  `porOrigem`.
- **Migrações.** O schema é `CREATE TABLE IF NOT EXISTS`, que cria banco novo
  mas não mexe em tabela existente. `migrar()` em `server/db.js` acrescenta as
  colunas novas (`origem`, `segmento`, `aceite_em`) em banco antigo. É
  idempotente.

### Backup

O servidor faz uma cópia do banco **no boot e a cada 24 h**, sozinho. Não
depende de ninguém lembrar de rodar nada.

```bash
npm run backup      # cópia agora
npm run backups     # o que já existe
npm run exportar    # JSON legível, sem senhas (para planilha/outro sistema)
npm run restaurar polvo-2026-09-24T14-03-51.db
```

As cópias caem em `backups/`, fora do `dados/` (apagar a pasta do banco não
pode levar o backup junto) e fora do git — o arquivo contém os hashes de senha
dos clientes. Ficam as 14 mais novas; o resto é podado.

Não é um `copy` do `polvo.db`: com WAL ligado, parte das escritas recentes vive
no arquivo `-wal`, e copiar só o `.db` renderia um banco válido mas velho. O
comando usa `VACUUM INTO`, que escreve um banco completo e consistente **com o
servidor rodando**, e depois abre a cópia para conferir `integrity_check` e a
contagem de linhas — backup que ninguém abriu é só um arquivo.

`restaurar` salva o banco de agora como `antes-de-restaurar-*.db` antes da
troca, recusa cópia corrompida e só age depois de você digitar `restaurar`.

| Variável | Padrão | O que faz |
|---|---|---|
| `BACKUP_AUTO` | ligado | `0` desliga o backup automático |
| `INTERVALO_BACKUP` | `24` | horas entre as cópias |
| `MANTER_BACKUPS` | `14` | quantas guardar (`0` = não poda) |
| `DESTINO_BACKUP` | `backups/` | onde as cópias caem |

> Uma cópia no mesmo disco não protege contra o disco morrer. Aponte o
> `DESTINO_BACKUP` para uma pasta sincronizada (Drive, OneDrive) ou copie o
> `backups/` para fora da máquina de vez em quando.

### Catálogo do ERP

Os produtos do site vêm do ERP **Empresarius**, só por leitura
(`server/erp.js`). O servidor sincroniza no boot e a cada 12 h, grava os
produtos ativos em `produtos_erp` e serve `/catalogo-erp.js`, que as páginas
carregam logo depois do `data.js` e que troca o `window.CATALOGO`. Preço e
estoque não são trazidos. As credenciais ficam no `.env` da raiz (fora do
git), que o `npm start` carrega. Sem `ERP_EMAIL`/`ERP_SENHA`, o site segue com
o último catálogo gravado ou, sem nenhum, com o de exemplo do `data.js`. O painel tem a aba **Catálogo (ERP)** com o
histórico e o botão "Sincronizar agora", e a aba **Produtos no site**, que dá
nome e descrição a cada produto sem mexer no ERP, e a aba **Calculadora**, que
liga cada item da calculadora de consumo a um produto real. Detalhes e decisões em
[INTEGRACAO-ERP.md](INTEGRACAO-ERP.md).

| Variável | Padrão | O que faz |
|---|---|---|
| `ERP_EMAIL` / `ERP_SENHA` | — | usuário do ERP criado só para o site |
| `ERP_INTERVALO_HORAS` | `12` | horas entre as sincronizações |
| `ERP_AUTO` | ligado | `0` = só sincroniza pelo botão do painel |

### Licitações (robô de compras públicas)

`server/licitacoes.js` lê no PNCP (API pública, sem login) as compras com
proposta aberta no RS: pregão, dispensa e concorrência. Fica com as que têm
cara de produto de limpeza no objeto, descarta serviço (dedetização, mão de
obra, caixa d'água), abre os itens e conta quantos são coisa que vendemos e
quantos são reservados a ME/EPP. Grava na tabela `licitacoes` e mostra na
aba **Licitações** do painel, onde cada uma ganha uma situação (nova,
analisando, vamos participar, descartada, ganhamos, perdemos).

- **Rodar:** `npm run licitacoes` (busca e avisa), `-- --sem-aviso`,
  `-- --teste-whats`. No painel, botão "Buscar agora".
- **Todo dia:** tarefa "Atacado Polvo - Licitacoes" no Agendador de Tarefas
  do Windows (8h, roda assim que o PC liga se perdeu o horário). Com o
  servidor no ar 24 h, `LICITACOES_AUTO=1` faz o próprio servidor buscar.
  Prazo de pregão é de 8 dias úteis e o de dispensa, 3: por isso diário.
- **WhatsApp:** pelo [CallMeBot](https://www.callmebot.com/blog/free-api-whatsapp-messages/)
  (grátis). Cada número manda uma vez "I allow callmebot to send me
  messages" para o contato do CallMeBot, recebe a chave e entra no `.env`
  como `LICITACOES_WHATS=5551999990000:chave` (vírgula entre vários). É o
  canal principal (a equipe trabalha na Tray, não no painel): chegam as novas
  que valem a pena, uma vez cada, várias por mensagem (até ~2.000
  caracteres; o plano grátis entrega na hora só 16 mensagens a cada 4 h), a
  que fecha antes primeiro. Cada uma traz distância de Porto Alegre
  (estimada, `server/municipios-rs.json`), itens nossos com o valor só deles
  (quantidade x preço estimado), itens só ME/EPP, prazo e link do edital.
  "Vale a pena" = 5 itens nossos ou 25% dos itens (`LICITACOES_MIN_ITENS`,
  `LICITACOES_MIN_PARTE`); o mesmo processo publicado duas vezes vai uma vez
  só. Se a busca das 8h falhar, chega um aviso de falha no mesmo WhatsApp.
- **Quem ganhou (resultados):** depois que uma licitação acompanhada fecha, o
  robô lê no PNCP o vencedor de cada item nosso (aos poucos: até 300 pedidos
  por dia, `LICITACOES_MAX_RESULTADOS`; desiste 90 dias depois do prazo) e
  grava em `licitacoes_resultados`. Com isso: (1) o aviso de licitação nova
  diz quanto abaixo do estimado os vencedores costumam ficar naquele órgão
  (a partir de 5 itens homologados); (2) toda segunda-feira chega um resumo
  "Resultados das licitações": desconto dos vencedores, quem mais levou e
  "Ganhamos!" quando o vencedor é o CNPJ do Polvo (`LICITACOES_CNPJ`).
- **Certidões:** `LICITACOES_CERTIDOES=CND Federal=2027-03-10;FGTS=...` no
  `.env`; a busca diária avisa 15, 7, 3 e 1 dia antes, no dia e todo dia
  depois de vencida.
- **PDF do dia:** com `LICITACOES_PDF_PASTA` no `.env`, cada busca gera
  "Licitações abertas no RS.pdf" (todas as abertas que valem a pena, por dia
  de fechamento, com link do edital) pelo Edge em modo headless
  (`server/licitacoes-pdf.js`), sempre no mesmo arquivo. Falha no PDF não para
  a busca.
- **Página da lista (GitHub Pages):** com `LICITACOES_PAGINA_REPO` (clone local
  de um repositório público só para isso, Pages na `main`), cada busca grava
  a mesma lista em versão para celular (`index.html`, fora do Google, botão
  "Salvar PDF") e dá commit + push com o git deste PC. O link da página
  (`LICITACOES_LISTA_LINK`) vai no fim do aviso do WhatsApp.
- **Vaga no CallMeBot:** quando ele lota, a ativação não devolve chave.
  `LICITACOES_ESPERA_VAGA=51 99692-1995` faz a busca diária olhar a página
  de ativação e avisar no WhatsApp quando o número do robô reaparecer (para
  sozinho quando esse fone entra no `LICITACOES_WHATS`).
- **"Item nosso" = está na loja da Tray.** A cada busca o robô baixa o
  catálogo pela API pública da vitrine (`/web_api/products`, ~1.100
  produtos) e compara cada item do edital com os nomes (`server/catalogo-tray.js`:
  1ª palavra igual, 2ª confirmando quando a 1ª é vaga como "papel" ou
  "saco", nomes da loja como "Saco Alvejado" para pano de chão). Guarda qual
  produto casou e uma cópia em `dados/catalogo-tray.json` para quando a Tray
  estiver fora. Produto cadastrado na Tray passa a contar na busca seguinte,
  inclusive para as licitações já achadas. Sem catálogo nenhum, vale a lista
  de tipos (`TIPOS`).
- **Ajustar o filtro:** que compra entra = `PALAVRAS_OBJETO`, `TIPOS` e
  `IGNORAR_OBJETO` em `server/licitacoes.js`; como o item casa com o
  produto = `FRASES`, `GENERICAS` e `FRACAS` em `server/catalogo-tray.js`
  (testes em `server/licitacoes.test.js`).

| Variável | Padrão | O que faz |
|---|---|---|
| `LICITACOES_UF` | `RS` | UF buscada |
| `LICITACOES_AUTO` | desligado | `1` = o servidor busca sozinho |
| `LICITACOES_INTERVALO_HORAS` | `24` | horas entre as buscas automáticas |
| `LICITACOES_WHATS` | — | `fone:chave` do CallMeBot |
| `LICITACOES_CNPJ` | — | CNPJ do Polvo, para o "Ganhamos!" do resumo |
| `LICITACOES_CERTIDOES` | — | `Nome=AAAA-MM-DD;...` validade das certidões |
| `LICITACOES_PDF_PASTA` | — | pasta do PDF diário (sem ela, não gera) |
| `LICITACOES_PAGINA_REPO` | — | clone local do repositório da página (GitHub Pages) |
| `LICITACOES_LISTA_LINK` | — | link da página, no fim do aviso |
| `LICITACOES_ESPERA_VAGA` | — | fones esperando vaga no CallMeBot (vírgula entre vários) |
| `LICITACOES_MIN_ITENS` / `LICITACOES_MIN_PARTE` | `5` / `0.25` | o que vale aviso |
| `LICITACOES_DIA_RESUMO` | `1` (segunda) | dia do resumo de resultados (0 = domingo) |

### Concorrência (robô de preços)

`server/concorrencia.js` compara os preços da curva A com os da concorrência
e manda um relatório a cada 14 dias no WhatsApp (os mesmos números do
`LICITACOES_WHATS`), com o PDF completo na pasta `CONCORRENCIA_PDF_PASTA`.

- **O que comparar:** `concorrencia/pares.csv` (abre no Excel). Uma linha por
  par "produto nosso x produto do concorrente", com o ID de cada lado, o tipo
  (`mesmo` = mesmo produto e embalagem; `similar` = outra marca) e a coluna
  **Conferido** (`não` tira o par da conta). O robô não casa produtos sozinho:
  o nome engana (ex.: "sabão em pó" x sabão em barra), então quem monta e
  confere os pares é a equipe. Linha sem concorrente só guarda o histórico do
  nosso preço. A curva A inicial (50 itens) foi escolhida por categoria,
  porque a API da Tray não mostra vendas.
- **Concorrente lido pelo site:** Jale Distribuidora (POA, loja Tray, mesma
  API pública `/web_api/products/:id` da nossa). O Atacadão foi tirado em
  01/12/2026: atacarejo não é do nosso porte. Os outros de POA (CleanX, Clean
  RS, Rossel, DS, AG, Portal, Genial, Dos Anjos, Limpar) não mostram preço no
  site. A Aster tem catálogo, mas a página só carrega no navegador. A busca
  do Mercado Livre exige login.
- **Pesquisa manual (lojas do nosso porte):** concorrente direto, como a Tudo
  Limpo (Av. Bento Gonçalves, 5993, quase em frente à nossa), não publica
  preço; o catálogo dela no Vendizap está suspenso. A equipe pede orçamento
  pelo WhatsApp ou visita a loja, e anota na planilha, na linha do produto:
  **Preço anotado** (`13,90`) e **Data da anotação** (`25/11/2026`); em
  **Produto no concorrente**, o nome do produto de lá; em **Tipo**, `mesmo`
  ou `similar`. Qualquer nome na coluna Concorrente que não seja loja lida
  pelo site vira pesquisa manual; concorrente novo é só linha nova na
  planilha. O preço entra no histórico no dia da anotação (anotação nova não
  apaga a anterior do banco). Anotação com mais de 45 dias
  (`CONCORRENCIA_VALIDADE_PESQUISA`) sai da conta, e o relatório pede para
  refazer; loja sem nenhum preço anotado também aparece no aviso. No
  relatório, as lojas de pesquisa manual vêm primeiro, com a data da
  pesquisa. A planilha já tem 22 itens da curva A para a Tudo Limpo.
- **Rodar:** `npm run concorrencia` (coleta; manda o relatório se já deu 14
  dias), `-- --relatorio` (manda agora), `-- --sem-aviso` (não manda nada nem
  conta como relatório).
- **Quando:** tarefa "Atacado Polvo - Concorrencia" no Agendador do Windows,
  segunda e quinta às 8h30 (roda quando o PC liga se perdeu o horário). Cada
  rodada grava os preços do dia em `concorrencia_precos`. Se um concorrente
  baixou 10% ou mais desde a coleta anterior, avisa na hora, uma vez só.
- **Como compara:** par `mesmo` pelo preço; par `similar` pelo preço por
  metro, litro, kg, folha ou unidade tirado do nome (`embalagem()`; "Rolão
  300m c/8" = 2.400 m). Embalagens que não se comparam aparecem no PDF em
  "sem comparação". O índice de cada loja separa mesmo produto de similar
  (marca diferente distorce a média). Até 3% = empate. Promoção vale quando
  aparece no site; frete e desconto no Pix não entram.
- **Página do relatório (GitHub Pages, cifrada):** igual à lista de licitações,
  o relatório vira página para celular, com botão "Salvar PDF", no mesmo
  repositório (`precos/index.html`), e o link vai na 2ª linha do WhatsApp (o
  resumo fica em até 700 caracteres, porque mensagem mais longa chegava
  cortada e levava o link junto). Como o
  repositório é público e o relatório mostra a nossa estratégia de preço, a
  página publicada é só uma casca com o conteúdo cifrado (AES-256-GCM). A chave
  (`CONCORRENCIA_CHAVE`) vai no link, depois do `#`, parte que o navegador não
  manda ao servidor. Quem acha a página ou olha o repositório sem o link
  completo não lê nada. Para invalidar links antigos (por exemplo, um link
  vazado), troque a chave no `.env`: o próximo relatório sai com link novo.
  Sem chave válida, o robô não publica.
- **Falhas:** concorrente fora do ar não para o relatório (vale o último
  preço conhecido, com aviso); depois de 3 falhas seguidas o robô deixa a
  loja para a próxima rodada. Se não conseguir ler a nossa loja, a rodada
  falha e avisa no WhatsApp.

| Variável | Padrão | O que faz |
|---|---|---|
| `CONCORRENCIA_PARES` | `concorrencia/pares.csv` | planilha de pares |
| `CONCORRENCIA_PDF_PASTA` | — | pasta do PDF do relatório (sem ela, não gera) |
| `CONCORRENCIA_DIAS_RELATORIO` | `14` | dias entre relatórios |
| `CONCORRENCIA_ALERTA_PCT` | `10` | queda do concorrente que avisa na hora |
| `CONCORRENCIA_VALIDADE_PESQUISA` | `45` | dias que um preço anotado à mão vale |
| `CONCORRENCIA_LINK` | — | endereço da página (`https://nathancaprio.github.io/licitacoes/precos/`) |
| `CONCORRENCIA_CHAVE` | — | chave da página cifrada (32 bytes, base64url; sem ela, não publica) |
| `CONCORRENCIA_PAGINA_REPO` | `LICITACOES_PAGINA_REPO` | clone local do repositório da página |

### Produtos na Tray (robô semanal)

`server/produtos-tray.js` acha os produtos ativos do Empresarius que ainda não
estão na loja Tray. A integração nativa Tray↔Empresarius só vincula e manda
preço, estoque e pedidos; ela não cria produto na Tray. Cadastrar pela API da
Tray exige chave do setor de Parcerias, que a loja não tem. Por isso o robô
monta a planilha e a equipe importa.

- **Quando:** tarefa "Atacado Polvo - Produtos Tray" no Agendador do Windows
  (segunda, 7h30; roda assim que o PC liga se perdeu o horário). À mão:
  `npm run produtos-tray`. Não manda WhatsApp (decisão de 07/12/2026): o
  resumo sai só na tela; falha ou rodada perdida o vigia avisa.
- **ERP:** login, `GET Produtos/List?origem=M&situacao=A`, `GET Tray/Produtos`
  e a ficha de cada produto novo (para a foto; no máximo 60, 2 s entre chamadas).
  Precisa de `ERP_EMAIL`/`ERP_SENHA` **e `ERP_AUTO=0`** no `.env`. Sem a trava, o
  `npm start` volta a sincronizar o site com o ERP.
- **Novos** = ativos sem vínculo e sem produto na Tray com a Referência igual
  ao código ou ao código de barras. Saem em `importar-AAAA-MM-DD.xlsx` em
  `PRODUTOS_TRAY_PASTA` (padrão `dados/produtos-tray/`), no modelo
  "Polvo - ERP". Nome automático (`nomeSite`, ou o do painel em
  `produtos_site`; "s/ Po G" vira "sem Pó G"), categoria pelo grupo, peso e
  medidas estimados pelo nome (papel higiênico em rolo pelos metros e rolos,
  não pelo "18g" da gramatura).
  A foto só entra se for JPEG, porque a Tray descarta WebP/PNG pelo link.
  Sem preço no ERP, o produto fica fora e aparece no aviso.
- **Importar:** painel da Tray → Importar produtos do Excel → modelo
  "Polvo - ERP", identificador = Referência. Confira os nomes antes: em 27/11
  foram ~25 acertos à mão. Enquanto não importar, o produto volta na semana
  seguinte.
- **Vínculo:** produto da Tray sem vínculo cuja Referência é o código de
  exatamente 1 ativo do ERP. É a única escrita no ERP fora do "só login e
  GET" (autorizada em 01/12/2026). É a mesma chamada da tela, conferida na aba
  Rede em 03/12/2026: `PUT Tray/Produtos/Vincule/<idErp>?trayId=<idTray>`, sem
  corpo. Por isso o produto importado é vinculado na rodada seguinte, ou na
  hora com `npm run produtos-tray -- --sem-aviso` logo depois de importar. O
  usuário do ERP precisa de Lojas Virtuais → Tray → Produtos nas permissões
  (sem isso, 403). `METODO_VINCULO = ''` desliga o vínculo, e aí o aviso só diz
  quantos vincular na tela.
- **Para cadastrar direto (sem planilha):** pedir consumer_key/secret ao setor
  de Parcerias da Tray (parceria "Pontual", até 2 lojas).

### Clientes parados (robô semanal)

`server/clientes-parados.js` acha quem comprava com frequência e sumiu, para a
equipe ligar ou mandar mensagem.

- **Quando:** tarefa "Atacado Polvo - Clientes Parados" no Agendador do
  Windows (segunda, 9h; roda assim que o PC liga se perdeu o horário). À mão:
  `npm run clientes-parados` (`-- --sem-aviso` não manda WhatsApp).
- **ERP:** login, `GET PedidosVendas/List?emissaoInicio=..&emissaoFim=..` (12
  meses) e `GET Pessoas/ListClientes` (telefone de reserva). O usuário do ERP
  precisa de Vendas → Pedidos e Cadastros → Pessoas nas permissões (liberadas
  em 03/12/2026). O Empresarius só tem vendas desde 25/08/2026.
- **Regra:** cliente fixo = compras em 3 dias diferentes ou mais. Parado = sem
  comprar há mais que o dobro do intervalo médio dele, com piso de 21 dias
  (`CLIENTES_PARADOS_MIN_DIAS`). Fora da conta: cancelado, transferência
  entre lojas e o CNPJ do Polvo. Venda de balcão sem cadastro não aparece.
- **Saída:** `clientes-parados-AAAA-MM-DD.xlsx` em `CLIENTES_PARADOS_PASTA`
  (padrão `dados/clientes-parados/`), do maior gasto por mês para o menor, com
  telefone, contato, última compra e coluna "Retorno (anotar)". "Novo" = cruzou
  o limite nos últimos 7 dias.
- **Página no celular:** a mesma lista vai para o GitHub Pages
  (`CLIENTES_PARADOS_LINK`, pasta `clientes/` do repositório da lista de
  licitações), **cifrada** como a do robô de preços (`server/pagina-cifrada.js`):
  o repositório é público, então só abre com a chave que vai no link do
  WhatsApp (`#k=...`, `CLIENTES_PARADOS_CHAVE`). Cada cliente tem botões de
  ligar, WhatsApp e e-mail, e o topo tem "Baixar planilha (Excel)" (o xlsx vai
  embutido na página). Sem chave válida, não publica e o aviso volta a citar a
  planilha. O texto do WhatsApp nunca leva telefone nem CNPJ.
- **Escola municipal e órgão público** param quando acaba o empenho ou o
  contrato: a conversa é sobre renovação, não oferta.

### Vendas por vendedor

`server/vendas-vendedores.js` monta uma página com quanto cada vendedor
vendeu, para o gestor acompanhar sem abrir o ERP.

- **Quando:** tarefa "Atacado Polvo - Vendas" no Agendador (seg a sáb, 7h45).
  À mão: `npm run vendas` (`-- --aviso` manda o resumo no WhatsApp hoje;
  `-- --sem-aviso` só grava o HTML local, sem publicar).
- **ERP:** login e `GET PedidosVendas/List` (12 meses), uma chamada por rodada.
  Conta pedidos de venda não cancelados pela data de emissão; fora:
  transferência entre lojas e o CNPJ do Polvo. Vendedor = `vendedoresRazaoSocial`
  do pedido; pedido sem vendedor vira a linha "Sem vendedor" (em dez/2026,
  ~30% do valor: vale cobrar o preenchimento no ERP).
- **Página:** abas "Este mês" (comparado com o mesmo pedaço do mês passado),
  "Último dia", "Semana passada", "Mês passado" e "Mês a mês" (12 meses). Cada
  período tem indicadores (vendido, pedidos, ticket, clientes novos, dias com
  venda, comissão), gráfico de vendas por dia, maiores clientes e formas de
  pagamento. Cada vendedor mostra valor, pedidos, ticket médio, clientes, %
  do total, comissão, maior pedido e listas que abrem com clientes, pedidos
  (nº, data, cliente, valor, pagamento) e formas de pagamento. "Mês a mês" tem
  gráfico, valor, pedidos e ticket por mês. Tudo vem da mesma chamada ao ERP.
  Abas e gráficos são só CSS (a página cifrada não roda script).
- **Saída:** `dados/vendas/vendas-vendedores.html` (`VENDAS_PASTA`) aberto,
  neste PC; e a mesma página **cifrada** no GitHub Pages, pasta `vendas/` do
  repositório da lista de licitações (`VENDAS_LINK` + `VENDAS_CHAVE`, como a
  de clientes parados). O link é fixo: dá para salvar nos favoritos.
- **WhatsApp:** só na segunda, com o ranking da semana passada, o total do mês
  e o link. Sem nome de cliente. Falha não avisa direto: o vigia avisa.

### Vigia dos robôs

`server/vigia.js` confere todo dia se os 5 robôs do Agendador rodaram e
terminaram bem depois do último horário de cada um, e avisa no WhatsApp (os
números do `LICITACOES_WHATS`) só quando algo deu errado. Os robôs já avisam
quando falham, mas não quando nem chegam a rodar nem quando o processo morre
no meio (janela do console fechada, PC desligado): em 07/12/2026, Licitações
e Produtos Tray foram mortos assim às 9h31 sem aviso nenhum.

- **Registro:** cada robô rodado pelo terminal/Agendador grava início e fim
  (`ok`/`erro` + mensagem) na tabela `robos_rodadas`, por
  `registrarRodada()` de `server/rodadas.js`. Robô novo agendado: embrulhar
  o `require.main === module` dele assim e pôr uma linha em `ROBOS`
  (`server/vigia.js`), com o mesmo horário do gatilho.
- **Problemas:** não rodou desde o horário (com 2 h de folga); começou e não
  terminou (mais de 2 h como `rodando`); falhou sem rodada boa depois; tarefa
  desativada ou apagada no Agendador. O vigia lê o Agendador pelo PowerShell
  para dizer o último resultado (ex.: "interrompido: janela fechada ou PC
  desligado"); rodada que não gravou no banco e que o Agendador diz que
  terminou bem conta como ok.
- **Quando:** tarefa "Atacado Polvo - Vigia", todo dia às 12h, **sem**
  "executar assim que possível": no boot os robôs atrasados rodam juntos e o
  vigia veria todos rodando. Se o PC ligou há menos de 10 min, espera.
- **Silêncio:** sem problema, não manda nada, menos na segunda-feira
  (`VIGIA_DIA_RESUMO`, 0 = domingo, -1 desliga), quando manda "tudo certo"
  com a última rodada boa de cada um: assim o vigia parado também aparece.
  A mesma mensagem não sai duas vezes no mesmo dia.
- **Rodar:** `npm run vigia` (`-- --sem-aviso` só mostra na tela).
- **Sem janela:** desde 07/12/2026 as 5 tarefas "Atacado Polvo - *" rodam
  `conhost.exe --headless "C:\Program Files\nodejs\node.exe" ...`, sem a
  janela preta que alguém podia fechar. Efeito colateral: o Agendador passa a
  mostrar sempre 0 (o conhost não repassa o código do node), então quem diz
  se a rodada deu certo é o banco (`robos_rodadas`), e o "terminou bem" do
  Agendador só vale para robô que nunca gravou rodada. Para ver a saída de
  um robô, rode pelo `npm run`.

### Testes

```bash
npm test          # node --test "server/*.test.js"
```

103 testes. Os de `server/` sobem o servidor de verdade num **banco temporário**
e numa porta livre, e conversam por HTTP — nada é dublado. O script usa um
glob, então arquivo de teste novo em `server/` entra sozinho. O foco é travar o
comportamento de segurança, que é o que quebra em silêncio numa refatoração:

- gate de papel (401 sem login, 403 como cliente comum) em todas as rotas de admin
- travas anti-lockout (último admin, remover a própria conta)
- senha: tamanho mínimo, senha atual obrigatória para trocar, senha antiga
  para de funcionar, sessões em outros aparelhos caem
- login não revela se o e-mail existe (mesmo status e mesmo corpo)
- um cliente não enxerga o orçamento de outro
- `server/` e `dados/` não são servidos; path traversal barrado
- 405 vs 404 nas rotas, cabeçalhos de segurança, cookie `HttpOnly`/`SameSite`

O backup tem suíte própria (`server/backup.test.js`): a cópia abre e tem os
mesmos dados, escrita posterior não aparece nela, a poda respeita o limite, o
export não carrega hash de senha, e `restaurar` não encosta no banco quando a
confirmação não vem ou a cópia está corrompida.

A suíte de recuperação e LGPD (`server/recuperacao.test.js`) cobre:

- pedir redefinição não revela se o e-mail existe (mesmo status e mesmo corpo);
  conta desativada não recebe link
- um pedido novo invalida o link anterior; conferir o token não o gasta
- o token não serve duas vezes, não sobrevive ao prazo, e senha curta não o queima
- redefinir derruba a senha antiga e as sessões em outros aparelhos
- link gerado pelo admin: 401 sem login, 403 como cliente comum, 409 para conta
  desativada, e fica registrado com origem `admin`
- exportação LGPD: 401 sem login, vem com `Content-Disposition`, e não contém
  dado de outro cliente
- exclusão: 401 sem a senha correta, some do banco, limpa o dado pessoal das
  mensagens e preserva o histórico; o último admin ativo não consegue se excluir
- aceite carimbado quando marcado e nulo quando não; `origem`/`segmento` fora da
  lista caem no padrão
- CSV: gate de papel, BOM de UTF-8, tipo inválido é 400, e valor começando com
  `=` sai escapado para não virar fórmula no Excel
- com `NODE_ENV=production` o link não vai no corpo, mesmo com a variável de
  desenvolvimento ligada

Os limites de rate limit são configuráveis por variável de ambiente
(`LIMITE_LOGIN`, `LIMITE_CADASTRO`, `LIMITE_ORCAMENTO`, `LIMITE_MENSAGEM`,
`LIMITE_RECUPERACAO`) — o
padrão é o valor restritivo, e os testes os elevam para conseguir criar várias
contas seguidas do mesmo IP. `BANCO` aponta para outro arquivo de banco.

### O que falta para ir ao ar

Isto é um protótipo. Antes de receber cliente de verdade:

1. **HTTPS** — o cookie só ganha a flag `Secure` com `NODE_ENV=production`,
   e sem HTTPS a sessão trafega em texto claro.
2. **Recuperar senha — parcialmente resolvido.** O fluxo existe e é seguro
   (veja acima), mas **não há envio de e-mail**: o link sai no console do
   servidor ou o admin gera um no painel para mandar no WhatsApp. Ou seja,
   ainda depende de alguém no balcão — às 23h de domingo o cliente não
   recupera a senha sozinho. Falta contratar SMTP e preencher
   `entregarLink()`.
3. **Backup fora da máquina** — a cópia automática existe (veja acima), mas
   fica no mesmo disco. Falta mandar `backups/` para outro lugar.
4. **LGPD — falta a revisão jurídica e os dados do controlador.** Já existe: a
   política (`privacidade.html`), o aceite obrigatório nos formulários, a prova
   do aceite no banco (`mensagens.aceite_em`, carimbo do servidor), as rotas dos
   direitos do titular e os botões que as chamam na área da conta. Falta:
   **preencher os campos `CONFERIR` do `config.js`** — hoje a política nomeia
   como controlador um CNPJ que reprova no dígito verificador e um e-mail de
   contato que pode não existir, e um pedido de titular enviado para uma caixa
   inexistente desaparece sem ninguém notar; e passar o texto por quem cuida do
   jurídico — os prazos de guarda ali são o padrão do setor, não orientação
   jurídica.
5. **`node:sqlite` é experimental** no Node 22 (daí o aviso no boot). A
   superfície usada é só `prepare().get/all/run`, igual à do `better-sqlite3`,
   então a troca é direta se precisar.
6. **Rate limit e sessões em memória/arquivo** não sobrevivem a mais de uma
   instância.
7. **Variáveis de produção**: `NODE_ENV=production` (cookie `Secure`, HSTS,
   desliga `RECUPERACAO_NO_CORPO`), `SITE_URL=https://...` (o link de
   recuperação deixa de depender do `Host` do pedido; o boot avisa se faltar)
   e, se houver proxy na frente, `PROXY_CONFIAVEL=1`. O `.env` guarda a senha
   do ERP em texto: no servidor, só o usuário do processo deve ler o arquivo.
8. **Riscos aceitos, por ora** (revisão de 01/10/2026):
   - não há trava de login por conta, só por IP (trava por conta deixaria
     qualquer um bloquear o login de um cliente sabendo o e-mail dele);
   - `POST /api/cupom` devolve o cupom já emitido para quem souber o WhatsApp
     (é só um código de desconto, e o vendedor confere no painel);
   - `backups/` fica no mesmo disco e tem hash de senha: não sincronize essa
     pasta com nuvem pública.

## Ganchos para o backend

| Onde | Hoje | Depois |
|---|---|---|
| `data.js` | catálogo de exemplo; o real vem do ERP por `/catalogo-erp.js` | — |
| `catalogo.js` → `enviarOrcamento()` | grava em `/api/orcamentos` **e** abre o WhatsApp | — |
| `contato.js` → `enviar()` | grava em `/api/mensagens` **e** abre o WhatsApp | — |
| `consumo.js` | coeficientes médios embutidos | consumo real medido por cliente |

O registro roda em paralelo e o WhatsApp abre de qualquer jeito, mesmo com o
servidor fora do ar: gravar o orçamento nunca pode atrapalhar a venda. Quem
está logado tem o orçamento amarrado à conta; quem não está vira sinal de
carrinho abandonado no painel.

O catálogo chega por `<script>` (e não por `fetch` de um `.json`) de propósito:
todo o site lê `window.CATALOGO` na hora em que a página carrega, e o script
síncrono mantém isso sem reescrever cada tela. Aberto com duplo clique (sem
servidor), o `/catalogo-erp.js` não carrega e o site mostra o catálogo de exemplo.

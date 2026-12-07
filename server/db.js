/* =========================================================================
   Banco de dados — SQLite via módulo nativo do Node (sem dependências).

   O arquivo do banco fica em dados/polvo.db, criado na primeira execução.
   O schema é aplicado toda vez que o servidor sobe (CREATE TABLE IF NOT
   EXISTS), então não existe passo de migração manual por enquanto.

   node:sqlite ainda é marcado como experimental no Node 22 — ele funciona,
   mas emite um aviso no boot. Se um dia precisar trocar, a única superfície
   usada aqui é db.prepare().get/all/run, igual à do better-sqlite3.
   ========================================================================= */

'use strict';

const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');

// BANCO permite apontar para outro arquivo — é assim que os testes rodam
// isolados, sem encostar no banco de verdade.
const ARQUIVO = process.env.BANCO || path.join(__dirname, '..', 'dados', 'polvo.db');

fs.mkdirSync(path.dirname(ARQUIVO), { recursive: true });

const db = new DatabaseSync(ARQUIVO);

// WAL deixa leitura e escrita concorrentes bem mais tranquilas.
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS clientes (
    id            INTEGER PRIMARY KEY,
    nome          TEXT NOT NULL,
    email         TEXT NOT NULL UNIQUE,      -- sempre em minúsculas
    senha_hash    TEXT NOT NULL,             -- scrypt$N$r$p$salt$hash
    papel         TEXT NOT NULL DEFAULT 'cliente'
                  CHECK (papel IN ('cliente','admin')),
    telefone      TEXT,
    empresa       TEXT,
    ativo         INTEGER NOT NULL DEFAULT 1,
    criado_em     TEXT NOT NULL DEFAULT (datetime('now')),
    ultimo_acesso TEXT
  );

  CREATE TABLE IF NOT EXISTS sessoes (
    id         INTEGER PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,         -- sha256 do token; o cru só vai no cookie
    cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
    criada_em  TEXT NOT NULL DEFAULT (datetime('now')),
    expira_em  TEXT NOT NULL,
    user_agent TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_sessoes_cliente ON sessoes(cliente_id);
  CREATE INDEX IF NOT EXISTS idx_sessoes_expira  ON sessoes(expira_em);

  -- Pedido de orçamento montado no catálogo. Fica gravado mesmo quando a
  -- pessoa não está logada: serve como sinal de demanda e de carrinho
  -- abandonado, já que o envio pelo WhatsApp pode não se concretizar.
  CREATE TABLE IF NOT EXISTS orcamentos (
    id         INTEGER PRIMARY KEY,
    cliente_id INTEGER REFERENCES clientes(id) ON DELETE SET NULL,
    itens      TEXT NOT NULL,              -- JSON: [{id, nome, qtd, caixa}]
    total_itens INTEGER NOT NULL,
    situacao   TEXT NOT NULL DEFAULT 'novo'
               CHECK (situacao IN ('novo','em_andamento','fechado','perdido')),
    -- Contato de quem montou a lista sem ter conta. É opcional e vem do
    -- próprio visitante. Sem isso, um pedido anônimo que não vira conversa
    -- no WhatsApp deixa a loja sabendo O QUE a pessoa queria e sem nenhum
    -- jeito de falar com ela.
    contato_nome  TEXT,
    contato_email TEXT,
    contato_tel   TEXT,
    aceite_em     TEXT,
    criado_em  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_orc_cliente  ON orcamentos(cliente_id);
  CREATE INDEX IF NOT EXISTS idx_orc_criado   ON orcamentos(criado_em DESC);

  -- Mensagem do formulário de contato.
  CREATE TABLE IF NOT EXISTS mensagens (
    id         INTEGER PRIMARY KEY,
    cliente_id INTEGER REFERENCES clientes(id) ON DELETE SET NULL,
    nome       TEXT NOT NULL,
    email      TEXT NOT NULL,
    telefone   TEXT,
    empresa    TEXT,
    cnpj       TEXT,
    assunto    TEXT,
    mensagem   TEXT NOT NULL,
    -- De onde o lead veio. É o que responde "a landing de condomínio está
    -- trazendo cliente?" — sem isso, toda mensagem vira um balaio só.
    origem     TEXT NOT NULL DEFAULT 'contato',
    segmento   TEXT,
    -- Quando a pessoa marcou o aceite da política de privacidade. Guardar a
    -- mensagem sem guardar o consentimento deixa a empresa sem prova na hora
    -- em que a administradora ou a escola audita o fornecedor.
    aceite_em  TEXT,
    lida       INTEGER NOT NULL DEFAULT 0,
    criado_em  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_msg_criado ON mensagens(criado_em DESC);

  -- Pedidos de redefinição de senha. Guardamos só o sha256 do token, pela
  -- mesma razão das sessões: vazar o banco não pode entregar conta nenhuma.
  -- A linha sobrevive ao uso (usado_em preenchido) e vira trilha de
  -- auditoria; a limpeza leva embora o que passou da validade.
  CREATE TABLE IF NOT EXISTS recuperacoes (
    id         INTEGER PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
    criado_em  TEXT NOT NULL DEFAULT (datetime('now')),
    expira_em  TEXT NOT NULL,
    usado_em   TEXT,
    origem     TEXT NOT NULL DEFAULT 'cliente'
               CHECK (origem IN ('cliente','admin'))
  );

  CREATE INDEX IF NOT EXISTS idx_rec_cliente ON recuperacoes(cliente_id);
  CREATE INDEX IF NOT EXISTS idx_rec_expira  ON recuperacoes(expira_em);

  -- Espelho dos produtos ativos do ERP (server/erp.js). É substituído
  -- inteiro a cada sincronização, então pode ser apagado sem perda: a
  -- próxima rodada reconstrói. Preço e estoque NÃO entram aqui de
  -- propósito — o site não mostra nenhum dos dois, e o que não está gravado
  -- não vaza.
  CREATE TABLE IF NOT EXISTS produtos_erp (
    erp_id    TEXT PRIMARY KEY,              -- uuid do produto no ERP
    codigo    TEXT NOT NULL DEFAULT '',
    nome      TEXT NOT NULL,                 -- como está no ERP (maiúsculas)
    grupo     TEXT NOT NULL DEFAULT '',
    categoria TEXT NOT NULL DEFAULT '',
    unidade   TEXT NOT NULL DEFAULT '',      -- unidade de venda ("UNIDADE")
    fotos     TEXT NOT NULL DEFAULT '[]'     -- JSON: [url, ...]
  );

  -- Nome e descrição que o painel dá a um produto do ERP. Fica só aqui,
  -- nunca vai para o ERP. Sem chave estrangeira para produtos_erp: a
  -- sincronização apaga e regrava aquela tabela, e o ajuste tem que
  -- sobreviver (inclusive a um produto que sai e volta para o ERP).
  CREATE TABLE IF NOT EXISTS produtos_site (
    erp_id     TEXT PRIMARY KEY,
    nome       TEXT NOT NULL DEFAULT '',     -- vazio = nome automático
    descricao  TEXT NOT NULL DEFAULT '',
    foto_oculta INTEGER NOT NULL DEFAULT 0,  -- 1 = esconde a foto da busca automática
    atualizado TEXT NOT NULL DEFAULT (datetime('now')),
    por        INTEGER REFERENCES clientes(id) ON DELETE SET NULL
  );

  -- Item da calculadora de consumo (c01, d01... de data.js) ligado a um
  -- produto do ERP. "rende" = quantos itens da calculadora cabem em uma
  -- unidade de venda do produto (fardo de 64 rolos = 64; galão de 5 L para
  -- um item de 2 L = 2,5). Sem chave estrangeira pelo mesmo motivo de
  -- produtos_site.
  CREATE TABLE IF NOT EXISTS calculadora_ligacoes (
    item       TEXT PRIMARY KEY,
    erp_id     TEXT NOT NULL,
    rende      REAL NOT NULL CHECK (rende > 0),
    atualizado TEXT NOT NULL DEFAULT (datetime('now')),
    por        INTEGER REFERENCES clientes(id) ON DELETE SET NULL
  );

  -- Uma linha por sincronização, para o painel mostrar quando foi a última
  -- e por que falhou.
  CREATE TABLE IF NOT EXISTS erp_sincronizacoes (
    id        INTEGER PRIMARY KEY,
    inicio    TEXT NOT NULL DEFAULT (datetime('now')),
    fim       TEXT,
    situacao  TEXT NOT NULL DEFAULT 'rodando'
              CHECK (situacao IN ('rodando','ok','erro')),
    produtos  INTEGER,
    com_foto  INTEGER,
    falhas    INTEGER,
    mensagem  TEXT
  );

  -- Quem fez o quê no painel. Só recebe INSERT: nenhuma rota apaga ou edita
  -- (a limpeza de mais de 1 ano é a única exceção, em limparAuditoria). O
  -- e-mail é copiado de propósito: o registro sobrevive à exclusão do admin.
  CREATE TABLE IF NOT EXISTS auditoria (
    id          INTEGER PRIMARY KEY,
    quando      TEXT NOT NULL DEFAULT (datetime('now')),
    admin_id    INTEGER REFERENCES clientes(id) ON DELETE SET NULL,
    admin_email TEXT NOT NULL,
    acao        TEXT NOT NULL,
    alvo        TEXT,
    detalhe     TEXT,
    ip          TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_auditoria_quando ON auditoria(quando);

  -- Compras públicas abertas achadas pelo robô (server/licitacoes.js, fonte
  -- PNCP). Os campos do PNCP são regravados a cada rodada (retificação de
  -- edital muda prazo); situacao e avisada são nossos e nunca são zerados.
  -- Datas do PNCP ficam como vêm: hora de Brasília, sem fuso.
  CREATE TABLE IF NOT EXISTS licitacoes (
    id              INTEGER PRIMARY KEY,
    id_pncp         TEXT NOT NULL UNIQUE,     -- numeroControlePNCP
    orgao           TEXT NOT NULL DEFAULT '',
    unidade         TEXT NOT NULL DEFAULT '',
    municipio       TEXT NOT NULL DEFAULT '',
    uf              TEXT NOT NULL DEFAULT '',
    modalidade      TEXT NOT NULL DEFAULT '',
    numero          TEXT NOT NULL DEFAULT '',
    objeto          TEXT NOT NULL DEFAULT '',
    valor_estimado  REAL,
    srp             INTEGER NOT NULL DEFAULT 0,  -- registro de preços
    abertura        TEXT,
    encerramento    TEXT,
    link_pncp       TEXT NOT NULL DEFAULT '',
    link_origem     TEXT,                     -- portal onde a disputa acontece
    itens           TEXT,                     -- JSON; NULL = itens ainda não lidos
    total_itens     INTEGER,
    itens_nossos    INTEGER,                  -- itens que vendemos (TIPOS)
    itens_me_epp    INTEGER,                  -- exclusivos ou cota reservada ME/EPP
    valor_nosso     REAL,                     -- soma qtd x preço estimado dos itens nossos
    atualizado_pncp TEXT NOT NULL DEFAULT '', -- versão do PNCP; vazio = reler itens
    situacao        TEXT NOT NULL DEFAULT 'nova'
                    CHECK (situacao IN ('nova','analisando','participar','descartada','ganha','perdida')),
    avisada         INTEGER NOT NULL DEFAULT 0,  -- 1 = já foi no WhatsApp
    achada_em       TEXT NOT NULL DEFAULT (datetime('now')),
    atualizada_em   TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_licitacoes_encerramento ON licitacoes(encerramento);

  -- Quem ganhou e por quanto, item a item, nas licitações acompanhadas que já
  -- fecharam (só os itens nossos). Base do "desconto dos vencedores" por
  -- órgão e do resumo semanal de resultados.
  CREATE TABLE IF NOT EXISTS licitacoes_resultados (
    id_pncp         TEXT NOT NULL,
    item            INTEGER NOT NULL,
    descricao       TEXT NOT NULL DEFAULT '',
    produto         TEXT,                     -- produto da loja que casou
    quantidade      REAL,
    unidade         TEXT,
    valor_estimado  REAL,                     -- unitário estimado pelo órgão
    valor_vencedor  REAL,                     -- unitário homologado
    fornecedor      TEXT,
    cnpj_fornecedor TEXT,
    porte           TEXT,                     -- ME, EPP, Demais
    data_resultado  TEXT,
    lido_em         TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (id_pncp, item)
  );

  CREATE TABLE IF NOT EXISTS licitacoes_buscas (
    id         INTEGER PRIMARY KEY,
    inicio     TEXT NOT NULL DEFAULT (datetime('now')),
    fim        TEXT,
    situacao   TEXT NOT NULL DEFAULT 'rodando' CHECK (situacao IN ('rodando','ok','erro')),
    lidas      INTEGER,                       -- compras abertas lidas no PNCP
    candidatas INTEGER,                       -- com cara de limpeza
    novas      INTEGER,
    avisadas   INTEGER,
    mensagem   TEXT
  );

  -- Preços coletados pelo robô de concorrência (server/concorrencia.js): um
  -- por produto, loja e dia (a coleta repetida no mesmo dia sobrescreve).
  -- loja: polvo, jale, atacadao. preco NULL = o produto sumiu do site.
  CREATE TABLE IF NOT EXISTS concorrencia_precos (
    dia        TEXT NOT NULL,                 -- AAAA-MM-DD, Brasília
    loja       TEXT NOT NULL,
    ref        TEXT NOT NULL,                 -- id do produto na loja
    nome       TEXT,
    preco      REAL,
    disponivel INTEGER NOT NULL DEFAULT 1,
    alertado   INTEGER NOT NULL DEFAULT 0,    -- queda de preço já avisada no WhatsApp
    PRIMARY KEY (dia, loja, ref)
  );

  CREATE TABLE IF NOT EXISTS concorrencia_rodadas (
    id        INTEGER PRIMARY KEY,
    dia       TEXT NOT NULL,                 -- AAAA-MM-DD, Brasília
    inicio    TEXT NOT NULL DEFAULT (datetime('now')),
    fim       TEXT,
    situacao  TEXT NOT NULL DEFAULT 'rodando' CHECK (situacao IN ('rodando','ok','erro')),
    pares     INTEGER,                        -- pares lidos da planilha
    lidos     INTEGER,                        -- preços lidos nas lojas
    falhas    INTEGER,
    alertas   INTEGER,
    relatorio INTEGER NOT NULL DEFAULT 0,     -- 1 = mandou o relatório quinzenal
    mensagem  TEXT
  );

  -- Cada rodada de robô pelo terminal/Agendador (server/rodadas.js), lida pelo
  -- vigia (server/vigia.js). 'rodando' que nunca fecha = processo morto no meio.
  -- robo 'vigia' = a própria conferência; mensagem = o que ela mandou.
  CREATE TABLE IF NOT EXISTS robos_rodadas (
    id        INTEGER PRIMARY KEY,
    robo      TEXT NOT NULL,
    inicio    TEXT NOT NULL,                  -- ISO UTC
    fim       TEXT,
    situacao  TEXT NOT NULL DEFAULT 'rodando' CHECK (situacao IN ('rodando','ok','erro')),
    mensagem  TEXT
  );
  CREATE INDEX IF NOT EXISTS robos_rodadas_inicio ON robos_rodadas (robo, inicio);
`);

/* Registro de auditoria. adminEmail 'terminal' = comando do server/cli.js. */
function auditar({ adminId = null, adminEmail, acao, alvo = null, detalhe = null, ip = null }) {
  db.prepare(`
    INSERT INTO auditoria (admin_id, admin_email, acao, alvo, detalhe, ip)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(adminId, adminEmail, acao,
         alvo == null ? null : String(alvo).slice(0, 200),
         detalhe == null ? null : String(detalhe).slice(0, 500),
         ip == null ? null : String(ip).slice(0, 64));
}

/* O registro tem IP, que é dado pessoal: guarda 1 ano (o Marco Civil pede
   ao menos 6 meses de registro de acesso) e some depois. */
function limparAuditoria() {
  return db.prepare(`DELETE FROM auditoria WHERE quando < datetime('now', '-1 year')`).run().changes;
}

/* Limpa sessões vencidas. Chamado no boot e de hora em hora. */
function limparSessoes() {
  const r = db.prepare(`DELETE FROM sessoes WHERE expira_em < datetime('now')`).run();
  return r.changes;
}

/* ---- Migrações ---------------------------------------------------------
   O schema acima é CREATE TABLE IF NOT EXISTS: ele cria banco novo, mas não
   mexe em tabela que já existe. Para banco antigo, cada coluna nova entra
   aqui. É idempotente — rodar de novo não faz nada.                        */

function colunas(tabela) {
  return db.prepare(`PRAGMA table_info(${tabela})`).all().map(c => c.name);
}

function migrar() {
  const m = colunas('mensagens');
  if (!m.includes('origem')) {
    db.exec(`ALTER TABLE mensagens ADD COLUMN origem TEXT NOT NULL DEFAULT 'contato'`);
  }
  if (!m.includes('segmento')) {
    db.exec('ALTER TABLE mensagens ADD COLUMN segmento TEXT');
  }
  if (!m.includes('aceite_em')) {
    db.exec('ALTER TABLE mensagens ADD COLUMN aceite_em TEXT');
  }
  // Cupom de primeira compra (pop-up do site). Único: o vendedor confere o
  // código no painel antes de aplicar o desconto.
  if (!m.includes('cupom')) {
    db.exec('ALTER TABLE mensagens ADD COLUMN cupom TEXT');
  }
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_msg_cupom
             ON mensagens(cupom) WHERE cupom IS NOT NULL`);

  const o = colunas('orcamentos');
  // Proposta enviada ao cliente: token do link público, observação e
  // validade escritas pela loja, e os carimbos de envio, de alteração feita
  // pelo cliente e de aprovação.
  for (const coluna of ['contato_nome', 'contato_email', 'contato_tel', 'aceite_em',
                        'token', 'observacao', 'validade', 'enviado_em',
                        'alterado_em', 'aprovado_em']) {
    if (!o.includes(coluna)) {
      db.exec(`ALTER TABLE orcamentos ADD COLUMN ${coluna} TEXT`);
    }
  }
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_orc_token
             ON orcamentos(token) WHERE token IS NOT NULL`);

  // Foto achada pela busca automática (server/fotos.js) que o painel mandou
  // esconder: o arquivo fica, o site volta para a ilustração.
  if (!colunas('produtos_site').includes('foto_oculta')) {
    db.exec('ALTER TABLE produtos_site ADD COLUMN foto_oculta INTEGER NOT NULL DEFAULT 0');
  }

  // Licitações: soma de quantidade x preço estimado só dos itens que a loja
  // vende — o que dá para faturar, não o valor do edital inteiro.
  if (!colunas('licitacoes').includes('valor_nosso')) {
    db.exec('ALTER TABLE licitacoes ADD COLUMN valor_nosso REAL');
  }
  // Resultados (quem ganhou): 0 = ainda falta ler; 1 = todos os itens nossos
  // lidos ou desistiu (90 dias sem resultado). resumida = já foi no resumo
  // semanal de resultados do WhatsApp.
  if (!colunas('licitacoes').includes('resultados_lidos')) {
    db.exec('ALTER TABLE licitacoes ADD COLUMN resultados_lidos INTEGER NOT NULL DEFAULT 0');
  }
  if (!colunas('licitacoes').includes('resumida')) {
    db.exec('ALTER TABLE licitacoes ADD COLUMN resumida INTEGER NOT NULL DEFAULT 0');
  }
}

migrar();

/* Tokens de recuperação vencidos, ou usados há mais de 7 dias. O prazo
   extra existe para o histórico recente continuar visível numa investigação
   ("quem pediu redefinição ontem?"). */
function limparRecuperacoes() {
  const r = db.prepare(`
    DELETE FROM recuperacoes
     WHERE expira_em < datetime('now')
        OR (usado_em IS NOT NULL AND usado_em < datetime('now','-7 days'))
  `).run();
  return r.changes;
}

module.exports = { db, limparSessoes, limparRecuperacoes, auditar, limparAuditoria, ARQUIVO };

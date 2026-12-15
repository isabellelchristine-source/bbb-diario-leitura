// db.js — camada de dados usando @libsql/client.
// Localmente (sem variáveis de ambiente extras) grava num arquivo SQLite comum.
// Em produção, defina TURSO_DATABASE_URL e TURSO_AUTH_TOKEN pra usar o banco na nuvem (Turso) —
// o mesmo código funciona nos dois casos, só muda pra onde ele aponta.
import { createClient } from '@libsql/client';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let client;
if (process.env.TURSO_DATABASE_URL) {
  client = createClient({
    url: process.env.TURSO_DATABASE_URL,
    authToken: process.env.TURSO_AUTH_TOKEN,
  });
} else {
  const dataDir = process.env.DATA_DIR || path.join(__dirname, 'data');
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
  client = createClient({ url: `file:${path.join(dataDir, 'bookapp.db')}` });
}

// Converte as linhas devolvidas pelo libSQL (que vêm num formato meio especial)
// em objetos JS comuns, do jeito que o resto do app espera.
function toPlainRows(resultSet) {
  return resultSet.rows.map((row) => {
    const obj = {};
    for (const col of resultSet.columns) obj[col] = row[col];
    return obj;
  });
}

// Contador simples de consultas (só pra diagnóstico: rode com BBB_DEBUG_QUERIES=1 pra ver no
// terminal quantas consultas cada tela faz).
export const metrics = { queries: 0 };

export const db = {
  async get(sql, args = []) {
    metrics.queries += 1;
    const result = await client.execute({ sql, args });
    const rows = toPlainRows(result);
    return rows[0];
  },
  async all(sql, args = []) {
    metrics.queries += 1;
    const result = await client.execute({ sql, args });
    return toPlainRows(result);
  },
  async run(sql, args = []) {
    metrics.queries += 1;
    const result = await client.execute({ sql, args });
    return { lastInsertRowid: result.lastInsertRowid, rowsAffected: result.rowsAffected };
  },
  async exec(sql) {
    // várias instruções separadas por ; — roda uma por vez.
    const statements = sql
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const statement of statements) {
      await client.execute(statement);
    }
  },
};

// Busca várias linhas de uma vez pelo id (em vez de uma consulta por linha) e devolve um Map
// id -> linha. No Turso cada consulta é uma ida e volta pela internet, então juntar tudo numa
// consulta só é o que deixa as telas rápidas. `table` é sempre um nome fixo escrito no código.
export async function byIds(table, ids) {
  const unique = [...new Set(ids.filter((x) => x !== null && x !== undefined && x !== ''))];
  const map = new Map();
  for (let i = 0; i < unique.length; i += 400) {
    const chunk = unique.slice(i, i + 400);
    const rows = await db.all(`SELECT * FROM ${table} WHERE id IN (${chunk.map(() => '?').join(',')})`, chunk);
    for (const r of rows) map.set(r.id, r);
  }
  return map;
}

// Igual ao byIds, mas agrupa por uma coluna que não é o id (ex: todas as reações de várias
// anotações). Devolve Map valor -> lista de linhas, já na ordem pedida em `orderBy`.
export async function groupedBy(table, column, values, orderBy = 'rowid ASC') {
  const unique = [...new Set(values.filter((x) => x !== null && x !== undefined && x !== ''))];
  const map = new Map();
  for (let i = 0; i < unique.length; i += 400) {
    const chunk = unique.slice(i, i + 400);
    const rows = await db.all(
      `SELECT * FROM ${table} WHERE ${column} IN (${chunk.map(() => '?').join(',')}) ORDER BY ${orderBy}`,
      chunk,
    );
    for (const r of rows) {
      if (!map.has(r[column])) map.set(r[column], []);
      map.get(r[column]).push(r);
    }
  }
  return map;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  username TEXT UNIQUE NOT NULL,
  bio TEXT DEFAULT '',
  avatar_color TEXT DEFAULT '#C9A9E9',
  avatar_url TEXT DEFAULT '',
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  last_seen_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS books (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  author TEXT DEFAULT '',
  cover_url TEXT DEFAULT '',
  total_pages INTEGER DEFAULT 0,
  synopsis TEXT DEFAULT '',
  isbn TEXT DEFAULT '',
  source_id TEXT DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_books (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  book_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'quero_ler',
  current_page INTEGER DEFAULT 0,
  start_date TEXT,
  finish_date TEXT,
  goal_date TEXT,
  rating REAL,
  review_text TEXT DEFAULT '',
  favorite INTEGER DEFAULT 0,
  personal_comment TEXT DEFAULT '',
  review_public INTEGER DEFAULT 1,
  review_page INTEGER,
  review_quote TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id),
  FOREIGN KEY(book_id) REFERENCES books(id)
);

CREATE TABLE IF NOT EXISTS journal_entries (
  id TEXT PRIMARY KEY,
  user_book_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  text TEXT NOT NULL,
  emoji TEXT DEFAULT '',
  page INTEGER DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY(user_book_id) REFERENCES user_books(id)
);

CREATE TABLE IF NOT EXISTS reactions (
  id TEXT PRIMARY KEY,
  journal_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  emoji TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(journal_id, user_id, emoji),
  FOREIGN KEY(journal_id) REFERENCES journal_entries(id)
);

CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  journal_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY(journal_id) REFERENCES journal_entries(id),
  FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS goals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  target_books INTEGER NOT NULL,
  UNIQUE(user_id, year),
  FOREIGN KEY(user_id) REFERENCES users(id)
);

-- Comentários embaixo de uma carta/resenha (diferente dos comentários do diário, que ficam
-- em "comments" e são presos a uma anotação — esses aqui são presos ao livro/leitura da pessoa).
CREATE TABLE IF NOT EXISTS review_comments (
  id TEXT PRIMARY KEY,
  user_book_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY(user_book_id) REFERENCES user_books(id),
  FOREIGN KEY(user_id) REFERENCES users(id)
);

-- Dias em que cada uma leu (atualizou página, escreveu no diário ou terminou um livro) —
-- usado pra sequência de leitura. Uma linha por pessoa por dia.
CREATE TABLE IF NOT EXISTS reading_days (
  user_id TEXT NOT NULL,
  day TEXT NOT NULL,
  PRIMARY KEY (user_id, day)
);

-- Indicações de livro de uma pra outra, com bilhetinho opcional.
-- status: 'pending' (esperando resposta), 'added' (foi pra estante), 'dismissed' (agora não).
CREATE TABLE IF NOT EXISTS recommendations (
  id TEXT PRIMARY KEY,
  from_user_id TEXT NOT NULL,
  to_user_id TEXT NOT NULL,
  book_id TEXT NOT NULL,
  note TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY(from_user_id) REFERENCES users(id),
  FOREIGN KEY(to_user_id) REFERENCES users(id),
  FOREIGN KEY(book_id) REFERENCES books(id)
);

-- Inscrições de notificação push (uma por navegador/celular em que a pessoa autorizou).
-- Uma mesma usuária pode ter mais de uma linha aqui (ex: celular + computador).
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id)
);
`;

async function ensureColumn(table, column, definition) {
  const existing = await db.all(`PRAGMA table_info(${table})`);
  const has = existing.some((c) => c.name === column);
  if (!has) {
    await client.execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export async function initDb() {
  await db.exec(SCHEMA);

  // Migração leve pra bancos que já existiam antes dessas colunas.
  await ensureColumn('user_books', 'review_public', 'INTEGER DEFAULT 1');
  await ensureColumn('user_books', 'review_page', 'INTEGER');
  await ensureColumn('user_books', 'review_quote', "TEXT DEFAULT ''");
  await ensureColumn('user_books', 'finish_date_precision', "TEXT DEFAULT 'day'");
  await ensureColumn('user_books', 'review_style', "TEXT DEFAULT ''");
  await ensureColumn('user_books', 'canva_url', "TEXT DEFAULT ''");
  await ensureColumn('users', 'last_seen_at', 'TEXT');

  await db.run('UPDATE users SET last_seen_at = ? WHERE last_seen_at IS NULL', [new Date().toISOString()]);

  // Livros importados em lote (histórico antigo) só tinham o ANO certo de término, não o dia —
  // por isso o import preenchia todo mundo com "15 de junho" só pra entrar nas contas de
  // "lido este ano". Isso fazia dezenas de livros diferentes mostrarem a mesma data exata,
  // o que parece um erro. Marcamos esses registros como precisão "year" pra mostrar só o ano
  // (ex: "~2026") em vez de uma data falsa — quem quiser, ainda pode editar a data exata
  // a qualquer momento pela página do livro.
  //
  // Usamos strftime (mês-dia) em vez de comparar a string exata, porque diferentes versões
  // dos scripts de importação ao longo do tempo podem ter gravado o horário de um jeito
  // ligeiramente diferente (com/sem milissegundos, etc.) — casar só "-06-15T12:00:00.000Z"
  // deixava passar batido alguns registros que também eram desse mesmo import.
  await db.run(
    "UPDATE user_books SET finish_date_precision = 'year' " +
    "WHERE finish_date IS NOT NULL AND strftime('%m-%d', finish_date) = '06-15' " +
    "AND (finish_date_precision IS NULL OR finish_date_precision = 'day')",
  );
}

export default db;

// server.js — servidor HTTP único (API + arquivos estáticos do client).
// Local: só precisa do Node.js 22+. Em produção: pode usar Turso (banco na nuvem) via variáveis de ambiente.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import db, { initDb, byIds, groupedBy, metrics } from './db.js';
import { hashPassword, verifyPassword, createSession, getUserFromToken, destroySession, publicUser } from './auth.js';
import { sendJson, readBody, getToken, newId, nowIso, redactReview } from './util.js';
import { computeStats, currentlyReading, getUserBooks, attachBooks } from './stats.js';
import { searchGoogleBooks, searchOpenLibrary } from './bookSources.js';
import { buildNotifications } from './notifications.js';
import { saveSubscription, removeSubscription, sendPushToUser, getVapidPublicKey, pushEnabled } from './push.js';
import { draftLetterWithAI, aiEnabled } from './ai.js';
import { buildWrapped } from './wrapped.js';
import { markReadingDay, backfillReadingDays, getStreaks } from './streak.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIR = path.join(__dirname, '..', 'client');
const PORT = process.env.PORT || 4173;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

// Arquivos do app (HTML/CSS/JS/ícones). Ficam guardados em memória já comprimidos, e o
// navegador recebe um "carimbo" (ETag) de cada um: na próxima vez ele só pergunta "mudou?" e,
// se não mudou, o servidor responde "não" sem mandar o arquivo de novo. Continua sem risco de
// versão antiga — qualquer arquivo novo tem carimbo novo e é baixado na hora.
const staticCache = new Map(); // caminho -> { mtimeMs, etag, raw, gz }
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.svg', '.webmanifest']);

function loadStatic(filePath) {
  let stat;
  try { stat = fs.statSync(filePath); } catch (e) { return null; }
  if (!stat.isFile()) return null;
  const cached = staticCache.get(filePath);
  if (cached && cached.mtimeMs === stat.mtimeMs) return cached;
  const raw = fs.readFileSync(filePath);
  const ext = path.extname(filePath);
  const entry = {
    mtimeMs: stat.mtimeMs,
    etag: `"${crypto.createHash('sha1').update(raw).digest('base64url')}"`,
    raw,
    gz: COMPRESSIBLE.has(ext) ? zlib.gzipSync(raw) : null,
    type: MIME[ext] || 'application/octet-stream',
  };
  staticCache.set(filePath, entry);
  return entry;
}

function serveStatic(req, res, pathname) {
  let filePath = pathname === '/' ? '/index.html' : pathname;
  filePath = path.join(CLIENT_DIR, filePath);
  if (!filePath.startsWith(CLIENT_DIR)) {
    res.writeHead(403); res.end(); return;
  }
  // SPA fallback -> index.html para rotas do app
  const entry = loadStatic(filePath) || loadStatic(path.join(CLIENT_DIR, 'index.html'));
  if (!entry) { res.writeHead(404); res.end('Not found'); return; }

  const headers = {
    'Content-Type': entry.type,
    // "no-cache" = pode guardar, mas sempre confere com o servidor antes de usar.
    'Cache-Control': 'no-cache',
    ETag: entry.etag,
    Vary: 'Accept-Encoding',
  };
  if (req.headers['if-none-match'] === entry.etag) {
    res.writeHead(304, headers); res.end(); return;
  }
  const wantsGzip = entry.gz && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  const body = wantsGzip ? entry.gz : entry.raw;
  if (wantsGzip) headers['Content-Encoding'] = 'gzip';
  headers['Content-Length'] = body.length;
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}

async function requireAuth(req, res) {
  const token = getToken(req);
  const user = await getUserFromToken(token);
  if (!user) {
    sendJson(res, 401, { error: 'não autenticado' });
    return null;
  }
  return user;
}

// Para rotas de leitura pública (perfil, estante) que também precisam saber
// "quem está olhando" pra decidir se mostra uma carta privada ou não.
async function optionalUser(req) {
  const token = getToken(req);
  return getUserFromToken(token);
}

async function ensureBook(input) {
  // input: { id? , title, author, cover_url, total_pages, synopsis, isbn, source_id }
  if (input.id) {
    const existing = await db.get('SELECT * FROM books WHERE id = ?', [input.id]);
    if (existing) return existing;
  }
  if (input.source_id) {
    const existing = await db.get('SELECT * FROM books WHERE source_id = ?', [input.source_id]);
    if (existing) return existing;
  }
  const id = newId('book');
  await db.run(
    `INSERT INTO books (id, title, author, cover_url, total_pages, synopsis, isbn, source_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, input.title || 'Sem título', input.author || '', input.cover_url || '', input.total_pages || 0,
      input.synopsis || '', input.isbn || '', input.source_id || '', nowIso()],
  );
  return db.get('SELECT * FROM books WHERE id = ?', [id]);
}

// Manda um push pra(s) outra(s) usuária(s) (não pra quem fez a ação) — mesma ideia de
// "focus" usada na central de notificações, pra abrir direto no trecho certo ao tocar.
async function notifyOthers(actingUser, { title, body, bookId, focus }) {
  try {
    const others = await db.all('SELECT id FROM users WHERE id != ?', [actingUser.id]);
    const url = bookId ? `/#/book/${bookId}${focus ? `?focus=${encodeURIComponent(focus)}` : ''}` : '/#/home';
    await Promise.all(others.map((o) => sendPushToUser(o.id, { title, body, url })));
  } catch (e) { console.error('erro ao notificar:', e.message || e); }
}

// Completa uma lista de anotações do diário com livro, reações e comentários — com poucas
// consultas no total (antes era uma consulta por anotação, por reação e por comentário).
async function enrichJournal(rows) {
  const ids = rows.map((r) => r.id);
  const [ubs, reactionsBy, commentsBy] = await Promise.all([
    byIds('user_books', rows.map((r) => r.user_book_id)),
    groupedBy('reactions', 'journal_id', ids),
    groupedBy('comments', 'journal_id', ids, 'created_at ASC, rowid ASC'),
  ]);
  const allComments = [...commentsBy.values()].flat();
  const [books, commenters] = await Promise.all([
    byIds('books', [...ubs.values()].map((ub) => ub.book_id)),
    byIds('users', allComments.map((c) => c.user_id)),
  ]);
  return rows.map((r) => {
    const ub = ubs.get(r.user_book_id);
    const book = ub ? books.get(ub.book_id) : null;
    const comments = (commentsBy.get(r.id) || []).map((c) => ({ ...c, user: publicUser(commenters.get(c.user_id)) }));
    return { ...r, book, reactions: reactionsBy.get(r.id) || [], comments, book_id: ub ? ub.book_id : null };
  });
}

// Cartas feitas no Canva podem ter sido salvas como arquivo inteiro (PDF/imagem) dentro do
// banco — às vezes vários MB. Nas listas (estante, Home) isso não aparece na tela, então não
// mandamos o arquivo: só avisamos que existe (has_canva). A página do livro busca a carta
// completa separadamente quando precisa mostrar.
function lightenUserBook(ub) {
  if (ub && typeof ub.canva_url === 'string' && ub.canva_url.startsWith('data:') && ub.canva_url.length > 2000) {
    return { ...ub, canva_url: '', has_canva: true };
  }
  return ub;
}

const server = http.createServer(async (req, res) => {
  res.acceptsGzip = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  const queriesAtStart = metrics.queries;
  if (process.env.BBB_DEBUG_QUERIES && req.url.startsWith('/api/')) {
    res.on('finish', () => console.log(`[consultas] ${req.method} ${req.url} -> ${metrics.queries - queriesAtStart}`));
  }
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const { pathname } = url;
    const method = req.method;

    // CORS (útil se abrir o client em outra origem durante o desenvolvimento)
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    if (method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

    if (!pathname.startsWith('/api/')) {
      return serveStatic(req, res, pathname);
    }

    // Usado só pra manter o servidor acordado (não toca no banco).
    if (pathname === '/api/health') return sendJson(res, 200, { ok: true });

    // ---------- AUTH ----------
    if (pathname === '/api/auth/register' && method === 'POST') {
      const body = await readBody(req);
      const { name, username, password, bio } = body;
      if (!name || !username || !password) return sendJson(res, 400, { error: 'nome, usuário e senha são obrigatórios' });
      const exists = await db.get('SELECT id FROM users WHERE username = ?', [username.toLowerCase()]);
      if (exists) return sendJson(res, 409, { error: 'esse @usuário já existe' });
      const { hash, salt } = hashPassword(password);
      const id = newId('user');
      const colors = ['#C9A9E9', '#F4B6C2', '#9AD1D4', '#F6D186', '#B8E0D2'];
      const avatar_color = colors[Math.floor(Math.random() * colors.length)];
      await db.run(
        `INSERT INTO users (id, name, username, bio, avatar_color, avatar_url, password_hash, password_salt, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, name, username.toLowerCase(), bio || '', avatar_color, '', hash, salt, nowIso()],
      );
      const token = await createSession(id);
      const user = await db.get('SELECT * FROM users WHERE id = ?', [id]);
      return sendJson(res, 201, { token, user: publicUser(user) });
    }

    if (pathname === '/api/auth/login' && method === 'POST') {
      const body = await readBody(req);
      const { username, password } = body;
      const user = await db.get('SELECT * FROM users WHERE username = ?', [(username || '').toLowerCase()]);
      if (!user || !verifyPassword(password || '', user.password_hash, user.password_salt)) {
        return sendJson(res, 401, { error: 'usuário ou senha inválidos' });
      }
      const token = await createSession(user.id);
      return sendJson(res, 200, { token, user: publicUser(user) });
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      const token = getToken(req);
      if (token) await destroySession(token);
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/auth/me' && method === 'GET') {
      const user = await requireAuth(req, res); if (!user) return;
      return sendJson(res, 200, { user: publicUser(user) });
    }

    // ---------- USERS ----------
    if (pathname === '/api/users' && method === 'GET') {
      const rows = await db.all('SELECT * FROM users ORDER BY created_at ASC');
      return sendJson(res, 200, { users: rows.map(publicUser) });
    }

    const userMatch = pathname.match(/^\/api\/users\/([^/]+)$/);
    if (userMatch && method === 'GET') {
      const username = decodeURIComponent(userMatch[1]);
      const user = await db.get('SELECT * FROM users WHERE username = ?', [username]);
      if (!user) return sendJson(res, 404, { error: 'usuária não encontrada' });
      const [viewer, stats, reading] = await Promise.all([
        optionalUser(req), computeStats(user.id), currentlyReading(user.id),
      ]);
      stats.best_book = lightenUserBook(redactReview(stats.best_book, viewer?.id));
      stats.worst_book = lightenUserBook(redactReview(stats.worst_book, viewer?.id));
      return sendJson(res, 200, { user: publicUser(user), stats, currently_reading: reading.map(lightenUserBook) });
    }

    if (pathname === '/api/users/me' && method === 'PATCH') {
      const user = await requireAuth(req, res); if (!user) return;
      const body = await readBody(req);
      const fields = ['name', 'bio', 'avatar_color', 'avatar_url', 'username'];
      const updates = [];
      const values = [];
      for (const f of fields) {
        if (body[f] !== undefined) {
          updates.push(`${f} = ?`);
          values.push(f === 'username' ? String(body[f]).toLowerCase() : body[f]);
        }
      }
      if (updates.length) {
        values.push(user.id);
        await db.run(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`, values);
      }
      const updated = await db.get('SELECT * FROM users WHERE id = ?', [user.id]);
      return sendJson(res, 200, { user: publicUser(updated) });
    }

    if (pathname === '/api/users/me/password' && method === 'PATCH') {
      const user = await requireAuth(req, res); if (!user) return;
      const body = await readBody(req);
      if (!body.password) return sendJson(res, 400, { error: 'senha obrigatória' });
      const { hash, salt } = hashPassword(body.password);
      await db.run('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?', [hash, salt, user.id]);
      return sendJson(res, 200, { ok: true });
    }

    // ---------- BOOKS ----------
    if (pathname === '/api/books/search' && method === 'GET') {
      const q = url.searchParams.get('q');
      if (!q) return sendJson(res, 400, { error: 'informe q=' });

      // 1ª tentativa: Google Books. 2ª tentativa: Open Library. Cada uma com timeout curto
      // pra não deixar a busca travada caso a rede (ex: proxy corporativo) bloqueie um dos dois.
      try {
        const results = await searchGoogleBooks(q);
        if (results.length) return sendJson(res, 200, { results, source: 'google_books' });
        throw new Error('google books sem resultados');
      } catch (e1) {
        try {
          const results = await searchOpenLibrary(q);
          if (results.length) return sendJson(res, 200, { results, source: 'open_library' });
          throw new Error('open library sem resultados');
        } catch (e2) {
          const like = `%${q}%`;
          const local = await db.all('SELECT * FROM books WHERE title LIKE ? OR author LIKE ? LIMIT 20', [like, like]);
          return sendJson(res, 200, {
            results: local,
            source: 'local',
            warning: local.length
              ? 'busca externa indisponível agora — mostrando só livros já cadastrados. Se a rede do seu Wi-Fi/trabalho bloquear APIs externas, cadastre manualmente e cole a capa você mesma.'
              : 'busca externa indisponível agora. Cadastre manualmente abaixo (dá pra colar o link de uma capa também).',
          });
        }
      }
    }

    if (pathname === '/api/books' && method === 'POST') {
      const user = await requireAuth(req, res); if (!user) return;
      const body = await readBody(req);
      const book = await ensureBook(body);
      return sendJson(res, 201, { book });
    }

    const bookMatch = pathname.match(/^\/api\/books\/([^/]+)$/);
    if (bookMatch && method === 'GET') {
      const book = await db.get('SELECT * FROM books WHERE id = ?', [bookMatch[1]]);
      if (!book) return sendJson(res, 404, { error: 'livro não encontrado' });
      return sendJson(res, 200, { book });
    }

    if (bookMatch && method === 'PATCH') {
      // Dados do livro (capa, páginas, autor, sinopse) são compartilhados entre as duas —
      // qualquer uma pode completar/corrigir, não é dado pessoal.
      const user = await requireAuth(req, res); if (!user) return;
      const book = await db.get('SELECT * FROM books WHERE id = ?', [bookMatch[1]]);
      if (!book) return sendJson(res, 404, { error: 'livro não encontrado' });
      const body = await readBody(req);
      const fields = ['title', 'cover_url', 'total_pages', 'author', 'synopsis', 'isbn'];
      const updates = []; const values = [];
      for (const f of fields) if (body[f] !== undefined) { updates.push(`${f} = ?`); values.push(body[f]); }
      if (updates.length) {
        values.push(book.id);
        await db.run(`UPDATE books SET ${updates.join(', ')} WHERE id = ?`, values);
      }
      return sendJson(res, 200, { book: await db.get('SELECT * FROM books WHERE id = ?', [book.id]) });
    }

    // ---------- USER BOOKS (estante) ----------
    if (pathname === '/api/user-books' && method === 'GET') {
      const userId = url.searchParams.get('user_id');
      const status = url.searchParams.get('status');
      if (!userId) return sendJson(res, 400, { error: 'informe user_id' });
      const [viewer, list] = await Promise.all([optionalUser(req), getUserBooks(userId, status)]);
      const rows = list.map((ub) => lightenUserBook(redactReview(ub, viewer?.id)));
      return sendJson(res, 200, { user_books: rows });
    }

    const ubMatch = pathname.match(/^\/api\/user-books\/([^/]+)$/);
    if (ubMatch && method === 'GET') {
      const row = await db.get('SELECT * FROM user_books WHERE id = ?', [ubMatch[1]]);
      if (!row) return sendJson(res, 404, { error: 'não encontrado' });
      const book = await db.get('SELECT * FROM books WHERE id = ?', [row.book_id]);
      const viewer = await optionalUser(req);
      return sendJson(res, 200, { user_book: redactReview({ ...row, book }, viewer?.id) });
    }

    if (pathname === '/api/user-books' && method === 'POST') {
      const user = await requireAuth(req, res); if (!user) return;
      const body = await readBody(req);
      const book = await ensureBook(body.book || {});
      const existing = await db.get('SELECT * FROM user_books WHERE user_id = ? AND book_id = ?', [user.id, book.id]);
      if (existing) return sendJson(res, 409, { error: 'esse livro já está na sua estante', user_book: existing });
      const id = newId('ub');
      const status = body.status || 'quero_ler';
      const now = nowIso();
      await db.run(
        `INSERT INTO user_books
        (id, user_id, book_id, status, current_page, start_date, finish_date, goal_date, rating, review_text, favorite, personal_comment, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, user.id, book.id, status, body.current_page || 0,
          body.start_date || (status === 'lendo' ? now : null), body.finish_date || null, body.goal_date || null,
          null, '', 0, '', now, now],
      );
      const row = await db.get('SELECT * FROM user_books WHERE id = ?', [id]);
      return sendJson(res, 201, { user_book: { ...row, book } });
    }

    if (ubMatch && method === 'PATCH') {
      const user = await requireAuth(req, res); if (!user) return;
      const row = await db.get('SELECT * FROM user_books WHERE id = ?', [ubMatch[1]]);
      if (!row) return sendJson(res, 404, { error: 'não encontrado' });
      if (row.user_id !== user.id) return sendJson(res, 403, { error: 'não é sua estante' });
      // limite maior aqui porque "canva_url" pode guardar uma imagem/PDF da carta em base64.
      const body = await readBody(req, 20 * 1024 * 1024);
      const fields = ['status', 'current_page', 'start_date', 'finish_date', 'finish_date_precision', 'goal_date', 'rating', 'review_text', 'favorite', 'personal_comment', 'review_public', 'review_page', 'review_quote', 'review_style', 'canva_url'];
      const updates = [];
      const values = [];
      for (const f of fields) {
        if (body[f] !== undefined) { updates.push(`${f} = ?`); values.push(body[f]); }
      }
      // status transitions: define datas automaticamente
      if (body.status === 'lendo' && !row.start_date && body.start_date === undefined) {
        updates.push('start_date = ?'); values.push(nowIso());
      }
      if (body.status === 'lido' && body.finish_date === undefined) {
        updates.push('finish_date = ?'); values.push(nowIso());
        if (body.finish_date_precision === undefined) { updates.push('finish_date_precision = ?'); values.push('day'); }
      }
      // Sempre que uma data de término de verdade é informada (pela usuária, editando manualmente),
      // ela vale mais que qualquer estimativa de "só o ano" que possa ter vindo de uma importação antiga.
      if (body.finish_date !== undefined && body.finish_date_precision === undefined) {
        updates.push('finish_date_precision = ?'); values.push('day');
      }
      updates.push('updated_at = ?'); values.push(nowIso());
      values.push(row.id);
      await db.run(`UPDATE user_books SET ${updates.join(', ')} WHERE id = ?`, values);
      const updated = await db.get('SELECT * FROM user_books WHERE id = ?', [row.id]);
      // conta pro dia de leitura (sequência): mudou a página ou terminou o livro
      const pageMoved = body.current_page !== undefined && Number(body.current_page) !== Number(row.current_page);
      if (pageMoved || (body.status === 'lido' && row.status !== 'lido')) await markReadingDay(user.id);
      // se a carta foi apagada de vez (nem texto nem link do Canva sobraram), os comentários
      // dela também não fazem mais sentido — sem isso, ficariam "pendurados" sem carta pra pertencer.
      if (!updated.review_text && !updated.canva_url) {
        await db.run('DELETE FROM review_comments WHERE user_book_id = ?', [row.id]);
      }
      const book = await db.get('SELECT * FROM books WHERE id = ?', [updated.book_id]);

      // Notifica a amiga só da coisa mais relevante que mudou nessa chamada (nunca mais de
      // uma por PATCH) — carta nova > terminou o livro > progresso, nessa ordem de prioridade.
      const title = book?.title || 'um livro';
      const gotNewLetter = (body.review_text && !row.review_text) || (body.canva_url && !row.canva_url);
      if (gotNewLetter) {
        notifyOthers(user, { title: `${user.name} escreveu uma carta 💌`, body: `Sobre "${title}"`, bookId: updated.book_id, focus: 'review' });
      } else if (body.status === 'lido' && row.status !== 'lido') {
        notifyOthers(user, { title: `${user.name} terminou um livro ✅`, body: `"${title}"`, bookId: updated.book_id });
      } else if (body.current_page !== undefined && body.current_page !== row.current_page && updated.status === 'lendo') {
        notifyOthers(user, { title: `${user.name} está lendo 📖`, body: `"${title}" — página ${updated.current_page}`, bookId: updated.book_id });
      }

      return sendJson(res, 200, { user_book: { ...updated, book } });
    }

    if (ubMatch && method === 'DELETE') {
      const user = await requireAuth(req, res); if (!user) return;
      const row = await db.get('SELECT * FROM user_books WHERE id = ?', [ubMatch[1]]);
      if (!row) return sendJson(res, 404, { error: 'não encontrado' });
      if (row.user_id !== user.id) return sendJson(res, 403, { error: 'não é sua estante' });
      await db.run('DELETE FROM journal_entries WHERE user_book_id = ?', [row.id]);
      await db.run('DELETE FROM review_comments WHERE user_book_id = ?', [row.id]);
      await db.run('DELETE FROM user_books WHERE id = ?', [row.id]);
      return sendJson(res, 200, { ok: true });
    }

    // ---------- JOURNAL (diário) ----------
    if (pathname === '/api/journal' && method === 'GET') {
      const userBookId = url.searchParams.get('user_book_id');
      const userId = url.searchParams.get('user_id');
      const limit = Number(url.searchParams.get('limit') || 50);
      let rows;
      if (userBookId) {
        rows = await db.all('SELECT * FROM journal_entries WHERE user_book_id = ? ORDER BY created_at DESC', [userBookId]);
      } else if (userId) {
        rows = await db.all('SELECT * FROM journal_entries WHERE user_id = ? ORDER BY created_at DESC LIMIT ?', [userId, limit]);
      } else {
        rows = await db.all('SELECT * FROM journal_entries ORDER BY created_at DESC LIMIT ?', [limit]);
      }
      const enriched = await enrichJournal(rows);
      return sendJson(res, 200, { entries: enriched });
    }

    if (pathname === '/api/journal' && method === 'POST') {
      const user = await requireAuth(req, res); if (!user) return;
      const body = await readBody(req);
      if (!body.user_book_id || !body.text) return sendJson(res, 400, { error: 'user_book_id e text são obrigatórios' });
      const ub = await db.get('SELECT * FROM user_books WHERE id = ?', [body.user_book_id]);
      if (!ub || ub.user_id !== user.id) return sendJson(res, 403, { error: 'não autorizada' });
      const id = newId('journal');
      await db.run(
        `INSERT INTO journal_entries (id, user_book_id, user_id, text, emoji, page, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [id, body.user_book_id, user.id, body.text, body.emoji || '', body.page ?? ub.current_page, nowIso()],
      );
      const row = await db.get('SELECT * FROM journal_entries WHERE id = ?', [id]);
      await markReadingDay(user.id);
      const jBook = await db.get('SELECT * FROM books WHERE id = ?', [ub.book_id]);
      notifyOthers(user, {
        title: `${user.name} escreveu no diário 💭`,
        body: `Sobre "${jBook?.title || 'um livro'}": ${body.text.slice(0, 90)}`,
        bookId: ub.book_id,
        focus: `journal_${id}`,
      });
      return sendJson(res, 201, { entry: row });
    }

    const journalMatch = pathname.match(/^\/api\/journal\/([^/]+)$/);
    if (journalMatch && method === 'PATCH') {
      const user = await requireAuth(req, res); if (!user) return;
      const row = await db.get('SELECT * FROM journal_entries WHERE id = ?', [journalMatch[1]]);
      if (!row) return sendJson(res, 404, { error: 'não encontrado' });
      if (row.user_id !== user.id) return sendJson(res, 403, { error: 'não autorizada' });
      const body = await readBody(req);
      const fields = ['text', 'emoji', 'page'];
      const updates = []; const values = [];
      for (const f of fields) if (body[f] !== undefined) { updates.push(`${f} = ?`); values.push(body[f]); }
      if (updates.length) {
        values.push(row.id);
        await db.run(`UPDATE journal_entries SET ${updates.join(', ')} WHERE id = ?`, values);
      }
      return sendJson(res, 200, { entry: await db.get('SELECT * FROM journal_entries WHERE id = ?', [row.id]) });
    }

    if (journalMatch && method === 'DELETE') {
      const user = await requireAuth(req, res); if (!user) return;
      const row = await db.get('SELECT * FROM journal_entries WHERE id = ?', [journalMatch[1]]);
      if (!row) return sendJson(res, 404, { error: 'não encontrado' });
      if (row.user_id !== user.id) return sendJson(res, 403, { error: 'não autorizada' });
      await db.run('DELETE FROM reactions WHERE journal_id = ?', [row.id]);
      await db.run('DELETE FROM comments WHERE journal_id = ?', [row.id]);
      await db.run('DELETE FROM journal_entries WHERE id = ?', [row.id]);
      return sendJson(res, 200, { ok: true });
    }

    // ---------- COMENTÁRIOS (nas atualizações do diário) ----------
    if (pathname === '/api/comments' && method === 'POST') {
      const user = await requireAuth(req, res); if (!user) return;
      const body = await readBody(req);
      if (!body.journal_id || !body.text || !body.text.trim()) return sendJson(res, 400, { error: 'journal_id e text são obrigatórios' });
      const journal = await db.get('SELECT * FROM journal_entries WHERE id = ?', [body.journal_id]);
      if (!journal) return sendJson(res, 404, { error: 'atualização não encontrada' });
      const id = newId('cmt');
      await db.run('INSERT INTO comments (id, journal_id, user_id, text, created_at) VALUES (?, ?, ?, ?, ?)', [id, body.journal_id, user.id, body.text.trim(), nowIso()]);
      const row = await db.get('SELECT * FROM comments WHERE id = ?', [id]);
      const cUb = await db.get('SELECT * FROM user_books WHERE id = ?', [journal.user_book_id]);
      const cBook = cUb ? await db.get('SELECT * FROM books WHERE id = ?', [cUb.book_id]) : null;
      notifyOthers(user, {
        title: `${user.name} comentou 💬`,
        body: `Em uma atualização sobre "${cBook?.title || 'um livro'}": ${body.text.trim().slice(0, 90)}`,
        bookId: cUb?.book_id,
        focus: `journal_${journal.id}`,
      });
      return sendJson(res, 201, { comment: { ...row, user: publicUser(user) } });
    }

    const commentMatch = pathname.match(/^\/api\/comments\/([^/]+)$/);
    if (commentMatch && method === 'PATCH') {
      const user = await requireAuth(req, res); if (!user) return;
      const row = await db.get('SELECT * FROM comments WHERE id = ?', [commentMatch[1]]);
      if (!row) return sendJson(res, 404, { error: 'não encontrado' });
      if (row.user_id !== user.id) return sendJson(res, 403, { error: 'não é seu comentário' });
      const body = await readBody(req);
      if (!body.text || !body.text.trim()) return sendJson(res, 400, { error: 'texto obrigatório' });
      await db.run('UPDATE comments SET text = ? WHERE id = ?', [body.text.trim(), row.id]);
      const updated = await db.get('SELECT * FROM comments WHERE id = ?', [row.id]);
      return sendJson(res, 200, { comment: { ...updated, user: publicUser(user) } });
    }

    if (commentMatch && method === 'DELETE') {
      const user = await requireAuth(req, res); if (!user) return;
      const row = await db.get('SELECT * FROM comments WHERE id = ?', [commentMatch[1]]);
      if (!row) return sendJson(res, 404, { error: 'não encontrado' });
      if (row.user_id !== user.id) return sendJson(res, 403, { error: 'não é seu comentário' });
      await db.run('DELETE FROM comments WHERE id = ?', [row.id]);
      return sendJson(res, 200, { ok: true });
    }

    // ---------- COMENTÁRIOS NAS CARTAS/RESENHAS (embaixo da carta, tipo um post) ----------
    if (pathname === '/api/review-comments' && method === 'GET') {
      const userBookId = url.searchParams.get('user_book_id');
      if (!userBookId) return sendJson(res, 400, { error: 'informe user_book_id' });
      const rows = await db.all('SELECT * FROM review_comments WHERE user_book_id = ? ORDER BY created_at ASC', [userBookId]);
      const commenters = await byIds('users', rows.map((c) => c.user_id));
      const comments = rows.map((c) => ({ ...c, user: publicUser(commenters.get(c.user_id)) }));
      return sendJson(res, 200, { comments });
    }

    if (pathname === '/api/review-comments' && method === 'POST') {
      const user = await requireAuth(req, res); if (!user) return;
      const body = await readBody(req);
      if (!body.user_book_id || !body.text || !body.text.trim()) return sendJson(res, 400, { error: 'user_book_id e text são obrigatórios' });
      const ub = await db.get('SELECT * FROM user_books WHERE id = ?', [body.user_book_id]);
      if (!ub) return sendJson(res, 404, { error: 'não encontrado' });
      const id = newId('rcmt');
      await db.run('INSERT INTO review_comments (id, user_book_id, user_id, text, created_at) VALUES (?, ?, ?, ?, ?)', [id, body.user_book_id, user.id, body.text.trim(), nowIso()]);
      const row = await db.get('SELECT * FROM review_comments WHERE id = ?', [id]);
      const rcBook = await db.get('SELECT * FROM books WHERE id = ?', [ub.book_id]);
      notifyOthers(user, {
        title: `${user.name} comentou na carta 💌`,
        body: `Sobre "${rcBook?.title || 'um livro'}": ${body.text.trim().slice(0, 90)}`,
        bookId: ub.book_id,
        focus: 'review',
      });
      return sendJson(res, 201, { comment: { ...row, user: publicUser(user) } });
    }

    const reviewCommentMatch = pathname.match(/^\/api\/review-comments\/([^/]+)$/);
    if (reviewCommentMatch && method === 'PATCH') {
      const user = await requireAuth(req, res); if (!user) return;
      const row = await db.get('SELECT * FROM review_comments WHERE id = ?', [reviewCommentMatch[1]]);
      if (!row) return sendJson(res, 404, { error: 'não encontrado' });
      if (row.user_id !== user.id) return sendJson(res, 403, { error: 'não é seu comentário' });
      const body = await readBody(req);
      if (!body.text || !body.text.trim()) return sendJson(res, 400, { error: 'texto obrigatório' });
      await db.run('UPDATE review_comments SET text = ? WHERE id = ?', [body.text.trim(), row.id]);
      const updated = await db.get('SELECT * FROM review_comments WHERE id = ?', [row.id]);
      return sendJson(res, 200, { comment: { ...updated, user: publicUser(user) } });
    }

    if (reviewCommentMatch && method === 'DELETE') {
      const user = await requireAuth(req, res); if (!user) return;
      const row = await db.get('SELECT * FROM review_comments WHERE id = ?', [reviewCommentMatch[1]]);
      if (!row) return sendJson(res, 404, { error: 'não encontrado' });
      if (row.user_id !== user.id) return sendJson(res, 403, { error: 'não é seu comentário' });
      await db.run('DELETE FROM review_comments WHERE id = ?', [row.id]);
      return sendJson(res, 200, { ok: true });
    }

    // ---------- IA (ajuda a escrever a carta a partir de um áudio ou texto solto) ----------
    if (pathname === '/api/ai/status' && method === 'GET') {
      return sendJson(res, 200, { enabled: aiEnabled });
    }

    if (pathname === '/api/ai/draft-letter' && method === 'POST') {
      const user = await requireAuth(req, res); if (!user) return;
      if (!aiEnabled) return sendJson(res, 400, { error: 'IA não configurada — peça pra Isabelle definir GEMINI_API_KEY no Render.' });
      // áudio em base64 pode ser um pouco pesado — permite um corpo maior só nessa rota.
      const body = await readBody(req, 20 * 1024 * 1024);
      const book = body.book_id ? await db.get('SELECT * FROM books WHERE id = ?', [body.book_id]) : null;
      const friend = await db.get('SELECT * FROM users WHERE id != ?', [user.id]);
      try {
        const text = await draftLetterWithAI(
          {
            bookTitle: book?.title,
            bookAuthor: book?.author,
            recipientName: friend?.name,
            authorName: user.name,
          },
          body.audio_base64 ? { audioBase64: body.audio_base64, format: body.format } : { text: body.text },
        );
        return sendJson(res, 200, { text });
      } catch (e) {
        return sendJson(res, 502, { error: e.message || 'erro ao falar com a IA' });
      }
    }

    // ---------- REACTIONS ----------
    if (pathname === '/api/reactions' && method === 'POST') {
      const user = await requireAuth(req, res); if (!user) return;
      const body = await readBody(req);
      if (!body.journal_id || !body.emoji) return sendJson(res, 400, { error: 'journal_id e emoji obrigatórios' });
      const existing = await db.get('SELECT * FROM reactions WHERE journal_id = ? AND user_id = ? AND emoji = ?', [body.journal_id, user.id, body.emoji]);
      if (existing) {
        await db.run('DELETE FROM reactions WHERE id = ?', [existing.id]);
        return sendJson(res, 200, { removed: true });
      }
      const id = newId('rx');
      await db.run('INSERT INTO reactions (id, journal_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?, ?)', [id, body.journal_id, user.id, body.emoji, nowIso()]);
      return sendJson(res, 201, { reaction: await db.get('SELECT * FROM reactions WHERE id = ?', [id]) });
    }

    // ---------- GOALS ----------
    if (pathname === '/api/goals' && method === 'GET') {
      const userId = url.searchParams.get('user_id');
      const year = Number(url.searchParams.get('year') || new Date().getFullYear());
      const row = await db.get('SELECT * FROM goals WHERE user_id = ? AND year = ?', [userId, year]);
      return sendJson(res, 200, { goal: row || null });
    }

    if (pathname === '/api/goals' && method === 'POST') {
      const user = await requireAuth(req, res); if (!user) return;
      const body = await readBody(req);
      const year = body.year || new Date().getFullYear();
      const existing = await db.get('SELECT * FROM goals WHERE user_id = ? AND year = ?', [user.id, year]);
      if (existing) {
        await db.run('UPDATE goals SET target_books = ? WHERE id = ?', [body.target_books, existing.id]);
      } else {
        await db.run('INSERT INTO goals (id, user_id, year, target_books) VALUES (?, ?, ?, ?)', [newId('goal'), user.id, year, body.target_books]);
      }
      const row = await db.get('SELECT * FROM goals WHERE user_id = ? AND year = ?', [user.id, year]);
      return sendJson(res, 200, { goal: row });
    }

    // ---------- STATS ----------
    const statsMatch = pathname.match(/^\/api\/stats\/([^/]+)$/);
    if (statsMatch && method === 'GET') {
      const [viewer, stats] = await Promise.all([optionalUser(req), computeStats(statsMatch[1])]);
      stats.best_book = lightenUserBook(redactReview(stats.best_book, viewer?.id));
      stats.worst_book = lightenUserBook(redactReview(stats.worst_book, viewer?.id));
      return sendJson(res, 200, { stats });
    }

    // ---------- SEQUÊNCIA DE LEITURA ----------
    if (pathname === '/api/streaks' && method === 'GET') {
      return sendJson(res, 200, { streaks: await getStreaks() });
    }

    // ---------- INDICAÇÕES DE LIVRO (uma pra outra) ----------
    if (pathname === '/api/recommendations' && method === 'GET') {
      const user = await requireAuth(req, res); if (!user) return;
      const [received, sent] = await Promise.all([
        db.all('SELECT * FROM recommendations WHERE to_user_id = ? ORDER BY created_at DESC LIMIT 30', [user.id]),
        db.all('SELECT * FROM recommendations WHERE from_user_id = ? ORDER BY created_at DESC LIMIT 30', [user.id]),
      ]);
      const all = [...received, ...sent];
      const [books, users] = await Promise.all([
        byIds('books', all.map((r) => r.book_id)),
        byIds('users', all.flatMap((r) => [r.from_user_id, r.to_user_id])),
      ]);
      const full = (r) => ({ ...r, book: books.get(r.book_id), from: publicUser(users.get(r.from_user_id)), to: publicUser(users.get(r.to_user_id)) });
      return sendJson(res, 200, { received: received.map(full), sent: sent.map(full) });
    }

    if (pathname === '/api/recommendations' && method === 'POST') {
      const user = await requireAuth(req, res); if (!user) return;
      const body = await readBody(req);
      if (!body.book_id) return sendJson(res, 400, { error: 'informe o livro' });
      const book = await db.get('SELECT * FROM books WHERE id = ?', [body.book_id]);
      if (!book) return sendJson(res, 404, { error: 'livro não encontrado' });
      const others = await db.all('SELECT * FROM users WHERE id != ?', [user.id]);
      const to = body.to_user_id ? others.find((o) => o.id === body.to_user_id) : (others.length === 1 ? others[0] : null);
      if (!to) return sendJson(res, 400, { error: 'pra quem é a indicação?' });
      const dup = await db.get(
        "SELECT id FROM recommendations WHERE from_user_id = ? AND to_user_id = ? AND book_id = ? AND status = 'pending'",
        [user.id, to.id, book.id],
      );
      if (dup) return sendJson(res, 409, { error: `Você já indicou esse livro pra ${to.name} 💌` });
      const id = newId('rec');
      const now = nowIso();
      const note = String(body.note || '').trim().slice(0, 500);
      await db.run(
        'INSERT INTO recommendations (id, from_user_id, to_user_id, book_id, note, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [id, user.id, to.id, book.id, note, 'pending', now, now],
      );
      sendPushToUser(to.id, {
        title: `${user.name} te indicou um livro 💌`,
        body: `"${book.title}"${note ? ` — ${note.slice(0, 90)}` : ''}`,
        url: '/#/home',
      }).catch((e) => console.error('erro ao notificar indicação:', e.message || e));
      return sendJson(res, 201, { recommendation: await db.get('SELECT * FROM recommendations WHERE id = ?', [id]) });
    }

    const recMatch = pathname.match(/^\/api\/recommendations\/([^/]+)$/);
    if (recMatch && method === 'PATCH') {
      const user = await requireAuth(req, res); if (!user) return;
      const rec = await db.get('SELECT * FROM recommendations WHERE id = ?', [recMatch[1]]);
      if (!rec) return sendJson(res, 404, { error: 'indicação não encontrada' });
      if (rec.to_user_id !== user.id) return sendJson(res, 403, { error: 'essa indicação não é pra você' });
      const body = await readBody(req);
      if (!['added', 'dismissed'].includes(body.status)) return sendJson(res, 400, { error: 'status inválido' });
      let userBook = null;
      if (body.status === 'added') {
        userBook = await db.get('SELECT * FROM user_books WHERE user_id = ? AND book_id = ?', [user.id, rec.book_id]);
        if (!userBook) {
          const ubId = newId('ub');
          const now = nowIso();
          await db.run(
            `INSERT INTO user_books (id, user_id, book_id, status, current_page, start_date, finish_date, goal_date, rating, review_text, favorite, personal_comment, created_at, updated_at)
            VALUES (?, ?, ?, 'quero_ler', 0, NULL, NULL, NULL, NULL, '', 0, '', ?, ?)`,
            [ubId, user.id, rec.book_id, now, now],
          );
          userBook = await db.get('SELECT * FROM user_books WHERE id = ?', [ubId]);
        }
        const book = await db.get('SELECT title FROM books WHERE id = ?', [rec.book_id]);
        sendPushToUser(rec.from_user_id, {
          title: `${user.name} gostou da sua indicação 📚`,
          body: `"${book?.title || 'O livro'}" foi pra estante dela`,
          url: `/#/book/${rec.book_id}`,
        }).catch((e) => console.error('erro ao notificar indicação:', e.message || e));
      }
      await db.run('UPDATE recommendations SET status = ?, updated_at = ? WHERE id = ?', [body.status, nowIso(), rec.id]);
      return sendJson(res, 200, { recommendation: await db.get('SELECT * FROM recommendations WHERE id = ?', [rec.id]), user_book: userBook });
    }

    // ---------- RETROSPECTIVA DO ANO ----------
    if (pathname === '/api/wrapped' && method === 'GET') {
      const user = await requireAuth(req, res); if (!user) return;
      const year = Number(url.searchParams.get('year')) || new Date().getFullYear();
      return sendJson(res, 200, await buildWrapped(year, user.id));
    }

    // ---------- FEED (home) ----------
    if (pathname === '/api/feed' && method === 'GET') {
      // Tudo que não depende de outra coisa sai ao mesmo tempo, pra Home abrir rápido.
      const [viewer, users, recentJournalRows, finishedRows] = await Promise.all([
        optionalUser(req),
        db.all('SELECT * FROM users ORDER BY created_at ASC'),
        db.all('SELECT * FROM journal_entries ORDER BY created_at DESC LIMIT 15'),
        db.all("SELECT * FROM user_books WHERE status = 'lido' ORDER BY finish_date DESC LIMIT 20"),
      ]);
      const readingRows = await db.all("SELECT * FROM user_books WHERE status = 'lendo' ORDER BY updated_at DESC");
      // "Últimos livros finalizados" mostra prioritariamente os da amiga — ver o que
      // você mesma já sabe que leu é menos interessante do que ver a novidade dela.
      let recentlyFinishedRows = finishedRows;
      if (viewer) {
        const friendRows = recentlyFinishedRows.filter((r) => r.user_id !== viewer.id);
        recentlyFinishedRows = (friendRows.length ? friendRows : recentlyFinishedRows).slice(0, 10);
      } else {
        recentlyFinishedRows = recentlyFinishedRows.slice(0, 10);
      }
      const [readingWithBooks, journalEnriched, finishedWithBooks] = await Promise.all([
        attachBooks(readingRows),
        // Os comentários também precisam vir aqui — sem isso, um comentário existente só
        // aparecia dentro da página do livro, nunca na Home.
        enrichJournal(recentJournalRows),
        attachBooks(recentlyFinishedRows),
      ]);
      const userById = new Map(users.map((u) => [u.id, u]));
      const reading = users.map((u) => ({
        user: publicUser(u),
        books: readingWithBooks.filter((ub) => ub.user_id === u.id).map(lightenUserBook),
      }));
      const recentJournal = journalEnriched.map((e) => ({ ...e, user: publicUser(userById.get(e.user_id)) }));
      const recentlyFinished = finishedWithBooks.map((r) => lightenUserBook({ ...r, user: publicUser(userById.get(r.user_id)) }));
      return sendJson(res, 200, { reading, recent_journal: recentJournal, recently_finished: recentlyFinished });
    }

    // ---------- ATIVIDADE (indicador de "novidade" da amiga, sem push real) ----------
    if (pathname === '/api/users/me/seen' && method === 'POST') {
      const user = await requireAuth(req, res); if (!user) return;
      await db.run('UPDATE users SET last_seen_at = ? WHERE id = ?', [nowIso(), user.id]);
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/activity/unseen' && method === 'GET') {
      // Mantido por compatibilidade (é só um resumo leve pro sininho/toast da barra de
      // navegação, que fica consultando de tempos em tempos) — a lista completa e persistente
      // mora em /api/notifications.
      const user = await requireAuth(req, res); if (!user) return;
      const others = await db.all('SELECT * FROM users WHERE id != ?', [user.id]);
      let notifications = [];
      for (const other of others) {
        const { notifications: n } = await buildNotifications(user.id, other.id);
        notifications = notifications.concat(n);
      }
      notifications.sort((a, b) => new Date(b.at) - new Date(a.at));
      const unread = notifications.filter((n) => !n.read);
      return sendJson(res, 200, {
        hasNew: unread.length > 0,
        since: user.last_seen_at || user.created_at,
        latest: notifications[0] || null,
      });
    }

    // ---------- NOTIFICAÇÕES (lista cheia, pra tela de notificações) ----------
    if (pathname === '/api/notifications' && method === 'GET') {
      const user = await requireAuth(req, res); if (!user) return;
      const others = await db.all('SELECT * FROM users WHERE id != ?', [user.id]);
      let notifications = [];
      for (const other of others) {
        const { notifications: n } = await buildNotifications(user.id, other.id);
        notifications = notifications.concat(n);
      }
      notifications.sort((a, b) => new Date(b.at) - new Date(a.at));
      const unread_count = notifications.filter((n) => !n.read).length;
      return sendJson(res, 200, { notifications, unread_count });
    }

    // ---------- PUSH (notificação de verdade no celular/navegador) ----------
    if (pathname === '/api/push/vapid-public-key' && method === 'GET') {
      return sendJson(res, 200, { publicKey: getVapidPublicKey(), enabled: pushEnabled });
    }

    if (pathname === '/api/push/subscribe' && method === 'POST') {
      const user = await requireAuth(req, res); if (!user) return;
      const body = await readBody(req);
      if (!body.subscription) return sendJson(res, 400, { error: 'subscription obrigatória' });
      try {
        await saveSubscription(user.id, body.subscription);
        return sendJson(res, 201, { ok: true });
      } catch (e) {
        return sendJson(res, 400, { error: e.message || 'inscrição inválida' });
      }
    }

    if (pathname === '/api/push/unsubscribe' && method === 'POST') {
      const user = await requireAuth(req, res); if (!user) return;
      const body = await readBody(req);
      if (body.endpoint) await removeSubscription(body.endpoint);
      return sendJson(res, 200, { ok: true });
    }

    // ---------- TOGETHER (leitura em conjunto) ----------
    if (pathname === '/api/together' && method === 'GET') {
      const rows = await db.all("SELECT * FROM user_books WHERE status = 'lendo'");
      const byBook = {};
      for (const r of rows) {
        byBook[r.book_id] = byBook[r.book_id] || [];
        byBook[r.book_id].push(r);
      }
      const shared = Object.entries(byBook).filter(([, arr]) => arr.length > 1);
      const [books, users] = await Promise.all([
        byIds('books', shared.map(([bookId]) => bookId)),
        byIds('users', shared.flatMap(([, arr]) => arr.map((r) => r.user_id))),
      ]);
      const together = shared.map(([bookId, arr]) => ({
        book: books.get(bookId),
        readers: arr.map((r) => ({ user: publicUser(users.get(r.user_id)), user_book: lightenUserBook(r) })),
      }));
      return sendJson(res, 200, { together });
    }

    return sendJson(res, 404, { error: 'rota não encontrada' });
  } catch (e) {
    console.error(e);
    return sendJson(res, 500, { error: 'erro interno', details: String(e.message || e) });
  }
});

initDb()
  .then(() => backfillReadingDays().catch((e) => console.error('erro ao preencher sequência:', e.message || e)))
  .then(() => {
    server.listen(PORT, () => {
      console.log(`📚 Servidor rodando em http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Falha ao iniciar o banco de dados:', err);
    process.exit(1);
  });

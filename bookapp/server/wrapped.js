// wrapped.js — "Retrospectiva" do ano (tipo Spotify Wrapped, só que de leitura).
// Tudo é calculado na hora a partir do que já existe no banco (estante, diário, comentários,
// reações, metas) — não grava nada novo e não usa IA. Poucas consultas no total.
import db, { byIds } from './db.js';
import { publicUser } from './auth.js';
import { redactReview } from './util.js';

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

// As datas ficam salvas em UTC; a gente mora no fuso de Brasília. Sem esse ajuste, um livro
// terminado em 31/12 às 22h contaria como lido no ano seguinte.
function localDate(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() - 3 * 60 * 60 * 1000);
}
function inYear(iso, year) {
  const d = localDate(iso);
  return Boolean(d) && d.getUTCFullYear() === year;
}

function lightBook(book) {
  if (!book) return null;
  return { id: book.id, title: book.title, author: book.author, cover_url: book.cover_url, total_pages: book.total_pages };
}

function mostCommon(values) {
  const counts = new Map();
  for (const v of values) if (v) counts.set(v, (counts.get(v) || 0) + 1);
  let best = null; let bestN = 0;
  for (const [v, n] of counts) if (n > bestN) { best = v; bestN = n; }
  return best ? { value: best, count: bestN } : null;
}

async function wrappedForUser(user, year, viewerId) {
  const [ubRows, journalRows, commentRows, reviewCommentRows, reactionRows, goalRow] = await Promise.all([
    db.all('SELECT * FROM user_books WHERE user_id = ?', [user.id]),
    db.all('SELECT * FROM journal_entries WHERE user_id = ?', [user.id]),
    db.all('SELECT created_at FROM comments WHERE user_id = ?', [user.id]),
    db.all('SELECT created_at FROM review_comments WHERE user_id = ?', [user.id]),
    db.all('SELECT emoji, created_at FROM reactions WHERE user_id = ?', [user.id]),
    db.get('SELECT * FROM goals WHERE user_id = ? AND year = ?', [user.id, year]),
  ]);

  const finished = ubRows.filter((ub) => ub.status === 'lido' && inYear(ub.finish_date, year));
  const books = await byIds('books', finished.map((ub) => ub.book_id));
  // a contagem de cartas usa o dado real; o conteúdo (frase guardada) respeita carta privada
  const lettersCount = finished.filter((ub) => ub.review_text || ub.canva_url).length;
  const read = finished
    .map((ub) => ({ ...redactReview(ub, viewerId), book: books.get(ub.book_id) }))
    .sort((a, b) => new Date(b.finish_date) - new Date(a.finish_date));

  const pages = read.reduce((s, ub) => s + (Number(ub.book?.total_pages) || 0), 0);
  // nota 0 no histórico importado quer dizer "sem nota", então fica de fora das contas
  const rated = read.filter((ub) => ub.rating != null && Number(ub.rating) > 0);
  const avgRating = rated.length ? rated.reduce((s, ub) => s + Number(ub.rating), 0) / rated.length : null;

  // Livro do ano: maior nota; empate desempata pelo favoritado e depois pelo mais recente.
  const byLove = [...rated].sort((a, b) => (b.rating - a.rating) || ((b.favorite ? 1 : 0) - (a.favorite ? 1 : 0)));
  const top = byLove[0] || null;
  const lowest = rated.length > 1 ? [...rated].sort((a, b) => a.rating - b.rating)[0] : null;
  const withPages = read.filter((ub) => Number(ub.book?.total_pages) > 0);
  const longest = withPages.length ? withPages.reduce((a, b) => (Number(b.book.total_pages) > Number(a.book.total_pages) ? b : a)) : null;

  // Mês mais lido: só conta quem tem o dia certo (o histórico importado só sabe o ano).
  const monthCounts = new Array(12).fill(0);
  read.forEach((ub) => {
    if (ub.finish_date_precision === 'year') return;
    const d = localDate(ub.finish_date);
    if (d) monthCounts[d.getUTCMonth()] += 1;
  });
  const bestMonthN = Math.max(...monthCounts);
  const bestMonth = bestMonthN >= 2 ? { name: MONTHS[monthCounts.indexOf(bestMonthN)], count: bestMonthN } : null;

  const topAuthor = mostCommon(read.map((ub) => (ub.book?.author || '').trim()));

  const quoted = read.find((ub) => (ub.review_quote || '').trim());

  const journalYear = journalRows.filter((j) => inYear(j.created_at, year));
  const reactionsYear = reactionRows.filter((r) => inYear(r.created_at, year));
  const topEmoji = mostCommon([...journalYear.map((j) => j.emoji), ...reactionsYear.map((r) => r.emoji)]);
  const comments = commentRows.filter((c) => inYear(c.created_at, year)).length
    + reviewCommentRows.filter((c) => inYear(c.created_at, year)).length;

  const abandoned = ubRows.filter((ub) => ub.status === 'abandonei' && inYear(ub.updated_at, year)).length;

  // Até hoje (se for o ano corrente) ou o ano inteiro — pra dar "páginas por dia".
  const now = new Date();
  const start = Date.UTC(year, 0, 1);
  const end = now.getUTCFullYear() === year ? now.getTime() : Date.UTC(year + 1, 0, 1);
  const days = Math.max(1, Math.round((end - start) / 86400000));

  const pick = (ub) => (ub ? { book: lightBook(ub.book), rating: ub.rating, favorite: Boolean(ub.favorite), finish_date: ub.finish_date } : null);

  return {
    user: publicUser(user),
    books_read: read.length,
    pages,
    pages_per_day: Math.round((pages / days) * 10) / 10,
    avg_rating: avgRating,
    favorites: read.filter((ub) => ub.favorite).length,
    top_book: pick(top),
    lowest_book: lowest && top && lowest.rating < top.rating ? pick(lowest) : null,
    longest_book: pick(longest),
    best_month: bestMonth,
    top_author: topAuthor && topAuthor.count >= 2 ? { name: topAuthor.value, count: topAuthor.count } : null,
    letters: lettersCount,
    quote: quoted ? { text: quoted.review_quote.trim(), page: quoted.review_page, book: lightBook(quoted.book) } : null,
    journal_entries: journalYear.length,
    top_emoji: topEmoji,
    comments,
    reactions: reactionsYear.length,
    abandoned,
    goal: goalRow ? { target: goalRow.target_books, done: read.length } : null,
    covers: read.slice(0, 24).map((ub) => lightBook(ub.book)).filter(Boolean),
    book_ids: read.map((ub) => ub.book_id),
  };
}

export async function buildWrapped(year, viewerId) {
  const users = await db.all('SELECT * FROM users ORDER BY created_at ASC');
  const people = await Promise.all(users.map((u) => wrappedForUser(u, year, viewerId)));

  // Livros que as duas terminaram no mesmo ano.
  let shared = [];
  if (people.length >= 2) {
    const [a, b] = people;
    const inB = new Set(b.book_ids);
    const ids = a.book_ids.filter((id) => inB.has(id));
    const books = await byIds('books', ids);
    shared = ids.map((id) => lightBook(books.get(id))).filter(Boolean);
  }
  people.forEach((p) => { delete p.book_ids; });

  return {
    year,
    people,
    together: {
      books: people.reduce((s, p) => s + p.books_read, 0),
      pages: people.reduce((s, p) => s + p.pages, 0),
      comments: people.reduce((s, p) => s + p.comments, 0),
      shared,
    },
  };
}

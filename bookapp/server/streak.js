// streak.js — sequência de leitura (tipo Duolingo, só que sem pressão): conta quantos dias
// seguidos a pessoa leu. "Leu" = atualizou a página, escreveu no diário ou terminou um livro.
// Cada dia assim vira uma linha em reading_days (uma por pessoa por dia, sem repetir).
import db from './db.js';

// Dia no fuso de Brasília (as datas ficam salvas em UTC).
export function localDay(date = new Date()) {
  const d = new Date(new Date(date).getTime() - 3 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

function addDays(day, n) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export async function markReadingDay(userId, when = new Date()) {
  try {
    await db.run('INSERT OR IGNORE INTO reading_days (user_id, day) VALUES (?, ?)', [userId, localDay(when)]);
  } catch (e) { console.error('erro ao marcar dia de leitura:', e.message || e); }
}

// Preenche a sequência a partir do que já existia antes dessa função (diário, livros
// terminados, último progresso). Pode rodar quantas vezes for — nunca duplica nada.
export async function backfillReadingDays() {
  await db.run(`INSERT OR IGNORE INTO reading_days (user_id, day)
    SELECT user_id, date(created_at, '-3 hours') FROM journal_entries WHERE created_at IS NOT NULL`);
  await db.run(`INSERT OR IGNORE INTO reading_days (user_id, day)
    SELECT user_id, date(finish_date, '-3 hours') FROM user_books
    WHERE status = 'lido' AND finish_date IS NOT NULL AND (finish_date_precision IS NULL OR finish_date_precision = 'day')`);
  await db.run(`INSERT OR IGNORE INTO reading_days (user_id, day)
    SELECT user_id, date(updated_at, '-3 hours') FROM user_books
    WHERE status = 'lendo' AND current_page > 0 AND updated_at IS NOT NULL`);
}

function summarize(days, today) {
  const set = new Set(days);
  // a sequência continua viva se a pessoa leu hoje OU ontem (ainda dá tempo de ler hoje)
  let current = 0;
  let cursor = set.has(today) ? today : addDays(today, -1);
  while (set.has(cursor)) { current += 1; cursor = addDays(cursor, -1); }

  let best = 0; let run = 0; let prev = null;
  for (const day of [...set].sort()) {
    run = prev && addDays(prev, 1) === day ? run + 1 : 1;
    best = Math.max(best, run);
    prev = day;
  }
  const week = [];
  for (let i = 6; i >= 0; i -= 1) {
    const day = addDays(today, -i);
    week.push({ day, read: set.has(day) });
  }
  return { current, best, read_today: set.has(today), week };
}

export async function getStreaks() {
  const today = localDay();
  const since = addDays(today, -800);
  const [users, rows] = await Promise.all([
    db.all('SELECT id FROM users ORDER BY created_at ASC'),
    db.all('SELECT user_id, day FROM reading_days WHERE day >= ?', [since]),
  ]);
  return users.map((u) => ({
    user_id: u.id,
    ...summarize(rows.filter((r) => r.user_id === u.id).map((r) => r.day), today),
  }));
}

// wrapped.js — Retrospectiva do ano, em telinhas tipo "stories": toca na direita pra avançar,
// na esquerda pra voltar. Cada uma vê a sua e pode abrir a da amiga; no fim tem a tela das
// duas juntas. Cartas privadas não aparecem pra outra (o servidor já esconde o conteúdo).
import { api } from '../api.js';
import { escapeHtml, starsHtml } from '../components.js';
import { state } from '../state.js';
import { navigate, getRenderToken } from '../router.js';

// Em janeiro ainda faz sentido ver a retrospectiva do ano que acabou de terminar.
export function wrappedYear(date = new Date()) {
  return date.getMonth() === 0 ? date.getFullYear() - 1 : date.getFullYear();
}
// A retrospectiva fica em destaque na Home em dezembro e janeiro.
export function isWrappedSeason(date = new Date()) {
  return date.getMonth() === 11 || date.getMonth() === 0;
}

const THEMES = ['w-plum', 'w-blush', 'w-sage', 'w-gold', 'w-sky', 'w-night'];

function fmt(n) {
  return Number(n || 0).toLocaleString('pt-BR');
}
function plural(n, one, many) {
  return `${fmt(n)} ${Number(n) === 1 ? one : many}`;
}

function coverImg(book, cls = 'w-cover') {
  if (book && book.cover_url) {
    return `<div class="${cls}"><img src="${escapeHtml(book.cover_url)}" alt="" onerror="this.replaceWith(Object.assign(document.createElement('span'),{textContent:'📖'}))"/></div>`;
  }
  return `<div class="${cls}"><span>📖</span></div>`;
}

function slidesFor(p, data, isMe) {
  const name = escapeHtml(p.user.name);
  const verb = (me, other) => (isMe ? me : other);
  const year = data.year;
  const slides = [];

  slides.push(`
    <div class="w-kicker">Retrospectiva ${year}</div>
    <div class="w-big">${verb('Seu ano', `O ano de ${name}`)}<br/>em livros 📚</div>
    <p class="w-sub">Toque na direita pra avançar ➜</p>`);

  if (!p.books_read) {
    slides.push(`
      <div class="w-emoji">🤍</div>
      <div class="w-title">${verb('Você ainda não terminou', `${name} ainda não terminou`)} nenhum livro em ${year} por aqui.</div>
      <p class="w-sub">Mas tem história esperando na estante — e ${year + 1} tá logo ali.</p>`);
  } else {
    slides.push(`
      <div class="w-kicker">${verb('Você leu', `${name} leu`)}</div>
      <div class="w-huge">${fmt(p.books_read)}</div>
      <div class="w-title">${p.books_read === 1 ? 'livro' : 'livros'} em ${year}</div>
      ${p.pages ? `<p class="w-sub">São <strong>${fmt(p.pages)} páginas</strong> — umas ${String(p.pages_per_day).replace('.', ',')} por dia 📖</p>` : ''}
      ${p.goal ? `<p class="w-sub">${p.goal.done >= p.goal.target ? `Meta de ${p.goal.target} livros: batida! 🎉` : `Meta: ${p.goal.done} de ${p.goal.target} livros`}</p>` : ''}`);

    if (p.covers.length >= 3) {
      slides.push(`
        <div class="w-kicker">A estante de ${year}</div>
        <div class="w-mosaic">${p.covers.slice(0, 12).map((b) => coverImg(b, 'w-mini')).join('')}</div>
        ${p.avg_rating ? `<p class="w-sub">Nota média: <strong>${p.avg_rating.toFixed(1).replace('.', ',')} ★</strong></p>` : ''}`);
    }

    if (p.top_book) {
      slides.push(`
        <div class="w-kicker">O livro do ano ${p.top_book.favorite ? '❤️' : '✨'}</div>
        ${coverImg(p.top_book.book)}
        <div class="w-title">${escapeHtml(p.top_book.book?.title || '')}</div>
        <p class="w-sub">${escapeHtml(p.top_book.book?.author || '')}</p>
        <div class="w-stars">${starsHtml(p.top_book.rating)}</div>`);
    }

    const habits = [];
    if (p.best_month) habits.push(`<div class="w-row"><span class="w-row-emoji">🗓️</span><span>${verb('Seu', 'O')} mês mais lido foi <strong>${p.best_month.name}</strong>, com ${plural(p.best_month.count, 'livro', 'livros')}</span></div>`);
    if (p.top_author) habits.push(`<div class="w-row"><span class="w-row-emoji">✍️</span><span>Autora/autor do ano: <strong>${escapeHtml(p.top_author.name)}</strong> (${plural(p.top_author.count, 'livro', 'livros')})</span></div>`);
    if (p.longest_book) habits.push(`<div class="w-row"><span class="w-row-emoji">🧱</span><span>O mais longo: <strong>${escapeHtml(p.longest_book.book?.title || '')}</strong>, ${fmt(p.longest_book.book?.total_pages)} páginas</span></div>`);
    if (p.favorites) habits.push(`<div class="w-row"><span class="w-row-emoji">❤️</span><span>${plural(p.favorites, 'livro favoritado', 'livros favoritados')}</span></div>`);
    if (habits.length) {
      slides.push(`<div class="w-kicker">${verb('Seu jeito de ler', `O jeito de ${name} ler`)}</div><div class="w-rows">${habits.join('')}</div>`);
    }

    if (p.lowest_book && p.lowest_book.rating <= 3) {
      slides.push(`
        <div class="w-kicker">O que não desceu 😤</div>
        ${coverImg(p.lowest_book.book)}
        <div class="w-title">${escapeHtml(p.lowest_book.book?.title || '')}</div>
        <div class="w-stars">${starsHtml(p.lowest_book.rating)}</div>
        ${p.abandoned ? `<p class="w-sub">E ${plural(p.abandoned, 'livro abandonado', 'livros abandonados')} pelo caminho. Sem culpa!</p>` : ''}`);
    }
  }

  if (p.journal_entries || p.comments || p.reactions) {
    slides.push(`
      <div class="w-kicker">No diário 💭</div>
      ${p.top_emoji ? `<div class="w-emoji">${escapeHtml(p.top_emoji.value)}</div><p class="w-sub">foi o emoji ${verb('que você mais usou', `que ${name} mais usou`)} (${plural(p.top_emoji.count, 'vez', 'vezes')})</p>` : ''}
      <div class="w-rows">
        ${p.journal_entries ? `<div class="w-row"><span class="w-row-emoji">📝</span><span>${plural(p.journal_entries, 'anotação', 'anotações')} durante a leitura</span></div>` : ''}
        ${p.comments ? `<div class="w-row"><span class="w-row-emoji">💬</span><span>${plural(p.comments, 'comentário', 'comentários')} pra amiga</span></div>` : ''}
        ${p.reactions ? `<div class="w-row"><span class="w-row-emoji">🫶</span><span>${plural(p.reactions, 'reação', 'reações')}</span></div>` : ''}
      </div>`);
  }

  if (p.letters || p.quote) {
    slides.push(`
      <div class="w-kicker">Cartas 💌</div>
      ${p.letters ? `<div class="w-huge">${fmt(p.letters)}</div><div class="w-title">${p.letters === 1 ? 'carta escrita' : 'cartas escritas'}</div>` : ''}
      ${p.quote ? `<blockquote class="w-quote">“${escapeHtml(p.quote.text)}”<cite>${escapeHtml(p.quote.book?.title || '')}${p.quote.page ? `, pág. ${p.quote.page}` : ''}</cite></blockquote>` : ''}`);
  }

  // As duas juntas — sem placar, só o que dividiram.
  if (data.people.length >= 2) {
    const [a, b] = data.people;
    const t = data.together;
    slides.push(`
      <div class="w-kicker">Juntas em ${year} 👭</div>
      <div class="w-duo">
        ${[a, b].map((x) => `
          <div class="w-duo-col">
            <div class="w-duo-name">${escapeHtml(x.user.name)}</div>
            <div class="w-duo-num">${fmt(x.books_read)}</div>
            <div class="w-duo-label">${x.books_read === 1 ? 'livro' : 'livros'}</div>
            ${x.top_book ? `<div class="w-duo-fav">❤️ ${escapeHtml(x.top_book.book?.title || '')}</div>` : ''}
          </div>`).join('')}
      </div>
      <p class="w-sub">Juntas foram <strong>${plural(t.books, 'livro', 'livros')}</strong>${t.pages ? ` e <strong>${fmt(t.pages)} páginas</strong>` : ''}${t.comments ? `, com ${plural(t.comments, 'comentário trocado', 'comentários trocados')}` : ''}.</p>
      ${t.shared.length ? `<p class="w-sub">E ${t.shared.length === 1 ? 'um livro que as duas leram' : `${t.shared.length} livros que as duas leram`}: ${t.shared.slice(0, 4).map((bk) => `<strong>${escapeHtml(bk.title)}</strong>`).join(', ')}${t.shared.length > 4 ? '…' : ''}</p>` : ''}`);
  }

  slides.push(`
    <div class="w-emoji">🥂</div>
    <div class="w-title">Que ${year + 1} venha cheio de livros, cartas e surtos no diário.</div>
    <div class="w-actions" data-no-tap>
      ${data.people.filter((x) => x.user.id !== p.user.id).map((x) => `<button class="btn btn-soft" data-see="${escapeHtml(x.user.username)}">Ver a retrospectiva de ${escapeHtml(x.user.name)}</button>`).join('')}
      <button class="btn btn-ghost" data-restart>Ver de novo</button>
      <button class="btn btn-primary" data-close>Voltar pro app</button>
    </div>`);

  return slides;
}

export async function renderWrapped(view, query) {
  const myToken = getRenderToken();
  const year = Number(query?.get('year')) || wrappedYear();
  const username = query?.get('u') || state.currentUser.username;

  view.innerHTML = `<div class="wrapped w-plum"><div class="w-slide active"><div class="w-big">preparando a retrospectiva... ✨</div></div></div>`;
  let data;
  try {
    data = await api.get(`/wrapped?year=${year}`);
  } catch (e) {
    view.innerHTML = `<div class="empty-state"><div class="emoji">😕</div><p>Não consegui montar a retrospectiva agora.<br/>${escapeHtml(e.message)}</p></div>`;
    return undefined;
  }
  if (getRenderToken() !== myToken) return undefined;

  const person = data.people.find((x) => x.user.username === username) || data.people[0];
  const isMe = person.user.id === state.currentUser.id;
  const slides = slidesFor(person, data, isMe);

  view.innerHTML = `
    <div class="wrapped" id="wrapped">
      <div class="w-bars">${slides.map(() => '<div class="w-bar"><div class="w-bar-fill"></div></div>').join('')}</div>
      <button class="w-close" data-close aria-label="Fechar">✕</button>
      ${slides.map((html, i) => `<div class="w-slide" data-i="${i}">${html}</div>`).join('')}
    </div>`;

  const root = view.querySelector('#wrapped');
  const slideEls = [...root.querySelectorAll('.w-slide')];
  const barEls = [...root.querySelectorAll('.w-bar')];
  let idx = 0;

  function show(i) {
    idx = Math.max(0, Math.min(slides.length - 1, i));
    root.className = `wrapped ${THEMES[idx % THEMES.length]}`;
    slideEls.forEach((el, j) => el.classList.toggle('active', j === idx));
    barEls.forEach((el, j) => el.classList.toggle('done', j <= idx));
  }
  show(0);

  const close = () => navigate('/home');
  root.addEventListener('click', (e) => {
    const t = e.target;
    if (t.closest('[data-close]')) { close(); return; }
    const see = t.closest('[data-see]');
    if (see) { navigate(`/wrapped?u=${encodeURIComponent(see.dataset.see)}&year=${year}`); return; }
    if (t.closest('[data-restart]')) { show(0); return; }
    if (t.closest('[data-no-tap]')) return;
    const x = e.clientX - root.getBoundingClientRect().left;
    show(x < root.clientWidth * 0.3 ? idx - 1 : idx + 1);
  });

  const onKey = (e) => {
    if (e.key === 'ArrowRight' || e.key === ' ') show(idx + 1);
    else if (e.key === 'ArrowLeft') show(idx - 1);
    else if (e.key === 'Escape') close();
  };
  window.addEventListener('keydown', onKey);
  document.body.classList.add('wrapped-open');

  // limpeza quando sair da tela (o roteador chama isso)
  return () => {
    window.removeEventListener('keydown', onKey);
    document.body.classList.remove('wrapped-open');
  };
}

import { api } from '../api.js';
import { bookCoverHtml, progressHtml, starsHtml, escapeHtml, formatDate, timeAgo, toast, avatarHtml, letterHtml, commentsHtml, journalActionsHtml, reviewCommentsHtml } from '../components.js';
import { state, STATUS_META } from '../state.js';
import { navigate, getRenderToken } from '../router.js';
import {
  openUpdateProgressModal, openJournalModal, openReviewModal, openRecommendModal, openAddCoverModal, openEditDateModal, openEditBookModal,
  attachCommentHandlers, attachJournalActionHandlers, attachReviewCommentHandlers, deleteReview,
} from '../actions.js';

function spoilerBlocked(entry, myPage, iAmReadingIt) {
  if (!iAmReadingIt) return false;
  return (entry.page || 0) > (myPage || 0);
}

export async function renderBook(view, bookId, focus, opts = {}) {
  const myToken = getRenderToken();
  // Numa atualização "silenciosa" (depois de comentar, reagir, editar...) a tela atual fica
  // onde está até o conteúdo novo chegar — sem isso, ela piscava "abrindo o livro..." e
  // voltava pro topo da página.
  if (!opts.quiet) view.innerHTML = `<p class="muted" style="text-align:center;padding:40px 0">abrindo o livro... 📖</p>`;
  const friend = state.allUsers.find((u) => u.id !== state.currentUser.id);
  // Tudo que não depende de outra coisa é pedido ao mesmo tempo (antes era um pedido por vez).
  const [{ book }, { user_books: myAll }, friendAll] = await Promise.all([
    api.get(`/books/${bookId}`),
    api.get(`/user-books?user_id=${state.currentUser.id}`),
    friend ? api.get(`/user-books?user_id=${friend.id}`).then((r) => r.user_books) : Promise.resolve([]),
  ]);
  let myUb = myAll.find((ub) => ub.book_id === bookId) || null;
  let friendUb = friendAll.find((ub) => ub.book_id === bookId) || null;

  // A lista da estante vem "leve" (sem o arquivo da carta do Canva). Aqui na página do livro
  // a carta aparece, então busca a versão completa só desse livro.
  const full = (ub) => (ub && ub.has_canva ? api.get(`/user-books/${ub.id}`).then((r) => r.user_book) : Promise.resolve(ub));
  const hasLetter = (ub) => ub && (ub.review_text || ub.canva_url || ub.has_canva);
  const [myFull, friendFull, myJ, friendJ, myRC, friendRC] = await Promise.all([
    full(myUb),
    full(friendUb),
    myUb ? api.get(`/journal?user_book_id=${myUb.id}`) : null,
    friendUb ? api.get(`/journal?user_book_id=${friendUb.id}`) : null,
    hasLetter(myUb) ? api.get(`/review-comments?user_book_id=${myUb.id}`) : null,
    hasLetter(friendUb) ? api.get(`/review-comments?user_book_id=${friendUb.id}`) : null,
  ]);
  myUb = myFull; friendUb = friendFull;
  const myJournal = myJ ? myJ.entries : [];
  const friendJournal = friendJ ? friendJ.entries : [];
  const myReviewComments = myRC ? myRC.comments : [];
  const friendReviewComments = friendRC ? friendRC.comments : [];
  if (getRenderToken() !== myToken) return;

  const refresh = () => renderBook(view, bookId, null, { quiet: true });
  const bothReadingSame = myUb && friendUb && myUb.status === 'lendo' && friendUb.status === 'lendo';

  function readerBlock(ub, user, isMine) {
    if (!ub) {
      return `<p class="muted">${isMine ? 'Você ainda não tem esse livro na sua estante.' : `${escapeHtml(user.name)} ainda não tem esse livro na estante.`}</p>`;
    }
    const total = book.total_pages || 0;
    return `
      <div class="together-row" style="align-items:flex-start;flex-direction:column;gap:6px;width:100%">
        <div class="row-between" style="width:100%">
          <span class="together-name">${isMine ? 'Você' : escapeHtml(user.name)}</span>
          ${(() => { const m = STATUS_META[ub.status]; return `<span class="pill">${m.emoji} ${m.label}</span>`; })()}
        </div>
        ${ub.status === 'lendo' || ub.status === 'pausado' ? `
          <div style="width:100%">${progressHtml(ub.current_page, total)}</div>
          <p class="muted mt-0 mb-0">página ${ub.current_page} de ${total || '?'}</p>` : ''}
        ${ub.status === 'lido' && ub.rating ? starsHtml(ub.rating) : ''}
      </div>`;
  }

  const scrollBefore = window.scrollY;
  view.innerHTML = `
    <button class="link-btn" id="back-btn">← voltar</button>
    <div class="book-detail-header">
      ${bookCoverHtml(book, 'lg')}
      <div>
        <h2 class="mt-0 mb-0">${escapeHtml(book.title)}</h2>
        <p class="muted">${escapeHtml(book.author || 'Autor desconhecido')}</p>
        <p class="muted">${book.total_pages ? `${book.total_pages} páginas` : 'sem total de páginas'}</p>
        <div class="chip-row">
          ${!book.cover_url ? `<button class="link-btn" id="add-cover">+ adicionar capa</button>` : ''}
          <button class="link-btn" id="edit-book-info">✏️ editar informações</button>
        </div>
      </div>
    </div>

    ${!myUb ? `<button class="btn btn-primary btn-block" id="add-to-shelf">+ Adicionar à minha estante</button>` : ''}
    ${friend && !friendUb ? `<button class="btn btn-ghost btn-block" id="recommend-book" style="margin-top:10px">💌 Indicar pra ${escapeHtml(friend.name)}</button>` : ''}

    ${bothReadingSame ? `
      <div class="card together-card">
        <div class="section-title mt-0">📖 Leitura em conjunto</div>
        ${readerBlock(myUb, state.currentUser, true)}
        <hr class="divider"/>
        ${readerBlock(friendUb, friend, false)}
      </div>` : `
      ${myUb ? `<div class="card">${readerBlock(myUb, state.currentUser, true)}</div>` : ''}
      ${friendUb ? `<div class="card">${readerBlock(friendUb, friend, false)}</div>` : ''}
    `}

    ${myUb ? `
      <div class="modal-actions" style="margin: 10px 0 4px">
        ${myUb.status === 'lendo' ? `<button class="btn btn-soft btn-sm" id="update-progress">Atualizar progresso</button>` : ''}
        ${myUb.status === 'lendo' ? `<button class="btn btn-soft btn-sm" id="add-journal">💭 O que você acha?</button>` : ''}
        ${myUb.status === 'lido' ? `<button class="btn btn-soft btn-sm" id="add-review">💌 ${myUb.review_text || myUb.canva_url ? 'Editar' : 'Escrever'} carta</button>` : ''}
      </div>
      <div class="card">
        <div class="row-between">
          <span class="muted">Status</span>
          <select id="status-select">
            ${Object.entries(STATUS_META).map(([k, m]) => `<option value="${k}" ${k === myUb.status ? 'selected' : ''}>${m.emoji} ${m.label}</option>`).join('')}
          </select>
        </div>
        <hr class="divider"/>
        <div class="row-between"><span class="muted">Início</span><button class="link-btn" data-edit-date="start_date">${formatDate(myUb.start_date)} ✏️</button></div>
        <div class="row-between"><span class="muted">Término</span><button class="link-btn" data-edit-date="finish_date">${formatDate(myUb.finish_date, myUb.finish_date_precision)} ✏️</button></div>
        ${myUb.finish_date_precision === 'year' ? `<p class="muted mt-0" style="font-size:0.75rem">Essa data veio do histórico antigo — só sabemos o ano certo. Toque no ✏️ pra colocar o dia exato, se quiser.</p>` : ''}
        ${myUb.status === 'lido' ? `
          <hr class="divider"/>
          <div class="row-between mb-0"><span class="muted">Sua nota</span>${starsHtml(myUb.rating)}</div>
          ${myUb.favorite ? `<p class="fav-star mt-0">⭐ Favorito</p>` : ''}
        ` : ''}
        <hr class="divider"/>
        <button class="link-btn" id="remove-book" style="color:#D97878">Remover da estante</button>
      </div>
      ${myUb.status === 'lido' && (myUb.review_text || myUb.canva_url) ? `
        <div data-focus-anchor="review">
          <div class="row-between">
            <div class="section-title mb-0">💌 Sua carta <span class="letter-visibility-badge ${myUb.review_public ? 'pill sage' : 'pill'}">${myUb.review_public ? '🌍 pública' : '🔒 privada'}</span></div>
            <button class="link-btn" id="delete-review" style="color:#D97878;font-size:0.8rem">🗑️ Excluir</button>
          </div>
          ${letterHtml(myUb, state.currentUser.name, friend ? friend.name : 'você')}
          ${reviewCommentsHtml(myUb.id, myReviewComments, state.currentUser.id)}
        </div>
      ` : ''}
    ` : ''}

    ${friendUb && friendUb.status === 'lido' ? `
      <div data-focus-anchor="review">
        <div class="section-title">💌 Carta de ${escapeHtml(friend.name)}</div>
        ${friendUb.review_text || friendUb.canva_url || friendUb.review_hidden ? letterHtml(friendUb, friend.name, state.currentUser.name) : `<p class="muted">${escapeHtml(friend.name)} ainda não escreveu a carta desse livro.</p>`}
        ${friendUb.review_text || friendUb.canva_url ? reviewCommentsHtml(friendUb.id, friendReviewComments, state.currentUser.id) : ''}
      </div>
    ` : ''}

    ${myUb ? `
    <div class="section-title">💭 Seu diário desse livro</div>
    <div class="card">
      ${myJournal.length ? myJournal.map((e) => `
        <div class="journal-entry" data-focus-anchor="journal_${e.id}">
          <div class="journal-bubble">
            <div class="journal-meta"><span class="journal-page-badge">pág. ${e.page}</span> · ${timeAgo(e.created_at)}${journalActionsHtml(e, state.currentUser.id)}</div>
            <div class="journal-text">${e.emoji ? e.emoji + ' ' : ''}${escapeHtml(e.text)}</div>
            ${commentsHtml(e, state.currentUser.id)}
          </div>
        </div>`).join('') : `<p class="muted mt-0 mb-0">Nenhuma anotação ainda.</p>`}
    </div>` : ''}

    ${friendUb && friendJournal.length ? `
    <div class="section-title">👀 O que ${escapeHtml(friend.name)} está achando</div>
    <div class="card">
      ${friendJournal.map((e) => {
        const blocked = spoilerBlocked(e, myUb?.current_page, myUb && myUb.status !== 'lido');
        if (blocked) {
          return `<div class="journal-entry" data-focus-anchor="journal_${e.id}"><div class="journal-bubble">
            <div class="spoiler-lock"><span>🔒 Anotação na página ${e.page} — pode conter spoiler para você</span>
            <button class="btn btn-sm btn-soft" data-reveal-friend="${e.id}">Ver mesmo assim</button></div></div></div>`;
        }
        return `<div class="journal-entry" data-focus-anchor="journal_${e.id}"><div class="journal-bubble">
          <div class="journal-meta"><span class="journal-page-badge">pág. ${e.page}</span> · ${timeAgo(e.created_at)}</div>
          <div class="journal-text">${e.emoji ? e.emoji + ' ' : ''}${escapeHtml(e.text)}</div>
          ${commentsHtml(e, state.currentUser.id)}
        </div></div>`;
      }).join('')}
    </div>` : ''}
  `;

  view.querySelector('#back-btn').onclick = () => window.history.back();

  const addCoverBtn = view.querySelector('#add-cover');
  if (addCoverBtn) addCoverBtn.onclick = () => openAddCoverModal(book, () => refresh());

  const editBookBtn = view.querySelector('#edit-book-info');
  if (editBookBtn) editBookBtn.onclick = () => openEditBookModal(book, () => refresh());

  const addBtn = view.querySelector('#add-to-shelf');
  if (addBtn) addBtn.onclick = async () => {
    try {
      const { user_book } = await api.post('/user-books', { book: { id: book.id }, status: 'quero_ler' });
      toast('Adicionado à sua estante!');
      refresh();
    } catch (e) { toast(e.message); }
  };

  const recommendBtn = view.querySelector('#recommend-book');
  if (recommendBtn) recommendBtn.onclick = () => openRecommendModal(book, friend);

  const updateBtn = view.querySelector('#update-progress');
  if (updateBtn) updateBtn.onclick = () => openUpdateProgressModal(myUb, () => refresh());

  const journalBtn = view.querySelector('#add-journal');
  if (journalBtn) journalBtn.onclick = () => openJournalModal(myUb, () => refresh());

  const reviewBtn = view.querySelector('#add-review');
  if (reviewBtn) reviewBtn.onclick = () => openReviewModal(myUb, () => refresh());

  view.querySelectorAll('[data-edit-date]').forEach((btn) => {
    btn.onclick = () => {
      const field = btn.dataset.editDate;
      const label = field === 'start_date' ? 'Data de início' : 'Data de término';
      openEditDateModal(myUb, field, label, () => refresh());
    };
  });

  const statusSelect = view.querySelector('#status-select');
  if (statusSelect) statusSelect.onchange = async () => {
    try {
      const { user_book } = await api.patch(`/user-books/${myUb.id}`, { status: statusSelect.value });
      toast('Status atualizado!');
      refresh();
    } catch (e) { toast(e.message); }
  };

  const removeBtn = view.querySelector('#remove-book');
  if (removeBtn) removeBtn.onclick = async () => {
    if (!confirm('Remover este livro da sua estante?')) return;
    try {
      await api.del(`/user-books/${myUb.id}`);
      toast('Livro removido.');
      navigate('/shelf');
    } catch (e) { toast(e.message); }
  };

  view.querySelectorAll('[data-reveal-friend]').forEach((btn) => {
    btn.onclick = () => {
      const entry = friendJournal.find((e) => e.id === btn.dataset.revealFriend);
      const wrap = btn.closest('.journal-entry');
      wrap.outerHTML = `<div class="journal-entry" data-focus-anchor="journal_${entry.id}"><div class="journal-bubble">
          <div class="journal-meta"><span class="journal-page-badge">pág. ${entry.page}</span> · ${timeAgo(entry.created_at)}</div>
          <div class="journal-text">${entry.emoji ? entry.emoji + ' ' : ''}${escapeHtml(entry.text)}</div>
          ${commentsHtml(entry, state.currentUser.id)}
        </div></div>`;
      attachCommentHandlers(view, () => refresh());
    };
  });

  const deleteReviewBtn = view.querySelector('#delete-review');
  if (deleteReviewBtn) deleteReviewBtn.onclick = () => deleteReview(myUb, () => refresh());

  attachCommentHandlers(view, () => refresh());
  attachJournalActionHandlers(view, myJournal, () => refresh());
  attachReviewCommentHandlers(view, () => refresh());

  // atualização silenciosa: continua exatamente no mesmo ponto da página
  if (opts.quiet) window.scrollTo(0, scrollBefore);

  // Quando se chega aqui a partir de uma notificação (ex: "Bea comentou na carta de X"),
  // rola até o trecho certo e dá um destaque suave nele por alguns segundos. O setTimeout
  // é necessário porque o roteador força um scrollTo(0,0) logo depois que essa função
  // termina — sem esperar, esse scroll aqui seria desfeito na hora.
  if (focus) {
    setTimeout(() => {
      const target = view.querySelector(`[data-focus-anchor="${focus}"]`);
      if (!target) return;
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target.classList.add('focus-highlight');
      setTimeout(() => target.classList.remove('focus-highlight'), 2600);
    }, 80);
  }
}

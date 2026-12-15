// actions.js — fluxos reutilizáveis (modais) que mudam dados: progresso, diário, resenha, adicionar livro, metas, perfil.
import { api } from './api.js';
import { openModal, closeModal } from './modal.js';
import {
  toast, escapeHtml, starsHtml, bookCoverHtml, fileToResizedDataUrl, fileToDataUrl, letterHtml,
  LETTER_FONT_OPTIONS, LETTER_BG_OPTIONS, LETTER_BORDER_OPTIONS, LETTER_COLOR_OPTIONS,
} from './components.js';
import { EMOJIS, STATUS_META, state } from './state.js';
import { isRecordingSupported, checkAiStatus, startRecording, draftLetterFromAudio } from './ai.js';

// Liga os campos de comentário (input + botão enviar, editar e excluir) de qualquer lista de
// atualizações do diário renderizada com commentsHtml(). Chame de novo toda vez que re-renderizar a view.
export function attachCommentHandlers(view, onSent) {
  view.querySelectorAll('[data-comment-send]').forEach((btn) => {
    const send = async () => {
      const journalId = btn.dataset.commentSend;
      const input = view.querySelector(`[data-comment-input="${journalId}"]`);
      const text = input.value.trim();
      if (!text) return;
      input.disabled = true;
      try {
        await api.post('/comments', { journal_id: journalId, text });
        onSent && onSent();
      } catch (e) {
        toast(e.message);
        input.disabled = false;
      }
    };
    btn.onclick = send;
  });
  view.querySelectorAll('[data-comment-input]').forEach((input) => {
    input.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        view.querySelector(`[data-comment-send="${input.dataset.commentInput}"]`)?.click();
      }
    };
  });
  view.querySelectorAll('[data-comment-delete]').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm('Excluir esse comentário?')) return;
      try {
        await api.del(`/comments/${btn.dataset.commentDelete}`);
        onSent && onSent();
      } catch (e) { toast(e.message); }
    };
  });
  view.querySelectorAll('[data-comment-edit]').forEach((btn) => {
    btn.onclick = () => {
      const id = btn.dataset.commentEdit;
      const bodyEl = view.querySelector(`[data-comment-body="${id}"]`);
      if (!bodyEl || bodyEl.querySelector('input')) return;
      const currentText = bodyEl.textContent;
      bodyEl.innerHTML = '';
      const input = document.createElement('input');
      input.type = 'text';
      input.value = currentText;
      input.style.cssText = 'display:inline-block;width:auto;min-width:160px;max-width:100%;padding:3px 8px;font-size:0.85rem;margin:2px 4px 2px 0';
      const saveBtn = document.createElement('button');
      saveBtn.className = 'link-btn';
      saveBtn.style.fontSize = '0.78rem';
      saveBtn.textContent = 'salvar';
      const cancelBtn = document.createElement('button');
      cancelBtn.className = 'link-btn';
      cancelBtn.style.cssText = 'font-size:0.78rem;margin-left:8px';
      cancelBtn.textContent = 'cancelar';
      bodyEl.append(input, saveBtn, cancelBtn);
      input.focus();
      const save = async () => {
        const text = input.value.trim();
        if (!text) return toast('O comentário não pode ficar vazio');
        try {
          await api.patch(`/comments/${id}`, { text });
          onSent && onSent();
        } catch (e) { toast(e.message); }
      };
      saveBtn.onclick = save;
      cancelBtn.onclick = () => { onSent && onSent(); };
      input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } };
    };
  });
}

// Liga os campos de comentário (enviar/editar/excluir) de qualquer carta renderizada com
// reviewCommentsHtml(). Mesma ideia de attachCommentHandlers, mas pros comentários da carta
// (que usam data-review-comment-* pra não se confundir com os do diário).
export function attachReviewCommentHandlers(view, onSent) {
  view.querySelectorAll('[data-review-comment-send]').forEach((btn) => {
    const send = async () => {
      const userBookId = btn.dataset.reviewCommentSend;
      const input = view.querySelector(`[data-review-comment-input="${userBookId}"]`);
      const text = input.value.trim();
      if (!text) return;
      input.disabled = true;
      try {
        await api.post('/review-comments', { user_book_id: userBookId, text });
        onSent && onSent();
      } catch (e) {
        toast(e.message);
        input.disabled = false;
      }
    };
    btn.onclick = send;
  });
  view.querySelectorAll('[data-review-comment-input]').forEach((input) => {
    input.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        view.querySelector(`[data-review-comment-send="${input.dataset.reviewCommentInput}"]`)?.click();
      }
    };
  });
  view.querySelectorAll('[data-review-comment-delete]').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm('Excluir esse comentário?')) return;
      try {
        await api.del(`/review-comments/${btn.dataset.reviewCommentDelete}`);
        onSent && onSent();
      } catch (e) { toast(e.message); }
    };
  });
  view.querySelectorAll('[data-review-comment-edit]').forEach((btn) => {
    btn.onclick = () => {
      const id = btn.dataset.reviewCommentEdit;
      const bodyEl = view.querySelector(`[data-review-comment-body="${id}"]`);
      if (!bodyEl || bodyEl.querySelector('input')) return;
      const currentText = bodyEl.textContent;
      bodyEl.innerHTML = '';
      const input = document.createElement('input');
      input.type = 'text';
      input.value = currentText;
      input.style.cssText = 'display:inline-block;width:auto;min-width:160px;max-width:100%;padding:3px 8px;font-size:0.85rem;margin:2px 4px 2px 0';
      const saveBtn = document.createElement('button');
      saveBtn.className = 'link-btn';
      saveBtn.style.fontSize = '0.78rem';
      saveBtn.textContent = 'salvar';
      const cancelBtn = document.createElement('button');
      cancelBtn.className = 'link-btn';
      cancelBtn.style.cssText = 'font-size:0.78rem;margin-left:8px';
      cancelBtn.textContent = 'cancelar';
      bodyEl.append(input, saveBtn, cancelBtn);
      input.focus();
      const save = async () => {
        const text = input.value.trim();
        if (!text) return toast('O comentário não pode ficar vazio');
        try {
          await api.patch(`/review-comments/${id}`, { text });
          onSent && onSent();
        } catch (e) { toast(e.message); }
      };
      saveBtn.onclick = save;
      cancelBtn.onclick = () => { onSent && onSent(); };
      input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } };
    };
  });
}

// Liga os botões de editar/excluir de anotações do diário (journalActionsHtml). `entries` é a
// lista de anotações renderizadas na view (pra achar os dados de quem está sendo editada).
export function attachJournalActionHandlers(view, entries, onDone) {
  // stopPropagation porque esses botões às vezes ficam dentro de um bloco que também tem
  // onclick pra abrir o livro (na home) — sem isso, editar/excluir também navegaria pra lá.
  view.querySelectorAll('[data-journal-delete]').forEach((btn) => {
    btn.onclick = async (ev) => {
      ev.stopPropagation();
      if (!confirm('Excluir essa anotação do diário? Os comentários dela também somem.')) return;
      try {
        await api.del(`/journal/${btn.dataset.journalDelete}`);
        toast('Anotação excluída.');
        onDone && onDone();
      } catch (e) { toast(e.message); }
    };
  });
  view.querySelectorAll('[data-journal-edit]').forEach((btn) => {
    btn.onclick = (ev) => {
      ev.stopPropagation();
      const entry = entries.find((e) => e.id === btn.dataset.journalEdit);
      if (entry) openEditJournalEntryModal(entry, onDone);
    };
  });
}

function openEditJournalEntryModal(entry, onDone) {
  let selectedEmoji = entry.emoji || '';
  openModal(`
    <h3>✏️ Editar anotação</h3>
    <div class="field">
      <label>Sua anotação</label>
      <textarea id="f-text">${escapeHtml(entry.text)}</textarea>
    </div>
    <div class="field">
      <label>Página</label>
      <input type="number" id="f-page" min="0" value="${entry.page || 0}" />
    </div>
    <div class="field">
      <label>Emoji (opcional)</label>
      <div class="emoji-picker-row" id="f-emojis">
        ${EMOJIS.map((e) => `<button type="button" data-emoji="${e}" class="${e === selectedEmoji ? 'selected' : ''}">${e}</button>`).join('')}
      </div>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="f-cancel">Cancelar</button>
      <button class="btn btn-primary btn-block" id="f-save">Salvar alterações</button>
    </div>
  `, {
    onMount: (modal) => {
      modal.querySelector('#f-cancel').onclick = closeModal;
      modal.querySelectorAll('#f-emojis button').forEach((btn) => {
        btn.onclick = () => {
          const already = btn.classList.contains('selected');
          modal.querySelectorAll('#f-emojis button').forEach((b) => b.classList.remove('selected'));
          selectedEmoji = already ? '' : btn.dataset.emoji;
          if (!already) btn.classList.add('selected');
        };
      });
      modal.querySelector('#f-save').onclick = async () => {
        const text = modal.querySelector('#f-text').value.trim();
        if (!text) return toast('Escreva algo antes de salvar 🤍');
        try {
          await api.patch(`/journal/${entry.id}`, {
            text, emoji: selectedEmoji, page: Number(modal.querySelector('#f-page').value || 0),
          });
          closeModal();
          toast('Anotação atualizada!');
          onDone && onDone();
        } catch (e) { toast(e.message); }
      };
    },
  });
}

export function openUpdateProgressModal(userBook, onDone) {
  const total = userBook.book?.total_pages || 0;
  openModal(`
    <h3>📖 Atualizar progresso</h3>
    <p class="muted mt-0">${escapeHtml(userBook.book?.title || '')}</p>
    <div class="field">
      <label>Página atual (de ${total || '—'})</label>
      <input type="number" id="f-page" min="0" max="${total || 100000}" value="${userBook.current_page || 0}" autofocus />
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="f-cancel">Cancelar</button>
      <button class="btn btn-primary btn-block" id="f-save">Salvar</button>
    </div>
    ${userBook.status !== 'lido' ? `
      <button class="btn btn-soft btn-block" id="f-finish" style="margin-top:10px">🏁 Terminei! Finalizar e escrever a carta 💌</button>
    ` : ''}
  `, {
    onMount: (modal) => {
      modal.querySelector('#f-cancel').onclick = closeModal;

      // Marca como lido e já emenda direto na carta (texto, áudio com IA ou Canva) — a
      // carta pode ser cancelada sem problema: o livro continua concluído do mesmo jeito.
      const finishAndWriteLetter = async (body) => {
        const { user_book } = await api.patch(`/user-books/${userBook.id}`, body);
        closeModal();
        toast('🎉 Livro concluído! Agora conta pra ela o que achou 💌');
        onDone && onDone(user_book);
        openReviewModal(user_book, onDone);
      };

      modal.querySelector('#f-save').onclick = async () => {
        const page = Number(modal.querySelector('#f-page').value || 0);
        const body = { current_page: page };
        try {
          if (total && page >= total && userBook.status !== 'lido') {
            await finishAndWriteLetter({ ...body, status: 'lido' });
            return;
          }
          const { user_book } = await api.patch(`/user-books/${userBook.id}`, body);
          closeModal();
          toast('Progresso atualizado!');
          onDone && onDone(user_book);
        } catch (e) { toast(e.message); }
      };

      const finishBtn = modal.querySelector('#f-finish');
      if (finishBtn) {
        finishBtn.onclick = async () => {
          finishBtn.disabled = true;
          try {
            await finishAndWriteLetter({ status: 'lido', ...(total ? { current_page: total } : {}) });
          } catch (e) { finishBtn.disabled = false; toast(e.message); }
        };
      }
    },
  });
}

export function openEditDateModal(userBook, field, label, onDone) {
  const current = userBook[field];
  const asInputValue = current ? new Date(current).toISOString().slice(0, 10) : '';
  openModal(`
    <h3>📅 ${label}</h3>
    <p class="muted mt-0">${escapeHtml(userBook.book?.title || '')}</p>
    <div class="field">
      <label>${label}</label>
      <input type="date" id="f-date" value="${asInputValue}" />
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="f-cancel">Cancelar</button>
      ${current ? `<button class="btn btn-danger" id="f-clear">Limpar data</button>` : ''}
      <button class="btn btn-primary btn-block" id="f-save">Salvar</button>
    </div>
  `, {
    onMount: (modal) => {
      modal.querySelector('#f-cancel').onclick = closeModal;
      const clearBtn = modal.querySelector('#f-clear');
      if (clearBtn) clearBtn.onclick = async () => {
        try {
          const { user_book } = await api.patch(`/user-books/${userBook.id}`, { [field]: null });
          closeModal();
          toast('Data removida.');
          onDone && onDone(user_book);
        } catch (e) { toast(e.message); }
      };
      modal.querySelector('#f-save').onclick = async () => {
        const val = modal.querySelector('#f-date').value;
        if (!val) return toast('Escolha uma data ou clique em "Limpar data"');
        try {
          const { user_book } = await api.patch(`/user-books/${userBook.id}`, { [field]: `${val}T12:00:00.000Z` });
          closeModal();
          toast('Data atualizada!');
          onDone && onDone(user_book);
        } catch (e) { toast(e.message); }
      };
    },
  });
}

export function openJournalModal(userBook, onDone) {
  const draft = loadDraft(userBook, 'journal');
  let selectedEmoji = draft?.emoji || '';
  openModal(`
    <h3>💭 O que você está achando?</h3>
    <p class="muted mt-0">${escapeHtml(userBook.book?.title || '')} — página ${userBook.current_page || 0}</p>
    ${draft ? `<p class="muted" style="background:var(--line);padding:8px 12px;border-radius:10px">📝 Recuperamos um rascunho não salvo de antes.</p>` : ''}
    <div class="field">
      <label>Sua anotação</label>
      <textarea id="f-text" placeholder="Meu Deus, esse personagem me irrita MUITO 😭">${escapeHtml(draft?.text || '')}</textarea>
    </div>
    <div class="field">
      <label>Emoji (opcional)</label>
      <div class="emoji-picker-row" id="f-emojis">
        ${EMOJIS.map((e) => `<button type="button" data-emoji="${e}" class="${e === selectedEmoji ? 'selected' : ''}">${e}</button>`).join('')}
      </div>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="f-cancel">Cancelar</button>
      <button class="btn btn-primary btn-block" id="f-save">Publicar</button>
    </div>
  `, {
    onMount: (modal) => {
      const textEl = modal.querySelector('#f-text');
      const persistDraft = () => saveDraft(userBook, { text: textEl.value, emoji: selectedEmoji }, 'journal');
      textEl.addEventListener('input', persistDraft);

      modal.querySelector('#f-cancel').onclick = closeModal;
      modal.querySelectorAll('#f-emojis button').forEach((btn) => {
        btn.onclick = () => {
          const already = btn.classList.contains('selected');
          modal.querySelectorAll('#f-emojis button').forEach((b) => b.classList.remove('selected'));
          selectedEmoji = already ? '' : btn.dataset.emoji;
          if (!already) btn.classList.add('selected');
          persistDraft();
        };
      });
      modal.querySelector('#f-save').onclick = async () => {
        const text = textEl.value.trim();
        if (!text) return toast('Escreva algo antes de publicar 🤍');
        try {
          const { entry } = await api.post('/journal', {
            user_book_id: userBook.id, text, emoji: selectedEmoji, page: userBook.current_page || 0,
          });
          clearDraft(userBook, 'journal');
          closeModal();
          toast('Anotação publicada!');
          onDone && onDone(entry);
        } catch (e) { toast(e.message); }
      };
    },
  });
}

function draftKey(userBook, kind = 'review') {
  return `bbb_draft_${kind}_${userBook.id}`;
}

function saveDraft(userBook, data, kind = 'review') {
  try { localStorage.setItem(draftKey(userBook, kind), JSON.stringify({ ...data, ts: Date.now() })); } catch (e) { /* noop */ }
}

function loadDraft(userBook, kind = 'review') {
  try {
    const raw = localStorage.getItem(draftKey(userBook, kind));
    return raw ? JSON.parse(raw) : null;
  } catch (e) { return null; }
}

function clearDraft(userBook, kind = 'review') {
  try { localStorage.removeItem(draftKey(userBook, kind)); } catch (e) { /* noop */ }
}

export function openReviewModal(userBook, onDone) {
  const draft = loadDraft(userBook);
  let rating = (draft?.rating ?? userBook.rating) || 0;
  const friend = state.allUsers.find((u) => u.id !== state.currentUser.id);
  const recipient = friend ? friend.name : 'você mesma';
  let isPublic = draft ? draft.isPublic : (userBook.review_public === undefined || userBook.review_public === null ? true : !!userBook.review_public);
  const textVal = draft ? draft.text : (userBook.review_text || '');
  const quoteVal = draft ? draft.quote : (userBook.review_quote || '');
  const pageVal = draft ? draft.page : (userBook.review_page ?? '');
  const favVal = draft ? draft.fav : !!userBook.favorite;
  const savedStyle = (() => { try { return userBook.review_style ? JSON.parse(userBook.review_style) : {}; } catch (e) { return {}; } })();
  const styleState = draft?.style || { font: savedStyle.font || 'serif', bg: savedStyle.bg || 'paper', border: savedStyle.border || 'dashed', color: savedStyle.color };
  let canvaVal = draft ? draft.canvaUrl : (userBook.canva_url || '');

  openModal(`
    <h3>💌 Carta sobre esse livro</h3>
    <p class="muted mt-0">${escapeHtml(userBook.book?.title || '')}</p>
    ${draft ? `<p class="muted" style="background:var(--line);padding:8px 12px;border-radius:10px">📝 Recuperamos um rascunho não salvo de antes.</p>` : ''}
    <div class="field">
      <label>Sua nota</label>
      ${starsHtml(rating, true)}
    </div>
    <div class="field">
      <label>Querida ${escapeHtml(recipient)}... (escreva sua carta)</label>
      <textarea id="f-review" rows="6" placeholder="Conta pra ela o que você achou desse livro, como se sentiu lendo...">${escapeHtml(textVal)}</textarea>
    </div>

    <details class="field ai-letter-helper">
      <summary>✨ Deixar a IA ajudar a escrever (a partir de um áudio)</summary>
      <div id="ai-helper-body" style="margin-top:10px">
        <p class="muted mt-0" style="font-size:0.82rem">Verificando se a IA está disponível...</p>
      </div>
    </details>
    <div class="field">
      <label>Trecho favorito (opcional)</label>
      <div class="row-between gap-sm">
        <input id="f-quote-page" type="number" min="0" placeholder="Página" style="max-width:110px" value="${pageVal}" />
      </div>
      <textarea id="f-quote" style="margin-top:8px" placeholder="Cole aqui a frase que você quer guardar desse livro...">${escapeHtml(quoteVal)}</textarea>
    </div>

    <details class="field ai-letter-helper">
      <summary>🎨 Já fez essa carta no Canva? (opcional)</summary>
      <div style="margin-top:10px">
        <p class="muted mt-0" style="font-size:0.82rem">Envie um print (imagem) ou o PDF exportado só daquela página do Canva — fica guardado aqui dentro, sem depender do link continuar existindo. Ou, se preferir, cole o link de visualização.</p>
        <label class="muted" style="font-weight:700;font-size:0.8rem;display:block;margin-bottom:5px">Enviar imagem ou PDF da carta</label>
        <input type="file" accept="image/*,application/pdf" id="f-canva-file" />
        <div id="f-canva-preview" style="margin-top:8px">${canvaVal && canvaVal.startsWith('data:') ? `<p class="muted mt-0" style="font-size:0.8rem">📎 Já tem um arquivo salvo aqui — escolha outro pra substituir.</p>` : ''}</div>
        <label class="muted" style="font-weight:700;font-size:0.8rem;display:block;margin:10px 0 5px">Ou cole o link do Canva</label>
        <input id="f-canva-url" placeholder="https://canva.link/..." value="${canvaVal && !canvaVal.startsWith('data:') ? escapeHtml(canvaVal) : ''}" />
      </div>
    </details>

    <div class="field">
      <label>Quem pode ler essa carta?</label>
      <div class="chip-row">
        <button type="button" class="tab" data-visibility="public">🌍 Pública</button>
        <button type="button" class="tab" data-visibility="private">🔒 Só minha</button>
      </div>
    </div>
    <div class="field"><label><input type="checkbox" id="f-fav" style="width:auto;display:inline-block;margin-right:6px;" ${favVal ? 'checked' : ''}/> Marcar como favorito ⭐</label></div>

    <details class="field letter-style-picker">
      <summary>🎨 Personalizar aparência da carta (opcional)</summary>
      <div style="margin-top:12px">
        <label class="muted" style="font-weight:700;font-size:0.8rem;display:block;margin-bottom:6px">Fonte</label>
        <div class="chip-row" id="f-style-font">
          ${Object.entries(LETTER_FONT_OPTIONS).map(([k, o]) => `<button type="button" class="tab" data-font="${k}">${o.label}</button>`).join('')}
        </div>
      </div>
      <div style="margin-top:12px">
        <label class="muted" style="font-weight:700;font-size:0.8rem;display:block;margin-bottom:6px">Cor do texto</label>
        <div class="chip-row" id="f-style-color">
          ${LETTER_COLOR_OPTIONS.map((c) => `<button type="button" data-color-swatch="${c}" style="width:26px;height:26px;border-radius:50%;background:${c};border:2px solid transparent;cursor:pointer;padding:0"></button>`).join('')}
        </div>
      </div>
      <div style="margin-top:12px">
        <label class="muted" style="font-weight:700;font-size:0.8rem;display:block;margin-bottom:6px">Fundo</label>
        <div class="chip-row" id="f-style-bg">
          ${Object.entries(LETTER_BG_OPTIONS).map(([k, o]) => `<button type="button" class="tab" data-bg="${k}">${o.label}</button>`).join('')}
        </div>
      </div>
      <div style="margin-top:12px">
        <label class="muted" style="font-weight:700;font-size:0.8rem;display:block;margin-bottom:6px">Borda</label>
        <div class="chip-row" id="f-style-border">
          ${Object.entries(LETTER_BORDER_OPTIONS).map(([k, o]) => `<button type="button" class="tab" data-border="${k}">${o.label}</button>`).join('')}
        </div>
      </div>
      <div id="f-style-preview" style="margin-top:14px"></div>
    </details>

    <div class="modal-actions">
      <button class="btn btn-ghost" id="f-cancel">Cancelar</button>
      <button class="btn btn-primary btn-block" id="f-save">Salvar carta</button>
    </div>
  `, {
    onMount: (modal) => {
      const reviewEl = modal.querySelector('#f-review');
      const quoteEl = modal.querySelector('#f-quote');
      const pageEl = modal.querySelector('#f-quote-page');
      const favEl = modal.querySelector('#f-fav');
      const previewEl = modal.querySelector('#f-style-preview');

      const renderPreview = () => {
        previewEl.innerHTML = letterHtml({
          review_text: reviewEl.value.trim() || 'Sua carta vai aparecer assim...',
          review_quote: '', review_style: JSON.stringify(styleState),
        }, state.currentUser.name, recipient);
      };

      // salva um rascunho automático a cada digitada, pra nunca mais perder o que foi escrito
      // (mesmo se a aba fechar ou a janela do BBB cair antes de clicar em Salvar).
      const persistDraft = () => saveDraft(userBook, {
        text: reviewEl.value, quote: quoteEl.value, page: pageEl.value,
        rating, isPublic, fav: favEl.checked, style: styleState, canvaUrl: canvaVal,
      });
      [reviewEl, quoteEl, pageEl].forEach((el) => el.addEventListener('input', () => { persistDraft(); renderPreview(); }));
      favEl.addEventListener('change', persistDraft);

      const canvaUrlEl = modal.querySelector('#f-canva-url');
      const canvaFileEl = modal.querySelector('#f-canva-file');
      const canvaPreviewEl = modal.querySelector('#f-canva-preview');
      canvaUrlEl.addEventListener('input', () => { canvaVal = canvaUrlEl.value.trim(); persistDraft(); });
      canvaFileEl.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        try {
          if (file.type === 'application/pdf') {
            canvaVal = await fileToDataUrl(file);
            canvaPreviewEl.innerHTML = `<p class="muted mt-0" style="font-size:0.8rem">📄 PDF selecionado: ${escapeHtml(file.name)}</p>`;
          } else {
            canvaVal = await fileToResizedDataUrl(file, 1000, 0.85);
            canvaPreviewEl.innerHTML = `<img src="${canvaVal}" style="width:120px;border-radius:10px;margin-top:4px;box-shadow:var(--shadow-card)"/>`;
          }
          canvaUrlEl.value = '';
          canvaUrlEl.disabled = true;
          persistDraft();
        } catch (err) { toast(err.message); }
      });

      setupAiLetterHelper(modal, userBook, reviewEl, () => { persistDraft(); renderPreview(); });

      modal.querySelector('#f-cancel').onclick = closeModal;
      const visBtns = modal.querySelectorAll('[data-visibility]');
      const paintVisibility = () => visBtns.forEach((b) => b.classList.toggle('active', (b.dataset.visibility === 'public') === isPublic));
      paintVisibility();
      visBtns.forEach((btn) => {
        btn.onclick = () => { isPublic = btn.dataset.visibility === 'public'; paintVisibility(); persistDraft(); };
      });
      modal.querySelectorAll('.star').forEach((star) => {
        star.onclick = () => {
          rating = Number(star.dataset.value);
          modal.querySelectorAll('.star').forEach((s) => {
            s.classList.toggle('filled', Number(s.dataset.value) <= rating);
            s.textContent = Number(s.dataset.value) <= rating ? '★' : '☆';
          });
          persistDraft();
        };
      });

      const paintStylePickers = () => {
        modal.querySelectorAll('[data-font]').forEach((b) => b.classList.toggle('active', b.dataset.font === styleState.font));
        modal.querySelectorAll('[data-bg]').forEach((b) => b.classList.toggle('active', b.dataset.bg === styleState.bg));
        modal.querySelectorAll('[data-border]').forEach((b) => b.classList.toggle('active', b.dataset.border === styleState.border));
        modal.querySelectorAll('[data-color-swatch]').forEach((b) => { b.style.borderColor = b.dataset.colorSwatch === styleState.color ? '#2B2438' : 'transparent'; });
      };
      paintStylePickers();
      renderPreview();
      modal.querySelectorAll('[data-font]').forEach((b) => { b.onclick = () => { styleState.font = b.dataset.font; paintStylePickers(); persistDraft(); renderPreview(); }; });
      modal.querySelectorAll('[data-bg]').forEach((b) => { b.onclick = () => { styleState.bg = b.dataset.bg; paintStylePickers(); persistDraft(); renderPreview(); }; });
      modal.querySelectorAll('[data-border]').forEach((b) => { b.onclick = () => { styleState.border = b.dataset.border; paintStylePickers(); persistDraft(); renderPreview(); }; });
      modal.querySelectorAll('[data-color-swatch]').forEach((b) => {
        b.onclick = () => {
          styleState.color = styleState.color === b.dataset.colorSwatch ? undefined : b.dataset.colorSwatch;
          paintStylePickers(); persistDraft(); renderPreview();
        };
      });

      modal.querySelector('#f-save').onclick = async () => {
        try {
          const pv = pageEl.value;
          const { user_book } = await api.patch(`/user-books/${userBook.id}`, {
            rating,
            review_text: reviewEl.value,
            review_quote: quoteEl.value,
            review_page: pv ? Number(pv) : null,
            review_public: isPublic ? 1 : 0,
            favorite: favEl.checked ? 1 : 0,
            review_style: JSON.stringify(styleState),
            canva_url: canvaVal,
          });
          clearDraft(userBook);
          closeModal();
          toast('Carta salva! 💌');
          onDone && onDone(user_book);
        } catch (e) { toast(e.message); }
      };
    },
  });
}

// Liga o bloco "✨ Deixar a IA ajudar a escrever" dentro do modal da carta: grava um áudio,
// manda pro servidor (que fala com o Gemini) e enche o campo de texto com o rascunho.
function setupAiLetterHelper(modal, userBook, reviewEl, onDraftApplied) {
  const body = modal.querySelector('#ai-helper-body');
  if (!body) return;

  checkAiStatus().then((enabled) => {
    if (!enabled) {
      body.innerHTML = `<p class="muted mt-0" style="font-size:0.82rem">A ajuda de IA ainda não foi configurada nesse app (falta uma chave da API). Sem problema, é só escrever direto ali em cima.</p>`;
      return;
    }
    if (!isRecordingSupported()) {
      body.innerHTML = `<p class="muted mt-0" style="font-size:0.82rem">Esse navegador não deixa gravar áudio por aqui — tenta pelo Chrome/Safari do celular.</p>`;
      return;
    }

    body.innerHTML = `
      <p class="muted mt-0" style="font-size:0.82rem">Grava você falando o que achou do livro, sem se preocupar em organizar — a IA transcreve e escreve a carta pra você revisar antes de salvar.</p>
      <div class="chip-row" style="align-items:center">
        <button type="button" class="btn btn-soft btn-sm" id="ai-record-btn">🎙️ Gravar</button>
        <span class="muted" id="ai-record-timer" style="display:none;font-weight:700"></span>
      </div>
      <div id="ai-record-preview" style="margin-top:10px"></div>
    `;

    let recorder = null;
    let startedAt = 0;
    let timerInterval = null;
    const recordBtn = body.querySelector('#ai-record-btn');
    const timerEl = body.querySelector('#ai-record-timer');
    const previewEl = body.querySelector('#ai-record-preview');

    recordBtn.onclick = async () => {
      if (!recorder) {
        try {
          recorder = await startRecording();
        } catch (e) { toast(e.message); return; }
        startedAt = Date.now();
        recordBtn.textContent = '⏹️ Parar';
        timerEl.style.display = 'inline';
        timerInterval = setInterval(() => {
          const secs = Math.floor((Date.now() - startedAt) / 1000);
          timerEl.textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
        }, 300);
        return;
      }
      const { blob, format } = await recorder.stop();
      recorder = null;
      clearInterval(timerInterval);
      timerEl.style.display = 'none';
      recordBtn.textContent = '🎙️ Gravar de novo';

      const url = URL.createObjectURL(blob);
      previewEl.innerHTML = `
        <audio controls src="${url}" style="width:100%;margin-bottom:8px"></audio>
        <button type="button" class="btn btn-primary btn-sm" id="ai-generate-btn">✨ Gerar carta com isso</button>
      `;
      previewEl.querySelector('#ai-generate-btn').onclick = async () => {
        const genBtn = previewEl.querySelector('#ai-generate-btn');
        genBtn.disabled = true;
        genBtn.textContent = '⏳ Escrevendo (pode levar uns segundos)...';
        try {
          const bookId = userBook.book_id || userBook.book?.id;
          const draft = await draftLetterFromAudio(blob, format, bookId);
          if (!reviewEl.value.trim() || confirm('Já tem um texto na carta — substituir pelo rascunho da IA?')) {
            reviewEl.value = draft;
            onDraftApplied && onDraftApplied();
          }
          toast('Rascunho gerado! Dá uma revisada antes de salvar. ✨');
        } catch (e) {
          toast(e.message);
        } finally {
          genBtn.disabled = false;
          genBtn.textContent = '✨ Gerar carta com isso';
        }
      };
    };
  });
}

export async function deleteReview(userBook, onDone) {
  if (!confirm('Excluir sua carta desse livro? A nota e o favorito também vão ser apagados.')) return;
  try {
    await api.patch(`/user-books/${userBook.id}`, {
      review_text: '', review_quote: '', review_page: null, review_style: '', canva_url: '', rating: null, favorite: 0,
    });
    clearDraft(userBook);
    toast('Carta excluída.');
    onDone && onDone();
  } catch (e) { toast(e.message); }
}

export function openGoalModal(currentTarget, onDone) {
  openModal(`
    <h3>🎯 Meta de leitura ${new Date().getFullYear()}</h3>
    <div class="field">
      <label>Quantos livros você quer ler este ano?</label>
      <input type="number" id="f-target" min="1" value="${currentTarget || 20}" />
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="f-cancel">Cancelar</button>
      <button class="btn btn-primary btn-block" id="f-save">Salvar meta</button>
    </div>
  `, {
    onMount: (modal) => {
      modal.querySelector('#f-cancel').onclick = closeModal;
      modal.querySelector('#f-save').onclick = async () => {
        const target = Number(modal.querySelector('#f-target').value || 0);
        if (!target) return toast('Informe um número válido');
        try {
          const { goal } = await api.post('/goals', { year: new Date().getFullYear(), target_books: target });
          closeModal();
          toast('Meta definida!');
          onDone && onDone(goal);
        } catch (e) { toast(e.message); }
      };
    },
  });
}

export function openEditProfileModal(onDone) {
  const u = state.currentUser;
  const colors = ['#C9A9E9', '#F4B6C2', '#9AD1D4', '#F1B94B', '#8FBFAE', '#6B4E71'];
  openModal(`
    <h3>👤 Editar perfil</h3>
    <div class="field"><label>Nome</label><input id="f-name" value="${escapeHtml(u.name)}" /></div>
    <div class="field"><label>@usuário</label><input id="f-username" value="${escapeHtml(u.username)}" /></div>
    <div class="field"><label>Bio</label><textarea id="f-bio">${escapeHtml(u.bio || '')}</textarea></div>
    <div class="field"><label>URL da foto de perfil (opcional)</label><input id="f-avatar" value="${escapeHtml(u.avatar_url || '')}" placeholder="https://..." /></div>
    <div class="field">
      <label>Cor do avatar (se não tiver foto)</label>
      <div class="chip-row">
        ${colors.map((c) => `<button type="button" data-color="${c}" style="width:30px;height:30px;border-radius:50%;border:2px solid ${c === u.avatar_color ? '#2B2438' : 'transparent'};background:${c};cursor:pointer"></button>`).join('')}
      </div>
    </div>
    <div class="field"><label>Nova senha (deixe em branco para manter a atual)</label><input id="f-password" type="password" placeholder="••••••••" /></div>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="f-cancel">Cancelar</button>
      <button class="btn btn-primary btn-block" id="f-save">Salvar</button>
    </div>
  `, {
    onMount: (modal) => {
      let selectedColor = u.avatar_color;
      modal.querySelector('#f-cancel').onclick = closeModal;
      modal.querySelectorAll('[data-color]').forEach((btn) => {
        btn.onclick = () => {
          selectedColor = btn.dataset.color;
          modal.querySelectorAll('[data-color]').forEach((b) => { b.style.borderColor = 'transparent'; });
          btn.style.borderColor = '#2B2438';
        };
      });
      modal.querySelector('#f-save').onclick = async () => {
        try {
          const { user } = await api.patch('/users/me', {
            name: modal.querySelector('#f-name').value.trim(),
            username: modal.querySelector('#f-username').value.trim(),
            bio: modal.querySelector('#f-bio').value,
            avatar_url: modal.querySelector('#f-avatar').value.trim(),
            avatar_color: selectedColor,
          });
          state.currentUser = user;
          const newPassword = modal.querySelector('#f-password').value;
          if (newPassword) {
            await api.patch('/users/me/password', { password: newPassword });
          }
          closeModal();
          toast('Perfil atualizado!');
          onDone && onDone(user);
        } catch (e) { toast(e.message); }
      };
    },
  });
}

export function openAddBookModal(onAdded) {
  openModal(`
    <h3>➕ Adicionar livro</h3>
    <div class="field">
      <input id="f-search" placeholder="Buscar por título ou autor..." autofocus />
    </div>
    <div id="f-results"><p class="muted">Digite para buscar ✨</p></div>
    <hr class="divider"/>
    <button class="link-btn" id="f-manual">Prefiro cadastrar manualmente</button>
  `, {
    onMount: (modal) => {
      const resultsEl = modal.querySelector('#f-results');
      const input = modal.querySelector('#f-search');
      let debounce;
      input.addEventListener('input', () => {
        clearTimeout(debounce);
        const q = input.value.trim();
        if (!q) { resultsEl.innerHTML = '<p class="muted">Digite para buscar ✨</p>'; return; }
        debounce = setTimeout(async () => {
          resultsEl.innerHTML = '<p class="muted"><span class="spin">⏳</span> buscando...</p>';
          try {
            const { results, warning } = await api.get(`/books/search?q=${encodeURIComponent(q)}`);
            if (!results.length) {
              resultsEl.innerHTML = `<p class="muted">Nada encontrado. ${warning ? escapeHtml(warning) : 'Tente cadastrar manualmente abaixo.'}</p>`;
              return;
            }
            resultsEl.innerHTML = (warning ? `<p class="muted">${escapeHtml(warning)}</p>` : '') + results.map((r, i) => `
              <div class="search-result" data-idx="${i}">
                ${bookCoverHtml(r)}
                <div>
                  <div class="book-title">${escapeHtml(r.title)}</div>
                  <div class="book-author">${escapeHtml(r.author || 'Autor desconhecido')}</div>
                  ${r.total_pages ? `<div class="muted">${r.total_pages} páginas</div>` : ''}
                </div>
              </div>`).join('');
            resultsEl.querySelectorAll('.search-result').forEach((elm) => {
              elm.onclick = () => openStatusPickerForBook(results[Number(elm.dataset.idx)], onAdded);
            });
          } catch (e) {
            resultsEl.innerHTML = `<p class="muted">Busca indisponível agora. Tente cadastrar manualmente abaixo.</p>`;
          }
        }, 400);
      });
      modal.querySelector('#f-manual').onclick = () => openManualBookForm(onAdded);
    },
  });
}

function openManualBookForm(onAdded) {
  let pickedDataUrl = '';
  openModal(`
    <h3>✍️ Cadastrar livro manualmente</h3>
    <div class="field"><label>Título</label><input id="f-title" /></div>
    <div class="field"><label>Autor</label><input id="f-author" /></div>
    <div class="field"><label>Total de páginas</label><input id="f-pages" type="number" min="0" /></div>
    <div class="field">
      <label>Escolher uma foto da capa (opcional)</label>
      <input type="file" accept="image/*" id="f-cover-file" />
      <div id="f-cover-preview"></div>
    </div>
    <div class="field">
      <label>Ou cole o link de uma imagem</label>
      <input id="f-cover" placeholder="https://..." />
      <button type="button" class="link-btn" id="f-find-cover" style="margin-top:6px">🔍 Buscar capa automaticamente</button>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="f-cancel">Cancelar</button>
      <button class="btn btn-primary btn-block" id="f-next">Continuar</button>
    </div>
  `, {
    onMount: (modal) => {
      modal.querySelector('#f-cancel').onclick = closeModal;
      modal.querySelector('#f-find-cover').onclick = async () => {
        const title = modal.querySelector('#f-title').value.trim();
        const author = modal.querySelector('#f-author').value.trim();
        if (!title) return toast('Informe o título primeiro');
        const btn = modal.querySelector('#f-find-cover');
        const originalLabel = btn.textContent;
        btn.disabled = true;
        btn.textContent = '⏳ Buscando...';
        try {
          // Primeiro tenta achar automaticamente na Google Books/Open Library (mesma busca
          // usada no fluxo principal de adicionar livro) — só abre a busca manual do Google
          // Imagens se isso não encontrar nada.
          const q = `${title} ${author}`.trim();
          const { results } = await api.get(`/books/search?q=${encodeURIComponent(q)}`);
          const match = (results || [])[0];
          if (!match || (!match.cover_url && !match.total_pages)) throw new Error('sem resultado automático');
          if (match.cover_url) {
            pickedDataUrl = '';
            modal.querySelector('#f-cover').value = match.cover_url;
            modal.querySelector('#f-cover').disabled = false;
            modal.querySelector('#f-cover-preview').innerHTML = `<img src="${match.cover_url}" style="width:90px;border-radius:10px;margin-top:8px;box-shadow:var(--shadow-card)"/>`;
          }
          if (match.total_pages && !modal.querySelector('#f-pages').value) {
            modal.querySelector('#f-pages').value = match.total_pages;
          }
          toast(match.cover_url ? 'Capa encontrada automaticamente! ✨ Confira e ajuste se quiser.' : 'Achamos dados do livro, mas sem capa — busque manualmente abaixo.');
        } catch (e) {
          const q = encodeURIComponent(`capa livro ${title} ${author}`.trim());
          window.open(`https://www.google.com/search?tbm=isch&q=${q}`, '_blank');
          toast('Não achamos automaticamente. Clique com o botão direito na imagem → "Copiar link da imagem" e cole aqui.');
        } finally {
          btn.disabled = false;
          btn.textContent = originalLabel;
        }
      };
      modal.querySelector('#f-cover-file').onchange = async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        try {
          pickedDataUrl = await fileToResizedDataUrl(file);
          modal.querySelector('#f-cover-preview').innerHTML = `<img src="${pickedDataUrl}" style="width:90px;border-radius:10px;margin-top:8px;box-shadow:var(--shadow-card)"/>`;
          modal.querySelector('#f-cover').value = '';
          modal.querySelector('#f-cover').disabled = true;
        } catch (err) { toast(err.message); }
      };
      modal.querySelector('#f-next').onclick = () => {
        const title = modal.querySelector('#f-title').value.trim();
        if (!title) return toast('Informe pelo menos o título');
        const book = {
          title,
          author: modal.querySelector('#f-author').value.trim(),
          total_pages: Number(modal.querySelector('#f-pages').value || 0),
          cover_url: pickedDataUrl || modal.querySelector('#f-cover').value.trim(),
        };
        openStatusPickerForBook(book, onAdded);
      };
    },
  });
}

function openStatusPickerForBook(book, onAdded) {
  openModal(`
    <h3>${escapeHtml(book.title)}</h3>
    <p class="muted mt-0">${escapeHtml(book.author || '')}</p>
    <div class="field">
      <label>Onde esse livro entra na sua estante?</label>
      <div class="chip-row">
        ${Object.entries(STATUS_META).map(([k, m]) => `<button type="button" class="tab" data-status="${k}">${m.emoji} ${m.label}</button>`).join('')}
      </div>
    </div>
    <div class="field" id="f-page-field" style="display:none">
      <label>Página atual</label>
      <input id="f-currentpage" type="number" min="0" value="0" />
    </div>
    <div class="modal-actions" id="f-confirm-wrap" style="display:none">
      <button class="btn btn-primary btn-block" id="f-confirm-page">Adicionar à estante</button>
    </div>
  `, {
    onMount: (modal) => {
      let chosen = null;
      const pageField = modal.querySelector('#f-page-field');
      const confirmBtn = modal.querySelector('#f-confirm-page');
      const confirmWrap = modal.querySelector('#f-confirm-wrap');
      modal.querySelectorAll('[data-status]').forEach((btn) => {
        btn.onclick = () => {
          chosen = btn.dataset.status;
          modal.querySelectorAll('[data-status]').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          if (chosen === 'lendo') {
            pageField.style.display = 'block';
            confirmWrap.style.display = 'flex';
          } else {
            pageField.style.display = 'none';
            saveUserBook(book, chosen, 0, onAdded);
          }
        };
      });
      confirmBtn.onclick = () => {
        saveUserBook(book, chosen || 'lendo', Number(modal.querySelector('#f-currentpage').value || 0), onAdded);
      };
    },
  });
}

async function saveUserBook(book, status, currentPage, onAdded) {
  try {
    const { user_book } = await api.post('/user-books', { book, status, current_page: currentPage });
    closeModal();
    toast('Livro adicionado à sua estante!');
    onAdded && onAdded(user_book);
  } catch (e) {
    toast(e.message);
  }
}

export function openAddCoverModal(book, onDone) {
  let pickedDataUrl = '';
  openModal(`
    <h3>🖼️ Adicionar capa</h3>
    <p class="muted mt-0">${escapeHtml(book.title)}</p>
    <div class="field">
      <label>Escolher uma foto do celular/computador</label>
      <input type="file" accept="image/*" id="f-cover-file" />
      <div id="f-cover-preview"></div>
    </div>
    <div class="field">
      <label>Ou cole o link de uma imagem</label>
      <input id="f-cover-url" placeholder="https://..." />
      <button type="button" class="link-btn" id="f-find-cover" style="margin-top:6px">🔍 Buscar capa automaticamente</button>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="f-cancel">Cancelar</button>
      <button class="btn btn-primary btn-block" id="f-save">Salvar capa</button>
    </div>
  `, {
    onMount: (modal) => {
      modal.querySelector('#f-cancel').onclick = closeModal;
      modal.querySelector('#f-find-cover').onclick = async () => {
        const btn = modal.querySelector('#f-find-cover');
        const originalLabel = btn.textContent;
        btn.disabled = true;
        btn.textContent = '⏳ Buscando...';
        try {
          const q = `${book.title} ${book.author || ''}`.trim();
          const { results } = await api.get(`/books/search?q=${encodeURIComponent(q)}`);
          const match = (results || [])[0];
          if (!match || !match.cover_url) throw new Error('sem resultado automático');
          modal.querySelector('#f-cover-url').value = match.cover_url;
          modal.querySelector('#f-cover-url').disabled = false;
          modal.querySelector('#f-cover-preview').innerHTML = `<img src="${match.cover_url}" style="width:90px;border-radius:10px;margin-top:8px;box-shadow:var(--shadow-card)"/>`;
          toast('Capa encontrada automaticamente! ✨ Confira e salve se estiver certa.');
        } catch (e) {
          const q = encodeURIComponent(`capa livro ${book.title} ${book.author || ''}`.trim());
          window.open(`https://www.google.com/search?tbm=isch&q=${q}`, '_blank');
          toast('Não achamos automaticamente. Clique com o botão direito na imagem → "Copiar link da imagem" e cole aqui.');
        } finally {
          btn.disabled = false;
          btn.textContent = originalLabel;
        }
      };
      modal.querySelector('#f-cover-file').onchange = async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        try {
          pickedDataUrl = await fileToResizedDataUrl(file);
          modal.querySelector('#f-cover-preview').innerHTML = `<img src="${pickedDataUrl}" style="width:90px;border-radius:10px;margin-top:8px;box-shadow:var(--shadow-card)"/>`;
          modal.querySelector('#f-cover-url').value = '';
          modal.querySelector('#f-cover-url').disabled = true;
        } catch (err) { toast(err.message); }
      };
      modal.querySelector('#f-save').onclick = async () => {
        const coverUrl = pickedDataUrl || modal.querySelector('#f-cover-url').value.trim();
        if (!coverUrl) return toast('Escolha uma foto ou cole o link de uma imagem primeiro');
        try {
          await api.patch(`/books/${book.id}`, { cover_url: coverUrl });
          closeModal();
          toast('Capa adicionada! ✨');
          onDone && onDone();
        } catch (e) { toast(e.message); }
      };
    },
  });
}

export function openEditBookModal(book, onDone) {
  openModal(`
    <h3>✏️ Editar informações do livro</h3>
    <p class="muted mt-0">Isso vale pras duas — é o cadastro do livro, não da sua leitura.</p>
    <div class="field"><label>Título</label><input id="f-title" value="${escapeHtml(book.title)}" /></div>
    <div class="field"><label>Autor</label><input id="f-author" value="${escapeHtml(book.author || '')}" /></div>
    <div class="field"><label>Total de páginas</label><input id="f-pages" type="number" min="0" value="${book.total_pages || ''}" /></div>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="f-cancel">Cancelar</button>
      <button class="btn btn-primary btn-block" id="f-save">Salvar</button>
    </div>
  `, {
    onMount: (modal) => {
      modal.querySelector('#f-cancel').onclick = closeModal;
      modal.querySelector('#f-save').onclick = async () => {
        const title = modal.querySelector('#f-title').value.trim();
        if (!title) return toast('O título não pode ficar vazio');
        try {
          await api.patch(`/books/${book.id}`, {
            title,
            author: modal.querySelector('#f-author').value.trim(),
            total_pages: Number(modal.querySelector('#f-pages').value || 0),
          });
          closeModal();
          toast('Informações atualizadas!');
          onDone && onDone();
        } catch (e) { toast(e.message); }
      };
    },
  });
}


// Indicar um livro pra amiga, com um bilhetinho opcional (o 🎤 aparece no bilhete também).
export function openRecommendModal(book, friend, onDone) {
  openModal(`
    <h3>💌 Indicar pra ${escapeHtml(friend.name)}</h3>
    <p class="muted mt-0">${escapeHtml(book.title || '')}${book.author ? ` · ${escapeHtml(book.author)}` : ''}</p>
    <div class="field">
      <label>Bilhetinho (opcional)</label>
      <textarea id="f-text" maxlength="500" placeholder="Você PRECISA ler isso, confia 😭"></textarea>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="f-cancel">Cancelar</button>
      <button class="btn btn-primary btn-block" id="f-save">Enviar indicação</button>
    </div>
  `, {
    onMount: (modal) => {
      modal.querySelector('#f-cancel').onclick = closeModal;
      const saveBtn = modal.querySelector('#f-save');
      saveBtn.onclick = async () => {
        saveBtn.disabled = true;
        try {
          await api.post('/recommendations', { book_id: book.id, to_user_id: friend.id, note: modal.querySelector('#f-text').value.trim() });
          closeModal();
          toast(`Indicação enviada pra ${friend.name}! 💌`);
          onDone && onDone();
        } catch (e) {
          toast(e.message);
          saveBtn.disabled = false;
        }
      };
    },
  });
}

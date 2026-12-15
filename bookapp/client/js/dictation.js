// dictation.js — botão 🎤 pra falar em vez de digitar (comentários, diário e carta).
// Usa o reconhecimento de voz do próprio navegador (Chrome/Android, Safari/iPhone, Edge),
// então não precisa de nenhuma chave nem servidor extra. Onde o navegador não suporta, o
// botão simplesmente não aparece — e o microfone do próprio teclado do celular continua
// funcionando normalmente.
import { toast } from './components.js';

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

// Campos que ganham o botão de microfone.
const TARGETS = '[data-comment-input], [data-review-comment-input], textarea#f-text, textarea#f-review';

export function isDictationSupported() {
  return Boolean(SpeechRecognition);
}

let active = null; // { el, btn, rec, stopRequested }

function setListening(btn, on) {
  btn.classList.toggle('listening', on);
  btn.textContent = on ? '⏹' : '🎤';
  btn.title = on ? 'Parar de ouvir' : 'Falar em vez de digitar';
  btn.setAttribute('aria-pressed', on ? 'true' : 'false');
}

function stop() {
  if (!active) return;
  active.stopRequested = true;
  try { active.rec.stop(); } catch (e) { /* noop */ }
  setListening(active.btn, false);
  active = null;
}

function start(el, btn) {
  if (active) {
    const same = active.el === el;
    stop();
    if (same) return; // tocar de novo no mesmo botão = parar
  }

  // O texto que já estava no campo fica; o que for falado entra depois dele.
  let base = el.value;
  const session = { el, btn, rec: null, stopRequested: false };

  const begin = () => {
    const rec = new SpeechRecognition();
    rec.lang = 'pt-BR';
    rec.interimResults = true; // vai mostrando as palavras enquanto a pessoa fala
    // Uma frase por vez e religa sozinho ao final — mais estável no Android do que o modo
    // contínuo (que às vezes repete palavras).
    rec.continuous = false;
    session.rec = rec;
    let finalText = '';

    rec.onresult = (e) => {
      let interim = '';
      finalText = '';
      for (let i = 0; i < e.results.length; i += 1) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalText += t; else interim += t;
      }
      const spoken = (finalText + interim).trim();
      const sep = base && !/\s$/.test(base) && spoken ? ' ' : '';
      el.value = base + sep + spoken;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };

    rec.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      session.stopRequested = true;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        toast('🎤 Libere o microfone para o BBB nas configurações do navegador.');
      } else if (e.error === 'network') {
        toast('🎤 O reconhecimento de voz precisa de internet.');
      } else {
        toast('🎤 Não consegui ouvir agora. Tente de novo.');
      }
    };

    rec.onend = () => {
      // guarda o que já foi reconhecido e, se a pessoa não mandou parar, continua ouvindo
      const spoken = finalText.trim();
      if (spoken) {
        const sep = base && !/\s$/.test(base) ? ' ' : '';
        base = base + sep + spoken;
        el.value = base;
      }
      if (!session.stopRequested && active === session && el.isConnected) {
        try { begin(); return; } catch (e) { /* cai pro encerramento abaixo */ }
      }
      if (active === session) { setListening(btn, false); active = null; }
    };

    rec.start();
  };

  try {
    active = session;
    setListening(btn, true);
    begin();
    el.focus({ preventScroll: true });
  } catch (e) {
    active = null;
    setListening(btn, false);
    toast('🎤 Não foi possível usar o microfone aqui.');
  }
}

function addButton(el) {
  if (el.dataset.dictation) return;
  el.dataset.dictation = '1';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'icon-btn dictate-btn';
  setListening(btn, false);
  btn.onclick = (e) => { e.preventDefault(); start(el, btn); };

  if (el.tagName === 'TEXTAREA') {
    // textarea do diário/carta: botão numa linha logo abaixo, com texto explicando
    const row = document.createElement('div');
    row.className = 'dictate-row';
    const label = document.createElement('span');
    label.className = 'muted';
    label.textContent = 'Toque no microfone e fale — o texto aparece aqui em cima.';
    row.append(btn, label);
    el.insertAdjacentElement('afterend', row);
  } else {
    // campo de comentário: microfone entre o campo e o botão de enviar
    el.insertAdjacentElement('afterend', btn);
  }
}

function scan(root) {
  if (!root.querySelectorAll) return;
  if (root.matches && root.matches(TARGETS)) addButton(root);
  root.querySelectorAll(TARGETS).forEach(addButton);
}

// Fica de olho na tela: toda vez que aparece um campo novo (tela recarregada, modal aberto),
// ele ganha o microfone automaticamente. Também para de ouvir se o campo sumir da tela.
export function initDictation() {
  if (!isDictationSupported()) return;
  scan(document.body);
  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) m.addedNodes.forEach((n) => { if (n.nodeType === 1) scan(n); });
    if (active && !active.el.isConnected) stop();
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

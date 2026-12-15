// ai.js — grava a voz de quem está escrevendo a carta e pede pra IA (Gemini) organizar
// isso num texto de carta carinhosa, que entra no campo de texto pra ela revisar antes
// de salvar. Nada é enviado sem a pessoa apertar o botão de gravar/gerar.
import { api } from './api.js';

export function isRecordingSupported() {
  return Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
}

// Pega o primeiro formato de áudio que o navegador sabe gravar (varia entre
// Chrome/Firefox — geralmente webm — e Safari/iOS, que geralmente só aceita mp4).
function pickMimeType() {
  const candidates = [
    'audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/ogg',
  ];
  return candidates.find((c) => window.MediaRecorder.isTypeSupported?.(c)) || '';
}

function mimeToFormat(mimeType) {
  if (mimeType.includes('webm')) return 'webm';
  if (mimeType.includes('mp4')) return 'mp4';
  if (mimeType.includes('ogg')) return 'ogg';
  if (mimeType.includes('wav')) return 'wav';
  return 'webm';
}

// Cria um gravador controlável. Uso:
//   const rec = await startRecording();
//   ... (depois) ...
//   const { blob, format } = await rec.stop();
export async function startRecording() {
  if (!isRecordingSupported()) throw new Error('Seu navegador não suporta gravar áudio.');
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const mimeType = pickMimeType();
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
  const chunks = [];
  recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
  const stopPromise = new Promise((resolve) => {
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' });
      resolve({ blob, format: mimeToFormat(recorder.mimeType || mimeType || 'audio/webm') });
    };
  });
  recorder.start();
  return {
    stop: () => { recorder.stop(); return stopPromise; },
    cancel: () => { recorder.onstop = () => stream.getTracks().forEach((t) => t.stop()); recorder.stop(); },
  };
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não consegui processar o áudio gravado.'));
    reader.onload = () => {
      // reader.result é algo como "data:audio/webm;base64,AAAA..." — só queremos a parte depois da vírgula.
      const base64 = String(reader.result).split(',')[1] || '';
      resolve(base64);
    };
    reader.readAsDataURL(blob);
  });
}

export async function checkAiStatus() {
  try {
    const { enabled } = await api.get('/ai/status');
    return enabled;
  } catch (e) {
    return false;
  }
}

// O celular grava em webm (Android/Chrome) ou m4a (iPhone), mas a lista oficial de formatos
// que o Gemini aceita é WAV, MP3, AIFF, AAC, OGG e FLAC — webm e m4a às vezes eram recusados e
// a carta não saía. Por isso, antes de mandar, convertemos o áudio pra WAV (mono, 16 kHz — a
// mesma qualidade que o Gemini usa internamente, então não perde nada e fica leve).
async function toWav16k(blob) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!Ctx || !OfflineCtx) throw new Error('sem suporte a conversão de áudio');
  const ctx = new Ctx();
  let decoded;
  try {
    decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
  } finally {
    try { ctx.close(); } catch (e) { /* noop */ }
  }
  const rate = 16000;
  const length = Math.max(1, Math.ceil(decoded.duration * rate));
  const offline = new OfflineCtx(1, length, rate);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start();
  const rendered = await offline.startRendering();
  const samples = rendered.getChannelData(0);

  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeStr = (off, str) => { for (let i = 0; i < str.length; i += 1) view.setUint8(off + i, str.charCodeAt(i)); };
  writeStr(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); writeStr(8, 'WAVE');
  writeStr(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  writeStr(36, 'data'); view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i += 1) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

export async function draftLetterFromAudio(blob, format, bookId) {
  let sendBlob = blob;
  let sendFormat = format;
  try {
    sendBlob = await toWav16k(blob);
    sendFormat = 'wav';
  } catch (e) {
    // se o navegador não conseguir converter, manda o original mesmo (às vezes funciona)
    console.warn('não deu pra converter o áudio pra WAV, mandando o original:', e);
  }
  const audio_base64 = await blobToBase64(sendBlob);
  const { text } = await api.post('/ai/draft-letter', { audio_base64, format: sendFormat, book_id: bookId });
  return text;
}

export async function draftLetterFromText(text, bookId) {
  const { text: draft } = await api.post('/ai/draft-letter', { text, book_id: bookId });
  return draft;
}

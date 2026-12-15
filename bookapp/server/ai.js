// ai.js — ajuda de IA pra escrever a carta: manda um áudio (ou texto solto) pro Gemini e
// pede pra ele organizar isso num texto de carta carinhosa, no formato "Querida [nome]...".
// Usa a API nativa do Gemini ("Interactions"), via fetch puro — sem precisar instalar
// nenhum pacote. (O endpoint compatível com OpenAI só aceita áudio em wav/mp3 — o que o
// navegador grava é webm/mp4, e só a API nativa aceita esses formatos direto.)
const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.8-flash';

export const aiEnabled = Boolean(process.env.GEMINI_API_KEY);

// mapeia o formato que o navegador grava pro mime type que a API do Gemini espera.
const MIME_BY_FORMAT = {
  webm: 'audio/webm',
  mp4: 'audio/m4a',
  m4a: 'audio/m4a',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  mp3: 'audio/mp3',
};

function buildPrompt({ bookTitle, bookAuthor, recipientName, authorName }) {
  return (
    `Você vai ajudar ${authorName || 'a pessoa'} a escrever uma carta pessoal sobre o livro ` +
    `"${bookTitle || 'um livro'}"${bookAuthor ? ` (de ${bookAuthor})` : ''}, endereçada a ` +
    `${recipientName || 'uma amiga'}.\n\n` +
    `Você vai receber um áudio (ou texto) com os pensamentos soltos e desorganizados de ` +
    `${authorName || 'quem está escrevendo'} sobre o livro. Sua tarefa:\n` +
    `1. Se for áudio, transcreva o que foi dito.\n` +
    `2. Reorganize em uma carta carinhosa e pessoal, no formato "Querida ${recipientName || '[nome]'}...".\n` +
    `3. Mantenha TODAS as opiniões, sentimentos e informações ditas — não invente nada que não foi falado.\n` +
    `4. Pode corrigir gramática, juntar frases soltas e deixar mais fluido, mas sem mudar o sentido nem o tom pessoal.\n` +
    `5. Termine com uma despedida carinhosa (ex: "Com carinho,").\n` +
    `6. Responda APENAS com o texto da carta em português — nada de comentários, explicações ou aspas em volta.`
  );
}

// Acha o texto gerado dentro da resposta da API de Interactions — ele vem dentro de uma
// lista de "steps" (pode ter mais de um, ex: se o modelo "pensar" em etapas), então
// procuramos o step de saída e o pedaço de conteúdo do tipo texto.
function extractOutputText(interaction) {
  const steps = interaction?.steps || [];
  for (const step of steps) {
    if (step.type !== 'model_output') continue;
    const textPart = (step.content || []).find((c) => c.type === 'text');
    if (textPart?.text) return textPart.text;
  }
  // formatos alternativos de resposta (versão antiga da API / atalho), por garantia
  if (typeof interaction?.output_text === 'string' && interaction.output_text) return interaction.output_text;
  const outputs = interaction?.outputs || [];
  for (let i = outputs.length - 1; i >= 0; i -= 1) {
    if (outputs[i]?.type === 'text' && outputs[i].text) return outputs[i].text;
  }
  return null;
}

// Traduz o erro técnico do Gemini numa frase que dá pra entender no celular.
function friendlyError(status, bodyText) {
  const t = (bodyText || '').toLowerCase();
  if (status === 400 && (t.includes('mime') || t.includes('audio') || t.includes('unsupported'))) {
    return 'A IA não aceitou o formato desse áudio. Tenta gravar de novo — se continuar, avisa.';
  }
  if (status === 400 && t.includes('api key')) return 'A chave da IA (GEMINI_API_KEY) no Render parece inválida.';
  if (status === 401 || status === 403) return 'A chave da IA (GEMINI_API_KEY) no Render foi recusada — pode ter expirado.';
  if (status === 404) return `O modelo de IA configurado (${GEMINI_MODEL}) não foi encontrado.`;
  if (status === 429) return 'A IA atingiu o limite de uso gratuito por agora. Tenta de novo daqui a alguns minutos.';
  if (status >= 500) return 'O Gemini está instável agora. Tenta de novo em um minutinho.';
  return `A IA respondeu com erro ${status}.`;
}

// context: { bookTitle, bookAuthor, recipientName, authorName }
// input: { text } OU { audioBase64, format } (format: 'webm' | 'mp3' | 'wav' | 'm4a' | 'ogg' etc.)
export async function draftLetterWithAI(context, input) {
  if (!aiEnabled) throw new Error('IA não configurada — defina GEMINI_API_KEY nas variáveis de ambiente.');

  const promptInput = [{ type: 'text', text: buildPrompt(context) }];
  if (input.audioBase64) {
    const mimeType = MIME_BY_FORMAT[input.format] || 'audio/webm';
    promptInput.push({ type: 'audio', data: input.audioBase64, mime_type: mimeType });
  } else if (input.text) {
    promptInput.push({ type: 'text', text: `Pensamentos soltos:\n${input.text}` });
  } else {
    throw new Error('informe audioBase64 ou text');
  }

  // O Gemini às vezes devolve 503 ("alta demanda") por uns instantes só — tenta de novo
  // sozinho um par de vezes antes de desistir, pra não precisar a pessoa clicar de novo.
  // Cada tentativa tem tempo máximo: antes, se o Gemini travasse, o botão ficava em
  // "Escrevendo..." pra sempre.
  const MAX_ATTEMPTS = 3;
  const TIMEOUT_MS = 90 * 1000;
  let res; let lastErrText = '';
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      res = await fetch(GEMINI_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': process.env.GEMINI_API_KEY,
        },
        body: JSON.stringify({ model: GEMINI_MODEL, input: promptInput }),
        signal: controller.signal,
      });
    } catch (e) {
      clearTimeout(timer);
      console.error(`[IA] tentativa ${attempt}: falha de conexão/tempo esgotado:`, e.name, e.message);
      // tempo esgotado: não adianta tentar de novo na hora (só faria a pessoa esperar o triplo)
      if (e.name === 'AbortError') {
        throw new Error('A IA demorou demais pra responder. Tenta um áudio mais curto ou tenta de novo.');
      }
      if (attempt === MAX_ATTEMPTS) throw new Error('Não consegui falar com a IA agora. Tenta de novo em um minutinho.');
      continue;
    }
    clearTimeout(timer);
    if (res.ok) break;
    lastErrText = await res.text().catch(() => '');
    // aparece nos "Logs" do Render — é por aqui que dá pra ver o motivo exato de um erro
    console.error(`[IA] tentativa ${attempt}: Gemini respondeu ${res.status} (modelo ${GEMINI_MODEL}, formato ${input.format || 'texto'}):`, lastErrText.slice(0, 500));
    const retriable = res.status === 503 || res.status === 429 || res.status === 500;
    if (!retriable || attempt === MAX_ATTEMPTS) {
      throw new Error(friendlyError(res.status, lastErrText));
    }
    await new Promise((r) => setTimeout(r, 1500 * attempt));
  }

  const interaction = await res.json();
  if (interaction.status && interaction.status !== 'completed') {
    throw new Error(`A IA não terminou de responder (status: ${interaction.status}) — tenta de novo.`);
  }
  const text = extractOutputText(interaction);
  if (!text) {
    console.error('[IA] resposta sem texto:', JSON.stringify(interaction).slice(0, 500));
    throw new Error('A IA não devolveu nenhum texto — tenta de novo.');
  }
  return text.trim();
}

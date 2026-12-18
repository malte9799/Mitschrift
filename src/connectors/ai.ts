/** KI in Mitschrift: Claude, OpenAI oder ein lokales Modell über Ollama. */
import Anthropic from '@anthropic-ai/sdk';
import { getConfig, type ProviderId } from './config';
import { netFetch, readJson } from './net';
import { getSecret } from './secrets';
import type { AiFile } from './material';

export const PROVIDERS: Record<ProviderId, string> = { anthropic: 'Claude', openai: 'OpenAI', ollama: 'Ollama (lokal)' };

export const CLAUDE_MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
];

/** Ein früherer Beitrag im Chat (nur Text). */
export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface AskOptions {
  system: string;
  /** Bisheriger Verlauf vor `prompt` – für den Chat im Assistenten. */
  history?: ChatTurn[];
  prompt: string;
  /** PDFs und Bilder aus der Notiz. */
  files?: AiFile[];
  signal: AbortSignal;
  /** Bekommt den bisher eingetroffenen Text. */
  onText: (soFar: string) => void;
}

const ollamaUrl = () => getConfig().ollamaUrl.replace(/\/+$/, '');

async function key(provider: 'anthropic' | 'openai') {
  const value = await getSecret(provider);
  if (!value) throw new Error(`Für ${PROVIDERS[provider]} ist noch kein API-Schlüssel hinterlegt („Verbinden“ in der Seitenleiste).`);
  return value;
}

/** Verfügbare Modelle – zugleich die Prüfung, ob Schlüssel bzw. Server funktionieren. */
export async function listModels(provider: ProviderId): Promise<string[]> {
  if (provider === 'anthropic') {
    const res = await netFetch('https://api.anthropic.com/v1/models', {
      headers: { 'x-api-key': await key('anthropic'), 'anthropic-version': '2023-06-01' },
    });
    await readJson(res, 'Claude');
    return CLAUDE_MODELS.map((m) => m.id);
  }
  if (provider === 'openai') {
    const res = await netFetch('https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${await key('openai')}` } });
    const json = await readJson<{ data: { id: string }[] }>(res, 'OpenAI');
    // Nur Text-Modelle anbieten.
    return json.data
      .map((m) => m.id)
      .filter((id) => /^(gpt|o\d|chatgpt)/.test(id) && !/(audio|realtime|image|tts|transcribe|search|instruct)/.test(id))
      .sort()
      .reverse();
  }
  const json = await readJson<{ models: { name: string }[] }>(await netFetch(`${ollamaUrl()}/api/tags`), 'Ollama');
  return json.models.map((m) => m.name);
}

/** Zeilenweise durch eine gestreamte Antwort. */
async function eachLine(res: Response, onLine: (line: string) => void) {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    const lines = (rest + value).split('\n');
    rest = lines.pop()!;
    lines.forEach(onLine);
  }
  if (rest) onLine(rest);
}

async function askClaude(model: string, o: AskOptions) {
  const client = new Anthropic({ apiKey: await key('anthropic'), fetch: netFetch, dangerouslyAllowBrowser: true });
  // Lehnt die Sicherheitsprüfung ab, übernimmt serverseitig ein Ersatzmodell (Haiku kennt das nicht).
  const fallback = model !== 'claude-haiku-5-5';
  const attachments = (o.files ?? []).map((f) =>
    f.mime === 'application/pdf'
      ? { type: 'document' as const, title: f.name, source: { type: 'base64' as const, media_type: 'application/pdf' as const, data: f.data } }
      : { type: 'image' as const, source: { type: 'base64' as const, media_type: f.mime as 'image/png', data: f.data } },
  );
  let text = '';
  const stream = client.beta.messages.stream(
    {
      model,
      max_tokens: 16000,
      system: o.system,
      output_config: { effort: 'medium' },
      messages: [
        ...(o.history ?? []).map((t) => ({ role: t.role, content: t.text })),
        { role: 'user' as const, content: [...attachments, { type: 'text' as const, text: o.prompt }] },
      ],
      ...(fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
    },
    { signal: o.signal },
  );
  stream.on('text', (delta) => o.onText((text += delta)));
  const message = await stream.finalMessage();
  if (message.stop_reason === 'refusal') throw new Error('Claude hat diese Anfrage abgelehnt.');
  if (message.stop_reason === 'max_tokens') throw new Error('Die Antwort war zu lang und wurde abgeschnitten.');
  return text;
}

async function askOpenAi(model: string, o: AskOptions) {
  const res = await netFetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    signal: o.signal,
    headers: { Authorization: `Bearer ${await key('openai')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: true,
      messages: [
        { role: 'system', content: o.system },
        ...(o.history ?? []).map((t) => ({ role: t.role, content: t.text })),
        {
          role: 'user',
          content: [
            ...(o.files ?? []).map((f) =>
              f.mime === 'application/pdf'
                ? { type: 'file', file: { filename: /\.pdf$/i.test(f.name) ? f.name : `${f.name}.pdf`, file_data: `data:${f.mime};base64,${f.data}` } }
                : { type: 'image_url', image_url: { url: `data:${f.mime};base64,${f.data}` } },
            ),
            { type: 'text', text: o.prompt },
          ],
        },
      ],
    }),
  });
  if (!res.ok) await readJson(res, 'OpenAI');
  let text = '';
  await eachLine(res, (line) => {
    if (!line.startsWith('data: ') || line.includes('[DONE]')) return;
    const chunk = JSON.parse(line.slice(6)) as { choices?: { delta?: { content?: string } }[] };
    const delta = chunk.choices?.[0]?.delta?.content;
    if (delta) o.onText((text += delta));
  });
  return text;
}

async function askOllama(model: string, o: AskOptions) {
  const files = o.files ?? [];
  // Lieber abbrechen als eine Antwort ohne das Material liefern, die so aussieht, als hätte sie es gelesen.
  if (files.some((f) => f.mime === 'application/pdf')) throw new Error('Ollama kann keine PDFs lesen. Wähle Claude oder OpenAI, oder entferne das PDF.');
  const images = files.map((f) => f.data);
  const res = await netFetch(`${ollamaUrl()}/api/chat`, {
    method: 'POST',
    signal: o.signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: true,
      // Der Standard-Kontext von Ollama schneidet längere Notizen ab.
      options: { num_ctx: 16384 },
      messages: [
        { role: 'system', content: o.system },
        ...(o.history ?? []).map((t) => ({ role: t.role, content: t.text })),
        { role: 'user', content: o.prompt, ...(images.length ? { images } : {}) },
      ],
    }),
  });
  if (!res.ok) await readJson(res, 'Ollama');
  let text = '';
  await eachLine(res, (line) => {
    if (!line.trim()) return;
    const delta = (JSON.parse(line) as { message?: { content?: string } }).message?.content;
    if (delta) o.onText((text += delta));
  });
  return text;
}

export async function ask(options: AskOptions): Promise<string> {
  const { provider, models } = getConfig();
  const model = models[provider];
  if (!model) throw new Error(`Wähle zuerst ein Modell für ${PROVIDERS[provider]} („Verbinden“ in der Seitenleiste).`);
  if (provider === 'anthropic') return askClaude(model, options);
  return provider === 'openai' ? askOpenAi(model, options) : askOllama(model, options);
}

import { toast } from 'sonner';

/**
 * Read aloud with the browser's own voices (Web Speech), made as good as the device allows:
 * the message's language is detected, the best installed voice for it is picked (cloud/neural
 * voices first) unless the person chose one in Settings, markup is turned into speakable text,
 * and long text is read sentence by sentence (Chrome stops a single long utterance after ~15s).
 */

export type SpeechLang = 'vi' | 'en';
const PREF_KEY = 'camp-read-aloud';

interface SpeechPrefs {
  /** voiceURI per language; missing = pick automatically */
  voices: Partial<Record<SpeechLang, string>>;
  rate: number;
}

export function loadSpeechPrefs(): SpeechPrefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
    return { voices: p.voices ?? {}, rate: typeof p.rate === 'number' ? p.rate : 1 };
  } catch {
    return { voices: {}, rate: 1 };
  }
}
export function saveSpeechPrefs(p: SpeechPrefs): void {
  localStorage.setItem(PREF_KEY, JSON.stringify(p));
}

export const speechSupported = (): boolean => typeof window !== 'undefined' && 'speechSynthesis' in window;

/** Voices load late in Chrome (and on first use); wait for them, but not forever. */
export function getVoices(): Promise<SpeechSynthesisVoice[]> {
  if (!speechSupported()) return Promise.resolve([]);
  const now = window.speechSynthesis.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => {
      window.speechSynthesis.removeEventListener('voiceschanged', done);
      resolve(window.speechSynthesis.getVoices());
    };
    window.speechSynthesis.addEventListener('voiceschanged', done);
    setTimeout(done, 1500);
  });
}

const VI_CHARS = /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i;
export const detectLang = (text: string): SpeechLang => (VI_CHARS.test(text) ? 'vi' : 'en');

export const voicesFor = (voices: SpeechSynthesisVoice[], lang: SpeechLang) =>
  voices.filter((v) => v.lang.toLowerCase().replace('_', '-').startsWith(lang));

/** Higher is better: neural / online voices sound far more natural than the old local ones. */
function quality(v: SpeechSynthesisVoice): number {
  let q = 0;
  if (/natural|neural|online|premium|enhanced|wavenet/i.test(v.name)) q += 4;
  if (/google/i.test(v.name)) q += 3;
  if (!v.localService) q += 1;
  if (v.default) q += 0.5;
  return q;
}

export function bestVoice(voices: SpeechSynthesisVoice[], lang: SpeechLang): SpeechSynthesisVoice | null {
  const chosen = loadSpeechPrefs().voices[lang];
  const pool = voicesFor(voices, lang);
  return pool.find((v) => v.voiceURI === chosen) ?? [...pool].sort((a, b) => quality(b) - quality(a))[0] ?? null;
}

/** Markdown and tokens into words a voice can say. */
export function speakable(text: string, lang: SpeechLang): string {
  const link = lang === 'vi' ? 'một đường link' : 'a link';
  return text
    .replace(/```[\s\S]*?```/g, lang === 'vi' ? ' một đoạn code ' : ' a code block ')
    .replace(/<a?:(\w+):[0-9a-f]{24}>/gi, '$1')
    .replace(/<@!?[0-9a-f]{24}>/gi, '')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1')
    .replace(/https?:\/\/\S+/g, link)
    .replace(/\|\|(.+?)\|\|/g, lang === 'vi' ? 'nội dung ẩn' : 'a spoiler')
    .replace(/[*_~`>#]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Sentence-sized pieces, none longer than ~220 characters. */
function chunks(text: string): string[] {
  const parts = text.match(/[^.!?…\n]+[.!?…]*\s*/g) ?? [text];
  const out: string[] = [];
  for (const p of parts) {
    let s = p.trim();
    while (s.length > 220) {
      const cut = s.lastIndexOf(' ', 220);
      out.push(s.slice(0, cut > 80 ? cut : 220));
      s = s.slice(cut > 80 ? cut + 1 : 220);
    }
    if (s) out.push(s);
  }
  return out;
}

let toastId: string | number | null = null;
export function stopSpeaking(): void {
  if (speechSupported()) window.speechSynthesis.cancel();
  if (toastId !== null) toast.dismiss(toastId);
  toastId = null;
}

const warned = new Set<SpeechLang>();

/** Read one message: "<name> said: …" in the message's language, with a Stop button. */
export async function speakMessage(author: string, content: string, opts: { voiceURI?: string } = {}): Promise<void> {
  if (!speechSupported()) return;
  stopSpeaking();
  const lang = detectLang(content);
  const body = speakable(content, lang);
  const voices = await getVoices();
  const voice = opts.voiceURI ? (voices.find((v) => v.voiceURI === opts.voiceURI) ?? null) : bestVoice(voices, lang);
  if (!voice && voicesFor(voices, lang).length === 0 && !warned.has(lang)) {
    warned.add(lang);
    toast(
      lang === 'vi'
        ? 'This device has no Vietnamese voice, so it may sound wrong. Add one in your system’s speech settings (Windows: Settings › Time & language › Speech).'
        : 'This device has no English voice installed.',
      { duration: 8000 }
    );
  }
  const intro = lang === 'vi' ? `${author} nói: ` : `${author} said: `;
  const pieces = chunks(intro + (body || (lang === 'vi' ? 'một tệp đính kèm' : 'an attachment')));
  const { rate } = loadSpeechPrefs();
  pieces.forEach((text, i) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = voice?.lang ?? (lang === 'vi' ? 'vi-VN' : 'en-US');
    if (voice) u.voice = voice;
    u.rate = rate;
    if (i === pieces.length - 1) u.onend = u.onerror = () => toastId !== null && stopSpeaking();
    window.speechSynthesis.speak(u);
  });
  toastId = toast(`Reading ${author}’s message`, {
    duration: Infinity,
    action: { label: 'Stop', onClick: () => stopSpeaking() },
  });
}

import { useEffect, useState } from 'react';
import { Card, labelCls } from './kit';
import { Play } from '../ui/icons';
import Select from '../ui/controls/Select';
import {
  getVoices,
  loadSpeechPrefs,
  saveSpeechPrefs,
  speakMessage,
  speechSupported,
  stopSpeaking,
  voicesFor,
  type SpeechLang,
} from '../../services/speech';

const SAMPLES: Record<SpeechLang, string> = {
  vi: 'Tối nay 9 giờ vào voice chơi game nhé, nhớ mang tai nghe.',
  en: 'Game night starts at nine tonight, bring your headset.',
};
const RATES = [0.75, 0.9, 1, 1.15, 1.3, 1.5];

/**
 * "Read aloud" voices: by default Camp picks the best voice installed for each language
 * (Vietnamese messages in a Vietnamese voice, others in English); here you can pick one,
 * set the speed and hear a sample.
 */
export default function ReadAloudCard() {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [prefs, setPrefs] = useState(loadSpeechPrefs);

  useEffect(() => {
    void getVoices().then(setVoices);
    if (!speechSupported()) return;
    const onChange = () => setVoices(window.speechSynthesis.getVoices());
    window.speechSynthesis.addEventListener('voiceschanged', onChange);
    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', onChange);
      stopSpeaking();
    };
  }, []);

  const update = (next: typeof prefs) => {
    setPrefs(next);
    saveSpeechPrefs(next);
  };

  if (!speechSupported()) {
    return <Card title="Read aloud" description="This browser can’t read messages aloud." />;
  }

  const row = (lang: SpeechLang, label: string) => {
    const pool = voicesFor(voices, lang);
    const options = [
      { value: '', label: 'Best available', hint: 'Camp picks the most natural voice on this device' },
      ...pool.map((v) => ({
        value: v.voiceURI,
        label: v.name.replace(/^Microsoft /, '').replace(/ Online \(Natural\)/, ' (Natural)'),
        hint: `${v.lang}${v.localService ? '' : ' · online'}`,
      })),
    ];
    return (
      <div>
        <span className={labelCls}>{label}</span>
        <div className="flex gap-2">
          <div className="flex-1 min-w-0">
            <Select
              ariaLabel={`${label} voice`}
              value={prefs.voices[lang] ?? ''}
              onChange={(v) => update({ ...prefs, voices: { ...prefs.voices, [lang]: v || undefined } })}
              options={options}
            />
          </div>
          <button
            type="button"
            onClick={() => void speakMessage('Camp', SAMPLES[lang], { voiceURI: prefs.voices[lang] })}
            className="btn-secondary h-10 py-0 px-3 text-sm inline-flex items-center gap-1.5 shrink-0"
          >
            <Play className="w-3.5 h-3.5" /> Try
          </button>
        </div>
        {pool.length === 0 && (
          <p className="text-xs text-fg-3 mt-1.5">
            No {lang === 'vi' ? 'Vietnamese' : 'English'} voice on this device. On Windows add one in Settings › Time &
            language › Speech; on macOS in System Settings › Accessibility › Spoken Content.
          </p>
        )}
      </div>
    );
  };

  return (
    <Card
      title="Read aloud"
      description="Voices come from your device. Messages are read in their own language; pick a voice per language or leave it to Camp."
    >
      <div className="grid gap-4">
        {row('vi', 'Vietnamese')}
        {row('en', 'English')}
        <div className="w-[160px]">
          <span className={labelCls}>Speed</span>
          <Select
            ariaLabel="Reading speed"
            value={prefs.rate}
            onChange={(rate) => update({ ...prefs, rate })}
            options={RATES.map((r) => ({ value: r, label: r === 1 ? 'Normal' : `${r}×` }))}
          />
        </div>
      </div>
    </Card>
  );
}

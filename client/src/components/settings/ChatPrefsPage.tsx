import { Card, Page, SettingRow, Switch } from './kit';
import { useChatPrefs } from '../../utils/chatPrefs';

/** How messages show on this device: link cards, moving GIFs, spoilers. */
export default function ChatPrefsPage() {
  const p = useChatPrefs();
  const rows: { key: 'linkPreviews' | 'autoplayGifs' | 'revealSpoilers'; title: string; description: string }[] = [
    {
      key: 'linkPreviews',
      title: 'Show link previews',
      description: 'A card with the title and picture under messages that share a link.',
    },
    {
      key: 'autoplayGifs',
      title: 'Play GIFs automatically',
      description: 'When off, GIFs show as a still picture and play while you point at them. Easier on data and focus.',
    },
    {
      key: 'revealSpoilers',
      title: 'Always show spoilers',
      description: 'Show hidden text and blurred pictures straight away instead of on click.',
    },
  ];
  return (
    <Page title="Chat" description="How messages look on this device.">
      <Card>
        <div className="divide-y divide-line">
          {rows.map((r) => (
            <div key={r.key} className="py-3 first:pt-0 last:pb-0">
              <SettingRow
                title={r.title}
                description={r.description}
                control={<Switch checked={p[r.key]} onChange={(v) => p.set({ [r.key]: v })} label={r.title} />}
              />
            </div>
          ))}
        </div>
      </Card>
    </Page>
  );
}

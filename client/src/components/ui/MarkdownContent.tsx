import type React from 'react';
import { useChatPrefs } from '../../utils/chatPrefs';
import { CustomEmojiGlyph, renderEmojiText, useEmojiNames } from '../emoji/Emoji';
import { isJumbo } from '../emoji/emojiCore';

/**
 * Lightweight markdown renderer for message content.
 * Supports: **bold**, *italic*, `code`, [links](url), ~~strikethrough~~, ||spoiler||, ```code blocks```,
 * @mentions, and emoji (Twemoji art for unicode, `<:name:id>` for server emoji).
 * React escapes text itself, so strings are passed through as-is.
 */
function parseMarkdown(text: string, jumbo: boolean, reveal = false): React.ReactNode[] {
  if (!text || typeof text !== 'string') return [text];
  const parts: React.ReactNode[] = [];
  let remaining = text;
  let key = 0;
  const emo = (s: string) => renderEmojiText(s, `e${key++}`, jumbo);

  const patterns: Array<{
    regex: RegExp;
    render: (match: RegExpMatchArray) => React.ReactNode;
  }> = [
    // Code block ```...``` (no emoji art inside code)
    {
      regex: /```([\s\S]*?)```/,
      render: ([, code]) => (
        <code
          key={key++}
          className="block bg-surface rounded-lg px-3 py-2 text-[13px] font-mono text-fg-2 my-1 overflow-x-auto shadow-[inset_0_0_0_1px_var(--line)]"
        >
          {(code || '').trim()}
        </code>
      ),
    },
    // Inline code `...`
    {
      regex: /`([^`]+)`/,
      render: ([, code]) => (
        <code key={key++} className="bg-surface-2 px-1.5 py-0.5 rounded-md text-[13px] font-mono text-fg">
          {code}
        </code>
      ),
    },
    // Server emoji <:name:id> — before italics, so underscores in names stay intact
    {
      regex: /<(a?):([a-zA-Z0-9_]{2,32}):([a-f0-9]{24})>/,
      render: ([, , name, id]) => (
        <CustomEmojiGlyph key={key++} id={id} name={name} className={jumbo ? 'emoji emoji-jumbo' : 'emoji'} />
      ),
    },
    // Bold **...** or __...__
    {
      regex: /\*\*(.+?)\*\*|__(.+?)__/,
      render: ([, a, b]) => (
        <strong key={key++} className="font-semibold text-fg">
          {emo(a || b || '')}
        </strong>
      ),
    },
    // Italic *...* or _..._
    {
      regex: /\*([^*]+)\*|_([^_]+)_/,
      render: ([, a, b]) => (
        <em key={key++} className="italic">
          {emo(a || b || '')}
        </em>
      ),
    },
    // Strikethrough ~~...~~
    {
      regex: /~~(.+?)~~/,
      render: ([, s]) => (
        <del key={key++} className="line-through text-fg-3">
          {emo(s)}
        </del>
      ),
    },
    // Spoiler ||...||
    {
      regex: /\|\|(.+?)\|\|/,
      render: ([, s]) =>
        reveal ? (
          <span key={key++} className="rounded-md px-0.5 bg-surface-2" title="Spoiler">
            {s}
          </span>
        ) : (
          <span
            key={key++}
            className="spoiler bg-fg-4 text-transparent hover:bg-surface-2 hover:text-fg rounded-md px-0.5 cursor-default"
            title="Spoiler - click to reveal"
          >
            {s}
          </span>
        ),
    },
    // Links [text](url)
    {
      regex: /\[([^\]]+)\]\(([^)]+)\)/,
      render: ([, label, url]) => (
        <a
          key={key++}
          href={url.startsWith('http') ? url : `https://${url}`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-link hover:underline underline-offset-2"
        >
          {emo(label)}
        </a>
      ),
    },
    // Mentions @username (dots allowed: @minhanh.ng), @everyone, @here, @role (role names may have spaces)
    {
      regex: /@([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)+|[a-zA-Z0-9_][a-zA-Z0-9_\s]*?)(?=\s|$|@|[,.?!)\]>])/,
      render: ([, name]) => (
        <span key={key++} className="bg-[var(--mention-tint)] text-mention font-semibold px-1 rounded-lg mention">
          @{(name || '').trim()}
        </span>
      ),
    },
  ];

  while (remaining.length > 0) {
    // Take the earliest match; on a tie, the pattern listed first wins.
    let best: { m: RegExpMatchArray; render: (m: RegExpMatchArray) => React.ReactNode } | null = null;
    for (const { regex, render } of patterns) {
      const m = remaining.match(regex);
      if (m && m.index !== undefined && (!best || m.index < best.m.index!)) best = { m, render };
    }
    if (!best) {
      parts.push(
        <span key={key++} className="whitespace-pre-wrap">
          {emo(remaining)}
        </span>
      );
      break;
    }
    const { m, render } = best;
    if (m.index! > 0) {
      parts.push(
        <span key={key++} className="whitespace-pre-wrap">
          {emo(remaining.slice(0, m.index))}
        </span>
      );
    }
    parts.push(render(m));
    remaining = remaining.slice(m.index! + m[0].length);
  }

  return parts;
}

interface Props {
  content: string;
  className?: string;
}

export default function MarkdownContent({ content, className = '' }: Props) {
  useEmojiNames();
  const jumbo = isJumbo(content);
  const reveal = useChatPrefs((s) => s.revealSpoilers);
  const nodes = parseMarkdown(content, jumbo, reveal);
  return (
    <span className={`text-fg-2 text-sm break-words ${jumbo ? 'block leading-[3.25rem]' : ''} ${className}`}>
      {nodes}
    </span>
  );
}

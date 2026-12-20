import { useLayoutEffect, useRef } from 'react';
import type { Attachment } from '../types';

/** What's in a composer and not sent yet. */
export interface Draft {
  text: string;
  attachments: Attachment[];
}

const EMPTY: Draft = { text: '', attachments: [] };
const drafts = new Map<string, Draft>();
/** Composers on screen now, by channel or conversation id, and how to change what's in them. */
const open = new Map<string, (change: (d: Draft) => Draft) => void>();

/**
 * One draft per channel or conversation: moving to another one keeps what you typed here and shows
 * what you typed there, so words meant for one place are never sent in another.
 */
export function useDraft(id: string | undefined, now: Draft, show: (d: Draft) => void): void {
  const latest = useRef(now);
  latest.current = now;
  const showRef = useRef(show);
  showRef.current = show;
  useLayoutEffect(() => {
    if (!id) return;
    const set = (d: Draft) => {
      latest.current = d;
      showRef.current(d);
    };
    set(drafts.get(id) ?? EMPTY);
    open.set(id, (change) => set(change(latest.current)));
    return () => {
      open.delete(id);
      const d = latest.current;
      if (d.text || d.attachments.length) drafts.set(id, d);
      else drafts.delete(id);
    };
  }, [id]);
}

/** Change a draft whether or not it's on screen (an upload that finished, a message that failed). */
export function changeDraft(id: string, change: (d: Draft) => Draft): void {
  const live = open.get(id);
  if (live) live(change);
  else drafts.set(id, change(drafts.get(id) ?? EMPTY));
}

/** A message that didn't go out returns to its own box, unless something new was typed there. */
export const giveBack = (id: string, sent: Draft) =>
  changeDraft(id, (d) => ({
    text: d.text.trim() ? d.text : sent.text,
    attachments: d.attachments.length ? d.attachments : sent.attachments,
  }));

export const clearDrafts = () => drafts.clear();

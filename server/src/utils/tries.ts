import { clearHits, countOf, hit } from './counters';

/**
 * Limits guessing of passwords and codes per account, whatever address the guesses come from. A try
 * is counted before it is checked, so guesses sent all at once can't slip past the limit.
 */
const WINDOW_MS = 15 * 60 * 1000;

export const TOO_MANY_TRIES = 'Too many wrong tries. For your safety, wait 15 minutes before trying again.';

export const isLocked = async (key: string, max: number): Promise<boolean> => (await countOf(`try:${key}`)) >= max;

/** Uses up one try; false when there are none left (they come back 15 minutes after the last one). */
export const takeTry = async (key: string, max: number): Promise<boolean> =>
  (await hit(`try:${key}`, max, WINDOW_MS, true)).ok;

/** It was right: the count starts over. */
export const clearTries = (key: string): Promise<void> => clearHits(`try:${key}`);

/**
 * Camp Plus: what a paid account gets on top of the free one. Nothing here takes away a free
 * feature; Plus only adds. A user has Plus while `plusUntil` is in the future (utils/plus.ts).
 */
const MB = 1024 * 1024;
const GB = 1024 * MB;

/** Message length: free, and with Plus. */
export const MESSAGE_MAX = 2000;
export const PLUS_MESSAGE_MAX = 4000;

/**
 * Attachments with Plus, per family. Pictures stay at the free limit: they are processed in memory.
 * shortcut: non-video files are read into memory to be copied, so the cap stays at 200 MB; raise it
 * once completeUpload streams the copy.
 */
export const PLUS_ATTACHMENT_MAX: Record<string, number> = { video: 200 * MB, audio: 200 * MB, file: 200 * MB };

/** Attachment bytes one person may start in 24 hours. */
export const DAILY_UPLOAD_BYTES = 2 * GB;
export const PLUS_DAILY_UPLOAD_BYTES = 10 * GB;

/**
 * What can be bought. Every purchase is paid once and adds days; nothing renews. Prices are in the
 * smallest unit: đồng for VND, cents for USD (PayPal does not take VND). An order keeps the price
 * and days it was made with, so changing these never affects orders already open.
 */
export const PLUS_PLANS = {
  month: { days: 30, price: { VND: 49_000, USD: 249 } },
  year: { days: 365, price: { VND: 490_000, USD: 1999 } },
} as const;
export type PlusPlan = keyof typeof PLUS_PLANS;
export type PayCurrency = 'VND' | 'USD';

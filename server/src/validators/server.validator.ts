import { PLUS_MESSAGE_MAX } from '../config/plus';
import { DISCOVERY_CATEGORIES } from '../services/discovery';
import { SLOW_MODE_STEPS } from '../utils/slowMode';
import { storagePublicBase, UPLOAD_URL_PREFIX } from '../services/storage';
import { z } from 'zod';

export const createServerSchema = z.object({
  name: z.string().trim().min(1, 'Server name is required').max(100, 'Server name must not exceed 100 characters'),
  templateId: z.string().optional(),
  /** Add-on modules (config/blueprints.ts); omitted = the blueprint's defaults. */
  modules: z.array(z.string()).max(20).optional(),
  /** Copy the structure of a server you manage instead of using a blueprint. */
  remixFrom: z.string().optional(),
  /** Start from a template code someone shared */
  fromTemplate: z.string().trim().max(32).optional(),
  /** '' or an uploaded server_icon (checked in the controller) */
  icon: z.string().max(500).optional(),
  description: z.string().trim().max(500).optional(),
});

export const updateServerSchema = z.object({
  name: z.string().min(1, 'Server name is required').max(100, 'Server name must not exceed 100 characters').optional(),
  description: z.string().max(500).optional(),
  /** '' or an uploaded server_icon (checked in the controller) */
  icon: z.string().max(500).optional(),
  /** '', a #rrggbb colour, or an uploaded server_banner (checked in the controller) */
  banner: z.string().max(500).optional(),
  discoverable: z.boolean().optional(),
  category: z.enum(DISCOVERY_CATEGORIES).optional(),
  tags: z
    .array(
      z
        .string()
        .trim()
        .toLowerCase()
        .min(2)
        .max(20)
        .regex(/^[\p{L}\p{N} -]+$/u, 'Tags are letters, numbers, spaces and dashes')
    )
    .max(5, 'Up to 5 tags')
    .optional(),
});

// One emoji (incl. ZWJ sequences / skin tones), or nothing
const categoryEmoji = z
  .string()
  .max(16)
  .refine((e) => e === '' || /^\p{Extended_Pictographic}/u.test(e), 'Pick an emoji')
  .optional();

export const createCategorySchema = z.object({
  name: z.string().trim().min(1, 'Category name is required').max(100, 'Category name must not exceed 100 characters'),
  emoji: categoryEmoji,
  /** Only staff (and roles allowed later) can see it; channels moved in follow. */
  private: z.boolean().optional(),
  /** Existing channels to move into the new category. */
  channelIds: z.array(z.string()).max(50).optional(),
});

export const updateCategorySchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Category name is required')
    .max(100, 'Category name must not exceed 100 characters')
    .optional(),
  emoji: categoryEmoji,
});

export const createChannelSchema = z.object({
  name: z.string().min(1, 'Channel name is required').max(100, 'Channel name must not exceed 100 characters'),
  type: z.enum(['text', 'voice']).default('text'),
  categoryId: z.string().optional(),
});

export const updateChannelSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  topic: z.string().max(1024).optional(),
  slowModeSeconds: z
    .number()
    .int()
    .refine((n) => (SLOW_MODE_STEPS as readonly number[]).includes(n), 'Pick one of the offered slow mode delays')
    .optional(),
  /** voice channels: 0 = no limit of its own (the app still holds 8, socket/handlers/voice.handler.ts) */
  userLimit: z.number().int().min(0).max(99).optional(),
});

/** Only files our own upload endpoint stored (local /api/uploads or Cloudinary), never any URL. */
/** A file Camp stored: the current store (R2/S3 public URL or /api/uploads), or an older link. */
export const isStoredUrl = (url: string) => {
  if (url.includes('..') || /[\s"'<>\\]/.test(url)) return false;
  const base = storagePublicBase();
  if (base.startsWith('https://') && url.startsWith(`${base}/`) && !url.slice(base.length + 1).includes('//'))
    return true;
  return isLegacyStoredUrl(url);
};
const isLegacyStoredUrl = (url: string) =>
  (url.startsWith(`${UPLOAD_URL_PREFIX}/`) && !url.includes('//', 1)) ||
  /^https:\/\/res\.cloudinary\.com\/[\w-]+\/(image|video|raw)\/upload\//.test(url);

const attachmentSchema = z.object({
  url: z.string().max(500).refine(isStoredUrl, 'Attachments must be uploaded first'),
  type: z.enum(['image', 'video', 'file']),
  name: z.string().min(1).max(255),
  size: z.number().int().nonnegative(),
  spoiler: z.boolean().optional(),
  /** smaller copy for the chat (pictures); the full file opens on click */
  thumb: z.string().max(500).refine(isStoredUrl, 'Attachments must be uploaded first').optional(),
  width: z.number().int().min(1).max(100_000).optional(),
  height: z.number().int().min(1).max(100_000).optional(),
});

export const sendMessageSchema = z.object({
  content: z
    .string()
    .min(1, 'Message content is required')
    .max(PLUS_MESSAGE_MAX, `Messages can be up to ${PLUS_MESSAGE_MAX} characters.`),
  replyTo: z.string().optional(),
  attachments: z.array(attachmentSchema).max(5).optional(),
});

/** The socket path also takes attachment-only messages (empty text). */
export const socketMessageSchema = z
  .object({
    channelId: z.string(),
    content: z
      .string()
      .max(PLUS_MESSAGE_MAX, `Messages can be up to ${PLUS_MESSAGE_MAX} characters.`)
      .optional()
      .default(''),
    replyTo: z.string().optional(),
    attachments: z.array(attachmentSchema).max(5, 'Up to 5 attachments').optional(),
    nonce: z.string().max(64).optional(),
  })
  .refine(
    (m) => m.content.trim().length > 0 || (m.attachments?.length ?? 0) > 0,
    'Message content or attachments required'
  );

/** A direct message: text (up to 2000, 4000 with Plus: utils/plus.ts), or just uploaded attachments. */
export const dmMessageSchema = z
  .object({
    content: z
      .string()
      .max(PLUS_MESSAGE_MAX, `Messages can be up to ${PLUS_MESSAGE_MAX} characters.`)
      .optional()
      .default(''),
    attachments: z.array(attachmentSchema).max(5, 'Up to 5 attachments').optional(),
    nonce: z.string().max(64).optional(),
  })
  .refine(
    (m) => m.content.trim().length > 0 || (m.attachments?.length ?? 0) > 0,
    'Message content or attachments required'
  );

export const editMessageSchema = z.object({
  content: z
    .string()
    .min(1, 'Message content is required')
    .max(PLUS_MESSAGE_MAX, `Messages can be up to ${PLUS_MESSAGE_MAX} characters.`),
});

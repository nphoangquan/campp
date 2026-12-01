/**
 * Banners hold either a colour ("#3987e5") or a picture. Pictures are stored as a full URL
 * (R2/S3), a path on the API ("/api/uploads/…") or, from older builds, a data URL.
 */
export const isPictureValue = (v: string | null | undefined): v is string =>
  !!v && /^(https?:\/\/|\/|data:image\/)/.test(v);

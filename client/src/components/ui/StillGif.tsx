import { useState, type ImgHTMLAttributes } from 'react';
import { isGif, useChatPrefs } from '../../utils/chatPrefs';

/**
 * A GIF that respects "Play GIFs automatically": when that's off, the first frame is shown as a
 * still picture (drawn once to a canvas) with a small GIF tag, and it plays while hovered or
 * focused. With it on, it's a plain <img>.
 */
export default function StillGif({
  src,
  alt,
  className,
  ...rest
}: ImgHTMLAttributes<HTMLImageElement> & { src: string }) {
  const autoplay = useChatPrefs((s) => s.autoplayGifs);
  const [still, setStill] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);

  if (autoplay || !isGif(src, alt ?? '')) return <img src={src} alt={alt} className={className} {...rest} />;

  return (
    <span
      className="relative block"
      onMouseEnter={() => setPlaying(true)}
      onMouseLeave={() => setPlaying(false)}
      onFocus={() => setPlaying(true)}
      onBlur={() => setPlaying(false)}
    >
      {playing || !still ? (
        <img
          src={src}
          alt={alt}
          className={className}
          crossOrigin="anonymous"
          onLoad={(e) => {
            if (still) return;
            // grab the first frame; if the picture can't be read (no CORS) it just plays
            try {
              const img = e.currentTarget;
              const c = document.createElement('canvas');
              c.width = img.naturalWidth;
              c.height = img.naturalHeight;
              c.getContext('2d')!.drawImage(img, 0, 0);
              setStill(c.toDataURL('image/png'));
            } catch {
              /* keep the moving picture */
            }
          }}
          {...rest}
        />
      ) : (
        <img src={still} alt={alt} className={className} {...rest} />
      )}
      {!playing && still && (
        <span className="absolute left-2 bottom-2 px-1.5 py-0.5 rounded-md bg-black/70 text-white text-[11px] font-bold tracking-wide pointer-events-none">
          GIF
        </span>
      )}
    </span>
  );
}

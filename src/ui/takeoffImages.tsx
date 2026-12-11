import { useEffect, useState } from 'react';
import type { Quantity, TakeoffImage } from '../engine/types';
import { useSession } from './session';

const VIEW_LABEL: Record<TakeoffImage['view'], string> = { '3d': '3D view', top_down: 'Top-down view (measured)', photo: 'Picture' };

/** All pictures on a surface's quantities (they are shared by its SF and EA lines), once each. */
export function imagesOf(quantities: Quantity[], onlyProposed = false): TakeoffImage[] {
  const out: TakeoffImage[] = [];
  for (const q of quantities) {
    if (onlyProposed && q.status !== 'proposed') continue;
    for (const im of q.measurement?.images ?? []) if (!out.some((x) => x.src === im.src)) out.push(im);
  }
  return out.sort((a, b) => (a.view === b.view ? 0 : a.view === '3d' ? -1 : b.view === '3d' ? 1 : 0));
}

function Thumb({ im, url, big }: { im: TakeoffImage; url: string | null; big?: boolean }) {
  const label = `${VIEW_LABEL[im.view]}: ${im.caption}`;
  return (
    <figure className={big ? 'w-full max-w-md' : 'w-44'}>
      {url ? (
        <a href={url} target="_blank" rel="noreferrer" title="Open full size">
          <img src={url} alt={label} loading="lazy" className={`${big ? 'h-56' : 'h-28'} w-full rounded border border-line object-cover`} />
        </a>
      ) : (
        <div className={`${big ? 'h-56' : 'h-28'} grid w-full place-items-center rounded border border-dashed border-line text-xs text-slate-500`}>Picture not available</div>
      )}
      <figcaption className="mt-0.5 text-[11px] leading-tight text-slate-600">
        <span className="font-medium">{VIEW_LABEL[im.view]}</span> · {im.caption}
        <br />
        <span className="text-slate-500">{im.attribution}{im.imageryDate ? `, imagery ${im.imageryDate}` : ''}</span>
      </figcaption>
    </figure>
  );
}

/**
 * Pictures captured with a takeoff, shown beside the quantities at approval.
 * `pending` maps a not-yet-saved picture's src (path inside the KMZ) to a local object URL.
 */
export function TakeoffImages({ images, pending, big }: { images: TakeoffImage[]; pending?: Record<string, string>; big?: boolean }) {
  const { adapter } = useSession();
  const [urls, setUrls] = useState<Record<string, string | null>>({});
  const key = images.map((i) => i.src).join('|');
  useEffect(() => {
    let live = true;
    (async () => {
      const next: Record<string, string | null> = {};
      for (const im of images) {
        if (pending) next[im.src] = pending[im.src] ?? null;
        else next[im.src] = await adapter.takeoffImageUrl(im.src).catch(() => null);
      }
      if (live) setUrls(next);
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adapter, key, pending]);
  if (!images.length) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-2" aria-label="Takeoff pictures">
      {images.map((im) => <Thumb key={im.src} im={im} url={urls[im.src] ?? null} big={big} />)}
    </div>
  );
}

'use client';

import { useEffect } from 'react';

/**
 * ⭐ #245. A YouTube embed is a picture until I ask for the video.
 *
 * ⛔ Reading a post contacts nobody but this site and img.yoursite.example. The published
 * HTML holds the re-hosted thumbnail and an ordinary link to the video; only a CLICK
 * builds the `youtube-nocookie.com` iframe — so the request to Google is something a
 * reader does, not something the page does to them. The privacy page says what that
 * click sends, and the public CSP allows that one frame host and nothing else.
 *
 * ⚠️ With JavaScript off, the link opens the video on YouTube, which is a fine
 * answer. And the id is read from `data-video` and checked again here: it is put in
 * a url, and the page is not where a value gets trusted.
 */

export const PLAYER_ORIGIN = 'https://www.youtube-nocookie.com';
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

export function playerUrl(videoId: string): string | null {
  return VIDEO_ID.test(videoId) ? `${PLAYER_ORIGIN}/embed/${videoId}?autoplay=1` : null;
}

export function YouTubeFacade() {
  useEffect(() => {
    const figures = Array.from(document.querySelectorAll<HTMLElement>('article.post figure.embed-youtube[data-video]'));
    const cleanups = figures.map((figure) => {
      const link = figure.querySelector<HTMLAnchorElement>('a.embed-play');
      const src = playerUrl(figure.dataset.video ?? '');
      if (!link || !src) return () => undefined;
      const onClick = (event: MouseEvent) => {
        // ⚠️ A modified click (new tab, new window) is the reader choosing YouTube itself.
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        const frame = document.createElement('iframe');
        frame.className = 'embed-player';
        frame.src = src;
        frame.title = link.querySelector('.embed-title')?.textContent?.replace(/^▶\s*/, '') || 'YouTube video';
        frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
        frame.referrerPolicy = 'strict-origin-when-cross-origin';
        frame.allowFullscreen = true;
        link.replaceWith(frame);
        frame.focus();
      };
      link.addEventListener('click', onClick);
      return () => link.removeEventListener('click', onClick);
    });
    return () => cleanups.forEach((cleanup) => cleanup());
  }, []);

  return null;
}

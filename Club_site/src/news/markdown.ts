import DOMPurify from 'dompurify';
import { marked } from 'marked';

/** Where a post may show something from inside a frame. */
const FRAMES = ['https://lichess.org/', 'https://docs.google.com/', 'https://www.google.com/maps/', 'https://calendar.google.com/', 'https://www.youtube.com/embed/', 'https://www.youtube-nocookie.com/embed/'];

/**
 * A news post as HTML. Everyone who can write news is trusted with the club's results, but not with running code in
 * an administrator's browser. So scripts are taken out, and frames are shown only from places the club uses.
 */
export function newsHtml(markdown: string): string {
  const holder = document.createElement('div');
  holder.innerHTML = DOMPurify.sanitize(marked.parse(markdown, { async: false }), {
    ADD_TAGS: ['iframe'],
    ADD_ATTR: ['allowfullscreen'],
    FORBID_TAGS: ['form', 'style'],
  });
  for (const frame of holder.querySelectorAll('iframe')) {
    if (!FRAMES.some((start) => frame.src.startsWith(start))) frame.remove();
    frame.loading = 'lazy';
  }
  return holder.innerHTML;
}

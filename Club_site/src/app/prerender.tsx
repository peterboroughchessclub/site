import { StrictMode } from 'react';
import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router';
import { App, PAGES } from './App';

/** Used only by the build: every page as it looks before the club's data is there. */
export function prerender(): { path: string; title: string; html: string }[] {
  return Object.keys(PAGES).map((path) => {
    const drawn = renderToString(<StrictMode><StaticRouter location={path}><App /></StaticRouter></StrictMode>);
    // React puts the title where the page component is. In a file it belongs in the head.
    const title = /<title>.*?<\/title>/.exec(drawn)?.[0] ?? '';
    // The vote page depends on what is after the # of the link, which only the browser knows.
    return { path, title, html: path === '/vote/' ? '' : drawn.replace(title, '') };
  });
}

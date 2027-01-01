/**
 * The last step of `npm run build`. GitHub Pages serves files and nothing else, so this makes a file for every page
 * that has a fixed address, forwards the addresses of the earlier website, and adds the score sheet reader.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const SITE = 'https://peterboroughchessclub.org';
const OLD: Record<string, string> = {
  about: '/', contactus: '/', links: '/', GameOfTheWeek: '/', submitpgn: '/',
  history: '/club/history/', tutorials: '/club/tuition/', gallery: '/club/gallery/',
  KeithAskellSimultaneousExhibition: '/news/', SilverQueen11September2025: '/news/', CAMBS_INDIVIDUAL_CHESS_CHAMPIONSHIP_2024: '/news/',
};

const page = readFileSync(here('dist/index.html'), 'utf8');
const { prerender } = (await import(pathToFileURL(here('local/prerender/prerender.js')).href)) as typeof import('../src/app/prerender');

function write(path: string, text: string) {
  mkdirSync(dirname(here(`dist${path}`)), { recursive: true });
  writeFileSync(here(`dist${path}`), text);
}

/** With `path` the app knows that the page it finds is already the right one. */
const fill = (title: string, html = '', path?: string) =>
  page.replace('<!--title-->', () => title).replace('<div id="root"><!--page-->', () => `<div id="root"${path ? ` data-page="${path}"` : ''}>${html}`);
const pages = prerender();
for (const { path, title, html } of pages) write(`${path}index.html`, fill(title, html, html && path));
// It starts empty, because it shows something else to everyone.
write('/manage/index.html', fill('<title>Manage · Peterborough Chess Club</title>'));
// GitHub shows this for an address without a file, such as /players/12/. The app then draws the right page.
write('/404.html', fill('<title>Peterborough Chess Club</title>'));

for (const [name, to] of Object.entries(OLD)) {
  write(`/${name}/index.html`, `<!doctype html><html lang="en-GB"><meta charset="utf-8"><title>Moved</title><link rel="canonical" href="${SITE}${to}"><meta http-equiv="refresh" content="0; url=${to}"><p>This page has moved <a href="${to}">here</a>.</p></html>\n`);
}
const addresses = pages.map(({ path }) => path).filter((path) => path !== '/vote/');
write('/sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${addresses.map((path) => `<url><loc>${SITE}${path}</loc></url>`).join('')}</urlset>\n`);
write('/CNAME', readFileSync(here('../docs/CNAME'), 'utf8'));
rmSync(here('local/prerender'), { recursive: true });

const reader = here('../Chess_score_sheet_eater/dist');
if (existsSync(reader)) cpSync(reader, here('dist/Chess_score_sheet_eater'), { recursive: true });
else console.warn('The score sheet reader is not in this build. Build it first, in Chess_score_sheet_eater.');
console.log(`${String(pages.length)} pages and ${String(Object.keys(OLD).length)} forwarded addresses`);

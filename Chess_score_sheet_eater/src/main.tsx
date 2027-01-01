import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from './app/App';
import './app/global.css';
import './app/frame.css';
import { registerServiceWorker } from './services/offline';
import { openStore } from './services/storage';

const root = document.getElementById('root');
if (!root) throw new Error('index.html is missing the #root element');

// The saved games take a few milliseconds, so there is no need for a loading screen.
const store = await openStore();
const games = await store.games();
store
  .deleteOtherScans(games.map(({ id }) => id))
  .catch((error: unknown) => console.error('Old photos could not be removed:', error));

// A host that keeps each screen in a folder adds a slash: /board/. The menu only knows /board.
const { pathname, search, hash } = location;
if (pathname !== import.meta.env.BASE_URL && pathname.endsWith('/')) {
  history.replaceState(history.state, '', pathname.replace(/\/+$/, '') + search + hash);
}

createRoot(root).render(
  <StrictMode>
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <App store={store} games={games} />
    </BrowserRouter>
  </StrictMode>,
);

if (import.meta.env.PROD) registerServiceWorker();

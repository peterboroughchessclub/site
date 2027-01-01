import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import '../../../Chess_score_sheet_eater/src/app/global.css';
import '../../../Chess_score_sheet_eater/src/app/frame.css';
import { App } from './App';
import './site.css';

const root = document.getElementById('root');
if (!root) throw new Error('The page has no place for the app');
const app = <StrictMode><BrowserRouter><App /></BrowserRouter></StrictMode>;
// A finished page already shows what the app would draw, unless the server sent it for some other address.
if (root.dataset.page === location.pathname) hydrateRoot(root, app);
else createRoot(root).render(app);

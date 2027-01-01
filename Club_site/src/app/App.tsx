import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router';
import { Gallery, History, Home, Privacy, Trophies, Tuition } from '../club/ClubPages';
import { CompetitionPage } from '../league/CompetitionPage';
import { CompetitionsPage } from '../league/CompetitionsPage';
import { MatchesPage, MatchPage } from '../league/MatchPages';
import { OverviewPage } from '../league/OverviewPage';
import { PlayerPage } from '../league/PlayerPage';
import { PlayersPage } from '../league/PlayersPage';
import { NewsPage, PostPage } from '../news/NewsPages';
import { VotePage } from '../polls/VotePage';
import { Layout } from './Layout';
import { NotFound, Waiting } from './Page';

/** Pages without a number or name in the address. The build makes a file of each, see scripts/finish.ts. */
export const PAGES = {
  '/': Home,
  '/club/history/': History,
  '/club/trophies/': Trophies,
  '/club/tuition/': Tuition,
  '/club/gallery/': Gallery,
  '/score-sheet-privacy/': Privacy,
  '/news/': NewsPage,
  '/overview/': OverviewPage,
  '/competitions/': CompetitionsPage,
  '/players/': PlayersPage,
  '/matches/': MatchesPage,
  '/vote/': VotePage,
};

/** Visitors never load the screens for editing. */
const Manage = lazy(() => import('../manage/Manage'));

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        {Object.entries(PAGES).map(([path, Component]) => <Route key={path} path={path} element={<Component />} />)}
        <Route path="/news/:slug" element={<PostPage />} />
        <Route path="/competitions/:id" element={<CompetitionPage />} />
        <Route path="/players/:id" element={<PlayerPage />} />
        <Route path="/matches/:id" element={<MatchPage />} />
        <Route path="/manage/*" element={<Suspense fallback={<Waiting error={null} retry={() => undefined} />}><Manage /></Suspense>} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

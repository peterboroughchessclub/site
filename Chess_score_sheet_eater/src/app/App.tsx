import { useState } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { HomePage } from '../features/home/HomePage';
import { LabPage } from '../features/lab/LabPage';
import { PgnPage } from '../features/sharing/PgnPage';
import { ScanWorkspace } from '../features/scan/ScanWorkspace';
import { memoryStore, type SavedGame, type Store } from '../services/storage';
import { AppLayout } from './AppLayout';
import { LibraryProvider } from './LibraryProvider';
import { SessionProvider } from './SessionProvider';

interface AppProps {
  /** Without a store, everything is forgotten when the page closes. */
  store?: Store;
  games?: readonly SavedGame[];
}

export function App({ store: given, games = [] }: AppProps) {
  const [store] = useState(() => given ?? memoryStore());
  return (
    // Above the routes, so the game survives moving between screens.
    <LibraryProvider store={store} initialGames={games}>
      <SessionProvider>
        <Routes>
          <Route element={<AppLayout />}>
            <Route index element={<HomePage />} />
            {/* One element for these three, so that it stays when going from one to another. */}
            <Route element={<ScanWorkspace />}>
              <Route path="scan" element={null} />
              <Route path="board" element={null} />
              <Route path="send" element={null} />
            </Route>
            <Route path="pgn" element={<PgnPage />} />
            <Route path="lab" element={<LabPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </SessionProvider>
    </LibraryProvider>
  );
}

import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { useLibrary } from '../../app/library-context';
import { canSend } from '../../services/shared-sheets';
import type { SavedScan } from '../../services/storage';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';

interface ScanNoticeProps {
  gameId: string;
  doubts: number;
  moves: number;
}

/** For a game that has a photo. */
export function ScanNotice({ gameId, doubts, moves }: ScanNoticeProps) {
  const { store } = useLibrary();
  const navigate = useNavigate();
  const [scan, setScan] = useState<SavedScan | null>(null);

  useEffect(() => {
    let left = false;
    store.scan(gameId).then(
      (saved) => {
        if (!left) setScan(saved);
      },
      (error: unknown) => console.error('The last scan could not be loaded:', error),
    );
    return () => {
      left = true;
    };
  }, [store, gameId]);

  if (scan?.gameId !== gameId) return null;
  if (!scan.decisions.delivered) {
    return (
      <Notice>
        {moves === 0
          ? 'The moves in your photo have not been read yet.'
          : 'The grid or the photos have changed since, so these are still the old moves.'}
        <Button variant="primary" onClick={() => void navigate('/scan')}>
          Finish reading
        </Button>
      </Notice>
    );
  }
  if (moves === 0) return null;
  return (
    <Notice>
      {doubts > 0
        ? `${doubts} of the ${moves} moves read from your photo need a check. They are marked below.`
        : 'Read from your photo. Every move looks right.'}
      <Button
        variant={doubts > 0 ? 'primary' : 'plain'}
        onClick={() => void navigate('/scan', { state: { check: doubts > 0 } })}
      >
        {doubts > 0 ? 'Check them' : 'See the photo'}
      </Button>
      <Button onClick={() => void navigate('/scan', { state: { share: true } })}>
        {canSend ? 'Send this sheet' : 'Save this sheet'}
      </Button>
    </Notice>
  );
}

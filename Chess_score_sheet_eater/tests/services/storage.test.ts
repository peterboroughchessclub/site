import { describe, expect, it } from 'vitest';
import { memoryStore, type SavedScan } from '../../src/services/storage';

const scanOf = (gameId: string): SavedScan => ({
  gameId,
  sheets: [],
  decisions: { delivered: true, known: [], notations: [null], ends: [null] },
});

describe('the photos of games', () => {
  it('are kept for each game, until the game is gone', async () => {
    const store = memoryStore();
    await store.saveScan(scanOf('one'));
    await store.saveScan(scanOf('two'));
    expect((await store.scan('one'))?.gameId).toBe('one');
    await store.deleteOtherScans(['two']);
    expect(await store.scan('one')).toBeNull();
    expect((await store.scan('two'))?.gameId).toBe('two');
  });
});

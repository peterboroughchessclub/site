import { useState } from 'react';
import type { AnalysisRequest } from '../../services/engine-client';

export interface EngineSettings {
  readonly enabled: boolean;
  readonly limit: string;
  readonly lines: number;
}

export const LIMITS: Readonly<Record<string, { label: string; limit: AnalysisRequest['limit'] }>> = {
  'depth-14': { label: 'Depth 14', limit: { kind: 'depth', value: 14 } },
  'depth-18': { label: 'Depth 18', limit: { kind: 'depth', value: 18 } },
  'depth-22': { label: 'Depth 22', limit: { kind: 'depth', value: 22 } },
  'time-1': { label: '1 second', limit: { kind: 'time', value: 1_000 } },
  'time-5': { label: '5 seconds', limit: { kind: 'time', value: 5_000 } },
  'time-30': { label: '30 seconds', limit: { kind: 'time', value: 30_000 } },
};

export const LINE_COUNTS = [1, 2, 3, 5];

const DEFAULTS: EngineSettings = { enabled: false, limit: 'depth-18', lines: 3 };
const STORAGE_KEY = 'engine-settings';

/** Like useState, but remembered on this device. */
export function useEngineSettings() {
  // The function form runs `load` on the first render only.
  const [settings, setSettings] = useState(load);

  function change(changes: Partial<EngineSettings>) {
    const next = { ...settings, ...changes };
    setSettings(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Storage may be full or blocked. The setting still applies until the page closes.
    }
  }
  return [settings, change] as const;
}

/** Stored data may come from an older version of the app, so every field is checked. */
function load(): EngineSettings {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<EngineSettings>;
    return {
      enabled: stored.enabled === true,
      limit: stored.limit && Object.hasOwn(LIMITS, stored.limit) ? stored.limit : DEFAULTS.limit,
      lines: stored.lines && LINE_COUNTS.includes(stored.lines) ? stored.lines : DEFAULTS.lines,
    };
  } catch {
    return DEFAULTS;
  }
}

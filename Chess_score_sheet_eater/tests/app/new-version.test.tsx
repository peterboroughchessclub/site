// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { NewVersion } from '../../src/app/NewVersion';
import { registerServiceWorker } from '../../src/services/offline';

afterEach(() => {
  Reflect.deleteProperty(navigator, 'serviceWorker');
});

it('offers a new version once it has been downloaded, and changes to it on request', async () => {
  const postMessage = vi.fn();
  const installing = new EventTarget();
  const registration = Object.assign(new EventTarget(), {
    installing,
    waiting: null as { postMessage: typeof postMessage } | null,
    update: () => Promise.resolve(),
  });
  const serviceWorker = Object.assign(new EventTarget(), {
    controller: {},
    register: () => Promise.resolve(registration),
  });
  Object.defineProperty(navigator, 'serviceWorker', { value: serviceWorker, configurable: true });

  render(<NewVersion />);
  registerServiceWorker();
  await act(async () => Promise.resolve());
  registration.dispatchEvent(new Event('updatefound'));
  expect(screen.queryByText(/new version/)).not.toBeInTheDocument();

  registration.waiting = { postMessage };
  act(() => void installing.dispatchEvent(new Event('statechange')));
  expect(screen.getByText(/A new version of this app is ready/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Reload' }));
  expect(postMessage).toHaveBeenCalledWith('activate');
});

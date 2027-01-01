// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PhotoButtons } from '../../src/features/scan/PhotoButtons';

/** A camera that remembers whether it is on. */
function fakeStream(id: string) {
  const track = { stop: vi.fn(), getSettings: () => ({ deviceId: id }) };
  return { track, stream: { getTracks: () => [track], getVideoTracks: () => [track] } };
}

describe('taking a photo', () => {
  const getUserMedia = vi.fn();
  const enumerateDevices = vi.fn();
  let opened: ReturnType<typeof fakeStream>[] = [];
  const running = () => opened.filter(({ track }) => track.stop.mock.calls.length === 0).length;

  beforeEach(() => {
    opened = [];
    getUserMedia.mockImplementation(({ video }: { video: { deviceId?: { exact: string } } }) => {
      const camera = fakeStream(video.deviceId?.exact ?? 'built-in');
      opened.push(camera);
      return Promise.resolve(camera.stream);
    });
    enumerateDevices.mockResolvedValue([
      { kind: 'videoinput', deviceId: 'built-in', label: 'Built-in' },
      { kind: 'audioinput', deviceId: 'mic', label: 'Microphone' },
      { kind: 'videoinput', deviceId: 'usb', label: 'USB camera' },
    ]);
    vi.stubGlobal('navigator', Object.assign(navigator, { mediaDevices: { getUserMedia, enumerateDevices } }));
    // jsdom has none of these.
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
    setPointer('fine');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) =>
      done(new Blob(['pixels'], { type: 'image/jpeg' })),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  function setPointer(kind: 'fine' | 'coarse') {
    window.matchMedia = ((query: string) => ({ matches: query.includes(kind) })) as typeof matchMedia;
  }

  function show() {
    const onPhoto = vi.fn();
    render(
      <StrictMode>
        <PhotoButtons label="Photo" disabled={false} onPhoto={onPhoto} />
      </StrictMode>,
    );
    return { user: userEvent.setup(), onPhoto };
  }

  async function open(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: 'Take photo' }));
    const dialog = await screen.findByRole('dialog', { name: 'Take a photo' });
    const video = dialog.querySelector('video');
    if (!video) throw new Error('no video');
    await screen.findByLabelText('Camera');
    return video;
  }

  it('takes a picture with the camera of a computer, and turns it off', async () => {
    const { user, onPhoto } = show();
    const video = await open(user);
    expect(screen.getByRole('button', { name: 'Starting the camera' })).toBeDisabled();
    expect(running()).toBe(1);

    fireEvent.loadedData(video);
    const [, shutter] = screen.getAllByRole('button', { name: 'Take photo' });
    if (!shutter) throw new Error('no shutter');
    await user.click(shutter);
    expect(onPhoto).toHaveBeenCalledOnce();
    expect(onPhoto.mock.lastCall?.[0]).toMatchObject({ name: 'camera.jpg', type: 'image/jpeg' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(running()).toBe(0);
  });

  it('switches to another camera, with only one on at a time', async () => {
    const { user } = show();
    await open(user);
    await user.selectOptions(screen.getByLabelText('Camera'), 'USB camera');
    await vi.waitFor(() => expect(screen.getByLabelText('Camera')).toHaveValue('usb'));
    expect(running()).toBe(1);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(running()).toBe(0);
  });

  it('turns the camera off if it only starts after the dialog was closed', async () => {
    let allow: (stream: unknown) => void = () => undefined;
    getUserMedia.mockImplementation(() => new Promise((resolve) => (allow = resolve)));
    const { user } = show();
    await user.click(screen.getByRole('button', { name: 'Take photo' }));
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    const late = fakeStream('built-in');
    allow(late.stream);
    await vi.waitFor(() => expect(late.track.stop).toHaveBeenCalled());
  });

  it('says what to do when the camera is blocked', async () => {
    getUserMedia.mockRejectedValue(new DOMException('no', 'NotAllowedError'));
    const { user } = show();
    await user.click(screen.getByRole('button', { name: 'Take photo' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The camera is blocked');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens by itself when a fixture asks for it, but not on a phone', async () => {
    const onFilming = vi.fn();
    const buttons = <PhotoButtons label="Photo" disabled={false} startsFilming onFilming={onFilming} onPhoto={vi.fn()} />;
    const { unmount } = render(buttons);
    expect(await screen.findByRole('dialog', { name: 'Take a photo' })).toBeInTheDocument();
    expect(onFilming).toHaveBeenCalled();
    unmount();
    setPointer('coarse');
    render(buttons);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('leaves it to the camera app on a phone', async () => {
    setPointer('coarse');
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    const { user } = show();
    await user.click(screen.getByRole('button', { name: 'Take photo' }));
    expect(click.mock.contexts[0]).toHaveAttribute('capture', 'environment');
    expect(getUserMedia).not.toHaveBeenCalled();
  });
});

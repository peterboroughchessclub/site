import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import {
  closeCamera,
  listCameras,
  openCamera,
  takePicture,
  type CameraChoice,
} from '../../services/camera';
import styles from './CameraDialog.module.css';

interface CameraDialogProps {
  onPhoto: (photo: File) => void;
  onClose: () => void;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Shows what the computer's camera sees. The camera is on only while this is on screen. */
export function CameraDialog({ onPhoto, onClose }: CameraDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [cameras, setCameras] = useState<readonly CameraChoice[]>([]);
  const [current, setCurrent] = useState('');
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // `showModal` keeps the focus inside, dims the page, and closes on Escape.
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    let left = false;
    let stream: MediaStream | null = null;
    async function start() {
      try {
        const opened = await openCamera(chosen);
        // Permission can take a while, and the dialog may have been closed by then.
        if (left) return closeCamera(opened);
        stream = opened;
        if (video.current) video.current.srcObject = opened;
        setCurrent(opened.getVideoTracks()[0]?.getSettings().deviceId ?? '');
        const found = await listCameras();
        if (!left) setCameras(found);
      } catch (failure) {
        if (!left) setError(messageOf(failure));
      }
    }
    void start();
    return () => {
      left = true;
      if (stream) closeCamera(stream);
    };
  }, [chosen]);

  async function take() {
    if (!video.current) return;
    try {
      onPhoto(await takePicture(video.current));
    } catch (failure) {
      setError(messageOf(failure));
    }
  }

  return (
    <dialog ref={dialog} className={styles.dialog} aria-label="Take a photo" onCancel={onClose}>
      {error ? (
        <Notice tone="error">{error}</Notice>
      ) : (
        <>
          <p>Hold the sheet flat and close, so that it fills the height of the picture.</p>
          <video
            ref={video}
            className={styles.video}
            autoPlay
            playsInline
            muted
            onLoadedData={() => setReady(true)}
          />
        </>
      )}
      <div className={styles.bar}>
        {cameras.length > 1 && !error && (
          <label>
            Camera
            <select
              value={current}
              onChange={(event) => {
                setReady(false);
                setChosen(event.target.value);
              }}
            >
              {cameras.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
        <Button onClick={onClose}>{error ? 'Close' : 'Cancel'}</Button>
        {!error && (
          <Button variant="primary" disabled={!ready} onClick={() => void take()}>
            {ready ? 'Take photo' : 'Starting the camera'}
          </Button>
        )}
      </div>
    </dialog>
  );
}

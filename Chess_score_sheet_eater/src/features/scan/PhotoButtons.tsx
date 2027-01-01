import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Button } from '../../components/Button';
import { hasCameraApp } from '../../services/camera';
import { CameraDialog } from './CameraDialog';
import styles from './ScanWorkspace.module.css';

interface PhotoButtonsProps {
  /** Names the file input, for screen readers. */
  label: string;
  variant?: 'primary' | 'plain';
  disabled: boolean;
  /** Starts with the camera of a computer. A phone opens its camera only after a tap. */
  startsFilming?: boolean;
  /** Called once the camera was opened that way, so that it is not opened again. */
  onFilming?: () => void;
  onPhoto: (photo: File) => void;
}

export function PhotoButtons({ label, variant = 'plain', disabled, startsFilming = false, onFilming, onPhoto }: PhotoButtonsProps) {
  const chooser = useRef<HTMLInputElement>(null);
  const cameraApp = useRef<HTMLInputElement>(null);
  const [filming, setFilming] = useState(() => startsFilming && !hasCameraApp());

  useEffect(() => {
    if (startsFilming) onFilming?.();
  }, [startsFilming, onFilming]);

  function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) onPhoto(file);
    // Lets the same file be chosen again.
    event.target.value = '';
  }

  return (
    <div className={styles.actions}>
      <Button
        variant={variant}
        disabled={disabled}
        onClick={() => (hasCameraApp() ? cameraApp.current?.click() : setFilming(true))}
      >
        Take photo
      </Button>
      <Button disabled={disabled} onClick={() => chooser.current?.click()}>
        Choose photo
      </Button>
      {/* `capture` asks a phone to open its camera app directly. Computers ignore it. */}
      <input ref={cameraApp} type="file" accept="image/*" capture="environment" hidden onChange={handleFile} />
      <input ref={chooser} type="file" accept="image/*" hidden aria-label={label} onChange={handleFile} />
      {filming && (
        <CameraDialog
          onPhoto={(photo) => {
            setFilming(false);
            onPhoto(photo);
          }}
          onClose={() => setFilming(false)}
        />
      )}
    </div>
  );
}

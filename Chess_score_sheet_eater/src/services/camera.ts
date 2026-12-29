/** The camera of a computer. Phones have a better one behind `<input capture>`. */

export interface CameraChoice {
  readonly id: string;
  readonly name: string;
}

/** On a touch device `<input capture>` opens the camera app, with its focus, flash and zoom. */
export function hasCameraApp(): boolean {
  return window.matchMedia('(pointer: coarse)').matches;
}

/** Asks for permission if need be. Rejects with a message for the user. */
export async function openCamera(id: string | null): Promise<MediaStream> {
  // TypeScript expects this always to be there, but browsers leave it out on http addresses.
  const devices = navigator.mediaDevices as MediaDevices | undefined;
  if (!devices) {
    throw new Error('The camera only works on a secure address (https). Choose a photo instead.');
  }
  try {
    return await devices.getUserMedia({
      video: {
        // As sharp as the camera can. "Ideal" never fails, unlike "exact" or "min".
        width: { ideal: 3840 },
        height: { ideal: 2160 },
        ...(id ? { deviceId: { exact: id } } : { facingMode: { ideal: 'environment' } }),
      },
    });
  } catch (error) {
    console.error('The camera could not be opened:', error);
    throw new Error(messageFor(error instanceof DOMException ? error.name : ''), { cause: error });
  }
}

/** Browsers give the names only once a camera has been allowed. */
export async function listCameras(): Promise<CameraChoice[]> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter(({ kind, deviceId }) => kind === 'videoinput' && deviceId !== '')
    .map(({ deviceId, label }, index) => ({ id: deviceId, name: label || `Camera ${index + 1}` }));
}

/** Turns off the camera, and its light. */
export function closeCamera(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}

/** The picture now on screen, in the full size of the camera. */
export function takePicture(video: HTMLVideoElement): Promise<File> {
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext('2d')?.drawImage(video, 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(new File([blob], 'camera.jpg', { type: blob.type }));
        else reject(new Error('The picture could not be taken. Try again.'));
      },
      'image/jpeg',
      0.95,
    );
  });
}

function messageFor(name: string): string {
  switch (name) {
    case 'NotAllowedError':
      return 'The camera is blocked. Allow it for this page in the browser, or choose a photo instead.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No camera was found. Connect one, or choose a photo instead.';
    case 'NotReadableError':
      return 'The camera is in use by another program. Close that program and try again.';
    default:
      return 'The camera could not be opened. Choose a photo instead.';
  }
}

import { useState } from 'react';

/** Saves a picture to send to the club's group chat. */
export function PictureButton({ name, draw }: { name: string; draw: () => HTMLCanvasElement }) {
  const [hasFailed, setHasFailed] = useState(false);
  const save = () => {
    draw().toBlob((blob) => {
      setHasFailed(!blob);
      if (!blob) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      // "26/27 Div 1" may not be in a file name as it is.
      link.download = `${name.replace(/[^\w -]+/g, '-')}.png`;
      link.click();
      // The browser may still be reading it.
      setTimeout(() => { URL.revokeObjectURL(link.href); }, 60_000);
    });
  };
  return <button type="button" className="button" onClick={save}>{hasFailed ? 'It failed. Try again' : 'Save as picture'}</button>;
}

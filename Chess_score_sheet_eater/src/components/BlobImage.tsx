import { useCallback } from 'react';

/** A URL for a Blob keeps it in memory until it is revoked, which this does when the picture goes. */
export function BlobImage({ blob, alt }: { blob: Blob; alt: string }) {
  // A ref function runs when the element appears, and the function it returns when it goes.
  const show = useCallback(
    (image: HTMLImageElement) => {
      const url = URL.createObjectURL(blob);
      image.src = url;
      return () => URL.revokeObjectURL(url);
    },
    [blob],
  );
  return <img ref={show} alt={alt} />;
}

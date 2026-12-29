import { useEffect, useRef } from 'react';
import type { GrayImage } from '../services/scoresheet/pipeline';

interface GrayCanvasProps {
  image: GrayImage;
  label: string;
  className?: string | undefined;
}

/** Draws raw pixels. React owns the canvas element; an effect paints on it. */
export function GrayCanvas({ image, label, className }: GrayCanvasProps) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    const pixels = context.createImageData(image.width, image.height);
    // One 32-bit write per pixel: opaque, with equal red, green and blue.
    const packed = new Uint32Array(pixels.data.buffer);
    image.data.forEach((value, index) => {
      packed[index] = 0xff000000 | (value << 16) | (value << 8) | value;
    });
    context.putImageData(pixels, 0, 0);
  }, [image]);

  return (
    <canvas
      ref={canvas}
      className={className}
      width={image.width}
      height={image.height}
      role="img"
      aria-label={label}
    />
  );
}

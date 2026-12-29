import type { ComponentProps } from 'react';
import styles from './Button.module.css';

interface ButtonProps extends ComponentProps<'button'> {
  variant?: 'primary' | 'plain';
}

/** Accepts every native button prop, so it needs no API of its own beyond `variant`. */
export function Button({ variant = 'plain', className = '', ...props }: ButtonProps) {
  return (
    <button type="button" className={`${styles.button} ${styles[variant]} ${className}`} {...props} />
  );
}

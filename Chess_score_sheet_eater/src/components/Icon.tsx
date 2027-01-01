const PATHS = {
  first:'M6 5v14M18 5l-8 7 8 7',
  previous: 'M15 5l-8 7 8 7',
  next: 'M9 5l8 7-8 7',
  last: 'M18 5v14M6 5l8 7-8 7',
  flip: 'M7 4v14M3 14l4 4 4-4M17 20V6M13 10l4-4 4 4',
} as const;

export type IconName = keyof typeof PATHS;

/** Decorative only: the button or link around it must supply the accessible name. */
export function Icon({ name }: { name: IconName }) {
  return <Drawing path={PATHS[name]} />;
}

export function Drawing({ path }: { path: string }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

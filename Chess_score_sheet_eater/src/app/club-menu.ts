/** The website's main menu. The club's pages use it too, see Club_site/src/app/Layout.tsx. */
export const CLUB_MENU = {
  club: { label: 'Club', address: '/', icon: 'M3 11l9-8 9 8M5 9.5V21h14V9.5M10 21v-6h4v6' },
  news: { label: 'News', address: '/news/', icon: 'M4 5h13v14H6a2 2 0 0 1-2-2zM17 9h3v8a2 2 0 0 1-2 2M7 9h7M7 12h7M7 15h4' },
  league: { label: 'League', address: '/overview/', icon: 'M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3M12 14v4M8 20h8' },
  reader: { label: 'Score sheets', address: '/Chess_score_sheet_eater/', icon: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 9h8M8 12h8M8 15h5' },
} as const;

const PATHS: Record<string, string> = {
  back: 'M15 5l-7 7 7 7',
  close: 'M6 6l12 12M18 6L6 18',
  play: 'M8 5.5v13l10.5-6.5z',
  pause: 'M8 5.5v13M16 5.5v13',
  rewind: 'M11 7l-5 5 5 5M18 7l-5 5 5 5',
  forward: 'M13 7l5 5-5 5M6 7l5 5-5 5',
  'chapter-back': 'M6 6v12M18 7l-7 5 7 5',
  'chapter-next': 'M18 6v12M6 7l7 5-7 5',
  chapters: 'M5 6h14M5 12h14M5 18h9',
  quote: 'M6 17c0-4 1-7 4-9M13 17c0-4 1-7 4-9M6 17h3M13 17h3',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  plus: 'M12 5v14M5 12h14',
  trash: 'M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12',
  copy: 'M9 9h10v10H9zM5 15V5h10',
  edit: 'M5 19h4L19 9l-4-4L5 15z',
  text: 'M5 6h14M12 6v13M9 19h6',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  share: 'M12 15V4M8 8l4-4 4 4M6 11H5v9h14v-9h-1',
  listen: 'M5 16v-4a7 7 0 0114 0v4M5 15h3v5H5zM16 15h3v5h-3z',
  study: 'M4 6c3-1 6-1 8 1 2-2 5-2 8-1v12c-3-1-6-1-8 1-2-2-5-2-8-1zM12 7v12',
};

export function Icon({ name, size = 20 }: { name: string; size?: number }) {
  const filled = name === 'play';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={filled ? 1 : 1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="icon"
    >
      <path d={PATHS[name] ?? ''} />
    </svg>
  );
}

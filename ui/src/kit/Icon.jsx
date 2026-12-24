// [path, size of the drawing]. An icon is shown at the size it is drawn at.
const ICONS = {
  fleet: ["M3 4h14v5H3zM3 11h14v5H3zM6 6.5h.01M6 13.5h.01", 20],
  deployments: ["M10 13V3M6 7l4-4 4 4M3 13v4h14v-4", 20],
  workflows: ["M3 3h5v5H3zM12 12h5v5h-5zM5.5 8v6.5H12", 20],
  snapshots: ["M3 6h3l1.5-2h5L14 6h3v10H3zM10 13.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5", 20],
  secrets: ["M4 9h12v8H4zM7 9V6a3 3 0 016 0v3", 20],
  presets: ["M3 6h8M15 6h2M3 14h2M9 14h8M13 4v4M7 12v4", 20],
  config: ["M5 3h7l3 3v11H5zM8 9h4M8 12h4", 20],
  keys: ["M7 13a3.5 3.5 0 100-7 3.5 3.5 0 000 7M10.5 9.5H17v3M14 9.5V12", 20],
  costs: ["M10 2.5v15M13.5 6.5C13 5.2 11.7 4.5 10 4.5c-2 0-3.5 1-3.5 2.7C6.5 11 13.5 9.2 13.5 12.8c0 1.7-1.5 2.7-3.5 2.7-1.8 0-3.2-.8-3.7-2.2", 20],
  activity: ["M2.5 10H6l2.5-6 3.5 12 2-6h3.5", 20],
  health: ["M10 16.5S3 12.5 3 7.8A3.6 3.6 0 0110 6a3.6 3.6 0 017 1.8c0 4.7-7 8.7-7 8.7z", 20],
  theme: ["M10 3a7 7 0 100 14 7 7 0 000-14zM10 3v14M10 7l5-1.5M10 11h7M10 15l4-.5", 20],
  reload: ["M16.5 10a6.5 6.5 0 11-2-4.7M16.5 3v3.5H13", 20],
  logout: ["M8 3H4v14h4M8 10h9M14 7l3 3-3 3", 20],
  collapse: ["M12 5l-5 5 5 5", 20],
  expand: ["M8 5l5 5-5 5", 20],
  close: ["M3 3l10 10M13 3L3 13", 16],
  copy: ["M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3", 16],
  done: ["M3 8.5l3.5 3.5L13 4.5", 16],
  show: ["M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM8 10a2 2 0 100-4 2 2 0 000 4", 16],
  hide: ["M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM8 10a2 2 0 100-4 2 2 0 000 4M3 13L13 3", 16],
  up: ["M2 6.5L5 3.5L8 6.5", 10],
  down: ["M2 3.5L5 6.5L8 3.5", 10],
};

export const iconNames = Object.keys(ICONS);

/** Decoration only: the button or link around it carries the label. */
export function Icon({ name }) {
  const [path, size] = ICONS[name] || [];
  if (!path) return null;
  return (
    <svg
      class="sp-icon"
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

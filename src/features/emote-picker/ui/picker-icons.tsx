const shapes = {
  sevenTV: 'M2.5 7.5h5.7L4.6 17 M9 7.5h5.2 M11.6 7.5V17 M15.5 7.5 18.4 17l2.9-9.5',
  betterTTV:
    'M5 5.5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-7l-4 3v-3H5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z M8.5 10.5h.01 M15.5 10.5h.01 M9.8 13.5a3.5 3.5 0 0 0 4.4 0',
  ffz: 'M2.5 17V7h4.2 M2.5 12h3.4 M9.5 17V7h4.2 M9.5 12h3.4 M16.5 7h5l-5 10h5',
  twitch: 'M4 3.5h16v11l-4.5 4.5H12l-3 2v-2H4Z M10 8v5 M15 8v5',
  channel: 'M9.5 4 7 20 M17 4l-2.5 16 M5 9h15 M4 15h15',
  global: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M3 12h18 M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18Z',
  recent: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M12 7v5l3 2',
  lock: 'M7 10V7a5 5 0 0 1 10 0v3 M6 10h12a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Z M12 14v3',
  search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Z M15.5 15.5 20 20',
  close: 'M6 6l12 12 M18 6 6 18',
};

export function PickerIcon({ name }: { name: keyof typeof shapes }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={shapes[name]} />
    </svg>
  );
}

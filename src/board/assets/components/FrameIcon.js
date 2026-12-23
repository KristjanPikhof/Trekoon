const paths = {
  sort: "M8 3v18m-5-5 5 5 5-5M16 21V3m-5 5 5-5 5 5",
  filter: "M3 5h18M3 12h12M3 19h6",
  chevron: "m6 9 6 6 6-6",
  settings: "M3 6h5m5 0h8M3 18h9m5 0h4M8 6a2.5 2.5 0 1 1 5 0 2.5 2.5 0 1 1-5 0m4 12a2.5 2.5 0 1 1 5 0 2.5 2.5 0 1 1-5 0",
  file: "M5 2h9l5 5v15H5zM14 2v6h5M8 12h8M8 16h6",
  expand: "M14 4h6v6M20 4l-6 6M4 14v6h6M4 20l6-6",
  clock: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2",
  person: "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0",
  checked: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M7 12l4 4 6-7",
  hidden: "M3 3l18 18M6 6Q3 8 2 12q5 9 14 6M10 5q8-1 12 7l-2 3M9 10a3 3 0 0 0 5 4",
  alert: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 7v5m0 4v.1",
  circle: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0",
  link: "M10 7l2-2a5 5 0 0 1 7 7l-2 2M7 10l-2 2a5 5 0 0 0 7 7l2-2M9 15l6-6",
  house: "M3 10 12 3l9 7v11h-7v-7h-4v7H3z",
  sidebar: "M3 4h18v16H3zM9 4v16",
  hide: "m11 7-5 5 5 5m7-10-5 5 5 5",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  list: "M8 5h13M8 12h13M8 19h13M3 5h.2M3 12h.2M3 19h.2",
  board: "M3 4h18v16H3zM9 4v16m6-16v16",
  activity: "M2 12h5l4-9 4 18 3-9h4",
  archive: "M2 3h20v5H2zm2 5v13h16V8m-11 5h6",
  folder: "M2 5h8l2 3h10v12H2z",
  layers: "m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5",
  search: "M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0zm-2 6 6 6",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0zM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1",
  moon: "M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z",
};

export function frameIcon(name) {
  return `<svg class="frame-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[name]}"/></svg>`;
}

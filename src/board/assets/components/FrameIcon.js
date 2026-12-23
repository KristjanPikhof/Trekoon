const paths = {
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

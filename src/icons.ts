const custom = {
  back: '<path d="m10 5-7 7 7 7M3 12h18"/>',
  left: '<path d="m15 5-7 7 7 7"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
  text: '<path d="M3 19 9.1 5h1.1l6 14M5.1 14h9.1M15.8 11.9q.8-1.5 3-1.5 2.9 0 2.9 3V19m0-4.9q-6.4-.1-6.4 2.9 0 2.1 2.4 2.1 2.8 0 4-2.6"/>',
  guides: '<path d="M2 5h3m3 0h3m3 0h3m3 0h2M2 19h20M8.3 15.5l3.4-7.4h.6l3.4 7.4m-6.2-2h5"/>',
  shuffle: '<path d="M3 6h2q3 0 5 4l3 5q2 3 5 3h3m-4-4 4 4-4 4M3 18h2q2.5 0 4-2.9m4-6.2Q14.7 6 17 6h4m-4-4 4 4-4 4"/>',
  alignLeft: '<path d="M3 5h18M3 10h12M3 15h18M3 20h12"/>',
  alignCenter: '<path d="M3 5h18M6 10h12M3 15h18M6 20h12"/>',
  alignRight: '<path d="M3 5h18M9 10h12M3 15h18M9 20h12"/>',
  curve: '<path d="M4 18Q4 5 20 5M4 18V5h16"/><circle cx="4" cy="5" r="2" fill="var(--surface)"/><circle cx="4" cy="18" r="2" fill="currentColor"/><circle cx="20" cy="5" r="2" fill="currentColor"/>',
  paths: '<path d="M4 15C4 6 12 18 12 9M12 9C12 2 20 12 20 6"/><circle cx="4" cy="17" r="2.4"/><circle cx="12" cy="9" r="2.4" fill="var(--surface)"/><circle cx="20" cy="5" r="2.4"/>',
  magnet: '<path d="M4 4h5v10a3 3 0 0 0 6 0V4h5v10a8 8 0 0 1-16 0ZM4 9h5m6 0h5"/>',
  rectangle: '<rect x="3.5" y="4" width="17" height="16" rx="1"/>',
  ellipse: '<circle cx="12" cy="12" r="8.75"/>',
  code: '<path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16"/>',
  collection: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
};
export type Icon = keyof typeof custom | 'pen' | 'bucket' | 'eraser' | 'folder' | 'search' | 'save' | 'download' |
  'upload' | 'cursor' | 'chevron-down' | 'redo' | 'undo' | 'close' | 'copy' | 'grid' | 'minus' | 'moon' |
  'plus' | 'sun' | 'refresh' | 'settings' | 'shortcuts' | 'trash';
export function icon(id: Icon, size = 18) {
  const attrs = `aria-hidden="true" class="icon" style="--size:${size}px"`;
  if (id in custom) return `<svg ${attrs} viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none">${custom[id as keyof typeof custom]}</svg>`;
  // Keep the URL on the inline property so it resolves relative to the page.
  return `<span class="icon mask" aria-hidden="true" style="--size:${size}px;mask-image:url(&quot;${import.meta.env.BASE_URL}icons/${id}.svg&quot;)"></span>`;
}

// The 3keys mark: three dots, two filled in bitcoin orange: any 2 of 3.
export const ORANGE = '#f7931a';
export const logo = (cls = 'logo') => `<svg class="${cls}" viewBox="0 0 34 10" aria-hidden="true"><circle cx="5" cy="5" r="4" fill="${ORANGE}"/><circle cx="17" cy="5" r="4" fill="${ORANGE}"/><circle cx="29" cy="5" r="3.25" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
// The name, with the 3 in bitcoin orange.
export const wordmark = (cls = 'logo') => `${logo(cls)}<span class="b3">3</span>KEYS`;

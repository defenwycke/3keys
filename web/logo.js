// The 3keys mark: three dots in a triangle (three keys), two bitcoin orange and the right one black.
export const ORANGE = '#f7931a';
export const logo = (cls = 'logo') => `<svg class="${cls}" viewBox="0 0 12 11" aria-hidden="true"><circle cx="6" cy="2.9" r="2.5" fill="${ORANGE}"/><circle cx="2.9" cy="8.1" r="2.5" fill="${ORANGE}"/><circle cx="9.1" cy="8.1" r="2.5" fill="currentColor"/></svg>`;
// The name, with the 3 in bitcoin orange.
export const wordmark = (cls = 'logo') => `${logo(cls)}<span class="b3">3</span>KEYS`;

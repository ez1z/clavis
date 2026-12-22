import type { APIRoute } from 'astro';
import { NAV_ICONS } from '../components/nav-icon-paths';

/**
 * The five menu icons as one cached file, drawn by the phone bottom bar with <use>.
 * Inline on every page they cost about 0.4 KB (compressed), which pushed the
 * programme page past the first 14 KB a phone receives in one round trip.
 * The stroke is set here; its colour is the text colour of the <svg> that uses them.
 */
const svg =
  '<svg xmlns="http://www.w3.org/2000/svg"><defs>' +
  Object.entries(NAV_ICONS)
    .map(
      ([name, body]) =>
        `<symbol id="${name}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</symbol>`,
    )
    .join('') +
  '</defs></svg>';

export const GET: APIRoute = () =>
  new Response(svg, { headers: { 'Content-Type': 'image/svg+xml' } });

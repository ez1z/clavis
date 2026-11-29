import type { APIRoute } from 'astro';
import { MARK_FLAG, MARK_INK, MARK_LEAF, WORD_PATH } from '../components/logo-paths';

/**
 * The logo's traced paths as one cached file, drawn by <Logo> with <use>. Inline, they
 * added about 2 KB (compressed) to every page, which pushed pages past the first
 * 14 KB a phone receives in one round trip, and first paint on Slow 3G past 2 s.
 * Colours are the tokens, inherited from the page through <use>.
 */
const svg =
  '<svg xmlns="http://www.w3.org/2000/svg"><defs>' +
  '<g id="mark" fill-rule="evenodd">' +
  `<path style="fill:var(--logo-leaf)" d="${MARK_LEAF}"/>` +
  `<path style="fill:var(--logo-ink)" d="${MARK_INK}"/>` +
  `<path style="fill:var(--logo-flag)" d="${MARK_FLAG}"/>` +
  '</g>' +
  `<path id="word" fill-rule="evenodd" style="fill:var(--logo-ink)" d="${WORD_PATH}"/>` +
  '</defs></svg>';

export const GET: APIRoute = () =>
  new Response(svg, { headers: { 'Content-Type': 'image/svg+xml' } });

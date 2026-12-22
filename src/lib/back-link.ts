/**
 * Breadcrumb and back links (components/Breadcrumb.astro, issue #68). A crumb
 * is a fixed link to the parent page, so following it opens the parent fresh:
 * no search text, filters, "Show more" pages or scroll. When the page the
 * student came from is that same parent on Clavis, going back in history
 * returns them to where they were instead. Without JavaScript the link works
 * as before.
 */

/** True when following `href` should be `history.back()` instead. */
export function goesBackTo(
  href: string,
  referrer: string,
  origin: string,
  historyLength: number,
): boolean {
  if (!referrer || historyLength < 2) return false;
  let previous: URL;
  let target: URL;
  try {
    previous = new URL(referrer);
    target = new URL(href, origin);
  } catch {
    return false;
  }
  return (
    previous.origin === origin &&
    target.origin === origin &&
    previous.pathname.replace(/\/$/, '') === target.pathname.replace(/\/$/, '')
  );
}

/** Makes every `a[data-back]` go back in history when it leads to the previous page. */
export function wireBackLinks(root: ParentNode = document): void {
  for (const link of root.querySelectorAll<HTMLAnchorElement>('a[data-back]')) {
    link.addEventListener('click', (event) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (!goesBackTo(link.href, document.referrer, location.origin, history.length)) return;
      event.preventDefault();
      history.back();
    });
  }
}

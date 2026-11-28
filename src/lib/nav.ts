import { splitLangPath, type Lang } from '../i18n/config';
import type { MessageKey } from '../i18n';

export type NavSection = 'home' | 'universities' | 'scholarships' | 'discussions' | 'my';

export interface NavItem {
  section: NavSection;
  labelKey: MessageKey;
  /** The phone bottom bar's short label: five equal tabs leave about 54 px per word. */
  tabKey: MessageKey;
  href: string;
}

/** The five main tabs: desktop header and phone bottom bar share this list. */
export function navItems(lang: Lang): NavItem[] {
  return [
    { section: 'home', labelKey: 'nav.home', tabKey: 'nav.home', href: `/${lang}` },
    {
      section: 'universities',
      labelKey: 'nav.universities',
      tabKey: 'nav.tab.universities',
      href: `/${lang}/search`,
    },
    {
      section: 'scholarships',
      labelKey: 'nav.scholarships',
      tabKey: 'nav.tab.scholarships',
      href: `/${lang}/scholarships`,
    },
    {
      section: 'discussions',
      labelKey: 'nav.discussions',
      tabKey: 'nav.tab.discussions',
      href: `/${lang}/discussions`,
    },
    { section: 'my', labelKey: 'nav.my', tabKey: 'nav.my', href: `/${lang}/my` },
  ];
}

const SECTION_PREFIXES: [prefix: string, section: NavSection][] = [
  ['/search', 'universities'],
  ['/universities', 'universities'],
  ['/programs', 'universities'],
  ['/colleges', 'universities'],
  ['/compare', 'universities'],
  ['/scholarships', 'scholarships'],
  ['/discussions', 'discussions'],
  ['/my', 'my'],
];

/** Which main tab a pathname belongs to, for `aria-current` and the active style. */
export function activeSection(pathname: string): NavSection | null {
  const { rest } = splitLangPath(pathname);
  if (rest === '') return 'home';
  for (const [prefix, section] of SECTION_PREFIXES) {
    if (rest === prefix || rest.startsWith(`${prefix}/`)) return section;
  }
  return null;
}

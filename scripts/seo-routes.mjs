import { execFileSync } from 'child_process';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

export const BASE_URL = 'https://chrobox.net';

const ALL_SEO_LOCALES = [
  { code: 'en', pathPrefix: '', htmlLang: 'en' },
  { code: 'ko', pathPrefix: '/ko', htmlLang: 'ko' },
  { code: 'ja', pathPrefix: '/ja', htmlLang: 'ja' },
  { code: 'zh-CN', pathPrefix: '/zh-cn', htmlLang: 'zh-CN' },
  { code: 'zh-TW', pathPrefix: '/zh-tw', htmlLang: 'zh-TW' },
  { code: 'es', pathPrefix: '/es', htmlLang: 'es' },
  { code: 'fr', pathPrefix: '/fr', htmlLang: 'fr' },
  { code: 'de', pathPrefix: '/de', htmlLang: 'de' },
  { code: 'pt-BR', pathPrefix: '/pt-br', htmlLang: 'pt-BR' },
  { code: 'it', pathPrefix: '/it', htmlLang: 'it' },
  { code: 'nl', pathPrefix: '/nl', htmlLang: 'nl' },
  { code: 'pl', pathPrefix: '/pl', htmlLang: 'pl' },
  { code: 'tr', pathPrefix: '/tr', htmlLang: 'tr' },
  { code: 'id', pathPrefix: '/id', htmlLang: 'id' },
  { code: 'vi', pathPrefix: '/vi', htmlLang: 'vi' },
  { code: 'th', pathPrefix: '/th', htmlLang: 'th' },
  { code: 'hi', pathPrefix: '/hi', htmlLang: 'hi' },
  { code: 'ar', pathPrefix: '/ar', htmlLang: 'ar' },
  { code: 'ru', pathPrefix: '/ru', htmlLang: 'ru' },
  { code: 'ms', pathPrefix: '/ms', htmlLang: 'ms' },
];

const INDEXABLE_LOCALE_CODES = new Set(ALL_SEO_LOCALES.map((locale) => locale.code));

// Blog posts already earning impressions in Search Console (non-brand queries) plus the
// app-blocking cluster targeted for growth. Crawl-budget concentration for indexing.
const PRIORITY_BLOG_SLUGS = new Set([
  'does-timeboxing-work',
  'how-to-lock-apps-on-iphone',
  'how-to-stop-checking-phone-while-studying',
  'reduce-phone-addiction',
  'daily-reflection-template',
  'time-blocking-vs-time-boxing',
  'time-boxing-vs-pomodoro',
  '5-time-boxing-strategies',
  'eat-the-frog-time-boxing',
  'what-is-time-boxing',
  'best-time-boxing-apps',
  'how-to-block-distracting-apps',
  'app-blocker-plus-timeboxing',
  'digital-detox-focus-routine',
]);
export const SEO_LOCALES = ALL_SEO_LOCALES.filter((locale) => INDEXABLE_LOCALE_CODES.has(locale.code));

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = join(__dirname, '..');

function discoverBlogSources() {
  const dataDir = join(PROJECT_ROOT, 'src', 'data');
  const blogBatchSources = readdirSync(dataDir)
    .filter((filename) => /^blogBatch\d+\.ts$/.test(filename))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .map((filename) => `src/data/${filename}`);

  return ['src/data/blogPosts.ts', ...blogBatchSources, 'src/data/blogDaily.ts'];
}

const BLOG_SOURCES = discoverBlogSources();
const DAILY_SOURCE = 'src/data/blogDaily.ts';
// Translation packs for the 18 non-en/ko locales (titles, excerpts, list copy).
const LOCALIZED_SOURCES = readdirSync(join(PROJECT_ROOT, 'src', 'data', 'localized'))
  .filter((filename) => filename.endsWith('.ts'))
  .sort()
  .map((filename) => `src/data/localized/${filename}`);
// One pack per locale (zh-CN → zhCN.ts, pt-BR → ptBR.ts); the rest (index, types,
// uiCopy) is shared by every translated page.
const localizedPackSource = (localeCode) =>
  `src/data/localized/${localeCode.replace(/-([A-Za-z])/g, (_, letter) => letter.toUpperCase())}.ts`;
const LOCALIZED_SHARED_SOURCES = LOCALIZED_SOURCES.filter(
  (source) => !ALL_SEO_LOCALES.some((locale) => localizedPackSource(locale.code) === source),
);

// Daily posts are written in en, ko, or both (src/data/blogDaily.ts) and have no
// page in the other locales, so their route groups carry only those languages.
function extractDailyLanguages() {
  const source = readFileSync(join(PROJECT_ROOT, 'src', 'data', 'blogDaily.ts'), 'utf8');
  const koStart = source.indexOf('export const koDaily');
  const contentStart = source.indexOf('export const contentDaily');
  const slugsIn = (text) => [...text.matchAll(/slug:\s*['"`]([^'"`]+)['"`]/g)].map((match) => match[1]);
  const languages = new Map();
  for (const [lang, text] of [['en', source.slice(0, koStart)], ['ko', source.slice(koStart, contentStart)]]) {
    for (const slug of slugsIn(text)) languages.set(slug, [...(languages.get(slug) ?? []), lang]);
  }
  return languages;
}

const TEMPLATE_SOURCE = 'src/data/scheduleTemplates.ts';
const COMPARISON_SOURCE = 'src/data/comparisons.ts';
const TAXONOMY_SOURCE = 'src/lib/blogTaxonomy.ts';

function readProjectFile(relativePath) {
  const absolutePath = join(PROJECT_ROOT, relativePath);
  if (!existsSync(absolutePath)) {
    throw new Error(`Missing SEO source file: ${relativePath}`);
  }
  return readFileSync(absolutePath, 'utf8');
}

function extractSlugs(relativePaths) {
  const slugs = new Set();

  for (const relativePath of relativePaths) {
    const source = readProjectFile(relativePath);
    const matches = source.matchAll(/slug:\s*['"`]([^'"`]+)['"`]/g);

    for (const match of matches) {
      slugs.add(match[1]);
    }
  }

  return [...slugs];
}

/**
 * Blog posts carry their own publish date, which is a far better `lastmod`
 * than the source file's mtime — editing one batch file used to bump the
 * lastmod of every post in the sitemap.
 */
function extractBlogEntries(relativePaths) {
  const entries = new Map();

  for (const relativePath of relativePaths) {
    const source = readProjectFile(relativePath);

    for (const match of source.matchAll(/slug:\s*['"`]([^'"`]+)['"`]/g)) {
      const slug = match[1];
      const after = source.slice(match.index, match.index + 600);
      const dateMatch = after.match(/\bdate:\s*['"`](\d{4}-\d{2}-\d{2})['"`]/);
      const updatedMatch = after.match(/\bupdated:\s*['"`](\d{4}-\d{2}-\d{2})['"`]/);
      const localesUpdatedMatch = after.match(/\blocalesUpdated:\s*['"`](\d{4}-\d{2}-\d{2})['"`]/);
      // A substantive revision (`updated`) is the post's real last modification.
      const date = [dateMatch?.[1], updatedMatch?.[1]].filter(Boolean).sort().pop();
      // The 18 translated locales can change on a different day than en/ko.
      const localesDate = [date, localesUpdatedMatch?.[1]].filter(Boolean).sort().pop();

      if (!entries.has(slug) || (date && !entries.get(slug).date)) {
        // `published` and `source` let list pages tell a new or retitled post (the card
        // changes) from a body-only revision (the card stays the same).
        entries.set(slug, { date, localesDate, published: dateMatch?.[1], source: relativePath });
      }
    }
  }

  return [...entries].map(([slug, dates]) => ({ slug, ...dates }));
}

/**
 * Comparisons carry their own `updated` date, read the same way as blog dates:
 * fixing one competitor's price used to bump the lastmod of all 15 comparisons.
 */
function extractComparisonDates() {
  const source = readProjectFile(COMPARISON_SOURCE);
  const dates = new Map();

  for (const match of source.matchAll(/slug:\s*['"`]([^'"`]+)['"`]/g)) {
    const after = source.slice(match.index, match.index + 200);
    const updated = after.match(/\bupdated:\s*['"`](\d{4}-\d{2}-\d{2})['"`]/)?.[1];

    if (updated) {
      dates.set(match[1], updated);
    }
  }

  return dates;
}

// Each cluster with its member posts, read the same way as the slugs below.
function extractCategoryMembers() {
  const source = readProjectFile(TAXONOMY_SOURCE);
  const starts = [...source.matchAll(/\bid:\s*['"`][\w-]+['"`]/g)].map((match) => match.index);
  return starts
    .map((start, index) => {
      const block = source.slice(start, starts[index + 1] ?? source.length);
      const slug = block.match(/slug:\s*['"`]([^'"`]+)['"`]/)?.[1];
      const list = block.match(/members:\s*\[([\s\S]*?)\]/)?.[1] ?? '';
      return { slug, members: [...list.matchAll(/['"`]([^'"`]+)['"`]/g)].map((match) => match[1]) };
    })
    .filter((cluster) => cluster.slug);
}

function extractCategorySlugs() {
  const source = readProjectFile(TAXONOMY_SOURCE);
  const slugs = [];
  const clusterStartRegex = /\bid:\s*['"`][\w-]+['"`]/g;
  for (const match of source.matchAll(clusterStartRegex)) {
    const after = source.slice(match.index, match.index + 400);
    const slugMatch = after.match(/slug:\s*['"`]([^'"`]+)['"`]/);
    if (slugMatch) {
      slugs.push(slugMatch[1]);
    }
  }
  return [...new Set(slugs)];
}

/*
 * lastmod = when the sources behind a page were last committed.
 *
 * File mtimes are useless here: a fresh CI checkout stamps every file with the
 * clone time, so each deploy claimed every template/comparison/category page
 * changed that day — and search engines learn to ignore a sitemap whose
 * lastmod is always "today". Vercel clones shallowly, and in a shallow clone
 * the boundary commit appears to add every file, so a date that comes from a
 * boundary commit is discarded in favour of seo/lastmod.json, which full-history
 * builds (local) write and commit.
 */
const LASTMOD_MANIFEST = join(PROJECT_ROOT, 'seo', 'lastmod.json');
const today = () => new Date().toISOString().slice(0, 10);

function git(args) {
  try {
    // `git log -p` over the blog sources runs to megabytes; the 1 MB default would
    // throw and read as "no history".
    return execFileSync('git', args, {
      cwd: PROJECT_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 512 * 1024 * 1024,
    }).trim();
  } catch {
    return undefined;
  }
}

const IS_SHALLOW = git(['rev-parse', '--is-shallow-repository']) === 'true';
const SHALLOW_BOUNDARY = new Set(
  (existsSync(join(PROJECT_ROOT, '.git', 'shallow'))
    ? readFileSync(join(PROJECT_ROOT, '.git', 'shallow'), 'utf8')
    : ''
  ).split('\n').filter(Boolean),
);
const manifest = existsSync(LASTMOD_MANIFEST) ? JSON.parse(readFileSync(LASTMOD_MANIFEST, 'utf8')) : {};
const resolvedDates = {};

function latestSourceDate(relativePaths) {
  const key = [...relativePaths].sort().join('|');

  if (!(key in resolvedDates)) {
    resolvedDates[key] = resolveSourceDate(relativePaths, key);
  }

  return resolvedDates[key];
}

function resolveSourceDate(relativePaths, key) {
  // Uncommitted edits (local build) — today is the honest date.
  if (git(['status', '--porcelain', '--', ...relativePaths])) {
    return today();
  }

  const [sha, date] = (git(['log', '-1', '--format=%H %cs', '--', ...relativePaths]) ?? '').split(' ');

  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date) && !SHALLOW_BOUNDARY.has(sha)) {
    return date;
  }

  if (manifest[key]) {
    return manifest[key];
  }

  // No git at all: last resort is the old mtime behaviour.
  const latestMs = Math.max(
    ...relativePaths.map((relativePath) => statSync(join(PROJECT_ROOT, relativePath)).mtimeMs),
  );
  return new Date(latestMs).toISOString().slice(0, 10);
}

/*
 * List and category pages show post cards — title, excerpt, category — never a body.
 * Dating them by whole-file commits moved every list whenever a body was edited
 * (12/14: fixing two posts' bodies moved 18 locale lists and 20 category pages with no
 * visible change). These dates come only from commits whose diff added or removed one
 * of those card lines.
 */
const LISTING_LINE = '^[[:space:]]*(title|excerpt|category):';

function listingChangeDates(relativePath) {
  const key = `listing:${relativePath}`;

  if (!(key in resolvedDates)) {
    const committed = (git(['log', '--format=%H %cs', `-G${LISTING_LINE}`, '--', relativePath]) ?? '')
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split(' '))
      .filter(([sha, date]) => !SHALLOW_BOUNDARY.has(sha) && /^\d{4}-\d{2}-\d{2}$/.test(date))
      .map(([, date]) => date);
    // Uncommitted card edits (local build) — today is the honest date.
    const pending = git(['diff', 'HEAD', '--name-only', `-G${LISTING_LINE}`, '--', relativePath]) ? [today()] : [];
    // A shallow clone cuts the history short; the committed manifest has the rest.
    const recorded = IS_SHALLOW && Array.isArray(manifest[key]) ? manifest[key] : [];
    resolvedDates[key] = [...new Set([...committed, ...pending, ...recorded])].sort();
  }

  return resolvedDates[key];
}

const latestListingDate = (relativePaths) => relativePaths.flatMap(listingChangeDates).sort().pop();

/*
 * /blog shows English cards only and /ko/blog Korean cards only, but every blog source
 * holds both languages, so one shared date moved /blog whenever a Korean card changed
 * (12/16: retitling a Korean daily post, and every Korean publish day before that).
 * Each changed card line is credited to the list it shows on: a title or excerpt with
 * Hangul is a Korean card, one without is an English card. A category value is not
 * always in the card's language, so it follows the title or excerpt changed in the same
 * hunk (a new post adds all three together); changed on its own, it counts for both.
 * Crediting it to both every time moved /ko/blog on each English publish day (12/17).
 */
const HANGUL = /[\uac00-\ud7a3]/;
const CARD_DIFF_LINE = /^[+-]\s*(title|excerpt|category):(.*)$/;

function listingChangeDatesByLang(relativePath) {
  const key = `listing-lang:${relativePath}`;

  if (!(key in resolvedDates)) {
    const found = { en: new Set(), ko: new Set() };
    const parse = (patch, fixedDate) => {
      let date = fixedDate;
      let skip = false;
      let hunk = { card: false, category: false };
      const endHunk = () => {
        if (hunk.category && !hunk.card) {
          found.en.add(date);
          found.ko.add(date);
        }
        hunk = { card: false, category: false };
      };
      for (const line of (patch ?? '').split('\n')) {
        const header = line.match(/^@@@ ([0-9a-f]{40}) (\d{4}-\d{2}-\d{2})$/);
        if (header || line.startsWith('@@ ')) endHunk();
        if (header) {
          [, , date] = header;
          skip = SHALLOW_BOUNDARY.has(header[1]);
          continue;
        }
        if (skip || !date || line.startsWith('+++') || line.startsWith('---')) continue;
        const card = line.match(CARD_DIFF_LINE);
        if (!card) continue;
        if (card[1] === 'category' && !HANGUL.test(card[2])) {
          hunk.category = true;
          continue;
        }
        hunk.card = true;
        found[HANGUL.test(card[2]) ? 'ko' : 'en'].add(date);
      }
      endHunk();
    };
    parse(git(['log', '-p', '-U0', '--format=@@@ %H %cs', `-G${LISTING_LINE}`, '--', relativePath]));
    // Uncommitted card edits (local build) — today is the honest date.
    parse(git(['diff', 'HEAD', '-U0', '--', relativePath]), today());
    // A shallow clone cuts the history short; the committed manifest has the rest.
    const recorded = IS_SHALLOW && manifest[key] && typeof manifest[key] === 'object' ? manifest[key] : {};
    resolvedDates[key] = Object.fromEntries(
      ['en', 'ko'].map((lang) => [lang, [...new Set([...found[lang], ...(recorded[lang] ?? [])])].sort()]),
    );
  }

  return resolvedDates[key];
}

/** Publish dates of the en and ko posts, each read with the `lang` of its own entry. */
function publishedByLang(relativePaths) {
  const published = { en: [], ko: [] };

  for (const relativePath of relativePaths) {
    const source = readProjectFile(relativePath);
    const starts = [...source.matchAll(/slug:\s*['"`]([^'"`]+)['"`]/g)].map((match) => match.index);

    starts.forEach((start, index) => {
      const entry = source.slice(start, starts[index + 1] ?? source.length);
      const lang = entry.match(/\blang:\s*['"`](en|ko)['"`]/)?.[1];
      const date = entry.match(/\bdate:\s*['"`](\d{4}-\d{2}-\d{2})['"`]/)?.[1];
      if (lang && date) published[lang].push(date);
    });
  }

  return published;
}

/** Full-history builds refresh the committed manifest that shallow CI builds fall back to. */
export function writeLastmodManifest() {
  if (IS_SHALLOW || !git(['rev-parse', '--git-dir'])) {
    return false;
  }

  const next = Object.fromEntries(Object.entries({ ...manifest, ...resolvedDates }).sort());

  if (JSON.stringify(next) !== JSON.stringify(manifest)) {
    writeFileSync(LASTMOD_MANIFEST, `${JSON.stringify(next, null, 2)}\n`);
  }

  return true;
}

function normalizedEnglishPath(path) {
  if (!path || path === '/') {
    return '/';
  }

  const normalized = path.startsWith('/') ? path : `/${path}`;
  return normalized.length > 1 && normalized.endsWith('/')
    ? normalized.slice(0, -1)
    : normalized;
}

export function localizedPath(localeCode, englishPath) {
  const locale = SEO_LOCALES.find((item) => item.code === localeCode) ?? SEO_LOCALES[0];
  const path = normalizedEnglishPath(englishPath);

  if (!locale.pathPrefix) {
    return path;
  }

  return path === '/' ? locale.pathPrefix : `${locale.pathPrefix}${path}`;
}

function pathMap(enPath) {
  return Object.fromEntries(
    SEO_LOCALES.map((locale) => [locale.code, localizedPath(locale.code, enPath)]),
  );
}

function routeGroup(enPath, options = {}) {
  const allPaths = pathMap(enPath);
  const paths = options.locales
    ? Object.fromEntries(Object.entries(allPaths).filter(([code]) => options.locales.includes(code)))
    : allPaths;

  return {
    enPath,
    koPath: allPaths.ko,
    paths,
    // Sitemap section this group belongs to; drives sitemap-<section>.xml.
    section: options.section ?? 'pages',
    changefreq: options.changefreq ?? 'monthly',
    priority: options.priority ?? '0.8',
    // Overrides `lastmod` for every locale except en/ko (see localesUpdated).
    localeLastmod: options.localeLastmod,
    lastmod: options.lastmod ?? latestSourceDate([
      ...BLOG_SOURCES,
      TEMPLATE_SOURCE,
      COMPARISON_SOURCE,
      'src/screens/Home.tsx',
    ]),
  };
}

export function urlForPath(path) {
  return path === '/' ? BASE_URL : `${BASE_URL}${path}`;
}

export function localeForPath(path) {
  const normalized = normalizedEnglishPath(path);
  const segment = normalized.split('/').filter(Boolean)[0];

  return SEO_LOCALES.find((locale) => locale.pathPrefix.slice(1).toLowerCase() === segment?.toLowerCase())?.code ?? 'en';
}

export function htmlLangForLocale(localeCode) {
  return (SEO_LOCALES.find((locale) => locale.code === localeCode) ?? SEO_LOCALES[0]).htmlLang;
}

export function getSeoRouteGroups() {
  const blogLastmod = latestSourceDate(BLOG_SOURCES);
  // The 18 translated /<lc>/blog lists never show daily posts (those exist only in
  // en/ko — see getBlogPosts), so a new daily post must not move their lastmod.
  // Counting blogDaily.ts here bumped all 18 lists every morning with no change on them.
  // Each list shows only its own pack's titles and excerpts, so a fix in ar.ts moves
  // /ar/blog alone — one shared date bumped all 18 for a change on one of them.
  // A list shows cards, not bodies: it changes when a post is added or a card line
  // (title, excerpt, category) changes — in its own pack for a translated list. Neither
  // the batch files' nor the pack's whole-file commit date will do: both also hold the
  // bodies, so a one-line body fix moved all 18 lists (12/13, 12/14).
  const nonDailyBlogSources = BLOG_SOURCES.filter((source) => source !== DAILY_SOURCE);
  const latestTranslatedPostPublished = extractBlogEntries(nonDailyBlogSources)
    .map((entry) => entry.published)
    .filter(Boolean)
    .sort()
    .pop();
  const sharedPackDate = latestSourceDate(LOCALIZED_SHARED_SOURCES);
  const localeBlogListLastmod = Object.fromEntries(
    SEO_LOCALES.filter((locale) => locale.code !== 'en' && locale.code !== 'ko').map((locale) => {
      const pack = localizedPackSource(locale.code);
      const packCardDate = LOCALIZED_SOURCES.includes(pack) ? latestListingDate([pack]) : undefined;
      return [locale.code, [sharedPackDate, packCardDate, latestTranslatedPostPublished].filter(Boolean).sort().pop()];
    }),
  );
  const published = publishedByLang(BLOG_SOURCES);
  const listLastmod = (lang) => [
    ...BLOG_SOURCES.flatMap((source) => listingChangeDatesByLang(source)[lang]),
    ...published[lang],
  ].filter(Boolean).sort().pop() ?? blogLastmod;
  const blogListLastmod = listLastmod('en');
  const koBlogListLastmod = listLastmod('ko');
  // A member's revision counts for a category page only if it changed the member's card
  // that day — a revision that kept the title and excerpt leaves the page as it was.
  const allPackCardDates = new Set(
    LOCALIZED_SOURCES.filter((source) => !LOCALIZED_SHARED_SOURCES.includes(source)).flatMap(listingChangeDates),
  );
  const cardDate = (entry) => [
    entry.published,
    entry.date && listingChangeDates(entry.source).includes(entry.date) ? entry.date : undefined,
  ].filter(Boolean).sort().pop();
  const localeCardDate = (entry) => [
    cardDate(entry),
    entry.localesDate && allPackCardDates.has(entry.localesDate) ? entry.localesDate : undefined,
  ].filter(Boolean).sort().pop();
  const taxonomyLastmod = latestSourceDate([TAXONOMY_SOURCE]);
  const blogEntryBySlug = new Map(extractBlogEntries(BLOG_SOURCES).map((entry) => [entry.slug, entry]));
  const dailyLanguages = extractDailyLanguages();
  const latestDate = (dates) => dates.filter(Boolean).sort().pop();
  const templateLastmod = latestSourceDate([TEMPLATE_SOURCE, 'src/screens/ScheduleTemplate.tsx']);
  const comparisonDates = extractComparisonDates();
  const comparisonPageLastmod = latestSourceDate(['src/screens/ComparisonPage.tsx']);
  // The /compare list shows every comparison, so it changes when any of them does.
  const comparisonLastmod = comparisonDates.size
    ? latestDate([...comparisonDates.values(), latestSourceDate(['src/screens/ComparisonList.tsx'])])
    : latestSourceDate([COMPARISON_SOURCE, 'src/screens/ComparisonPage.tsx']);
  const siteLastmod = latestSourceDate([
    'src/screens/Home.tsx',
    'src/app/page.tsx',
    'src/app/[locale]/page.tsx',
    'src/components/Hero.tsx',
    'src/i18n/en.json',
    'src/i18n/ko.json',
  ]);

  const groups = [
    routeGroup('/', { changefreq: 'weekly', priority: '1.0', lastmod: siteLastmod, section: 'pages' }),
    routeGroup('/blog', {
      changefreq: 'weekly',
      priority: '0.9',
      lastmod: blogListLastmod,
      localeLastmod: { ...localeBlogListLastmod, ko: koBlogListLastmod },
      section: 'pages',
    }),
    routeGroup('/templates', { changefreq: 'weekly', priority: '0.9', lastmod: templateLastmod, section: 'pages' }),
    routeGroup('/compare', { changefreq: 'monthly', priority: '0.85', lastmod: comparisonLastmod, section: 'pages' }),
    // A category page lists its member posts, so it changes when one of them does —
    // not whenever any blog source file is committed (which moved all 120 at once).
    ...extractCategoryMembers().map(({ slug, members }) => {
      const entries = members.map((member) => blogEntryBySlug.get(member)).filter(Boolean);
      const lastmod = latestDate([taxonomyLastmod, ...entries.map(cardDate)]) ?? blogLastmod;
      const localesDate = latestDate([taxonomyLastmod, ...entries.map(localeCardDate)]);
      return routeGroup(`/blog/category/${slug}`, {
        changefreq: 'weekly',
        priority: '0.85',
        lastmod,
        localeLastmod: localesDate && localesDate !== lastmod ? localesDate : undefined,
        section: 'categories',
      });
    }),
    ...extractBlogEntries(BLOG_SOURCES).map(({ slug, date, localesDate }) => {
      // Priority pages: those already earning impressions in Search Console, plus the
      // new app-blocking cluster we want crawled and ranked first. Raised crawl priority
      // + weekly changefreq concentrates crawl budget where it converts.
      const isPriority = PRIORITY_BLOG_SLUGS.has(slug);
      return routeGroup(`/blog/${slug}`, {
        changefreq: isPriority ? 'weekly' : 'monthly',
        priority: isPriority ? '0.9' : '0.8',
        lastmod: date ?? blogLastmod,
        localeLastmod: localesDate && localesDate !== date ? localesDate : undefined,
        locales: dailyLanguages.get(slug),
        section: 'blog',
      });
    }),
    ...extractSlugs([TEMPLATE_SOURCE]).map((slug) => (
      routeGroup(`/templates/${slug}`, {
        changefreq: 'monthly',
        priority: '0.8',
        lastmod: templateLastmod,
        section: 'templates',
      })
    )),
    ...extractSlugs([COMPARISON_SOURCE]).map((slug) => (
      routeGroup(`/compare/${slug}`, {
        changefreq: 'monthly',
        priority: '0.8',
        lastmod: latestDate([comparisonDates.get(slug) ?? comparisonLastmod, comparisonPageLastmod]),
        section: 'compare',
      })
    )),
  ];

  const seen = new Set();
  return groups.filter((group) => {
    const key = `${group.enPath}|${group.koPath}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

export function getPrerenderRoutes() {
  return getSeoRouteGroups().flatMap((group) => Object.values(group.paths));
}

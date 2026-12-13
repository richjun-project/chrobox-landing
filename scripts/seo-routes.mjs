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
        entries.set(slug, { date, localesDate });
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
    return execFileSync('git', args, { cwd: PROJECT_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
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
  // The English bodies also live in the blog batch files, but a translated list never
  // shows them: it changes when its pack does (titles, excerpts) or when a post is added
  // or substantively revised (the post's own localesDate). Counting the batch files'
  // commit date moved all 18 lists for a one-line edit to an English body.
  const nonDailyBlogSources = BLOG_SOURCES.filter((source) => source !== DAILY_SOURCE);
  const latestTranslatedPostDate = extractBlogEntries(nonDailyBlogSources)
    .map((entry) => entry.localesDate)
    .filter(Boolean)
    .sort()
    .pop();
  const localeBlogListLastmod = Object.fromEntries(
    SEO_LOCALES.filter((locale) => locale.code !== 'en' && locale.code !== 'ko').map((locale) => {
      const pack = localizedPackSource(locale.code);
      const packDate = latestSourceDate([
        ...LOCALIZED_SHARED_SOURCES,
        ...(LOCALIZED_SOURCES.includes(pack) ? [pack] : []),
      ]);
      return [locale.code, [packDate, latestTranslatedPostDate].filter(Boolean).sort().pop()];
    }),
  );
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
      lastmod: blogLastmod,
      localeLastmod: localeBlogListLastmod,
      section: 'pages',
    }),
    routeGroup('/templates', { changefreq: 'weekly', priority: '0.9', lastmod: templateLastmod, section: 'pages' }),
    routeGroup('/compare', { changefreq: 'monthly', priority: '0.85', lastmod: comparisonLastmod, section: 'pages' }),
    // A category page lists its member posts, so it changes when one of them does —
    // not whenever any blog source file is committed (which moved all 120 at once).
    ...extractCategoryMembers().map(({ slug, members }) => {
      const entries = members.map((member) => blogEntryBySlug.get(member)).filter(Boolean);
      const lastmod = latestDate([taxonomyLastmod, ...entries.map((entry) => entry.date)]) ?? blogLastmod;
      const localesDate = latestDate([taxonomyLastmod, ...entries.map((entry) => entry.localesDate)]);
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

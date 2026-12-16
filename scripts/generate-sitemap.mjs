import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { writeFileSync } from 'fs';
import { createJiti } from 'jiti';
import { BASE_URL, SEO_LOCALES, getSeoRouteGroups, urlForPath, writeLastmodManifest } from './seo-routes.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = join(__dirname, '..');
const SITEMAP_PATH = join(PROJECT_ROOT, 'public', 'sitemap.xml');

// Translation coverage gate: a blog URL only enters the sitemap (and its
// hreflang cluster) when the locale actually has a translated body. Untranslated
// locales fall back to English at render time — advertising those URLs to
// crawlers as localized content invites soft-duplicate indexing.
const jiti = createJiti(import.meta.url, { interopDefault: true });
const { LOCALIZED_CONTENT } = await jiti.import(join(PROJECT_ROOT, 'src/data/localized/index.ts'));
const { blogContents } = await jiti.import(join(PROJECT_ROOT, 'src/data/blogPosts.ts'));

function blogSlugFromPath(enPath) {
  const match = enPath.match(/^\/blog\/(?!category\/)([^/]+)$/);
  return match ? match[1] : null;
}

function localeAllowed(group, localeCode) {
  if (group.section !== 'blog') return true;
  const slug = blogSlugFromPath(group.enPath);
  if (!slug) return true;
  if (localeCode === 'en') return Boolean(blogContents.en?.[slug]);
  if (localeCode === 'ko') return Boolean(blogContents.ko?.[slug]);
  return Boolean(LOCALIZED_CONTENT[localeCode]?.blogContents?.[slug]);
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// en/ko carry the original copy; the other locales are translations that can be
// revised on their own schedule (group.localeLastmod: one date for all of them, or
// a date per locale when each locale has its own source).
function lastmodFor(group, localeCode) {
  // /ko/blog shows Korean cards only, so a list group may give ko its own date.
  if (localeCode === 'ko' && typeof group.localeLastmod === 'object' && group.localeLastmod?.ko) {
    return group.localeLastmod.ko;
  }
  if (!group.localeLastmod || localeCode === 'en' || localeCode === 'ko') {
    return group.lastmod;
  }
  return typeof group.localeLastmod === 'string'
    ? group.localeLastmod
    : group.localeLastmod[localeCode] ?? group.lastmod;
}

function groupDates(group) {
  const localeDates = typeof group.localeLastmod === 'object' && group.localeLastmod
    ? Object.values(group.localeLastmod)
    : [group.localeLastmod];
  return [group.lastmod, ...localeDates].filter(Boolean);
}

function renderUrlEntry(path, group, localeCode) {
  const alternates = [
    ...SEO_LOCALES.filter((locale) => localeAllowed(group, locale.code)).map(
      (locale) => [locale.code, urlForPath(group.paths[locale.code])],
    ),
    // A post written only in Korean has no English page for x-default to point at.
    ...(localeAllowed(group, 'en') ? [['x-default', urlForPath(group.enPath)]] : []),
  ];

  return `  <url>
    <loc>${escapeXml(urlForPath(path))}</loc>
    <lastmod>${lastmodFor(group, localeCode)}</lastmod>
    <changefreq>${group.changefreq}</changefreq>
    <priority>${group.priority}</priority>
${alternates.map(([lang, href]) => `    <xhtml:link rel="alternate" hreflang="${lang}" href="${escapeXml(href)}"/>`).join('\n')}
  </url>`;
}

// One sitemap per section instead of a single 3.5 MB file. Each URL carries 21
// hreflang alternates, so a flat sitemap grows ~2.4 KB per URL; splitting keeps
// each file small enough for Search Console to report per-section coverage.
const SECTION_ORDER = ['pages', 'categories', 'blog', 'templates', 'compare'];

const groupsBySection = new Map(SECTION_ORDER.map((section) => [section, []]));
for (const group of getSeoRouteGroups()) {
  const section = groupsBySection.has(group.section) ? group.section : 'pages';
  groupsBySection.get(section).push(group);
}

let gatedUrlCount = 0;

function renderUrlset(groups) {
  const body = groups
    .flatMap((group) =>
      Object.entries(group.paths).flatMap(([localeCode, path]) => {
        if (!localeAllowed(group, localeCode)) {
          gatedUrlCount += 1;
          return [];
        }
        return [renderUrlEntry(path, group, localeCode)];
      }),
    )
    .join('\n\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:xhtml="http://www.w3.org/1999/xhtml">

${body}

</urlset>
`;
}

const sections = [];
for (const section of SECTION_ORDER) {
  const groups = groupsBySection.get(section);
  if (!groups.length) continue;

  const filename = `sitemap-${section}.xml`;
  const path = join(PROJECT_ROOT, 'public', filename);
  const xml = renderUrlset(groups);
  writeFileSync(path, xml);

  const lastmod = groups
    .flatMap(groupDates)
    .reduce((latest, date) => (date > latest ? date : latest), '0000-00-00');
  const urlCount = (xml.match(/<url>/g) || []).length;
  sections.push({ filename, lastmod, urlCount });
  console.log(`Generated public/${filename} (${urlCount} URLs)`);
}

const index = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sections
  .map((section) => `  <sitemap>
    <loc>${escapeXml(`${BASE_URL}/${section.filename}`)}</loc>
    <lastmod>${section.lastmod}</lastmod>
  </sitemap>`)
  .join('\n')}
</sitemapindex>
`;

writeFileSync(SITEMAP_PATH, index);
console.log(`Generated ${SITEMAP_PATH} (index of ${sections.length} sitemaps, ${sections.reduce((sum, s) => sum + s.urlCount, 0)} URLs)`);
console.log(`Translation gate: excluded ${gatedUrlCount} untranslated blog URLs from the sitemap.`);

// Full-history (local) builds refresh seo/lastmod.json for shallow CI clones — commit it.
if (writeLastmodManifest()) {
  console.log('[sitemap] lastmod manifest refreshed (seo/lastmod.json)');
}

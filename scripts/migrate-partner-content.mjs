#!/usr/bin/env node
// Migrates 3 static partner-acquisition pages from
// zymo-backend/functions/seo/partnerContent.js:
//   /earn-from-your-car   (generateEarnPageContentHtml)
//   /partner              (generatePartnerLandingHtml)
//   /partner/faq          (generatePartnerFAQHtml)
//
// Partner blog listing + posts are Firestore-driven and are deferred to
// Phase 5's nightly refresh workflow.
//
// titles/descriptions/canonicals come from backend metaConfigs getters —
// never hardcoded here, so banned claims and title drift cannot re-enter.

import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import yaml from 'js-yaml';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const ZYMO_BACKEND = path.resolve(__dirname, '../../zymo-backend/functions/seo');
const OUT_DIR = path.resolve(__dirname, '../src/content/partner');

const PARTNER_PAGES = [
  {
    fileSlug: 'earn-from-your-car',
    urlSlug: 'earn-from-your-car',
    kind: 'earn',
    metaGetter: { fn: 'getLandingPageMeta', arg: 'earn-from-your-car' },
    generatorFn: 'generateEarnPageContentHtml',
  },
  {
    fileSlug: 'partner-landing',
    urlSlug: 'partner',
    kind: 'landing',
    metaGetter: { fn: 'getPartnerPageMeta', arg: 'landing' },
    generatorFn: 'generatePartnerLandingHtml',
  },
  {
    fileSlug: 'partner-faq',
    urlSlug: 'partner/faq',
    kind: 'faq',
    metaGetter: { fn: 'getPartnerPageMeta', arg: 'faq' },
    generatorFn: 'generatePartnerFAQHtml',
  },
];

function toYaml(v) {
  if (typeof v !== 'string') return JSON.stringify(v);
  if (v.length > 200 || v.includes('\n')) {
    return `|\n${v.split('\n').map((l) => `  ${l}`).join('\n')}`;
  }
  return `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

async function main() {
  const partner = require(path.join(ZYMO_BACKEND, 'partnerContent.js'));
  const metaConfigs = require(path.join(ZYMO_BACKEND, 'metaConfigs.js'));
  await fs.mkdir(OUT_DIR, { recursive: true });

  let written = 0;
  for (const page of PARTNER_PAGES) {
    const fn = partner[page.generatorFn];
    if (typeof fn !== 'function') {
      console.warn(`[skip] ${page.urlSlug} — ${page.generatorFn} is not exported`);
      continue;
    }
    const bodyHtml = fn();
    if (!bodyHtml) {
      console.warn(`[skip] ${page.urlSlug} — generator returned empty`);
      continue;
    }

    const getter = metaConfigs[page.metaGetter.fn];
    const meta = typeof getter === 'function' ? getter(page.metaGetter.arg) : null;
    if (!meta || !meta.title || !meta.description) {
      console.warn(`[skip] ${page.urlSlug} — metaConfigs.${page.metaGetter.fn}(${JSON.stringify(page.metaGetter.arg)}) returned no title/description`);
      continue;
    }

    // Pull the schema stack from backend based on page kind.
    let schemas = [];
    try {
      if (page.kind === 'faq' && typeof metaConfigs.getPartnerFAQSchema === 'function') {
        const faqSchema = metaConfigs.getPartnerFAQSchema();
        if (faqSchema) schemas.push(faqSchema);
      }
      if ((page.kind === 'landing' || page.kind === 'earn') && typeof metaConfigs.getPartnerHowToSchema === 'function') {
        const howToSchema = metaConfigs.getPartnerHowToSchema();
        if (howToSchema) schemas.push(howToSchema);
      }
      // EXP-02: /partner landing also carries its platform-comparison FAQPage.
      if (page.kind === 'landing' && typeof metaConfigs.getPartnerLandingFAQSchema === 'function') {
        const landingFaqSchema = metaConfigs.getPartnerLandingFAQSchema();
        if (landingFaqSchema) schemas.push(landingFaqSchema);
      }
    } catch (e) {
      console.warn(`[warn] partner schema fetch failed for ${page.urlSlug}: ${e.message}`);
    }

    const frontMatter = {
      slug: page.fileSlug,
      kind: page.kind,
      title: meta.title,
      description: meta.description,
      canonical: meta.canonical,
      bodyHtml,
      schemas,
    };
    const body = yaml.dump(frontMatter, { lineWidth: -1, noRefs: true, quotingType: '"', forceQuotes: false });
    await fs.writeFile(path.join(OUT_DIR, `${page.fileSlug}.md`), `---\n${body}---\n\n`, 'utf8');
    written++;
  }
  console.log(`Migrated ${written}/${PARTNER_PAGES.length} partner pages`);
}

main().catch((err) => { console.error('FATAL:', err); process.exit(1); });

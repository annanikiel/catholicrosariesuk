#!/usr/bin/env node
// Builds the website: site/content/*.json + site/static/* -> _site/
//
//   node site/build/build.mjs
//
// GitHub Actions runs this on every push to main. If a JSON file has a mistake, the build stops with
// a message saying which file and where, and the live site stays as it was.
import { readFile, writeFile, cp, rm, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { ctx, esc, md, href, sections, privacyBody, linkActionBody, notFoundBody, thankYouBody } from './render.mjs';
import { buildMap } from './map.mjs';

const siteDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.resolve(siteDir, '..', '_site');
// The site's folder on the web server: "/catholicrosariesuk" on github.io, "" on the custom domain.
// Only the 404 page needs it, because it can be shown at any address.
const basePath = (process.env.BASE_PATH || '').replace(/\/+$/, '');

class ContentError extends Error {}

// Adds ?v=<fingerprint> to our own CSS and JS files, so browsers fetch the new copy after every change
// instead of mixing an old cached script with a new page.
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
const versions = {};
function v(file) {
  if (!(file in versions)) {
    const p = path.join(siteDir, 'static', file);
    versions[file] = existsSync(p) ? createHash('sha256').update(readFileSync(p)).digest('hex').slice(0, 10) : '';
  }
  return versions[file] ? `${file}?v=${versions[file]}` : file;
}

async function readJson(name) {
  const file = path.join(siteDir, 'content', name);
  const text = await readFile(file, 'utf8');
  try {
    return JSON.parse(text);
  } catch (err) {
    const pos = Number(/position (\d+)/.exec(err.message)?.[1]);
    let where = '';
    if (Number.isFinite(pos)) {
      const before = text.slice(0, pos).split('\n');
      where = ` around line ${before.length}, column ${before.at(-1).length + 1}`;
    }
    throw new ContentError(
      `site/content/${name} isn't valid JSON${where}.\n  ${err.message}\n` +
        `  Common causes: a missing comma between items, a comma after the last item, or a straight " inside text (use “ ” instead).`,
    );
  }
}

function attempt(where, fn) {
  try {
    return fn();
  } catch (err) {
    if (err instanceof ContentError) throw err;
    throw new ContentError(`Problem in ${where}: ${err.message}\n  Check the spelling of the field names and that nothing is missing.`);
  }
}

// Themes: site.json "theme" picks one for everyone. Adding ?theme=linen (or chapel, or original) to any
// page address previews another one in your own browser only, until you close the tab.
const THEMES = ['original', 'linen', 'chapel'];
function themeTags(theme) {
  const chosen = THEMES.includes(theme) ? theme : 'original';
  return `<script>
(function () {
  var themes = ${JSON.stringify(THEMES)}, chosen = ${JSON.stringify(chosen)}, t = chosen;
  try {
    var q = new URLSearchParams(location.search).get('theme');
    if (themes.indexOf(q) >= 0) sessionStorage.setItem('cruk-theme', q);
    var s = sessionStorage.getItem('cruk-theme');
    if (themes.indexOf(s) >= 0) t = s;
  } catch (e) {}
  var files = ${JSON.stringify(Object.fromEntries(THEMES.map((n) => [n, v(`theme-${n}.css`)])))};
  if (t !== 'original') document.write('<link rel="stylesheet" href="' + files[t] + '">');
})();
</script>
<noscript>${chosen === 'original' ? '' : `<link rel="stylesheet" href="${v(`theme-${chosen}.css`)}">`}</noscript>`;
}

// Google Analytics: only when site.json has an "analytics.googleId", and only after the visitor accepts.
function analyticsId(site) {
  const id = (site.analytics?.googleId || '').trim();
  if (!id) return '';
  if (!/^G-[A-Z0-9]{4,}$/.test(id)) throw new ContentError(`site.json "analytics.googleId" should look like G-XXXXXXXXXX, but it's "${id}".`);
  return id;
}
function cookieBanner(site, id) {
  const b = site.analytics.banner || {};
  return `<div class="cookie-banner" id="cookie-banner" data-ga="${esc(id)}" role="dialog" aria-label="Cookies" hidden>
  <p>${md(b.text || 'May I use cookies to count visits with Google Analytics?')}</p>
  <div class="cookie-buttons">
    <button type="button" class="btn btn-dark btn-sm" data-consent="accept">${md(b.accept || 'Accept')}</button>
    <button type="button" class="btn btn-blush btn-sm" data-consent="reject">${md(b.reject || 'No thanks')}</button>
  </div>
</div>`;
}

function layout(site, { title, description, body, main = '', noindex = false, pagePath = '', base = '' }) {
  const canonical = site.siteUrl.replace(/\/+$/, '') + '/' + pagePath;
  const nav = site.nav.map((n) => `<a href="${href(n.href)}">${md(n.label)}</a>`).join('\n      ');
  const ga = analyticsId(site);
  const footerLinks = site.footer.links.map((l) => `<a href="${href(l.href)}">${md(l.label)}</a>`)
    .concat(ga ? [`<button type="button" class="link-button" data-cookie-settings>${md(site.analytics.settingsLink || 'Cookie settings')}</button>`] : [])
    .join(' · ');
  return `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${base ? `<base href="${esc(base)}">\n` : ''}<title>${esc(title)}</title>
${description ? `<meta name="description" content="${esc(description)}">\n` : ''}${noindex ? '<meta name="robots" content="noindex">\n' : ''}<link rel="icon" type="image/png" sizes="64x64" href="images/favicon.png">
<link rel="icon" type="image/png" sizes="32x32" href="images/favicon-32.png">
<link rel="apple-touch-icon" href="images/apple-touch-icon.png">
${noindex ? '' : `<link rel="canonical" href="${esc(canonical)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(site.siteName)}">
<meta property="og:title" content="${esc(title)}">
${description ? `<meta property="og:description" content="${esc(description)}">\n` : ''}<meta property="og:url" content="${esc(canonical)}">
<meta property="og:image" content="${esc(site.siteUrl.replace(/\/+$/, ''))}/images/og-image.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
`}<meta name="theme-color" content="#2A0B14">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,400;0,9..144,600;1,9..144,400;1,9..144,600&family=Nunito+Sans:wght@400;600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="${v('styles.css')}">
${themeTags(site.theme)}
<script>
// Shows one random version of blocks that have several (see "variants" in content/home.json),
// avoiding the one this visitor saw last time.
window.cruk = { chosen: {}, pick: function (box) {
  var group = box.getAttribute('data-variants'), items = box.querySelectorAll('[data-variant]'), n = items.length, i = this.chosen[group];
  if (i === undefined || i >= n) {
    var last = -1, key = 'cruk-variant-' + group;
    try { last = parseInt(localStorage.getItem(key), 10); } catch (e) {}
    do { i = Math.floor(Math.random() * n); } while (n > 1 && i === last);
    try { localStorage.setItem(key, String(i)); } catch (e) {}
    this.chosen[group] = i;
  }
  for (var k = 0; k < n; k++) items[k].hidden = k !== i;
}, pickSome: function (box, count) {
  // Shows a few random items out of all of them (used for reviews).
  var items = [].slice.call(box.children).filter(function (el) { return el.tagName !== 'SCRIPT'; });
  for (var i = items.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = items[i]; items[i] = items[j]; items[j] = t; }
  items.forEach(function (el, k) { el.hidden = k >= count; box.appendChild(el); });
} };
</script>
</head>
<body>

<header class="site-header">
  <nav class="container nav" aria-label="Main">
    <a href="${href('./#top')}" class="brand">
      <img src="images/logo-160.png" alt="" width="40" height="50">
      <span>${md(site.brand.name)}<span class="accent">${md(site.brand.accent)}</span></span>
    </a>
    <div class="nav-links">
      ${nav}
      <a href="${href(site.navButton.href)}" class="btn btn-pink btn-sm">${md(site.navButton.label)}</a>
    </div>
  </nav>
</header>

<main${main ? ` class="${main}"` : ''}>
${body}
</main>

<footer class="site-footer">
  <div class="container footer-inner">
    <span>© <span id="year">${new Date().getFullYear()}</span> ${md(site.footer.copyright)}</span>
    <span>${footerLinks}</span>
  </div>
</footer>

${ga ? cookieBanner(site, ga) : ''}
<script type="application/json" id="cruk-text">${JSON.stringify(site.forms).replace(/</g, '\\u003c')}</script>
<script src="config.js?v=${process.env.GITHUB_RUN_ID || Date.now()}"></script>
<script src="${v('script.js')}"></script>
</body>
</html>
`;
}

async function build() {
  const site = await readJson('site.json');
  const home = await readJson('home.json');
  const privacy = await readJson('privacy.json');
  const confirm = await readJson('newsletter-confirm.json');
  const unsubscribe = await readJson('unsubscribe.json');
  const notFound = await readJson('not-found.json');
  const thankYou = await readJson('thank-you.json');
  ctx.site = site;
  ctx.asset = v; // photos get ?v=<fingerprint> too, so a replaced photo shows straight away
  ctx.reviews = await readJson('reviews.json');
  ctx.map = await buildMap(await readJson('orders-map.json'), home.map?.origin, home.map?.startView);
  for (const w of ctx.map.warnings) {
    console.warn(`! ${w}`);
    if (process.env.GITHUB_ACTIONS) console.log(`::warning title=Map place skipped::${w}`);
  }

  const pages = {};

  ctx.isHome = true;
  const order = home.sectionOrder || Object.keys(sections);
  const homeBody = order
    .map((name) => {
      if (!sections[name]) throw new ContentError(`home.json "sectionOrder" has "${name}", which isn't a section. Available: ${Object.keys(sections).join(', ')}.`);
      if (!home[name]) throw new ContentError(`home.json "sectionOrder" lists "${name}", but there's no "${name}" block in home.json.`);
      return attempt(`home.json → "${name}"`, () => sections[name](home[name]));
    })
    .join('\n');
  pages['index.html'] = attempt('home.json', () =>
    layout(site, { title: home.meta.title, description: home.meta.description, body: homeBody }),
  );

  ctx.isHome = false;
  pages['privacy.html'] = attempt('privacy.json', () =>
    layout(site, { title: privacy.meta.title, description: privacy.meta.description, body: privacyBody(privacy), main: 'page', pagePath: 'privacy.html' }),
  );
  pages['newsletter-confirm.html'] = attempt('newsletter-confirm.json', () =>
    layout(site, { title: confirm.meta.title, body: linkActionBody(confirm), main: 'page', noindex: true }),
  );
  pages['unsubscribe.html'] = attempt('unsubscribe.json', () =>
    layout(site, { title: unsubscribe.meta.title, body: linkActionBody(unsubscribe), main: 'page', noindex: true }),
  );
  // Lives in its own folder so the address is short: catholicrosaries.uk/thankyou
  const tyPath = String(thankYou.path || 'thankyou').replace(/[^a-z0-9-]/gi, '') || 'thankyou';
  pages[`${tyPath}/index.html`] = attempt('thank-you.json', () =>
    layout(site, { title: thankYou.meta.title, body: thankYouBody(thankYou, home.newsletter), main: 'page', noindex: true, base: basePath + '/' }),
  );
  pages['404.html'] = attempt('not-found.json', () =>
    layout(site, { title: notFound.meta.title, body: notFoundBody(notFound), main: 'page', noindex: true, base: basePath + '/' }),
  );

  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  await cp(path.join(siteDir, 'static'), outDir, { recursive: true });
  for (const [name, html] of Object.entries(pages)) {
    await mkdir(path.dirname(path.join(outDir, name)), { recursive: true });
    await writeFile(path.join(outDir, name), html);
  }
  // Detailed map outlines, fetched by the page only when the map is zoomed in.
  await writeFile(path.join(outDir, 'map-detail.json'), JSON.stringify(ctx.map.detailShapes.map((s) => [s.d, s.visited ? 1 : 0])));
  console.log(`Built ${Object.keys(pages).length} pages into ${path.relative(process.cwd(), outDir) || outDir}`);
}

build().catch((err) => {
  if (err instanceof ContentError) {
    console.error(`\n✗ ${err.message}\n`);
    if (process.env.GITHUB_ACTIONS) console.log(`::error title=Website content problem::${err.message.split('\n')[0]}`);
  } else {
    console.error(err);
  }
  process.exit(1);
});

# skywalker.fish

Personal website with Chinese and English editions, built with plain HTML, CSS and JavaScript and hosted as a static site on Cloudflare Pages. Everything on it is public; there is no login, no application flow and no backend.

## Layout

One page with four anchored sections — `#about`, `#projects`, `#essays`, `#contact` — under a hero with the name, role and portrait. The header stays sticky; the section links sit on the centre line, the language switch on the right, and a `<details>` menu replaces the links below 600px. An essay opens as its own view at `#/essays/<slug>`; its back link (and the browser's back button) returns the reader to the exact spot on the home page they left, while choosing another section from an essay goes to that section.

Older links keep working: `#/essays`, `#/projects` and `#/contact` scroll to their section, and the removed `#/portfolio`, `#/adventures`, `#/albums`, `#/signup` and `#/admin` routes land on the top of the page.

The visual system (warm paper background, deep-red accent, serif display type, hairline lists, red contact block) lives in `style.css` under the tokens at the top. The Chinese edition relaxes the display tracking and leading, because CJK glyphs fill the em box.

## Language editions

- English: `https://skywalker.fish/` · Chinese: `https://skywalker.fish/zh/`
- Each essay also has a page of its own in both languages: `/en/essays/<slug>/` and `/zh/essays/<slug>/`.
- The path names the language. An older `?lang=` link still works and moves to the matching path. The root names no language: a remembered choice opens the Chinese page from there, otherwise every visitor starts in English regardless of browser preferences. Switching still works when local storage is blocked, and switching changes the address in place.
- Hash routes are shared between editions. Changing language keeps the current section, the essay year filter and the reading position; on an article the other edition is fetched before the page swaps so no loading state flashes.
- Header labels carry the other edition's text in `data-alt`; the stylesheet reserves that width under each label, so the header keeps the same geometry in both languages. `applyLanguageChrome()` in `i18n.js` runs from `index.html` before the first paint and again on every change.
- Shared interface copy lives in `i18n.js`; both dictionaries must have the same keys.

## Essays and faithful originals

`essays/<slug>.html` contains the original authored text. Do not edit originals merely to translate them or correct their wording.

`essay-catalog.js` declares stable slugs, original language, dates, translated titles and the `kind` of each piece (`diary`, `fiction` or `essay`), which the list shows as a tag. The list can be filtered by year. English versions live in `essays/en/`; Chinese translations of the English original and mixed-language diary live in `essays/zh/`.

The default reader is a single column in the selected language. An English original stays verbatim in the English edition. Readers may choose Original, Translation or Compare. Comparison aligns paragraphs in two columns on wider screens and groups each original paragraph with its translation on mobile.

Keep paragraph order, paragraph breaks, intentional blank stanzas, dates, links and meaning when adding a translation. English translations are reading aids; the original remains authoritative. Downloadable project documents keep their original language and are labeled accordingly.

## Prerendered pages, search engines and AI assistants

Every page is prerendered: `tools/build.cjs` runs the app in jsdom and writes its output into `<main>`, so search engines, AI crawlers and slow connections get the full content without running any script; `app.js` keeps that markup on load instead of drawing it again. The essay list links to the real essay pages, and a plain click still opens the essay inside the home page.

After changing any copy, essay, project or the shell in `index.html`, run

```sh
npm --prefix tests run build
```

and commit the result. It writes `index.html` (the shell and the English home), `zh/index.html`, `en/essays/*/index.html`, `zh/essays/*/index.html`, `404.html`, `sitemap.xml`, `robots.txt`, `llms.txt` and `llms-full.txt`, with titles, descriptions, canonical and language links, Open Graph tags and schema.org data (Person, ProfilePage, Blog, BlogPosting) in every head. Bump `UPDATED` in `tools/build.cjs` when content changes. The tests fail when a generated file is out of date.

## Development and verification

Use Node.js 24 or newer for the development checks:

```sh
npm --prefix tests ci
npm --prefix tests run check
npm --prefix tests test
python3 -m http.server 8765 --bind 127.0.0.1
```

The tests cover language precedence and persistence, section routing and legacy routes, the header geometry, the year filter, stale requests, original/translation/comparison reading, translated paragraph coverage and verbatim preservation of the English original, and that no login or API code remains.

## Hosting

Cloudflare Pages serves the repository root as static files (`wrangler.toml`); `404.html` answers unknown addresses and `_redirects` sends the bare `/en/` and essay folders home. Pushing to `main` deploys and triggers the cache purge workflow. `node_modules` and tests are not application assets.

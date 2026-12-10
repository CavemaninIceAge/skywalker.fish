#!/usr/bin/env node
/* Prerenders every page of skywalker.fish and writes the files that search engines and AI
   assistants read. The app itself draws each page inside jsdom, so the static HTML is exactly what
   a visitor's browser shows; app.js then keeps that markup instead of drawing it again.

   Run after changing any content (copy, essays, projects):
     npm --prefix tests run build          writes the files below
     npm --prefix tests run build:check    only reports files that are out of date (the tests run this too)

   Writes: index.html (English home; its shell is the template for every page), zh/index.html,
   en/essays/<slug>/index.html, zh/essays/<slug>/index.html, 404.html, sitemap.xml, robots.txt,
   llms.txt and llms-full.txt. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const { JSDOM, VirtualConsole } = require(require.resolve('jsdom', { paths: [path.join(root, 'tests')] }));

const ORIGIN = 'https://skywalker.fish';
// The date the content last changed: sitemap <lastmod> and the profile's dateModified.
const UPDATED = '2026-12-10';
const LANGS = ['en', 'zh'];
const HTML_LANG = { en: 'en', zh: 'zh-CN' };
const OG_LOCALE = { en: 'en_US', zh: 'zh_CN' };
const PERSON_ID = `${ORIGIN}/#person`;
const WEBSITE_ID = `${ORIGIN}/#website`;
const AVATAR = { id: `${ORIGIN}/#avatar`, url: `${ORIGIN}/images/avatar.png`, width: 375, height: 400 };
const PERSON_NAME = { en: 'Tianxing Yu', zh: '于天行' };
const KIND_KEYS = { diary: 'kindDiary', fiction: 'kindFiction', essay: 'kindEssay' };

// Short third-person facts for structured data and llms.txt, restating what the page itself says.
const PROFILE = {
  en: {
    summary: 'Undergraduate at Peking University (entered 2025) in finance and computer science; a developer and financial researcher, born in Harbin, currently focusing on machine learning.',
    knowsAbout: ['Computer science', 'Machine learning', 'Finance', 'Quantitative finance', 'Software development'],
    birthPlace: 'Harbin',
  },
  zh: {
    summary: '北京大学 2025 级本科生，关注金融学与计算机科学；开发者、金融研究员，出生于哈尔滨，近来主要学习机器学习。',
    knowsAbout: ['计算机科学', '机器学习', '金融学', '量化金融', '软件开发'],
    birthPlace: '哈尔滨',
  },
};

const homeUrl = lang => ORIGIN + (lang === 'zh' ? '/zh/' : '/');
const essayUrl = (slug, lang) => `${ORIGIN}/${lang}/essays/${slug}/`;
const other = lang => (lang === 'zh' ? 'en' : 'zh');
const attr = value => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const jsonLd = data => JSON.stringify({ '@context': 'https://schema.org', '@graph': data }).replace(/</g, '\\u003c');
const fileUrl = file => ORIGIN + encodeURI(file);

/* === The template === */
const templateSource = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
function replaceOnce(html, pattern, replacement, what) {
  let count = 0;
  const result = html.replace(pattern, () => { count++; return replacement; });
  if (count !== 1) throw new Error(`index.html: expected one ${what}, found ${count}`);
  return result;
}
// index.html is both the hand-edited shell and the English home page; strip what the build adds.
const template = replaceOnce(
  replaceOnce(templateSource, /<!-- generated:head -->[\s\S]*?<!-- \/generated:head -->/g, '<!-- generated:head --><!-- /generated:head -->', 'generated head block'),
  /<main id="main"[^>]*>[\s\S]*?<\/main>/g, '<main id="main" tabindex="-1"></main>', '<main>'
);
const shell = template.replace(/<script[\s\S]*?<\/script>/g, '');

/* === Drawing a page with the app === */
const appScripts = ['i18n.js', 'essay-catalog.js', 'app.js'].map(file => fs.readFileSync(path.join(root, file), 'utf8'));

async function draw(pathname) {
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => errors.push(error.message));
  virtualConsole.on('error', (...args) => errors.push(args.join(' ')));
  const dom = new JSDOM(shell, { url: ORIGIN + pathname, runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole });
  const w = dom.window;
  try {
    w.scrollTo = () => {};
    w.scrollBy = () => {};
    w.HTMLElement.prototype.scrollIntoView = () => {};
    w.fetch = async url => {
      const file = path.join(root, decodeURIComponent(new URL(String(url), w.location.href).pathname));
      if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return { ok: false, status: 404, text: async () => '' };
      return { ok: true, status: 200, text: async () => fs.readFileSync(file, 'utf8') };
    };
    for (const source of appScripts) {
      const script = w.document.createElement('script');
      script.textContent = source;
      w.document.body.appendChild(script);
    }
    const d = w.document;
    const main = d.getElementById('main');
    const essayPage = /\/essays\//.test(pathname);
    const ready = () => (essayPage ? main.querySelector('.essay-body') : main.querySelector('#contact')) && !main.querySelector('[role=status]');
    for (let waited = 0; !ready(); waited += 10) {
      if (waited > 5000) throw new Error(`${pathname}: the page never finished drawing`);
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    if (errors.length) throw new Error(`${pathname}: ${errors.join('; ')}`);
    const data = JSON.parse(w.eval(`JSON.stringify({
      messages: messages[language],
      essays,
      links,
      projects: projectList.map(project => ({ name: projectName(project), desc: t(project.desc), url: project.url, download: project.download || null, code: Boolean(project.code), shared: Boolean(project.shared) })),
      schools: schoolList.map(school => ({ name: t(school.name), detail: school.detail ? t(school.detail) : null, url: school.url || null })),
    })`));
    return {
      lang: w.eval('language'),
      title: d.title,
      skip: d.querySelector('.skip-link').outerHTML,
      header: d.querySelector('header.site-header').outerHTML,
      footer: d.querySelector('footer.site-footer').outerHTML,
      main: main.innerHTML,
      text: essayPage ? [...main.querySelectorAll('.essay-body > *')].map(el => el.textContent.trim()) : null,
      data,
    };
  } finally {
    w.close();
  }
}

function compose(page, head) {
  let html = template;
  html = replaceOnce(html, /<html lang="[^"]*">/g, `<html lang="${HTML_LANG[page.lang]}">`, '<html>');
  html = replaceOnce(html, /<!-- generated:head --><!-- \/generated:head -->/g, `<!-- generated:head -->\n${head.map(line => `    ${line}`).join('\n')}\n    <!-- /generated:head -->`, 'generated head block');
  html = replaceOnce(html, /<a class="skip-link"[\s\S]*?<\/a>/g, page.skip, 'skip link');
  html = replaceOnce(html, /<header class="site-header">[\s\S]*?<\/header>/g, page.header, 'site header');
  html = replaceOnce(html, /<main id="main" tabindex="-1"><\/main>/g, `<main id="main" tabindex="-1" data-prerendered="${page.lang}">${page.main}</main>`, '<main>');
  html = replaceOnce(html, /<footer class="site-footer">[\s\S]*?<\/footer>/g, page.footer, 'site footer');
  return html;
}

/* === Head tags and structured data === */
function commonHead({ title, description, url, lang, alternates, type }) {
  return [
    `<title>${attr(title)}</title>`,
    `<meta name="description" content="${attr(description)}" />`,
    `<meta name="author" content="Tianxing Yu (于天行)" />`,
    '<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1" />',
    `<link rel="canonical" href="${url}" />`,
    `<link rel="alternate" hreflang="en" href="${alternates.en}" />`,
    `<link rel="alternate" hreflang="zh-CN" href="${alternates.zh}" />`,
    `<link rel="alternate" hreflang="x-default" href="${alternates.en}" />`,
    `<meta property="og:type" content="${type}" />`,
    `<meta property="og:site_name" content="Tianxing Yu · 于天行" />`,
    `<meta property="og:title" content="${attr(title)}" />`,
    `<meta property="og:description" content="${attr(description)}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:locale" content="${OG_LOCALE[lang]}" />`,
    `<meta property="og:locale:alternate" content="${OG_LOCALE[other(lang)]}" />`,
    `<meta property="og:image" content="${AVATAR.url}" />`,
    `<meta property="og:image:width" content="${AVATAR.width}" />`,
    `<meta property="og:image:height" content="${AVATAR.height}" />`,
    '<meta name="twitter:card" content="summary" />',
  ];
}

function personRef(lang) {
  return { '@type': 'Person', '@id': PERSON_ID, name: PERSON_NAME[lang], url: `${ORIGIN}/` };
}

function person(lang, data) {
  const [university, ...highSchools] = data.schools;
  return {
    '@type': 'Person',
    '@id': PERSON_ID,
    name: PERSON_NAME[lang],
    alternateName: [PERSON_NAME[other(lang)], 'Yu Tianxing', 'SkywalkerFish'],
    givenName: lang === 'zh' ? '天行' : 'Tianxing',
    familyName: lang === 'zh' ? '于' : 'Yu',
    url: `${ORIGIN}/`,
    image: { '@id': AVATAR.id },
    email: `mailto:${data.links.email}`,
    description: PROFILE[lang].summary,
    birthPlace: { '@type': 'Place', name: PROFILE[lang].birthPlace },
    affiliation: { '@type': 'CollegeOrUniversity', name: university.name, url: university.url, sameAs: 'https://en.wikipedia.org/wiki/Peking_University' },
    alumniOf: [
      { '@type': 'CollegeOrUniversity', name: university.name, url: university.url },
      ...highSchools.map(school => ({ '@type': 'HighSchool', name: school.name })),
    ],
    knowsAbout: PROFILE[lang].knowsAbout,
    knowsLanguage: ['zh-CN', 'en'],
    sameAs: [data.links.github, data.links.zhihu, data.links.huggingface, data.links.quora],
  };
}

function homeHead(page, sorted) {
  const { lang, data } = page;
  const m = data.messages;
  const url = homeUrl(lang);
  const head = commonHead({ title: m.siteTitle, description: m.metaDescription, url, lang, alternates: { en: homeUrl('en'), zh: homeUrl('zh') }, type: 'profile' });
  head.push(
    `<meta property="og:image:alt" content="${attr(m.avatarAlt)}" />`,
    `<meta property="profile:first_name" content="${lang === 'zh' ? '天行' : 'Tianxing'}" />`,
    `<meta property="profile:last_name" content="${lang === 'zh' ? '于' : 'Yu'}" />`,
  );
  const graph = [
    {
      '@type': 'WebSite',
      '@id': WEBSITE_ID,
      url: `${ORIGIN}/`,
      name: 'Tianxing Yu',
      alternateName: ['于天行', 'skywalker.fish'],
      inLanguage: ['en', 'zh-CN'],
      author: { '@id': PERSON_ID },
      publisher: { '@id': PERSON_ID },
    },
    {
      '@type': 'ProfilePage',
      '@id': url,
      url,
      name: m.siteTitle,
      description: m.metaDescription,
      inLanguage: HTML_LANG[lang],
      isPartOf: { '@id': WEBSITE_ID },
      about: { '@id': PERSON_ID },
      mainEntity: { '@id': PERSON_ID },
      primaryImageOfPage: { '@id': AVATAR.id },
      dateModified: UPDATED,
    },
    person(lang, data),
    { '@type': 'ImageObject', '@id': AVATAR.id, url: AVATAR.url, contentUrl: AVATAR.url, width: AVATAR.width, height: AVATAR.height, caption: m.avatarAlt },
    {
      '@type': 'ItemList',
      '@id': `${url}#projects`,
      name: m.projects,
      itemListElement: data.projects.map((project, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        item: {
          '@type': project.code ? 'SoftwareSourceCode' : 'CreativeWork',
          name: project.name,
          description: project.desc,
          url: project.url,
          ...(project.code ? { codeRepository: project.url } : {}),
          ...(project.download ? { associatedMedia: { '@type': 'MediaObject', contentUrl: fileUrl(project.download) } } : {}),
          [project.shared ? 'contributor' : 'creator']: { '@id': PERSON_ID },
        },
      })),
    },
    {
      '@type': 'Blog',
      '@id': `${url}#essays`,
      name: `${m.essays} · ${PERSON_NAME[lang]}`,
      url: `${url}#essays`,
      inLanguage: HTML_LANG[lang],
      author: { '@id': PERSON_ID },
      blogPost: sorted.map(essay => ({
        '@type': 'BlogPosting',
        headline: essay.title[lang],
        url: essayUrl(essay.slug, lang),
        datePublished: essay.date,
        inLanguage: HTML_LANG[lang],
        genre: m[KIND_KEYS[essay.kind]],
      })),
    },
  ];
  head.push(`<script type="application/ld+json">${jsonLd(graph)}</script>`);
  return head;
}

function isOriginalEdition(essay, lang) {
  return essay.originalLanguage === lang && !(lang === 'zh' && essay.hasChineseTranslation);
}

function excerpt(paragraphs, lang) {
  const text = paragraphs.filter(Boolean).join(lang === 'zh' ? '' : ' ').replace(/\s+/g, ' ').trim();
  const limit = lang === 'zh' ? 80 : 155;
  if (text.length <= limit) return text;
  if (lang === 'zh') return `${text.slice(0, limit)}…`;
  const cut = text.slice(0, limit);
  return `${cut.slice(0, cut.lastIndexOf(' ') > 100 ? cut.lastIndexOf(' ') : limit).replace(/[,;:.\s]+$/, '')}…`;
}

function essayHead(page, essay) {
  const { lang, data } = page;
  const m = data.messages;
  const url = essayUrl(essay.slug, lang);
  const description = excerpt(page.text, lang);
  const head = commonHead({ title: page.title, description, url, lang, alternates: { en: essayUrl(essay.slug, 'en'), zh: essayUrl(essay.slug, 'zh') }, type: 'article' });
  head.push(
    `<meta property="og:image:alt" content="${attr(m.avatarAlt)}" />`,
    `<meta property="article:published_time" content="${essay.date}" />`,
    `<meta property="article:author" content="${ORIGIN}/" />`,
  );
  const otherLang = other(lang);
  const translation = isOriginalEdition(essay, lang)
    ? { workTranslation: { '@id': `${essayUrl(essay.slug, otherLang)}#article` } }
    : isOriginalEdition(essay, otherLang) ? { translationOfWork: { '@id': `${essayUrl(essay.slug, otherLang)}#article` } } : {};
  const graph = [
    {
      '@type': 'BlogPosting',
      '@id': `${url}#article`,
      url,
      mainEntityOfPage: url,
      headline: essay.title[lang],
      name: essay.title[lang],
      description,
      datePublished: essay.date,
      inLanguage: HTML_LANG[lang],
      genre: m[KIND_KEYS[essay.kind]],
      author: personRef(lang),
      publisher: personRef(lang),
      image: AVATAR.url,
      isPartOf: { '@type': 'Blog', '@id': `${homeUrl(lang)}#essays`, name: `${m.essays} · ${PERSON_NAME[lang]}`, url: `${homeUrl(lang)}#essays` },
      ...translation,
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: PERSON_NAME[lang], item: homeUrl(lang) },
        { '@type': 'ListItem', position: 2, name: essay.title[lang], item: url },
      ],
    },
  ];
  head.push(`<script type="application/ld+json">${jsonLd(graph)}</script>`);
  return head;
}

/* === Plain files === */
function notFoundPage() {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="theme-color" content="#f4f1eb" />
    <meta name="robots" content="noindex" />
    <title>Page not found · Tianxing Yu</title>
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <link rel="stylesheet" href="/style.css" />
  </head>
  <body>
    <header class="site-header">
      <div class="shell nav-wrap">
        <a class="wordmark" href="/"><span class="wordmark-text">Tianxing Yu</span><span class="wordmark-dot" aria-hidden="true">.</span></a>
      </div>
    </header>
    <main id="main" class="article-page shell not-found">
      <h1>Page not found</h1>
      <p>There is nothing at this address. <span lang="zh-CN">这个页面不存在。</span></p>
      <div class="hero-actions">
        <a class="button primary" href="/">Tianxing Yu · Home</a>
        <a class="button" href="/zh/" lang="zh-CN">于天行 · 中文主页</a>
      </div>
    </main>
    <footer class="site-footer">
      <div class="shell">
        <p>© 2026 Tianxing Yu</p>
      </div>
    </footer>
  </body>
</html>
`;
}

function sitemap(sorted) {
  const entry = (loc, alternates) => `  <url>
    <loc>${loc}</loc>
    <lastmod>${UPDATED}</lastmod>
    <xhtml:link rel="alternate" hreflang="en" href="${alternates.en}"/>
    <xhtml:link rel="alternate" hreflang="zh-CN" href="${alternates.zh}"/>
    <xhtml:link rel="alternate" hreflang="x-default" href="${alternates.en}"/>
  </url>`;
  const homes = { en: homeUrl('en'), zh: homeUrl('zh') };
  const urls = [...LANGS.map(lang => entry(homes[lang], homes))];
  for (const essay of sorted) {
    const alternates = { en: essayUrl(essay.slug, 'en'), zh: essayUrl(essay.slug, 'zh') };
    for (const lang of LANGS) urls.push(entry(alternates[lang], alternates));
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls.join('\n')}
</urlset>
`;
}

function robots() {
  return `# skywalker.fish is public. Search engines and AI assistants are welcome to read and cite it.
# A summary for AI assistants: ${ORIGIN}/llms.txt

User-agent: *
User-agent: Googlebot
User-agent: Bingbot
User-agent: Baiduspider
User-agent: GPTBot
User-agent: OAI-SearchBot
User-agent: ChatGPT-User
User-agent: ClaudeBot
User-agent: Claude-SearchBot
User-agent: Claude-User
User-agent: PerplexityBot
User-agent: Perplexity-User
User-agent: Google-Extended
User-agent: Applebot
User-agent: Applebot-Extended
User-agent: Bytespider
User-agent: CCBot
User-agent: DuckAssistBot
User-agent: meta-externalagent
User-agent: MistralAI-User
Allow: /
Disallow: /essays/
Disallow: /tests/
Disallow: /tools/
Disallow: /their-ink/

Sitemap: ${ORIGIN}/sitemap.xml
`;
}

function factLines(lang, home) {
  const { data } = home;
  const m = data.messages;
  const roles = m.profileRoles.split(lang === 'zh' ? '，' : '. ')[0].replace(/\.$/, '');
  const schools = data.schools.map(school => (school.detail ? `${school.name}（${school.detail}）` : school.name));
  if (lang === 'zh') {
    return [
      `- 姓名：于天行（Tianxing Yu）`,
      `- 学校：北京大学本科生，2025 级`,
      `- 方向：${m.eyebrow.replace(/ · /g, '、')}`,
      `- 身份：${roles}`,
      `- 教育经历：${schools.join('；')}`,
      `- 中文主页：${homeUrl('zh')}`,
    ];
  }
  return [
    `- Name: Tianxing Yu (Chinese: 于天行; also written Yu Tianxing)`,
    `- Study: ${m.profileStudy}`,
    `- Fields: ${m.eyebrow}`,
    `- Roles: ${roles}`,
    `- Education: ${data.schools.map(school => (school.detail ? `${school.name} (${school.detail})` : school.name)).join('; ')}`,
    `- Born in: Harbin, China`,
    `- Website: ${homeUrl('en')} (English), ${homeUrl('zh')} (Chinese)`,
    `- Email: ${data.links.email}`,
    `- Profiles: GitHub ${data.links.github} · Zhihu ${data.links.zhihu} · Hugging Face ${data.links.huggingface} · Quora ${data.links.quora}`,
  ];
}

function llmsHeader(homes) {
  const en = homes.en.data.messages;
  return [
    '# Tianxing Yu (于天行)',
    '',
    `> ${PERSON_NAME.en} (于天行) is an undergraduate at Peking University (entered 2025) whose interests span finance and computer science. He describes himself as a developer, financial researcher and social commentary enthusiast. skywalker.fish is his personal website, published in English and Chinese, with his background, projects and ${homes.en.data.essays.length} essays, diary entries and short stories.`,
    '',
    ...factLines('en', homes.en),
    '',
    '## About, in his own words',
    '',
    en.profileBio,
    '',
    `${en.futureVision}: ${en.futureEmpty}`,
  ];
}

function projectLines(home) {
  return home.data.projects.map(project => `- [${project.name}](${project.url}): ${project.desc}${project.download ? ` Original document (Chinese): ${fileUrl(project.download)}` : ''}`);
}

function chineseSection(homes) {
  const zh = homes.zh.data.messages;
  return [
    '## 中文简介',
    '',
    ...factLines('zh', homes.zh),
    '',
    zh.profileBio,
    '',
    `${zh.futureVision}：${zh.futureEmpty}`,
  ];
}

function llms(homes, sorted) {
  const en = homes.en.data.messages;
  return [
    ...llmsHeader(homes),
    '',
    '## Projects',
    '',
    ...projectLines(homes.en),
    '',
    '## Essays',
    '',
    'Each piece has a page in English and in Chinese. Most were written in Chinese; the English pages are translations.',
    '',
    ...sorted.map(essay => `- [${essay.title.en}](${essayUrl(essay.slug, 'en')}): ${essay.date}, ${en[KIND_KEYS[essay.kind]].toLowerCase()}, ${essay.originalLanguage === 'en' ? 'written in English' : 'written in Chinese'}. 中文：[${essay.title.zh}](${essayUrl(essay.slug, 'zh')})`),
    '',
    ...chineseSection(homes),
    '',
    '## Optional',
    '',
    `- [Full text of every essay in English and Chinese](${ORIGIN}/llms-full.txt)`,
    `- [Sitemap](${ORIGIN}/sitemap.xml)`,
    '',
  ].join('\n');
}

function llmsFull(homes, sorted, essayPages) {
  const en = homes.en.data.messages;
  const zh = homes.zh.data.messages;
  const lines = [
    ...llmsHeader(homes),
    '',
    '## Projects',
    '',
    ...projectLines(homes.en),
    '',
    ...chineseSection(homes),
    '',
    '## Essays',
    '',
  ];
  for (const essay of sorted) {
    const english = essayPages.get(`en/${essay.slug}`);
    const chinese = essayPages.get(`zh/${essay.slug}`);
    lines.push(
      `### ${essay.title.en} / ${essay.title.zh}`,
      '',
      `- Date: ${essay.date}`,
      `- Kind: ${en[KIND_KEYS[essay.kind]]} / ${zh[KIND_KEYS[essay.kind]]}`,
      `- Written in: ${essay.originalLanguage === 'en' ? 'English' : 'Chinese'}`,
      `- English: ${essayUrl(essay.slug, 'en')}`,
      `- 中文：${essayUrl(essay.slug, 'zh')}`,
      '',
      `#### English${isOriginalEdition(essay, 'en') ? '' : ' (translation)'}`,
      '',
      english.text.filter(Boolean).join('\n\n'),
      '',
      `#### 中文${isOriginalEdition(essay, 'zh') ? '' : '（译文）'}`,
      '',
      chinese.text.filter(Boolean).join('\n\n'),
      '',
    );
  }
  return lines.join('\n');
}

/* === Build === */
async function buildSite() {
  const files = new Map();
  const homes = {};
  for (const lang of LANGS) homes[lang] = await draw(lang === 'zh' ? '/zh/' : '/');
  const sorted = [...homes.en.data.essays].sort((a, b) => b.date.localeCompare(a.date));
  for (const lang of LANGS) {
    const page = homes[lang];
    if (page.lang !== lang) throw new Error(`${homeUrl(lang)} drew in ${page.lang}`);
    files.set(lang === 'zh' ? 'zh/index.html' : 'index.html', compose(page, homeHead(page, sorted)));
  }
  const essayPages = new Map();
  for (const essay of sorted) {
    for (const lang of LANGS) {
      const page = await draw(`/${lang}/essays/${essay.slug}/`);
      if (page.lang !== lang) throw new Error(`${essayUrl(essay.slug, lang)} drew in ${page.lang}`);
      essayPages.set(`${lang}/${essay.slug}`, page);
      files.set(`${lang}/essays/${essay.slug}/index.html`, compose(page, essayHead(page, essay)));
    }
  }
  files.set('404.html', notFoundPage());
  files.set('sitemap.xml', sitemap(sorted));
  files.set('robots.txt', robots());
  files.set('llms.txt', llms(homes, sorted));
  files.set('llms-full.txt', llmsFull(homes, sorted, essayPages));
  // Essay folders whose essay has left the catalog.
  const slugs = new Set(sorted.map(essay => essay.slug));
  const stale = LANGS.flatMap(lang => {
    const dir = path.join(root, lang, 'essays');
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter(name => !slugs.has(name)).map(name => `${lang}/essays/${name}`) : [];
  });
  return { files, stale };
}

function outdated({ files, stale }) {
  const changed = [...files].filter(([file, content]) => {
    const target = path.join(root, file);
    return !fs.existsSync(target) || fs.readFileSync(target, 'utf8') !== content;
  }).map(([file]) => file);
  return [...changed, ...stale];
}

async function main() {
  const check = process.argv.includes('--check');
  const result = await buildSite();
  if (check) {
    const files = outdated(result);
    if (files.length) {
      console.error(`Out of date (run npm --prefix tests run build): ${files.join(', ')}`);
      process.exitCode = 1;
    } else console.log(`All ${result.files.size} generated files are up to date.`);
    return;
  }
  for (const [file, content] of result.files) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (!fs.existsSync(target) || fs.readFileSync(target, 'utf8') !== content) fs.writeFileSync(target, content);
  }
  for (const dir of result.stale) fs.rmSync(path.join(root, dir), { recursive: true, force: true });
  console.log(`Wrote ${result.files.size} files${result.stale.length ? `, removed ${result.stale.join(', ')}` : ''}.`);
}

module.exports = { buildSite, outdated };
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const { buildSite, outdated } = require('../tools/build.cjs');

const root = path.resolve(__dirname, '..');
const origin = 'https://skywalker.fish';
const tick = () => new Promise(resolve => setTimeout(resolve, 15));
const catalog = vm.runInNewContext(`${fs.readFileSync(path.join(root, 'essay-catalog.js'), 'utf8')}\nessays;`, Object.create(null));
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

// Every prerendered page and the address it is served at.
const pages = [
  ['index.html', '/'],
  ['zh/index.html', '/zh/'],
  ...catalog.flatMap(essay => ['en', 'zh'].map(lang => [`${lang}/essays/${essay.slug}/index.html`, `/${lang}/essays/${essay.slug}/`])),
];
// Which file serves an address on Cloudflare Pages.
function fileFor(url) {
  const { pathname } = new URL(url, origin);
  const file = decodeURI(pathname).replace(/^\//, '');
  return file === '' || file.endsWith('/') ? `${file}index.html` : file;
}

let build;
before(async () => { build = await buildSite(); });

test('every generated file matches what the build produces now', () => {
  assert.deepEqual(outdated(build), [], 'Run npm --prefix tests run build and commit the result');
});

test('every page has its own title, description, canonical address, reciprocal language links and structured data', () => {
  const titles = new Set();
  for (const [file, address] of pages) {
    const d = new JSDOM(read(file)).window.document;
    const lang = address.startsWith('/zh/') ? 'zh-CN' : 'en';
    assert.equal(d.documentElement.lang, lang, file);
    assert.ok(d.title && !titles.has(d.title), `${file}: missing or repeated title`);
    titles.add(d.title);
    const description = d.querySelector('meta[name=description]')?.content || '';
    assert.ok(description.length >= 20 && description.length <= 200, `${file}: description length ${description.length}`);
    assert.equal(d.querySelector('link[rel=canonical]').href, origin + address, `${file}: canonical`);
    assert.equal(d.querySelector('meta[property="og:url"]').content, origin + address);
    const alternates = Object.fromEntries([...d.querySelectorAll('link[rel=alternate][hreflang]')].map(link => [link.hreflang, link.href]));
    assert.deepEqual(Object.keys(alternates).sort(), ['en', 'x-default', 'zh-CN']);
    assert.equal(alternates[lang === 'en' ? 'en' : 'zh-CN'], origin + address, `${file}: hreflang must include the page itself`);
    for (const href of Object.values(alternates)) {
      assert.ok(fs.existsSync(path.join(root, fileFor(href))), `${file}: ${href} does not exist`);
      const back = new JSDOM(read(fileFor(href))).window.document;
      assert.ok([...back.querySelectorAll('link[rel=alternate][hreflang]')].some(link => link.href === origin + address), `${href} does not link back to ${address}`);
    }
    const data = [...d.querySelectorAll('script[type="application/ld+json"]')].map(script => JSON.parse(script.textContent));
    assert.equal(data.length, 1, `${file}: structured data`);
    assert.equal(data[0]['@context'], 'https://schema.org');
    const types = data[0]['@graph'].map(node => node['@type']);
    if (file.includes('/essays/')) assert.deepEqual(types, ['BlogPosting', 'BreadcrumbList']);
    else assert.deepEqual(types, ['WebSite', 'ProfilePage', 'Person', 'ImageObject', 'ItemList', 'Blog']);
    const main = d.getElementById('main');
    assert.equal(main.dataset.prerendered, lang === 'en' ? 'en' : 'zh', `${file}: content is not prerendered`);
    assert.ok(main.textContent.trim().length > 40, `${file}: <main> is empty`);
    assert.equal(d.querySelectorAll('h1').length, 1, `${file}: one h1`);
  }
});

test('the structured data describes the same person on every page and links each essay to its translation', () => {
  const graph = file => JSON.parse(new JSDOM(read(file)).window.document.querySelector('script[type="application/ld+json"]').textContent)['@graph'];
  const person = graph('index.html').find(node => node['@type'] === 'Person');
  assert.equal(person.name, 'Tianxing Yu');
  assert.ok(person.alternateName.includes('于天行'));
  assert.ok(person.sameAs.includes('https://github.com/CavemaninIceAge'));
  assert.equal(person.alumniOf[0].name, 'Peking University');
  assert.equal(graph('zh/index.html').find(node => node['@type'] === 'Person').name, '于天行');
  const blog = graph('index.html').find(node => node['@type'] === 'Blog');
  assert.equal(blog.blogPost.length, catalog.length);
  const zhOriginal = graph('en/essays/beijing-station/index.html')[0];
  assert.equal(zhOriginal.translationOfWork['@id'], `${origin}/zh/essays/beijing-station/#article`);
  assert.equal(zhOriginal.author['@id'], person['@id']);
  assert.equal(graph('zh/essays/beijing-station/index.html')[0].workTranslation['@id'], `${origin}/en/essays/beijing-station/#article`);
  assert.ok(graph('en/essays/ideal-middle-class/index.html')[0].workTranslation, 'the English original links to its Chinese translation');
});

test('the sitemap lists every page once, and robots.txt lets search engines and AI assistants read it', () => {
  const locs = [...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
  assert.deepEqual([...locs].sort(), pages.map(([, address]) => origin + address).sort());
  for (const loc of locs) assert.ok(fs.existsSync(path.join(root, fileFor(loc))), `${loc} does not exist`);
  const robots = read('robots.txt');
  assert.match(robots, /^Sitemap: https:\/\/skywalker\.fish\/sitemap\.xml$/m);
  assert.doesNotMatch(robots, /^Disallow: \/$/m);
  for (const bot of ['GPTBot', 'OAI-SearchBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended', 'Baiduspider']) assert.match(robots, new RegExp(`^User-agent: ${bot}$`, 'm'));
  assert.ok(fs.existsSync(path.join(root, '404.html')));
  assert.match(read('404.html'), /<meta name="robots" content="noindex" \/>/);
});

test('llms.txt summarises the site and links only to addresses that exist', () => {
  for (const file of ['llms.txt', 'llms-full.txt']) {
    const text = read(file);
    assert.match(text, /^# Tianxing Yu \(于天行\)\n\n> /);
    assert.match(text, /^## Projects$/m);
    for (const [url] of text.matchAll(/https:\/\/skywalker\.fish\/[^\s)]*/g)) {
      assert.ok(fs.existsSync(path.join(root, fileFor(url))), `${file}: ${url} does not exist`);
    }
  }
  assert.equal(read('llms.txt').match(/^- \[.+\]\(https:\/\/skywalker\.fish\/en\/essays\//gm).length, catalog.length);
  assert.match(read('llms-full.txt'), /北京站/);
  assert.match(read('llms-full.txt'), /Beijing/);
});

/* === The prerendered pages in a browser === */
async function open(file, address, { saved } = {}) {
  const html = read(file).replace(/<script[\s\S]*?<\/script>/g, '');
  const dom = new JSDOM(html, { url: origin + address, runScripts: 'dangerously', pretendToBeVisual: true });
  const w = dom.window;
  w.scrollTo = () => {};
  w.scrollBy = () => {};
  w.HTMLElement.prototype.scrollIntoView = () => {};
  if (saved) w.localStorage.setItem('skywalker-language', saved);
  w.fetch = async url => {
    const target = path.join(root, decodeURIComponent(new URL(String(url), w.location.href).pathname));
    if (fs.existsSync(target)) return { ok: true, text: async () => fs.readFileSync(target, 'utf8') };
    return { ok: false, status: 404 };
  };
  w.prerendered = w.document.getElementById('main').innerHTML;
  for (const script of ['i18n.js', 'essay-catalog.js', 'app.js']) {
    const element = w.document.createElement('script');
    element.textContent = read(script);
    w.document.body.appendChild(element);
  }
  await tick();
  return w;
}

test('a prerendered page keeps its markup instead of drawing it again', async () => {
  for (const [file, address] of [['index.html', '/'], ['zh/index.html', '/zh/'], ['en/essays/beijing-station/index.html', '/en/essays/beijing-station/']]) {
    const w = await open(file, address);
    const main = w.document.getElementById('main');
    assert.equal(main.innerHTML.replace(/ data-prerendered="\w+"/, ''), w.prerendered, `${file} was redrawn`);
    assert.equal(main.dataset.prerendered, undefined);
    assert.equal(w.location.pathname, address);
    w.close();
  }
});

test('the Chinese edition lives at /zh/, and older ?lang= links and a remembered choice move there', async () => {
  const zh = await open('zh/index.html', '/zh/', { saved: 'en' });
  assert.equal(zh.document.documentElement.lang, 'zh-CN');
  zh.setLanguage('en');
  assert.equal(zh.location.pathname, '/');
  assert.match(zh.document.querySelector('#about').textContent, /Harbin/);
  zh.close();
  const legacy = await open('index.html', '/?lang=zh#essays');
  assert.equal(legacy.location.pathname, '/zh/');
  assert.equal(legacy.location.search, '');
  assert.equal(legacy.location.hash, '#essays');
  assert.match(legacy.document.querySelector('#about').textContent, /哈尔滨/);
  assert.equal(legacy.document.querySelector('link[rel=canonical]').href, `${origin}/zh/`);
  legacy.close();
  const remembered = await open('index.html', '/', { saved: 'zh' });
  assert.equal(remembered.location.pathname, '/zh/');
  assert.equal(remembered.document.getElementById('main').dataset.prerendered, undefined, 'the English markup was not replaced');
  assert.match(remembered.document.querySelector('#about').textContent, /哈尔滨/);
  remembered.close();
});

test('before anything is drawn, a requested or remembered language opens the page of that edition', () => {
  const source = read('index.html').match(/<script>\s*(\/\*[\s\S]*?)<\/script>/)[1];
  const target = (file, address, saved) => {
    let replaced = null;
    const location = new URL(origin + address);
    location.replace = href => { replaced = href; };
    const lang = new JSDOM(read(file)).window.document.documentElement.lang;
    vm.runInNewContext(source, { URL, location, document: { documentElement: { lang } }, localStorage: { getItem: () => saved ?? null } });
    return replaced;
  };
  assert.equal(target('index.html', '/', 'zh'), `${origin}/zh/`);
  assert.equal(target('index.html', '/?lang=zh#essays', null), `${origin}/zh/#essays`);
  assert.equal(target('index.html', '/?lang=en', 'zh'), null);
  assert.equal(target('index.html', '/', 'en'), null);
  assert.equal(target('index.html', '/', null), null);
  assert.equal(target('zh/index.html', '/zh/', 'en'), null, 'an address that names its language is kept');
  assert.equal(target('zh/index.html', '/zh/?lang=en', null), `${origin}/`);
  assert.equal(target('en/essays/beijing-station/index.html', '/en/essays/beijing-station/?lang=zh', 'en'), `${origin}/zh/essays/beijing-station/`);
  assert.equal(target('en/essays/beijing-station/index.html', '/en/essays/beijing-station/', 'zh'), null);
});

test('essay links are real addresses; a plain click still opens the essay inside the page', async () => {
  const w = await open('index.html', '/');
  const link = w.document.querySelector('.essay-item a');
  const slug = link.dataset.essay;
  assert.equal(link.getAttribute('href'), `/en/essays/${slug}/`);
  let prevented = null;
  w.addEventListener('click', event => { prevented = event.defaultPrevented; event.preventDefault(); });
  link.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ctrlKey: true }));
  assert.equal(prevented, false, 'a modified click must open the real address');
  link.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  assert.equal(prevented, true);
  await tick(); await tick();
  assert.equal(w.location.hash, `#/essays/${slug}`);
  assert.ok(w.document.querySelector('.essay-article'));
  w.close();
});

test('an essay page leads back to its home page and switches language in place', async () => {
  const w = await open('en/essays/beijing-station/index.html', '/en/essays/beijing-station/');
  const d = w.document;
  assert.equal(d.querySelector('.back-link').getAttribute('href'), '/#essays');
  assert.equal(d.querySelector('.desktop-nav a').getAttribute('href'), '/#about');
  assert.equal(d.querySelector('.wordmark').getAttribute('href'), '/');
  assert.equal(d.querySelector('.desktop-nav a[aria-current=page]').getAttribute('href'), '/#essays');
  w.location.hash = '#top'; await tick();
  assert.ok(d.querySelector('.essay-article'), 'an in-page anchor must not open the home page');
  d.querySelector('[data-language=zh]').click(); await tick(); await tick();
  assert.equal(w.location.pathname, '/zh/essays/beijing-station/');
  assert.equal(d.documentElement.lang, 'zh-CN');
  assert.match(d.querySelector('.essay-body').textContent, /北京站/);
  assert.equal(d.querySelector('.back-link').getAttribute('href'), '/zh/#essays');
  assert.equal(d.querySelector('.desktop-nav a').getAttribute('href'), '/zh/#about');
  assert.equal(d.querySelector('link[rel=canonical]').href, `${origin}/zh/essays/beijing-station/`);
  w.setEssayMode('parallel'); await tick(); await tick();
  assert.equal(d.querySelectorAll('.parallel-row').length, 4);
  w.close();
});

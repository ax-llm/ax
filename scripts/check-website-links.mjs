#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const siteRoot = path.join(repoRoot, 'website');
const products = [
  'models',
  'generation',
  'decisions',
  'mcp',
  'agents',
  'events',
  'workflows',
  'evaluation',
  'playbooks',
  'optimization',
  'training',
  'observability',
  'axir',
];
const visualLessons = ['evaluation', 'playbooks', 'observability'];
const hasLessonArt = (id) => !['mcp', 'events', ...visualLessons].includes(id);
const destination = await mkdtemp(path.join(tmpdir(), 'website-public-'));

try {
  run(process.execPath, ['--test', 'website/tests/building-blocks.test.mjs']);
  run('npm', ['run', 'doc:build:markdown']);
  run('npm', ['run', 'website:prepare']);
  run('hugo', [
    '--source',
    siteRoot,
    '--environment',
    'production',
    '--destination',
    destination,
    '--cleanDestinationDir',
    '--printPathWarnings',
    '--minify',
  ]);
  run('pagefind', [
    '--site',
    destination,
    '--output-path',
    path.join(destination, 'pagefind'),
    '--include-characters',
    '@/._-+#',
  ]);

  const htmlFiles = (await listFiles(destination)).filter((file) =>
    file.endsWith('.html')
  );
  const failures = [];
  const qualityFailures = [];

  if (!(await exists(path.join(destination, 'pagefind', 'pagefind.js')))) {
    qualityFailures.push('Pagefind index missing pagefind/pagefind.js');
  }

  const css = await readFile(path.join(destination, 'css', 'site.css'), 'utf8');
  const js = await readFile(path.join(destination, 'js', 'site.js'), 'utf8');
  const academyJs = await readFile(
    path.join(destination, 'js', 'academy.js'),
    'utf8'
  );
  const academyEngine = await readFile(
    path.join(destination, 'js', 'academy-engine.js'),
    'utf8'
  );
  if (
    !css.includes('flex-direction:column') &&
    !css.includes('flex-direction: column')
  ) {
    qualityFailures.push('mobile layout check missing flex-direction: column');
  }
  if (!css.includes('order:2') && !css.includes('order: 2')) {
    qualityFailures.push('mobile layout check missing side-nav order: 2');
  }
  if (!css.includes('overflow-x:auto') && !css.includes('overflow-x: auto')) {
    qualityFailures.push('overflow check missing overflow-x: auto styling');
  }
  if (!/--bg:\s*#ffffff/i.test(css)) {
    qualityFailures.push('light theme background must use --bg: #ffffff');
  }
  if (!css.includes('--font-sans')) {
    qualityFailures.push('Stripe-inspired design tokens missing --font-sans');
  }
  if (css.includes('Inter')) {
    qualityFailures.push('design must use system sans stack, not Inter');
  }
  if (!/--shadow:\s*none\b/.test(css)) {
    qualityFailures.push('normal card shadow token must stay disabled');
  }
  if (!css.includes('--line: #e3e8ee')) {
    qualityFailures.push('polished blue-gray border token missing');
  }
  if (!css.includes('.home-hero-panel')) {
    qualityFailures.push('polished homepage hero panel styles missing');
  }
  if (!css.includes('.home-code-block')) {
    qualityFailures.push('homepage highlighted code panel styles missing');
  }
  if (!/\.chroma\s+\.line\s*\{[^}]*display\s*:\s*block/.test(css)) {
    qualityFailures.push('highlighted code line rows must render as blocks');
  }
  if (
    !/\.chroma\s+\.cl\s*\{[^}]*display\s*:\s*inline\s*[;}]/.test(css) ||
    /\.chroma\s+\.cl\s*\{[^}]*min-width/.test(css)
  ) {
    qualityFailures.push(
      'highlighted code content spans must stay plain inline'
    );
  }
  if (!/pre\s+code\s*\{[^}]*font-size\s*:\s*1em/.test(css)) {
    qualityFailures.push('pre code must neutralize inline-code font scaling');
  }
  if (
    !/\.code-block\s+pre\s*\{[^}]*font-size\s*:\s*0\.875rem/.test(css) ||
    !/\.code-block\s+pre\s*\{[^}]*line-height\s*:\s*1\.5\b/.test(css)
  ) {
    qualityFailures.push('code blocks must use 0.875rem/1.5 code rhythm');
  }
  if (
    !/\.home\s+\.code-block\s+pre\s*\{[^}]*font-size\s*:\s*0\.875rem/.test(
      css
    ) ||
    !/\.home\s+\.code-block\s+pre\s*\{[^}]*line-height\s*:\s*1\.5\b/.test(css)
  ) {
    qualityFailures.push('homepage code blocks must match docs code rhythm');
  }
  if (css.includes('code-line-blank')) {
    qualityFailures.push('blank-line band-aid CSS must stay removed');
  }
  if (js.includes('code-line-blank')) {
    qualityFailures.push('blank-line band-aid JS must stay removed');
  }
  if (!css.includes('.home-visual-grid')) {
    qualityFailures.push('homepage visual story grid styles missing');
  }
  if (!css.includes('.home-capability-grid')) {
    qualityFailures.push('homepage capability grid styles missing');
  }
  if (!css.includes('.home-research-list')) {
    qualityFailures.push('homepage research list styles missing');
  }
  if (!css.includes('.home-paper-item')) {
    qualityFailures.push('homepage research paper item styles missing');
  }
  if (!css.includes('.paper-logo-mark')) {
    qualityFailures.push('homepage research logo mark styles missing');
  }
  if (
    !css.includes('.paper-logo-arxiv') ||
    !css.includes('#b31b1b') ||
    !css.includes('.paper-logo-arxiv strong')
  ) {
    qualityFailures.push('arXiv mark must use red/white styled text logo');
  }
  if (!css.includes('.home-agent-code')) {
    qualityFailures.push('homepage full-width agent code styles missing');
  }
  if (!css.includes('.home-agent-feature-grid')) {
    qualityFailures.push('homepage agent feature grid styles missing');
  }
  if (!css.includes('.home-agent-code .home-code-block')) {
    qualityFailures.push('homepage agent code dark block styles missing');
  }
  if (!css.includes('.content-standalone')) {
    qualityFailures.push('standalone research page styles missing');
  }
  if (!css.includes('.academy-roadmap')) {
    qualityFailures.push('Academy knowledge-map styles missing');
  }
  if (!css.includes('.academy-progress-summary')) {
    qualityFailures.push('Academy progress summary styles missing');
  }
  if (!academyJs.includes('data-academy-diagnostic-start')) {
    qualityFailures.push('Academy diagnostic UI hook missing');
  }
  if (!academyJs.includes('data-academy-capstone-quiz')) {
    qualityFailures.push('Academy capstone UI hook missing');
  }
  if (!academyEngine.includes('selectDiagnosticTopic')) {
    qualityFailures.push('Academy adaptive diagnostic engine missing');
  }
  if (!academyEngine.includes('REVIEW_INTERVAL_DAYS')) {
    qualityFailures.push('Academy spaced-review schedule missing');
  }
  if (!academyEngine.includes('dailyReviewSet')) {
    qualityFailures.push('Academy daily mixed-review engine missing');
  }
  if (css.includes('home-section-heading-center')) {
    qualityFailures.push('homepage section headings must stay left-aligned');
  }
  if (!css.includes('.home-inline-visual')) {
    qualityFailures.push('homepage inline visual styles missing');
  }
  if (!css.includes('.home-context-chart')) {
    qualityFailures.push('homepage context chart styles missing');
  }
  if (!css.includes('.home-card-icon svg')) {
    qualityFailures.push('homepage inline icon SVG styles missing');
  }
  if (!css.includes('.home-language-pills')) {
    qualityFailures.push('homepage language picker styles missing');
  }
  if (!css.includes('.home-pattern-grid')) {
    qualityFailures.push('homepage pattern grid styles missing');
  }
  if (!css.includes('.home-provider-grid')) {
    qualityFailures.push('homepage provider grid styles missing');
  }
  if (!css.includes('.home-stats')) {
    qualityFailures.push('homepage stats row styles missing');
  }
  if (!css.includes('.language-menu')) {
    qualityFailures.push('prominent language menu styles missing');
  }
  if (!css.includes('.language-mark')) {
    qualityFailures.push('language logo mark styles missing');
  }
  if (!css.includes('.theme-toggle')) {
    qualityFailures.push('icon theme toggle styles missing');
  }
  if (!css.includes('.top-icon-link')) {
    qualityFailures.push('icon-only header link styles missing');
  }
  if (
    css.includes('border-radius: 14px') ||
    css.includes('border-radius:14px')
  ) {
    qualityFailures.push('border radii are too chunky for the docs shell');
  }
  if (!css.includes('.section-nav')) {
    qualityFailures.push('Stripe-inspired section navigation styles missing');
  }
  if (!css.includes('.section-nav-home')) {
    qualityFailures.push('homepage centered section navigation styles missing');
  }
  if (!css.includes('.mobile-docs-nav')) {
    qualityFailures.push('mobile docs drawer styles missing');
  }
  if (!js.includes('data-home-code-panel')) {
    qualityFailures.push('homepage language rotator code panel hook missing');
  }
  if (!js.includes('data-search-scope-toggle')) {
    qualityFailures.push('search scope toggle hook missing');
  }
  if (!js.includes('debouncedSearch')) {
    qualityFailures.push('search must use Pagefind debouncedSearch');
  }
  if (!js.includes('sanitizePagefindHTML')) {
    qualityFailures.push(
      'search must render Pagefind highlighted excerpts safely'
    );
  }
  if (!js.includes('queryLanguageIntent')) {
    qualityFailures.push('search must infer explicit language/package intent');
  }
  if (!js.includes('SEARCH_RESULT_POOL_LIMIT')) {
    qualityFailures.push('search must rerank a widened Pagefind result pool');
  }
  if (!css.includes('.search-result-excerpt mark')) {
    qualityFailures.push('search highlight mark styling missing');
  }
  if (!css.includes('.search-result-badge')) {
    qualityFailures.push('search result badge styling missing');
  }
  if (!css.includes('.search-result-kind')) {
    qualityFailures.push('search result kind badge styling missing');
  }
  if (!js.includes('SEARCH_ANCHOR_DISPLAY_LIMIT')) {
    qualityFailures.push(
      'search must group section anchors under page results'
    );
  }
  if (!js.includes('data-search-more')) {
    qualityFailures.push('search show-more control hook missing');
  }
  if (!js.includes('warmSearch')) {
    qualityFailures.push('search index warm-up on intent missing');
  }
  if (!js.includes('data-site-menu')) {
    qualityFailures.push('mobile site menu hook missing');
  }
  if (!js.includes('ax-md-sidenav-scroll')) {
    qualityFailures.push('docs side-nav scroll persistence missing');
  }
  if (!js.includes('initDocsInfiniteScroll')) {
    qualityFailures.push('docs infinite reading hook missing');
  }
  if (!css.includes('.docs-infinite-status')) {
    qualityFailures.push('docs infinite reading styles missing');
  }
  if (!css.includes('.search-result-anchor')) {
    qualityFailures.push('grouped search anchor styles missing');
  }
  if (!css.includes('.search-more')) {
    qualityFailures.push('search show-more styles missing');
  }
  if (!css.includes('.site-menu-panel')) {
    qualityFailures.push('mobile site menu panel styles missing');
  }
  if (!css.includes('.menu-toggle-icon')) {
    qualityFailures.push('hamburger icon styles missing');
  }
  if (!css.includes('.nav-fade-right')) {
    qualityFailures.push('section nav scroll fade styles missing');
  }
  if (!js.includes('prefers-reduced-motion: reduce')) {
    qualityFailures.push(
      'homepage language rotator must respect reduced motion'
    );
  }
  for (const asset of [
    'css/world.css',
    'js/world.js',
    'js/block-lab.js',
    ...products.map((id) => `products/${id}.webp`),
    ...products.filter(hasLessonArt).map((id) => `lessons/${id}.webp`),
  ]) {
    if (!(await exists(path.join(destination, asset)))) {
      qualityFailures.push(`homepage missing walkthrough asset ${asset}`);
    }
  }
  if (
    !js.includes('HOME_LANGUAGE_FADE_OUT_MS = 260') ||
    !js.includes('HOME_LANGUAGE_FADE_IN_MS = 520')
  ) {
    qualityFailures.push('homepage language rotator fade timings missing');
  }
  if (
    !js.includes('homeLanguageQueued') ||
    !js.includes('freezeHomeLanguageLayout') ||
    !js.includes('animateHomeLanguageLayout') ||
    !js.includes('homeLanguageTransition')
  ) {
    qualityFailures.push(
      'homepage language rotator transition-state guard missing'
    );
  }
  if (!js.includes('document.startViewTransition')) {
    qualityFailures.push(
      'homepage language rotator must progressively use View Transitions'
    );
  }
  if (
    !js.includes('setHomeVariantActive') ||
    (!js.includes('homeActive') && !js.includes('data-home-active'))
  ) {
    qualityFailures.push(
      'homepage language rotator must use stable active state, not hidden swaps'
    );
  }
  if (
    js.includes('panel.hidden') ||
    js.includes('text.hidden') ||
    js.includes('output.hidden')
  ) {
    qualityFailures.push(
      'homepage language rotator must not animate by toggling hidden panels'
    );
  }
  await collectGradientTokenFailures(qualityFailures);
  await collectSVGCanvasFrameFailures(qualityFailures);
  await collectSVGTextClutterFailures(qualityFailures);

  const academyHtmlFiles = [];
  for (const file of htmlFiles) {
    const html = await readFile(file, 'utf8');
    const rel = path.relative(destination, file).replaceAll(path.sep, '/');
    if (isAcademyPage(rel)) academyHtmlFiles.push(rel);
    const refs = localRefs(html);
    if (rel === 'index.html' || rel.startsWith('building-blocks/')) {
      for (const [tag] of html.matchAll(/<a\b[^>]*>/gi)) {
        const route = attrValue(tag, 'data-home-lang-href');
        if (!route) continue;
        for (const language of [
          'typescript',
          'python',
          'java',
          'cpp',
          'go',
          'rust',
        ]) {
          refs.push(`/${language}/${route}`);
        }
      }
    }
    for (const ref of new Set(refs)) {
      const target = resolveRef(file, ref);
      if (!target) continue;
      if (!(await exists(target))) {
        failures.push(
          `${path.relative(destination, file)} -> ${ref} (${path.relative(destination, target)})`
        );
      }
    }
    if (rel.startsWith('products/')) {
      const target = rel
        .replace('products/', 'building-blocks/')
        .replace('index.html', '');
      if (
        !/http-equiv=["']?refresh/i.test(html) ||
        !html.includes(`url=https://axllm.dev/${target}`) ||
        !(await exists(path.join(destination, target, 'index.html')))
      ) {
        failures.push(`${rel}: missing redirect to /${target}`);
      }
      continue;
    }
    collectQualityFailures(rel, html, qualityFailures);
  }

  if (academyHtmlFiles.length !== 426) {
    qualityFailures.push(
      `Academy must generate 71 pages for each of 6 languages (426 total; found ${academyHtmlFiles.length})`
    );
  }

  await collectSkillPageFailures(destination, qualityFailures);

  if (failures.length > 0) {
    console.error('website local link check failed:');
    for (const failure of failures.slice(0, 80)) {
      console.error(`- ${failure}`);
    }
    if (failures.length > 80) {
      console.error(`- ...and ${failures.length - 80} more`);
    }
    process.exit(1);
  }

  if (qualityFailures.length > 0) {
    console.error('website quality check failed:');
    for (const failure of qualityFailures.slice(0, 100)) {
      console.error(`- ${failure}`);
    }
    if (qualityFailures.length > 100) {
      console.error(`- ...and ${qualityFailures.length - 100} more`);
    }
    process.exit(1);
  }

  console.log(
    `website link and quality checks passed (${htmlFiles.length} HTML files).`
  );
} finally {
  await rm(destination, { recursive: true, force: true });
}

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    stdio: 'inherit',
    shell: false,
  });
  if (result.error) {
    if (result.error.code === 'ENOENT' && command === 'hugo') {
      console.error(
        'Hugo is required for website checks. Install Hugo v0.162.0 or run in CI.'
      );
    }
    throw result.error;
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function localRefs(html) {
  const refs = [];
  const regex = /\s(?:href|src)="([^"]+)"/g;
  for (const match of html.matchAll(regex)) {
    const ref = match[1];
    if (
      ref.startsWith('http://') ||
      ref.startsWith('https://') ||
      ref.startsWith('mailto:') ||
      ref.startsWith('tel:') ||
      ref.startsWith('data:') ||
      ref.startsWith('javascript:') ||
      ref.startsWith('#')
    ) {
      continue;
    }
    refs.push(ref);
  }
  return refs;
}

function resolveRef(fromFile, ref) {
  const [withoutHash] = ref.split('#');
  const [withoutQuery] = withoutHash.split('?');
  const pathname = decodeURIComponent(withoutQuery);
  if (pathname === '/') return path.join(destination, 'index.html');

  let target = ref.startsWith('/')
    ? path.join(destination, pathname)
    : path.resolve(path.dirname(fromFile), pathname);

  if (path.extname(target) === '') {
    target = path.join(target, 'index.html');
  }
  return target;
}

function collectQualityFailures(rel, html, failures) {
  const main = html.match(/<main\b[\s\S]*?<\/main>/i)?.[0] ?? '';
  if (/<details\b/i.test(main)) {
    failures.push(
      `${rel}: page content must be visible without expanding sections`
    );
  }
  if (html.includes('livereload.js')) {
    failures.push(`${rel}: production build must not include Hugo livereload`);
  }
  if (html.includes('[object Object]')) {
    failures.push(`${rel}: object-valued content rendered as [object Object]`);
  }
  if (!hasAttributeValue(html, 'meta', 'name', 'description', 'content')) {
    failures.push(`${rel}: missing non-empty meta description`);
  }
  if (!html.includes('data-pagefind-body')) {
    failures.push(`${rel}: missing data-pagefind-body`);
  }
  if (!html.includes('data-site-search')) {
    failures.push(`${rel}: missing header search UI`);
  }
  if (!html.includes('search-shortcut')) {
    failures.push(`${rel}: missing slash search shortcut hint`);
  }
  if (!html.includes('data-search-scope-toggle')) {
    failures.push(`${rel}: missing search scope toggle`);
  }
  if (!html.includes('aria-activedescendant')) {
    failures.push(`${rel}: missing search active-descendant wiring`);
  }
  if (!hasAttrValue(html, 'data-pagefind-meta', 'language')) {
    failures.push(`${rel}: missing Pagefind language metadata`);
  }
  if (!hasAttrValue(html, 'data-pagefind-filter', 'language')) {
    failures.push(`${rel}: missing Pagefind language filter`);
  }
  if (!hasAttrValue(html, 'data-pagefind-meta', 'section')) {
    failures.push(`${rel}: missing Pagefind section metadata`);
  }
  if (!hasAttrValue(html, 'data-pagefind-meta', 'slug')) {
    failures.push(`${rel}: missing Pagefind slug metadata`);
  }
  if (!hasAttrValue(html, 'data-pagefind-meta', 'source')) {
    failures.push(`${rel}: missing Pagefind source metadata`);
  }
  if (!hasAttrValue(html, 'data-pagefind-meta', 'kind')) {
    failures.push(`${rel}: missing Pagefind kind metadata`);
  }
  if (!hasAttrValue(html, 'data-pagefind-filter', 'kind')) {
    failures.push(`${rel}: missing Pagefind kind filter`);
  }
  if (!hasAttrValue(html, 'data-pagefind-meta', 'symbol')) {
    failures.push(`${rel}: missing Pagefind symbol metadata`);
  }
  if (!html.includes('data-language-menu')) {
    failures.push(`${rel}: missing prominent language menu`);
  }
  if (!html.includes('data-menu-toggle')) {
    failures.push(`${rel}: missing mobile menu toggle`);
  }
  if (!html.includes('css/site.css?v=')) {
    failures.push(`${rel}: stylesheet missing cache-busting version query`);
  }
  if (!html.includes('data-site-menu')) {
    failures.push(`${rel}: missing mobile site menu`);
  }
  if (!html.includes('language-mark')) {
    failures.push(`${rel}: missing language logo mark`);
  }
  if (!html.includes('data-theme-toggle')) {
    failures.push(`${rel}: missing cycling icon theme toggle`);
  }
  if (!html.includes('top-icon-link')) {
    failures.push(`${rel}: missing icon-only GitHub link`);
  }
  if (html.includes('brand-docs')) {
    failures.push(`${rel}: brand should render as ax, not ax docs`);
  }
  if (rel === 'index.html' && !hasClass(html, 'nav', 'section-nav-home')) {
    failures.push(`${rel}: home page section navigation must be centered`);
  }

  const codeBlocks = countOccurrences(html, 'data-code-block');
  const copyButtons = countOccurrences(html, 'data-copy-code');
  if (codeBlocks !== copyButtons) {
    failures.push(
      `${rel}: code block/copy button mismatch (${codeBlocks}/${copyButtons})`
    );
  }

  if (/\n[ \t]+<\/span><\/span>/.test(html)) {
    failures.push(
      `${rel}: chroma line spans contain injected indentation (shortcode call sites must start at column 0)`
    );
  }
  if (rel === 'index.html' && /\n[ \t]+<\/code><\/pre>/.test(html)) {
    failures.push(
      `${rel}: home output panel pre content has injected indentation`
    );
  }

  const hasMermaidBlock = /<pre[^>]*class="?mermaid["\s>]/.test(html);
  if (hasMermaidBlock && !html.includes('mermaid-init.js')) {
    failures.push(`${rel}: Mermaid block without mermaid-init.js`);
  }
  if (isMermaidExpectedPage(rel) && !hasMermaidBlock) {
    failures.push(`${rel}: expected Mermaid diagram missing`);
  }

  if (isCuratedApiPage(rel)) {
    if (!html.includes('Most Used')) {
      failures.push(`${rel}: API page missing Most Used section`);
    }
    if (!hasClass(html, 'section', 'api-card')) {
      failures.push(`${rel}: API page missing API cards`);
    }
  }

  if (isApiPage(rel) && hasClass(html, 'nav', 'page-toc')) {
    failures.push(`${rel}: API pages must not render page table of contents`);
  }
  if (hasInlinePageToc(html)) {
    failures.push(`${rel}: page table of contents must render outside main`);
  }

  if (isTocExpectedPage(rel) && countOccurrences(html, '<h2 ') >= 5) {
    if (!hasClass(html, 'nav', 'page-toc')) {
      failures.push(`${rel}: long docs page missing page table of contents`);
    }
  }

  // Redirect stubs (moved URLs) are not docs pages; they only need the
  // meta refresh that baseof emits for redirect_to. The minifier may strip
  // attribute quotes, so match both forms.
  const isRedirectStub = /http-equiv=["']?refresh/.test(html);
  if (isLanguageDocsPage(rel) && !isRedirectStub && !isAcademyPage(rel)) {
    if (!hasClass(html, 'nav', 'section-nav')) {
      failures.push(`${rel}: missing top section navigation`);
    }
    if (!hasActiveSectionNav(html)) {
      failures.push(`${rel}: top section navigation missing active state`);
    }
    if (!html.includes('>Skills</a>')) {
      failures.push(`${rel}: missing Skills top section navigation link`);
    }
    if (!html.includes('>Academy</a>')) {
      failures.push(`${rel}: missing Academy top section navigation link`);
    }
    if (!html.includes('data-mobile-docs')) {
      failures.push(`${rel}: missing mobile docs drawer`);
    }
  }

  if (isAcademyPage(rel)) {
    if (!hasClass(html, 'div', 'academy')) {
      failures.push(`${rel}: Academy root rendered as escaped markup`);
    }
    if (!hasClass(html, 'body', 'docs-academy')) {
      failures.push(`${rel}: Academy page missing docs-academy body class`);
    }
    if (!html.includes('data-academy-root')) {
      failures.push(`${rel}: Academy page missing application root`);
    }
    if (!html.includes('academy-course-data')) {
      failures.push(`${rel}: Academy page missing course manifest`);
    }
    if (!html.includes('js/academy.js?v=')) {
      failures.push(`${rel}: Academy page missing cache-busted module`);
    }
    if (!hasActiveSectionNav(html) || !html.includes('>Academy</a>')) {
      failures.push(`${rel}: Academy section navigation is not active`);
    }
    if (
      html.includes('name="apiKey"') ||
      html.includes('data-academy-api-key')
    ) {
      failures.push(`${rel}: Academy must never collect provider API keys`);
    }
  }

  if (
    /^(?:typescript|python|java|cpp|go|rust)\/academy\/review\/index\.html$/.test(
      rel
    )
  ) {
    if (!html.includes('data-academy-review-queue')) {
      failures.push(`${rel}: Academy daily review queue missing`);
    }
  }

  if (
    /^(?:typescript|python|java|cpp|go|rust)\/academy\/index\.html$/.test(rel)
  ) {
    if (!hasClass(html, 'div', 'academy-roadmap')) {
      failures.push(`${rel}: Academy dashboard missing learning path`);
    }
    if (!html.includes('data-academy-up-next')) {
      failures.push(`${rel}: Academy dashboard missing adaptive up-next queue`);
    }
    if (
      !html.includes('data-academy-continue') ||
      !html.includes('data-academy-starting-quiz')
    ) {
      failures.push(`${rel}: Academy dashboard missing adaptive hero actions`);
    }
    if (countOccurrences(html, 'data-academy-unit=') !== 11) {
      failures.push(
        `${rel}: Academy dashboard must render 11 progressive units`
      );
    }
    if (countOccurrences(html, '<section class=academy-unit') !== 11) {
      failures.push(`${rel}: Academy roadmap must display all 11 units`);
    }
    for (const term of [
      'DSPy',
      'AxGen',
      'AxFlow',
      'AxAgent',
      'RLM',
      'PEEK',
      'Native MCP',
      'MCP notifications',
    ]) {
      if (!html.includes(term)) {
        failures.push(`${rel}: Academy roadmap missing ${term}`);
      }
    }
  }

  if (rel.endsWith('/examples/index.html') && html.includes('example-card')) {
    failures.push(`${rel}: examples landing must use plain markdown lists`);
  }
  if (rel.endsWith('/examples/index.html') && /archive/i.test(html)) {
    failures.push(`${rel}: examples landing must not use archive wording`);
  }
  if (
    /\/examples\/(?:generation|short-agents|flows|optimization|audio)\/index\.html$/.test(
      rel
    ) &&
    !html.includes('Level:')
  ) {
    failures.push(`${rel}: generated example group page missing levels`);
  }

  if (
    html.includes('Generated-package equivalent') &&
    !html.includes('data-snippet-label')
  ) {
    failures.push(`${rel}: generated-language snippet lacks visible label`);
  }

  if (!rel.includes('/api/reference/') && hasDeprecatedAxAIUsage(html)) {
    failures.push(`${rel}: deprecated new AxAI pattern in reader-facing docs`);
  }

  if (rel === 'index.html' || rel === 'building-blocks/index.html') {
    for (const id of products) {
      if (
        !hasAttributeValue(html, 'a', 'data-product', id) ||
        !html.includes(`/building-blocks/${id}/`)
      ) {
        failures.push(`${rel}: missing building block link for ${id}`);
      }
    }
  }
  const product = products.find(
    (id) => rel === `building-blocks/${id}/index.html`
  );
  if (rel === 'index.html' || product === 'workflows') {
    if (
      !html.includes('data-return-story') ||
      !html.includes('data-return-offer') ||
      !html.includes('data-return-review') ||
      html.includes('data-plan-chart') ||
      html.includes('data-replay') ||
      html.includes('flow-measurements.json')
    ) {
      failures.push(
        `${rel}: keep the returns example separate from measurements`
      );
    }
    for (const id of ['complete', 'missing-id', 'exception']) {
      if (!hasAttributeValue(html, 'button', 'id', `case-${id}`))
        failures.push(`${rel}: missing sample return ${id}`);
    }
  }
  if (
    rel === 'index.html' ||
    rel === 'building-blocks/workflows/examples/index.html'
  ) {
    const choice =
      html.match(
        /<div\b[^>]*class=["']?model-choice\b[\s\S]*?<\/small>/i
      )?.[0] ?? '';
    if (
      countOccurrences(choice, 'data-choice=') !== 3 ||
      countOccurrences(choice, 'data-stage=') !== 3 ||
      !choice.includes('data-story') ||
      !choice.includes('Simulated replies')
    ) {
      failures.push(`${rel}: missing interactive model search example`);
    }
  }
  if (
    rel === 'index.html' &&
    (!hasAttributeValue(
      html,
      'a',
      'href',
      'https://x.com/praveenTweets/status/2133273980627046601'
    ) ||
      !hasAttributeValue(
        html,
        'a',
        'href',
        'https://www.uber.com/us/en/blog/uber-swe-benchmark/'
      ) ||
      !hasAttributeValue(
        html,
        'img',
        'src',
        '/people/praveen-neppalli-naga.jpg'
      ) ||
      !hasAttributeValue(
        html,
        'a',
        'href',
        '/building-blocks/workflows/examples/#execution'
      ))
  ) {
    failures.push(
      'Homepage missing UberBench attribution or model search example'
    );
  }
  if (rel === 'building-blocks/workflows/benchmark/index.html') {
    for (const hook of [
      'data-plan-chart',
      '/flow-measurements.json',
      '/typescript/subsystems/flow/#apply-the-same-search-to-an-agent',
      'plan-pair',
      'plan-tools',
      'Luna + Jev',
      'Luna + OpenAI Decisions',
    ]) {
      if (!html.includes(hook))
        failures.push(`${rel} missing workflow measurement ${hook}`);
    }
    for (const i of ['0', '1', '2']) {
      if (
        !hasAttributeValue(html, 'button', 'data-plan-filter', i) ||
        !hasAttributeValue(html, 'div', 'data-plan-view', i)
      ) {
        failures.push(`${rel}: missing benchmark results for filter ${i}`);
      }
    }
  }
  if (rel === 'building-blocks/workflows/examples/index.html') {
    for (const i of ['0', '1', '2']) {
      if (
        !hasAttributeValue(html, 'input', 'value', i) ||
        !hasAttributeValue(html, 'div', 'data-policy', i)
      ) {
        failures.push(`${rel}: missing replay for rule ${i}`);
      }
    }
    if (
      countOccurrences(html, 'data-route=') !== 24 ||
      !html.includes('Cost per resolution') ||
      !html.includes('/typescript/subsystems/flow/#compare-rules-and-models') ||
      !hasAttributeValue(html, 'figure', 'data-svg', 'flow-mermaid') ||
      !html.includes('%%ax triage')
    ) {
      failures.push(
        `${rel}: incomplete workflow replay, comparison or diagram`
      );
    }
  }
  if (product === 'agents' || rel === 'index.html') {
    if (
      !html.includes('data-agent-story') ||
      countOccurrences(html, 'data-agent-steps') !== 3 ||
      !['west', 'east', 'none'].every((id) =>
        hasAttributeValue(html, 'div', 'data-warehouse', id)
      ) ||
      (product === 'agents'
        ? !html.includes('/typescript/examples/short-agents/delivery-agent/') ||
          !html.includes('make-it-yours')
        : !html.includes('/building-blocks/agents/#stock-east'))
    ) {
      failures.push(`${rel}: missing agent routes or runnable store example`);
    }
  }
  if (product) {
    if (
      !hasAttributeValue(html, 'section', 'data-lab', product) ||
      !hasClass(html, 'svg', 'block-chevron') ||
      !html.includes('data-lab-input')
    ) {
      failures.push(`${rel}: missing interactive lesson or menu chevron`);
    }
    const demo =
      html.match(
        /<section\b[^>]*\bid=["']?demo["'\s>][\s\S]*?<\/section>/i
      )?.[0] ?? '';
    const sharedCode = product === 'workflows' || product === 'agents';
    const target = sharedCode
      ? 'code'
      : product === 'decisions'
        ? 'connect'
        : 'example-code';
    if (
      !hasClass(
        demo,
        'div',
        product === 'agents' ? 'stock-journey' : 'demo-pair'
      ) ||
      demo.includes('ticket-example') ||
      !hasAttributeValue(demo, 'a', 'href', `#${target}`) ||
      !hasAttributeValue(html, 'section', 'id', target)
    ) {
      failures.push(
        `${rel}: keep the interactive example and linked code separate`
      );
    }
    const control =
      product === 'decisions'
        ? 'data-evidence'
        : product === 'optimization'
          ? 'data-rule'
          : 'data-choice';
    const story =
      product === 'workflows'
        ? ['data-return-story', 'data-return-steps']
        : product === 'agents'
          ? ['data-agent-story', 'data-agent-steps']
          : ['ticket-example', 'ticket-example'];
    for (const item of [
      'data-product-menu',
      'block-chevron',
      'block-method',
      '/js/block-lab.js',
      'block-lab',
      'lab-figure',
      ...(hasLessonArt(product) ? [`/lessons/${product}.webp`] : []),
      'data-lab-result',
      control,
      `/products/${product}.webp`,
      visualLessons.includes(product) ? 'lesson-visual' : '/svg/',
      'product-next',
      story[0],
      'How to test it',
      'API reference',
      'runnable examples',
    ]) {
      if (!html.includes(item)) failures.push(`${rel}: missing ${item}`);
    }
    if (product === 'mcp' || product === 'events') {
      const concept = product === 'mcp' ? 'mcp' : 'event-runtime';
      for (const lang of [
        'typescript',
        'python',
        'java',
        'cpp',
        'go',
        'rust',
      ]) {
        if (!hasAttributeValue(html, 'figure', 'data-home-lang', lang)) {
          failures.push(`${rel}: missing ${lang} code excerpt`);
        }
      }
      if (!html.includes(`/typescript/concepts/${concept}/`))
        failures.push(`${rel}: missing developer guide for ${product}`);
    }
    if (
      product === 'workflows' &&
      (!html.includes('data-return-window') ||
        !html.includes('data-delivery-flow') ||
        !html.includes('/workflows/reply.mmd') ||
        !html.includes('/workflows/delivery.mmd') ||
        !html.includes('/building-blocks/workflows/examples/#diagrams') ||
        !html.includes('/js/mermaid-init.js') ||
        (html.match(/<pre\b[^>]*\bclass=["']?mermaid\b/g) ?? []).length !== 2 ||
        html.includes('DIAGRAM') ||
        countOccurrences(html, 'data-delivery-outcome') !== 3 ||
        !html.includes('/building-blocks/workflows/benchmark/') ||
        !html.includes('/building-blocks/workflows/examples/#execution'))
    )
      failures.push(`${rel}: incomplete returns lesson or further examples`);
    if (product === 'decisions') {
      for (const hook of [
        'data-specialist',
        'data-with',
        'data-without',
        'decisionModel',
        'decisionOptions',
        '/typescript/examples/flows/#typescript-decision-routing',
        '/typescript/examples/long-agents/#preload-the-right-context-for-luna',
      ]) {
        if (!html.includes(hook)) failures.push(`${rel}: missing ${hook}`);
      }
      for (const id of ['0', '1', '2']) {
        if (
          !hasAttributeValue(html, 'button', 'data-choice', id) ||
          !hasAttributeValue(html, 'div', 'data-stage', id)
        ) {
          failures.push(`${rel}: incomplete decision example ${id}`);
        }
      }
    }
    if (control === 'data-choice') {
      const choices = [
        ...html.matchAll(/<button\b[^>]*\bdata-choice=[^>]*>/gi),
      ];
      const stages = [...html.matchAll(/<div\b[^>]*\bdata-stage=[^>]*>/gi)];
      if (
        choices.length < 2 ||
        choices.length !== stages.length ||
        (!sharedCode &&
          choices.some(
            ([button]) =>
              !hasAttributeValue(
                html,
                'div',
                'data-case-code',
                attrValue(button, 'data-choice')
              )
          )) ||
        choices.length !==
          countOccurrences(html, story[1]) +
            (product === 'workflows'
              ? countOccurrences(html, 'data-delivery-outcome')
              : 0) ||
        choices.some(
          ([tag], i) =>
            attrValue(tag, 'data-choice') !==
            attrValue(stages[i][0], 'data-stage')
        )
      ) {
        failures.push(
          `${rel}: each choice needs a matching example and result`
        );
      }
    } else if (!html.includes('data-example-literal')) {
      failures.push(`${rel}: missing adjustable value in example code`);
    }
    for (const lang of ['typescript', 'python', 'cpp', 'java', 'go', 'rust']) {
      if (!hasAttributeValue(html, 'figure', 'data-home-lang', lang)) {
        failures.push(`${rel}: missing code for ${lang}`);
      }
    }
  }
  if (rel === 'index.html' && !html.includes('site-search')) {
    failures.push(`${rel}: search UI missing from homepage`);
  }
  if (rel === 'index.html') {
    const heroMatch = html.match(
      /<section\b[^>]*\bclass=(?:"[^"]*\bhome-hero\b[^"]*"|[^\s>]*\bhome-hero\b[^\s>]*)[\s\S]*?<\/section>/i
    );
    const firstFold = heroMatch?.[0] ?? html.slice(0, 8000);
    if (html.includes('home-section-heading-center')) {
      failures.push(`${rel}: homepage section headings must stay left-aligned`);
    }
    if (
      !/<h1[^>]*>[\s\S]*?Build AI features[\s\S]*?and agents[\s\S]*?in your app\.[\s\S]*?<\/h1>/.test(
        html
      )
    ) {
      failures.push(`${rel}: homepage h1 must explain what visitors can build`);
    }
    if (!hasClass(firstFold, 'span', 'home-h1-line')) {
      failures.push(`${rel}: homepage h1 missing controlled phrase breaks`);
    }
    if (html.includes('The universal way to build with LLMs')) {
      failures.push(`${rel}: homepage still has abstract universal hero`);
    }
    if (!hasClass(firstFold, 'p', 'home-lede')) {
      failures.push(`${rel}: homepage missing newcomer lede`);
    }
    if (!hasClass(html, 'div', 'home-proof-row')) {
      failures.push(`${rel}: homepage missing proof points`);
    }
    for (const proof of [
      'Open-source LLM framework',
      'total npm downloads',
      'Customer message',
      'order #481',
      'data-story',
      'Explore building blocks',
      'Native in six languages',
    ]) {
      if (!firstFold.includes(proof)) {
        failures.push(`${rel}: homepage first fold missing ${proof}`);
      }
    }
    for (const id of ['generation', 'workflows', 'agents', 'optimization']) {
      if (
        !hasAttributeValue(firstFold, 'button', 'data-choice', id) ||
        !hasAttributeValue(firstFold, 'div', 'data-stage', id)
      ) {
        failures.push(`${rel}: missing interactive ticket step ${id}`);
      }
    }
    if (!hasClass(html, 'div', 'home-language-bar')) {
      failures.push(`${rel}: homepage missing sticky language bar`);
    }
    const lab =
      html.match(
        /<section\b[^>]*data-ticket-lab[^>]*>[\s\S]*?<\/section>/
      )?.[0] ?? '';
    for (const feature of [
      'data-ticket-input',
      'data-ticket-result',
      'data-example-provider',
      'Under the hood',
      'Full runnable code',
      'data-provider-key',
    ]) {
      if (!lab.includes(feature))
        failures.push(`${rel}: Quick Start missing ${feature}`);
    }
    if (
      countOccurrences(lab, 'data-ticket-message=') !== 3 ||
      lab.includes('Audit a ledger')
    ) {
      failures.push(`${rel}: Quick Start must focus on the three ticket cases`);
    }
    for (const forbidden of [
      '15+ LLM providers',
      'DSPy + GEPA optimizer',
      'RLM agent runtime',
    ]) {
      if (firstFold.includes(forbidden)) {
        failures.push(
          `${rel}: homepage first fold still contains expert proof text ${forbidden}`
        );
      }
    }
    if (!hasClass(html, 'div', 'home-agent-strip')) {
      failures.push(`${rel}: homepage missing coding-agent strip`);
    }
    if (
      !html.includes('npx skills add https://ax-llm.github.io/ax/typescript/')
    ) {
      failures.push(`${rel}: homepage missing agent skills install command`);
    }
    if (!html.includes('data-home-stats')) {
      failures.push(`${rel}: homepage missing live project stats row`);
    }
    if (!html.includes('home-install-status')) {
      failures.push(`${rel}: homepage install commands missing status labels`);
    }
    if (!hasClass(html, 'section', 'home-final-cta')) {
      failures.push(`${rel}: homepage missing final call to action`);
    }
    for (const stale of ['./gradlew test', 'com.axllm']) {
      if (html.includes(stale)) {
        failures.push(`${rel}: homepage contains stale package text ${stale}`);
      }
    }
    if (!html.includes('data-home-language-root')) {
      failures.push(`${rel}: homepage missing language rotator root`);
    }
    if (!html.includes('data-home-lang-text')) {
      failures.push(`${rel}: homepage missing rotating install commands`);
    }
    if (!hasClass(html, 'div', 'home-language-pills')) {
      failures.push(`${rel}: homepage missing language selector pills`);
    }
    if (!hasClass(html, 'div', 'home-hero-panel')) {
      failures.push(`${rel}: homepage missing polished hero panel`);
    }
    if (!hasClass(html, 'div', 'home-capability-grid')) {
      failures.push(`${rel}: homepage missing capability grid`);
    }
    const nextSteps =
      html.match(/<nav\b[^>]*ticket-next[^>]*>[\s\S]*?<\/nav>/)?.[0] ?? '';
    for (const id of ['mcp', 'agents', 'events', 'workflows', 'evaluation']) {
      if (!nextSteps.includes(`/building-blocks/${id}/`)) {
        failures.push(`${rel}: missing Quick Start next step ${id}`);
      }
    }
    for (const capability of [
      'extraction',
      'classification',
      'answers',
      'agents',
      'voice',
      'workflows',
    ]) {
      if (
        !hasAttributeValue(html, 'article', 'data-home-use-case', capability)
      ) {
        failures.push(
          `${rel}: homepage missing practical use case ${capability}`
        );
      }
    }
    if (!hasClass(html, 'section', 'home-audio-section')) {
      failures.push(`${rel}: homepage missing first-class audio section`);
    }
    for (const audioTerm of [
      'ai.transcribe',
      'ai.speak',
      'speech:audio',
      '.chat()',
      'realtime audio',
    ]) {
      if (!html.includes(audioTerm)) {
        failures.push(`${rel}: homepage missing audio surface ${audioTerm}`);
      }
    }
    if (!hasClass(html, 'section', 'home-research-section')) {
      failures.push(`${rel}: homepage missing research section`);
    }
    if (!html.includes('The papers behind Ax')) {
      failures.push(`${rel}: homepage missing research title`);
    }
    if (!hasClass(html, 'div', 'home-research-list')) {
      failures.push(`${rel}: homepage research must use vertical list`);
    }
    if (html.includes('home-research-grid')) {
      failures.push(`${rel}: homepage research must not use grid cards`);
    }
    if (countOccurrences(main, 'home-paper-item') < 6) {
      failures.push(`${rel}: homepage research missing vertical paper items`);
    }
    for (const logoClass of [
      'paper-logo-arxiv',
      'paper-logo-stanford',
      'paper-logo-mit',
      'paper-logo-berkeley',
    ]) {
      if (!html.includes(logoClass)) {
        failures.push(
          `${rel}: homepage missing research logo class ${logoClass}`
        );
      }
    }
    for (const paper of [
      'https://arxiv.org/abs/2310.03714',
      'https://arxiv.org/abs/2312.13382',
      'https://arxiv.org/abs/2507.19457',
      'https://arxiv.org/abs/2510.04618',
      'https://arxiv.org/abs/2512.24601',
      'https://arxiv.org/abs/2605.19932',
    ]) {
      if (!html.includes(paper)) {
        failures.push(`${rel}: homepage missing research link ${paper}`);
      }
    }
    for (const arxivLabel of [
      'arXiv 2310.03714',
      'arXiv 2312.13382',
      'arXiv 2507.19457',
      'arXiv 2510.04618',
      'arXiv 2512.24601',
      'arXiv 2605.19932',
    ]) {
      if (!html.includes(arxivLabel)) {
        failures.push(`${rel}: homepage missing visible ${arxivLabel} link`);
      }
    }
    if (!hasStyledArxivMark(html)) {
      failures.push(`${rel}: homepage arXiv marks must use styled logo text`);
    }
    for (const researchTerm of [
      'DSPy',
      'GEPA',
      'Recursive Language Models',
      'PEEK',
    ]) {
      if (!html.includes(researchTerm)) {
        failures.push(`${rel}: homepage missing research term ${researchTerm}`);
      }
    }
    for (const svg of [
      'signature-runtime',
      'semantic-network',
      'axir-compiler',
      'language-matrix',
      'rlm-loop',
      'agent-tree',
      'context-growth',
      'pareto-frontier',
      'production-loop',
      'mcp-bridge',
      'provider-router',
    ]) {
      if (!html.includes(`/svg/${svg}.svg`)) {
        failures.push(`${rel}: homepage missing static SVG ${svg}`);
      }
    }
    for (const diagram of ['training-loop']) {
      if (!hasAttributeValue(html, 'figure', 'data-svg', diagram)) {
        failures.push(`${rel}: homepage missing inline diagram ${diagram}`);
      }
    }
    if (countOccurrences(html, '<span class="home-card-icon') < 14) {
      failures.push(`${rel}: homepage production/pattern cards need SVG icons`);
    }
    if (!hasClass(html, 'figure', 'home-code-block')) {
      failures.push(`${rel}: homepage missing highlighted code panels`);
    }
    for (const flowTerm of [
      'Rules in the signature',
      '/building-blocks/workflows/#code',
      '/building-blocks/workflows/#delivery',
      '/building-blocks/workflows/#case-complete',
    ]) {
      if (!html.includes(flowTerm)) {
        failures.push(
          `${rel}: homepage missing flow/signature term ${flowTerm}`
        );
      }
    }
    if (countOccurrences(html, 'data-home-code-panel') < 84) {
      failures.push(
        `${rel}: homepage missing multilingual rotating code variants`
      );
    }
    const heroPanelCount = (
      html.match(/data-home-code-group=(?:"hero"|hero[\s>])/g) ?? []
    ).length;
    if (heroPanelCount < 7) {
      failures.push(
        `${rel}: homepage quick start missing per-language code panels`
      );
    }
    for (const lang of ['typescript', 'python', 'java', 'cpp', 'go', 'rust']) {
      const panels = [...lab.matchAll(/<figure\b[^>]*>/gi)]
        .filter(([tag]) => attrValue(tag, 'data-home-lang') === lang)
        .map(([tag]) => attrValue(tag, 'data-home-example'));
      if (
        !panels.includes('ticket') ||
        !panels.includes('complete') ||
        !hasAttributeValue(html, 'a', 'data-pick-language', lang)
      ) {
        failures.push(
          `${rel}: missing ${lang} ticket snippet, program or language picker`
        );
      }
    }
    for (const fragment of [
      'FetchContent_MakeAvailable(axllm)',
      'dev.axllm:ax:',
      'data-example-note',
      'home-install-command',
    ]) {
      if (!html.includes(fragment))
        failures.push(`${rel}: missing ${fragment}`);
    }
    if (!hasClass(html, 'div', 'home-output-panel')) {
      failures.push(`${rel}: homepage hero missing typed output panel`);
    }
    if (countOccurrences(html, 'data-home-language=') < 6) {
      failures.push(`${rel}: homepage missing language selection buttons`);
    }
    if (!hasClass(html, 'div', 'home-signature-grid')) {
      failures.push(`${rel}: homepage missing signature story cards`);
    }
    if (!hasClass(html, 'section', 'home-compiler-section')) {
      failures.push(`${rel}: homepage missing AxIR compiler section`);
    }
    for (const oldCompilerText of [
      'One signature, native code',
      'String signatures, fluent builders, and schema output share the same semantics.',
      'One IR, native packages, checked semantics.',
    ]) {
      if (html.includes(oldCompilerText)) {
        failures.push(`${rel}: homepage still has confusing compiler title`);
      }
    }
    for (const compilerTerm of [
      'AxIR compiler',
      'portable intermediate representation',
      'TypeScript is the reference runtime',
      'axir verify',
    ]) {
      if (!html.includes(compilerTerm)) {
        failures.push(
          `${rel}: homepage compiler section missing ${compilerTerm}`
        );
      }
    }
    if (html.includes('Prompt strings are glue. Signatures are contracts.')) {
      failures.push(`${rel}: homepage still has confusing signature title`);
    }
    if (
      !html.includes(
        'Describe the input and output. Ax handles the model call.'
      )
    ) {
      failures.push(`${rel}: homepage missing clear signature title`);
    }
    if (
      !html.includes('data-rule') ||
      countOccurrences(html, 'data-day=') !== 3
    ) {
      failures.push(`${rel}: missing evaluation exercise`);
    }
    if (
      !hasClass(html, 'section', 'home-agent-section') ||
      !hasAttributeValue(html, 'section', 'data-home-foundation', 'rlm')
    ) {
      failures.push(`${rel}: homepage missing agent/RLM section`);
    }
    if (!hasClass(html, 'div', 'home-agent-code')) {
      failures.push(`${rel}: homepage missing full-width agent code block`);
    }
    if (!hasClass(html, 'div', 'home-agent-feature-grid')) {
      failures.push(`${rel}: homepage missing agent feature grid`);
    }
    const agentCodeIndex = html.indexOf('home-agent-code');
    const rlmSvgIndex = html.indexOf('/svg/rlm-loop.svg');
    if (agentCodeIndex < 0 || rlmSvgIndex < 0 || agentCodeIndex > rlmSvgIndex) {
      failures.push(
        `${rel}: homepage agent code must appear before RLM graphic`
      );
    }
    for (const agentTerm of [
      'DSPy',
      'RLM',
      'PEEK',
      'context management',
      'skills',
      'runtime session',
      'Three tools, one question',
      'Long-horizon',
      'agent.optimize',
    ]) {
      if (!html.includes(agentTerm)) {
        failures.push(`${rel}: homepage agent section missing ${agentTerm}`);
      }
    }
    for (const feature of [
      'Discovery',
      'Context maps',
      'memory',
      'Optimization',
    ]) {
      if (!html.includes(feature)) {
        failures.push(`${rel}: homepage agent feature missing ${feature}`);
      }
    }
    if (!hasClass(html, 'div', 'home-stats')) {
      failures.push(`${rel}: homepage missing production stats`);
    }
    if (!hasClass(html, 'div', 'home-pattern-grid')) {
      failures.push(`${rel}: homepage missing signature pattern cards`);
    }
    if (!hasClass(html, 'div', 'home-provider-layout')) {
      failures.push(`${rel}: homepage missing provider/type section`);
    }
    if (!hasClass(html, 'section', 'home-model-section')) {
      failures.push(
        `${rel}: homepage missing simplified model/provider section`
      );
    }
    if (!hasClass(html, 'div', 'home-provider-strip')) {
      failures.push(
        `${rel}: homepage provider section missing simple provider strip`
      );
    }
    if (html.includes('One interface, every LLM.')) {
      failures.push(`${rel}: homepage still has complex provider title`);
    }
    if (html.includes('Rich type system')) {
      failures.push(
        `${rel}: homepage provider section still includes type table`
      );
    }
    for (const providerTerm of [
      'OpenAI-compatible',
      'Need routing, embeddings, audio, or context caching?',
    ]) {
      if (!html.includes(providerTerm)) {
        failures.push(
          `${rel}: homepage provider section missing ${providerTerm}`
        );
      }
    }
    if (!hasClass(html, 'section', 'home-deeporg')) {
      failures.push(`${rel}: homepage missing DeepORG cross-promo`);
    }
    const sections = [
      ...html.matchAll(/<section\b[^>]*>[\s\S]*?<\/section>/gi),
    ];
    let previousSectionIndex = -1;
    for (const sectionClass of [
      'home-hero',
      'home-research-section',
      'product-index',
      'home-quick-install',
      'home-foundations',
      'home-model-section',
      'home-audio-section',
      'home-code-story',
      'world-flow',
      'home-agent-section',
      'home-improvement-section',
      'home-optimization-section',
      'home-training-section',
      'home-production-section',
      'home-deeporg',
      'home-compiler-section',
      'home-use-cases',
      'home-academy-cta',
      'home-final-cta',
    ]) {
      const sectionIndex = sections.findIndex((section) =>
        hasClass(section[0], 'section', sectionClass)
      );
      if (sectionIndex < 0 || sectionIndex <= previousSectionIndex) {
        failures.push(
          `${rel}: homepage section missing or out of order: ${sectionClass}`
        );
      }
      previousSectionIndex = sectionIndex;
    }
    // Explicit package badges keep their own language. Other homepage links
    // must follow the language selected for examples and installation.
    for (const [section] of sections) {
      if (hasClass(section, 'section', 'home-compiler-section')) continue;
      for (const [tag] of section.matchAll(/<a\b[^>]*>/gi)) {
        const href = attrValue(tag, 'href');
        if (
          href.startsWith('/typescript/') &&
          attrValue(tag, 'data-home-lang-href') !==
            href.slice('/typescript/'.length)
        ) {
          failures.push(
            `${rel}: homepage link does not follow selected language: ${href}`
          );
        }
      }
    }
    const deeporg =
      sections.find(([section]) =>
        hasClass(section, 'section', 'home-deeporg')
      )?.[0] ?? '';
    for (const deeporgTerm of [
      'Amit Deshmukh',
      '/people/amit-deshmukh.webp',
      'Ax Go',
      'reinforcement learning',
      'Ax Python',
    ]) {
      if (!deeporg.includes(deeporgTerm)) {
        failures.push(
          `${rel}: homepage DeepORG section missing ${deeporgTerm}`
        );
      }
    }
    for (const path of ['/', '/train/']) {
      const linked = [...deeporg.matchAll(/<a\b[^>]*>/gi)].some(
        ([tag]) =>
          attrValue(tag, 'href').split('?')[0] === `https://deeporg.io${path}`
      );
      if (!linked) failures.push(`${rel}: missing DeepORG link to ${path}`);
    }
    if (/graphjin\.com|claude mcp add graphjin/i.test(html)) {
      failures.push(`${rel}: homepage still links the old GraphJin setup`);
    }
    if (html.includes('Also checkout')) {
      failures.push(`${rel}: homepage still uses the old cross-promo`);
    }
    if (countOccurrences(html, 'language-mark-') < 6) {
      failures.push(`${rel}: homepage missing language logo marks`);
    }
  }

  if (rel === 'research/index.html') {
    if (!html.includes('Research Map')) {
      failures.push(`${rel}: research page missing title`);
    }
    if (!hasClass(html, 'div', 'home-research-list')) {
      failures.push(`${rel}: research page must use vertical paper list`);
    }
    if (countOccurrences(html, 'home-paper-item') < 5) {
      failures.push(`${rel}: research page missing paper items`);
    }
    for (const paper of [
      'https://arxiv.org/abs/2310.03714',
      'https://arxiv.org/abs/2312.13382',
      'https://arxiv.org/abs/2507.19457',
      'https://arxiv.org/abs/2512.24601',
      'https://arxiv.org/abs/2605.19932',
    ]) {
      if (!html.includes(paper)) {
        failures.push(`${rel}: research page missing research link ${paper}`);
      }
    }
    for (const arxivLabel of [
      'arXiv 2310.03714',
      'arXiv 2312.13382',
      'arXiv 2507.19457',
      'arXiv 2512.24601',
      'arXiv 2605.19932',
    ]) {
      if (!html.includes(arxivLabel)) {
        failures.push(
          `${rel}: research page missing visible ${arxivLabel} link`
        );
      }
    }
    for (const badge of ['arXiv', 'Stanford', 'MIT', 'Berkeley']) {
      if (!html.includes(badge)) {
        failures.push(`${rel}: research page missing badge ${badge}`);
      }
    }
    if (!hasStyledArxivMark(html)) {
      failures.push(
        `${rel}: research page arXiv marks must use styled logo text`
      );
    }
    for (const logoClass of [
      'paper-logo-arxiv',
      'paper-logo-stanford',
      'paper-logo-mit',
      'paper-logo-berkeley',
    ]) {
      if (!html.includes(logoClass)) {
        failures.push(`${rel}: research page missing logo class ${logoClass}`);
      }
    }
  }
}

async function collectSkillPageFailures(destination, failures) {
  const languages = ['typescript', 'python', 'java', 'cpp', 'go', 'rust'];
  for (const language of languages) {
    const indexPath = path.join(
      destination,
      language,
      '.well-known',
      'agent-skills',
      'index.json'
    );
    if (!(await exists(indexPath))) {
      failures.push(`${language}: missing agent-skills index`);
      continue;
    }

    const catalog = JSON.parse(await readFile(indexPath, 'utf8'));
    const skills = Array.isArray(catalog.skills) ? catalog.skills : [];
    if (skills.length === 0) {
      failures.push(`${language}: agent-skills index has no skills`);
      continue;
    }

    for (const skill of skills) {
      const pagePath = path.join(
        destination,
        language,
        'skills',
        slugify(skill.name),
        'index.html'
      );
      if (!(await exists(pagePath))) {
        failures.push(`${language}: missing docs page for skill ${skill.name}`);
      }
    }
  }
}

function slugify(value) {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function isCuratedApiPage(rel) {
  return /^(?:typescript|python|java|cpp|go|rust)\/api\/(?:ai|ax|s|agent|flow|optimize)\/index\.html$/.test(
    rel
  );
}

function isApiPage(rel) {
  return /^(?:typescript|python|java|cpp|go|rust)\/api\//.test(rel);
}

function isTocExpectedPage(rel) {
  return /^(?:typescript|python|java|cpp|go|rust)\/(?:quick-start|how-ax-fits-together|advanced-start|faq|examples(?:\/[^/]+)?|concepts\/[^/]+|subsystems\/[^/]+)\/index\.html$/.test(
    rel
  );
}

function isMermaidExpectedPage(rel) {
  return /^(?:typescript|python|java|cpp|go|rust)\/(?:quick-start|how-ax-fits-together|agents(?:\/(?:standard|long-horizon|internals))?|concepts\/(?:dspy|signatures|tools|llms|mcp|optimization|telemetry)|subsystems\/(?:ai|ax|s|flow|optimize))\/index\.html$/.test(
    rel
  );
}

function isLanguageDocsPage(rel) {
  return /^(?:typescript|python|java|cpp|go|rust)\/.+\/index\.html$/.test(rel);
}

function isAcademyPage(rel) {
  return /^(?:typescript|python|java|cpp|go|rust)\/academy(?:\/.*)?\/index\.html$/.test(
    rel
  );
}

function hasInlinePageToc(html) {
  const mainMatch = html.match(/<main\b[\s\S]*?<\/main>/i);
  if (!mainMatch) return false;
  return hasClass(mainMatch[0], 'nav', 'page-toc');
}

function hasActiveSectionNav(html) {
  const navRegex =
    /<nav\b[^>]*\bclass\s*=\s*(?:"[^"]*\bsection-nav\b[^"]*"|'[^']*\bsection-nav\b[^']*'|[^\s>]*\bsection-nav\b[^\s>]*)[^>]*>[\s\S]*?<\/nav>/gi;
  for (const match of html.matchAll(navRegex)) {
    if (hasClass(match[0], 'a', 'active')) return true;
  }
  return false;
}

function hasDeprecatedAxAIUsage(html) {
  const text = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const withoutGuardrails = text.replace(
    /\b(?:not|avoid|deprecated|do not use|prefer [^.]+ instead of)\s+new\s+AxAI\s*\(/gi,
    ''
  );
  return /\bnew\s+AxAI\s*\(/.test(withoutGuardrails);
}

function hasStyledArxivMark(html) {
  return /<span\b[^>]*\bclass=(?:"[^"]*\bpaper-logo-arxiv\b[^"]*"|'[^']*\bpaper-logo-arxiv\b[^']*'|[^\s>]*\bpaper-logo-arxiv\b[^\s>]*)[^>]*\baria-label=(?:"arXiv"|'arXiv'|arXiv)[^>]*>[\s\S]*?<strong>\s*X\s*<\/strong>/i.test(
    html
  );
}

function countOccurrences(value, needle) {
  return value.split(needle).length - 1;
}

function hasAttributeValue(html, tag, attr, value, requiredAttr) {
  const tagRegex = new RegExp(`<${tag}\\b[^>]*>`, 'gi');
  for (const match of html.matchAll(tagRegex)) {
    const tagSource = match[0];
    if (
      attrValue(tagSource, attr) === value &&
      (!requiredAttr || Boolean(attrValue(tagSource, requiredAttr)))
    ) {
      return true;
    }
  }
  return false;
}

function hasClass(html, tag, className) {
  const tagRegex = new RegExp(`<${tag}\\b[^>]*>`, 'gi');
  for (const match of html.matchAll(tagRegex)) {
    const classes = attrValue(match[0], 'class')?.split(/\s+/) ?? [];
    if (classes.includes(className)) return true;
  }
  return false;
}

function attrValue(tagSource, attr) {
  const match = tagSource.match(
    new RegExp(`\\b${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')
  );
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? '';
}

function hasAttrValue(html, attr, value) {
  const escapedAttr = escapeRegExp(attr);
  const escapedValue = escapeRegExp(value);
  const regex = new RegExp(
    `\\b${escapedAttr}\\s*=\\s*(?:"${escapedValue}"|'${escapedValue}'|${escapedValue})(?=[\\s>/])`,
    'i'
  );
  return regex.test(html);
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function listFiles(root) {
  const out = [];
  await visit(root);
  return out;

  async function visit(dir) {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) await visit(abs);
      if (entry.isFile()) out.push(abs);
    }
  }
}

async function exists(file) {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

async function collectGradientTokenFailures(failures) {
  const tokens = [
    'linear-gradient',
    'radial-gradient',
    'linearGradient',
    'radialGradient',
  ];
  const roots = [
    path.join(siteRoot, 'static', 'css'),
    path.join(siteRoot, 'static', 'svg'),
  ];

  for (const root of roots) {
    if (!(await exists(root))) continue;
    const files = await listFiles(root);
    for (const file of files) {
      if (!/\.(?:css|svg)$/i.test(file)) continue;
      const source = await readFile(file, 'utf8');
      for (const token of tokens) {
        if (source.includes(token)) {
          failures.push(
            `${path.relative(repoRoot, file)}: forbidden gradient token ${token}`
          );
        }
      }
    }
  }
}

async function collectSVGCanvasFrameFailures(failures) {
  const root = path.join(siteRoot, 'static', 'svg');
  if (!(await exists(root))) return;

  const files = (await listFiles(root)).filter((file) => file.endsWith('.svg'));
  const fullCanvasRoundedRect =
    /<rect\b(?=[^>]*\bwidth=["'](?:980|100%)["'])(?=[^>]*\bheight=["'](?:420|100%)["'])(?=[^>]*\brx=)/i;

  for (const file of files) {
    const source = await readFile(file, 'utf8');
    if (fullCanvasRoundedRect.test(source)) {
      failures.push(
        `${path.relative(repoRoot, file)}: old full-canvas rounded SVG background frame`
      );
    }
  }
}

async function collectSVGTextClutterFailures(failures) {
  const root = path.join(siteRoot, 'static', 'svg');
  if (!(await exists(root))) return;

  const files = (await listFiles(root)).filter((file) => file.endsWith('.svg'));
  const bannedPhrases = [
    'Everything hangs',
    'One signature',
    'Six package',
    'Provider choice',
    'RLM keeps',
    'Production feedback',
    'MCP servers become',
    'Context stays',
    'GEPA optimizes',
    'Agents scale',
    'shared semantics',
    'generated packages',
    'prompt rendering',
  ];
  const textNodePattern = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
  const fontSizePattern = /\bfont-size\s*:\s*(\d+(?:\.\d+)?)px\b/gi;
  const inlineFontSizePattern = /\bfont-size=["'](\d+(?:\.\d+)?)["']/gi;

  for (const file of files) {
    const source = await readFile(file, 'utf8');
    const rel = path.relative(repoRoot, file);

    for (const pattern of [fontSizePattern, inlineFontSizePattern]) {
      pattern.lastIndex = 0;
      for (const match of source.matchAll(pattern)) {
        const size = Number(match[1]);
        if (size > 22) {
          failures.push(`${rel}: visible SVG font size ${size}px is too large`);
        }
      }
    }

    textNodePattern.lastIndex = 0;
    for (const match of source.matchAll(textNodePattern)) {
      const attrs = match[1] ?? '';
      const text = stripTags(match[2] ?? '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!text) continue;

      if (/\bclass=["'][^"']*\btitle\b/i.test(attrs)) {
        failures.push(`${rel}: visible SVG title text must be removed`);
      }
      if (text.length > 32) {
        failures.push(`${rel}: visible SVG text is too long: "${text}"`);
      }
      if (text.includes(',')) {
        failures.push(`${rel}: visible SVG text must not use comma-list copy`);
      }
      // Code labels (class "m") may contain dotted calls like kb.find().
      const isCodeLabel = /\bclass=["'][^"']*\bm\b/i.test(attrs);
      if (/[!?]/.test(text) || (!isCodeLabel && text.includes('.'))) {
        failures.push(
          `${rel}: visible SVG text must stay label-like: "${text}"`
        );
      }
      for (const phrase of bannedPhrases) {
        if (text.toLowerCase().includes(phrase.toLowerCase())) {
          failures.push(`${rel}: old SVG copy remains: "${phrase}"`);
        }
      }
    }
  }
}

function stripTags(value) {
  return String(value).replace(/<[^>]*>/g, '');
}

const mermaidModule = await import('/vendor/mermaid/mermaid.esm.min.mjs');
const mermaid = mermaidModule.default;

const isDark = () =>
  document.documentElement.dataset.theme === 'dark' ||
  (!document.documentElement.dataset.theme &&
    window.matchMedia?.('(prefers-color-scheme: dark)').matches);

// Hex versions of the site's color tokens (site.css). Mermaid derives extra
// shades from these, so they must be plain hex, not rgba() or var().
const palettes = {
  light: {
    bg: '#ffffff',
    node: '#f6f8fb',
    border: '#c8d2de',
    line: '#758196',
    text: '#070a12',
    muted: '#536173',
    cluster: '#fbfcfd',
    clusterBorder: '#e3e8ee',
    accent: '#6d5cff',
  },
  dark: {
    bg: '#090b0f',
    node: '#151d2a',
    border: '#3a414c',
    line: '#7f8ba0',
    text: '#ffffff',
    muted: '#a9b5c7',
    cluster: '#0e1219',
    clusterBorder: '#262b33',
    accent: '#b9b1ff',
  },
};

const fontFamily = () =>
  getComputedStyle(document.documentElement)
    .getPropertyValue('--font-sans')
    .trim() ||
  '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

function themeVariables(c) {
  return {
    background: c.bg,
    primaryColor: c.node,
    primaryTextColor: c.text,
    primaryBorderColor: c.border,
    secondaryColor: c.node,
    secondaryTextColor: c.text,
    secondaryBorderColor: c.border,
    tertiaryColor: c.cluster,
    tertiaryTextColor: c.text,
    tertiaryBorderColor: c.clusterBorder,
    mainBkg: c.node,
    secondBkg: c.node,
    nodeBorder: c.border,
    lineColor: c.line,
    textColor: c.text,
    titleColor: c.text,
    clusterBkg: c.cluster,
    clusterBorder: c.clusterBorder,
    edgeLabelBackground: c.bg,
    noteBkgColor: c.node,
    noteTextColor: c.text,
    noteBorderColor: c.border,
    fontFamily: fontFamily(),
    fontSize: '15px',
  };
}

// Matches the hand-drawn site diagrams: rounded boxes, thin borders,
// slim gray connectors, and quieter edge labels.
function themeCSS(c) {
  return `
    .node rect, .node polygon, .node circle, .node ellipse, .node path { stroke-width: 1.2px; }
    .node rect { rx: 8px; ry: 8px; }
    .cluster rect { rx: 10px; ry: 10px; stroke-width: 1px; }
    .nodeLabel, .label { color: ${c.text}; font-weight: 600; }
    .cluster-label .nodeLabel, .cluster-label span { color: ${c.muted}; font-weight: 600; font-size: 13px; }
    .edgeLabel, .edgeLabel p, .edgeLabel span { color: ${c.muted}; font-size: 13px; font-weight: 400; }
    .edgeLabel rect, .labelBkg { fill: ${c.bg}; background-color: ${c.bg}; opacity: 1; }
    .flowchart-link, .edgePath .path { stroke: ${c.line}; stroke-width: 1.6px; }
    .marker, marker path { fill: ${c.line}; stroke: ${c.line}; }
    .actor { fill: ${c.node}; stroke: ${c.border}; }
    .messageLine0, .messageLine1 { stroke: ${c.line}; }
    .messageText { fill: ${c.muted}; }
  `;
}

function initialize() {
  const colors = isDark() ? palettes.dark : palettes.light;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    themeVariables: themeVariables(colors),
    themeCSS: themeCSS(colors),
    flowchart: {
      curve: 'basis',
      htmlLabels: true,
      nodeSpacing: 36,
      rankSpacing: 44,
      padding: 14,
      useMaxWidth: true,
    },
  });
}

const horizontalHeader = /^(\s*(?:flowchart|graph)\s+)(LR|RL)\b/m;
let renderCount = 0;

function svgWidth(svg) {
  const viewBox = svg.match(/viewBox="[-\d.]+\s+[-\d.]+\s+([\d.]+)/);
  return viewBox ? Number(viewBox[1]) : 0;
}

// Render one diagram. A left-to-right flow that would have to shrink to fit
// the column is drawn top-to-bottom instead, so its text stays readable.
async function renderNode(node) {
  const source = node.dataset.originalMermaid ?? '';
  if (!source.trim()) return;
  node.dataset.processed = 'true';
  try {
    let { svg } = await mermaid.render(`ax-mermaid-${++renderCount}`, source);
    const available = node.clientWidth - 24;
    if (
      horizontalHeader.test(source) &&
      available > 0 &&
      svgWidth(svg) > available * 1.12
    ) {
      const vertical = source.replace(horizontalHeader, '$1TB');
      ({ svg } = await mermaid.render(`ax-mermaid-${++renderCount}`, vertical));
    }
    node.innerHTML = svg;
  } catch (error) {
    node.removeAttribute('data-processed');
    console.error('Mermaid render failed', error);
  }
}

async function renderMermaid() {
  initialize();
  for (const node of document.querySelectorAll(
    '.mermaid:not([data-processed])'
  )) {
    await renderNode(node);
  }
}

function stashSources() {
  for (const node of document.querySelectorAll('.mermaid')) {
    if (node.dataset.originalMermaid === undefined) {
      node.dataset.originalMermaid = node.textContent ?? '';
    }
  }
}

function resetMermaid() {
  for (const node of document.querySelectorAll('.mermaid[data-processed]')) {
    node.removeAttribute('data-processed');
    node.textContent = node.dataset.originalMermaid ?? '';
  }
}

function rerenderMermaid() {
  resetMermaid();
  renderMermaid();
}

stashSources();
renderMermaid();

window
  .matchMedia?.('(prefers-color-scheme: dark)')
  .addEventListener('change', rerenderMermaid);
window.addEventListener('ax-md-theme-change', rerenderMermaid);

// Re-pick the direction when the column width changes a lot (rotation,
// window resize), since that decides whether a flow fits sideways.
let lastWidth = window.innerWidth;
let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (Math.abs(window.innerWidth - lastWidth) < 120) return;
    lastWidth = window.innerWidth;
    rerenderMermaid();
  }, 250);
});

// Diagrams inside content appended by the docs infinite scroll (site.js):
// stash the new nodes' sources, then render the ones not yet processed.
window.axMermaidAppend = () => {
  stashSources();
  renderMermaid();
};

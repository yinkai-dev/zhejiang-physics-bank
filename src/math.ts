// Formulas pre-rendered at build time (scripts/lib/math-prerender.mjs). A paper's formulas load next to
// its data; typeset() inserts them before falling back to MathJax for anything without a pre-rendered SVG.
import { mathHTML, type PackedMath } from './math-markup.mjs';

const base = import.meta.env.BASE_URL;
const store = new Map<string, PackedMath>();
const loads = new Map<string, Promise<void>>();
let glyphs: Promise<void> | undefined;

export const paperMathPath = (paperId: string, h: string) =>
  `client/math/${encodeURIComponent(paperId)}.${h}.${__CLIENT_DATA__.math.key}.json`;

async function fetchJson<T>(rel: string): Promise<T> {
  const r = await fetch(base + rel);
  if (!r.ok) throw Error(`HTTP ${r.status}`);
  return r.json();
}

// MathJax's SVG stylesheet plus one hidden <defs> holding every glyph the formulas reference.
function loadGlyphs() {
  glyphs ??= fetchJson<{ css: string; glyphs: string[] }>(__CLIENT_DATA__.math.glyphs).then(g => {
    const style = document.createElement('style');
    style.id = 'MJX-SVG-prerendered-styles';
    style.textContent = g.css;
    document.head.append(style);
    const holder = document.createElement('div');
    holder.innerHTML = `<svg id="MJX-SVG-prerendered-glyphs" style="display: none;" aria-hidden="true"><defs>${g.glyphs.join('')}</defs></svg>`;
    document.body.append(holder.firstElementChild!);
  });
  return glyphs;
}

/** Starts loading one paper's pre-rendered formulas; a failure only means MathJax renders them instead. */
export function loadPaperMath(paperId: string, h: string | undefined) {
  if (!h || loads.has(paperId)) return;
  const load = Promise.all([loadGlyphs(), fetchJson<{ f: Record<string, PackedMath> }>(paperMathPath(paperId, h))])
    .then(([, data]) => {
      for (const [tex, packed] of Object.entries(data.f)) store.set(tex, packed);
    })
    .catch(() => {});
  loads.set(paperId, load);
}

/** Fills every formula under `node` that has a pre-rendered SVG. */
export async function applyPrerenderedMath(node: HTMLElement) {
  await Promise.all(loads.values());
  for (const span of node.querySelectorAll<HTMLElement>('.tex-process')) {
    if (span.querySelector('mjx-container')) continue;
    const text = span.textContent || '';
    const packed = text.startsWith('\\(') && text.endsWith('\\)') ? store.get(text.slice(2, -2)) : undefined;
    if (packed) span.innerHTML = mathHTML(packed);
  }
}

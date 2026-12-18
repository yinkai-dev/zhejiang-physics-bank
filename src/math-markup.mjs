// Pre-rendered formula markup, shared by the build (scripts/lib/math-prerender.mjs) and the page (src/math.ts).
// MathJax's SVG output for an inline formula (global font cache, assistive MathML) always has the same
// shell; only six parts vary, so a formula is stored as
//   [verticalAlign, width, height, viewBox, svgBody, mathml]
// and rebuilt on the page into exactly the markup MathJax would have produced, minus the data-c
// character annotations, which nothing reads.

const SHELL = [
  '<mjx-container class="MathJax" jax="SVG" style="position: relative;"><svg style="vertical-align: ', '',
  ';" xmlns="http://www.w3.org/2000/svg" width="', '',
  '" height="', '',
  '" role="img" focusable="false" viewBox="', '',
  '" xmlns:xlink="http://www.w3.org/1999/xlink" aria-hidden="true"><g stroke="currentColor" fill="currentColor" stroke-width="0" transform="scale(1,-1)">', '',
  '</g></svg><mjx-assistive-mml unselectable="on" display="inline"><math xmlns="http://www.w3.org/1998/Math/MathML">', '',
  '</math></mjx-assistive-mml></mjx-container>',
];
const fixed = SHELL.filter((_, i) => i % 2 === 0);
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SHELL_RE = new RegExp('^' + fixed.map(escapeRe).join('(.*)') + '$', 's');

export const stripCharData = html => html.replace(/ data-c="[^"]*"/g, '');

// Returns null when the output is not a plain inline formula (the page then lets MathJax render it).
export function packMath(html) {
  const m = SHELL_RE.exec(html);
  if (!m || /data-mml-node="merror"/.test(m[5])) return null;
  return [m[1], m[2], m[3], m[4], stripCharData(m[5]), m[6]];
}

export function mathHTML(packed) {
  return fixed.map((s, i) => (i < packed.length ? s + packed[i] : s)).join('');
}

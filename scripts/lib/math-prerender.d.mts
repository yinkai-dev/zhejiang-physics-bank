export interface MathManifest {
  key: string;
  glyphs: string;
}

export interface MathStats {
  papers: number;
  formulas: number;
  fallback: number;
  rendered: number;
  glyphs: number;
}

export function rendererKey(): string;
export function collectFormulas(value: unknown, out?: Set<string>): Set<string>;
export function writeMathData(root: string, options: { cacheDir: string }): Promise<{ manifest: MathManifest; stats: MathStats }>;

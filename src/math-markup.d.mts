export type PackedMath = [verticalAlign: string, width: string, height: string, viewBox: string, svgBody: string, mathml: string];

export function stripCharData(html: string): string;
export function packMath(html: string): PackedMath | null;
export function mathHTML(packed: PackedMath): string;

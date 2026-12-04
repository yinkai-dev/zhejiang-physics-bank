import type { Summary, Paper, Question, Selection } from './types';

export type PaperClassification = {
  grade: 1 | 2 | 3;
  term: 'up' | 'down' | 'zhenti';
  ptype: 'official' | 'mock' | 'joint' | 'midterm' | 'final' | 'opening';
};

export const GRADE_LABELS: Record<1 | 2 | 3, string>;
export const TERM_LABELS: Record<'up' | 'down' | 'zhenti', string>;
export const PTYPE_LABELS: Record<PaperClassification['ptype'], string>;
export const PTYPE_ORDER: PaperClassification['ptype'][];

export function classifyPaper(p: Paper): PaperClassification;
export const filterKeys: string[];
export function parseFilters(params: URLSearchParams): Record<string, string[]>;
export function normalizeSearch(s: string): string;
export function paperMatches(p: Paper, filters: Record<string, string[]>): boolean;
export function questionMatches(q: Summary, filters: Record<string, string[]>): boolean;
export function filterQuestions<T extends Summary & { search_text?: string }>(
  questions: T[],
  papers: Map<string, Paper>,
  filters: Record<string, string[]>,
  search?: string,
): T[];
export function resolvePaperId(questionId: string, paperIds: Iterable<string>): string | null;
export function addSelection(rows: Selection[], q: Question): Selection[];
export function moveSelection(rows: Selection[], id: string, delta: number): Selection[];
export function selectionIssues(rows: Selection[], index: Pick<Question, 'id' | 'fingerprint'>[]): { id: string; reason: string }[];

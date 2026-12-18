import type { AnswerStatus, Catalog, Paper, Question, Summary } from './types';
import { loadPaperMath } from './math';

export const base = import.meta.env.BASE_URL;
export const url = (p: string) => base + p;

async function json<T>(p: string): Promise<T> {
  // 使用默认 fetch 选项以复用 <link rel="preload" as="fetch" crossorigin="anonymous"> 缓存。
  const r = await fetch(url(p));
  if (!r.ok) throw new Error('资源加载失败，请刷新重试（' + r.status + '）');
  return r.json();
}

interface RawMeta {
  schema_version: number;
  version: string;
  types: string[];
  topics: string[];
  statuses: AnswerStatus[];
  q: [number, string, string, number, number, number, number][];
}

interface RawSearchShard {
  version: string;
  rows: [number, string][];
}

let catalogPromise: Promise<Catalog> | undefined;
let paperMapPromise: Promise<Map<string, Paper>> | undefined;
let metaPromise: Promise<Summary[]> | undefined;
const searchShardCache = new Map<string, Promise<[number, string][]>>();
const paperCache = new Map<string, Promise<Question[]>>();

/**
 * 加载精简目录（含内嵌内容哈希缓存与单卷校验和参数）。
 */
export function getCatalog(): Promise<Catalog> {
  if (!catalogPromise) {
    catalogPromise = json<Catalog>(__CLIENT_DATA__.catalog);
  }
  return catalogPromise;
}

function getPaperMap(): Promise<Map<string, Paper>> {
  if (!paperMapPromise) {
    paperMapPromise = getCatalog().then(c => new Map(c.papers.map(p => [p.paper_id, p])));
  }
  return paperMapPromise;
}

/**
 * 加载并解码全量题目元索引（不含正文与指纹）。
 */
export function getMeta(): Promise<Summary[]> {
  if (!metaPromise) {
    metaPromise = Promise.all([getCatalog(), json<RawMeta>(__CLIENT_DATA__.meta)]).then(([catalog, raw]) => {
      return raw.q.map(([paperIdx, idSuffix, number, order, typeIdx, topicMask, statusIdx]) => {
        const paper = catalog.papers[paperIdx];
        const topics: string[] = [];
        for (let i = 0; i < raw.topics.length; i++) {
          if (topicMask & (1 << i)) topics.push(raw.topics[i]);
        }
        return {
          id: paper.paper_id + idSuffix,
          paper_id: paper.paper_id,
          number,
          order,
          type: raw.types[typeIdx],
          topics,
          answer_status: raw.statuses[statusIdx],
        };
      });
    });
  }
  return metaPromise;
}

/**
 * 按需加载指定年级的全文检索分片，返回 `questionId -> 归一化文本` 的映射。
 */
export async function getSearch(grades: number[]): Promise<Map<string, string>> {
  const unique = [...new Set(grades)].filter(g => Object.hasOwn(__CLIENT_DATA__.search, String(g)));
  const targetGrades = unique.length ? unique : [1, 2, 3];
  const [meta, shards] = await Promise.all([
    getMeta(),
    Promise.all(
      targetGrades.map(g => {
        const key = String(g);
        if (!searchShardCache.has(key)) {
          searchShardCache.set(key, json<RawSearchShard>(__CLIENT_DATA__.search[key]).then(s => s.rows));
        }
        return searchShardCache.get(key)!;
      }),
    ),
  ]);
  const map = new Map<string, string>();
  for (const rows of shards) {
    for (const [metaIdx, normText] of rows) {
      const q = meta[metaIdx];
      if (q) map.set(q.id, normText);
    }
  }
  return map;
}

/**
 * 加载单张试卷的完整题面与答案（带单卷文件哈希参数以便长效缓存）。
 */
export function getPaper(id: string): Promise<Question[]> {
  if (!paperCache.has(id)) {
    const p = getPaperMap().then(map => {
      const h = map.get(id)?.h;
      loadPaperMath(id, h);
      const suffix = h ? `?v=${encodeURIComponent(h)}` : '';
      return json<{ questions: Question[] }>('data/papers/' + encodeURIComponent(id) + '.json' + suffix).then(r => r.questions);
    });
    paperCache.set(id, p);
  }
  return paperCache.get(id)!;
}

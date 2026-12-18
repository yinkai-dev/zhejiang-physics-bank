import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { classifyPaper, normalizeSearch } from '../../src/domain.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');

// Short content hash of one paper's public JSON: its cache-busting version and part of derived file names.
export const paperHash = bytes => sha(bytes).slice(0, 10);

/**
 * 基于公开数据目录构造精简客户端数据（精简目录、无正文元索引、按年级分片的全文检索）。
 */
export function buildClientData(root = 'public') {
  const catalogRaw = JSON.parse(fs.readFileSync(path.join(root, 'data/catalog.json'), 'utf8'));
  const indexRaw = JSON.parse(fs.readFileSync(path.join(root, 'data/questions-index.json'), 'utf8'));

  const paperIdxById = new Map();
  const paperGradeById = new Map();
  const papers = catalogRaw.papers.map((p, i) => {
    const paperFile = path.join(root, 'data/papers', `${p.paper_id}.json`);
    const paperBytes = fs.readFileSync(paperFile);
    const h = paperHash(paperBytes);
    paperIdxById.set(p.paper_id, i);
    paperGradeById.set(p.paper_id, classifyPaper(p).grade);
    return {
      paper_id: p.paper_id,
      collection_id: p.collection_id,
      title: p.title,
      target_year: p.target_year,
      target_session: p.target_session,
      exam_year: p.exam_year,
      exam_month: p.exam_month,
      exam_kind: p.exam_kind,
      official_session: p.official_session,
      original_classification: p.original_classification,
      question_count: p.question_count,
      source_answer_count: p.source_answer_count,
      h,
    };
  });

  const types = ['单选题', '多选题', '实验题', '计算题'];
  const topics = ['力学', '电学', '光学', '热学', '近代物理'];
  const statuses = ['source', 'missing', 'not_ingested'];

  const searchRows = { 1: [], 2: [], 3: [] };
  const qRows = indexRaw.questions.map((q, metaIndex) => {
    assert(q.id.startsWith(q.paper_id + '-'), `题目 ID 前缀不匹配: ${q.id}`);
    const paperIdx = paperIdxById.get(q.paper_id);
    assert(paperIdx !== undefined, `未知试卷 ID: ${q.paper_id}`);
    const idSuffix = q.id.slice(q.paper_id.length);

    let typeIdx = types.indexOf(q.type);
    if (typeIdx < 0) {
      typeIdx = types.length;
      types.push(q.type);
    }

    let topicMask = 0;
    for (const t of q.topics) {
      let ti = topics.indexOf(t);
      if (ti < 0) {
        ti = topics.length;
        topics.push(t);
      }
      topicMask |= 1 << ti;
    }

    let statusIdx = statuses.indexOf(q.answer_status);
    if (statusIdx < 0) {
      statusIdx = statuses.length;
      statuses.push(q.answer_status);
    }

    const grade = paperGradeById.get(q.paper_id);
    searchRows[grade].push([metaIndex, normalizeSearch(q.search_text)]);

    return [paperIdx, idSuffix, q.number, q.order, typeIdx, topicMask, statusIdx];
  });

  const catalogObj = {
    schema_version: 1,
    version: catalogRaw.version,
    snapshot_date: catalogRaw.snapshot_date,
    collections: catalogRaw.collections,
    papers,
  };
  const metaObj = {
    schema_version: 1,
    version: catalogRaw.version,
    types,
    topics,
    statuses,
    q: qRows,
  };

  const files = {};
  const addFile = (prefix, obj) => {
    const content = JSON.stringify(obj);
    const hash = sha(content).slice(0, 12);
    const rel = `client/${prefix}.${hash}.json`;
    files[rel] = content;
    return rel;
  };

  const manifest = {
    catalog: addFile('catalog', catalogObj),
    meta: addFile('meta', metaObj),
    search: {
      '1': addFile('search-g1', { version: catalogRaw.version, rows: searchRows[1] }),
      '2': addFile('search-g2', { version: catalogRaw.version, rows: searchRows[2] }),
      '3': addFile('search-g3', { version: catalogRaw.version, rows: searchRows[3] }),
    },
  };

  return { manifest, files };
}

/**
 * 清空并写入带内容哈希的客户端静态分片数据到 `${root}/client/`。
 */
export function writeClientData(root = 'public') {
  const { manifest, files } = buildClientData(root);
  const clientDir = path.join(root, 'client');
  fs.rmSync(clientDir, { recursive: true, force: true });
  fs.mkdirSync(clientDir, { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(root, rel), content, 'utf8');
  }
  return manifest;
}

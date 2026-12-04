import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { buildClientData, writeClientData } from '../scripts/lib/client-data.mjs';
import { classifyPaper } from '../src/domain.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');

test('buildClientData produces lossless meta, exact grade shards, and consistent hashes', () => {
  const catalogRaw = JSON.parse(fs.readFileSync('public/data/catalog.json', 'utf8'));
  const indexRaw = JSON.parse(fs.readFileSync('public/data/questions-index.json', 'utf8')).questions;
  const { manifest, files } = buildClientData('public');

  // 校验文件名内嵌哈希与内容一致
  for (const [rel, content] of Object.entries(files)) {
    const hash = rel.split('.').at(-2);
    assert.equal(hash, sha(content).slice(0, 12), `hash mismatch in ${rel}`);
  }

  const clientCatalog = JSON.parse(files[manifest.catalog]);
  assert.equal(clientCatalog.papers.length, catalogRaw.papers.length);
  for (const p of clientCatalog.papers) {
    const expectedH = sha(fs.readFileSync(path.join('public/data/papers', `${p.paper_id}.json`))).slice(0, 10);
    assert.equal(p.h, expectedH, `paper hash mismatch for ${p.paper_id}`);
  }

  // 解码 meta 并与 questions-index.json 逐题对比
  const meta = JSON.parse(files[manifest.meta]);
  assert.equal(meta.q.length, indexRaw.length);
  for (let i = 0; i < indexRaw.length; i++) {
    const [paperIdx, idSuffix, number, order, typeIdx, topicMask, statusIdx] = meta.q[i];
    const p = clientCatalog.papers[paperIdx];
    const decodedTopics = meta.topics.filter((_, bit) => (topicMask & (1 << bit)) !== 0);
    const orig = indexRaw[i];
    assert.equal(p.paper_id + idSuffix, orig.id);
    assert.equal(p.paper_id, orig.paper_id);
    assert.equal(number, orig.number);
    assert.equal(order, orig.order);
    assert.equal(meta.types[typeIdx], orig.type);
    assert.deepEqual([...decodedTopics].sort(), [...orig.topics].sort());
    assert.equal(meta.statuses[statusIdx], orig.answer_status);
  }

  // 三个分片刚好覆盖全部题目各一次，且年级归属与 classifyPaper 一致
  const paperMap = new Map(clientCatalog.papers.map(p => [p.paper_id, p]));
  const seenMetaIndexes = new Set();
  for (const grade of [1, 2, 3]) {
    const shard = JSON.parse(files[manifest.search[String(grade)]]);
    for (const [metaIdx, normText] of shard.rows) {
      assert(!seenMetaIndexes.has(metaIdx), `duplicate metaIdx ${metaIdx}`);
      seenMetaIndexes.add(metaIdx);
      assert.equal(typeof normText, 'string');
      const paper = clientCatalog.papers[meta.q[metaIdx][0]];
      assert.equal(classifyPaper(paperMap.get(paper.paper_id)).grade, grade);
    }
  }
  assert.equal(seenMetaIndexes.size, indexRaw.length);
});

test('writeClientData cleans stale files and writes to target directory', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zpb-client-'));
  try {
    fs.mkdirSync(path.join(tmp, 'data/papers'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'client'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'client/stale.json'), '{}');

    const samplePaper = {
      paper_id: 'zj-28-shoukao--demo-2511',
      collection_id: 'zj-28-shoukao',
      title: '物理卷-2511高一联考',
      target_year: 2028,
      target_session: 'first',
      exam_year: 2025,
      exam_month: 11,
      exam_kind: 'practice',
      official_session: null,
      original_classification: '2028 首考',
      question_count: 1,
      source_answer_count: 1,
    };
    const sampleCatalog = {
      schema_version: 1,
      version: 'test-ver',
      snapshot_date: '2026-12-05',
      collections: [{ collection_id: 'zj-28-shoukao', label: '2028 首考', target_year: 2028, target_session: 'first', paper_count: 1, question_count: 1, source_answer_count: 1, explicitly_missing_answer_count: 0, answer_not_ingested_count: 0 }],
      papers: [samplePaper],
    };
    const sampleIndex = {
      schema_version: 1,
      version: 'test-ver',
      questions: [{ id: 'zj-28-shoukao--demo-2511-q01', paper_id: 'zj-28-shoukao--demo-2511', number: '1', order: 1, type: '单选题', topics: ['力学'], answer_status: 'source', search_text: '加速度 g = 10 \\mathrm{m/s^2}' }],
    };
    fs.writeFileSync(path.join(tmp, 'data/catalog.json'), JSON.stringify(sampleCatalog));
    fs.writeFileSync(path.join(tmp, 'data/questions-index.json'), JSON.stringify(sampleIndex));
    fs.writeFileSync(path.join(tmp, 'data/papers/zj-28-shoukao--demo-2511.json'), JSON.stringify({ questions: [] }));

    const manifest = writeClientData(tmp);
    assert(!fs.existsSync(path.join(tmp, 'client/stale.json')));
    assert(fs.existsSync(path.join(tmp, manifest.catalog)));
    assert(fs.existsSync(path.join(tmp, manifest.meta)));
    assert(fs.existsSync(path.join(tmp, manifest.search['1'])));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

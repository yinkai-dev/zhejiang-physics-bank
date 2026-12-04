import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  classifyPaper,
  normalizeSearch,
  parseFilters,
  filterQuestions,
  resolvePaperId,
  addSelection,
  moveSelection,
  selectionIssues,
} from '../src/domain.mjs';

const catalog=JSON.parse(fs.readFileSync('public/data/catalog.json','utf8'));
const index=JSON.parse(fs.readFileSync('public/data/questions-index.json','utf8')).questions;
const papers=new Map(catalog.papers.map(p=>[p.paper_id,p]));
const filter=query=>filterQuestions(index,papers,parseFilters(new URLSearchParams(query)),new URLSearchParams(query).get('q')||'');
// Expected totals come from catalog metadata (a separate aggregation path from the question index
// that the filter walks), so the suite keeps holding when papers are added.
const sumCollections=(pick,keep=()=>true)=>catalog.collections.filter(keep).reduce((s,c)=>s+pick(c),0);
const sumPapers=keep=>catalog.papers.filter(keep).reduce((s,p)=>s+p.question_count,0);
const prepCollections=catalog.collections.filter(c=>c.target_year!==null);
const years=[...new Set(prepCollections.map(c=>c.target_year))].sort();

test('every bank is present and target year stays separate from actual exam year',()=>{
  assert.equal(filter('').length,sumCollections(c=>c.question_count));
  for(const c of catalog.collections)assert.equal(filter('collection='+c.collection_id).length,c.question_count);
  for(const y of years)assert.equal(filter('year='+y).length,sumCollections(c=>c.question_count,c=>c.target_year===y));
  for(const c of prepCollections)assert.equal(filter(`year=${c.target_year}&session=${c.target_session}`).length,sumCollections(x=>x.question_count,x=>x.target_year===c.target_year&&x.target_session===c.target_session));
  const examYears=[...new Set(catalog.papers.map(p=>p.exam_year))].filter(y=>y!==null);
  for(const y of examYears)assert.equal(filter('examYear='+y).length,sumPapers(p=>p.exam_year===y));
  // A preparation target year with no paper actually sat in that year must not match by exam year.
  for(const y of years.filter(y=>!examYears.includes(y)))assert.equal(filter('examYear='+y).length,0);
  const prepared=catalog.papers.find(p=>p.target_year!==null&&p.exam_year!==null&&p.exam_year!==p.target_year);
  if(prepared)assert.equal(filter(`year=${prepared.target_year}&examYear=${prepared.exam_year}`).length,sumPapers(p=>p.target_year===prepared.target_year&&p.exam_year===prepared.exam_year));
  assert.equal(filter('kind=official').length,sumPapers(p=>p.exam_kind==='official'));
  assert.equal(filter('kind=practice').length,sumPapers(p=>p.exam_kind==='practice'));
  for(const p of catalog.papers.filter(p=>p.exam_kind==='official'&&p.official_session&&p.exam_year!==null)){
    assert.equal(filter(`kind=official&examYear=${p.exam_year}&session=${p.official_session}`).length,sumPapers(x=>x.exam_kind==='official'&&x.exam_year===p.exam_year&&x.official_session===p.official_session));
  }
});

test('same dimension union, cross dimension intersection, unique topics',()=>{
  const [first,last]=[years[0],years.at(-1)];
  assert.equal(filter(`year=${first}&year=${last}`).length,sumCollections(c=>c.question_count,c=>[first,last].includes(c.target_year)));
  for(const s of new Set(prepCollections.map(c=>c.target_session)))assert.equal(filter('session='+s).length,sumPapers(p=>(p.target_session||p.official_session)===s));
  const qs=filter('topic=光学&topic=近代物理');assert.equal(qs.length,new Set(qs.map(q=>q.id)).size);
  const year=prepCollections[0].target_year,intersection=filter(`topic=光学&type=实验题&year=${year}`);
  assert(intersection.every(q=>q.topics.includes('光学')&&q.type==='实验题'&&papers.get(q.paper_id).target_year===year));
});

test('answer states and keyword matching use actual data',()=>{
  assert.equal(filter('answer=source').length,sumCollections(c=>c.source_answer_count));
  assert.equal(filter('answer=missing').length,sumCollections(c=>c.explicitly_missing_answer_count));
  assert.equal(filter('answer=not_ingested').length,sumCollections(c=>c.answer_not_ingested_count));
  // Keyword search covers the paper title: every question of a paper is found by a title fragment.
  const paper=catalog.papers.at(-1),fragment=paper.title.slice(-4),hits=filter(`q=${encodeURIComponent(fragment)}&collection=${paper.collection_id}`);
  assert(hits.length>=paper.question_count);
  assert.equal(hits.filter(q=>q.paper_id===paper.paper_id).length,paper.question_count);
  const normFragment=normalizeSearch(fragment);
  assert(hits.every(q=>normalizeSearch(papers.get(q.paper_id).title+' '+q.search_text+' '+q.topics.join(' ')+' '+q.type).includes(normFragment)));
  assert(filter('q=绝不匹配的虚构题库关键词').length===0);
});

test('grade, term and ptype classification covers every catalog paper consistently',()=>{
  let gradeSum=0;
  for(const p of catalog.papers){
    const cls=classifyPaper(p);
    assert([1,2,3].includes(cls.grade),`invalid grade for ${p.paper_id}: ${cls.grade}`);
    if(p.exam_kind==='official'){
      assert.equal(cls.grade,3);
      assert.equal(cls.term,'zhenti');
      assert.equal(cls.ptype,'official');
    }else{
      assert(['up','down'].includes(cls.term));
      assert(['mock','joint','midterm','final','opening'].includes(cls.ptype));
    }
  }
  for(const g of [1,2,3]){
    const expected=sumPapers(p=>classifyPaper(p).grade===g);
    const actual=filter(`grade=${g}`).length;
    assert.equal(actual,expected);
    gradeSum+=actual;
  }
  assert.equal(gradeSum,index.length);
  assert.equal(filter('grade=3&term=zhenti').length,sumPapers(p=>p.exam_kind==='official'));
});

test('classifyPaper handles synthetic grade, summer override and Feb rules',()=>{
  assert.deepEqual(
    classifyPaper({title:'物理卷-2408浙南名校高二',exam_kind:'practice',target_year:2025,exam_year:2024,exam_month:8}),
    {grade:2,term:'down',ptype:'joint'},
  );
  assert.deepEqual(
    classifyPaper({title:'物理卷-2602杭州八县市高一期末',exam_kind:'practice',target_year:2028,exam_year:2026,exam_month:2}),
    {grade:1,term:'up',ptype:'final'},
  );
  assert.deepEqual(
    classifyPaper({title:'物理卷-2602浙南七彩精诚金兰',exam_kind:'practice',target_year:2026,exam_year:2026,exam_month:2}),
    {grade:3,term:'down',ptype:'joint'},
  );
  assert.deepEqual(
    classifyPaper({title:'物理卷-2604杭州二模高二',exam_kind:'practice',target_year:2026,exam_year:2026,exam_month:4}),
    {grade:2,term:'down',ptype:'mock'},
  );
  assert.deepEqual(
    classifyPaper({title:'物理卷-某高一校考',exam_kind:'practice',target_year:2029,exam_year:null,exam_month:null}),
    {grade:1,term:'up',ptype:'joint'},
  );
});

test('normalizeSearch strips latex wrappers/spaces and resolvePaperId picks longest prefix',()=>{
  assert.equal(normalizeSearch('g 取 1 0 \\mathrm { m } / \\mathrm { s } ^ { 2 }'),normalizeSearch('g取10m/s^2'));
  assert.equal(resolvePaperId('zj-27-shoukao--a-q01',['zj-27-shoukao--a','zj-27-shoukao']),'zj-27-shoukao--a');
  assert.equal(resolvePaperId('zj-27-shoukao--a-b-q01',['zj-27-shoukao--a','zj-27-shoukao--a-b']),'zj-27-shoukao--a-b');
  assert.equal(resolvePaperId('unknown-q01',papers.keys()),null);
});

test('cross-paper selection deduplication, ordering and source drift',()=>{let rows=[];const a=index[0],b=index.at(-1);rows=addSelection(rows,a);rows=addSelection(rows,b);rows=addSelection(rows,a);assert.equal(rows.length,2);rows=moveSelection(rows,b.id,-1);assert.equal(rows[0].id,b.id);assert.deepEqual(selectionIssues(rows,index),[]);assert.equal(selectionIssues([{id:a.id,fingerprint:'old'}],index)[0].reason,'changed');assert.equal(selectionIssues([{id:'removed',fingerprint:'old'}],index)[0].reason,'removed');});

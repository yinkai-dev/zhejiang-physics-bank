// Public projection check: field whitelist, cross-file consistency, image set and private-string scan.
// Totals are derived from the catalog itself, so adding papers needs no edit here.
//
//   node scripts/check-public.mjs [public|dist]
//
// JPEGs must match the source SHA in both public and dist. Legacy WebPs derive from the
// verified PNG of the same name in the sibling public/ directory (scripts/lib/web-images.mjs).
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readJson} from './lib/common.mjs';
import {validateReference} from './lib/ai-reference.mjs';
import {isWebp,webpSize,figureSize} from './lib/image-size.mjs';
const root=process.argv[2]||'public';
const published=path.basename(path.resolve(root))==='dist',sourceRoot=published?path.join(path.dirname(root),'public'):root;
const publishedName=src=>published?src.replace(/\.png$/,'.webp'):src;
const figureSizes=new Map();
function checkImage(b){
  if(!figureSizes.has(b.src)){
    const data=fs.readFileSync(`${sourceRoot}/${b.src}`);assert.equal(createHash('sha256').update(data).digest('hex'),b.src.slice(7,-4),'Image hash '+b.src);
    if (b.src.endsWith('.jpg')) {
      if (published) assert(data.equals(fs.readFileSync(path.join(root,b.src))), 'Published JPEG bytes changed '+b.src);
      figureSizes.set(b.src, figureSize(b.src,data));
    } else if(published){const webp=fs.readFileSync(`${root}/${publishedName(b.src)}`);assert(isWebp(webp),'Not a WebP '+publishedName(b.src));figureSizes.set(b.src,webpSize(webp));}
    else figureSizes.set(b.src,figureSize(b.src,data));
  }
  const size=figureSizes.get(b.src);if(size)assert.deepEqual([size.width,size.height],[b.width,b.height],'Published image size '+publishedName(b.src));
}
const read=p=>readJson(`${root}/${p}`);
const catalog=read('data/catalog.json'),index=read('data/questions-index.json');
assert.equal(catalog.schema_version,1);assert.equal(index.schema_version,1);assert.equal(catalog.version,index.version);
assert(catalog.papers.length>0&&index.questions.length>0,'Empty public projection');
assert.equal(new Set(catalog.papers.map(p=>p.paper_id)).size,catalog.papers.length);
assert.equal(new Set(index.questions.map(q=>q.id)).size,index.questions.length);
assert.equal(index.questions.length,catalog.papers.reduce((s,p)=>s+p.question_count,0),'Index size differs from catalog paper totals');
assert.deepEqual(Object.keys(catalog.source_releases).sort(),catalog.collections.map(c=>c.collection_id).sort());
const allowedIndex=['id','paper_id','source_question_id','number','order','type','topics','answer_status','fingerprint','search_text'];
const allowedQuestion=allowedIndex.filter(k=>k!=='search_text').concat(['body','choices','answer','ai_reference']);
const safeKeys=(v,keys)=>assert(Object.keys(v).every(k=>keys.includes(k)), 'Unexpected public field '+Object.keys(v).filter(k=>!keys.includes(k)));
const counts={source:0,missing:0,not_ingested:0},images=new Set(),ids=new Set();
const perCollection=Object.fromEntries(catalog.collections.map(c=>[c.collection_id,{papers:0,questions:0,source:0,missing:0,not_ingested:0}]));
function walk(blocks) {assert(Array.isArray(blocks));for(const b of blocks){
  if(['text','math','score'].includes(b.type)){safeKeys(b,['type','value']);assert.equal(typeof b.value,'string');}
  else if(b.type==='figure'){safeKeys(b,['type','src','width','height','width_mm','row_group']);assert(/^images\/[a-f0-9]{64}\.(?:png|jpg)$/.test(b.src));if(b.row_group)assert(/^[a-zA-Z0-9._-]+$/.test(b.row_group));checkImage(b);images.add(b.src);}
  else if(b.type==='table'){safeKeys(b,['type','rows']);b.rows.forEach(r=>r.forEach(walk));}
  else throw Error('Unsupported public block '+b.type);
}}
for(const p of catalog.papers){const d=read(`data/papers/${p.paper_id}.json`);assert.equal(d.paper_id,p.paper_id);assert.equal(d.questions.length,p.question_count);const expected=index.questions.filter(q=>q.paper_id===p.paper_id);assert.deepEqual(d.questions.map(q=>q.id).sort(),expected.map(q=>q.id).sort());const c=perCollection[p.collection_id];assert(c,'Paper outside public collections '+p.paper_id);c.papers++;let source=0;for(const q of d.questions){safeKeys(q,allowedQuestion);const s=expected.find(s=>s.id===q.id);safeKeys(s,allowedIndex);for(const k of allowedIndex.filter(k=>k!=='search_text'))assert.deepEqual(q[k],s[k]);assert(!ids.has(q.id));ids.add(q.id);safeKeys(q.answer,['status','key','body']);assert.equal(q.answer.status,q.answer_status);counts[q.answer_status]++;c.questions++;c[q.answer_status]++;if(q.answer_status==='source')source++;walk(q.body);q.choices.forEach(walk);walk(q.answer.body);assert(q.answer.status==='source'||(!q.answer.key&&!q.answer.body.length));}assert.equal(source,p.source_answer_count,'Paper answer count '+p.paper_id);}
for(const c of catalog.collections){const a=perCollection[c.collection_id];assert.deepEqual([a.papers,a.questions,a.source,a.missing,a.not_ingested],[c.paper_count,c.question_count,c.source_answer_count,c.explicitly_missing_answer_count,c.answer_not_ingested_count],'Collection totals '+c.collection_id);}
for (const p of catalog.papers) {
  for (const q of read(`data/papers/${p.paper_id}.json`).questions) {
    if (q.ai_reference) {
      validateReference(q.ai_reference, q);
      walk(q.ai_reference.body);
    }
  }
}
const imageFiles=fs.readdirSync(`${root}/images`);
if(published)assert(!imageFiles.some(f=>f.endsWith('.png')),'PNG left in dist/images');
assert.deepEqual(imageFiles.map(f=>'images/'+f).sort(),[...images].map(publishedName).sort());
assert.deepEqual(fs.readdirSync(`${root}/data`).sort(),['catalog.json','papers','questions-index.json']);
assert.deepEqual(fs.readdirSync(`${root}/data/papers`).sort(),catalog.papers.map(p=>p.paper_id+'.json').sort());
function files(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(dir+'/'+e.name):[dir+'/'+e.name]);}
const all=files(root);for(const file of all){assert(!/\.pdf$|\.jsonl$|SHA256SUMS|release\.json|\.pem$|\.key$/i.test(file), 'Private/source file '+file);if(/\.(json|html|js|txt)$/.test(file)){const s=fs.readFileSync(file,'utf8');assert(!/[A-Z]:\\(?:Users|yinkai_self)|[A-Z]:\/(?:Users|yinkai_self)|BEGIN (?:RSA |OPENSSH )?PRIVATE KEY|gh[pousr]_[A-Za-z0-9]{30}|github_pat_[A-Za-z0-9_]{30}/.test(s),'Private string '+file);}}
const bytes=all.reduce((s,p)=>s+fs.statSync(p).size,0);
// GitHub Pages caps a published site at 1 GB, so only dist/ has a hard bound. public/ is the git source
// (original package assets) and is never published as-is; past 2 GB it only warns that the images should leave git.
if(published){assert(bytes<1e9,`Published site is ${bytes} bytes, over the 1 GB Pages limit`);if(bytes>8e8)console.error(`warning: published site is ${(bytes/1e6).toFixed(0)} MB, close to the 1 GB Pages limit`);}
else if(bytes>2e9)console.error(`warning: public/ is ${(bytes/1e6).toFixed(0)} MB; consider moving the source images out of git`);
console.log(JSON.stringify({root,version:catalog.version,papers:catalog.papers.length,questions:ids.size,answers:counts,images:images.size,files:all.length,bytes},null,2));

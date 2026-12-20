import { resolve } from 'node:path';
import { cpSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { defineConfig, type Logger } from 'vite';
import { writeClientData, type ClientDataManifest } from './scripts/lib/client-data.mjs';
import { convertDistImages } from './scripts/lib/web-images.mjs';
import { writeMathData } from './scripts/lib/math-prerender.mjs';

const BASE = '/zhejiang-physics-bank/';
const PAGES = ['index', 'paper', 'question', 'worksheet', 'about'];
let clientManifest: ClientDataManifest;
let outDir = 'dist';
let logger: Logger;

export default defineConfig({
  base: BASE,
  plugins: [{
    // 构建和开发启动前生成客户端精简目录、检索分片和预渲染公式，注入带内容哈希的路径清单。
    name: 'client-data',
    async config() {
      clientManifest = writeClientData('public');
      const started = Date.now();
      const math = await writeMathData('public', { cacheDir: '.cache/math-svg' });
      const s = math.stats;
      console.log(`math-prerender: ${s.papers} 卷 ${s.formulas} 个公式，新渲染 ${s.rendered}，未预渲染 ${s.fallback}，字形 ${s.glyphs}，${Math.round((Date.now() - started) / 1000)} 秒`);
      return { define: { __CLIENT_DATA__: JSON.stringify({ ...clientManifest, math: math.manifest }) } };
    },
    transformIndexHtml(html) {
      const preload = `<link rel="preload" href="${BASE}${clientManifest.catalog}" as="fetch" crossorigin="anonymous">`;
      return html.replace('</head>', `${preload}</head>`);
    }
  },{
    // Page descriptions quote the bank size; derive it from the published catalog.
    name: 'bank-summary',
    transformIndexHtml(html) {
      const catalog=JSON.parse(readFileSync('public/data/catalog.json','utf8'));
      const questions=catalog.papers.reduce((s:number,p:{question_count:number})=>s+p.question_count,0);
      return html.replaceAll('__BANK_SUMMARY__',`${catalog.papers.length}卷${questions}题`);
    }
  },{
    name: 'local-mathjax',
    configureServer(server) {
      server.middlewares.use('/zhejiang-physics-bank/vendor/mathjax', (req,res,next)=>{
        const relative=(req.url||'').split('?')[0].replace(/^\//,'');
        if(!/^[a-zA-Z0-9_./-]+\.js$/.test(relative)||relative.split('/').includes('..'))return next();
        const file=resolve('node_modules/mathjax/es5',relative);
        if(!existsSync(file))return next();res.setHeader('Content-Type','text/javascript');res.end(readFileSync(file));
      });
    },
    closeBundle() {
      mkdirSync('dist/vendor/mathjax', {recursive:true});
      // All extensions stay local; only SVG output is used, so no webfont fetches.
      cpSync('node_modules/mathjax/es5', 'dist/vendor/mathjax', {recursive:true});
      cpSync('node_modules/mathjax/LICENSE', 'dist/vendor/mathjax/LICENSE');
    }
  },{
    // 已入库 JPEG 直接发布。只为旧版 PNG 题库生成兼容副本。
    // public/ 在 renderStart 时已复制进 dist，所以这里能拿到全部题图。
    name: 'web-images',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
      logger = config.logger;
    },
    async closeBundle(error?: Error) {
      if (error) return;
      const started = Date.now();
      const s = await convertDistImages(outDir, { cacheDir: '.cache/web-images' });
      const mb = (n: number) => (n / 1e6).toFixed(1);
      const ratio = s.png_bytes ? ((100 * s.webp_bytes) / s.png_bytes).toFixed(1) : '0';
      logger.info(`web-images: ${s.images} 张题图，JPEG 原样发布 ${mb(s.jpeg_bytes ?? 0)} MB，旧 PNG ${mb(s.png_bytes)} MB → ${mb(s.webp_bytes)} MB（${ratio}%），新编码 ${s.encoded}，缓存命中 ${s.cached}，${Math.round((Date.now() - started) / 1000)} 秒`);
    }
  }],
  build: {rollupOptions:{input:Object.fromEntries(PAGES.map(n=>[n,resolve(process.cwd(),n+'.html')]))}},
  // 依赖扫描只看站点页面；否则开发服务器会扫遍积累库里的几百个 HTML，期间请求一直挂起。
  optimizeDeps: {entries: PAGES.map(n=>n+'.html')},
  // 开发服务器不监听与站点源码无关的大目录（本机来源、积累库、构建产物和缓存，合计十几万个文件）。
  server: {watch: {ignored: ['**/.local/**', '**/.cache/**', '**/dist/**', '**/未发布积累库/**', '**/高一未发布积累库/**']}}
});

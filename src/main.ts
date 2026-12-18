/* 页面约束：主内容为试卷与原题，次级为来源和分类，辅助为统计和状态。
   首页主操作为搜索与按年级浏览；练习页主操作为打印。先以留白、字重和边线建立层级。
   原生 TypeScript，无组件库和 Tailwind；浅色阅读界面。间距 4/8/12/16/24/32/48/64，
   字号 12/14/16/18/20/24/30/36/48；配色来自 design/design-tokens.json。 */
import './style.css';
import { getCatalog, getMeta, getPaper, getSearch, url } from './data';
import { paperMathPath } from './math';
import {
  el,
  link,
  button,
  dateLabel,
  statusLabel,
  content,
  answerContent,
  aiReferenceContent,
  extractPreviewText,
  typeset,
  typesetWhenVisible,
  clearMath,
} from './render';
import {
  GRADE_LABELS,
  TERM_LABELS,
  PTYPE_LABELS,
  PTYPE_ORDER,
  classifyPaper,
  filterKeys,
  parseFilters,
  normalizeSearch,
  paperMatches,
  questionMatches,
  resolvePaperId,
  addSelection,
  moveSelection,
  selectionIssues,
} from './domain.mjs';
import type { Catalog, Paper, Question, Summary, Selection } from './types';
import { pdfControls } from './pdf';

const app = document.querySelector<HTMLElement>('#app')!;
const page = location.pathname.split('/').pop() || 'index.html';
const params = new URLSearchParams(location.search);
const storageKey = 'zhejiang-physics-worksheet-v1';
let selected: Selection[] = [];
let storageWarning = '';
try {
  const saved = JSON.parse(localStorage.getItem(storageKey) || '[]');
  if (!Array.isArray(saved) || saved.some(r => typeof r?.id !== 'string' || typeof r?.fingerprint !== 'string')) throw Error();
  selected = [...new Map(saved.map((r: Selection) => [r.id, { id: r.id, fingerprint: r.fingerprint }])).values()] as Selection[];
} catch {
  storageWarning = '练习清单读取失败；本次可继续选题，请检查浏览器的本地存储设置。';
}

function toast(message: string) {
  const n = document.querySelector<HTMLElement>('#toast')!;
  n.textContent = message;
  n.hidden = false;
  window.setTimeout(() => (n.hidden = true), 4000);
}

function save() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(selected));
  } catch {
    toast('当前浏览器无法保存清单；关闭页面后可能丢失。');
  }
  document.querySelectorAll('[data-selection-count]').forEach(n => (n.textContent = String(selected.length)));
  document.querySelectorAll<HTMLButtonElement>('[data-select]').forEach(b => {
    const exists = selected.some(s => s.id === b.dataset.select);
    b.textContent = exists ? '已加入练习 ✓' : '加入练习 ＋';
    b.setAttribute('aria-pressed', String(exists));
  });
}

function selectButton(q: Question) {
  const b = button(
    '加入练习 ＋',
    () => {
      selected = addSelection(selected, q);
      save();
    },
    'button small-button',
  );
  b.dataset.select = q.id;
  b.setAttribute('aria-label', `第 ${q.number} 题：加入练习`);
  return b;
}

/**
 * 题目视图仅持有轻量的 Summary（无 fingerprint），点击加入练习时按需取回完整题目再写入清单。
 */
function lazySelectButton(q: Summary) {
  const b = button(
    '加入练习 ＋',
    async () => {
      if (selected.some(s => s.id === q.id)) return;
      b.disabled = true;
      try {
        const qs = await getPaper(q.paper_id);
        const full = qs.find(item => item.id === q.id);
        if (!full) throw Error('未找到该题内容');
        selected = addSelection(selected, full);
        save();
      } catch (e) {
        toast((e as Error).message || '加入练习失败，请重试');
      } finally {
        b.disabled = false;
      }
    },
    'button small-button',
  );
  b.dataset.select = q.id;
  b.setAttribute('aria-label', `第 ${q.number} 题：加入练习`);
  return b;
}

function shell() {
  const header = el('header', 'site-header no-print'),
    inner = el('div', 'header-inner');
  const brand = link('', 'index.html', 'brand');
  brand.append(el('span', 'brand-mark', 'φ'), el('span', '', 'yinkai 的浙江高考物理题库'));
  const nav = el('nav', 'main-nav');
  nav.setAttribute('aria-label', '主导航');
  const bankLink = link('浏览题库', 'index.html', page === 'index.html' ? 'active' : '');
  const worksheetLink = link('我的练习 ', 'worksheet.html', page === 'worksheet.html' ? 'active' : '');
  const count = el('span', 'nav-count', String(selected.length));
  count.dataset.selectionCount = '';
  worksheetLink.append(count);
  nav.append(bankLink, worksheetLink, link('关于题库', 'about.html', page === 'about.html' ? 'active' : ''));
  inner.append(brand, nav);
  header.append(inner);
  const main = el('main', 'page');
  main.id = 'main';
  const footer = el('footer', 'site-footer no-print');
  footer.append(el('p', '', '为浙江物理选考备考整理 · 保留原题与来源'), link('数据说明与反馈', 'about.html'));
  const toastNode = el('div', 'toast no-print');
  toastNode.id = 'toast';
  toastNode.hidden = true;
  toastNode.setAttribute('role', 'status');
  const skip = el('a', 'skip-link no-print', '跳到正文');
  skip.href = '#main';
  app.append(skip, header, main, footer, toastNode);
  return main;
}
const main = shell();

function crumb(items: { text: string; href?: string }[]) {
  const n = el('nav', 'breadcrumbs no-print');
  n.setAttribute('aria-label', '当前位置');
  items.forEach((x, i) => {
    if (i) n.append(el('span', '', '/'));
    n.append(x.href ? link(x.text, x.href) : el('span', '', x.text));
  });
  return n;
}
function alertBox(message: string, cls = 'notice') {
  const n = el('div', cls, message);
  n.setAttribute('role', 'status');
  return n;
}
function heading(kicker: string, title: string, description?: string) {
  const h = el('div', 'page-heading');
  h.append(el('p', 'eyebrow', kicker), el('h1', '', title));
  if (description) h.append(el('p', 'intro', description));
  return h;
}

function loadingSkeleton(label = '正在加载题库…') {
  const wrap = el('div', 'loading-skeleton');
  wrap.setAttribute('role', 'status');
  wrap.append(el('p', 'muted small', label));
  for (let i = 0; i < 3; i++) {
    const card = el('div', 'skeleton skeleton-card');
    card.append(el('div', 'skeleton-line short'), el('div', 'skeleton-line long'), el('div', 'skeleton-line mid'));
    wrap.append(card);
  }
  return wrap;
}

function paperClassLabel(p: Paper) {
  if (p.exam_kind === 'official') {
    const s = p.official_session === 'first' ? '首考' : p.official_session === 'second' ? '二考' : '';
    return p.exam_year ? `${p.exam_year} ${s}真题` : '历年真题';
  }
  return `${p.original_classification}备考`;
}

function termDisplayLabel(grade: 1 | 2 | 3, term: 'up' | 'down' | 'zhenti') {
  if (term === 'zhenti') return TERM_LABELS.zhenti;
  if (grade === 3) return term === 'up' ? '高三上 · 首考备考' : '高三下 · 二考备考';
  return TERM_LABELS[term];
}

function paperGradeLabel(p: Paper) {
  if (p.exam_kind === 'official') return paperClassLabel(p);
  const cls = classifyPaper(p);
  return `${GRADE_LABELS[cls.grade]}${cls.term === 'up' ? '上' : '下'} · ${PTYPE_LABELS[cls.ptype]}`;
}

function officialSessionLabel(p: Paper) {
  const s = p.official_session === 'first' ? '首考' : p.official_session === 'second' ? '二考' : '统考';
  return `${p.exam_year ?? ''} ${s}${p.exam_month ? `（${p.exam_month}月）` : ''}`.trim();
}

function paperMeta(p: Paper) {
  const m = el('div', 'metadata');
  m.append(
    el('span', 'badge', paperGradeLabel(p)),
    el('span', '', dateLabel(p)),
    el('span', '', p.exam_kind === 'official' ? '正式真题' : `届别：${p.original_classification}`),
  );
  return m;
}

function questionCard(q: Question, p: Paper, options: { answer?: boolean; number?: number } = {}) {
  const card = el('article', 'question-card');
  card.dataset.questionId = q.id;
  const top = el('div', 'question-top'),
    label = el('div', 'question-label');
  label.append(
    el('span', 'question-number', options.number === undefined ? `第 ${q.number} 题` : `${options.number}.`),
    el('span', 'question-type', q.type),
    el('span', 'muted small', q.topics.join(' · ')),
  );
  const actions = el('div', 'question-actions no-print');
  actions.append(link('单题链接', `question.html?id=${encodeURIComponent(q.id)}`), selectButton(q));
  top.append(label, actions);
  const source = el('p', 'question-source', `${p.title} · 原第 ${q.number} 题 · ${paperGradeLabel(p)} · 实际 ${dateLabel(p)}`);
  card.append(top, source, content(q));
  if (options.answer !== false) {
    const d = el('details', 'answer-details');
    const summary = el(
      'summary',
      '',
      q.answer.status === 'source' ? (q.answer.body.length ? '查看答案与详解' : '查看原卷答案') : statusLabel[q.answer.status],
    );
    d.append(summary, answerContent(q));
    d.addEventListener('toggle', () => {
      if (d.open) typeset(d).catch(e => toast((e as Error).message));
    });
    card.append(d);
  }
  if (options.answer !== false && q.ai_reference) {
    const details = el('details', 'answer-details');
    details.append(el('summary', '', '查看 AI 参考答案'), aiReferenceContent(q.ai_reference));
    details.addEventListener('toggle', () => {
      if (details.open) typeset(details).catch(e => toast((e as Error).message));
    });
    card.append(details);
  }
  return card;
}

async function indexPage(catalog: Catalog, papers: Map<string, Paper>) {
  main.append(
    heading(
      'ZHEJIANG · PHYSICS',
      '从一道原题，开始今天的练习。',
      '按高一、高二、高三与学期类型找试卷，或按主题选原题。已有答案与详解随题查看，选好的题目可生成 PDF。',
    ),
  );

  // 搜索框放在标题下方，手机与桌面都可直达关键词检索。
  const search = el('form', 'search-form hero-search');
  search.setAttribute('role', 'search');
  const input = el('input');
  input.type = 'search';
  input.name = 'q';
  input.placeholder = '搜索试卷、地区、学校或题目关键词（如 杭州二模、动能定理）';
  input.setAttribute('aria-label', '搜索试卷或题目');
  input.value = params.get('q') || '';
  const submit = el('button', 'button primary', '搜索');
  submit.type = 'submit';
  search.append(input, submit);
  main.append(search);

  // 统计各年级卷数与题数（直接由 catalog 派生）。
  const gradeStats = new Map<1 | 2 | 3, { papers: number; questions: number }>([
    [1, { papers: 0, questions: 0 }],
    [2, { papers: 0, questions: 0 }],
    [3, { papers: 0, questions: 0 }],
  ]);
  for (const p of catalog.papers) {
    const cls = classifyPaper(p);
    const stat = gradeStats.get(cls.grade)!;
    stat.papers++;
    stat.questions += p.question_count;
  }
  const totalQuestions = catalog.papers.reduce((s, p) => s + p.question_count, 0);

  const gradeNav = el('nav', 'grade-tabs');
  gradeNav.setAttribute('aria-label', '按年级浏览');
  const gradeButtons = new Map<string, HTMLButtonElement>();
  const gradeItems: { value: string; title: string; count: string }[] = [
    { value: '', title: '全部年级', count: `${catalog.papers.length} 卷 · ${totalQuestions} 题` },
    ...([1, 2, 3] as const).map(g => {
      const st = gradeStats.get(g)!;
      return { value: String(g), title: GRADE_LABELS[g], count: `${st.papers} 卷 · ${st.questions} 题` };
    }),
  ];
  for (const item of gradeItems) {
    const b = el('button', 'grade-tab');
    b.type = 'button';
    b.append(el('strong', 'grade-tab-title', item.title), el('span', 'grade-tab-meta', item.count));
    b.addEventListener('click', () => {
      if (item.value) params.set('grade', item.value);
      else params.delete('grade');
      params.delete('term');
      params.delete('ptype');
      params.delete('page');
      updateURL();
      renderResults();
    });
    gradeButtons.set(item.value, b);
    gradeNav.append(b);
  }
  main.append(gradeNav);

  const termBar = el('div', 'subfilter-strip');
  termBar.setAttribute('aria-label', '按学期筛选');
  const ptypeBar = el('div', 'subfilter-strip');
  ptypeBar.setAttribute('aria-label', '按试卷类型筛选');
  main.append(termBar, ptypeBar);

  // 历年选考真题卡片区，在全部年级或高三（全部/真题）下展示。
  const officialSection = el('div', 'official-section');
  const officialCollections = catalog.collections.filter(c => c.target_year === null);
  officialCollections.forEach(c => {
    const box = el('section', 'official-bank-card'),
      head = el('div', 'official-bank-head');
    const titleWrap = el('div');
    titleWrap.append(el('p', 'eyebrow', 'OFFICIAL EXAMS · 历年真题题库'), el('strong', 'collection-year', c.label));
    const rightWrap = el('div', 'official-bank-meta');
    rightWrap.append(
      el('span', 'muted small', `${c.paper_count} 卷 · ${c.question_count} 题`),
      link('筛选全部真题 →', `index.html?grade=3&term=zhenti`, 'button small-button'),
    );
    head.append(titleWrap, rightWrap);
    box.append(head);
    const examPapers = catalog.papers
      .filter(p => p.collection_id === c.collection_id)
      .sort((a, b) => (b.exam_year || 0) * 100 + (b.exam_month || 0) - ((a.exam_year || 0) * 100 + (a.exam_month || 0)));
    if (examPapers.length) {
      const pills = el('div', 'official-session-pills');
      examPapers.forEach(p => pills.append(link(officialSessionLabel(p), `paper.html?id=${encodeURIComponent(p.paper_id)}`, 'session-pill')));
      box.append(pills);
    }
    officialSection.append(box);
  });
  main.append(officialSection);

  const sourceAnswers = catalog.collections.reduce((s, c) => s + c.source_answer_count, 0);
  const officialPapers = catalog.papers.filter(p => p.exam_kind === 'official').length;
  const info = el(
    'p',
    'catalog-note',
    `已收录 ${catalog.papers.length} 卷 · ${totalQuestions} 道原题 · ${sourceAnswers} 题有来源答案。${officialPapers ? `其中正式真题 ${officialPapers} 卷，其余为联考、模拟、期中期末等备考卷。` : ''}`,
  );
  main.append(info);

  const layout = el('div', 'catalog-layout'),
    filterPanel = el('details', 'filters no-print');
  filterPanel.open = matchMedia('(min-width: 760px)').matches;
  const filterSummary = el('summary', 'filter-heading', '筛选题库');
  filterPanel.append(filterSummary);
  const form = el('form', 'filter-form');
  form.setAttribute('aria-label', '题库筛选');

  const advancedKeys = ['year', 'session', 'collection', 'kind', 'examYear', 'month'];
  const groups: { key: string; label: string; options: [string, string][]; advanced?: boolean }[] = [
    { key: 'topic', label: '主题', options: ['力学', '电学', '光学', '热学', '近代物理'].map(t => [t, t]) },
    { key: 'type', label: '题型', options: ['单选题', '多选题', '实验题', '计算题'].map(t => [t, t]) },
    {
      key: 'answer',
      label: '答案状态',
      options: [
        ['source', '已有原卷答案'],
        ['missing', '原卷答案缺失'],
        ['not_ingested', '答案尚未入库'],
      ],
    },
    {
      key: 'year',
      label: '备考年份',
      options: [...new Set(catalog.papers.map(p => p.target_year).filter((y): y is number => y !== null))]
        .sort((a, b) => b - a)
        .map(y => [String(y), String(y)]),
      advanced: true,
    },
    {
      key: 'session',
      label: '阶段／场次',
      options: [
        ['first', '首考'],
        ['second', '二考'],
      ],
      advanced: true,
    },
    ...(officialCollections.length
      ? [{ key: 'collection', label: '题库集合', options: catalog.collections.map(c => [c.collection_id, c.label] as [string, string]), advanced: true }]
      : []),
    {
      key: 'kind',
      label: '试卷性质',
      options: [
        ['official', '正式真题'],
        ['practice', '备考卷'],
      ],
      advanced: true,
    },
    {
      key: 'examYear',
      label: '实际考试年份',
      options: [...new Set(catalog.papers.map(p => p.exam_year))]
        .sort((a, b) => (b || 0) - (a || 0))
        .map(y => [y === null ? 'unknown' : String(y), y === null ? '未知' : String(y)]),
      advanced: true,
    },
    {
      key: 'month',
      label: '实际考试月份',
      options: [...new Set(catalog.papers.map(p => p.exam_month))]
        .sort((a, b) => (a || 0) - (b || 0))
        .map(m => [m === null ? 'unknown' : String(m), m === null ? '未知' : `${m} 月`]),
      advanced: true,
    },
  ];

  const advanced = el('details', 'advanced-filters');
  advanced.open = advancedKeys.some(k => params.has(k));
  advanced.append(el('summary', '', '更多筛选（届别 / 年月 / 集合）'));
  for (const g of groups) {
    const field = el('fieldset', 'filter-group');
    field.append(el('legend', '', g.label));
    const opts = g.options.slice();
    const cur = parseFilters(params)[g.key];
    for (const v of cur) if (!opts.some(o => o[0] === v)) opts.push([v, v]);
    opts.forEach(([value, label]) => {
      const l = el('label', 'check-label'),
        cb = el('input');
      cb.type = 'checkbox';
      cb.name = g.key;
      cb.value = value;
      cb.checked = cur.includes(value);
      l.append(cb, el('span', '', label));
      field.append(l);
    });
    (g.advanced ? advanced : form).append(field);
  }

  const reset = button(
    '清除全部筛选',
    () => {
      for (const key of filterKeys) params.delete(key);
      params.delete('q');
      params.delete('page');
      input.value = '';
      form.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach(cb => (cb.checked = false));
      updateURL();
      renderResults();
    },
    'text-button',
  );
  form.append(advanced, reset);
  filterPanel.append(form);

  const result = el('section', 'results');
  result.setAttribute('aria-label', '筛选结果');
  const toolbar = el('div', 'results-toolbar'),
    count = el('div'),
    controls = el('div', 'results-controls');
  const view = el('select');
  view.setAttribute('aria-label', '结果视图');
  [
    ['papers', '按试卷'],
    ['questions', '按题目'],
  ].forEach(([v, t]) => {
    const o = el('option', '', t);
    o.value = v;
    view.append(o);
  });
  view.value = params.get('view') === 'questions' ? 'questions' : 'papers';

  const sort = el('select');
  sort.setAttribute('aria-label', '排序');
  [
    ['recent', '实际考试时间 ↓'],
    ['oldest', '实际考试时间 ↑'],
    ['title', '试卷名称'],
  ].forEach(([v, t]) => {
    const o = el('option', '', t);
    o.value = v;
    sort.append(o);
  });
  sort.value = ['recent', 'oldest', 'title'].includes(params.get('sort') || '') ? params.get('sort')! : 'recent';
  controls.append(view, sort);
  toolbar.append(count, controls);

  const chips = el('div', 'filter-chips'),
    list = el('div', 'result-list'),
    pagination = el('nav', 'pagination');
  pagination.setAttribute('aria-label', '结果分页');
  result.append(toolbar, chips, list, pagination);
  layout.append(filterPanel, result);
  main.append(layout);

  function updateURL() {
    history.pushState(null, '', url('index.html') + (params.size ? '?' + params.toString() : ''));
  }

  function renderGradeAndSubNav(filters: Record<string, string[]>) {
    const activeGrade = filters.grade.length === 1 ? filters.grade[0] : '';
    const activeTerm = filters.term.length === 1 ? filters.term[0] : '';
    const activePtype = filters.ptype.length === 1 ? filters.ptype[0] : '';

    for (const [val, btn] of gradeButtons) {
      const pressed = filters.grade.length === 0 ? val === '' : filters.grade.length === 1 && filters.grade[0] === val;
      btn.classList.toggle('active', pressed);
      btn.setAttribute('aria-pressed', String(pressed));
    }

    // 选定单一学年后才展示学期 chips。
    termBar.replaceChildren();
    if (activeGrade === '1' || activeGrade === '2' || activeGrade === '3') {
      const gNum = Number(activeGrade) as 1 | 2 | 3;
      const termCounts = new Map<'up' | 'down' | 'zhenti', number>();
      let gradeTotal = 0;
      for (const p of catalog.papers) {
        const cls = classifyPaper(p);
        if (cls.grade === gNum) {
          gradeTotal++;
          termCounts.set(cls.term, (termCounts.get(cls.term) || 0) + 1);
        }
      }
      const makeTermPill = (val: string, label: string) => {
        const isCurrent = val === '' ? !filters.term.length : activeTerm === val;
        const b = button(label, () => {
          if (val) params.set('term', val);
          else params.delete('term');
          params.delete('ptype');
          params.delete('page');
          updateURL();
          renderResults();
        }, 'pill-chip' + (isCurrent ? ' active' : ''));
        b.setAttribute('aria-pressed', String(isCurrent));
        return b;
      };
      termBar.append(makeTermPill('', `全部（${gradeTotal}）`));
      const termOrder: ('up' | 'down' | 'zhenti')[] = gNum === 3 ? ['zhenti', 'up', 'down'] : ['up', 'down'];
      for (const t of termOrder) {
        const c = termCounts.get(t);
        if (c) termBar.append(makeTermPill(t, `${termDisplayLabel(gNum, t)}（${c}）`));
      }
      termBar.hidden = false;
    } else {
      termBar.hidden = true;
    }

    // 根据当前年级与学期范围计算实际存在的试卷类型 chips。
    ptypeBar.replaceChildren();
    const ptypeCounts = new Map<string, number>();
    let scopeTotal = 0;
    for (const p of catalog.papers) {
      const cls = classifyPaper(p);
      if (filters.grade.length && !filters.grade.includes(String(cls.grade))) continue;
      if (filters.term.length && !filters.term.includes(cls.term)) continue;
      scopeTotal++;
      ptypeCounts.set(cls.ptype, (ptypeCounts.get(cls.ptype) || 0) + 1);
    }
    const makePtypePill = (val: string, label: string) => {
      const isCurrent = val === '' ? !filters.ptype.length : activePtype === val;
      const b = button(label, () => {
        if (val) params.set('ptype', val);
        else params.delete('ptype');
        params.delete('page');
        updateURL();
        renderResults();
      }, 'pill-chip' + (isCurrent ? ' active' : ''));
      b.setAttribute('aria-pressed', String(isCurrent));
      return b;
    };
    if (scopeTotal > 0) {
      ptypeBar.append(makePtypePill('', `全部类型（${scopeTotal}）`));
      for (const pt of PTYPE_ORDER) {
        const c = ptypeCounts.get(pt);
        if (c) ptypeBar.append(makePtypePill(pt, `${PTYPE_LABELS[pt]}（${c}）`));
      }
      ptypeBar.hidden = false;
    } else {
      ptypeBar.hidden = true;
    }

    // 历年真题快速入口仅在未选年级，或高三且未排除真题时展示。
    const showOfficial =
      !filters.grade.length ||
      (filters.grade.includes('3') && (!filters.term.length || filters.term.includes('zhenti')));
    officialSection.hidden = !showOfficial;
  }

  function renderChips(filters: Record<string, string[]>) {
    chips.replaceChildren();
    const labelMap: Record<string, { name: string; format: (v: string) => string }> = {
      grade: { name: '年级', format: v => GRADE_LABELS[Number(v) as 1 | 2 | 3] || v },
      term: {
        name: '学期',
        format: v =>
          filters.grade.length === 1 && filters.grade[0] === '3'
            ? termDisplayLabel(3, v as 'up' | 'down' | 'zhenti')
            : TERM_LABELS[v as 'up' | 'down' | 'zhenti'] || v,
      },
      ptype: { name: '类型', format: v => PTYPE_LABELS[v as keyof typeof PTYPE_LABELS] || v },
    };
    for (const k of ['grade', 'term', 'ptype']) {
      for (const v of filters[k]) {
        const meta = labelMap[k];
        chips.append(
          button(
            `${meta.name}：${meta.format(v)} ×`,
            () => {
              const next = filters[k].filter(x => x !== v);
              params.delete(k);
              next.forEach(x => params.append(k, x));
              if (k === 'grade' && !next.length) {
                params.delete('term');
                params.delete('ptype');
              }
              params.delete('page');
              updateURL();
              renderResults();
            },
            'chip',
          ),
        );
      }
    }
    for (const g of groups) {
      for (const v of filters[g.key]) {
        const label = g.options.find(o => o[0] === v)?.[1] || v;
        chips.append(
          button(
            `${g.label}：${label} ×`,
            () => {
              const next = filters[g.key].filter(x => x !== v);
              params.delete(g.key);
              next.forEach(x => params.append(g.key, x));
              params.delete('page');
              form.querySelectorAll<HTMLInputElement>(`input[name="${g.key}"]`).forEach(i => (i.checked = next.includes(i.value)));
              updateURL();
              renderResults();
            },
            'chip',
          ),
        );
      }
    }
    if (params.get('q')) {
      chips.append(
        button(
          `关键词：${params.get('q')} ×`,
          () => {
            params.delete('q');
            params.delete('page');
            input.value = '';
            updateURL();
            renderResults();
          },
          'chip',
        ),
      );
    }
  }

  function syncFormCheckboxes(filters: Record<string, string[]>) {
    for (const g of groups) {
      form.querySelectorAll<HTMLInputElement>(`input[name="${g.key}"]`).forEach(cb => {
        cb.checked = filters[g.key].includes(cb.value);
      });
    }
  }

  let renderGen = 0;

  async function renderResults() {
    const run = ++renderGen;
    const filters = parseFilters(params);
    const queryText = (params.get('q') || '').trim();
    renderGradeAndSubNav(filters);
    syncFormCheckboxes(filters);
    renderChips(filters);

    const compare = (a: Paper, b: Paper) =>
      sort.value === 'title'
        ? a.title.localeCompare(b.title, 'zh-CN')
        : ((a.exam_year || 0) * 100 + (a.exam_month || 0) - (b.exam_year || 0) * 100 - (b.exam_month || 0)) *
            (sort.value === 'oldest' ? 1 : -1) ||
          (b.target_year || 0) - (a.target_year || 0) ||
          a.title.localeCompare(b.title, 'zh-CN');

    const needSearch = queryText.length > 0;
    const needMeta = needSearch || view.value === 'questions' || ['type', 'topic', 'answer'].some(k => filters[k].length > 0);

    // 仅卷级筛选且非题目视图且无关键词时，直接基于 catalog 渲染，零额外请求。
    if (!needMeta) {
      const sortedPapers = catalog.papers.filter(p => paperMatches(p, filters)).sort(compare);
      const totalMatchedQuestions = sortedPapers.reduce((s, p) => s + p.question_count, 0);
      count.replaceChildren(el('strong', '', `${totalMatchedQuestions} 道题`), el('span', 'muted', ` / ${sortedPapers.length} 张试卷`));
      count.setAttribute('role', 'status');
      list.replaceChildren();
      pagination.replaceChildren();
      if (!sortedPapers.length) {
        renderEmpty();
        return;
      }
      const size = 10;
      const totalPages = Math.ceil(sortedPapers.length / size);
      const current = Math.min(totalPages, Math.max(1, Number(params.get('page')) || 1));
      const start = (current - 1) * size;
      sortedPapers.slice(start, start + size).forEach(p => {
        const card = el('article', 'paper-result');
        const body = el('div', 'paper-result-content');
        body.append(
          paperMeta(p),
          link(p.title, `paper.html?id=${encodeURIComponent(p.paper_id)}`, 'result-title'),
          el('p', 'muted small', `全卷 ${p.question_count} 题 · ${p.source_answer_count} 题有来源答案`),
        );
        const action = link('浏览试卷 →', `paper.html?id=${encodeURIComponent(p.paper_id)}`, 'paper-open');
        card.append(body, action);
        list.append(card);
      });
      renderPagination(current, totalPages);
      save();
      schedulePrefetchMeta();
      return;
    }

    // 需要题级索引或全文检索时，在结果区就地显示加载状态。
    list.replaceChildren(loadingSkeleton(needSearch ? '正在加载全文检索…' : '正在加载题目索引…'));
    pagination.replaceChildren();

    let meta: Summary[];
    let searchMap: Map<string, string> | undefined;
    try {
      if (needSearch) {
        const gradeNums = filters.grade.map(Number).filter(g => g === 1 || g === 2 || g === 3);
        [meta, searchMap] = await Promise.all([getMeta(), getSearch(gradeNums.length ? gradeNums : [1, 2, 3])]);
      } else {
        meta = await getMeta();
      }
    } catch (e) {
      if (run !== renderGen) return;
      list.replaceChildren(alertBox((e as Error).message || '数据加载失败，请重试', 'error-state'));
      return;
    }
    if (run !== renderGen) return;

    const tokens = needSearch ? queryText.split(/\s+/).map(normalizeSearch).filter(Boolean) : [];
    const matchingPapers = new Map<string, string>();
    for (const [pid, p] of papers.entries()) {
      if (paperMatches(p, filters)) {
        matchingPapers.set(pid, tokens.length ? normalizeSearch(p.title) : '');
      }
    }

    const matched = meta.filter(q => {
      const normTitle = matchingPapers.get(q.paper_id);
      if (normTitle === undefined) return false;
      if (!questionMatches(q, filters)) return false;
      if (!tokens.length) return true;
      const hay = normTitle + '|' + (searchMap?.get(q.id) || '') + '|' + normalizeSearch(q.topics.join('') + q.type);
      return tokens.every(t => hay.includes(t));
    });

    const grouped = new Map<string, Summary[]>();
    for (const q of matched) {
      const arr = grouped.get(q.paper_id);
      if (arr) arr.push(q);
      else grouped.set(q.paper_id, [q]);
    }
    const sortedPapers = [...grouped.keys()].map(id => papers.get(id)!).sort(compare);
    matched.sort((a, b) => compare(papers.get(a.paper_id)!, papers.get(b.paper_id)!) || a.order - b.order);

    count.replaceChildren(el('strong', '', `${matched.length} 道题`), el('span', 'muted', ` / ${grouped.size} 张试卷`));
    count.setAttribute('role', 'status');
    list.replaceChildren();
    pagination.replaceChildren();
    if (!matched.length) {
      renderEmpty();
      return;
    }

    const isQuestions = view.value === 'questions';
    const size = isQuestions ? 20 : 10;
    const total = isQuestions ? matched.length : sortedPapers.length;
    const totalPages = Math.ceil(total / size);
    const current = Math.min(totalPages, Math.max(1, Number(params.get('page')) || 1));
    const start = (current - 1) * size;

    if (isQuestions) {
      const pageItems = matched.slice(start, start + size);
      const previewNodes = new Map<string, HTMLElement>();
      pageItems.forEach(q => {
        const p = papers.get(q.paper_id)!,
          card = el('article', 'question-result');
        const top = el('div', 'result-card-top');
        top.append(el('span', 'badge', q.type), el('span', 'muted small', q.topics.join(' · ')), lazySelectButton(q));
        const preview = el('p', 'question-preview muted small', '正在加载题目摘要…');
        previewNodes.set(q.id, preview);
        card.append(
          top,
          link(`${p.title} · 第 ${q.number} 题`, `question.html?id=${encodeURIComponent(q.id)}`, 'result-title'),
          preview,
          el('div', 'muted small', `${paperGradeLabel(p)} · 实际 ${dateLabel(p)} · ${statusLabel[q.answer_status]}`),
        );
        list.append(card);
      });

      renderPagination(current, totalPages);
      save();

      // 异步按试卷取回当前页题目正文并填充预览文字，只请求当前页涉及的少数试卷。
      const neededPaperIds = [...new Set(pageItems.map(q => q.paper_id))];
      Promise.all(neededPaperIds.map(id => getPaper(id).catch(() => [] as Question[]))).then(paperQuestions => {
        if (run !== renderGen) return;
        const fullMap = new Map<string, Question>();
        for (const qs of paperQuestions) {
          for (const item of qs) fullMap.set(item.id, item);
        }
        for (const [qid, node] of previewNodes) {
          const full = fullMap.get(qid);
          if (full) {
            node.className = 'question-preview';
            node.textContent = extractPreviewText(full);
          } else {
            node.textContent = '点击标题查看完整题目';
          }
        }
      });
    } else {
      sortedPapers.slice(start, start + size).forEach(p => {
        const qs = grouped.get(p.paper_id)!,
          card = el('article', 'paper-result');
        const body = el('div', 'paper-result-content');
        body.append(
          paperMeta(p),
          link(p.title, `paper.html?id=${encodeURIComponent(p.paper_id)}`, 'result-title'),
          el('p', 'muted small', `${qs.length} 题符合筛选 · 全卷 ${p.question_count} 题 · ${p.source_answer_count} 题有来源答案`),
        );
        const action = link('浏览试卷 →', `paper.html?id=${encodeURIComponent(p.paper_id)}`, 'paper-open');
        card.append(body, action);
        list.append(card);
      });
      renderPagination(current, totalPages);
      save();
    }
  }

  function renderEmpty() {
    const empty = el('div', 'empty-state');
    empty.append(
      el('div', 'empty-symbol', '∅'),
      el('h2', '', '没有符合条件的题目'),
      el('p', 'muted', '试着减少筛选条件或更换关键词。当前条件已保留。'),
      button('清除全部筛选', () => reset.click(), 'button'),
    );
    list.append(empty);
  }

  function renderPagination(current: number, totalPages: number) {
    if (totalPages > 1) {
      if (current > 1) pagination.append(button('← 上一页', () => goPage(current - 1), 'button'));
      pagination.append(el('span', 'muted', `第 ${current} / ${totalPages} 页`));
      if (current < totalPages) pagination.append(button('下一页 →', () => goPage(current + 1), 'button'));
    }
  }

  function goPage(n: number) {
    params.set('page', String(n));
    updateURL();
    renderResults();
    result.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  let prefetched = false;
  function schedulePrefetchMeta() {
    if (prefetched) return;
    prefetched = true;
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) return;
    const runPrefetch = () => {
      getMeta().catch(() => {});
    };
    const w = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number };
    if (typeof w.requestIdleCallback === 'function') {
      w.requestIdleCallback(runPrefetch, { timeout: 2500 });
    } else {
      window.setTimeout(runPrefetch, 2000);
    }
  }

  form.addEventListener('change', () => {
    for (const key of filterKeys) {
      if (key === 'grade' || key === 'term' || key === 'ptype') continue;
      params.delete(key);
      form.querySelectorAll<HTMLInputElement>(`input[name="${key}"]:checked`).forEach(i => params.append(key, i.value));
    }
    params.delete('page');
    updateURL();
    renderResults();
  });
  search.addEventListener('submit', e => {
    e.preventDefault();
    const q = input.value.trim();
    q ? params.set('q', q) : params.delete('q');
    params.delete('page');
    updateURL();
    renderResults();
  });
  view.addEventListener('change', () => {
    params.set('view', view.value);
    params.delete('page');
    updateURL();
    renderResults();
  });
  sort.addEventListener('change', () => {
    params.set('sort', sort.value);
    params.delete('page');
    updateURL();
    renderResults();
  });
  window.addEventListener('popstate', () => location.reload());
  await renderResults();
}

async function paperPage(_catalog: Catalog, papers: Map<string, Paper>) {
  const p = papers.get(params.get('id') || '');
  if (!p) throw Error('没有找到这张试卷，请从题库目录重新选择。');
  const cls = classifyPaper(p);
  document.title = p.title + ' · 浙江物理题库';
  main.append(
    crumb([
      { text: '题库', href: 'index.html' },
      { text: GRADE_LABELS[cls.grade], href: `index.html?grade=${cls.grade}` },
      { text: termDisplayLabel(cls.grade, cls.term), href: `index.html?grade=${cls.grade}&term=${cls.term}` },
      { text: p.title },
    ]),
    heading('原卷浏览', p.title),
    paperMeta(p),
  );
  main.append(
    el(
      'p',
      'muted date-note',
      p.exam_kind === 'official'
        ? `正式选考真题 · 所属题库：${p.original_classification}。`
        : `实际考试年月由原卷标题推得，精确到月；原备考届别为“${p.original_classification}”。`,
    ),
  );

  // 公式已在构建时预渲染，随试卷数据并行加载；只有缺预渲染结果的公式才会加载 MathJax。
  const qs = await getPaper(p.paper_id);
  const actions = el('div', 'paper-actions no-print');
  actions.append(
    button('整卷加入练习 ＋', () => {
      qs.forEach(q => (selected = addSelection(selected, q)));
      save();
      toast(`已将本卷 ${qs.length} 题加入练习，重复题自动去重。`);
    }),
    link('查看练习并打印 →', 'worksheet.html', 'button primary'),
  );
  main.append(actions);

  const nav = el('nav', 'question-nav no-print');
  nav.setAttribute('aria-label', '跳转原题号');
  qs.forEach(q => {
    const a = el('a', '', q.number);
    a.href = '#q-' + q.number;
    nav.append(a);
  });
  main.append(nav);

  const cards: HTMLElement[] = [];
  for (const q of qs) {
    const card = questionCard(q, p);
    card.id = 'q-' + q.number;
    main.append(card);
    cards.push(card);
    typesetWhenVisible(card);
  }
  save();

  window.addEventListener('beforeprint', () => {
    for (const card of cards) typeset(card).catch(() => {});
  });
}

async function singlePage(papers: Map<string, Paper>) {
  const qid = params.get('id') || '';
  const pid = resolvePaperId(qid, papers.keys());
  if (!pid) throw Error('没有找到这道题，请从题库目录重新选择。');
  const p = papers.get(pid)!,
    qs = await getPaper(p.paper_id),
    q = qs.find(item => item.id === qid);
  if (!q) throw Error('没有找到这道题，请从题库目录重新选择。');
  document.title = `${p.title} 第 ${q.number} 题 · 浙江物理题库`;
  main.classList.add('reading-page');
  main.append(
    crumb([
      { text: '题库', href: 'index.html' },
      { text: p.title, href: `paper.html?id=${encodeURIComponent(p.paper_id)}` },
      { text: `第 ${q.number} 题` },
    ]),
    heading(paperGradeLabel(p), `第 ${q.number} 题 · ${q.type}`),
    paperMeta(p),
    questionCard(q, p),
  );
  const nav = el('nav', 'question-pagination no-print');
  nav.setAttribute('aria-label', '切换题目');
  const pos = qs.findIndex(x => x.id === q.id);
  if (pos > 0) nav.append(link('← 上一题', `question.html?id=${encodeURIComponent(qs[pos - 1].id)}`, 'button'));
  nav.append(link('返回整卷', `paper.html?id=${encodeURIComponent(p.paper_id)}#q-${q.number}`, 'button'));
  if (pos < qs.length - 1) nav.append(link('下一题 →', `question.html?id=${encodeURIComponent(qs[pos + 1].id)}`, 'button'));
  nav.append(
    button(
      '复制本题链接',
      async () => {
        try {
          await navigator.clipboard.writeText(location.href);
          toast('题目链接已复制。');
        } catch {
          toast('请复制地址栏中的本题链接。');
        }
      },
      'text-button',
    ),
  );
  main.append(nav);
  save();
  await typeset(main);
}

async function worksheetPage(papers: Map<string, Paper>) {
  main.classList.add('worksheet-page');
  main.append(heading('我的练习', '把选好的题，变成一份练习。', '跨卷选题、调整顺序，生成排版好的 PDF。清单保存在当前浏览器。'));
  const tools = el('div', 'worksheet-tools no-print'),
    titleLabel = el('label', 'title-field', '练习标题'),
    title = el('input');
  title.value = '浙江物理专项练习';
  title.maxLength = 60;
  title.setAttribute('aria-label', '练习标题');
  titleLabel.append(title);
  const checkLabel = el('label', 'check-label'),
    include = el('input');
  include.type = 'checkbox';
  checkLabel.append(include, el('span', '', '同时附上已有原卷答案'));
  const print = button(
    '浏览器打印',
    async () => {
      print.disabled = true;
      print.textContent = '正在准备…';
      try {
        await preparePrint();
        window.print();
      } catch (e) {
        toast((e as Error).message);
      } finally {
        print.disabled = false;
        print.textContent = '浏览器打印';
      }
    },
    'button',
  );
  const pdf = pdfControls(() => selected, () => title.value, () => include.checked);
  pdf.generate.disabled = true;
  tools.append(
    titleLabel,
    checkLabel,
    pdf.generate,
    print,
    button(
      '清空清单',
      () => {
        if (confirm(`清空当前 ${selected.length} 道题？`)) {
          selected = [];
          save();
          render();
        }
      },
      'text-button',
    ),
  );
  const printStatus = el('p', 'muted small no-print');
  printStatus.setAttribute('role', 'status');
  const area = el('div', 'worksheet-content');
  main.append(
    tools,
    el('p', 'muted small no-print', 'PDF 使用试卷排版，每次最多 50 题；练习卷与可用答案分别下载。浏览器打印可直接打印当前页面。'),
    pdf.result,
    printStatus,
    area,
  );
  let generation = 0;
  let hasBlockingIssues = false;

  async function preparePrint() {
    await typeset(area);
    const imgs = [...area.querySelectorAll('img')].filter(i => !i.closest('[hidden]'));
    imgs.forEach(i => (i.loading = 'eager'));
    await Promise.all(
      imgs.map(i =>
        i.decode().catch(() => {
          throw Error('有图片未加载成功，请检查网络后重试打印。');
        }),
      ),
    );
    await document.fonts.ready;
  }

  async function render() {
    const run = ++generation;
    clearMath(area);
    area.replaceChildren();
    print.disabled = true;
    pdf.generate.disabled = true;
    printStatus.textContent = '';
    hasBlockingIssues = false;

    if (!selected.length) {
      const empty = el('div', 'empty-state');
      empty.append(
        el('div', 'empty-symbol', '＋'),
        el('h2', '', '练习清单还是空的'),
        el('p', 'muted', '浏览试卷或单题，点击“加入练习”即可。'),
        link('去题库选题 →', 'index.html', 'button primary'),
      );
      area.append(empty);
      return;
    }

    printStatus.textContent = '正在准备题目、公式和图片…';
    const paperIds = new Set<string>();
    const resolvedByItem = new Map<string, string | null>();
    for (const r of selected) {
      const pid = resolvePaperId(r.id, papers.keys());
      resolvedByItem.set(r.id, pid);
      if (pid) paperIds.add(pid);
    }

    const loadedArrays = await Promise.all([...paperIds].map(id => getPaper(id).catch(() => [] as Question[])));
    if (run !== generation) return;
    const loadedQuestions = loadedArrays.flat();
    const qMap = new Map(loadedQuestions.map(q => [q.id, q]));

    const issues = selectionIssues(selected, loadedQuestions);
    if (issues.length) {
      hasBlockingIssues = true;
      printStatus.textContent = '';
      const warning = el('div', 'notice no-print');
      warning.append(el('p', '', '有 ' + issues.length + ' 道已选题已变更或不在当前题库，核对后才能打印。'));
      for (const issue of issues) {
        const currentQ = qMap.get(issue.id);
        const pid = resolvedByItem.get(issue.id);
        const p = pid ? papers.get(pid) : undefined;
        const label = currentQ && p ? `${p.title} 第 ${currentQ.number} 题` : p ? `${p.title}（${issue.id}）` : issue.id;
        warning.append(el('p', 'small', `${label}：${issue.reason === 'changed' ? '来源版本已变化' : '题目已不可用'}`));
        if (currentQ) {
          warning.append(
            link('查看当前题目', `question.html?id=${encodeURIComponent(currentQ.id)}`),
            button(
              '确认采用当前版本',
              () => {
                selected = selected.map(r => (r.id === currentQ.id ? { id: currentQ.id, fingerprint: currentQ.fingerprint } : r));
                save();
                render();
              },
              'button',
            ),
          );
        } else {
          warning.append(
            button(
              '移除此题',
              () => {
                selected = selected.filter(r => r.id !== issue.id);
                save();
                render();
              },
              'button',
            ),
          );
        }
      }
      area.append(warning);
      return;
    }

    const qs = selected.map(r => qMap.get(r.id)!);
    const printHeading = el('div', 'print-heading');
    printHeading.append(el('h1', 'worksheet-title', title.value || '浙江物理专项练习'), el('p', '', `共 ${qs.length} 题　姓名：____________　日期：____________`));
    area.append(printHeading);

    qs.forEach((q, i) => {
      const p = papers.get(q.paper_id)!,
        card = questionCard(q, p, { answer: false, number: i + 1 });
      const reorder = el('div', 'reorder no-print');
      const up = button(
        '↑ 上移',
        () => {
          selected = moveSelection(selected, q.id, -1);
          save();
          render();
        },
        'text-button',
      );
      up.disabled = i === 0;
      const down = button(
        '↓ 下移',
        () => {
          selected = moveSelection(selected, q.id, 1);
          save();
          render();
        },
        'text-button',
      );
      down.disabled = i === qs.length - 1;
      const remove = button(
        '移除',
        () => {
          selected = selected.filter(r => r.id !== q.id);
          save();
          render();
        },
        'text-button',
      );
      up.setAttribute('aria-label', `练习第 ${i + 1} 题上移`);
      down.setAttribute('aria-label', `练习第 ${i + 1} 题下移`);
      remove.setAttribute('aria-label', `移除练习第 ${i + 1} 题`);
      reorder.append(up, down, remove);
      card.prepend(reorder);
      area.append(card);
    });

    const answers = el('section', 'worksheet-answers');
    answers.hidden = !include.checked;
    answers.append(el('h2', '', '原卷参考答案'));
    qs.forEach((q, i) => {
      const a = el('article', 'answer-item');
      a.append(el('h3', '', `${i + 1}. ${papers.get(q.paper_id)!.title} · 原第 ${q.number} 题`), answerContent(q));
      answers.append(a);
    });
    area.append(answers);

    save();
    pdf.generate.disabled = !!pdf.generate.dataset.busy;
    try {
      await preparePrint();
      if (run !== generation) return;
      print.disabled = false;
      printStatus.textContent = `已就绪 · ${qs.length} 道题${include.checked ? ' · 附已有答案' : ''} · 浏览器打印会隐藏操作按钮`;
    } catch (e) {
      printStatus.textContent = (e as Error).message;
    }
  }

  title.addEventListener('input', () => {
    const h = area.querySelector('.worksheet-title');
    if (h) h.textContent = title.value || '浙江物理专项练习';
  });
  include.addEventListener('change', async () => {
    const a = area.querySelector<HTMLElement>('.worksheet-answers');
    if (a) {
      a.hidden = !include.checked;
      print.disabled = true;
      try {
        await preparePrint();
        print.disabled = false;
        printStatus.textContent = `已就绪 · ${selected.length} 道题${include.checked ? ' · 附已有答案' : ''} · 打印时自动隐藏操作按钮`;
      } catch (e) {
        printStatus.textContent = (e as Error).message;
      }
    }
  });
  await render();
  await pdf.restore();
  pdf.generate.disabled = !selected.length || hasBlockingIssues;
}

function aboutPage(catalog: Catalog) {
  main.classList.add('reading-page');
  main.append(heading('关于题库', '让整理好的原题，方便地被使用。', '面向浙江物理选考备考的公开静态题库。'));
  const section = el('article', 'prose');
  section.innerHTML = `<h2>目前收录</h2><p data-about="collected"></p><h2>分类说明</h2><p>高一、高二、高三与上下学期由原卷实际考试年月、备考届别及卷名中的年级关键词按规则推得；“模拟·诊断、联考、期中、期末、开学考”等试卷类型按卷名关键词推得。以上均属规则派生分类，未逐卷人工核对，也不等同于教师复核。</p><h2>年份与答案</h2><p>“2027 首考”等届别表示备考目标，卷面实际考试可能提前一年。实际年月从原卷标题推得，并非逐卷重新确认的完整考试日期。</p><p data-about="answers"></p><h2>使用方法</h2><p>按年级（高一、高二、高三）、学期和试卷类型浏览，或组合主题、题型和关键词检索。筛选取交集，同一维度多选取并集。题目加入“我的练习”后可调序、移除，再点击“生成 PDF”取得排版好的练习卷，并可同时生成独立的原卷答案 PDF。也保留浏览器打印。单题和筛选链接可以直接分享。</p><p>练习清单仅保存在当前浏览器，不跨设备同步。PDF 每次最多 50 题，文件保留 24 小时，请及时下载；持有文件链接的人可以访问。使用浏览器打印时请等待“已就绪”，推荐 A4 并关闭页眉页脚。长题可跨页。</p><h2>来源与状态</h2><p>题目文字、公式、题图、答案来自已整理的原卷内容，保留原卷标题与题号。主题和题型沿用来源 AI 分类，尚未经过教师逐题复核。工程校验只验证关联、转换和展示，不等于教师审核或教学效果证明。</p><p>网站代码、题目内容和第三方依赖分别管理。题目及原卷图片的权利属于相应权利人，本站的整理与公开展示不授予内容再许可。</p><h2>勘误与反馈</h2><p>如发现缺图、题文或答案问题，请附上单题链接和原卷题号；涉及内容权利的问题也可通过仓库反馈。</p>`;
  const groups = [...catalog.collections].sort((a, b) => (a.target_year ?? -1) - (b.target_year ?? -1) || a.label.localeCompare(b.label)),
    sum = (f: (c: Catalog['collections'][number]) => number) => groups.reduce((s, c) => s + f(c), 0);
  const official = catalog.papers.filter(p => p.exam_kind === 'official').length;
  section.querySelector('[data-about="collected"]')!.textContent = `${groups.map(c => `${c.label} ${c.paper_count} 卷 ${c.question_count} 题`).join('、')}，共 ${sum(c => c.paper_count)} 卷 ${sum(c => c.question_count)} 题。${official ? `其中正式真题 ${official} 卷，其余为模拟、联考、诊断、期中期末等备考卷。` : '当前全部为模拟、联考、诊断等备考卷，尚未收录正式高考真题。'}`;
  const gaps = [
    ...groups.filter(c => c.explicitly_missing_answer_count).map(c => `${c.label}有 ${c.explicitly_missing_answer_count} 题明确缺失原卷答案`),
    ...groups.filter(c => c.answer_not_ingested_count).map(c => `${c.label} ${c.answer_not_ingested_count} 题尚未接入答案包`),
  ];
  section.querySelector('[data-about="answers"]')!.textContent = `${sum(c => c.source_answer_count)} 题有来源答案${gaps.length ? '；' + gaps.join('，') : ''}。只有答案字母的题目不代表附有完整解题过程。缺失答案题另附独立标明的 AI 参考答案（未教师复核）。`;
  const repo = el('p');
  const a = el('a', '', '在 GitHub 提交反馈 ↗');
  a.href = 'https://github.com/yinkai-dev/zhejiang-physics-bank/issues';
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  repo.append(a);
  section.append(repo, link('第三方依赖声明', 'THIRD_PARTY_NOTICES.txt'));
  main.append(section);
}

function registerServiceWorker(catalog: Catalog) {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker
    .register(url('sw.js'))
    .then(() => navigator.serviceWorker.ready)
    .then(reg => {
      const target = reg.active || navigator.serviceWorker.controller;
      if (!target) return;
      const toAbs = (rel: string) => new URL(url(rel), location.href).href;
      const keep = [
        toAbs(__CLIENT_DATA__.catalog),
        toAbs(__CLIENT_DATA__.meta),
        ...Object.values(__CLIENT_DATA__.search).map(toAbs),
        ...catalog.papers.map(p => toAbs(`data/papers/${encodeURIComponent(p.paper_id)}.json${p.h ? '?v=' + encodeURIComponent(p.h) : ''}`)),
        toAbs(__CLIENT_DATA__.math.glyphs),
        ...catalog.papers.flatMap(p => (p.h ? [toAbs(paperMathPath(p.paper_id, p.h))] : [])),
      ];
      target.postMessage({ type: 'prune', keep });
    })
    .catch(() => {});
}

async function start() {
  if (storageWarning) main.append(alertBox(storageWarning));
  const loading = loadingSkeleton('正在打开题库…');
  main.append(loading);
  const catalog = await getCatalog();
  loading.remove();
  registerServiceWorker(catalog);

  if (page === 'about.html') {
    aboutPage(catalog);
    return;
  }
  const papers = new Map(catalog.papers.map(p => [p.paper_id, p]));
  if (page === 'paper.html') await paperPage(catalog, papers);
  else if (page === 'question.html') await singlePage(papers);
  else if (page === 'worksheet.html') await worksheetPage(papers);
  else await indexPage(catalog, papers);
}

start().catch(e => {
  main.querySelector('.loading-skeleton')?.remove();
  main.append(alertBox((e as Error).message, 'error-state'), link('返回题库', 'index.html', 'button'));
  console.error(e);
});

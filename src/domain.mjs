export const GRADE_LABELS = { 1: '高一', 2: '高二', 3: '高三' };
export const TERM_LABELS = { up: '上学期', down: '下学期', zhenti: '历年选考真题' };
export const PTYPE_LABELS = {
  official: '选考真题',
  mock: '模拟·诊断',
  joint: '联考',
  midterm: '期中',
  final: '期末',
  opening: '开学考',
};
export const PTYPE_ORDER = ['official', 'mock', 'joint', 'midterm', 'final', 'opening'];

const TITLE_GRADE_MAP = { '一': 1, '二': 2, '三': 3 };

/**
 * 按试卷性质、实际考试年月、备考届别与卷名关键词派生年级、学期和试卷类型。
 */
export function classifyPaper(p) {
  if (p.exam_kind === 'official') {
    return { grade: 3, term: 'zhenti', ptype: 'official' };
  }
  const titleMatch = (p.title || '').match(/高([一二三])/);
  const titleGrade = titleMatch ? TITLE_GRADE_MAP[titleMatch[1]] : null;
  const ptype = detectPaperType(p.title || '');

  if (p.exam_year == null || p.exam_month == null) {
    return { grade: titleGrade ?? 3, term: 'up', ptype };
  }

  const gradYear = p.target_year ?? p.exam_year;
  const schoolStart = p.exam_month >= 8 ? p.exam_year : p.exam_year - 1;
  const dateGrade = Math.min(3, Math.max(1, 3 - ((gradYear - 1) - schoolStart)));
  const grade = titleGrade ?? dateGrade;

  let term;
  if (titleGrade && titleGrade < dateGrade) {
    // 升学前的暑期联考（例如面向高三备考库中 8 月标明“高二”的试卷）归入下学期。
    term = 'down';
  } else if (p.exam_month >= 8 || p.exam_month === 1) {
    term = 'up';
  } else if (p.exam_month === 2) {
    term = /期末/.test(p.title || '') ? 'up' : 'down';
  } else {
    term = 'down';
  }
  return { grade, term, ptype };
}

function detectPaperType(title) {
  if (/期末/.test(title)) return 'final';
  if (/期中/.test(title)) return 'midterm';
  if (/开学/.test(title)) return 'opening';
  if (/[一二三]模|模拟|诊断|适应性|基测/.test(title)) return 'mock';
  return 'joint';
}

export const filterKeys = [
  'collection',
  'year',
  'session',
  'kind',
  'grade',
  'term',
  'ptype',
  'type',
  'topic',
  'answer',
  'examYear',
  'month',
];

const PAPER_FILTER_KEYS = ['collection', 'year', 'session', 'kind', 'grade', 'term', 'ptype', 'examYear', 'month'];
const QUESTION_FILTER_KEYS = ['type', 'topic', 'answer'];

export function parseFilters(params) {
  return Object.fromEntries(filterKeys.map(k => [k, params.getAll(k).flatMap(v => v.split(',')).filter(Boolean)]));
}

/**
 * 归一化检索文本与关键词：转小写、去除常见排版命令名、空白与花括号/反斜杠。
 */
export function normalizeSearch(s) {
  return String(s || '')
    .toLocaleLowerCase()
    .replace(/\\(?:mathrm|mathbf|mathit|text|operatorname|left|right|quad|qquad)(?![a-z])/g, '')
    .replace(/[\s{}\\]+/g, '');
}

/**
 * 判断单张试卷是否满足卷级筛选条件。
 */
export function paperMatches(p, filters) {
  const cls = classifyPaper(p);
  const values = {
    collection: [p.collection_id],
    year: p.target_year === null ? [] : [String(p.target_year)],
    session: [p.target_session || p.official_session].filter(Boolean),
    kind: [p.exam_kind],
    grade: [String(cls.grade)],
    term: [cls.term],
    ptype: [cls.ptype],
    examYear: [p.exam_year === null ? 'unknown' : String(p.exam_year)],
    month: [p.exam_month === null ? 'unknown' : String(p.exam_month)],
  };
  return PAPER_FILTER_KEYS.every(k => !filters[k]?.length || filters[k].some(v => values[k].includes(v)));
}

/**
 * 判断单道题目是否满足题级筛选条件（题型、主题、答案状态）。
 */
export function questionMatches(q, filters) {
  const values = {
    type: [q.type],
    topic: q.topics,
    answer: [q.answer_status],
  };
  return QUESTION_FILTER_KEYS.every(k => !filters[k]?.length || filters[k].some(v => values[k].includes(v)));
}

export function filterQuestions(questions, paperMap, filters, search = '') {
  const tokens = String(search || '').trim().split(/\s+/).map(normalizeSearch).filter(Boolean);
  const matchingPapers = new Map();
  for (const [id, p] of paperMap.entries()) {
    if (paperMatches(p, filters)) {
      matchingPapers.set(id, tokens.length ? normalizeSearch(p.title) : '');
    }
  }
  return questions.filter(q => {
    const normTitle = matchingPapers.get(q.paper_id);
    if (normTitle === undefined) return false;
    if (!questionMatches(q, filters)) return false;
    if (!tokens.length) return true;
    const hay = normTitle + normalizeSearch((q.search_text || '') + q.topics.join('') + q.type);
    return tokens.every(t => hay.includes(t));
  });
}

/**
 * 根据题目 ID 前缀从已知试卷 ID 列表中匹配最长所属试卷 ID。
 */
export function resolvePaperId(questionId, paperIds) {
  let best = null;
  for (const pid of paperIds) {
    if (questionId.startsWith(pid + '-') && (best === null || pid.length > best.length)) {
      best = pid;
    }
  }
  return best;
}

export function addSelection(rows, q) {
  return rows.some(r => r.id === q.id) ? rows : [...rows, { id: q.id, fingerprint: q.fingerprint }];
}

export function moveSelection(rows, id, delta) {
  const copy = rows.slice(), from = copy.findIndex(r => r.id === id), to = from + delta;
  if (from >= 0 && to >= 0 && to < copy.length) [copy[from], copy[to]] = [copy[to], copy[from]];
  return copy;
}

export function selectionIssues(rows, index) {
  const map = new Map(index.map(q => [q.id, q]));
  return rows.flatMap(r => !map.has(r.id) ? [{ id: r.id, reason: 'removed' }] : map.get(r.id).fingerprint !== r.fingerprint ? [{ id: r.id, reason: 'changed' }] : []);
}

import {
  normalizeBank,
  gradeAnswer,
  buildSession,
  calculateStats,
  makeRecordKey,
} from './src/core/quiz.js';
import { importQuestionFile } from './src/core/import.js';
import {
  buildExamPaper,
  scoreExam,
  resolvePracticeStep,
  applyAttempt,
  countQuestions,
  normalizeDuration,
} from './src/core/modes.js';

const STORAGE_KEY = 'xiaoti-quiz-state-v1';
const BACKUP_APP = 'shua';
// 旧版本导出的备份仍可恢复；本机存储键保持不变，避免改名后丢失已有的题库与答题记录。
const LEGACY_BACKUP_APPS = ['xiaoti-quiz'];
const SESSION_KEY = 'xiaoti-quiz-session-v1';
const ROUTES = new Set(['home', 'practice', 'session', 'result', 'review', 'banks']);
const TYPE_LABELS = { single: '单选题', multiple: '多选题', truefalse: '判断题' };
const MODE_LABELS = { all: '全部题目', unseen: '未做题', wrong: '错题重刷', favorites: '收藏题' };
const DEFAULT_SETTINGS = {
  mode: 'all',
  chapter: 'all',
  order: 'sequence',
  limit: 10,
  sessionMode: 'practice',
  examChapter: 'all',
  examType: 'all',
  examCount: 20,
  examMinutes: 60,
  reviewGroup: 'chapter',
};
const EXAM_COUNT_OPTIONS = [10, 20, 50, 100, 0];
const EXAM_MINUTE_OPTIONS = [30, 45, 60, 90, 120];
const IMPORT_TYPE_LABELS = { json: 'JSON 题库', docx: 'Word 文档', pdf: 'PDF 文档', text: '纯文本' };
// 练习模式答对后只留一个很短的绿色反馈，随即自动进入下一题。
const AUTO_ADVANCE_MS = 400;
const NATIVE = window.XiaotiNative || null;

const app = document.querySelector('#app');
const bankFileInput = document.querySelector('#bank-file-input');
const backupFileInput = document.querySelector('#backup-file-input');
const dataDialog = document.querySelector('#data-dialog');
const confirmDialog = document.querySelector('#confirm-dialog');
const importDialog = document.querySelector('#import-dialog');

let state;
let session = null;
let reviewTab = 'wrong';
let reviewGroups = [];
let confirmCallback = null;
let toastTimer;
let pendingImport = null;
let advanceTimer = null;
let examTimer = null;

const icons = {
  home: '<path d="m3 11 9-8 9 8"/><path d="M5 10v10h14V10M9 20v-6h6v6"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z"/>',
  bookmark: '<path d="M6 3h12v18l-6-4-6 4Z"/>',
  library: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5Z"/><path d="M4 5.5v14M8 7h8"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.83 2.83-.06-.06a1.7 1.7 0 0 0-1.88-.34 1.7 1.7 0 0 0-1.03 1.56V21h-4v-.08A1.7 1.7 0 0 0 9 19.37a1.7 1.7 0 0 0-1.88.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 0 0 4.63 15 1.7 1.7 0 0 0 3.08 14H3v-4h.08A1.7 1.7 0 0 0 4.63 9a1.7 1.7 0 0 0-.34-1.88l-.06-.06 2.83-2.83.06.06A1.7 1.7 0 0 0 9 4.63h.01A1.7 1.7 0 0 0 10 3.08V3h4v.08A1.7 1.7 0 0 0 15 4.63a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.83 2.83-.06.06A1.7 1.7 0 0 0 19.37 9v.01A1.7 1.7 0 0 0 20.92 10H21v4h-.08A1.7 1.7 0 0 0 19.4 15Z"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M5 21h14"/>',
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M5 20h14"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7h.01"/>',
  alert: '<path d="M10.3 3.7 2.6 17a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 3.7a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/>',
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  back: '<path d="M19 12H5m6 6-6-6 6-6"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  wrong: '<path d="m7 7 10 10M17 7 7 17"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  layers: '<path d="m12 2 9 5-9 5-9-5Z"/><path d="m3 12 9 5 9-5M3 17l9 5 9-5"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
  spark: '<path d="m12 3 1.5 5.5L19 10l-5.5 1.5L12 17l-1.5-5.5L5 10l5.5-1.5ZM19 17l.6 2.4L22 20l-2.4.6L19 23l-.6-2.4L16 20l2.4-.6Z"/>',
  shuffle: '<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>',
  sequence: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  unseen: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.6 2.25c-.6.35-.6.75-.6 1.75M12 17h.01"/>',
  trophy: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0Z"/><path d="M7 6H4v2a4 4 0 0 0 4 4M17 6h3v2a4 4 0 0 1-4 4"/>',
  trash: '<path d="M3 6h18M8 6V3h8v3M19 6l-1 15H6L5 6M10 11v5M14 11v5"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>',
  wifiOff: '<path d="m2 2 20 20M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 3-2M2 9a15 15 0 0 1 3-2M12 20h.01M15 9.5a10 10 0 0 1 4 3.5M10 4.5a15 15 0 0 1 12 4.5"/>',
};

function icon(name) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[name] || icons.info}</svg>`;
}

function hydrateIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((element) => {
    element.innerHTML = icon(element.dataset.icon);
  });
}

function h(value = '') {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function activeBank() {
  return state.banks.find((bank) => bank.id === state.activeBankId) || state.banks[0];
}

function blankRecord() {
  return {
    attempts: 0,
    correctAttempts: 0,
    wrongAttempts: 0,
    lastAnswer: [],
    lastCorrect: null,
    favorite: false,
    lastAnsweredAt: null,
  };
}

function recordFor(bankId, questionId) {
  return state.records[makeRecordKey(bankId, questionId)] || blankRecord();
}

function safeInteger(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : 0;
}

function sanitizeRecords(records) {
  if (!records || typeof records !== 'object' || Array.isArray(records)) return {};
  const result = {};
  Object.entries(records).forEach(([key, value]) => {
    if (!value || typeof value !== 'object' || Array.isArray(value) || key.length > 400) return;
    result[key] = {
      attempts: safeInteger(value.attempts),
      correctAttempts: safeInteger(value.correctAttempts),
      wrongAttempts: safeInteger(value.wrongAttempts),
      lastAnswer: Array.isArray(value.lastAnswer) ? value.lastAnswer.map(String).slice(0, 30) : [],
      lastCorrect: value.lastCorrect === true ? true : value.lastCorrect === false ? false : null,
      favorite: value.favorite === true,
      lastAnsweredAt: typeof value.lastAnsweredAt === 'string' ? value.lastAnsweredAt : null,
    };
  });
  return result;
}

function normalizeState(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('备份数据格式不正确。');
  if (!Array.isArray(input.banks) || input.banks.length === 0) throw new Error('备份中没有任何题库。');
  const banks = input.banks.map(normalizeBank);
  if (new Set(banks.map((bank) => bank.id)).size !== banks.length) throw new Error('备份中存在重复的题库 ID。');
  const settings = input.settings && typeof input.settings === 'object' ? input.settings : {};
  return {
    schemaVersion: 1,
    banks,
    activeBankId: banks.some((bank) => bank.id === input.activeBankId) ? input.activeBankId : banks[0].id,
    records: sanitizeRecords(input.records),
    settings: {
      mode: Object.hasOwn(MODE_LABELS, settings.mode) ? settings.mode : DEFAULT_SETTINGS.mode,
      chapter: typeof settings.chapter === 'string' ? settings.chapter : 'all',
      order: settings.order === 'random' ? 'random' : 'sequence',
      limit: [0, 10, 20, 50].includes(Number(settings.limit)) ? Number(settings.limit) : 10,
      sessionMode: settings.sessionMode === 'exam' ? 'exam' : 'practice',
      examChapter: typeof settings.examChapter === 'string' ? settings.examChapter : 'all',
      examType: ['all', 'single', 'multiple', 'truefalse'].includes(settings.examType) ? settings.examType : 'all',
      examCount: Number.isInteger(Number(settings.examCount)) && Number(settings.examCount) >= 0 ? Number(settings.examCount) : DEFAULT_SETTINGS.examCount,
      examMinutes: normalizeDuration(settings.examMinutes ?? DEFAULT_SETTINGS.examMinutes),
      reviewGroup: settings.reviewGroup === 'type' ? 'type' : 'chapter',
    },
    createdAt: typeof input.createdAt === 'string' ? input.createdAt : new Date().toISOString(),
    updatedAt: typeof input.updatedAt === 'string' ? input.updatedAt : new Date().toISOString(),
  };
}

function persistInitialState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

/**
 * 基于 localStorage 中的最新快照执行一次同步读改写。
 * 只有持久化成功后才替换内存状态，避免失败时界面假装已保存。
 */
async function commitState(mutator) {
  const commitLatest = () => {
    const raw = localStorage.getItem(STORAGE_KEY);
    const latest = raw
      ? normalizeState(JSON.parse(raw))
      : normalizeState(JSON.parse(JSON.stringify(state)));
    const changed = mutator(latest) || latest;
    const next = normalizeState(changed);
    next.updatedAt = new Date().toISOString();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      throw new Error('本机存储空间不足或不可用，本次更改未保存。请导出备份后清理空间。');
    }
    state = next;
    return true;
  };

  try {
    // Web Locks 让不同标签页的读改写真正串行；旧浏览器退化为最新快照读改写。
    if (navigator.locks?.request) {
      return await navigator.locks.request(`${STORAGE_KEY}-write`, { mode: 'exclusive' }, commitLatest);
    }
    return commitLatest();
  } catch (error) {
    console.error('本机数据保存失败：', error);
    notify(error.message || '本次更改未能保存，请稍后重试。', 'error');
    return false;
  }
}

async function initializeState() {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) {
    try {
      state = normalizeState(JSON.parse(saved));
      return;
    } catch (error) {
      console.warn('本地数据读取失败：', error);
      const approved = window.confirm(
        '检测到本机学习数据无法读取。为避免直接覆盖原数据：\n\n' +
        '点击“确定”会先下载原始数据副本，再重置并打开示例题库。\n' +
        '点击“取消”会保留原数据并停止启动，你可以稍后再试。',
      );
      if (!approved) throw new Error('原始学习数据未被修改。刷新页面后，可选择导出原始数据并重置。');
      downloadText(saved, `shua-异常本机数据-${new Date().toISOString().slice(0, 10)}.txt`, 'text/plain;charset=utf-8');
    }
  }
  const response = await fetch('./data/sample-bank.json');
  if (!response.ok) throw new Error('示例题库加载失败，请检查文件是否完整。');
  const bank = normalizeBank(await response.json());
  state = {
    schemaVersion: 1,
    banks: [bank],
    activeBankId: bank.id,
    records: {},
    settings: { ...DEFAULT_SETTINGS },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  persistInitialState();
}

function clearAdvanceTimer() {
  if (advanceTimer) {
    clearTimeout(advanceTimer);
    advanceTimer = null;
  }
}

function clearExamTimer() {
  if (examTimer) {
    clearInterval(examTimer);
    examTimer = null;
  }
}

function saveSession() {
  try {
    if (!session) {
      localStorage.removeItem(SESSION_KEY);
      return;
    }
    localStorage.setItem(SESSION_KEY, JSON.stringify({
      bankId: session.bankId,
      mode: session.mode,
      questionIds: session.questions.map((question) => question.id),
      index: session.index,
      selected: session.selected,
      submitted: session.submitted,
      answers: session.answers,
      flagged: session.flagged,
      results: session.results,
      completed: session.completed,
      durationMinutes: session.durationMinutes,
      deadline: session.deadline,
      startedAt: session.startedAt,
    }));
  } catch {
    // 会话存储不可用时，核心刷题功能仍保持可用。
  }
}

function discardSession() {
  clearAdvanceTimer();
  clearExamTimer();
  session = null;
  try { localStorage.removeItem(SESSION_KEY); } catch { /* 存储不可用时无需额外操作。 */ }
}

function isExamSession() {
  return session?.mode === 'exam';
}

function remainingSeconds() {
  if (!session?.deadline) return null;
  return Math.max(0, Math.ceil((new Date(session.deadline).getTime() - Date.now()) / 1000));
}

function formatClock(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = String(Math.floor(total / 60)).padStart(2, '0');
  const rest = String(total % 60).padStart(2, '0');
  return `${minutes}:${rest}`;
}

function sessionBank() {
  return session ? state.banks.find((item) => item.id === session.bankId) : null;
}

function restoreSession() {
  try {
    const saved = JSON.parse(localStorage.getItem(SESSION_KEY));
    const bank = saved && state.banks.find((item) => item.id === saved.bankId);
    const mode = saved?.mode === 'exam' ? 'exam' : 'practice';
    if (!bank || !Array.isArray(saved?.questionIds) || !saved.questionIds.length || !Number.isInteger(saved.index)
      || saved.index < 0 || saved.index >= saved.questionIds.length || !Array.isArray(saved.results)) return;
    const questions = saved.questionIds.map((id) => bank.questions.find((question) => question.id === id));
    if (questions.some((question) => !question)
      || saved.results.length > saved.questionIds.length
      || saved.results.some((result, index) => result.questionId !== saved.questionIds[index])) return;
    const answers = {};
    if (saved.answers && typeof saved.answers === 'object' && !Array.isArray(saved.answers)) {
      for (const question of questions) {
        const value = saved.answers[question.id];
        if (Array.isArray(value)) answers[question.id] = value.map(String).filter((key) => question.options.some((option) => option.key === key));
      }
    }
    const flagged = {};
    if (saved.flagged && typeof saved.flagged === 'object' && !Array.isArray(saved.flagged)) {
      for (const question of questions) if (saved.flagged[question.id] === true) flagged[question.id] = true;
    }
    // 考试会话过期后直接丢弃：继续作答会破坏限时语义。
    if (mode === 'exam' && saved.deadline && new Date(saved.deadline).getTime() <= Date.now() && !saved.completed) {
      localStorage.removeItem(SESSION_KEY);
      return;
    }
    session = {
      ...saved,
      mode,
      questions,
      selected: Array.isArray(saved.selected) ? saved.selected : [],
      answers,
      flagged,
      saving: false,
      correctCount: saved.results.filter((result) => result.correct).length,
      completed: saved.completed === true && saved.results.length === saved.questionIds.length,
    };
    if (mode === 'exam' && !session.completed) startExamTimer();
    if (['#session', '#result'].includes(location.hash)) navigate(session.completed ? 'result' : 'session');
  } catch {
    // 损坏或旧版本的会话数据不影响已保存的学习记录。
  }
}

function routeName() {
  const route = location.hash.replace(/^#\/?/, '') || 'home';
  return ROUTES.has(route) ? route : 'home';
}

function navigate(route) {
  if (routeName() === route) {
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } else {
    location.hash = route;
  }
}

function resumeSession() {
  if (session) navigate(session.completed ? 'result' : 'session');
}

function pageHeader(eyebrow, title, description, actions = '') {
  return `<div class="page-heading"><div><p class="eyebrow">${h(eyebrow)}</p><h1>${h(title)}</h1><p>${h(description)}</p></div>${actions ? `<div class="page-heading-actions">${actions}</div>` : ''}</div>`;
}

function networkBanner() {
  return navigator.onLine ? '' : '<div class="network-banner">当前处于离线状态，刷题、判分和本机保存均可正常使用。</div>';
}

function renderHome() {
  const bank = activeBank();
  const stats = calculateStats(bank, state.records);
  const progress = stats.total ? Math.round((stats.attempted / stats.total) * 100) : 0;
  const chapters = [...new Set(bank.questions.map((question) => question.chapter))];
  const chapterRows = chapters.slice(0, 5).map((chapter) => {
    const chapterBank = { ...bank, questions: bank.questions.filter((question) => question.chapter === chapter) };
    const chapterStats = calculateStats(chapterBank, state.records);
    const percent = chapterStats.total ? Math.round((chapterStats.attempted / chapterStats.total) * 100) : 0;
    return `<button class="chapter-row" data-action="practice-chapter" data-chapter="${h(chapter)}"><div class="chapter-row-top"><span>${h(chapter)}</span><span>${chapterStats.attempted}/${chapterStats.total} 题 <span aria-hidden="true">→</span></span></div><div class="progress-track"><span style="width:${percent}%"></span></div></button>`;
  }).join('');
  const today = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).format(new Date());

  return `<section class="page">
    <div class="welcome-row"><div><p class="eyebrow">YOUR STUDY DESK</p><h1>刷好每一题，进步看得见。</h1><p>认真答好眼前这一题，剩下的交给积累。</p></div><div class="today-chip"><span data-icon="calendar"></span>${h(today)}</div></div>
    <div class="hero-card"><div class="hero-content">
      <div class="hero-label"><span data-icon="spark"></span>${session ? `上次练到第 ${session.index + 1} 题` : '当前题库'}</div>
      <h2>${h(bank.title)}</h2>
      <p><span class="hero-bank-name">${stats.total} 道题</span> · ${chapters.length} 个章节 · 随时随地，刷几道</p>
      <div class="hero-bottom">${session ? `<button class="button large" data-action="resume-session">继续上次刷题<span data-icon="arrow"></span></button>` : `<button class="button large" data-action="quick-start">${stats.attempted ? '开始刷题' : '开始第一题'}<span data-icon="arrow"></span></button>`}<div class="hero-progress"><div class="hero-progress-label"><span>题库完成度</span><strong>${stats.attempted}/${stats.total}</strong></div><div class="progress-track"><span style="width:${progress}%"></span></div></div></div>
    </div></div>
    <div class="stat-grid">
      <div class="card stat-card"><span class="stat-icon lime" data-icon="check"></span><div><strong class="stat-value">${stats.attempted}</strong><span class="stat-label">已刷题目</span></div></div>
      <div class="card stat-card"><span class="stat-icon" data-icon="target"></span><div><strong class="stat-value">${stats.accuracy}%</strong><span class="stat-label">最近作答正确率</span></div></div>
      <div class="card stat-card"><span class="stat-icon red" data-icon="wrong"></span><div><strong class="stat-value">${stats.wrong}</strong><span class="stat-label">待攻克错题</span></div></div>
      <div class="card stat-card"><span class="stat-icon orange" data-icon="bookmark"></span><div><strong class="stat-value">${stats.favorites}</strong><span class="stat-label">收藏题目</span></div></div>
    </div>
    <div class="home-grid">
      <section class="card panel"><div class="panel-title"><h3>按章节练习</h3><button class="link-button small muted" data-route="practice">全部章节 <span aria-hidden="true">→</span></button></div><div class="chapter-list">${chapterRows || '<p class="muted">暂无章节信息</p>'}</div></section>
      <section class="card panel"><div class="panel-title"><h3>针对练习</h3><span class="tag">提分从这里开始</span></div><div class="quick-list">
        <button class="quick-action" data-action="review-all" data-mode="wrong"><span data-icon="wrong"></span><span><strong>错题重刷</strong><small>${stats.wrong} 道错题等待攻克</small></span><span data-icon="chevron"></span></button>
        <button class="quick-action" data-action="review-all" data-mode="favorites"><span data-icon="bookmark"></span><span><strong>收藏练习</strong><small>${stats.favorites} 道重点题已收藏</small></span><span data-icon="chevron"></span></button>
        <button class="quick-action" data-action="review-all" data-mode="unseen"><span data-icon="unseen"></span><span><strong>探索新题</strong><small>${stats.total - stats.attempted} 道题还未作答</small></span><span data-icon="chevron"></span></button>
      </div></section>
    </div>
  </section>`;
}

function sessionOptions(settings = state.settings, override = {}) {
  const chapter = override.chapter ?? settings.chapter;
  const limit = override.limit ?? settings.limit;
  return {
    mode: override.mode || settings.mode,
    chapter: chapter === 'all' ? undefined : chapter,
    order: override.order || settings.order,
    // 核心组卷函数只接受正数 limit；界面中的 0 表示不截断题目。
    limit: limit > 0 ? limit : undefined,
  };
}

function eligibleQuestions(override = {}) {
  return buildSession(activeBank(), sessionOptions(state.settings, override), state.records);
}

function renderResumeStrip() {
  if (!session) return '';
  const bank = sessionBank();
  const label = isExamSession() ? '有一场考试还没交卷' : '有一轮练习还没结束';
  const position = `第 ${session.index + 1} / ${session.questions.length} 题`;
  const detail = isExamSession()
    ? `${position} · 剩余 ${formatClock(remainingSeconds() ?? 0)} · ${h(bank?.title || '当前题库')}`
    : `${position} · ${h(bank?.title || '当前题库')}`;
  return `<button class="resume-strip" data-action="resume-session"><span data-icon="clock"></span><span><strong>${label}</strong><small>${detail}</small></span><span data-icon="chevron"></span></button>`;
}

function renderPracticeSetup(bank, settings, chapters) {
  const chapterOptions = ['<option value="all">全部章节</option>', ...chapters.map((chapter) => `<option value="${h(chapter)}" ${settings.chapter === chapter ? 'selected' : ''}>${h(chapter)}</option>`)].join('');
  const count = eligibleQuestions({ limit: 0 }).length;
  const countAfterLimit = settings.limit > 0 ? Math.min(count, settings.limit) : count;
  const modes = [
    ['all', 'layers', '全部题目', `${bank.questions.length} 题可刷`],
    ['unseen', 'unseen', '未做题', '优先探索新内容'],
    ['wrong', 'wrong', '错题重刷', '攻克薄弱知识点'],
    ['favorites', 'bookmark', '收藏题', '复习标记的重点'],
  ];
  return `<div class="card setup-panel">
    <div class="setting-group"><div class="setting-label">练习章节<small>${h(bank.title)}</small></div><div class="select-wrap"><select id="setup-chapter" aria-label="练习章节">${chapterOptions}</select><span data-icon="down"></span></div></div>
    <div class="setting-group"><div class="setting-label">练习范围</div><div class="mode-grid">${modes.map(([value, iconName, title, note]) => `<button class="mode-option ${settings.mode === value ? 'selected' : ''}" data-action="setup-mode" data-value="${value}"><span data-icon="${iconName}"></span><span><strong>${title}</strong><small>${note}</small></span></button>`).join('')}</div></div>
    <div class="setting-group"><div class="setting-label">出题顺序</div><div class="segmented"><button class="${settings.order === 'sequence' ? 'selected' : ''}" data-action="setup-order" data-value="sequence">顺序出题</button><button class="${settings.order === 'random' ? 'selected' : ''}" data-action="setup-order" data-value="random">随机出题</button></div></div>
    <div class="setting-group"><div class="setting-label">本轮题量</div><div class="segmented">${[10, 20, 50, 0].map((limit) => `<button class="${settings.limit === limit ? 'selected' : ''}" data-action="setup-limit" data-value="${limit}">${limit || '全部'}</button>`).join('')}</div></div>
  </div>
  <aside class="card setup-summary"><div class="summary-top"><p class="eyebrow">YOUR SESSION</p><h3>本轮练习</h3><p>答对自动进入下一题，答错显示正确答案并进入错题集。</p></div><div class="summary-body">
    <div class="summary-line"><span>练习范围</span><strong>${MODE_LABELS[settings.mode]}</strong></div>
    <div class="summary-line"><span>出题方式</span><strong>${settings.order === 'random' ? '随机出题' : '顺序出题'}</strong></div>
    <div class="summary-count"><strong>${countAfterLimit}</strong><span>道题已就绪</span></div>
    <div class="summary-line"><span>答题记录</span><strong>自动保存在本机</strong></div>
    <button class="button primary large block" data-action="start-session" ${countAfterLimit ? '' : 'disabled'}>开始练习<span data-icon="arrow"></span></button>
    <div class="local-mini"><span data-icon="check"></span>无需网络，无需登录</div>
  </div></aside>`;
}

function renderExamSetup(bank, settings, chapters) {
  const available = countQuestions(bank, { chapter: settings.examChapter, type: settings.examType });
  const total = available.total;
  const count = settings.examCount > 0 ? Math.min(settings.examCount, total) : total;
  const chapterOptions = ['<option value="all">全部章节</option>', ...chapters.map((chapter) => `<option value="${h(chapter)}" ${settings.examChapter === chapter ? 'selected' : ''}>${h(chapter)}</option>`)].join('');
  const types = [['all', '全部题型'], ['single', '单选题'], ['multiple', '多选题'], ['truefalse', '判断题']];
  // 题量档位固定显示，另给一个自定义输入框，避免题库较小时可选档位太少。
  const customCount = settings.examCount > 0 && !EXAM_COUNT_OPTIONS.includes(settings.examCount) && settings.examCount <= total ? settings.examCount : '';
  const shortage = settings.examCount > total ? `题库在这个范围内只有 ${total} 题，将按 ${total} 题组卷。` : '';
  return `<div class="card setup-panel">
    <div class="setting-group"><div class="setting-label">考试范围<small>${h(bank.title)}</small></div><div class="select-wrap"><select id="exam-chapter" aria-label="考试章节">${chapterOptions}</select><span data-icon="down"></span></div></div>
    <div class="setting-group"><div class="setting-label">题型</div><div class="segmented">${types.map(([value, label]) => `<button class="${settings.examType === value ? 'selected' : ''}" data-action="setup-exam-type" data-value="${value}">${label}</button>`).join('')}</div></div>
    <div class="setting-group"><div class="setting-label">题量<small>可选 ${total} 题</small></div><div class="segmented">${EXAM_COUNT_OPTIONS.map((option) => `<button class="${settings.examCount === option ? 'selected' : ''}" data-action="setup-exam-count" data-value="${option}">${option || '全部'}</button>`).join('')}</div><label class="custom-count"><span>自定义题量</span><input type="number" id="exam-count-input" inputmode="numeric" min="1" max="${Math.max(1, total)}" step="1" placeholder="${Math.min(20, Math.max(1, total))}" value="${customCount}" aria-label="自定义题量"><span>题</span></label>${shortage ? `<p class="setting-note">${shortage}</p>` : ''}</div>
    <div class="setting-group"><div class="setting-label">考试时长</div><div class="segmented">${EXAM_MINUTE_OPTIONS.map((minutes) => `<button class="${settings.examMinutes === minutes ? 'selected' : ''}" data-action="setup-exam-minutes" data-value="${minutes}">${minutes} 分钟</button>`).join('')}</div></div>
  </div>
  <aside class="card setup-summary"><div class="summary-top"><p class="eyebrow">YOUR EXAM</p><h3>本场考试</h3><p>作答期间不显示答案，交卷后统一判分。</p></div><div class="summary-body">
    <div class="summary-line"><span>考试范围</span><strong>${settings.examChapter === 'all' ? '全部章节' : h(settings.examChapter)}</strong></div>
    <div class="summary-line"><span>题型</span><strong>${settings.examType === 'all' ? '全部题型' : TYPE_LABELS[settings.examType]}</strong></div>
    <div class="summary-line"><span>限时</span><strong>${settings.examMinutes} 分钟</strong></div>
    <div class="summary-count"><strong>${count}</strong><span>道题已就绪</span></div>
    <div class="summary-line"><span>交卷方式</span><strong>手动交卷或到时自动交卷</strong></div>
    <button class="button primary large block" data-action="start-exam" ${count ? '' : 'disabled'}>开始考试<span data-icon="arrow"></span></button>
    <div class="local-mini"><span data-icon="check"></span>无需网络，无需登录</div>
  </div></aside>`;
}

function renderPractice() {
  const bank = activeBank();
  const settings = state.settings;
  const chapters = [...new Set(bank.questions.map((question) => question.chapter))];
  if (settings.chapter !== 'all' && !chapters.includes(settings.chapter)) settings.chapter = 'all';
  if (settings.examChapter !== 'all' && !chapters.includes(settings.examChapter)) settings.examChapter = 'all';
  const examMode = settings.sessionMode === 'exam';
  const description = examMode ? '按考试方式组卷，限时作答，交卷后统一判分。' : '选好范围，剩下的交给专注。';
  const switcher = `<div class="segmented session-mode-switch" role="tablist" aria-label="模式">
    <button role="tab" aria-selected="${!examMode}" class="${examMode ? '' : 'selected'}" data-action="setup-session-mode" data-value="practice">练习模式</button>
    <button role="tab" aria-selected="${examMode}" class="${examMode ? 'selected' : ''}" data-action="setup-session-mode" data-value="exam">考试模式</button>
  </div>`;

  return `<section class="page">
    ${pageHeader(examMode ? 'EXAM' : 'PRACTICE', examMode ? '准备考试' : '准备开刷', description, `<button class="button secondary" data-route="banks"><span data-icon="library"></span><span class="button-label-optional">切换题库</span></button>`)}
    ${renderResumeStrip()}
    ${switcher}
    <div class="setup-grid">${examMode ? renderExamSetup(bank, settings, chapters) : renderPracticeSetup(bank, settings, chapters)}</div>
  </section>`;
}

function currentQuestion() {
  return session?.questions[session.index];
}

function optionKeyLabel(question, option) {
  if (question.type !== 'truefalse') return h(option.key);
  return option.key === 'T' ? '✓' : option.key === 'F' ? '×' : h(option.key);
}

function renderExamSession(bank, question) {
  const answeredCount = session.questions.filter((item) => (session.answers[item.id] || []).length > 0).length;
  const selected = session.answers[question.id] || [];
  const flagged = session.flagged[question.id] === true;
  const seconds = remainingSeconds();
  const urgent = seconds !== null && seconds <= 300;
  const progress = Math.round((answeredCount / session.questions.length) * 100);
  const multipleHint = question.type === 'multiple' ? '多选题，选出所有正确答案' : question.type === 'truefalse' ? '判断以下说法是否正确' : '单选题，选择一个正确答案';
  const options = question.options.map((option) => {
    const isSelected = selected.includes(option.key);
    return `<button class="option ${question.type === 'multiple' ? 'multiple' : ''} ${isSelected ? 'selected' : ''}" data-option="${h(option.key)}" aria-pressed="${isSelected}"><span class="option-key">${optionKeyLabel(question, option)}</span><span class="option-text">${h(option.text)}</span><span class="option-state"></span></button>`;
  }).join('');
  const sheet = session.questions.map((item, index) => {
    const answered = (session.answers[item.id] || []).length > 0;
    const classes = ['sheet-item', index === session.index ? 'current' : '', answered ? 'answered' : '', session.flagged[item.id] ? 'flagged' : ''].filter(Boolean).join(' ');
    return `<button class="${classes}" data-action="exam-jump" data-index="${index}" aria-label="第 ${index + 1} 题${answered ? '，已作答' : '，未作答'}">${index + 1}</button>`;
  }).join('');
  const isFirst = session.index === 0;
  const isLast = session.index === session.questions.length - 1;

  return `<section class="page session-page exam-session">
    <div class="session-header"><button class="icon-button" data-action="exit-session" aria-label="退出考试"><span data-icon="back"></span></button><div class="session-progress"><div class="session-progress-top"><strong>第 ${session.index + 1} / ${session.questions.length} 题</strong><span class="exam-clock ${urgent ? 'urgent' : ''}" id="exam-clock"><span data-icon="clock"></span>${formatClock(seconds ?? 0)}</span></div><div class="progress-track"><span style="width:${progress}%"></span></div></div><button class="icon-button ${flagged ? 'active' : ''}" data-action="toggle-flag" aria-label="${flagged ? '取消标记' : '标记本题'}"><span data-icon="bookmark"></span></button></div>
    <article class="card question-card">
      <div class="question-meta"><span class="tag type">${TYPE_LABELS[question.type]}</span><span class="tag">${h(question.chapter)}</span>${flagged ? '<span class="tag flagged-tag">已标记</span>' : ''}</div>
      <p class="question-instruction">${multipleHint}</p>
      <div class="question-stem">${h(question.stem)}</div>
      <div class="option-list">${options}</div>
    </article>
    <div class="card exam-sheet"><div class="exam-sheet-head"><strong>答题卡</strong><span>已答 ${answeredCount} / ${session.questions.length}</span></div><div class="sheet-grid">${sheet}</div></div>
    <div class="session-footer"><button class="button secondary" data-action="exam-prev" ${isFirst ? 'disabled' : ''}>上一题</button>${isLast ? `<button class="button primary large" data-action="submit-exam" ${session.saving ? 'disabled' : ''}>${session.saving ? '正在交卷…' : '交卷'}<span data-icon="check"></span></button>` : `<button class="button primary large" data-action="exam-next">下一题<span data-icon="arrow"></span></button>`}</div>
  </section>`;
}

function renderSession() {
  if (!session || session.completed || !currentQuestion()) return renderPractice();
  const bank = sessionBank();
  if (!bank) return renderPractice();
  const question = currentQuestion();
  if (isExamSession()) return renderExamSession(bank, question);
  const record = recordFor(bank.id, question.id);
  const progress = Math.round(((session.index + (session.submitted ? 1 : 0)) / session.questions.length) * 100);
  const result = session.submitted ? gradeAnswer(question, session.selected) : null;
  const multipleHint = question.type === 'multiple' ? '多选题，选出所有正确答案' : question.type === 'truefalse' ? '判断以下说法是否正确' : '单选题，选择一个正确答案';
  const options = question.options.map((option) => {
    const selected = session.selected.includes(option.key);
    const isAnswer = question.answer.includes(option.key);
    let className = selected ? 'selected' : '';
    if (session.submitted) {
      if (isAnswer) className = 'correct';
      if (selected && !isAnswer) className = 'incorrect';
    }
    const stateIcon = session.submitted && isAnswer ? icon('check') : session.submitted && selected && !isAnswer ? icon('wrong') : '';
    return `<button class="option ${question.type === 'multiple' ? 'multiple' : ''} ${className}" data-option="${h(option.key)}" aria-pressed="${selected}" ${session.submitted || session.saving ? 'disabled' : ''}><span class="option-key">${optionKeyLabel(question, option)}</span><span class="option-text">${h(option.text)}</span><span class="option-state">${stateIcon}</span></button>`;
  }).join('');
  const answerPanel = session.submitted ? `<div class="answer-panel ${result.correct ? 'correct' : 'incorrect'}"><div class="answer-result"><span data-icon="${result.correct ? 'check' : 'wrong'}"></span>${result.correct ? '回答正确，即将进入下一题' : '回答错误，已加入错题集'}</div><p>正确答案：<strong>${question.answer.map(h).join('、')}</strong>${result.correct ? '' : `　你的答案：<strong>${result.selected.map(h).join('、') || '未作答'}</strong>`}</p>${question.analysis ? `<p class="answer-analysis">${h(question.analysis)}</p>` : '<p class="answer-analysis">本题暂无解析，记住正确答案即可。</p>'}</div>` : '';

  return `<section class="page session-page">
    <div class="session-header"><button class="icon-button" data-action="exit-session" aria-label="退出本轮"><span data-icon="back"></span></button><div class="session-progress"><div class="session-progress-top"><strong>第 ${session.index + 1} / ${session.questions.length} 题</strong><span>本轮答对 ${session.correctCount} 题</span></div><div class="progress-track"><span style="width:${progress}%"></span></div></div><button class="icon-button ${record.favorite ? 'active' : ''}" data-action="toggle-favorite" aria-label="${record.favorite ? '取消收藏' : '收藏本题'}"><span data-icon="bookmark"></span></button></div>
    <article class="card question-card">
      <div class="question-meta"><span class="tag type">${TYPE_LABELS[question.type]}</span><span class="tag">${h(question.chapter)}</span>${question.tags.slice(0, 2).map((tag) => `<span class="tag">${h(tag)}</span>`).join('')}</div>
      <p class="question-instruction">${multipleHint}</p>
      <div class="question-stem">${h(question.stem)}</div>
      <div class="option-list">${options}</div>
      ${answerPanel}
    </article>
    <div class="session-footer"><span class="hint keyboard-hint"><kbd>1–9</kbd> 选择　<kbd>Enter</kbd> ${session.submitted ? '下一题' : '提交'}</span>${session.submitted ? `<button class="button primary large" data-action="next-question">${session.index === session.questions.length - 1 ? '查看本轮结果' : '下一题'}<span data-icon="arrow"></span></button>` : `<button class="button primary large" data-action="submit-answer" ${session.selected.length && !session.saving ? '' : 'disabled'}>${session.saving ? '正在保存…' : '确认答案'}<span data-icon="check"></span></button>`}</div>
  </section>`;
}

function renderExamReview() {
  const wrongResults = session.results.filter((result) => !result.correct);
  if (!wrongResults.length) return '';
  const cards = wrongResults.map((result, index) => {
    const question = session.questions.find((item) => item.id === result.questionId);
    if (!question) return '';
    const yourAnswer = result.selected.length ? result.selected.map(h).join('、') : '未作答';
    const optionLines = question.options.map((option) => {
      const isAnswer = question.answer.includes(option.key);
      const isSelected = result.selected.includes(option.key);
      const classes = ['review-option', isAnswer ? 'correct' : '', isSelected && !isAnswer ? 'incorrect' : ''].filter(Boolean).join(' ');
      return `<li class="${classes}"><span class="option-key">${optionKeyLabel(question, option)}</span><span>${h(option.text)}</span></li>`;
    }).join('');
    return `<article class="card review-card">
      <div class="review-card-head"><span class="tag type">${TYPE_LABELS[question.type]}</span><span class="tag">${h(question.chapter)}</span><span class="review-index">错题 ${String(index + 1).padStart(2, '0')}</span></div>
      <div class="review-stem">${h(question.stem)}</div>
      <ul class="review-options">${optionLines}</ul>
      <div class="review-answer"><span>正确答案：<strong>${question.answer.map(h).join('、')}</strong></span><span>你的答案：<strong class="your-wrong">${yourAnswer}</strong></span></div>
      ${question.analysis ? `<p class="review-analysis">${h(question.analysis)}</p>` : ''}
    </article>`;
  }).join('');
  return `<section class="exam-review"><h2>错题回顾</h2><p class="muted">以下 ${wrongResults.length} 道题已加入错题集，可以随时重刷。</p><div class="review-list">${cards}</div></section>`;
}

function renderResult() {
  if (!session?.completed) return renderPractice();
  const exam = isExamSession();
  const total = session.results.length;
  const correct = session.results.filter((result) => result.correct).length;
  const wrong = total - correct;
  const score = total ? Math.round((correct / total) * 100) : 0;
  const unanswered = session.results.filter((result) => result.unanswered).length;
  const message = score === 100 ? '满分通过，漂亮！' : score >= 80 ? '状态不错，继续加油！' : score >= 60 ? '已经完成，错题再巩固一下。' : '别灰心，弄懂错题就是进步。';
  const title = exam ? '考试已交卷' : '本轮刷题完成';
  const eyebrow = exam ? 'EXAM COMPLETE' : 'SESSION COMPLETE';
  const stats = exam
    ? `<div><strong>${total}</strong><span>试卷题目</span></div><div><strong>${correct}</strong><span>回答正确</span></div><div><strong>${wrong}</strong><span>答错题目</span></div><div><strong>${unanswered}</strong><span>未作答</span></div>`
    : `<div><strong>${total}</strong><span>完成题目</span></div><div><strong>${correct}</strong><span>回答正确</span></div><div><strong>${wrong}</strong><span>待看错题</span></div>`;
  const actions = exam
    ? `${wrong ? '<button class="button primary" data-action="retry-wrong">重刷本场错题<span data-icon="arrow"></span></button>' : ''}<button class="button secondary" data-action="retry-session">再考一场</button><button class="button ghost" data-route="home">返回首页</button>`
    : `${wrong ? '<button class="button primary" data-action="retry-wrong">重刷本轮错题<span data-icon="arrow"></span></button>' : ''}<button class="button secondary" data-action="retry-session">再刷一轮</button><button class="button ghost" data-route="home">返回首页</button>`;
  return `<section class="page result-page"><div class="card result-card">
    <div class="result-badge"><span data-icon="trophy"></span></div><p class="eyebrow">${eyebrow}</p><h1>${title}</h1><p class="muted">${message}</p>
    <div class="score-ring" style="--score:${score}%"><div class="score-value"><strong>${score}</strong><span>${exam ? '考试得分' : '本轮得分'}</span></div></div>
    <div class="result-stats ${exam ? 'four' : ''}">${stats}</div>
    <div class="result-actions">${actions}</div>
  </div>${exam ? renderExamReview() : ''}</section>`;
}

function reviewQuestions(mode) {
  const bank = activeBank();
  return bank.questions.filter((question) => {
    const record = recordFor(bank.id, question.id);
    return mode === 'wrong' ? record.lastCorrect === false : record.favorite === true;
  });
}

/** 按章节或题型给错题/收藏分组，组内保持题库原有顺序。 */
function groupReviewQuestions(questions, groupBy) {
  const groups = new Map();
  questions.forEach((question) => {
    const label = groupBy === 'type' ? (TYPE_LABELS[question.type] || '其他题型') : (question.chapter || '未分类');
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(question);
  });
  const typeOrder = ['单选题', '多选题', '判断题'];
  return [...groups.entries()]
    .sort((first, second) => (groupBy === 'type' ? typeOrder.indexOf(first[0]) - typeOrder.indexOf(second[0]) : 0))
    .map(([label, items]) => ({ label, questions: items }));
}

function renderReviewCard(bank, question, index) {
  const record = recordFor(bank.id, question.id);
  const lastAnswer = record.lastAnswer.join('、') || '未作答';
  return `<article class="card review-card"><div class="review-card-head"><span class="tag type">${TYPE_LABELS[question.type]}</span><span class="tag">${h(question.chapter)}</span><span class="review-index">NO. ${String(index + 1).padStart(2, '0')}</span><button class="icon-button ${record.favorite ? 'active' : ''}" data-action="toggle-record-favorite" data-question-id="${h(question.id)}" aria-label="${record.favorite ? '取消收藏' : '收藏'}"><span data-icon="bookmark"></span></button></div><div class="review-stem">${h(question.stem)}</div><div class="review-answer"><span>正确答案：<strong>${question.answer.map(h).join('、')}</strong></span>${reviewTab === 'wrong' ? `<span>你的答案：<strong class="your-wrong">${h(lastAnswer)}</strong></span>` : ''}<span>累计作答 ${record.attempts} 次</span></div><div class="review-card-foot"><small>${question.analysis ? h(question.analysis.slice(0, 70)) + (question.analysis.length > 70 ? '…' : '') : '暂无解析'}</small><button class="button secondary" data-action="review-single" data-question-id="${h(question.id)}">重刷本题</button></div></article>`;
}

function renderReview() {
  const bank = activeBank();
  const wrongCount = reviewQuestions('wrong').length;
  const favoriteCount = reviewQuestions('favorites').length;
  const questions = reviewQuestions(reviewTab);
  const groupBy = state.settings.reviewGroup === 'type' ? 'type' : 'chapter';
  const groups = groupReviewQuestions(questions, groupBy);
  reviewGroups = groups;
  // 每组一个可折叠的小节，组内题号从 1 重新计数，标题上标出该组题数。
  const sections = groups.map((group, groupIndex) => `<details class="review-group" open><summary><span class="review-group-name">${h(group.label)}</span><span class="review-group-count">${group.questions.length} 题</span><button class="button secondary group-practice" data-action="review-group-practice" data-group-index="${groupIndex}">重刷本组</button></summary><div class="review-list">${group.questions.map((question, index) => renderReviewCard(bank, question, index)).join('')}</div></details>`).join('');
  const empty = reviewTab === 'wrong'
    ? ['check', '暂时没有错题', '保持得不错！去刷新题，或回顾收藏的重点题。']
    : ['bookmark', '还没有收藏题目', '刷题时点击右上角的书签，就能把重点题放进这里。'];
  return `<section class="page">
    ${pageHeader('REVIEW', '错题与收藏', '错过一次的题，不要再错过第二次。', `<button class="button primary" data-action="review-all" data-mode="${reviewTab}" ${questions.length ? '' : 'disabled'}>开始重刷<span data-icon="arrow"></span></button>`)}
    <div class="review-tabs"><button class="${reviewTab === 'wrong' ? 'active' : ''}" data-action="review-tab" data-value="wrong">错题本 · ${wrongCount}</button><button class="${reviewTab === 'favorites' ? 'active' : ''}" data-action="review-tab" data-value="favorites">收藏夹 · ${favoriteCount}</button></div>
    ${questions.length ? `<div class="review-toolbar"><span class="review-toolbar-label">分组方式</span><div class="segmented review-group-switch"><button class="${groupBy === 'chapter' ? 'selected' : ''}" data-action="setup-review-group" data-value="chapter">按章节</button><button class="${groupBy === 'type' ? 'selected' : ''}" data-action="setup-review-group" data-value="type">按题型</button></div></div>${sections}` : `<div class="empty-state"><div class="empty-icon"><span data-icon="${empty[0]}"></span></div><h3>${empty[1]}</h3><p>${empty[2]}</p><button class="button secondary" data-route="practice">去刷题</button></div>`}
  </section>`;
}

function renderBanks() {
  const cards = state.banks.map((bank) => {
    const stats = calculateStats(bank, state.records);
    const active = bank.id === state.activeBankId;
    return `<article class="card bank-card ${active ? 'active' : ''}"><div class="bank-card-top"><span class="bank-symbol" data-icon="library"></span>${active ? '<span class="active-badge">正在使用</span>' : ''}</div><h3>${h(bank.title)}</h3><p class="bank-description">${h(bank.description || bank.subject || '暂无题库说明')}</p><div class="bank-meta"><span><span data-icon="layers"></span>${bank.questions.length} 道题</span><span><span data-icon="check"></span>已刷 ${stats.attempted} 题</span><span>v${h(bank.version)}</span></div><div class="bank-card-actions">${active ? `<button class="button soft" data-route="practice">开始刷题<span data-icon="arrow"></span></button>` : `<button class="button secondary" data-action="switch-bank" data-bank-id="${h(bank.id)}">使用此题库</button>`}<button class="icon-button" data-action="export-bank" data-bank-id="${h(bank.id)}" aria-label="导出题库"><span data-icon="download"></span></button>${state.banks.length > 1 ? `<button class="icon-button delete-bank" data-action="delete-bank" data-bank-id="${h(bank.id)}" aria-label="删除题库"><span data-icon="trash"></span></button>` : ''}</div></article>`;
  }).join('');
  return `<section class="page">
    ${pageHeader('QUESTION BANK', '我的题库', '题库保存在本机，可随时导入、导出与切换。', `<button class="button primary" data-action="import-bank"><span data-icon="upload"></span>导入题库</button>`)}
    <div class="bank-grid">${cards}</div>
    <div class="card import-panel"><div class="drop-zone" id="drop-zone"><span data-icon="upload"></span><h3>把题库文件拖到这里</h3><p>支持 Word（.docx）、带文字层的 PDF、纯文本和 JSON，单个文件不超过 30 MB</p><button class="button secondary" data-action="import-bank">选择题库文件</button></div><div class="template-row"><span>识别后会先展示题数与预览，确认后才入库；扫描图片版 PDF 需要先做 OCR。</span><a href="./data/question-bank-template.json" download><span data-icon="file"></span>下载题库格式模板</a></div></div>
  </section>`;
}

function render() {
  if (!state) return;
  const route = routeName();
  const pages = { home: renderHome, practice: renderPractice, session: renderSession, result: renderResult, review: renderReview, banks: renderBanks };
  app.innerHTML = networkBanner() + pages[route]();
  const activeRoute = ['session', 'result'].includes(route) ? 'practice' : route;
  document.querySelectorAll('.nav-item[data-route]').forEach((button) => {
    button.classList.toggle('active', button.dataset.route === activeRoute);
  });
  const titles = { home: '首页', practice: '开始刷题', session: '正在刷题', result: '本轮结果', review: '错题与收藏', banks: '我的题库' };
  document.title = `${titles[route]} · shua`;
  hydrateIcons(app);
}

function startQuestions(questions, bankId = activeBank().id) {
  if (!questions.length) {
    notify('这个范围内暂时没有可刷的题。', 'error');
    return;
  }
  clearAdvanceTimer();
  clearExamTimer();
  session = {
    bankId,
    mode: 'practice',
    questions: [...questions],
    index: 0,
    selected: [],
    submitted: false,
    answers: {},
    flagged: {},
    durationMinutes: null,
    deadline: null,
    correctCount: 0,
    results: [],
    completed: false,
    startedAt: new Date().toISOString(),
  };
  saveSession();
  navigate('session');
}

function startExam() {
  const settings = state.settings;
  let paper;
  try {
    paper = buildExamPaper(activeBank(), {
      chapter: settings.examChapter,
      type: settings.examType,
      count: settings.examCount,
      durationMinutes: settings.examMinutes,
    });
  } catch (error) {
    notify(error.message || '这个范围内没有可组卷的题目。', 'error');
    return;
  }
  clearAdvanceTimer();
  clearExamTimer();
  const startedAt = new Date();
  session = {
    bankId: activeBank().id,
    mode: 'exam',
    questions: paper.questions,
    index: 0,
    selected: [],
    submitted: false,
    answers: {},
    flagged: {},
    durationMinutes: paper.durationMinutes,
    deadline: new Date(startedAt.getTime() + paper.durationMinutes * 60000).toISOString(),
    correctCount: 0,
    results: [],
    completed: false,
    startedAt: startedAt.toISOString(),
  };
  saveSession();
  navigate('session');
  startExamTimer();
}

function startExamTimer() {
  clearExamTimer();
  if (!session || session.completed) return;
  examTimer = setInterval(() => {
    if (!session || session.completed || !isExamSession()) {
      clearExamTimer();
      return;
    }
    const seconds = remainingSeconds();
    if (seconds !== null && seconds <= 0) {
      clearExamTimer();
      notify('考试时间到，已自动交卷。');
      submitExam(true);
      return;
    }
    const clock = document.querySelector('#exam-clock');
    if (clock) {
      clock.lastChild.textContent = formatClock(seconds ?? 0);
      clock.classList.toggle('urgent', (seconds ?? 0) <= 300);
    }
  }, 1000);
}

function goToQuestion(index) {
  if (!session || index < 0 || index >= session.questions.length) return;
  clearAdvanceTimer();
  session.index = index;
  session.selected = [];
  session.submitted = false;
  saveSession();
  navigate('session');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function advanceOrFinish() {
  if (!session?.submitted) return;
  if (session.index >= session.questions.length - 1) {
    session.completed = true;
    saveSession();
    navigate('result');
  } else {
    goToQuestion(session.index + 1);
  }
}

/** 练习模式：答对后展示片刻再自动进入下一题。 */
function scheduleAdvance() {
  clearAdvanceTimer();
  advanceTimer = setTimeout(() => {
    advanceTimer = null;
    // 用户可能已退出或切到别的页面，确认仍是同一局再跳转。
    if (!session || session.completed || !session.submitted || isExamSession()) return;
    advanceOrFinish();
  }, AUTO_ADVANCE_MS);
}

async function submitAnswer() {
  if (!session || session.submitted || session.saving || !session.selected.length) return;
  const answeringSession = session;
  const question = currentQuestion();
  const step = resolvePracticeStep(answeringSession.questions, answeringSession.index, answeringSession.selected);
  const result = gradeAnswer(question, answeringSession.selected);
  const answeredAt = new Date().toISOString();
  answeringSession.saving = true;
  render();
  const saved = await commitState((candidate) => {
    applyAttempt(candidate.records, answeringSession.bankId, question, answeringSession.selected, answeredAt);
  });
  answeringSession.saving = false;
  // 等待锁期间若用户已退出或开始新一局，只保留答题记录，不修改新的会话。
  if (session !== answeringSession) return;
  if (!saved) {
    render();
    return;
  }
  answeringSession.submitted = true;
  answeringSession.correctCount += result.correct ? 1 : 0;
  answeringSession.results.push({ questionId: question.id, ...result });
  saveSession();
  render();
  if (step.advance) scheduleAdvance();
}

async function submitExam(auto = false) {
  if (!session || !isExamSession() || session.completed || session.saving) return;
  const examSession = session;
  examSession.saving = true;
  clearExamTimer();
  render();
  const graded = scoreExam(examSession.questions, examSession.answers);
  const answeredAt = new Date().toISOString();
  const saved = await commitState((candidate) => {
    for (const result of graded.results) {
      const question = examSession.questions.find((item) => item.id === result.questionId);
      if (question) applyAttempt(candidate.records, examSession.bankId, question, result.selected, answeredAt);
    }
  });
  examSession.saving = false;
  if (session !== examSession) return;
  if (!saved) {
    startExamTimer();
    render();
    return;
  }
  examSession.results = graded.results.map((result) => ({ ...result }));
  examSession.correctCount = graded.correct;
  examSession.completed = true;
  saveSession();
  if (auto) navigate('result');
  else {
    navigate('result');
    notify(`已交卷，得分 ${graded.score} 分。`);
  }
}

async function toggleFavorite(bankId, questionId) {
  const key = makeRecordKey(bankId, questionId);
  let favorite;
  const saved = await commitState((candidate) => {
    const record = candidate.records[key] || blankRecord();
    favorite = !record.favorite;
    candidate.records[key] = { ...record, favorite };
  });
  if (!saved) return false;
  notify(favorite ? '已加入收藏夹。' : '已取消收藏。');
  return true;
}

function showConfirm({ title, message, confirmText = '确认', onConfirm }) {
  document.querySelector('#confirm-title').textContent = title;
  document.querySelector('#confirm-message').textContent = message;
  document.querySelector('#confirm-button').textContent = confirmText;
  confirmCallback = onConfirm;
  confirmDialog.showModal();
}

function closeConfirm() {
  confirmDialog.close();
  confirmCallback = null;
}

function notify(message, type = 'success') {
  clearTimeout(toastTimer);
  const region = document.querySelector('#toast-region');
  region.innerHTML = `<div class="toast ${type === 'error' ? 'error' : ''}"><span data-icon="${type === 'error' ? 'alert' : 'check'}"></span><span>${h(message)}</span></div>`;
  hydrateIcons(region);
  toastTimer = setTimeout(() => { region.innerHTML = ''; }, 3200);
}

function downloadText(content, filename, type = 'application/json;charset=utf-8') {
  if (NATIVE?.saveText) {
    NATIVE.saveText(filename, type, content).catch((error) => notify(error.message || '文件导出失败。', 'error'));
    return;
  }
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadJson(data, filename) {
  downloadText(JSON.stringify(data, null, 2), filename);
}

function exportBackup() {
  downloadJson({ app: BACKUP_APP, schemaVersion: 1, exportedAt: new Date().toISOString(), data: state }, `shua-学习备份-${new Date().toISOString().slice(0, 10)}.json`);
  notify('学习备份已导出，请妥善保存。');
}

async function addBank(bank) {
  const existing = state.banks.findIndex((item) => item.id === bank.id);
  const apply = async () => {
    let updated = existing >= 0;
    const saved = await commitState((candidate) => {
      const latestIndex = candidate.banks.findIndex((item) => item.id === bank.id);
      updated = latestIndex >= 0;
      if (latestIndex >= 0) candidate.banks.splice(latestIndex, 1, bank);
      else candidate.banks.push(bank);
      candidate.activeBankId = bank.id;
      candidate.settings.chapter = 'all';
    });
    if (!saved) return;
    discardSession();
    navigate('banks');
    notify(updated ? '题库已更新，原有答题记录已保留。' : `已导入《${bank.title}》。`);
  };
  if (existing >= 0) {
    showConfirm({
      title: '更新同 ID 题库？',
      message: `已存在 ID 为“${bank.id}”的题库。更新会替换题目内容，但保留匹配题目的答题记录。`,
      confirmText: '更新题库',
      onConfirm: () => { closeImportDialog(); apply(); },
    });
  } else {
    closeImportDialog();
    await apply();
  }
}

function closeImportDialog() {
  pendingImport = null;
  if (importDialog.open) importDialog.close();
}

function renderImportPreview() {
  if (!pendingImport) return '';
  const { bank, report } = pendingImport;
  const chapters = [...new Set(bank.questions.map((question) => question.chapter))];
  const samples = bank.questions.slice(0, 3).map((question) => {
    const answer = question.type === 'truefalse'
      ? (question.answer.includes('T') ? '正确' : '错误')
      : question.answer.join('、');
    const options = question.options.map((option) => `<li><span class="option-key">${h(option.key)}</span><span>${h(option.text)}</span></li>`).join('');
    return `<article class="import-sample"><div class="question-meta"><span class="tag type">${TYPE_LABELS[question.type]}</span><span class="tag">${h(question.chapter)}</span></div><div class="review-stem">${h(question.stem)}</div><ul class="review-options">${options}</ul><div class="review-answer"><span>正确答案：<strong>${h(answer)}</strong></span></div></article>`;
  }).join('');
  const issues = report.issues.slice(0, 8).map((issue) => `<li><span class="issue-line">第 ${issue.line} 行</span><span>${h(issue.reason)}</span><span class="issue-text">${h(issue.text)}</span></li>`).join('');
  const warnings = report.warnings.map((warning) => `<li>${h(warning)}</li>`).join('');
  const pageNote = report.pageCount ? `<span><span data-icon="file"></span>${report.pageCount} 页</span>` : '';
  const keyNote = report.answerKeyApplied ? `<span><span data-icon="check"></span>答案表回填 ${report.answerKeyApplied} 题</span>` : '';
  return `<div class="import-preview">
    <div class="import-summary">
      <div class="import-summary-head"><span class="bank-symbol" data-icon="file"></span><div><h3>${h(bank.title)}</h3><p class="muted">${IMPORT_TYPE_LABELS[report.type] || '题库文件'} · ${h(report.filename)}</p></div></div>
      <div class="bank-meta"><span><span data-icon="layers"></span>${report.total} 道题</span><span><span data-icon="check"></span>单选 ${report.single}</span><span>多选 ${report.multiple}</span><span>判断 ${report.truefalse}</span><span><span data-icon="library"></span>${chapters.length} 个分组</span>${pageNote}${keyNote}</div>
    </div>
    ${report.issues.length ? `<div class="import-issues"><strong>有 ${report.issues.length} 处内容未能识别，已跳过</strong><ul>${issues}</ul>${report.issues.length > 8 ? `<p class="muted">另有 ${report.issues.length - 8} 处未列出。</p>` : ''}</div>` : '<p class="import-clean"><span data-icon="check"></span>全部内容识别成功，没有需要跳过的部分。</p>'}
    ${warnings ? `<div class="import-issues"><strong>提示</strong><ul>${warnings}</ul></div>` : ''}
    <div class="import-samples"><strong>前 ${Math.min(3, bank.questions.length)} 道题预览</strong>${samples}</div>
  </div>`;
}

async function handleBankFile(file) {
  if (!file) return;
  try {
    if (file.size > 30 * 1024 * 1024) throw new Error('文件超过 30 MB，请先拆分后再导入。');
    await previewBankBytes(new Uint8Array(await file.arrayBuffer()), file.name);
  } catch (error) {
    pendingImport = null;
    notify(error.message || '题库导入失败。', 'error');
  } finally {
    bankFileInput.value = '';
  }
}

/** 解析题库文件并弹出预览；网页端与 Android 外壳共用这一条路径。 */
async function previewBankBytes(bytes, filename) {
  pendingImport = importQuestionFile(bytes, filename);
  document.querySelector('#import-dialog-body').innerHTML = renderImportPreview();
  hydrateIcons(importDialog);
  if (!importDialog.open) importDialog.showModal();
}

async function readJsonFile(file) {
  if (!file) return null;
  if (file.size > 10 * 1024 * 1024) throw new Error('文件超过 10 MB，请拆分后再导入。');
  try {
    return JSON.parse(await file.text());
  } catch {
    throw new Error('无法读取 JSON 文件，请检查文件内容和格式。');
  }
}

async function handleBackupFile(file) {
  try {
    const json = await readJsonFile(file);
    if (!json) return;
    if (![BACKUP_APP, ...LEGACY_BACKUP_APPS].includes(json.app) || !json.data) throw new Error('这不是 shua 的学习备份文件。');
    const restored = normalizeState(json.data);
    showConfirm({
      title: '恢复学习备份？',
      message: `备份包含 ${restored.banks.length} 个题库。恢复后将替换当前浏览器中的所有题库与学习记录，建议先导出当前备份。`,
      confirmText: '确认恢复',
      onConfirm: async () => {
        // 恢复是有意的整库替换，但仍在保存成功后才提交到界面。
        if (!await commitState(() => restored)) return;
        discardSession();
        dataDialog.close();
        navigate('home');
        notify('学习备份已恢复。');
      },
    });
  } catch (error) {
    notify(error.message || '备份恢复失败。', 'error');
  } finally {
    backupFileInput.value = '';
  }
}

function openDataDialog() {
  const bytes = new Blob([JSON.stringify(state)]).size;
  const size = bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(2)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  document.querySelector('#storage-info').textContent = `本机数据约 ${size} · ${state.banks.length} 个题库 · ${Object.keys(state.records).length} 条题目记录`;
  dataDialog.showModal();
}

function clearBankRecords(records, bankId) {
  const prefix = `${encodeURIComponent(bankId)}:`;
  Object.keys(records).forEach((key) => {
    if (key.startsWith(prefix)) delete records[key];
  });
}

const actions = {
  'open-data': openDataDialog,
  'close-data': () => dataDialog.close(),
  'cancel-confirm': closeConfirm,
  'export-backup': exportBackup,
  'import-backup': () => backupFileInput.click(),
  'import-bank': () => bankFileInput.click(),
  'cancel-import': closeImportDialog,
  'confirm-import': () => {
    if (!pendingImport) return;
    addBank(pendingImport.bank);
  },
  'quick-start': () => {
    const mode = calculateStats(activeBank(), state.records).total - calculateStats(activeBank(), state.records).attempted > 0 ? 'unseen' : 'all';
    startQuestions(eligibleQuestions({ mode, chapter: 'all', limit: state.settings.limit }));
  },
  'resume-session': resumeSession,
  'setup-session-mode': async (button) => {
    const value = button.dataset.value === 'exam' ? 'exam' : 'practice';
    if (await commitState((candidate) => { candidate.settings.sessionMode = value; })) render();
  },
  'setup-mode': async (button) => { if (await commitState((candidate) => { candidate.settings.mode = button.dataset.value; })) render(); },
  'setup-order': async (button) => { if (await commitState((candidate) => { candidate.settings.order = button.dataset.value; })) render(); },
  'setup-limit': async (button) => { if (await commitState((candidate) => { candidate.settings.limit = Number(button.dataset.value); })) render(); },
  'setup-exam-type': async (button) => { if (await commitState((candidate) => { candidate.settings.examType = button.dataset.value; })) render(); },
  'setup-exam-count': async (button) => { if (await commitState((candidate) => { candidate.settings.examCount = Number(button.dataset.value); })) render(); },
  'setup-exam-minutes': async (button) => { if (await commitState((candidate) => { candidate.settings.examMinutes = Number(button.dataset.value); })) render(); },
  'start-session': () => startQuestions(eligibleQuestions()),
  'start-exam': startExam,
  'practice-chapter': async (button) => {
    if (await commitState((candidate) => {
      candidate.settings.chapter = button.dataset.chapter;
      candidate.settings.mode = 'all';
      candidate.settings.sessionMode = 'practice';
    })) navigate('practice');
  },
  'exit-session': () => {
    const exam = isExamSession();
    showConfirm({
      title: exam ? '退出考试？' : '退出本轮刷题？',
      message: exam ? '退出后本次考试作废，已作答的题目不会计入成绩。' : '已提交的答题记录会保留，本轮未完成的进度将不会保留。',
      confirmText: exam ? '退出考试' : '退出本轮',
      onConfirm: () => { discardSession(); navigate('practice'); },
    });
  },
  'submit-answer': submitAnswer,
  'next-question': () => { clearAdvanceTimer(); advanceOrFinish(); },
  'exam-prev': () => goToQuestion(session.index - 1),
  'exam-next': () => goToQuestion(session.index + 1),
  'exam-jump': (button) => goToQuestion(Number(button.dataset.index)),
  'toggle-flag': () => {
    if (!session || !isExamSession()) return;
    const id = currentQuestion().id;
    if (session.flagged[id]) delete session.flagged[id];
    else session.flagged[id] = true;
    saveSession();
    render();
  },
  'submit-exam': () => {
    if (!session || !isExamSession() || session.completed) return;
    const unanswered = session.questions.filter((item) => !(session.answers[item.id] || []).length).length;
    showConfirm({
      title: '确认交卷？',
      message: unanswered ? `还有 ${unanswered} 道题未作答，交卷后不能修改。` : '交卷后不能修改答案，将立即判分。',
      confirmText: '确认交卷',
      onConfirm: () => { submitExam(); },
    });
  },
  'toggle-favorite': async () => {
    if (!session) return;
    if (await toggleFavorite(session.bankId, currentQuestion().id)) render();
  },
  'toggle-record-favorite': async (button) => {
    if (await toggleFavorite(activeBank().id, button.dataset.questionId)) render();
  },
  'retry-wrong': () => {
    if (!session) return;
    const wrongIds = new Set(session.results.filter((result) => !result.correct).map((result) => result.questionId));
    const questions = session.questions.filter((question) => wrongIds.has(question.id));
    if (!questions.length) {
      notify('本轮没有错题。');
      return;
    }
    startQuestions(questions, session.bankId);
  },
  'retry-session': () => {
    if (!session) return;
    startQuestions(session.questions, session.bankId);
  },
  'review-tab': (button) => { reviewTab = button.dataset.value; render(); },
  'setup-review-group': async (button) => {
    const value = button.dataset.value === 'type' ? 'type' : 'chapter';
    if (await commitState((candidate) => { candidate.settings.reviewGroup = value; })) render();
  },
  'review-group-practice': (button) => {
    const group = reviewGroups[Number(button.dataset.groupIndex)];
    if (group) startQuestions(group.questions);
  },
  'review-all': (button) => {
    const mode = button.dataset.mode || reviewTab;
    const questions = buildSession(activeBank(), { mode, order: 'sequence' }, state.records);
    if (mode === 'wrong') reviewTab = 'wrong';
    if (mode === 'favorites') reviewTab = 'favorites';
    startQuestions(questions);
  },
  'review-single': (button) => {
    const question = activeBank().questions.find((item) => item.id === button.dataset.questionId);
    startQuestions(question ? [question] : []);
  },
  'switch-bank': async (button) => {
    const saved = await commitState((candidate) => {
      if (!candidate.banks.some((bank) => bank.id === button.dataset.bankId)) throw new Error('这个题库已在其他标签页被移除。');
      candidate.activeBankId = button.dataset.bankId;
      candidate.settings.chapter = 'all';
    });
    if (!saved) return;
    discardSession();
    render();
    notify('已切换题库。');
  },
  'export-bank': (button) => {
    const bank = state.banks.find((item) => item.id === button.dataset.bankId);
    if (bank) {
      downloadJson(bank, `${bank.title.replace(/[\\/:*?"<>|]/g, '_')}.json`);
      notify('题库文件已导出。');
    }
  },
  'delete-bank': (button) => {
    const bank = state.banks.find((item) => item.id === button.dataset.bankId);
    if (!bank || state.banks.length <= 1) return;
    showConfirm({
      title: '删除这个题库？',
      message: `将删除《${bank.title}》及它在本机中的所有答题记录。此操作无法撤销，建议先导出题库和学习备份。`,
      confirmText: '确认删除',
      onConfirm: async () => {
        const saved = await commitState((candidate) => {
          if (candidate.banks.length <= 1 || !candidate.banks.some((item) => item.id === bank.id)) {
            throw new Error('题库列表已在其他标签页发生变化，请刷新后重试。');
          }
          candidate.banks = candidate.banks.filter((item) => item.id !== bank.id);
          clearBankRecords(candidate.records, bank.id);
          if (candidate.activeBankId === bank.id) candidate.activeBankId = candidate.banks[0].id;
          candidate.settings.chapter = 'all';
        });
        if (!saved) return;
        discardSession();
        render();
        notify('题库及其答题记录已删除。');
      },
    });
  },
  'reset-progress': () => {
    const bank = activeBank();
    showConfirm({
      title: '清空当前题库记录？',
      message: `将清空《${bank.title}》的答题进度、错题与收藏，题库本身会保留。此操作无法撤销。`,
      confirmText: '确认清空',
      onConfirm: async () => {
        if (!await commitState((candidate) => { clearBankRecords(candidate.records, bank.id); })) return;
        discardSession();
        dataDialog.close();
        navigate('home');
        notify('当前题库的答题记录已清空。');
      },
    });
  },
};

document.addEventListener('click', async (event) => {
  const routeButton = event.target.closest('[data-route]');
  if (routeButton) {
    navigate(routeButton.dataset.route);
    return;
  }
  const optionButton = event.target.closest('[data-option]');
  if (optionButton && session && !session.submitted && !session.saving && routeName() === 'session') {
    const key = optionButton.dataset.option;
    const question = currentQuestion();
    if (isExamSession()) {
      // 考试模式：作答即保存，可随时翻题修改，交卷前不判分。
      const current = session.answers[question.id] || [];
      const next = question.type === 'multiple'
        ? (current.includes(key) ? current.filter((item) => item !== key) : [...current, key])
        : [key];
      session.answers[question.id] = next;
      saveSession();
      render();
      return;
    }
    if (question.type === 'multiple') {
      session.selected = session.selected.includes(key) ? session.selected.filter((item) => item !== key) : [...session.selected, key];
    } else {
      session.selected = [key];
    }
    saveSession();
    render();
    return;
  }
  const actionButton = event.target.closest('[data-action]');
  if (actionButton && actions[actionButton.dataset.action]) await actions[actionButton.dataset.action](actionButton);
});

document.querySelector('#confirm-button').addEventListener('click', () => {
  const callback = confirmCallback;
  closeConfirm();
  if (callback) callback();
});

document.addEventListener('change', async (event) => {
  if (event.target.id === 'setup-chapter') {
    const chapter = event.target.value;
    if (await commitState((candidate) => { candidate.settings.chapter = chapter; })) render();
  }
  if (event.target.id === 'exam-chapter') {
    const chapter = event.target.value;
    if (await commitState((candidate) => { candidate.settings.examChapter = chapter; })) render();
  }
  if (event.target.id === 'exam-count-input') {
    const raw = Number(event.target.value);
    const total = countQuestions(activeBank(), { chapter: state.settings.examChapter, type: state.settings.examType }).total;
    const wanted = Number.isInteger(raw) && raw > 0 ? Math.min(raw, Math.max(1, total)) : 0;
    if (await commitState((candidate) => { candidate.settings.examCount = wanted; })) render();
  }
});

bankFileInput.addEventListener('change', () => handleBankFile(bankFileInput.files[0]));
backupFileInput.addEventListener('change', () => handleBackupFile(backupFileInput.files[0]));

if (NATIVE) {
  bankFileInput.remove();
  backupFileInput.remove();
  actions['import-bank'] = async () => {
    try {
      const picked = await NATIVE.openFile();
      if (picked) await previewBankBytes(picked.bytes, picked.name);
    } catch (error) {
      notify(error.message || '题库导入失败。', 'error');
    }
  };
  actions['import-backup'] = async () => {
    try {
      const picked = await NATIVE.openFile();
      if (!picked) return;
      const json = JSON.parse(new TextDecoder().decode(picked.bytes));
      await handleBackupFile(new File([JSON.stringify(json)], picked.name, { type: 'application/json' }));
    } catch (error) {
      notify(error.message || '备份恢复失败。', 'error');
    }
  };
}

if (NATIVE) {
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[download]');
    if (!link) return;
    event.preventDefault();
    fetch(link.href)
      .then((response) => response.text())
      .then((content) => NATIVE.saveText('question-bank-template.json', 'application/json;charset=utf-8', content))
      .catch((error) => notify(error.message || '模板导出失败。', 'error'));
  });
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) saveSession();
});

document.addEventListener('dragover', (event) => {
  const zone = event.target.closest('#drop-zone');
  if (!zone) return;
  event.preventDefault();
  zone.classList.add('dragging');
});
document.addEventListener('dragleave', (event) => {
  event.target.closest('#drop-zone')?.classList.remove('dragging');
});
document.addEventListener('drop', (event) => {
  const zone = event.target.closest('#drop-zone');
  if (!zone) return;
  event.preventDefault();
  zone.classList.remove('dragging');
  handleBankFile(event.dataTransfer.files[0]);
});

document.addEventListener('keydown', (event) => {
  if (routeName() !== 'session' || !session || dataDialog.open || confirmDialog.open || importDialog.open || event.ctrlKey || event.metaKey || event.altKey) return;
  const question = currentQuestion();
  const exam = isExamSession();
  if (/^[1-9]$/.test(event.key) && !session.submitted) {
    const option = question.options[Number(event.key) - 1];
    if (option) {
      event.preventDefault();
      document.querySelector(`[data-option="${CSS.escape(option.key)}"]`)?.click();
    }
  } else if (event.key === 'Enter') {
    event.preventDefault();
    if (exam) {
      if (session.index < session.questions.length - 1) actions['exam-next']();
    } else if (session.submitted) actions['next-question']();
    else submitAnswer();
  } else if (event.key.toLowerCase() === 'f') {
    event.preventDefault();
    actions[exam ? 'toggle-flag' : 'toggle-favorite']();
  } else if (exam && event.key === 'ArrowLeft') {
    event.preventDefault();
    actions['exam-prev']();
  } else if (exam && event.key === 'ArrowRight') {
    event.preventDefault();
    actions['exam-next']();
  }
});

[dataDialog, confirmDialog, importDialog].forEach((dialog) => {
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    const inside = event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
    if (!inside) {
      if (dialog === confirmDialog) closeConfirm();
      else if (dialog === importDialog) closeImportDialog();
      else dialog.close();
    }
  });
});

window.addEventListener('hashchange', () => {
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
});
window.addEventListener('storage', (event) => {
  if (event.key !== STORAGE_KEY || !event.newValue) return;
  try {
    state = normalizeState(JSON.parse(event.newValue));
    render();
    notify('已接收其他标签页中的本机更改。');
  } catch (error) {
    console.error('其他标签页写入的数据无法读取：', error);
    notify('其他标签页写入了异常数据，本页暂未应用该更改。', 'error');
  }
});
window.addEventListener('storage', (event) => {
  if (event.key === SESSION_KEY && !event.newValue) {
    discardSession();
    if (['session', 'result'].includes(routeName())) navigate('home');
  }
});
window.addEventListener('online', render);
window.addEventListener('offline', render);

async function boot() {
  hydrateIcons();
  try {
    await initializeState();
    restoreSession();
    render();
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch((error) => console.warn('离线缓存注册失败：', error));
    }
  } catch (error) {
    app.innerHTML = `<div class="empty-state"><div class="empty-icon"><span data-icon="alert"></span></div><h3>应用暂时无法启动</h3><p>${h(error.message)}${NATIVE ? '<br>请尝试重新打开应用；题库数据仍会保留。' : '<br>请通过本地 HTTP 服务或网站地址打开，不要直接双击 HTML 文件。'}</p></div>`;
    hydrateIcons(app);
  }
}

boot();

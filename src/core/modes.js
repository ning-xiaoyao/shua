// 练习模式与考试模式的核心逻辑：组卷、判分与成绩统计。
// 与界面解耦，浏览器与 Node 都能运行。

import { buildSession, gradeAnswer, makeRecordKey } from './quiz.js';

export const SESSION_MODES = new Set(['practice', 'exam']);
export const DEFAULT_EXAM_MINUTES = 60;
export const MIN_EXAM_MINUTES = 5;
export const MAX_EXAM_MINUTES = 240;

function requireBank(bank) {
  if (!bank || typeof bank !== 'object' || !Array.isArray(bank.questions)) {
    throw new Error('题库必须是包含 questions 数组的对象');
  }
}

function requireQuestions(questions) {
  if (!Array.isArray(questions)) throw new Error('题目列表必须是数组');
}

/** 规范化考试时长（分钟），超出范围时收敛到边界。 */
export function normalizeDuration(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_EXAM_MINUTES;
  return Math.min(MAX_EXAM_MINUTES, Math.max(MIN_EXAM_MINUTES, Math.round(number)));
}

/**
 * 按章节与题型统计可组卷的题目数量，供考试设置页展示。
 * @returns {{total: number, byChapter: Record<string, number>, byType: Record<string, number>}}
 */
export function countQuestions(bank, { chapter, type } = {}) {
  requireBank(bank);
  const byChapter = {};
  const byType = { single: 0, multiple: 0, truefalse: 0 };
  let total = 0;
  for (const question of bank.questions) {
    if (chapter && chapter !== 'all' && question.chapter !== chapter) continue;
    if (type && type !== 'all' && question.type !== type) continue;
    total += 1;
    byChapter[question.chapter] = (byChapter[question.chapter] || 0) + 1;
    byType[question.type] = (byType[question.type] || 0) + 1;
  }
  return { total, byChapter, byType };
}

/**
 * 生成考试试卷：限定章节与题型，随机抽题并保持题型顺序稳定。
 * @param {object} bank 题库
 * @param {{chapter?: string, type?: string, count?: number, durationMinutes?: number, random?: Function}} options
 */
export function buildExamPaper(bank, options = {}) {
  requireBank(bank);
  const chapter = options.chapter && options.chapter !== 'all' ? options.chapter : undefined;
  const type = options.type && options.type !== 'all' ? options.type : undefined;
  const random = typeof options.random === 'function' ? options.random : Math.random;
  const pool = buildSession(bank, { mode: 'all', chapter, order: 'random', random });
  const filtered = type ? pool.filter((question) => question.type === type) : pool;
  if (!filtered.length) throw new Error('这个范围内没有可组卷的题目。');
  const count = Number.isInteger(options.count) && options.count > 0 ? Math.min(options.count, filtered.length) : filtered.length;
  const selected = filtered.slice(0, count);
  // 试卷按题型归类呈现：单选在前，多选与判断在后，符合常见考试习惯。
  const order = { single: 0, multiple: 1, truefalse: 2 };
  const questions = selected.slice().sort((first, second) => (order[first.type] ?? 9) - (order[second.type] ?? 9));
  return {
    questions,
    durationMinutes: normalizeDuration(options.durationMinutes ?? DEFAULT_EXAM_MINUTES),
  };
}

/**
 * 考试交卷判分：逐题比对并返回成绩明细。
 * @param {object[]} questions 试卷题目
 * @param {Record<string, string[]>} answers 题目 ID 到所选选项键的映射
 */
export function scoreExam(questions, answers = {}) {
  requireQuestions(questions);
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
    throw new Error('作答结果必须是对象');
  }
  const results = questions.map((question) => {
    const selected = Array.isArray(answers[question.id]) ? answers[question.id] : [];
    const graded = gradeAnswer(question, selected);
    return { questionId: question.id, correct: graded.correct, selected: graded.selected, answer: graded.answer, unanswered: selected.length === 0 };
  });
  const correct = results.filter((result) => result.correct).length;
  const total = questions.length;
  return {
    results,
    total,
    correct,
    wrong: total - correct,
    unanswered: results.filter((result) => result.unanswered).length,
    score: total ? Math.round((correct / total) * 100) : 0,
  };
}

/**
 * 练习模式作答后的下一步：答对自动进入下一题，答错停留并展示正确答案。
 * 最后一题答对时标记本轮完成。
 * @returns {{advance: boolean, completed: boolean, correct: boolean}}
 */
export function resolvePracticeStep(questions, index, selected) {
  requireQuestions(questions);
  const question = questions[index];
  if (!question) throw new Error('题目序号超出范围');
  const graded = gradeAnswer(question, Array.isArray(selected) ? selected : []);
  const isLast = index >= questions.length - 1;
  return {
    correct: graded.correct,
    advance: graded.correct,
    completed: graded.correct && isLast,
  };
}

/**
 * 把一次作答写入记录对象（就地修改），供界面在保存成功后调用。
 * 练习模式与考试模式共用，错题都会进入错题集。
 */
export function applyAttempt(records, bankId, question, selected, answeredAt) {
  if (!records || typeof records !== 'object' || Array.isArray(records)) {
    throw new Error('答题记录必须是对象');
  }
  const graded = gradeAnswer(question, Array.isArray(selected) ? selected : []);
  const key = makeRecordKey(bankId, question.id);
  const previous = records[key] || {
    attempts: 0,
    correctAttempts: 0,
    wrongAttempts: 0,
    lastAnswer: [],
    lastCorrect: null,
    favorite: false,
    lastAnsweredAt: null,
  };
  records[key] = {
    ...previous,
    attempts: previous.attempts + 1,
    correctAttempts: previous.correctAttempts + (graded.correct ? 1 : 0),
    wrongAttempts: previous.wrongAttempts + (graded.correct ? 0 : 1),
    lastAnswer: graded.selected,
    lastCorrect: graded.correct,
    lastAnsweredAt: answeredAt,
  };
  return { key, correct: graded.correct, selected: graded.selected, answer: graded.answer };
}

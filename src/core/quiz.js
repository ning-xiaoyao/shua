const QUESTION_TYPES = new Set(['single', 'multiple', 'truefalse']);
const MODES = new Set(['all', 'unseen', 'wrong', 'favorites']);
const ORDERS = new Set(['sequence', 'random']);
const SAFE_ID = /^[A-Za-z0-9_.:-]+$/;
const OPTION_KEY = /^[A-Z]$/;
const ANSWER_SEPARATOR = /[\s,，、;；]+/u;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireObject(value, message) {
  if (!isObject(value)) {
    throw new Error(message);
  }
}

function requiredText(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${label}必填，且必须是非空字符串`);
  }
  return value.trim();
}

function optionalText(value, label, fallback = '') {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== 'string') {
    throw new Error(`${label}必须是字符串`);
  }
  return value.trim();
}

function safeId(value, label) {
  const id = requiredText(value, label);
  if (!SAFE_ID.test(id)) {
    throw new Error(`${label}格式不合法，只能包含字母、数字、下划线、连字符、冒号和点`);
  }
  return id;
}

function autoOptionKey(index) {
  if (index < 0 || index >= 26) {
    throw new Error('字符串选项最多支持 26 项，以便生成 A 到 Z 的选项键');
  }
  return String.fromCharCode(65 + index);
}

function normalizeOptions(options, type, questionLabel) {
  let source = options;
  if (source === undefined && type === 'truefalse') {
    source = [
      { key: 'T', text: '正确' },
      { key: 'F', text: '错误' },
    ];
  }

  if (!Array.isArray(source) || source.length === 0) {
    throw new Error(`${questionLabel}必须提供非空选项数组`);
  }

  const stringOptions = source.every((option) => typeof option === 'string');
  const normalized = source.map((option, index) => {
    if (stringOptions) {
      const text = requiredText(option, `${questionLabel}第 ${index + 1} 个选项文本`);
      return { key: autoOptionKey(index), text };
    }

    requireObject(option, `${questionLabel}第 ${index + 1} 个选项必须是对象`);
    const key = requiredText(option.key, `${questionLabel}第 ${index + 1} 个选项键`);
    if (!OPTION_KEY.test(key)) {
      throw new Error(`${questionLabel}的选项键“${key}”不合法，只能使用单个大写字母 A 到 Z`);
    }
    return {
      key,
      text: requiredText(option.text, `${questionLabel}选项 ${key} 的文本`),
    };
  });

  const keys = new Set();
  for (const option of normalized) {
    if (keys.has(option.key)) {
      throw new Error(`${questionLabel}存在重复选项键：${option.key}`);
    }
    keys.add(option.key);
  }
  return normalized;
}

function answerParts(value, label) {
  if (typeof value === 'string') {
    const text = value.trim();
    return text === '' ? [] : text.split(ANSWER_SEPARATOR).filter(Boolean);
  }
  if (Array.isArray(value)) {
    const parts = [];
    for (const item of value) {
      if (typeof item !== 'string') {
        throw new Error(`${label}数组中的每项都必须是字符串`);
      }
      const text = item.trim();
      if (text !== '') {
        parts.push(...text.split(ANSWER_SEPARATOR).filter(Boolean));
      }
    }
    return parts;
  }
  throw new Error(`${label}必须是字符串或字符串数组`);
}

function normalizeAnswer(answer, type, options, questionLabel) {
  let normalized;
  if (typeof answer === 'boolean') {
    if (type !== 'truefalse') {
      throw new Error(`${questionLabel}只有判断题可以使用布尔答案`);
    }
    normalized = [answer ? 'T' : 'F'];
  } else if (typeof answer === 'string' || Array.isArray(answer)) {
    normalized = answerParts(answer, `${questionLabel}答案`);
  } else {
    throw new Error(`${questionLabel}答案必须是字符串、字符串数组或布尔值`);
  }

  if ((type === 'single' || type === 'truefalse') && normalized.length !== 1) {
    throw new Error(`${questionLabel}的单选/判断题答案必须恰好一项`);
  }
  if (type === 'multiple' && normalized.length === 0) {
    throw new Error(`${questionLabel}的多选题答案至少需要一项`);
  }

  const seen = new Set();
  const optionKeys = new Set(options.map((option) => option.key));
  for (const key of normalized) {
    if (seen.has(key)) {
      throw new Error(`${questionLabel}答案不能重复：${key}`);
    }
    seen.add(key);
    if (!optionKeys.has(key)) {
      throw new Error(`${questionLabel}答案引用了不存在的选项：${key}`);
    }
  }
  return normalized;
}

function normalizeTags(tags, questionLabel) {
  if (tags === undefined) {
    return [];
  }
  if (!Array.isArray(tags)) {
    throw new Error(`${questionLabel}的 tags 必须是字符串数组`);
  }
  return tags.map((tag, index) => requiredText(tag, `${questionLabel}第 ${index + 1} 个标签`));
}

/**
 * 校验并规范化题库；返回值只包含规范字段，且不与输入共享嵌套数据。
 */
export function normalizeBank(input) {
  requireObject(input, '题库输入必须是对象，不能为 null、数组或其他类型');

  const id = safeId(input.id, '题库 id');
  const title = requiredText(input.title, '题库 title');
  const subject = optionalText(input.subject, '题库 subject');
  const description = optionalText(input.description, '题库 description');
  if (input.version !== undefined && (!Number.isInteger(input.version) || input.version <= 0)) {
    throw new Error('题库 version 必须是正整数');
  }
  const version = input.version === undefined ? 1 : input.version;

  if (!Array.isArray(input.questions) || input.questions.length === 0) {
    throw new Error('题库 questions 必须是至少包含一道题的数组');
  }

  const questionIds = new Set();
  const questions = input.questions.map((rawQuestion, index) => {
    const position = `第 ${index + 1} 道题`;
    requireObject(rawQuestion, `${position}必须是对象`);
    const questionId = safeId(rawQuestion.id, `${position} id`);
    const questionLabel = `题目 ${questionId}`;
    if (questionIds.has(questionId)) {
      throw new Error(`题目 ID 重复：${questionId}`);
    }
    questionIds.add(questionId);

    const stem = requiredText(rawQuestion.stem, `${questionLabel} stem`);
    if (typeof rawQuestion.type !== 'string' || !QUESTION_TYPES.has(rawQuestion.type)) {
      throw new Error(`${questionLabel}的 type 必须是 single、multiple 或 truefalse`);
    }
    const type = rawQuestion.type;
    const options = normalizeOptions(rawQuestion.options, type, questionLabel);
    const answer = normalizeAnswer(rawQuestion.answer, type, options, questionLabel);
    const analysis = optionalText(rawQuestion.analysis, `${questionLabel} analysis`);
    const chapter = optionalText(rawQuestion.chapter, `${questionLabel} chapter`, '未分类') || '未分类';
    const tags = normalizeTags(rawQuestion.tags, questionLabel);

    return { id: questionId, stem, type, options, answer, analysis, chapter, tags };
  });

  return { id, title, subject, description, version, questions };
}

/** Fisher-Yates 洗牌，始终返回新数组。 */
export function shuffle(items, random = Math.random) {
  if (!Array.isArray(items)) {
    throw new Error('洗牌输入必须是数组');
  }
  if (typeof random !== 'function') {
    throw new Error('洗牌 random 必须是函数');
  }

  const result = items.slice();
  for (let index = result.length - 1; index > 0; index -= 1) {
    const value = random();
    if (!Number.isFinite(value) || value < 0 || value >= 1) {
      throw new Error('随机数生成器必须返回大于等于 0 且小于 1 的有限数值');
    }
    const target = Math.floor(value * (index + 1));
    [result[index], result[target]] = [result[target], result[index]];
  }
  return result;
}

function uniqueAnswerParts(value, label) {
  if (typeof value === 'boolean') {
    return [value ? 'T' : 'F'];
  }
  return [...new Set(answerParts(value, label))];
}

/** 按选项集合判分，不区分选择顺序，并去除重复选择。 */
export function gradeAnswer(question, selected) {
  requireObject(question, '判分题目必须是对象');
  if (typeof selected !== 'string' && !Array.isArray(selected)) {
    throw new Error('所选答案必须是字符串或字符串数组，不能缺省或使用其他类型');
  }
  const normalizedSelected = uniqueAnswerParts(selected, '所选答案');
  if (question.answer === undefined || question.answer === null) {
    throw new Error('判分题目缺少答案');
  }
  const answer = uniqueAnswerParts(question.answer, '题目答案');
  const answerKeys = new Set(answer);
  const correct = normalizedSelected.length === answer.length
    && normalizedSelected.every((key) => answerKeys.has(key));
  return { correct, selected: normalizedSelected, answer };
}

function requireUsableBank(bank) {
  requireObject(bank, '题库必须是对象');
  if (typeof bank.id !== 'string' || bank.id.trim() === '') {
    throw new Error('题库必须包含有效的 id');
  }
  if (!Array.isArray(bank.questions)) {
    throw new Error('题库 questions 必须是数组');
  }
}

function requireRecords(records) {
  requireObject(records, '答题记录必须是对象，不能为 null 或数组');
}

export function makeRecordKey(bankId, questionId) {
  const normalizedBankId = safeId(bankId, '题库 id');
  const normalizedQuestionId = safeId(questionId, '题目 id');
  // ID 自身允许冒号，分别编码后再加分隔符，避免不同 ID 组合生成相同记录键。
  return `${encodeURIComponent(normalizedBankId)}:${encodeURIComponent(normalizedQuestionId)}`;
}

/** 按模式、章节、顺序和数量生成题目会话，不修改题库。 */
export function buildSession(bank, options = {}, records = {}) {
  requireUsableBank(bank);
  requireObject(options, '组卷选项必须是对象，不能为 null 或数组');
  requireRecords(records);

  const mode = options.mode === undefined ? 'all' : options.mode;
  const order = options.order === undefined ? 'sequence' : options.order;
  const random = options.random === undefined ? Math.random : options.random;
  if (!MODES.has(mode)) {
    throw new Error('组卷 mode 必须是 all、unseen、wrong 或 favorites');
  }
  if (!ORDERS.has(order)) {
    throw new Error('组卷 order 必须是 sequence 或 random');
  }
  if (typeof random !== 'function') {
    throw new Error('组卷 random 必须是函数');
  }
  if (options.chapter !== undefined && typeof options.chapter !== 'string') {
    throw new Error('组卷 chapter 必须是字符串');
  }
  if (options.limit !== undefined && (!Number.isInteger(options.limit) || options.limit <= 0)) {
    throw new Error('组卷 limit 必须是正整数');
  }
  const chapter = options.chapter === undefined ? undefined : options.chapter.trim();

  let questions = bank.questions.filter((question) => {
    requireObject(question, '题库中的每道题都必须是对象');
    if (chapter !== undefined && question.chapter !== chapter) {
      return false;
    }
    const record = records[makeRecordKey(bank.id, question.id)];
    switch (mode) {
      case 'unseen':
        return !record?.attempts;
      case 'wrong':
        return record?.lastCorrect === false;
      case 'favorites':
        return record?.favorite === true;
      default:
        return true;
    }
  });

  if (order === 'random') {
    questions = shuffle(questions, random);
  }
  if (options.limit !== undefined) {
    questions = questions.slice(0, options.limit);
  }
  return questions;
}

/** 仅统计当前题库中的题目。 */
export function calculateStats(bank, records = {}) {
  requireUsableBank(bank);
  requireRecords(records);

  const stats = {
    total: bank.questions.length,
    attempted: 0,
    correct: 0,
    wrong: 0,
    favorites: 0,
    accuracy: 0,
  };

  for (const question of bank.questions) {
    requireObject(question, '题库中的每道题都必须是对象');
    const record = records[makeRecordKey(bank.id, question.id)];
    if (record?.attempts > 0) {
      stats.attempted += 1;
    }
    if (record?.lastCorrect === true) {
      stats.correct += 1;
    }
    if (record?.lastCorrect === false) {
      stats.wrong += 1;
    }
    if (record?.favorite === true) {
      stats.favorites += 1;
    }
  }
  stats.accuracy = stats.attempted ? Math.round((stats.correct / stats.attempted) * 100) : 0;
  return stats;
}

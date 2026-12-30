// 把题库文本（docx / PDF / 纯文本提取出的行）解析成题目草稿。
// 解析结果只作为草稿，最终仍由 normalizeBank 逐题校验，校验不过的题目会被剔除并记录原因。

const TYPE_WORDS = [
  ['single', /^(?:单项选择题|单选题|单选)$/],
  ['multiple', /^(?:多项选择题|多选题|多选|不定项选择题|不定项)$/],
  ['truefalse', /^(?:判断题|判断|是非题|是非)$/],
];
const UNSUPPORTED_WORDS = /^(?:填空题|简答题|名词解释|论述题|材料分析题|案例分析题|问答题|综合题|计算题|作文题|翻译题)$/;
const SECTION_HEADER = /^\s*(?:[一二三四五六七八九十百]+[、.．\s]+)?([^\s:：]{2,10}?)\s*(?:[:：]\s*)?(?:[（(][^）)]{0,30}[)）])?\s*$/;
const CHAPTER_HEADER = /^\s*(第[一二三四五六七八九十百零\d]+\s*[章节篇部分单元][^\n]{0,30}|Chapter\s*\d+[^\n]{0,30})$/i;
// 题号或选项字母后的空格可以省略（PDF 排版常见），但后面不能紧跟数字，避免把“1.5 倍”当成题号。
const QUESTION_START = /^\s*(\d{1,4})\s*[.、．)）]\s*(?!\d)(.*)$/;
const LOOSE_QUESTION_START = /^\s*(\d{1,4})\s*[.、．)）]\s*(.+)$/;
const OPTION_LINE = /^\s*(?:[（(]\s*([A-Za-z])\s*[)）]|([A-Za-z])\s*[.、．)）:：])\s*(.*)$/;
const ANSWER_LINE = /^\s*(?:正确答案|参考答案|标准答案|答案)\s*(?:[:：]|[是为]\s*|\s+)\s*(.*)$/;
const ANALYSIS_LINE = /^\s*(?:答案解析|解析|详解|分析)\s*[:：]\s*(.*)$/;
const INLINE_ANSWER = /(?:正确答案|参考答案|标准答案|答案)\s*[:：]\s*/;
const INLINE_ANALYSIS = /(?:答案解析|解析|详解)\s*[:：]\s*/;
const INLINE_TYPE = /^\s*[【\[（(]\s*(单项选择题|单选题|多项选择题|多选题|不定项选择题|不定项|判断题|判断|是非题|是非)\s*[】\])）]\s*/;
const ANSWER_KEY_HEADER = /^\s*(?:参考答案|标准答案|答案与解析|参考答案及解析|答案解析|答案)\s*[:：]?\s*$/;
const ANSWER_KEY_TOKEN = /(\d{1,4})\s*[.、．)）:：]?\s*([A-Za-z]{1,8}|[对错√×✓✗是否]{1,2})/g;
const TRUE_WORD = /^(?:正确|对|是|√|✓|✔|true|t|y|yes)$/i;
const FALSE_WORD = /^(?:错误|错|否|×|✗|✘|false|f|n|no)$/i;
const BARE_ANSWER = /^[A-Za-z]{1,8}$/;

function isAsciiWordCharacter(character) {
  return /[A-Za-z0-9]/.test(character);
}

/** 拼接被换行拆开的文本：中文直接相连，英文单词之间补一个空格。 */
export function joinText(first, second) {
  const left = String(first ?? '');
  const right = String(second ?? '');
  if (!left) return right;
  if (!right) return left;
  const boundary = isAsciiWordCharacter(left[left.length - 1]) && isAsciiWordCharacter(right[0]);
  return boundary ? `${left} ${right}` : left + right;
}

function nextKey(key) {
  if (!key || key.length !== 1) return 'A';
  const code = key.charCodeAt(0) + 1;
  return code > 90 ? null : String.fromCharCode(code);
}

function toHalfWidth(text) {
  return text.replace(/[\uFF21-\uFF3A\uFF41-\uFF5A]/g, (character) => String.fromCharCode(character.charCodeAt(0) - 0xfee0));
}

/** 把“ABCD”“A、C”“a b”这类连写答案拆成字母数组；不是纯字母时原样返回。 */
function expandAnswerLetters(text) {
  const cleaned = toHalfWidth(String(text)).replace(/[\s,，、;；.．。:：|/]+/g, '');
  if (!/^[A-Za-z]{1,26}$/.test(cleaned)) return null;
  return [...cleaned.toUpperCase()];
}

function classifySectionWord(word) {
  const text = word.replace(/\s+/g, '');
  for (const [type, pattern] of TYPE_WORDS) {
    if (pattern.test(text)) return type;
  }
  return UNSUPPORTED_WORDS.test(text) ? 'unsupported' : null;
}

function findOptionMarkers(text) {
  const markers = [];
  const pattern = /(?:[（(]\s*([A-Za-z])\s*[)）])|(?:([A-Za-z])\s*[.、．)）:：])/g;
  for (const match of text.matchAll(pattern)) {
    const letter = (match[1] || match[2]).toUpperCase();
    const start = match.index;
    const before = start > 0 ? text[start - 1] : '';
    if (start > 0 && !/[\s)）】\]。；;，,、]/.test(before)) continue;
    markers.push({ start, end: match.index + match[0].length, letter });
  }
  return markers;
}

/** 拆出同一行里连续书写的选项，例如“题干（ ）。A. 甲 B. 乙 C. 丙”。 */
function splitInlineOptions(text, expectedKey) {
  const markers = findOptionMarkers(text);
  if (markers.length < 2) return null;
  const accepted = [];
  let expected = expectedKey || 'A';
  for (const marker of markers) {
    if (marker.letter !== expected) continue;
    accepted.push(marker);
    expected = nextKey(expected);
    if (!expected) break;
  }
  if (accepted.length < 2) return null;
  const options = accepted.map((marker, index) => ({
    key: marker.letter,
    text: text.slice(marker.end, index + 1 < accepted.length ? accepted[index + 1].start : text.length).trim(),
  }));
  if (options.some((option) => option.text === '')) return null;
  return { stem: text.slice(0, accepted[0].start).trim(), options };
}

function splitAnswerAndAnalysis(text) {
  let rest = text;
  let answer = null;
  let analysis = null;
  const answerMatch = rest.match(INLINE_ANSWER);
  if (answerMatch) {
    answer = rest.slice(answerMatch.index + answerMatch[0].length);
    rest = rest.slice(0, answerMatch.index);
    const analysisInAnswer = answer.match(INLINE_ANALYSIS);
    if (analysisInAnswer) {
      analysis = answer.slice(analysisInAnswer.index + analysisInAnswer[0].length).trim();
      answer = answer.slice(0, analysisInAnswer.index);
    }
  }
  const analysisMatch = rest.match(INLINE_ANALYSIS);
  if (analysisMatch) {
    const tail = rest.slice(analysisMatch.index + analysisMatch[0].length).trim();
    analysis = analysis ? joinText(tail, analysis) : tail;
    rest = rest.slice(0, analysisMatch.index);
  }
  return {
    text: rest.trim(),
    answer: answer === null ? null : answer.trim(),
    analysis: analysis === null ? null : analysis.trim(),
  };
}

function matchTrueFalse(text) {
  const cleaned = text.replace(/[\s。.，,；;（）()【】\[\]]+/g, '');
  if (!cleaned) return null;
  if (TRUE_WORD.test(cleaned)) return true;
  if (FALSE_WORD.test(cleaned)) return false;
  return null;
}

function optionTexts(options) {
  return options.map((option) => option.text.replace(/\s+/g, ''));
}

function looksLikeTrueFalseOptions(options) {
  if (options.length !== 2) return false;
  const [first, second] = optionTexts(options);
  return (TRUE_WORD.test(first) && FALSE_WORD.test(second)) || (FALSE_WORD.test(first) && TRUE_WORD.test(second));
}

function createDraft(number, chapter, type) {
  return {
    number,
    type,
    chapter,
    stem: '',
    options: [],
    answerText: null,
    analysis: '',
    line: 0,
  };
}

/**
 * 题号后紧跟数字时（例如“21.2006年…”）严格规则无法判定。
 * 只在题号与上一题连续、且上一题已有选项或答案时才认定为新题，避免把“1.5 倍”误判成题号。
 */
function startsNewQuestion(match, draft) {
  if (!draft) return true;
  const number = Number(match[1]);
  const finished = draft.options.length >= 2 || draft.answerText !== null;
  return finished && (number === draft.number + 1 || number === 1);
}

function finalizeDraft(draft, questions, issues) {
  if (!draft) return;
  const stem = draft.stem.trim();
  if (!stem) {
    issues.push({ line: draft.line, text: `第 ${draft.number} 题`, reason: '没有识别到题干' });
    return;
  }
  let type = draft.type;
  const options = draft.options;
  if (!type || type === 'unknown') {
    type = looksLikeTrueFalseOptions(options) ? 'truefalse' : 'single';
  }
  const question = { id: '', type, stem, chapter: draft.chapter, analysis: draft.analysis.trim(), tags: [] };
  const answerText = draft.answerText;
  let resolved = false;

  if (type === 'truefalse') {
    const texts = optionTexts(options);
    const booleanAnswer = answerText === null ? null : matchTrueFalse(answerText);
    if (booleanAnswer !== null) {
      question.answer = booleanAnswer;
      resolved = true;
      if (options.length === 2 && (TRUE_WORD.test(texts[0]) || FALSE_WORD.test(texts[0]))) {
        question.options = options.map((option, index) => ({
          key: index === 0 ? 'T' : 'F',
          text: option.text,
        }));
      }
    } else if (answerText !== null && options.length) {
      const letters = expandAnswerLetters(answerText);
      if (letters && letters.length === 1 && options.length === 2 && (TRUE_WORD.test(texts[0]) || FALSE_WORD.test(texts[0]))) {
        // “A. 正确 / B. 错误”统一成 T/F，布尔答案让判分与界面保持一致。
        const picked = options.find((option) => option.key === letters[0]);
        const pickedIsTrue = picked ? TRUE_WORD.test(picked.text.replace(/\s+/g, '')) : null;
        if (pickedIsTrue !== null) {
          question.answer = pickedIsTrue;
          question.options = options.map((option, index) => ({
            key: index === 0 ? 'T' : 'F',
            text: option.text,
          }));
        } else {
          question.options = options;
          question.answer = letters;
        }
        resolved = true;
      } else {
        question.options = options;
        question.answer = letters ?? answerText;
        resolved = true;
      }
    } else if (answerText !== null) {
      question.answer = answerText;
      resolved = true;
    } else if (options.length) {
      issues.push({ line: draft.line, text: stem.slice(0, 40), reason: '没有识别到答案' });
      return;
    }
  } else {
    if (options.length < 2) {
      issues.push({ line: draft.line, text: stem.slice(0, 40), reason: '没有识别到选项' });
      return;
    }
    question.options = options;
    if (answerText !== null) {
      const letters = expandAnswerLetters(answerText);
      question.answer = letters ?? answerText;
      if (type === 'single' && letters && letters.length > 1) question.type = 'multiple';
      resolved = true;
    }
  }
  // 答案缺失的题目先保留，等独立答案表回填；回填不到时由调用方剔除并记录原因。
  questions.push({ ...question, line: draft.line, number: draft.number, needsAnswer: !resolved });
}

function collectAnswerKey(line, keyQueues, currentType) {
  for (const match of line.matchAll(ANSWER_KEY_TOKEN)) {
    const number = Number(match[1]);
    const bucket = currentType && currentType !== 'unknown' ? currentType : 'any';
    if (!keyQueues[bucket]) keyQueues[bucket] = new Map();
    if (!keyQueues[bucket].has(number)) keyQueues[bucket].set(number, []);
    keyQueues[bucket].get(number).push(match[2]);
  }
}

/** 把答案表里的字母或“对/错”转成与题型匹配的答案；无法识别时返回 null。 */
function answerFromKey(question, token) {
  if (question.type === 'truefalse') {
    const boolean = matchTrueFalse(token);
    if (boolean !== null) return boolean;
    const letters = expandAnswerLetters(token);
    if (letters && letters.length === 1 && question.options?.length) {
      const picked = question.options.find((option) => option.key === letters[0]);
      if (picked) return TRUE_WORD.test(picked.text.replace(/\s+/g, ''));
    }
    return null;
  }
  const letters = expandAnswerLetters(token);
  if (!letters) return null;
  if (question.type === 'single' && letters.length > 1) return null;
  if (question.options?.length && letters.some((letter) => !question.options.some((option) => option.key === letter))) return null;
  return letters;
}

/**
 * 用独立答案表回填缺答案的题目，并剔除最终仍缺答案的题目。
 * 只按“题型大节 + 题号”匹配，不做顺序兜底，避免答案错配到别的题上。
 */
function applyAnswerKey(questions, keyQueues, issues) {
  let applied = 0;
  for (const question of questions) {
    if (!question.needsAnswer) continue;
    const buckets = [question.type, 'any'];
    let resolved = false;
    for (const bucket of buckets) {
      const list = keyQueues[bucket]?.get(question.number);
      if (!list || !list.length) continue;
      for (let index = 0; index < list.length; index += 1) {
        const answer = answerFromKey(question, list[index]);
        if (answer === null) continue;
        list.splice(index, 1);
        question.answer = answer;
        question.needsAnswer = false;
        applied += 1;
        resolved = true;
        break;
      }
      if (resolved) break;
    }
  }
  const kept = [];
  for (const question of questions) {
    if (question.needsAnswer) {
      issues.push({ line: question.line, text: question.stem.slice(0, 40), reason: '没有识别到答案' });
      continue;
    }
    delete question.needsAnswer;
    kept.push(question);
  }
  return { questions: kept, applied };
}

/**
 * 解析文本行，返回题目草稿与未能识别的内容。
 * @param {string[]} lines 文本行，允许包含空行
 * @returns {{questions: object[], issues: object[], stats: object}}
 */
export function parseQuestionLines(lines) {
  const questions = [];
  const issues = [];
  const keyQueues = {};
  let sectionType = 'unknown';
  let sectionLabel = '';
  let chapter = '';
  // 章节标题优先；没有章节标题时退回题型大节名称。
  let explicitChapter = '';
  let draft = null;
  let inAnswerKey = false;
  let skippedType = null;

  const flush = () => {
    finalizeDraft(draft, questions, issues);
    draft = null;
  };

  lines.forEach((rawLine, index) => {
    const lineNumber = index + 1;
    const line = String(rawLine ?? '').replace(/\u00a0/g, ' ').trim();
    if (!line) return;

    const header = line.length <= 40 ? line.match(SECTION_HEADER) : null;
    const headerType = header ? classifySectionWord(header[1]) : null;
    if (headerType) {
      flush();
      inAnswerKey = false;
      if (headerType === 'unsupported') {
        skippedType = header[1];
        sectionType = 'unsupported';
      } else {
        skippedType = null;
        sectionType = headerType;
        sectionLabel = header[1].replace(/\s+/g, '');
        chapter = explicitChapter || sectionLabel;
      }
      return;
    }
    if (ANSWER_KEY_HEADER.test(line)) {
      flush();
      inAnswerKey = true;
      return;
    }
    if (CHAPTER_HEADER.test(line) && line.length <= 40 && !INLINE_ANSWER.test(line)) {
      flush();
      explicitChapter = line.trim();
      chapter = explicitChapter;
      inAnswerKey = false;
      return;
    }
    if (inAnswerKey) {
      collectAnswerKey(line, keyQueues, sectionType);
      return;
    }
    if (sectionType === 'unsupported') {
      if (QUESTION_START.test(line)) {
        issues.push({ line: lineNumber, text: line.slice(0, 40), reason: `暂不支持的题型：${skippedType}` });
      }
      return;
    }

    let questionStart = line.match(QUESTION_START);
    if (!questionStart) {
      const loose = line.match(LOOSE_QUESTION_START);
      if (loose && startsNewQuestion(loose, draft)) questionStart = loose;
    }
    if (questionStart) {
      flush();
      draft = createDraft(Number(questionStart[1]), chapter || sectionLabel || '未分类', sectionType);
      draft.line = lineNumber;
      let rest = questionStart[2].trim();
      const inlineType = rest.match(INLINE_TYPE);
      if (inlineType) {
        draft.type = classifySectionWord(inlineType[1]) || draft.type;
        rest = rest.slice(inlineType[0].length).trim();
      }
      const parts = splitAnswerAndAnalysis(rest);
      draft.answerText = parts.answer;
      draft.analysis = parts.analysis ?? '';
      const inline = splitInlineOptions(parts.text, 'A');
      if (inline) {
        draft.stem = inline.stem;
        draft.options = inline.options;
      } else {
        draft.stem = parts.text;
      }
      return;
    }
    if (!draft) {
      issues.push({ line: lineNumber, text: line.slice(0, 40), reason: '无法归类的内容' });
      return;
    }

    const expected = nextKey(draft.options.length ? draft.options[draft.options.length - 1].key : null);
    const optionMatch = line.match(OPTION_LINE);
    if (optionMatch && expected && (optionMatch[1] || optionMatch[2]).toUpperCase() === expected) {
      const optionText = optionMatch[3].trim();
      if (!optionText) return;
      const parts = splitAnswerAndAnalysis(optionMatch[3]);
      draft.options.push({ key: expected, text: parts.text });
      if (parts.answer !== null) draft.answerText = parts.answer;
      if (parts.analysis !== null) draft.analysis = joinText(draft.analysis, parts.analysis);
      return;
    }

    const answerMatch = line.match(ANSWER_LINE);
    if (answerMatch) {
      const parts = splitAnswerAndAnalysis(answerMatch[1].startsWith('答案') ? answerMatch[1] : `答案：${answerMatch[1]}`);
      draft.answerText = parts.answer ?? parts.text;
      if (parts.analysis) draft.analysis = joinText(draft.analysis, parts.analysis);
      return;
    }
    const analysisMatch = line.match(ANALYSIS_LINE);
    if (analysisMatch) {
      draft.analysis = joinText(draft.analysis, analysisMatch[1]);
      return;
    }
    if (draft.answerText === null && draft.options.length && BARE_ANSWER.test(line)
      && [...line.toUpperCase()].every((letter) => draft.options.some((option) => option.key === letter))) {
      draft.answerText = line;
      return;
    }

    // 其余内容视为上一行的续行：题干、选项或解析被换行拆开。
    if (!draft.stem) {
      draft.stem = line;
    } else if (!draft.options.length) {
      draft.stem = joinText(draft.stem, line);
    } else if (draft.answerText === null && draft.type !== 'truefalse') {
      const last = draft.options[draft.options.length - 1];
      last.text = joinText(last.text, line);
    } else {
      draft.analysis = joinText(draft.analysis, line);
    }
  });
  flush();

  const settled = applyAnswerKey(questions, keyQueues, issues);
  const kept = settled.questions;
  const stats = { single: 0, multiple: 0, truefalse: 0, answerKeyApplied: settled.applied };
  for (const question of kept) stats[question.type] += 1;
  // 回填阶段追加的异常按出现位置排序，方便界面按顺序展示。
  issues.sort((first, second) => first.line - second.line);
  return { questions: kept, issues, stats };
}

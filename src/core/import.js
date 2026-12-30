// 题库导入的统一入口：识别文件类型 → 提取文本行 → 解析题目 → 校验成可入库的题库。
// 只依赖同目录下的纯 JS 模块，浏览器与 Node 都能运行。

import { normalizeBank } from './quiz.js';
import { docxToLines } from './docx.js';
import { extractPdfLines } from './pdf.js';
import { parseQuestionLines } from './parser.js';

const MAX_FILE_BYTES = 30 * 1024 * 1024;
const SAFE_ID = /^[A-Za-z0-9_.:-]+$/;

export const SUPPORTED_EXTENSIONS = ['.json', '.docx', '.pdf', '.txt'];

/** 根据文件名与内容判断文件类型。 */
export function detectFileType(filename, bytes) {
  const name = String(filename || '').toLowerCase();
  if (name.endsWith('.json')) return 'json';
  if (name.endsWith('.docx')) return 'docx';
  if (name.endsWith('.pdf')) return 'pdf';
  if (name.endsWith('.txt') || name.endsWith('.text') || name.endsWith('.md')) return 'text';
  // 扩展名缺失或不可信时按文件头判断。
  if (bytes?.length >= 4) {
    if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return 'pdf';
    if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return 'docx';
  }
  return 'text';
}

function decodeText(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  // 绝大多数题库是 UTF-8，先严格解码；只有确实不是合法 UTF-8 时才退回 GBK。
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('gbk').decode(bytes);
    } catch {
      return new TextDecoder('utf-8').decode(bytes);
    }
  }
}

/** 生成题库 ID：保留原有合法字符，其余转成下划线。 */
function slugify(text) {
  const cleaned = String(text || '').trim().replace(/\s+/g, '-').replace(/[^A-Za-z0-9_.:-]+/g, '_').replace(/^_+|_+$/g, '');
  return cleaned.slice(0, 60);
}

function defaultBankId(filename) {
  const base = String(filename || '').replace(/\.[^.]+$/, '');
  const slug = slugify(base);
  if (slug && SAFE_ID.test(slug)) return slug;
  // 文件名全是中文等非 ASCII 字符时，用稳定的哈希生成 ID，保证同一份文件重复导入时更新而不是新增。
  let hash = 2166136261;
  for (const character of base) {
    hash ^= character.codePointAt(0);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return `bank-${hash.toString(36)}`;
}

function titleFromFilename(filename) {
  const base = String(filename || '').replace(/\.[^.]+$/, '').trim();
  return base || '导入题库';
}

function toBank(questions, meta) {
  const bank = normalizeBank({
    id: meta.id,
    title: meta.title,
    subject: meta.subject ?? '',
    description: meta.description ?? '',
    version: 1,
    questions,
  });
  return bank;
}

/**
 * 解析题库文件，返回可入库的题库与预览信息。
 * @param {Uint8Array} bytes 文件内容
 * @param {string} filename 原始文件名
 * @returns {{bank: object, report: object}}
 */
export function importQuestionFile(bytes, filename) {
  if (!(bytes instanceof Uint8Array)) throw new Error('文件内容必须是字节数组。');
  if (bytes.length === 0) throw new Error('文件是空的，请选择有效的题库文件。');
  if (bytes.length > MAX_FILE_BYTES) throw new Error('文件超过 30 MB，请先拆分后再导入。');

  const type = detectFileType(filename, bytes);
  const baseReport = { type, filename: String(filename || ''), total: 0, single: 0, multiple: 0, truefalse: 0, issues: [], warnings: [], answerKeyApplied: 0 };

  if (type === 'json') {
    let json;
    try {
      json = JSON.parse(decodeText(bytes));
    } catch {
      throw new Error('无法读取 JSON 文件，请检查文件内容和格式。');
    }
    const bank = normalizeBank(json);
    return {
      bank,
      report: {
        ...baseReport,
        total: bank.questions.length,
        single: bank.questions.filter((question) => question.type === 'single').length,
        multiple: bank.questions.filter((question) => question.type === 'multiple').length,
        truefalse: bank.questions.filter((question) => question.type === 'truefalse').length,
        issues: [],
      },
    };
  }

  let lines;
  const warnings = [];
  let pageCount = null;
  if (type === 'docx') {
    lines = docxToLines(bytes);
  } else if (type === 'pdf') {
    const extracted = extractPdfLines(bytes);
    lines = extracted.lines;
    pageCount = extracted.pageCount;
    warnings.push(...extracted.warnings);
  } else {
    lines = decodeText(bytes).split(/\r\n|\r|\n/);
  }

  const parsed = parseQuestionLines(lines);
  if (!parsed.questions.length) {
    const hint = type === 'pdf'
      ? '这份 PDF 的文字排版无法识别成题目，可能是扫描图片版或排版特殊。请改用 Word 或文本题库。'
      : '没有识别出任何题目，请确认文件里包含“题号 + 题干 + 选项 + 答案”这样的结构。';
    throw new Error(hint);
  }

  const bankId = defaultBankId(filename);
  // 先整体校验；个别题目校验失败时剔除该题并记录原因，其余题目照常入库。
  const valid = [];
  const rejected = [];
  for (const question of parsed.questions) {
    try {
      toBank([{ ...question, id: 'probe' }], { id: 'probe-bank', title: '校验' });
      valid.push(question);
    } catch (error) {
      rejected.push({ line: question.line, text: question.stem.slice(0, 40), reason: error.message });
    }
  }
  if (!valid.length) throw new Error('识别到的题目都不符合题库格式，无法导入。');

  const questions = valid.map((question, index) => ({
    id: `q${String(index + 1).padStart(4, '0')}`,
    type: question.type,
    stem: question.stem,
    options: question.options,
    answer: question.answer,
    analysis: question.analysis,
    chapter: question.chapter,
    tags: question.tags,
  }));
  const bank = toBank(questions, {
    id: bankId,
    title: titleFromFilename(filename),
    description: pageCount ? `由 ${type === 'pdf' ? 'PDF' : 'Word'} 导入，共 ${pageCount} 页` : '由文件导入',
  });

  return {
    bank,
    report: {
      ...baseReport,
      total: bank.questions.length,
      single: bank.questions.filter((question) => question.type === 'single').length,
      multiple: bank.questions.filter((question) => question.type === 'multiple').length,
      truefalse: bank.questions.filter((question) => question.type === 'truefalse').length,
      issues: [...parsed.issues, ...rejected].sort((first, second) => first.line - second.line),
      warnings,
      answerKeyApplied: parsed.stats.answerKeyApplied,
      pageCount,
    },
  };
}

// 纯 JavaScript 的 PDF 文字提取：只处理带文字层的 PDF（文本流 + ToUnicode 映射）。
// 扫描图片版 PDF 没有文字层，调用方需要提示用户改用 OCR 或文字版文件。

import { inflate } from './inflate.js';

const WHITESPACE = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
const DELIMITERS = '()<>[]{}/%';
const STREAM_KEYWORD = [0x73, 0x74, 0x72, 0x65, 0x61, 0x6d];

class ByteCursor {
  constructor(bytes, start = 0, end = bytes.length) {
    this.bytes = bytes;
    this.start = start;
    this.end = end;
    this.position = start;
  }

  get remaining() {
    return this.end - this.position;
  }

  peek(offset = 0) {
    return this.position + offset < this.end ? this.bytes[this.position + offset] : -1;
  }

  skipWhitespace() {
    while (this.position < this.end && WHITESPACE.has(this.bytes[this.position])) this.position += 1;
  }

  expect(token) {
    if (this.remaining < token.length) return false;
    for (let index = 0; index < token.length; index += 1) {
      if (this.bytes[this.position + index] !== token[index]) return false;
    }
    this.position += token.length;
    return true;
  }

  readName() {
    if (this.peek() !== 0x2f) return null;
    this.position += 1;
    let name = '';
    while (this.position < this.end) {
      const byte = this.bytes[this.position];
      if (byte === 0x23 && this.position + 2 < this.end) {
        const hex = String.fromCharCode(this.bytes[this.position + 1], this.bytes[this.position + 2]);
        if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
          name += String.fromCharCode(parseInt(hex, 16));
          this.position += 3;
          continue;
        }
      }
      if (WHITESPACE.has(byte) || DELIMITERS.includes(String.fromCharCode(byte))) break;
      name += String.fromCharCode(byte);
      this.position += 1;
    }
    return name;
  }

  readLiteralString() {
    if (this.peek() !== 0x28) return null;
    this.position += 1;
    const result = [];
    let depth = 1;
    while (this.position < this.end) {
      const byte = this.bytes[this.position];
      this.position += 1;
      if (byte === 0x5c) {
        if (this.position >= this.end) break;
        const escaped = this.bytes[this.position];
        this.position += 1;
        const simple = { 0x6e: 10, 0x72: 13, 0x74: 9, 0x62: 8, 0x66: 12 };
        if (simple[escaped] !== undefined) {
          result.push(simple[escaped]);
        } else if (escaped >= 0x30 && escaped <= 0x37) {
          let code = escaped - 0x30;
          for (let count = 0; count < 2 && this.position < this.end; count += 1) {
            const digit = this.bytes[this.position];
            if (digit < 0x30 || digit > 0x37) break;
            code = code * 8 + (digit - 0x30);
            this.position += 1;
          }
          result.push(code & 0xff);
        } else if (escaped === 0x0a || escaped === 0x0d) {
          if (escaped === 0x0d && this.peek() === 0x0a) this.position += 1;
        } else {
          result.push(escaped);
        }
        continue;
      }
      if (byte === 0x28) depth += 1;
      if (byte === 0x29) {
        depth -= 1;
        if (depth === 0) return Uint8Array.from(result);
      }
      result.push(byte);
    }
    return Uint8Array.from(result);
  }

  readHexString() {
    if (this.peek() !== 0x3c || this.peek(1) === 0x3c) return null;
    this.position += 1;
    const digits = [];
    while (this.position < this.end) {
      const byte = this.bytes[this.position];
      this.position += 1;
      if (byte === 0x3e) break;
      const character = String.fromCharCode(byte);
      if (/[0-9A-Fa-f]/.test(character)) digits.push(character);
    }
    if (digits.length % 2 === 1) digits.push('0');
    const bytes = new Uint8Array(digits.length / 2);
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = parseInt(digits[index * 2] + digits[index * 2 + 1], 16);
    }
    return bytes;
  }
}

function skipToken(cursor) {
  const byte = cursor.peek();
  if (byte === 0x2f) {
    cursor.readName();
    return true;
  }
  if (byte === 0x28) {
    cursor.readLiteralString();
    return true;
  }
  if (byte === 0x3c && cursor.peek(1) !== 0x3c) {
    cursor.readHexString();
    return true;
  }
  if (byte === 0x25) {
    while (cursor.position < cursor.end && cursor.bytes[cursor.position] !== 0x0a && cursor.bytes[cursor.position] !== 0x0d) {
      cursor.position += 1;
    }
    return true;
  }
  if (byte === 0x5b || byte === 0x5d || byte === 0x7b || byte === 0x7d) {
    cursor.position += 1;
    return true;
  }
  let moved = false;
  while (cursor.position < cursor.end) {
    const current = cursor.bytes[cursor.position];
    if (WHITESPACE.has(current) || DELIMITERS.includes(String.fromCharCode(current))) break;
    cursor.position += 1;
    moved = true;
  }
  return moved;
}

/** 读取一个裸记号（数字、关键字或运算符），遇到空白或分隔符停止。 */
function readBareToken(cursor) {
  let token = '';
  while (cursor.position < cursor.end) {
    const current = cursor.bytes[cursor.position];
    if (WHITESPACE.has(current) || DELIMITERS.includes(String.fromCharCode(current))) break;
    token += String.fromCharCode(current);
    cursor.position += 1;
  }
  return token;
}

/** 解析对象值；对象保留键顺序，引用返回 { ref: [num, gen] }。 */
function parseValue(cursor) {
  cursor.skipWhitespace();
  const byte = cursor.peek();
  if (byte === 0x2f) return { name: cursor.readName() };
  if (byte === 0x28) return { string: cursor.readLiteralString() };
  if (byte === 0x3c && cursor.peek(1) !== 0x3c) return { string: cursor.readHexString() };
  if (byte === 0x3c) {
    cursor.position += 2;
    const entries = [];
    for (;;) {
      cursor.skipWhitespace();
      if (cursor.peek() === 0x3e && cursor.peek(1) === 0x3e) {
        cursor.position += 2;
        break;
      }
      if (cursor.remaining <= 0) break;
      const key = cursor.readName();
      if (key === null) {
        if (!skipToken(cursor)) cursor.position += 1;
        continue;
      }
      entries.push([key, parseValue(cursor)]);
    }
    return { dict: entries };
  }
  if (byte === 0x5b) {
    cursor.position += 1;
    const items = [];
    for (;;) {
      cursor.skipWhitespace();
      if (cursor.peek() === 0x5d) {
        cursor.position += 1;
        break;
      }
      if (cursor.remaining <= 0) break;
      const before = cursor.position;
      items.push(parseValue(cursor));
      if (cursor.position === before) cursor.position += 1;
    }
    return { array: items };
  }
  if (byte === 0x74 && cursor.peek(1) === 0x72 && cursor.peek(2) === 0x75 && cursor.peek(3) === 0x65) {
    cursor.position += 4;
    return { bool: true };
  }
  if (byte === 0x66 && cursor.peek(1) === 0x61 && cursor.peek(2) === 0x6c && cursor.peek(3) === 0x73 && cursor.peek(4) === 0x65) {
    cursor.position += 5;
    return { bool: false };
  }
  if (byte === 0x6e && cursor.peek(1) === 0x75 && cursor.peek(2) === 0x6c && cursor.peek(3) === 0x6c) {
    cursor.position += 4;
    return { null: true };
  }
  const start = cursor.position;
  const token = readBareToken(cursor);
  if (cursor.position === start) {
    cursor.position += 1;
    return { null: true };
  }
  // 间接引用形如“12 0 R”，需要向前看两个记号；不是引用时恢复原位置。
  if (/^\d+$/.test(token)) {
    const saved = cursor.position;
    cursor.skipWhitespace();
    const generation = readBareToken(cursor);
    if (/^\d+$/.test(generation)) {
      cursor.skipWhitespace();
      if (readBareToken(cursor) === 'R') return { ref: [Number(token), Number(generation)] };
    }
    cursor.position = saved;
  }
  const number = Number(token);
  return Number.isFinite(number) ? { number } : { keyword: token };
}

function dictGet(value, key) {
  if (!value || !value.dict) return undefined;
  for (const [name, entry] of value.dict) {
    if (name === key) return entry;
  }
  return undefined;
}

function applyPredictor(data, params) {
  const predictor = dictGet(params, 'Predictor')?.number ?? 1;
  if (predictor < 2) return data;
  const colors = dictGet(params, 'Colors')?.number ?? 1;
  const bpc = dictGet(params, 'BitsPerComponent')?.number ?? 8;
  const columns = dictGet(params, 'Columns')?.number ?? 1;
  const sampleBytes = Math.ceil((colors * bpc) / 8);
  const rowBytes = Math.ceil((colors * bpc * columns) / 8);
  if (predictor === 2) return data;
  const rows = Math.floor(data.length / (rowBytes + 1));
  if (rows === 0) return data;
  const output = new Uint8Array(rows * rowBytes);
  let previous = new Uint8Array(rowBytes);
  for (let row = 0; row < rows; row += 1) {
    const filter = data[row * (rowBytes + 1)];
    const source = data.subarray(row * (rowBytes + 1) + 1, (row + 1) * (rowBytes + 1));
    const current = new Uint8Array(rowBytes);
    for (let index = 0; index < rowBytes; index += 1) {
      const left = index >= sampleBytes ? current[index - sampleBytes] : 0;
      const up = previous[index];
      const upLeft = index >= sampleBytes ? previous[index - sampleBytes] : 0;
      let value = source[index];
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += Math.floor((left + up) / 2);
      else if (filter === 4) {
        const estimate = left + up - upLeft;
        const leftDistance = Math.abs(estimate - left);
        const upDistance = Math.abs(estimate - up);
        const upLeftDistance = Math.abs(estimate - upLeft);
        const best = leftDistance <= upDistance && leftDistance <= upLeftDistance ? left : upDistance <= upLeftDistance ? up : upLeft;
        value += best;
      }
      current[index] = value & 0xff;
    }
    output.set(current, row * rowBytes);
    previous = current;
  }
  return output;
}

function asciiHexDecode(data) {
  const digits = [];
  for (const byte of data) {
    const character = String.fromCharCode(byte);
    if (character === '>') break;
    if (/[0-9A-Fa-f]/.test(character)) digits.push(character);
  }
  if (digits.length % 2 === 1) digits.push('0');
  const bytes = new Uint8Array(digits.length / 2);
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = parseInt(digits[index * 2] + digits[index * 2 + 1], 16);
  return bytes;
}

function ascii85Decode(data) {
  const digits = [];
  for (const byte of data) {
    const character = String.fromCharCode(byte);
    if (character === '~') break;
    if (character === 'z' && digits.length % 5 === 0) {
      digits.push(0, 0, 0, 0, 0);
      continue;
    }
    if (byte >= 33 && byte <= 117) digits.push(byte - 33);
  }
  const output = [];
  for (let index = 0; index < digits.length; index += 5) {
    const group = digits.slice(index, index + 5);
    const length = group.length;
    while (group.length < 5) group.push(84);
    let value = 0;
    for (const digit of group) value = value * 85 + digit;
    const bytes = [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
    output.push(...bytes.slice(0, length - 1));
  }
  return Uint8Array.from(output);
}

function decodeStreamData(data, dict, resolve) {
  const filterValue = dictGet(dict, 'Filter');
  const filters = [];
  if (filterValue?.name) filters.push(filterValue.name);
  else if (filterValue?.array) {
    for (const item of filterValue.array) if (item.name) filters.push(item.name);
  }
  let result = data;
  for (const filter of filters) {
    if (filter === 'FlateDecode' || filter === 'Fl') {
      result = inflate(result);
      result = applyPredictor(result, resolve(dictGet(dict, 'DecodeParms')));
    } else if (filter === 'ASCIIHexDecode' || filter === 'AHx') {
      result = asciiHexDecode(result);
    } else if (filter === 'ASCII85Decode' || filter === 'A85') {
      result = ascii85Decode(result);
    } else if (filter === 'DCTDecode' || filter === 'JPXDecode' || filter === 'JBIG2Decode' || filter === 'CCITTFaxDecode') {
      throw new Error('PDF 中包含图片内容，无法提取文字');
    } else {
      throw new Error(`暂不支持的 PDF 压缩方式：${filter}`);
    }
  }
  return result;
}

const LATIN1 = new TextDecoder('latin1');
const OBJECT_START = /(?:^|[\s>\]])(\d+)\s+(\d+)\s+obj\b/g;

/** 扫描所有间接对象，解析后缓存；遇到 stream 对象时保留原始字节。 */
function buildResolver(bytes) {
  const text = LATIN1.decode(bytes);
  const spans = new Map();
  for (const match of text.matchAll(OBJECT_START)) {
    const start = match.index + match[0].length;
    const end = text.indexOf('endobj', start);
    if (end < 0) continue;
    spans.set(Number(match[1]), { start, end });
  }

  const cache = new Map();
  const resolving = new Set();

  function parseObject(number) {
    if (cache.has(number)) return cache.get(number);
    if (resolving.has(number)) return { null: true };
    const span = spans.get(number);
    if (!span) return { null: true };
    resolving.add(number);
    let value;
    try {
      const cursor = new ByteCursor(bytes, span.start, span.end);
      value = parseValue(cursor);
      cursor.skipWhitespace();
      if (cursor.expect(STREAM_KEYWORD)) {
        if (cursor.peek() === 0x0d) cursor.position += 1;
        if (cursor.peek() === 0x0a) cursor.position += 1;
        const dataStart = cursor.position;
        const declared = dictGet(value, 'Length');
        let length = declared?.number;
        if (declared?.ref) length = parseObject(declared.ref[0])?.number;
        let dataEnd = -1;
        if (Number.isInteger(length) && length >= 0 && dataStart + length <= span.end) {
          const tail = text.slice(dataStart + length, dataStart + length + 20);
          if (/^\s*endstream/.test(tail)) dataEnd = dataStart + length;
        }
        if (dataEnd < 0) {
          const fallback = text.indexOf('endstream', dataStart);
          dataEnd = fallback >= 0 ? fallback : span.end;
        }
        value.stream = bytes.subarray(dataStart, dataEnd);
      }
    } catch {
      value = { null: true };
    }
    resolving.delete(number);
    cache.set(number, value);
    return value;
  }

  function resolve(value) {
    if (value?.ref) return parseObject(value.ref[0]);
    return value;
  }

  function streamOf(value) {
    const resolved = resolve(value);
    if (!resolved || !resolved.stream) return null;
    return decodeStreamData(resolved.stream, resolved, resolve);
  }

  /** 解开对象流（PDF 1.5+ 常见），把其中的对象并入缓存。 */
  function loadObjectStreams() {
    for (const number of [...spans.keys()]) {
      const value = parseObject(number);
      if (dictGet(value, 'Type')?.name !== 'ObjStm' || !value.stream) continue;
      let data;
      try {
        data = decodeStreamData(value.stream, value, resolve);
      } catch {
        continue;
      }
      const count = dictGet(value, 'N')?.number ?? 0;
      const first = dictGet(value, 'First')?.number ?? 0;
      const header = LATIN1.decode(data.subarray(0, first));
      const numbers = header.trim().split(/\s+/).map(Number);
      for (let index = 0; index < count; index += 1) {
        const objectNumber = numbers[index * 2];
        const offset = numbers[index * 2 + 1];
        if (!Number.isInteger(objectNumber) || !Number.isInteger(offset) || cache.has(objectNumber)) continue;
        const start = first + offset;
        const end = index + 1 < count ? first + numbers[index * 2 + 3] : data.length;
        if (start < 0 || start > data.length) continue;
        try {
          const cursor = new ByteCursor(data, start, Math.min(data.length, Math.max(start, end)));
          cache.set(objectNumber, parseValue(cursor));
        } catch {
          // 单个对象解析失败不影响其余对象。
        }
      }
    }
  }

  return {
    resolve,
    streamOf,
    spans,
    loadObjectStreams,
    peek: (number) => cache.get(number),
    numbers: () => new Set([...spans.keys(), ...cache.keys()]),
  };
}

/** 取出已解析的对象：普通对象与对象流里的对象都要能找到。 */
function objectByNumber(resolver, number) {
  const direct = resolver.spans.has(number) ? resolver.resolve({ ref: [number, 0] }) : null;
  if (direct && direct.dict) return direct;
  const cached = resolver.peek(number);
  return cached && cached.dict ? cached : direct;
}

function hexToString(hex) {
  const cleaned = hex.replace(/\s+/g, '');
  let result = '';
  for (let index = 0; index + 4 <= cleaned.length; index += 4) {
    const code = parseInt(cleaned.slice(index, index + 4), 16);
    if (code >= 0xd800 && code <= 0xdbff && index + 8 <= cleaned.length) {
      const low = parseInt(cleaned.slice(index + 4, index + 8), 16);
      if (low >= 0xdc00 && low <= 0xdfff) {
        result += String.fromCharCode(code, low);
        index += 4;
        continue;
      }
    }
    result += String.fromCharCode(code);
  }
  return result;
}

function parseToUnicode(text) {
  const map = new Map();
  for (const section of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const entry of section[1].matchAll(/<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>/g)) {
      map.set(parseInt(entry[1].replace(/\s+/g, ''), 16), hexToString(entry[2]));
    }
  }
  for (const section of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const line of section[1].split(/\r?\n/)) {
      const simple = line.match(/<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>/);
      if (simple) {
        const start = parseInt(simple[1].replace(/\s+/g, ''), 16);
        const end = parseInt(simple[2].replace(/\s+/g, ''), 16);
        const target = parseInt(simple[3].replace(/\s+/g, ''), 16);
        for (let code = start; code <= end && code - start < 65536; code += 1) {
          map.set(code, String.fromCodePoint(target + (code - start)));
        }
        continue;
      }
      const listMatch = line.match(/<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>\s*\[([\s\S]*)\]/);
      if (listMatch) {
        const start = parseInt(listMatch[1].replace(/\s+/g, ''), 16);
        const end = parseInt(listMatch[2].replace(/\s+/g, ''), 16);
        const targets = [...listMatch[3].matchAll(/<([0-9A-Fa-f\s]+)>/g)].map((item) => hexToString(item[1]));
        for (let code = start; code <= end && code - start < targets.length; code += 1) map.set(code, targets[code - start]);
      }
    }
  }
  return map;
}

function isTwoByteCodeSpace(text) {
  const match = text.match(/begincodespacerange([\s\S]*?)endcodespacerange/);
  if (!match) return false;
  const ranges = [...match[1].matchAll(/<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>/g)];
  if (!ranges.length) return false;
  return ranges.every((range) => range[1].replace(/\s+/g, '').length === 4);
}

/** 读取字体的编码信息：优先 ToUnicode，其次是字体宽度表，最后退回标准编码。 */
function buildFontInfo(fontDict, resolve, streamOf) {
  const subtype = dictGet(fontDict, 'Subtype')?.name;
  let map = new Map();
  let twoByte = false;
  let hasMap = false;
  const toUnicode = dictGet(fontDict, 'ToUnicode');
  if (toUnicode) {
    try {
      const data = streamOf(toUnicode);
      if (data) {
        const text = LATIN1.decode(data);
        map = parseToUnicode(text);
        twoByte = isTwoByteCodeSpace(text);
        hasMap = map.size > 0;
      }
    } catch {
      // 缺少映射时退回下面的编码推断。
    }
  }
  const widths = new Map();
  let defaultWidth = 0;
  if (subtype === 'Type0') {
    twoByte = true;
    const descendants = resolve(dictGet(fontDict, 'DescendantFonts'));
    const descendant = resolve(descendants?.array?.[0]);
    defaultWidth = dictGet(descendant, 'DW')?.number ?? 1000;
    const widthArray = resolve(dictGet(descendant, 'W'));
    if (widthArray?.array) {
      let index = 0;
      while (index < widthArray.array.length) {
        const first = widthArray.array[index]?.number;
        const second = widthArray.array[index + 1];
        if (first === undefined || second === undefined) break;
        if (second.array) {
          second.array.forEach((item, offset) => widths.set(first + offset, item.number ?? defaultWidth));
          index += 2;
        } else {
          const last = second.number;
          const width = widthArray.array[index + 2]?.number ?? defaultWidth;
          for (let code = first; code <= last; code += 1) widths.set(code, width);
          index += 3;
        }
      }
    }
  } else {
    defaultWidth = dictGet(fontDict, 'MissingWidth')?.number ?? 0;
    const widthArray = resolve(dictGet(fontDict, 'Widths'));
    const firstChar = dictGet(fontDict, 'FirstChar')?.number ?? 0;
    if (widthArray?.array) {
      widthArray.array.forEach((item, offset) => widths.set(firstChar + offset, item.number ?? 0));
    }
  }
  const descriptor = resolve(dictGet(fontDict, 'FontDescriptor'));
  const flags = dictGet(descriptor, 'Flags')?.number ?? 0;
  const symbolic = Boolean(flags & 4) && !(flags & 32);
  const standard = !hasMap && !symbolic;
  return { map, twoByte, standard, subtype, widths, defaultWidth: defaultWidth || (subtype === 'Type0' ? 1000 : 500), hasMap };
}

function standardGlyph(code, font) {
  if (!font?.standard) return '';
  if (code === 0x0a || code === 0x0d || code === 0x09 || code === 0xa0) return ' ';
  if (code >= 0x20 && code <= 0x7e) return String.fromCharCode(code);
  if (WIN_ANSI_EXTRA[code]) return WIN_ANSI_EXTRA[code];
  if (code > 0xa0 && code <= 0xff) return String.fromCharCode(code);
  return '';
}

function decodeBytes(bytes, font, sink) {
  if (!font) return '';
  const decode = (code) => {
    if (font.map.has(code)) return font.map.get(code);
    const fallback = standardGlyph(code, font);
    if (fallback === '' && sink) sink.unmapped += 1;
    return fallback;
  };
  let result = '';
  if (font.twoByte) {
    for (let index = 0; index + 1 < bytes.length; index += 2) {
      result += decode((bytes[index] << 8) | bytes[index + 1]);
    }
    if (bytes.length % 2 === 1) {
      result += decode(bytes[bytes.length - 1]);
    }
    return result;
  }
  for (const byte of bytes) {
    result += decode(byte);
  }
  return result;
}

function codeWidth(font, code) {
  return font.widths.get(code) ?? font.defaultWidth;
}

/** 计算一个字符串片段的宽度（文本空间单位）。 */
function textWidth(bytes, font, fontSize, charSpacing, wordSpacing, horizontalScale) {
  let total = 0;
  let codes = [];
  if (font.twoByte) {
    for (let index = 0; index + 1 < bytes.length; index += 2) codes.push((bytes[index] << 8) | bytes[index + 1]);
    if (bytes.length % 2 === 1) codes.push(bytes[bytes.length - 1]);
  } else {
    codes = [...bytes];
  }
  for (const code of codes) {
    total += (codeWidth(font, code) / 1000) * fontSize + charSpacing;
    if (code === 0x20 && font.twoByte === false) total += wordSpacing;
  }
  return total * horizontalScale;
}

// WinAnsi 编码在 0x80-0x9F 区间与 Unicode 不一致，缺少 ToUnicode 时用它兜底。
const WIN_ANSI_EXTRA = {
  0x80: '\u20ac', 0x82: '\u201a', 0x83: '\u0192', 0x84: '\u201e', 0x85: '\u2026', 0x86: '\u2020', 0x87: '\u2021',
  0x88: '\u02c6', 0x89: '\u2030', 0x8a: '\u0160', 0x8b: '\u2039', 0x8c: '\u0152', 0x8e: '\u017d',
  0x91: '\u2018', 0x92: '\u2019', 0x93: '\u201c', 0x94: '\u201d', 0x95: '\u2022', 0x96: '\u2013', 0x97: '\u2014',
  0x98: '\u02dc', 0x99: '\u2122', 0x9a: '\u0161', 0x9b: '\u203a', 0x9c: '\u0153', 0x9e: '\u017e', 0x9f: '\u0178',
};

function readToken(cursor) {
  cursor.skipWhitespace();
  const byte = cursor.peek();
  if (byte === 0x2f) return { type: 'name', value: cursor.readName() };
  if (byte === 0x28) return { type: 'string', value: cursor.readLiteralString() };
  if (byte === 0x3c && cursor.peek(1) === 0x3c) return { type: 'dict', value: parseValue(cursor) };
  if (byte === 0x3c) return { type: 'string', value: cursor.readHexString() };
  if (byte === 0x5b) {
    cursor.position += 1;
    const items = [];
    for (;;) {
      cursor.skipWhitespace();
      if (cursor.remaining <= 0) break;
      if (cursor.peek() === 0x5d) {
        cursor.position += 1;
        break;
      }
      const before = cursor.position;
      const item = readToken(cursor);
      if (item) items.push(item);
      if (cursor.position === before) cursor.position += 1;
    }
    return { type: 'array', value: items };
  }
  if (byte < 0) return null;
  let token = '';
  while (cursor.position < cursor.end) {
    const current = cursor.bytes[cursor.position];
    if (WHITESPACE.has(current) || DELIMITERS.includes(String.fromCharCode(current))) break;
    token += String.fromCharCode(current);
    cursor.position += 1;
  }
  if (!token) return null;
  if (token === 'true') return { type: 'keyword', value: true };
  if (token === 'false') return { type: 'keyword', value: false };
  if (token === 'null') return { type: 'keyword', value: null };
  const number = Number(token);
  if (Number.isFinite(number)) return { type: 'number', value: number };
  return { type: 'operator', value: token };
}

/** 找到内联图片数据结束位置（EI 之前有空白、之后是分隔符或空白）。 */
function findInlineImageEnd(bytes, from) {
  for (let index = from; index + 2 < bytes.length; index += 1) {
    if (!WHITESPACE.has(bytes[index])) continue;
    if (bytes[index + 1] !== 0x45 || bytes[index + 2] !== 0x49) continue;
    const next = bytes[index + 3];
    if (next === undefined || WHITESPACE.has(next) || DELIMITERS.includes(String.fromCharCode(next))) return index + 3;
  }
  return -1;
}

/** 把内容流切成记号序列；内联图片的二进制数据直接跳过。 */
function tokenize(content) {
  const cursor = new ByteCursor(content);
  const tokens = [];
  while (cursor.remaining > 0) {
    cursor.skipWhitespace();
    if (cursor.remaining <= 0) break;
    if (cursor.peek() === 0x25) {
      while (cursor.remaining > 0 && cursor.peek() !== 0x0a && cursor.peek() !== 0x0d) cursor.position += 1;
      continue;
    }
    const before = cursor.position;
    const token = readToken(cursor);
    if (!token || cursor.position === before) {
      cursor.position += 1;
      continue;
    }
    tokens.push(token);
    if (token.type === 'operator' && token.value === 'ID') {
      const end = findInlineImageEnd(content, cursor.position);
      if (end < 0) break;
      cursor.position = end;
      tokens.push({ type: 'operator', value: 'EI' });
    }
  }
  return tokens;
}

function multiply(first, second) {
  return [
    first[0] * second[0] + first[1] * second[2],
    first[0] * second[1] + first[1] * second[3],
    first[2] * second[0] + first[3] * second[2],
    first[2] * second[1] + first[3] * second[3],
    first[4] * second[0] + first[5] * second[2] + second[4],
    first[4] * second[1] + first[5] * second[3] + second[5],
  ];
}

/**
 * 定位类运算符（Td / TD / T*）只作用于行矩阵：Tlm = [1 0 0 1 tx ty] × Tlm。
 * 绘制文字只推进文本矩阵 Tm，不影响后续定位。
 */
function translateLine(state, tx, ty) {
  state.lineMatrix = multiply([1, 0, 0, 1, tx, ty], state.lineMatrix);
  state.matrix = state.lineMatrix.slice();
}

function advanceText(state, tx, ty) {
  state.matrix = multiply([1, 0, 0, 1, tx, ty], state.matrix);
}

function transformPoint(ctm, matrix, x, y) {
  const tx = matrix[0] * x + matrix[2] * y + matrix[4];
  const ty = matrix[1] * x + matrix[3] * y + matrix[5];
  return {
    x: ctm[0] * tx + ctm[2] * ty + ctm[4],
    y: ctm[1] * tx + ctm[3] * ty + ctm[5],
  };
}

function createContext(fonts, xobjects, resolver, sink) {
  return {
    fonts,
    xobjects,
    resolver,
    sink,
    font: null,
    depth: 0,
    stack: [],
    state: {
      ctm: [1, 0, 0, 1, 0, 0],
      matrix: [1, 0, 0, 1, 0, 0],
      lineMatrix: [1, 0, 0, 1, 0, 0],
      fontSize: 12,
      leading: 0,
      charSpacing: 0,
      wordSpacing: 0,
      horizontalScale: 1,
      rise: 0,
    },
  };
}

function saveState(context) {
  const state = context.state;
  context.stack.push({
    ctm: state.ctm.slice(),
    font: context.font,
    fontSize: state.fontSize,
    leading: state.leading,
    charSpacing: state.charSpacing,
    wordSpacing: state.wordSpacing,
    horizontalScale: state.horizontalScale,
    rise: state.rise,
  });
}

function restoreState(context) {
  const saved = context.stack.pop();
  if (!saved) return;
  const state = context.state;
  state.ctm = saved.ctm;
  context.font = saved.font;
  state.fontSize = saved.fontSize;
  state.leading = saved.leading;
  state.charSpacing = saved.charSpacing;
  state.wordSpacing = saved.wordSpacing;
  state.horizontalScale = saved.horizontalScale;
  state.rise = saved.rise;
}

/** 绘制一个字符串片段，按规范推进文本矩阵并记录位置。 */
function showString(context, bytes, items) {
  const state = context.state;
  const font = context.font;
  const text = decodeBytes(bytes, font, context.sink);
  const start = transformPoint(state.ctm, state.matrix, 0, state.rise);
  const reference = transformPoint(state.ctm, state.matrix, 1, 0);
  const direction = Math.atan2(reference.y - start.y, reference.x - start.x);
  const upright = Math.abs(direction) < 0.2 || Math.abs(Math.abs(direction) - Math.PI) < 0.2;
  const width = textWidth(bytes, font, state.fontSize, state.charSpacing, state.wordSpacing, state.horizontalScale);
  const end = transformPoint(state.ctm, state.matrix, width, state.rise);
  const ctmScale = Math.hypot(state.ctm[0], state.ctm[1]);
  const textScale = font?.subtype === 'Type3' ? 1 : Math.hypot(state.matrix[0], state.matrix[1]);
  const size = Math.abs(state.fontSize) * ctmScale * textScale;
  if (text) items.push({ text, x: start.x, y: start.y, endX: end.x, size, upright });
  advanceText(state, width, 0);
}

function runContent(tokens, context, items) {
  const operands = [];
  for (const token of tokens) {
    if (token.type !== 'operator') {
      operands.push(token);
      continue;
    }
    const state = context.state;
    const numbers = operands.filter((item) => item.type === 'number').map((item) => item.value);
    switch (token.value) {
      case 'q':
        saveState(context);
        break;
      case 'Q':
        restoreState(context);
        break;
      case 'cm':
        if (numbers.length >= 6) state.ctm = multiply(numbers.slice(-6), state.ctm);
        break;
      case 'BT':
        state.matrix = [1, 0, 0, 1, 0, 0];
        state.lineMatrix = [1, 0, 0, 1, 0, 0];
        break;
      case 'ET':
        break;
      case 'Tf': {
        const name = operands.find((item) => item.type === 'name');
        const size = numbers.length ? numbers[numbers.length - 1] : null;
        if (name) context.font = context.fonts.get(name.value) || context.font;
        if (size !== null) state.fontSize = size;
        break;
      }
      case 'Td':
        if (numbers.length >= 2) translateLine(state, numbers[numbers.length - 2], numbers[numbers.length - 1]);
        break;
      case 'TD':
        if (numbers.length >= 2) {
          state.leading = -numbers[numbers.length - 1];
          translateLine(state, numbers[numbers.length - 2], numbers[numbers.length - 1]);
        }
        break;
      case 'Tm':
        if (numbers.length >= 6) {
          state.lineMatrix = numbers.slice(-6);
          state.matrix = state.lineMatrix.slice();
        }
        break;
      case 'T*':
        translateLine(state, 0, -state.leading);
        break;
      case 'TL':
        if (numbers.length) state.leading = numbers[numbers.length - 1];
        break;
      case 'Tc':
        if (numbers.length) state.charSpacing = numbers[numbers.length - 1];
        break;
      case 'Tw':
        if (numbers.length) state.wordSpacing = numbers[numbers.length - 1];
        break;
      case 'Tz':
        if (numbers.length) state.horizontalScale = numbers[numbers.length - 1] / 100;
        break;
      case 'Ts':
        if (numbers.length) state.rise = numbers[numbers.length - 1];
        break;
      case 'Tj': {
        const item = operands[operands.length - 1];
        if (item?.type === 'string') showString(context, item.value, items);
        break;
      }
      case 'TJ': {
        const array = operands.find((item) => item.type === 'array');
        if (!array) break;
        for (const entry of array.value) {
          if (entry.type === 'string') {
            showString(context, entry.value, items);
          } else if (entry.type === 'number') {
            const shift = (-entry.value / 1000) * state.fontSize * state.horizontalScale;
            advanceText(state, shift, 0);
          }
        }
        break;
      }
      case "'": {
        translateLine(state, 0, -state.leading);
        const item = operands[operands.length - 1];
        if (item?.type === 'string') showString(context, item.value, items);
        break;
      }
      case '"': {
        if (numbers.length >= 2) {
          state.wordSpacing = numbers[numbers.length - 2];
          state.charSpacing = numbers[numbers.length - 1];
        }
        translateLine(state, 0, -state.leading);
        const item = operands[operands.length - 1];
        if (item?.type === 'string') showString(context, item.value, items);
        break;
      }
      case 'Do': {
        const name = operands.find((item) => item.type === 'name');
        const target = name ? context.xobjects.get(name.value) : null;
        if (target && context.depth < 8) runForm(target, context, items);
        break;
      }
      default:
        break;
    }
    operands.length = 0;
  }
}

function runForm(formObject, context, items) {
  const { resolver } = context;
  const savedCtm = context.state.ctm;
  const savedFont = context.font;
  const savedStack = context.stack;
  const matrix = resolver.resolve(dictGet(formObject, 'Matrix'));
  if (matrix?.array) {
    const values = matrix.array.map((item) => item.number ?? 0);
    if (values.length >= 6) context.state.ctm = multiply(values.slice(0, 6), context.state.ctm);
  }
  const resources = resolver.resolve(dictGet(formObject, 'Resources'));
  const fonts = mergeFonts(context.fonts, resources, resolver);
  const xobjects = mergeXObjects(context.xobjects, resources, resolver);
  const data = resolver.streamOf(formObject);
  if (data) {
    const inner = createContext(fonts, xobjects, resolver, context.sink);
    inner.font = context.font;
    inner.depth = context.depth + 1;
    inner.state.ctm = context.state.ctm.slice();
    runContent(tokenize(data), inner, items);
  }
  context.state.ctm = savedCtm;
  context.font = savedFont;
  context.stack = savedStack;
}

function mergeFonts(base, resources, resolver) {
  const fonts = new Map(base);
  const fontDict = resolver.resolve(dictGet(resources, 'Font'));
  if (fontDict?.dict) {
    for (const [name, value] of fontDict.dict) {
      try {
        fonts.set(name, buildFontInfo(resolver.resolve(value), resolver.resolve, resolver.streamOf));
      } catch {
        // 单个字体解析失败不影响其他文字。
      }
    }
  }
  return fonts;
}

function mergeXObjects(base, resources, resolver) {
  const xobjects = new Map(base);
  const xobjectDict = resolver.resolve(dictGet(resources, 'XObject'));
  if (xobjectDict?.dict) {
    for (const [name, value] of xobjectDict.dict) {
      const object = resolver.resolve(value);
      if (dictGet(object, 'Subtype')?.name === 'Form') xobjects.set(name, object);
    }
  }
  return xobjects;
}

function isSpaceCharacter(character) {
  return character === ' ' || character === '\t' || character === '\u00a0';
}

/** 同一行内的片段排序拼接；片段之间有明显空隙时补空格。 */
function joinRow(items) {
  const sorted = items.slice().sort((first, second) => first.x - second.x);
  let line = '';
  let previous = null;
  for (const item of sorted) {
    if (!item.text) continue;
    if (previous) {
      const gap = item.x - previous.endX;
      const reference = Math.max(previous.size, item.size);
      const needsSpace = gap > reference * 0.3
        && !isSpaceCharacter(line[line.length - 1] || '')
        && !isSpaceCharacter(item.text[0]);
      if (needsSpace) line += ' ';
    }
    line += item.text;
    previous = item;
  }
  return line;
}

function median(values) {
  if (!values.length) return 0;
  const sorted = values.slice().sort((first, second) => first - second);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** 按基线把文字片段聚成文本行，行距明显变大时插入空行。 */
function itemsToLines(items) {
  const usable = items.filter((item) => item.upright && item.text.trim() !== '');
  if (!usable.length) return [];
  const baseSize = median(usable.map((item) => item.size)) || 12;
  const rows = [];
  for (const item of usable) {
    const tolerance = Math.max(baseSize * 0.45, 2);
    let row = rows.find((candidate) => Math.abs(candidate.y - item.y) <= tolerance);
    if (!row) {
      row = { y: item.y, items: [] };
      rows.push(row);
    }
    row.items.push(item);
    // 让行基线向新片段缓慢靠拢，避免倾斜文本把一行拆碎。
    row.y = (row.y * (row.items.length - 1) + item.y) / row.items.length;
  }
  rows.sort((first, second) => second.y - first.y);
  const gaps = [];
  for (let index = 1; index < rows.length; index += 1) {
    const distance = rows[index - 1].y - rows[index].y;
    if (distance > 0) gaps.push(distance);
  }
  const typical = median(gaps);
  const lines = [];
  rows.forEach((row, index) => {
    if (index > 0 && typical > 0) {
      const distance = rows[index - 1].y - row.y;
      if (distance > typical * 1.8 && lines[lines.length - 1] !== '') lines.push('');
    }
    lines.push(joinRow(row.items).replace(/[ \t]+/g, ' ').trim());
  });
  return lines;
}

function findRoot(bytes, resolver) {
  const tail = LATIN1.decode(bytes.subarray(Math.max(0, bytes.length - 8192)));
  const matches = [...tail.matchAll(/\/Root\s+(\d+)\s+\d+\s+R/g)];
  const last = matches.pop();
  if (last && objectByNumber(resolver, Number(last[1]))?.dict) return Number(last[1]);
  for (const number of resolver.numbers()) {
    const value = objectByNumber(resolver, number);
    if (dictGet(value, 'Type')?.name === 'Catalog') return number;
  }
  return null;
}

function collectPages(resolver, rootNumber) {
  const root = resolver.resolve({ ref: [rootNumber, 0] });
  const pages = [];
  const visited = new Set();
  const walk = (node) => {
    if (!node || !node.dict || visited.has(node)) return;
    visited.add(node);
    if (dictGet(node, 'Type')?.name === 'Page') {
      pages.push(node);
      return;
    }
    const kids = resolver.resolve(dictGet(node, 'Kids'));
    if (kids?.array) {
      for (const kid of kids.array) walk(resolver.resolve(kid));
    }
  };
  walk(resolver.resolve(dictGet(root, 'Pages')));
  if (!pages.length && dictGet(root, 'Type')?.name === 'Page') pages.push(root);
  return pages;
}

function pageContent(page, resolver, warnings) {
  const contents = dictGet(page, 'Contents');
  const references = contents?.array ? contents.array : contents ? [contents] : [];
  const chunks = [];
  for (const reference of references) {
    try {
      const data = resolver.streamOf(reference);
      if (data) chunks.push(data);
    } catch (error) {
      warnings.push(error.message);
    }
  }
  if (!chunks.length) return null;
  const total = chunks.reduce((sum, chunk) => sum + chunk.length + 1, 0);
  const content = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    content.set(chunk, offset);
    offset += chunk.length;
    content[offset] = 0x0a;
    offset += 1;
  }
  return content;
}

/** 页面可见区域内是否存在文字片段，用来区分正文与被裁掉的内容。 */
function createVisibilityFilter(page, resolver) {
  const mediaBox = resolver.resolve(dictGet(page, 'MediaBox'));
  const cropBox = resolver.resolve(dictGet(page, 'CropBox')) || mediaBox;
  const box = cropBox?.array?.map((item) => item.number ?? 0);
  if (!box || box.length < 4) return () => true;
  const left = Math.min(box[0], box[2]);
  const right = Math.max(box[0], box[2]);
  const bottom = Math.min(box[1], box[3]);
  const top = Math.max(box[1], box[3]);
  return (item) => item.x >= left - 1 && item.x <= right + 1 && item.y >= bottom - 1 && item.y <= top + 1;
}

/**
 * 提取 PDF 文字，返回按页面排列的文本行。
 * @param {Uint8Array} bytes PDF 文件内容
 * @returns {{lines: string[], pageCount: number, warnings: string[], unmapped: number}}
 */
export function extractPdfLines(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new Error('PDF 内容必须是字节数组。');
  if (bytes.length < 8 || LATIN1.decode(bytes.subarray(0, 5)) !== '%PDF-') {
    throw new Error('这不是有效的 PDF 文件。');
  }
  const head = LATIN1.decode(bytes.subarray(0, Math.min(bytes.length, 65536)));
  const tail = LATIN1.decode(bytes.subarray(Math.max(0, bytes.length - 65536)));
  if (/\/Encrypt\b/.test(head) || /\/Encrypt\b/.test(tail)) {
    throw new Error('这份 PDF 已加密，无法在浏览器中读取文字。请先用阅读器另存为未加密版本。');
  }
  const resolver = buildResolver(bytes);
  resolver.loadObjectStreams();
  const rootNumber = findRoot(bytes, resolver);
  if (rootNumber === null) throw new Error('PDF 结构不完整，找不到页面目录。');
  const pages = collectPages(resolver, rootNumber);
  if (!pages.length) throw new Error('PDF 中没有可读取的页面。');

  const warnings = [];
  const sink = { unmapped: 0 };
  const lines = [];
  for (const page of pages) {
    const content = pageContent(page, resolver, warnings);
    if (!content) continue;
    const resources = resolver.resolve(dictGet(page, 'Resources'));
    const fonts = mergeFonts(new Map(), resources, resolver);
    const xobjects = mergeXObjects(new Map(), resources, resolver);
    const context = createContext(fonts, xobjects, resolver, sink);
    const items = [];
    try {
      runContent(tokenize(content), context, items);
    } catch (error) {
      warnings.push(`有一页文字提取不完整：${error.message}`);
    }
    const visible = createVisibilityFilter(page, resolver);
    lines.push(...itemsToLines(items.filter(visible)));
  }

  if (!lines.some((line) => line.trim() !== '')) {
    throw new Error('这份 PDF 没有可提取的文字层，可能是扫描图片版。需要先用 OCR 转换成文字版，或改用 Word/文本题库。');
  }
  if (sink.unmapped > 0) {
    warnings.push(`有 ${sink.unmapped} 个字符缺少字体映射，已跳过。`);
  }
  return { lines, pageCount: pages.length, warnings, unmapped: sink.unmapped };
}

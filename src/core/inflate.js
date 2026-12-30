// 纯 JavaScript 的 DEFLATE 解压实现：docx（ZIP）与 PDF 的 FlateDecode 都依赖它。
// 不使用浏览器或 Node 专属 API，保证离线环境与测试环境都能运行。

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DISTANCE_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DISTANCE_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

class BitReader {
  constructor(bytes) {
    this.bytes = bytes;
    this.position = 0;
    this.buffer = 0;
    this.count = 0;
  }

  bit() {
    if (this.count === 0) {
      if (this.position >= this.bytes.length) throw new Error('压缩数据意外结束');
      this.buffer = this.bytes[this.position];
      this.position += 1;
      this.count = 8;
    }
    const value = this.buffer & 1;
    this.buffer >>= 1;
    this.count -= 1;
    return value;
  }

  bits(length) {
    let value = 0;
    for (let index = 0; index < length; index += 1) value |= this.bit() << index;
    return value;
  }

  alignToByte() {
    this.buffer = 0;
    this.count = 0;
  }

  readUint16() {
    if (this.position + 2 > this.bytes.length) throw new Error('压缩数据意外结束');
    const value = this.bytes[this.position] | (this.bytes[this.position + 1] << 8);
    this.position += 2;
    return value;
  }

  readBytes(length) {
    if (this.position + length > this.bytes.length) throw new Error('压缩数据意外结束');
    const slice = this.bytes.subarray(this.position, this.position + length);
    this.position += length;
    return slice;
  }
}

class Output {
  constructor(size) {
    this.data = new Uint8Array(Math.max(1024, size));
    this.length = 0;
  }

  ensure(extra) {
    if (this.length + extra <= this.data.length) return;
    let size = this.data.length * 2;
    while (size < this.length + extra) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.data.subarray(0, this.length));
    this.data = next;
  }

  writeByte(value) {
    this.ensure(1);
    this.data[this.length] = value;
    this.length += 1;
  }

  writeSlice(slice) {
    this.ensure(slice.length);
    this.data.set(slice, this.length);
    this.length += slice.length;
  }

  copy(distance, length) {
    if (distance > this.length) throw new Error('压缩数据中的回溯距离越界');
    this.ensure(length);
    const start = this.length - distance;
    for (let index = 0; index < length; index += 1) {
      this.data[this.length + index] = this.data[start + index];
    }
    this.length += length;
  }

  finish() {
    return this.data.slice(0, this.length);
  }
}

function buildTable(lengths) {
  let maxBits = 0;
  for (const length of lengths) if (length > maxBits) maxBits = length;
  const countByLength = new Array(maxBits + 1).fill(0);
  for (const length of lengths) if (length > 0) countByLength[length] += 1;
  const nextCode = new Array(maxBits + 1).fill(0);
  let code = 0;
  for (let bits = 1; bits <= maxBits; bits += 1) {
    code = (code + countByLength[bits - 1]) << 1;
    nextCode[bits] = code;
  }
  const table = new Map();
  for (let symbol = 0; symbol < lengths.length; symbol += 1) {
    const length = lengths[symbol];
    if (length === 0) continue;
    table.set(length * 65536 + nextCode[length], symbol);
    nextCode[length] += 1;
  }
  return { table, maxBits };
}

function decodeSymbol(reader, { table, maxBits }) {
  let code = 0;
  for (let length = 1; length <= maxBits; length += 1) {
    code = (code << 1) | reader.bit();
    const symbol = table.get(length * 65536 + code);
    if (symbol !== undefined) return symbol;
  }
  throw new Error('压缩数据中的 Huffman 编码无效');
}

const FIXED_LITERAL = buildTable(Array.from({ length: 288 }, (_, index) => (index < 144 ? 8 : index < 256 ? 9 : index < 280 ? 7 : 8)));
const FIXED_DISTANCE = buildTable(new Array(30).fill(5));

function inflateBlock(reader, output, literalTable, distanceTable) {
  for (;;) {
    const symbol = decodeSymbol(reader, literalTable);
    if (symbol < 256) {
      output.writeByte(symbol);
      continue;
    }
    if (symbol === 256) return;
    const lengthIndex = symbol - 257;
    if (lengthIndex >= LENGTH_BASE.length) throw new Error('压缩数据中的长度码无效');
    const length = LENGTH_BASE[lengthIndex] + reader.bits(LENGTH_EXTRA[lengthIndex]);
    const distanceSymbol = decodeSymbol(reader, distanceTable);
    if (distanceSymbol >= DISTANCE_BASE.length) throw new Error('压缩数据中的距离码无效');
    const distance = DISTANCE_BASE[distanceSymbol] + reader.bits(DISTANCE_EXTRA[distanceSymbol]);
    output.copy(distance, length);
  }
}

/** 解压原始 DEFLATE 数据（无 zlib 头）。 */
export function inflateRaw(input) {
  const reader = new BitReader(input);
  const output = new Output(input.length * 4);
  let final = 0;
  do {
    final = reader.bits(1);
    const type = reader.bits(2);
    if (type === 0) {
      reader.alignToByte();
      const length = reader.readUint16();
      const inverse = reader.readUint16();
      if ((length ^ 0xffff) !== inverse) throw new Error('压缩数据中的存储块长度校验失败');
      output.writeSlice(reader.readBytes(length));
    } else if (type === 1) {
      inflateBlock(reader, output, FIXED_LITERAL, FIXED_DISTANCE);
    } else if (type === 2) {
      const literalCount = reader.bits(5) + 257;
      const distanceCount = reader.bits(5) + 1;
      const codeLengthCount = reader.bits(4) + 4;
      const codeLengths = new Array(19).fill(0);
      for (let index = 0; index < codeLengthCount; index += 1) {
        codeLengths[CODE_LENGTH_ORDER[index]] = reader.bits(3);
      }
      const codeLengthTable = buildTable(codeLengths);
      const total = literalCount + distanceCount;
      const lengths = [];
      while (lengths.length < total) {
        const symbol = decodeSymbol(reader, codeLengthTable);
        if (symbol < 16) {
          lengths.push(symbol);
        } else if (symbol === 16) {
          if (lengths.length === 0) throw new Error('压缩数据中的码长重复码无效');
          const previous = lengths[lengths.length - 1];
          const repeat = 3 + reader.bits(2);
          for (let index = 0; index < repeat && lengths.length < total; index += 1) lengths.push(previous);
        } else {
          const repeat = symbol === 17 ? 3 + reader.bits(3) : 11 + reader.bits(7);
          for (let index = 0; index < repeat && lengths.length < total; index += 1) lengths.push(0);
        }
      }
      inflateBlock(
        reader,
        output,
        buildTable(lengths.slice(0, literalCount)),
        buildTable(lengths.slice(literalCount, total)),
      );
    } else {
      throw new Error('压缩数据中的块类型无效');
    }
  } while (!final);
  return output.finish();
}

/** 解压 zlib 数据；PDF 的 FlateDecode 有时不带 zlib 头，这里两种都接受。 */
export function inflate(input) {
  if (input.length >= 2) {
    const cmf = input[0];
    const flg = input[1];
    if ((cmf & 0x0f) === 8 && ((cmf << 8) | flg) % 31 === 0) {
      if (flg & 0x20) throw new Error('不支持带预置字典的 zlib 数据');
      return inflateRaw(input.subarray(2));
    }
  }
  return inflateRaw(input);
}

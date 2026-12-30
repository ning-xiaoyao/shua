import { inflateRaw } from './inflate.js';

function viewOf(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** 读取 ZIP 压缩包中指定条目解压后的内容，供 docx 解析使用。 */
export function readZipEntry(bytes, entryName) {
  const view = viewOf(bytes);
  let directory = -1;
  const minimum = Math.max(0, bytes.length - 65557);
  for (let offset = bytes.length - 22; offset >= minimum; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      directory = offset;
      break;
    }
  }
  if (directory < 0) throw new Error('这不是有效的 docx 文件（缺少 ZIP 目录）。');

  const entryCount = view.getUint16(directory + 10, true);
  const centralOffset = view.getUint32(directory + 16, true);
  if (centralOffset === 0xffffffff || entryCount === 0xffff) {
    throw new Error('暂不支持 ZIP64 格式的 docx 文件。');
  }

  let cursor = centralOffset;
  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== 0x02014b50) {
      throw new Error('docx 的 ZIP 目录已损坏。');
    }
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = new TextDecoder('utf-8').decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    if (name === entryName) {
      if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) {
        throw new Error('docx 的文件头已损坏。');
      }
      const localNameLength = view.getUint16(localOffset + 26, true);
      const localExtraLength = view.getUint16(localOffset + 28, true);
      const start = localOffset + 30 + localNameLength + localExtraLength;
      const data = bytes.subarray(start, start + compressedSize);
      let content;
      if (method === 0) content = data;
      else if (method === 8) content = inflateRaw(data);
      else throw new Error(`docx 使用了不支持的压缩方式（${method}）。`);
      if (uncompressedSize !== 0 && content.length !== uncompressedSize) {
        throw new Error('docx 内容解压后的大小与目录记录不一致。');
      }
      return content;
    }
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  throw new Error(`docx 中没有找到 ${entryName}。`);
}

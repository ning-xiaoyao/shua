import { readZipEntry } from './zip.js';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(text) {
  return text.replace(/&(#x?[0-9A-Fa-f]+|[a-zA-Z]+);/g, (match, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : match;
    }
    return ENTITIES[body] ?? match;
  });
}

/** 把 docx 的 document.xml 转成按行排列的纯文本，保留空行作为题目分隔线索。 */
export function xmlToLines(xml) {
  const lines = [];
  const pattern = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:t\s*\/>|<w:br\s*\/?>|<w:cr\s*\/?>|<w:tab\s*\/?>/g;
  for (const paragraph of xml.split('</w:p>')) {
    // 末尾的节属性等残留不是段落，跳过以免多出空行。
    if (!paragraph.includes('<w:p')) continue;
    let text = '';
    for (const match of paragraph.matchAll(pattern)) {
      const token = match[0];
      // <w:tab/> 同样以 <w:t 开头，必须先判断制表符与换行，再处理文字。
      if (token.startsWith('<w:tab')) text += '\t';
      else if (token.startsWith('<w:br') || token.startsWith('<w:cr')) text += '\n';
      else if (match[1] !== undefined) text += decodeEntities(match[1]);
    }
    for (const line of text.split('\n')) lines.push(line.replace(/\u00a0/g, ' ').trim());
  }
  return lines;
}

/** 读取 docx 文件（Uint8Array）并返回文本行。 */
export function docxToLines(bytes) {
  const xml = new TextDecoder('utf-8').decode(readZipEntry(bytes, 'word/document.xml'));
  return xmlToLines(xml);
}

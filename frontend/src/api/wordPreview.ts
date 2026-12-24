// Read text only. Never render document markup, external links, macros or embedded objects.
const maxSize = 30 * 1024 * 1024;
const invalid = () => Error('Не удалось прочитать документ Word');
const utf16 = new TextDecoder('utf-16le');

async function docx(blob: Blob, view: DataView) {
  const size = view.byteLength;
  const u32 = (i: number) => view.getUint32(i, true);
  const u16 = (i: number) => view.getUint16(i, true);
  const decoder = new TextDecoder();
  for (let end = size - 22; end >= Math.max(0, size - 65557); end--) {
    if (u32(end) !== 0x06054b50) continue;
    let pos = u32(end + 16);
    while (pos + 46 <= end && u32(pos) === 0x02014b50) {
      const length = u16(pos + 28);
      const name = decoder.decode(new Uint8Array(view.buffer, pos + 46, length));
      if (name === 'word/document.xml') {
        const offset = u32(pos + 42);
        const start = offset + 30 + u16(offset + 26) + u16(offset + 28);
        const method = u16(pos + 10);
        if (u32(offset) !== 0x04034b50 || u32(pos + 24) > maxSize || ![0,8].includes(method)) throw invalid();
        const stream = blob.slice(start, start + u32(pos + 20)).stream();
        const reader = (method ? stream.pipeThrough(new DecompressionStream('deflate-raw')) : stream).getReader();
        let xml = '', bytes = 0;
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          bytes += chunk.value.length;
          if (bytes > maxSize) { await reader.cancel(); throw invalid(); }
          xml += decoder.decode(chunk.value, {stream:true});
        }
        xml += decoder.decode();
        if (bytes !== u32(pos + 24) || xml.includes('<!DOCTYPE')) throw invalid();
        const parsed = new DOMParser().parseFromString(xml, 'application/xml');
        if (parsed.querySelector('parsererror')) throw invalid();
        const paragraphs = parsed.getElementsByTagNameNS('*', 'p');
        return Array.from(paragraphs, p => Array.from(p.getElementsByTagNameNS('*', 't'),
          node => node.textContent).join('')).join('\n');
      }
      pos += 46 + length + u16(pos + 30) + u16(pos + 32);
    }
    break;
  }
  throw invalid();
}

// Word 97–2003 compound files. Follow bounded FAT chains, then the CLX text piece table.
function doc(view: DataView) {
  const word = (i: number) => view.getUint32(i, true);
  const sector = 2 ** view.getUint16(30, true);
  if (word(0) !== 0xe011cfd0 || ![512,4096].includes(sector)) throw invalid();
  const base = (id: number) => {
    if ((id + 2) * sector > view.byteLength) throw invalid();
    return (id + 1) * sector;
  };
  const fat = Array.from({length:109}, (_, i) => word(76 + i * 4));
  let extra = word(68);
  while (extra < 0xfffffffa && fat.length * sector <= view.byteLength) {
    const pos = base(extra);
    for (let i = 0; i < sector - 4; i += 4) fat.push(word(pos + i));
    extra = word(pos + sector - 4);
  }
  function chain(id: number, mini?: { data: DataView; index: DataView }) {
    const block = mini ? 64 : sector;
    const offsets: number[] = [];
    const seen = new Set<number>();
    while (id !== 0xfffffffe) {
      if (seen.has(id) || offsets.length * block >= maxSize) throw invalid();
      seen.add(id);
      offsets.push(mini ? id * block : base(id));
      id = mini ? mini.index.getUint32(id * 4, true) :
        word(base(fat[Math.floor(id * 4 / sector)]) + id * 4 % sector);
    }
    const result = new Uint8Array(offsets.length * block);
    offsets.forEach((start, i) => result.set(new Uint8Array((mini?.data ?? view).buffer, start, block), i * block));
    return new DataView(result.buffer);
  }
  const directory = chain(word(48));
  function read(name: string) {
    for (let i = 0; i < directory.byteLength; i += 128) {
      const entry = utf16.decode(new Uint8Array(directory.buffer, i, 64)).split('\0')[0];
      if (entry !== name) continue;
      const start = directory.getUint32(i + 116, true);
      return directory.getUint32(i + 120, true) >= 4096 ? chain(start) :
        chain(start, { data: chain(directory.getUint32(116, true)), index: chain(word(60)) });
    }
    throw invalid();
  }
  const main = read('WordDocument');
  const flags = main.getUint16(10, true);
  if (main.getUint16(0,true) !== 0xa5ec || flags & 0x100) throw invalid();
  const table = read(flags & 0x200 ? '1Table' : '0Table');
  let pos = main.getUint32(0x1a2, true);
  while (table.getUint8(pos) === 1) pos += 3 + table.getUint16(pos + 1, true);
  if (table.getUint8(pos) !== 2) throw invalid();
  const count = (table.getUint32(pos + 1, true) - 4) / 12;
  if (!Number.isInteger(count) || count > table.byteLength / 12) throw invalid();
  pos += 5;
  let text = '';
  const ansi = new TextDecoder(main.getUint16(6, true) === 0x419 ? 'windows-1251' : 'windows-1252');
  for (let i = 0; i < count; i++) {
    const length = table.getUint32(pos + (i + 1) * 4, true) - table.getUint32(pos + i * 4, true);
    if (length < 0 || text.length + length > maxSize) throw invalid();
    const fc = table.getUint32(pos + (count + 1) * 4 + i * 8 + 2, true);
    const compressed = fc & 0x40000000;
    const offset = (fc & 0x3fffffff) / (compressed ? 2 : 1);
    const bytes = new Uint8Array(main.buffer, offset, length * (compressed ? 1 : 2));
    text += (compressed ? ansi : utf16).decode(bytes);
  }
  return text.replace(/[\r\v]/g, '\n').replace(/[\x00-\x08\x0c-\x1f]/g, ' ');
}

export async function wordText(file: Blob, name: string) {
  if (!file.size || file.size > maxSize) throw invalid();
  const view = new DataView(await file.arrayBuffer());
  const text = /\.docx$/i.test(name) ? await docx(file, view) : doc(view);
  if (!text.trim()) throw invalid();
  return text;
}

import type { OrderExportSpec, OrderRow } from './orders-contract.ts';

const ascii = (text: string) => Uint8Array.from(text, (character) => character.charCodeAt(0));
const xml = (text: string) => Array.from(text, (character) => {
  const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
  if (Object.hasOwn(entities, character)) return entities[character];
  const code = character.codePointAt(0)!;
  return code < 32 ? ' ' : code > 126 ? '&#' + code + ';' : character;
}).join('');

function storeZip(entries: [string, Uint8Array<ArrayBuffer>][]) {
  const size = 22 + entries.reduce((total, [name, bytes]) => total + 76 + name.length * 2 + bytes.length, 0);
  const output = new Uint8Array(size);
  const view = new DataView(output.buffer);
  const directory: { name: Uint8Array; crc: number; bytes: number; offset: number }[] = [];
  let position = 0;
  for (const [name, bytes] of entries) {
    const filename = ascii(name);
    let crc = 0xFFFFFFFF;
    for (const byte of bytes) {
      crc ^= byte;
      for (let index = 0; index < 8; index++) crc = (crc >>> 1) ^ (crc & 1 ? 0xEDB88320 : 0);
    }
    crc = (crc ^ 0xFFFFFFFF) >>> 0;
    directory.push({ name: filename, crc, bytes: bytes.length, offset: position });
    view.setUint32(position, 0x04034B50, true);
    view.setUint16(position + 4, 20, true);
    view.setUint32(position + 14, crc, true);
    view.setUint32(position + 18, bytes.length, true);
    view.setUint32(position + 22, bytes.length, true);
    view.setUint16(position + 26, filename.length, true);
    output.set(filename, position + 30);
    output.set(bytes, position + 30 + filename.length);
    position += 30 + filename.length + bytes.length;
  }
  const startDirectory = position;
  for (const entry of directory) {
    view.setUint32(position, 0x02014B50, true);
    view.setUint16(position + 4, 20, true);
    view.setUint16(position + 6, 20, true);
    view.setUint32(position + 16, entry.crc, true);
    view.setUint32(position + 20, entry.bytes, true);
    view.setUint32(position + 24, entry.bytes, true);
    view.setUint16(position + 28, entry.name.length, true);
    view.setUint32(position + 42, entry.offset, true);
    output.set(entry.name, position + 46);
    position += 46 + entry.name.length;
  }
  view.setUint32(position, 0x06054B50, true);
  view.setUint16(position + 8, directory.length, true);
  view.setUint16(position + 10, directory.length, true);
  view.setUint32(position + 12, position - startDirectory, true);
  view.setUint32(position + 16, startDirectory, true);
  return output;
}

export function previewWorkbook(data: string[][], sheetName: 'Orders' | 'Report') {
  const sheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const docs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const rels = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const contents = 'http://schemas.openxmlformats.org/package/2006/content-types';
  const cells = data.map((row, index) => '<row r="' + (index + 1) + '">' + row.map((value, column) => '<c r="'
    + String.fromCharCode(65 + column) + (index + 1) + '" t="inlineStr"><is><t>' + xml(value) + '</t></is></c>').join('') + '</row>').join('');
  return storeZip([
    ['[Content_Types].xml', ascii('<Types xmlns="' + contents + '"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>')],
    ['_rels/.rels', ascii('<Relationships xmlns="' + rels + '"><Relationship Id="rId1" Type="' + docs + '/officeDocument" Target="xl/workbook.xml"/></Relationships>')],
    ['xl/workbook.xml', ascii('<workbook xmlns="' + sheet + '" xmlns:r="' + docs + '"><sheets><sheet name="' + sheetName + '" sheetId="1" r:id="rId1"/></sheets></workbook>')],
    ['xl/_rels/workbook.xml.rels', ascii('<Relationships xmlns="' + rels + '"><Relationship Id="rId1" Type="' + docs
      + '/worksheet" Target="worksheets/sheet1.xml"/></Relationships>')],
    ['xl/worksheets/sheet1.xml', ascii('<worksheet xmlns="' + sheet + '"><sheetData>' + cells + '</sheetData></worksheet>')],
  ]);
}
export function orderPreviewExport(rows: OrderRow[], format: OrderExportSpec['format']) {
  const workbook = previewWorkbook([
    ['PMS sample order export'],
    ['Reference', 'Purchase order number', 'Customer', 'Date', 'Status', 'Currency', 'Order amount', 'Outstanding invoices'],
    ...rows.map((row) => [row.reference, row.number, row.customer, row.date, row.status, row.currency, row.purchaseAmount, row.balance]),
  ], 'Orders');
  return format === 'xlsx' ? workbook : storeZip([['Purchase orders.xlsx', workbook]]);
}

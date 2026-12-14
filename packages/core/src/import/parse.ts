import { parse as parseCsv } from 'csv-parse/sync';
import ExcelJS from 'exceljs';
import { ValidationError } from '../errors';

export interface ParsedSheet {
  headers: string[];
  /** Data rows (without header), every cell a trimmed string; dates as `YYYY-MM-DD`. */
  rows: string[][];
  sheetNames?: string[];
}

export const MAX_IMPORT_ROWS = 20_000;

/** UTF-8 when valid, otherwise Windows-1252 (what Excel's "CSV" export writes in NL). */
function decodeText(buffer: Buffer): string {
  try {
    // `decode` already drops a leading BOM (ignoreBOM defaults to false).
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('windows-1252').decode(buffer);
  }
}

/** Dutch Excel writes `;`; pick the delimiter that splits the header line the most. */
function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const candidates = [',', ';', '\t', '|'];
  return candidates.map((d) => ({ d, n: firstLine.split(d).length })).sort((a, b) => b.n - a.n)[0]!
    .d;
}

export function isXlsx(filename: string, buffer: Buffer): boolean {
  // XLSX is a zip: "PK\x03\x04".
  return /\.xlsx$/i.test(filename) || (buffer[0] === 0x50 && buffer[1] === 0x4b);
}

export async function parseSpreadsheet(
  buffer: Buffer,
  filename: string,
  sheet?: string,
): Promise<ParsedSheet> {
  const parsed = isXlsx(filename, buffer) ? await parseXlsx(buffer, sheet) : parseCsvBuffer(buffer);
  if (parsed.headers.length === 0) throw new ValidationError('The file has no header row');
  if (parsed.rows.length > MAX_IMPORT_ROWS) {
    throw new ValidationError(
      `Import files are limited to ${MAX_IMPORT_ROWS} rows; split the file`,
    );
  }
  return parsed;
}

function clean(rows: string[][]): ParsedSheet {
  const nonEmpty = rows.filter((r) => r.some((c) => c !== ''));
  const [header = [], ...data] = nonEmpty;
  const headers = header.map((h, i) => h || `Column ${i + 1}`);
  // Rows are padded/truncated to the header width so indexes line up.
  const rowsOut = data.map((r) => headers.map((_, i) => r[i] ?? ''));
  return { headers, rows: rowsOut };
}

function parseCsvBuffer(buffer: Buffer): ParsedSheet {
  const text = decodeText(buffer);
  let records: string[][];
  try {
    records = parseCsv(text, {
      delimiter: detectDelimiter(text),
      relax_column_count: true,
      relax_quotes: true,
      skip_empty_lines: true,
      trim: true,
    }) as string[][];
  } catch (error) {
    throw new ValidationError(
      `The CSV file could not be read: ${error instanceof Error ? error.message : 'invalid format'}`,
    );
  }
  return clean(records.map((r) => r.map((c) => String(c ?? '').trim())));
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('result' in value) return cellText(value.result as ExcelJS.CellValue);
    if ('richText' in value)
      return value.richText
        .map((t) => t.text)
        .join('')
        .trim();
    if ('text' in value) return String(value.text).trim();
    if ('error' in value) return '';
  }
  return String(value).trim();
}

async function parseXlsx(buffer: Buffer, sheet?: string): Promise<ParsedSheet> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    throw new ValidationError('The Excel file could not be read');
  }
  const sheetNames = workbook.worksheets.map((w) => w.name);
  const worksheet = sheet ? workbook.getWorksheet(sheet) : workbook.worksheets[0];
  if (!worksheet) throw new ValidationError('That worksheet does not exist');

  const rows: string[][] = [];
  worksheet.eachRow({ includeEmpty: false }, (row) => {
    const cells: string[] = [];
    // `row.values` is 1-based and sparse.
    const width = row.cellCount;
    for (let c = 1; c <= width; c++) cells.push(cellText(row.getCell(c).value));
    rows.push(cells);
  });
  return { ...clean(rows), sheetNames };
}

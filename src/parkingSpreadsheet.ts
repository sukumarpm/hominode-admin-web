import { csvCells, spreadsheetRows } from './parkingBulk';
export async function parseParkingFile(file: File) {
  if (file.size > 5 * 1024 * 1024) throw Error('Files must be at most 5 MB.');
  if (/\.csv$/i.test(file.name)) return spreadsheetRows(csvCells(await file.text()));
  if (!/\.xlsx$/i.test(file.name)) throw Error('Choose an XLSX or CSV file.');
  const { readSheet } = await import('read-excel-file/browser');
  return spreadsheetRows(await readSheet(file, 1));
}

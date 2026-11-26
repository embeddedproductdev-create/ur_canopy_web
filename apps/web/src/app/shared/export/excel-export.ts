import * as ExcelJS from "exceljs";

export type SheetCell = string | number | null;

/** One worksheet with a bold header row. */
export async function workbookBytes(sheetName: string, header: readonly string[], rows: readonly (readonly SheetCell[])[]): Promise<ArrayBuffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(sheetName);
  sheet.addRow([...header]);
  sheet.getRow(1).font = { bold: true };
  for (const row of rows) sheet.addRow([...row]);
  sheet.columns.forEach((column) => (column.width = 22));
  return (await workbook.xlsx.writeBuffer()) as ArrayBuffer;
}

/** Builds the workbook and hands it to the browser as a download. */
export async function downloadWorkbook(fileName: string, sheetName: string, header: readonly string[], rows: readonly (readonly SheetCell[])[]): Promise<void> {
  const bytes = await workbookBytes(sheetName, header, rows);
  const blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

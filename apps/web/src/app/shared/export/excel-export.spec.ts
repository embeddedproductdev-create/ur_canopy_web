import * as ExcelJS from "exceljs";
import { workbookBytes } from "./excel-export";

describe("excel export", () => {
  it("writes a header row and the data rows into one sheet", async () => {
    const bytes = await workbookBytes("Monthly", ["Month", "kWh"], [["Oct", 1200.5], ["Nov", null]]);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes);
    const sheet = workbook.getWorksheet("Monthly")!;
    expect(sheet.getRow(1).values).toEqual([undefined, "Month", "kWh"]);
    expect(sheet.getRow(2).values).toEqual([undefined, "Oct", 1200.5]);
    expect(sheet.getRow(3).getCell(1).value).toBe("Nov");
    expect(sheet.getRow(3).getCell(2).value).toBeNull();
  });

  it("makes the header row bold", async () => {
    const bytes = await workbookBytes("Sheet", ["A"], []);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes);
    expect(workbook.getWorksheet("Sheet")!.getRow(1).font?.bold).toBeTrue();
  });
});

import fs from "node:fs/promises";
import { FileBlob, SpreadsheetFile } from "@oai/artifact-tool";

const inputPath = "/Users/mac/Desktop/Ushering.xlsx";
const outputDir = "/Users/mac/Documents/Projects/Uptipro/BuildOS/BuildOS/tmp/attendance_work";

const input = await FileBlob.load(inputPath);
const workbook = await SpreadsheetFile.importXlsx(input);

const summary = await workbook.inspect({
  kind: "workbook,sheet,table",
  maxChars: 12000,
  tableMaxRows: 12,
  tableMaxCols: 20,
  tableMaxCellChars: 120,
});
console.log(summary.ndjson);

for (const sheet of workbook.worksheets.items) {
  const used = sheet.getUsedRange();
  console.log(`SHEET ${sheet.name} USED ${used?.address ?? "none"}`);
  if (used) {
    const detail = await workbook.inspect({
      kind: "table",
      sheetId: sheet.name,
      range: used.address,
      include: "values,formulas",
      maxChars: 30000,
      tableMaxRows: 120,
      tableMaxCols: 80,
      tableMaxCellChars: 100,
    });
    console.log(detail.ndjson);
    const preview = await workbook.render({ sheetName: sheet.name, autoCrop: "all", scale: 1, format: "png" });
    await fs.writeFile(`${outputDir}/sheet-${sheet.name.replace(/[^A-Za-z0-9_-]/g, "_")}.png`, new Uint8Array(await preview.arrayBuffer()));
  }
}

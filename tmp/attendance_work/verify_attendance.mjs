import fs from "node:fs/promises";
import { FileBlob, SpreadsheetFile } from "@oai/artifact-tool";

const file = "/Users/mac/Documents/Projects/Uptipro/BuildOS/BuildOS/Ushering_Updated_Through_29_Nov_2026.xlsx";
const previewPath = "/Users/mac/Documents/Projects/Uptipro/BuildOS/BuildOS/tmp/attendance_work/final-saved-attendance.png";
const workbook = await SpreadsheetFile.importXlsx(await FileBlob.load(file));
const sheet = workbook.worksheets.getItem("Sheet1");

const values = sheet.getRange("C155:P226").values;
const counts = Array.from({ length: 14 }, (_, col) => values.reduce((sum, row) => sum + (row[col] === "YES" ? 1 : 0), 0));
console.log(`SHEETS ${workbook.worksheets.items.map((s) => s.name).join(",")}`);
console.log(`YES_COUNTS ${counts.join(",")}`);
console.log(`DATA_VALIDATIONS ${JSON.stringify(sheet.dataValidations?.items ?? [])}`);

const check = await workbook.inspect({
  kind: "table",
  sheetId: "Sheet1",
  range: "A154:P246",
  include: "values,formulas",
  maxChars: 8000,
  tableMaxRows: 8,
  tableMaxCols: 16,
});
console.log(check.ndjson);

const errors = await workbook.inspect({
  kind: "match",
  searchTerm: "#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A|#NUM!|#NULL!|#SPILL!|#CALC!",
  options: { useRegex: true, maxResults: 300 },
  summary: "saved workbook formula error scan",
});
console.log(errors.ndjson);

const preview = await workbook.render({ sheetName: "Sheet1", range: "A154:P246", scale: 1, format: "png" });
await fs.writeFile(previewPath, new Uint8Array(await preview.arrayBuffer()));

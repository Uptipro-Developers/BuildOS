import fs from "node:fs/promises";
import { FileBlob, SpreadsheetFile, Workbook } from "@oai/artifact-tool";

const sourcePath = "/Users/mac/Desktop/Ushering.xlsx";
const sundaySourcePath = "/Users/mac/Documents/Projects/Uptipro/BuildOS/BuildOS/Ushering_Updated_Through_29_Nov_2026.xlsx";
const outputDir = "/Users/mac/Documents/Projects/Uptipro/BuildOS/BuildOS/outputs/ushering_attendance_new";
const outputPath = `${outputDir}/New_Ushering_Attendance_12_Jun_to_29_Nov_2026.xlsx`;
const previewPath = "/Users/mac/Documents/Projects/Uptipro/BuildOS/BuildOS/tmp/attendance_work/new-single-sheet-preview.png";

const sourceWorkbook = await SpreadsheetFile.importXlsx(await FileBlob.load(sourcePath));
const sourceSheet = sourceWorkbook.worksheets.getItem("Sheet1");
const names = sourceSheet.getRange("A3:B74").values.map((row) => row.map((value) => String(value ?? "").trim()));

function presentFromValues(values, columnIndex) {
  const present = [];
  for (let r = 0; r < values.length; r += 1) if (values[r][columnIndex] === "YES") present.push(r + 1);
  return present;
}

const firstBlockValues = sourceSheet.getRange("C3:Y74").values;
const firstBlockMeta = [
  ["2026-06-12", "GENERAL MEETING"], ["2026-06-14", "SUNDAY"], ["2026-06-18", "THURSDAY"],
  ["2026-06-21", "SUNDAY"], ["2026-06-25", "THURSDAY"], ["2026-06-28", "SUNDAY"],
  ["2026-06-30", "TUESDAY"], ["2026-07-02", "THURSDAY"], ["2026-07-04", "WORKERS RETREAT"],
  ["2026-07-05", "SUNDAY"], ["2026-07-07", "TUESDAY"], ["2026-07-09", "THURSDAY"],
  ["2026-07-12", "SUNDAY"], ["2026-07-14", "TUESDAY"], ["2026-07-16", "THURSDAY"],
  ["2026-07-19", "SUNDAY"], ["2026-07-21", "TUESDAY"], ["2026-07-23", "THURSDAY"],
  ["2026-07-26", "SUNDAY"], ["2026-07-28", "TUESDAY"], ["2026-07-30", "THURSDAY"],
  ["2026-08-02", "SUNDAY"], ["2026-08-04", "TUESDAY"],
];
const originalServices = firstBlockMeta.map(([date, weekday], index) => ({ date, weekday, present: presentFromValues(firstBlockValues, index) }));

const secondBlockValues = sourceSheet.getRange("C79:L150").values;
const secondBlockMeta = [
  ["2026-08-06", "THURSDAY", 0], ["2026-08-09", "SUNDAY", 1], ["2026-08-11", "TUESDAY", 2],
  ["2026-08-13", "THURSDAY", 3], ["2026-08-16", "SUNDAY", 4], ["2026-08-18", "TUESDAY", 5],
  ["2026-08-23", "SUNDAY", 7],
];
for (const [date, weekday, index] of secondBlockMeta) originalServices.push({ date, weekday, present: presentFromValues(secondBlockValues, index) });

const sundayWorkbook = await SpreadsheetFile.importXlsx(await FileBlob.load(sundaySourcePath));
const sundaySheet = sundayWorkbook.worksheets.getItem("Sheet1");
const sundayValues = sundaySheet.getRange("C155:P226").values;

const sundayDates = [
  "2026-08-30", "2026-09-06", "2026-09-13", "2026-09-20", "2026-09-27", "2026-10-04", "2026-10-11",
  "2026-10-18", "2026-10-25", "2026-11-01", "2026-11-08", "2026-11-15", "2026-11-22", "2026-11-29",
];
const sundayPresent = new Map();
for (let d = 0; d < sundayDates.length; d += 1) {
  const present = [];
  for (let r = 0; r < sundayValues.length; r += 1) if (sundayValues[r][d] === "YES") present.push(r + 1);
  sundayPresent.set(sundayDates[d], present);
}

const weekdayServices = [
  ["2026-08-20", "THURSDAY", [1,2,13,14,16,22,24,27,49,55]],
  ["2026-08-27", "THURSDAY", [1,2,8,14,16,21,24,27,32,54]],
  ["2026-09-01", "TUESDAY", [1,3,16,22,66]],
  ["2026-09-03", "THURSDAY", [1,6,8,10,12,13,14,16,19,22,24,27,28,29,32,66]],
  ["2026-09-08", "TUESDAY", [1,2,16]],
  ["2026-09-10", "THURSDAY", [1,6,14,16,22,29,32,47]],
  ["2026-09-15", "TUESDAY", [1,16,18,19,21]],
  ["2026-09-17", "THURSDAY", [1,2,7,13,14,16,21,27,32,65]],
  ["2026-09-22", "TUESDAY", [1,3,16,19,29]],
  ["2026-09-24", "THURSDAY", [1,13,16,32,66]],
  ["2026-09-29", "TUESDAY", [1,16,19]],
  ["2026-10-01", "THURSDAY", [1,6,13,16,19,32,47]],
  ["2026-10-06", "TUESDAY", [1,6,16]],
  ["2026-10-08", "THURSDAY", [1,9,13,16,19,27,32,66]],
  ["2026-10-13", "TUESDAY", [1,16]],
  ["2026-10-15", "THURSDAY", [1,2,13,14,16,27,47,66]],
  ["2026-10-20", "TUESDAY", [1,3,10,14,16,18,19,21,22,47,50,54]],
  ["2026-10-22", "THURSDAY", [1,10,16,19,24,27,32,54,66]],
  ["2026-10-27", "TUESDAY", [1,3,16,19,27,32]],
  ["2026-10-29", "THURSDAY", [1,6,13,16,27]],
  ["2026-11-03", "TUESDAY", [1,5,16,32]],
  ["2026-11-05", "THURSDAY", [1,13,14,16,32,62]],
  ["2026-11-10", "TUESDAY", [1,16,27,32]],
  ["2026-11-12", "THURSDAY", [1,2,14,16,19,24,27,39,45,54]],
  ["2026-11-17", "TUESDAY", [1,16,18,19,32]],
  ["2026-11-19", "THURSDAY", [1,2,14,15,16,27,32,54,62]],
  ["2026-11-24", "TUESDAY", [1,16]],
  ["2026-11-26", "THURSDAY", [1,16,47]],
];

const services = [...originalServices, ...weekdayServices.map(([date, weekday, present]) => ({ date, weekday, present }))];
for (const date of sundayDates) services.push({ date, weekday: "SUNDAY", present: sundayPresent.get(date) });
services.sort((a, b) => a.date.localeCompare(b.date));

function columnName(number) {
  let result = "";
  let current = number;
  while (current > 0) {
    current -= 1;
    result = String.fromCharCode(65 + (current % 26)) + result;
    current = Math.floor(current / 26);
  }
  return result;
}
const endColumn = columnName(3 + services.length);

const attendanceMatrix = Array.from({ length: names.length }, () => Array(services.length).fill("NO"));
for (let c = 0; c < services.length; c += 1) {
  for (const personIndex of services[c].present) attendanceMatrix[personIndex - 1][c] = "YES";
}

function topFive(weekday) {
  const counts = Array(names.length).fill(0);
  for (const service of services) if (service.weekday === weekday) for (const index of service.present) counts[index - 1] += 1;
  return counts.map((count, index) => ({ first: names[index][0], last: names[index][1], count, index }))
    .sort((a, b) => b.count - a.count || a.index - b.index).slice(0, 5);
}

const rankings = { SUNDAY: topFive("SUNDAY"), TUESDAY: topFive("TUESDAY"), THURSDAY: topFive("THURSDAY") };
const workbook = Workbook.create();
const sheet = workbook.worksheets.add("Ushering Attendance");
sheet.showGridLines = false;

sheet.getRange(`B2:${endColumn}2`).format.borders = { bottom: { style: "thin", color: "#A6A6A6" } };
sheet.getRange("B2").values = [["Ushering attendance"]];
sheet.getRange("B2").format.font = { name: "Helvetica Neue", bold: true, size: 14, color: "#233B50" };
sheet.getRange("B3").values = [["Ushering Attendance"]];

const topSections = [
  { heading: "B5:E5", header: "B6:E6", body: "B7:E11", label: "Sunday top five", data: rankings.SUNDAY },
  { heading: "G5:J5", header: "G6:J6", body: "G7:J11", label: "Tuesday top five", data: rankings.TUESDAY },
  { heading: "L5:O5", header: "L6:O6", body: "L7:O11", label: "Thursday top five", data: rankings.THURSDAY },
];
for (const section of topSections) {
  sheet.getRange(section.heading).merge();
  sheet.getRange(section.heading.split(":")[0]).values = [[section.label]];
  sheet.getRange(section.heading).format = { fill: "#233B50", font: { name: "Helvetica Neue", bold: true, color: "#FFFFFF", size: 10 }, horizontalAlignment: "center" };
  sheet.getRange(section.header).values = [["RANK", "FIRST NAME", "LAST NAME", "ATTENDANCE"]];
  sheet.getRange(section.header).format = { fill: "#D9EAF7", font: { name: "Helvetica Neue", bold: true, size: 10 }, horizontalAlignment: "center", borders: { preset: "all", style: "thin", color: "#A6A6A6" } };
  sheet.getRange(section.body).values = section.data.map((entry, index) => [index + 1, entry.first, entry.last, entry.count]);
  sheet.getRange(section.body).format = { font: { name: "Helvetica Neue", size: 10 }, borders: { preset: "all", style: "thin", color: "#D9D9D9" } };
}
for (const range of ["B7:B11", "E7:E11", "G7:G11", "J7:J11", "L7:L11", "O7:O11"]) sheet.getRange(range).format.horizontalAlignment = "center";

sheet.getRange("B13").values = [["Complete attendance by service date"]];
sheet.getRange(`B13:${endColumn}13`).format = { fill: "#233B50", font: { name: "Helvetica Neue", bold: true, color: "#FFFFFF", size: 10 } };
sheet.getRange("B14:C15").values = [["FIRST NAME", "LAST NAME"], [null, null]];
sheet.getRange(`D14:${endColumn}14`).values = [services.map((service) => service.weekday)];
sheet.getRange(`D15:${endColumn}15`).values = [services.map((service) => new Date(`${service.date}T12:00:00Z`))];
sheet.getRange(`D15:${endColumn}15`).format.numberFormat = "d mmm yyyy";
sheet.getRange("B16:C87").values = names;
sheet.getRange(`D16:${endColumn}87`).values = attendanceMatrix;
sheet.getRange(`D16:${endColumn}87`).dataValidation = { rule: { type: "list", values: ["YES", "NO"] }, ignoreBlanks: true, inCellDropDown: true };
sheet.getRange(`B14:${endColumn}15`).format = { fill: "#233B50", font: { name: "Helvetica Neue", bold: true, color: "#FFFFFF", size: 10 }, horizontalAlignment: "center", verticalAlignment: "center", wrapText: true, borders: { preset: "all", style: "thin", color: "#FFFFFF" } };
sheet.getRange("B16:C87").format = { font: { name: "Helvetica Neue", size: 10 }, verticalAlignment: "center" };
sheet.getRange(`D16:${endColumn}87`).format = { font: { name: "Helvetica Neue", size: 10 }, horizontalAlignment: "center", verticalAlignment: "center" };

sheet.getRange("A1:A87").format.columnWidth = 2.83203125;
sheet.getRange("B1:B87").format.columnWidth = 20;
sheet.getRange("C1:C87").format.columnWidth = 22;
sheet.getRange(`D1:${endColumn}87`).format.columnWidth = 15;
sheet.getRange("B5:O11").format.rowHeight = 14;
sheet.getRange(`B14:${endColumn}15`).format.rowHeight = 20;
sheet.getRange(`B16:${endColumn}87`).format.rowHeight = 14;
sheet.freezePanes.freezeRows(15);
sheet.freezePanes.freezeColumns(3);

workbook.recalculate();
const original = sheet.getRange("D16").values[0][0];
sheet.getRange("D16").values = [[original === "YES" ? "NO" : "YES"]];
sheet.getRange("D16").values = [[original]];
workbook.recalculate();

const check = await workbook.inspect({ kind: "table", sheetId: "Ushering Attendance", range: "B2:O16", include: "values,formulas", maxChars: 7000, tableMaxRows: 16, tableMaxCols: 14 });
console.log(check.ndjson);
const errors = await workbook.inspect({ kind: "match", searchTerm: "#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A|#NUM!|#NULL!|#SPILL!|#CALC!", options: { useRegex: true, maxResults: 100 }, summary: "final formula error scan" });
console.log(errors.ndjson);

const preview = await workbook.render({ sheetName: "Ushering Attendance", range: `A1:${endColumn}87`, scale: 1, format: "png" });
await fs.writeFile(previewPath, new Uint8Array(await preview.arrayBuffer()));
await fs.mkdir(outputDir, { recursive: true });
const output = await SpreadsheetFile.exportXlsx(workbook);
await output.save(outputPath);
console.log(`OUTPUT ${outputPath}`);

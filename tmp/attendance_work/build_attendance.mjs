import fs from "node:fs/promises";
import { FileBlob, SpreadsheetFile } from "@oai/artifact-tool";

const inputPath = "/Users/mac/Desktop/Ushering.xlsx";
const outputPath = "/Users/mac/Documents/Projects/Uptipro/BuildOS/BuildOS/Ushering_Updated_Through_29_Nov_2026.xlsx";
const previewPath = "/Users/mac/Documents/Projects/Uptipro/BuildOS/BuildOS/tmp/attendance_work/updated-attendance.png";

const input = await FileBlob.load(inputPath);
const workbook = await SpreadsheetFile.importXlsx(input);
const sheet = workbook.worksheets.getItem("Sheet1");

const dates = [
  "SUNDAY SERVICE ON THE 30TH OF AUGUST 2026",
  "SUNDAY SERVICE ON THE 6TH OF SEPTEMBER 2026",
  "SUNDAY SERVICE ON THE 13TH OF SEPTEMBER 2026",
  "SUNDAY SERVICE ON THE 20TH OF SEPTEMBER 2026",
  "SUNDAY SERVICE ON THE 27TH OF SEPTEMBER 2026",
  "SUNDAY SERVICE ON THE 4TH OF OCTOBER 2026",
  "SUNDAY SERVICE ON THE 11TH OF OCTOBER 2026",
  "SUNDAY SERVICE ON THE 18TH OF OCTOBER 2026",
  "SUNDAY SERVICE ON THE 25TH OF OCTOBER 2026",
  "SUNDAY SERVICE ON THE 1ST OF NOVEMBER 2026",
  "SUNDAY SERVICE ON THE 8TH OF NOVEMBER 2026",
  "SUNDAY SERVICE ON THE 15TH OF NOVEMBER 2026",
  "SUNDAY SERVICE ON THE 22ND OF NOVEMBER 2026",
  "SUNDAY SERVICE ON THE 29TH OF NOVEMBER 2026",
];

// These are 1-based positions in the workbook's 72-name master list.
const present = [
  [1,2,4,5,8,9,10,12,13,14,16,17,19,22,26,27,28,29,31,38,41,42,45,49,51,53,55,56,59,63,66,71],
  [1,3,4,5,6,8,10,12,13,14,15,16,18,19,22,24,27,28,30,32,34,36,38,41,42,49,50,51,55,56,60,66,70],
  [1,2,4,6,7,8,10,13,14,16,22,23,24,27,29,32,34,38,41,42,47,55,56,60,64,70,71,72],
  [1,2,4,7,8,13,14,16,19,22,24,27,32,41,42,47,48,49,50,51,60,63,67,71,72],
  [1,2,3,4,5,7,8,9,13,14,16,18,19,22,24,26,27,32,34,36,38,39,41,42,47,48,49,55,61,62,63,65,66,69,71,72],
  [1,2,3,4,6,7,12,13,14,16,24,26,27,28,31,32,34,36,38,39,41,42,47,50,60,61,62,63,65,69,70,72],
  [1,2,3,6,7,9,10,12,13,14,15,16,17,18,19,22,24,26,27,28,31,32,34,36,38,39,42,49,50,60,66,67,69,70,71,72],
  [1,2,3,4,7,10,12,13,14,16,17,19,22,25,26,27,28,31,32,36,38,39,41,42,44,47,49,56,60,62,66,67,69,71,72],
  [1,2,4,5,7,9,10,12,14,16,17,18,22,24,27,28,32,34,39,42,44,49,50,56,60,66,69,71,72],
  [1,2,3,4,5,6,8,10,12,13,14,15,16,17,19,22,25,27,28,31,32,34,36,38,39,41,44,45,47,50,61,62,63,70,71,72],
  [1,2,3,4,5,7,8,9,10,12,13,15,16,17,18,19,22,24,27,28,30,31,32,39,41,45,47,49,50,53,56,60,63,67,70,71,72],
  [1,2,3,4,5,7,10,12,13,14,15,16,17,18,19,22,28,30,31,38,44,45,48,49,53,61,71,72],
  [1,2,4,7,9,10,13,14,16,19,22,24,27,30,31,32,34,39,41,45,47,48,49,50,53,56,59,62,63,67,69,72],
  [1,2,3,4,6,7,8,10,13,14,15,16,17,22,27,31,32,34,38,39,45,47,56,59,60,62,67,69,71,72],
];

const review = [
  ["Unclear: name ending in 'Olan...'", "Osayande Patricia -> possible Osayande Treasure", "Glory Tochukwu -> possible Eke Glory Chidera", "Goodness Nw... (unclear/new)"],
  ["Princeton Sharon", "Helen George Nwa...", "Unclear: Victor / Saw Giant"],
  ["Princeton S.", "Pearl Penawou", "Goodness Chidinma"],
  ["Pearl Penawou", "Ajuo Caleb Omofulum"],
  ["Pearl Penawou", "Nelly Sam-Anjoma", "Ugwu Osina"],
  ["Pearl Penawou", "Osayande Patricia -> possible Osayande Treasure", "Nelly Sam-Anjoma"],
  ["Pearl Penawou", "Ebijeuwa Victor", "Osayande Patricia -> possible Osayande Treasure", "Amusan Glodis -> possible Emmanuel-Amusan Glona"],
  ["Pearl Penawou", "Toni-Onu Esther A.", "Iseph Lloyd Oparata", "Ebijeuwa Victor", "Nelly Bright"],
  ["Moses Chukwu", "Pearl Penawou", "Agube Emmanuel", "Helen George", "Abadi Faith", "Emma Faith", "Ebijeuwa Victor", "Adaze Kanayo", "Nathaniel Promise", "Nelly Bright", "Onyinyechi Chizoba Ukwu..."],
  ["Pearl Penawou", "Abadi Faith", "Jotham Salem Eze", "Moses Kelechi Chukwu", "Agube Emmanuel", "Adaze Kanayo", "Lauretta K. Odiya", "Ebijeuwa Victor", "Nathaniel Promise"],
  ["Iseph Lloyd Oparata", "Dumo Miracle", "Pearl Penawou", "Abadi Faith", "Helen George Nwa...", "Caleb Ajio Omofulum", "Lauretta Odiya", "Agube Emmanuel", "Adaze Kanayo", "West Odurikiki", "Monday Precious", "Ebijeuwa Victor", "Nelly Bright", "Jotham Salem Eze", "Okonkwo Barnabas Uzochukwu", "Nathaniel Promise", "Onyinyechi Chizoba Ukwu..."],
  ["Iseph Lloyd Oparata", "Jotham Salem Eze", "Pearl Penawou", "Monday Precious", "West Odurikiki", "Ayibade Ifeoma Favour", "Dumo Miracle", "Lauretta K. Odiya", "Moses Kelechi Chukwu", "Ebijeuwa Victor", "Adaze Kanayo"],
  ["Ayibade Ifeoma Favour", "Pearl Penawou", "Dumo Miracle", "Iseph Lloyd Oparata", "Julius Adebo...", "Helen George", "Agube Emmanuel Asegi", "Monday Precious", "West Odurikiki", "Ebijeuwa Victor", "Abadi Faith", "Adaze Kanayo", "Nelly Bright", "Simi Sharon"],
  ["Jotham Salem Eze", "Ayibade Ifeoma", "Merit Samson", "Adaze Kanayo", "Monday Precious", "Yogo Precious", "Dumo Miracle", "Agube Emmanuel", "Iseph Lloyd Oparata", "Ajibewa Julius / Julius Adebo...", "Pearl Penawou", "Umeogu Simi Divine -> possible Emmanuel Umeogu"],
];

const targetHeaderRow = 154;
const targetFirstNameRow = 155;
const targetLastNameRow = 226;
const firstDateCol = 3; // C
const lastDateCol = 16; // P

// Extend the established block style, names and Yes/No validation.
sheet.getRange("A78:P150").copyTo(sheet.getRange("A154:P226"), "all");
sheet.getRange(`C${targetHeaderRow}:P${targetHeaderRow}`).values = [dates];

const attendanceMatrix = Array.from({ length: 72 }, () => Array(14).fill("NO"));
for (let d = 0; d < present.length; d += 1) {
  for (const personIndex of present[d]) attendanceMatrix[personIndex - 1][d] = "YES";
}
sheet.getRange(`C${targetFirstNameRow}:P${targetLastNameRow}`).values = attendanceMatrix;
sheet.getRange(`C${targetFirstNameRow}:P${targetLastNameRow}`).dataValidation = {
  rule: { type: "list", values: ["YES", "NO"] },
  ignoreBlanks: true,
  inCellDropDown: true,
};

// Review section directly beneath the complete master list.
const reviewHeaderRow = 229;
const reviewStartRow = 230;
const reviewRowCount = Math.max(...review.map((items) => items.length));
sheet.getRange(`A${reviewHeaderRow}:B${reviewHeaderRow}`).merge();
sheet.getRange(`A${reviewHeaderRow}`).values = [["REVIEW NEEDED"]];
sheet.getRange(`C${reviewHeaderRow}:P${reviewHeaderRow}`).values = [[
  "30 Aug", "6 Sep", "13 Sep", "20 Sep", "27 Sep", "4 Oct", "11 Oct", "18 Oct", "25 Oct", "1 Nov", "8 Nov", "15 Nov", "22 Nov", "29 Nov",
]];

const reviewMatrix = Array.from({ length: reviewRowCount }, () => Array(14).fill(null));
for (let d = 0; d < review.length; d += 1) {
  review[d].forEach((item, i) => { reviewMatrix[i][d] = item; });
}
sheet.getRange(`C${reviewStartRow}:P${reviewStartRow + reviewRowCount - 1}`).values = reviewMatrix;

const headerStyle = sheet.getRange("C154:P154").format;
sheet.getRange(`A${reviewHeaderRow}:P${reviewHeaderRow}`).format = {
  fill: "#D9EAF7",
  font: { bold: true, color: "#1F1F1F" },
  verticalAlignment: "center",
  wrapText: true,
  borders: { preset: "all", style: "thin", color: "#A6A6A6" },
};
sheet.getRange(`C${reviewStartRow}:P${reviewStartRow + reviewRowCount - 1}`).format = {
  verticalAlignment: "top",
  wrapText: true,
  borders: { preset: "all", style: "thin", color: "#D9D9D9" },
};
sheet.getRange(`C${reviewStartRow}:P${reviewStartRow + reviewRowCount - 1}`).format.rowHeight = 30;
sheet.getRange(`A${reviewHeaderRow}:B${reviewStartRow + reviewRowCount - 1}`).format.borders = {
  preset: "all", style: "thin", color: "#D9D9D9",
};

workbook.recalculate();

const check = await workbook.inspect({
  kind: "table",
  sheetId: "Sheet1",
  range: `A154:P${reviewStartRow + reviewRowCount - 1}`,
  include: "values,formulas",
  maxChars: 20000,
  tableMaxRows: 95,
  tableMaxCols: 16,
});
console.log(check.ndjson);

const errors = await workbook.inspect({
  kind: "match",
  searchTerm: "#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A|#NUM!|#NULL!|#SPILL!|#CALC!",
  options: { useRegex: true, maxResults: 300 },
  summary: "final formula error scan",
});
console.log(errors.ndjson);

const preview = await workbook.render({
  sheetName: "Sheet1",
  range: `A154:P${reviewStartRow + reviewRowCount - 1}`,
  scale: 1,
  format: "png",
});
await fs.writeFile(previewPath, new Uint8Array(await preview.arrayBuffer()));

const output = await SpreadsheetFile.exportXlsx(workbook);
await output.save(outputPath);
console.log(`OUTPUT ${outputPath}`);

import ExcelJS from "exceljs";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";

export interface ReportColumn {
  header: string;
  key: string;
  width?: number;
}

export function buildCsvBuffer(
  columns: ReportColumn[],
  rows: Record<string, unknown>[]
): string {
  const escape = (val: unknown) => {
    const str = val === null || val === undefined ? "" : String(val);
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const headerLine = columns.map((c) => escape(c.header)).join(",");
  const dataLines = rows.map((row) =>
    columns.map((c) => escape(row[c.key])).join(",")
  );
  return [headerLine, ...dataLines].join("\r\n");
}

export async function buildExcelBuffer(
  title: string,
  subtitle: string,
  columns: ReportColumn[],
  rows: Record<string, unknown>[]
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Guruji Idli ERP";
  workbook.created = new Date();

  const sheet = workbook.addWorksheet(title.slice(0, 31));
  sheet.addRow([`Guruji Idli ERP — ${title}`]).font = { bold: true, size: 14 };
  sheet.addRow([subtitle]).font = { italic: true, size: 10 };
  sheet.addRow([]);

  const headerRow = sheet.addRow(columns.map((c) => c.header));
  headerRow.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFEA580C" },
    };
  });

  for (const row of rows) {
    sheet.addRow(columns.map((c) => row[c.key] ?? ""));
  }

  columns.forEach((col, idx) => {
    const sheetCol = sheet.getColumn(idx + 1);
    sheetCol.width = col.width ?? Math.max(col.header.length + 6, 16);
  });

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

export function buildPdfBuffer(
  title: string,
  subtitle: string,
  columns: ReportColumn[],
  rows: Record<string, unknown>[]
): Buffer {
  const doc = new jsPDF({
    orientation: columns.length > 6 ? "landscape" : "portrait",
    unit: "pt",
    format: "a4",
  });

  doc.setFontSize(15);
  doc.setTextColor(234, 88, 12);
  doc.text(`Guruji Idli ERP — ${title}`, 40, 40);

  doc.setFontSize(9);
  doc.setTextColor(90, 90, 90);
  doc.text(subtitle, 40, 56);
  doc.text(`Generated: ${new Date().toLocaleString("en-IN")}`, 40, 70);

  autoTable(doc, {
    startY: 84,
    head: [columns.map((c) => c.header)],
    body: rows.map((row) => columns.map((c) => String(row[c.key] ?? ""))),
    styles: { fontSize: 8, cellPadding: 4 },
    headStyles: { fillColor: [234, 88, 12], textColor: 255 },
    alternateRowStyles: { fillColor: [255, 247, 237] },
  });

  const arrayBuffer = doc.output("arraybuffer");
  return Buffer.from(arrayBuffer);
}

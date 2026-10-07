import { readFileSync } from "node:fs";
import { createWriteStream } from "node:fs";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { finished } from "node:stream/promises";
import { create as fontkitCreate } from "fontkit";
import PDFDocument from "pdfkit";
import {
  Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType,
  ExternalHyperlink, BorderStyle,
} from "docx";
import { mdToBlocks, hasCJK, toAtoms } from "./mdrender.mjs";

/**
 * 导出简历: markdown -> md / pdf / docx
 * @returns {{outPath: string, format: string, warnings: string[]}}
 */
export async function exportResume(markdown, format, outPath) {
  const fmt = String(format).toLowerCase().replace(/^\./, "");
  if (fmt === "md" || fmt === "markdown") {
    await writeFile(outPath, markdown, "utf8");
    return { outPath, format: "md", warnings: [] };
  }
  if (fmt === "pdf") return mdToPdf(markdown, outPath);
  if (fmt === "docx") return mdToDocx(markdown, outPath);
  throw new Error(`不支持的导出格式 "${format}"。支持: md, pdf, docx`);
}

/* ------------------------------- PDF ------------------------------- */

const CJK_FONT_CANDIDATES = [
  "/System/Library/Fonts/PingFang.ttc",
  "/System/Library/Fonts/Hiragino Sans GB.ttc",
  "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
  "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc",
  "/usr/share/fonts/opentype/noto/NotoSansCJKsc-Regular.otf",
  "/System/Library/Fonts/STHeiti Light.ttc",
  "/System/Library/Fonts/Supplemental/Songti.ttc",
  "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
  "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc",
  "/usr/share/fonts/wqy-microhei/wqy-microhei.ttc",
  "C:\\Windows\\Fonts\\msyh.ttc",
  "C:\\Windows\\Fonts\\simhei.ttf",
];

// 在 TTC 集合中挑选常规体/粗体的字体面
const BOLD_RANK = ["Black", "Heavy", "Bold", "Semibold", "W8", "W7", "W6", "Medium"];
const REGULAR_RANK = ["Regular", "W3", "Book", "Light", "Medium", "Normal"];

function rankOf(psName, ranks) {
  for (let i = 0; i < ranks.length; i++) {
    if (new RegExp(`(?:[-_ ]|^)${ranks[i]}(?:[-_ ]|$)`, "i").test(psName)) return i;
  }
  return ranks.length;
}

function pickCJKFont() {
  let paths = CJK_FONT_CANDIDATES.filter((p) => existsSync(p));
  if (paths.length === 0) {
    try {
      const out = execFileSync("fc-match", ["-f", "%{file}", "sans-serif"], { encoding: "utf8" }).trim();
      if (out && existsSync(out)) paths = [out];
    } catch { /* fc-match 不可用则跳过 */ }
  }
  for (const path of paths) {
    try {
      const opened = fontkitCreate(readFileSync(path));
      const faces = (opened.fonts || [opened]).filter((f) => f.postscriptName && !f.postscriptName.startsWith("."));
      if (!faces.length) continue;
      // 有简体中文面(SC)时优先; 没有则全部参与排序
      const sc = faces.filter((f) => /(^|[-_ ])SC([-_ ]|$)|SansCJKsc|YaHei|SimHei/i.test(f.postscriptName));
      const pool = sc.length ? sc : faces;
      const sorted = [...pool].sort((a, b) => {
        const ra = rankOf(a.postscriptName, REGULAR_RANK), rb = rankOf(b.postscriptName, REGULAR_RANK);
        return ra - rb || a.postscriptName.localeCompare(b.postscriptName);
      });
      const regular = sorted[0].postscriptName;
      const boldPool = pool.filter((f) => f.postscriptName !== regular);
      const bold = boldPool
        .map((f) => f.postscriptName)
        .filter((n) => rankOf(n, BOLD_RANK) < BOLD_RANK.length)
        .sort((a, b) => rankOf(a, BOLD_RANK) - rankOf(b, BOLD_RANK))[0] || null;
      return { path, regular, bold };
    } catch { /* 该文件打不开则尝试下一个候选 */ }
  }
  return null;
}

async function mdToPdf(markdown, outPath) {
  const blocks = mdToBlocks(markdown);
  const needsCJK = hasCJK(markdown);
  const warnings = [];

  const doc = new PDFDocument({
    size: "A4",
    margins: { top: 52, bottom: 52, left: 52, right: 52 },
    info: { Title: "Resume", Creator: "resume-optimizer-agent" },
  });
  const stream = createWriteStream(outPath);
  doc.pipe(stream);

  const cjkFont = needsCJK ? pickCJKFont() : null;
  if (needsCJK && !cjkFont) warnings.push("未在系统中找到中文字体, PDF 中的中文可能显示为空白; 请安装 Noto Sans CJK 等字体后重试。");
  if (cjkFont) {
    doc.registerFont("cjk", cjkFont.path, cjkFont.regular);
    doc.registerFont("cjk-bold", cjkFont.path, cjkFont.bold || cjkFont.regular); // 无粗体面时用描边模拟
  }

  const margin = doc.page.margins;
  const contentWidth = () => doc.page.width - margin.left - margin.right;
  const pageBottom = () => doc.page.height - margin.bottom;
  let y = margin.top;
  let firstH1Done = false;
  const fakeBoldCJK = !!(cjkFont && !cjkFont.bold);

  function fontKey(atom) {
    const cjkRun = atom.cjk && cjkFont;
    if (atom.run.code) return atom.cjk && cjkFont ? (atom.run.bold ? "cjk-bold" : "cjk") : "Courier";
    if (cjkRun) return atom.run.bold ? "cjk-bold" : "cjk";
    return atom.run.bold ? "Helvetica-Bold" : "Helvetica";
  }

  function widthOf(atom, size) {
    doc.font(fontKey(atom)).fontSize(size);
    return doc.widthOfString(atom.text);
  }

  function wrap(atoms, maxWidth, size) {
    const lines = [];
    let line = [], w = 0;
    for (const a of atoms) {
      if (a.text === "\n") { lines.push(line); line = []; w = 0; continue; }
      let aw = widthOf(a, size);
      if (aw > maxWidth) { // 超长原子(长URL)按字符拆分
        for (const ch of a.text) {
          const cw = widthOf({ ...a, text: ch }, size);
          if (w + cw > maxWidth && line.length) { lines.push(line); line = []; w = 0; }
          line.push({ ...a, text: ch }); w += cw;
        }
        continue;
      }
      if (w + aw > maxWidth && line.length) { lines.push(line); line = []; w = 0; }
      line.push(a); w += aw;
    }
    lines.push(line);
    return lines;
  }

  function drawLine(line, x, size, { color = "#222222", boldStroke = false } = {}) {
    let cx = x;
    for (const a of line) {
      if (!a.text) continue;
      const key = fontKey(a);
      doc.font(key).fontSize(size).fillColor(a.run.link ? "#1a56db" : color);
      const isBoldCJK = a.run.bold && a.cjk && cjkFont && fakeBoldCJK && !a.run.code;
      const opts = { lineBreak: false, ...(a.run.link ? { link: a.run.link, underline: true } : {}) };
      if (isBoldCJK) { doc.lineWidth(0.35); doc.strokeColor(color); doc.text(a.text, cx, y, { ...opts, stroke: true, fill: true }); }
      else doc.text(a.text, cx, y, opts);
      cx += doc.widthOfString(a.text);
    }
  }

  function renderParagraph(atoms, { size, bold = false, color = "#222222", indent = 0, bullet = null, align = "left", after = 0, lineHeight = 1.42 } = {}) {
    const x0 = margin.left + indent;
    const avail = contentWidth() - indent;
    if (bullet) {
      // 悬挂缩进: 正文从 bullet 宽度之后开始
      const bw = [...bullet].reduce((s, ch) => s + widthOf({ text: ch, run: { bold: false }, cjk: hasCJK(ch) }, size), 0) + 6;
      const lines = wrap(atoms, avail - bw, size);
      let first = true;
      for (const ln of lines) {
        ensureSpace(size * lineHeight);
        if (first) drawLine([{ text: bullet, run: { bold: false }, cjk: hasCJK(bullet) }], x0, size, { color: "#555555" });
        drawLine(ln, x0 + bw, size, { color });
        y += size * lineHeight;
        first = false;
      }
      y += after;
      return;
    }
    const lines = wrap(atoms, avail, size);
    for (const ln of lines) {
      ensureSpace(size * lineHeight);
      let x = x0;
      if (align === "center") {
        const lw = ln.reduce((s, a) => s + widthOf(a, size), 0);
        x = x0 + Math.max(0, (avail - lw) / 2);
      }
      drawLine(ln, x, size, { color, boldStroke: bold });
      y += size * lineHeight;
    }
    y += after;
  }

  function ensureSpace(need) {
    if (y + need > pageBottom()) { doc.addPage(); y = margin.top; }
  }

  function rule(color = "#8a8a8a", width = 0.75) {
    ensureSpace(8);
    doc.moveTo(margin.left, y).lineTo(margin.left + contentWidth(), y).lineWidth(width).strokeColor(color).stroke();
    y += 8;
  }

  for (const b of blocks) {
    const atoms = toAtoms(b.inline || []).map((a) => ({ ...a, cjk: a.cjk ?? hasCJK(a.text) }));
    switch (b.type) {
      case "h1": {
        y += firstH1Done ? 10 : 0;
        renderParagraph(atoms, { size: 20, bold: true, color: "#111111", align: firstH1Done ? "left" : "center", after: 8, lineHeight: 1.3 });
        firstH1Done = true;
        break;
      }
      case "h2":
        y += 10;
        renderParagraph(atoms, { size: 13, bold: true, color: "#111111", after: 2, lineHeight: 1.3 });
        rule("#9a9a9a", 0.75);
        break;
      case "h3":
        y += 6;
        renderParagraph(atoms, { size: 11.5, bold: true, color: "#222222", after: 2, lineHeight: 1.3 });
        break;
      case "p":
        renderParagraph(atoms, { size: 10.5, after: 6 });
        break;
      case "li": {
        const indent = 14 * (b.depth || 0);
        const bullet = b.ordered ? `${b.number}.` : "•";
        renderParagraph(atoms, { size: 10.5, indent, bullet, after: 2 });
        break;
      }
      case "hr":
        y += 4; rule("#bbbbbb", 0.5); y += 4;
        break;
      default:
        break;
    }
  }

  doc.end();
  await finished(stream);
  return { outPath, format: "pdf", warnings };
}

/* ------------------------------- DOCX ------------------------------- */

async function mdToDocx(markdown, outPath) {
  const blocks = mdToBlocks(markdown);
  const children = [];
  let firstH1Done = false;

  const EAST_ASIA = "微软雅黑";
  const baseFont = { ascii: "Calibri", hAnsi: "Calibri", eastAsia: EAST_ASIA };
  const codeFont = { ascii: "Consolas", hAnsi: "Consolas", eastAsia: EAST_ASIA };

  function runsToDocx(runs, { bold = false } = {}) {
    const out = [];
    for (const r of runs) {
      if (r.text === "\n") { out.push(new TextRun({ break: 1 })); continue; }
      const common = {
        text: r.text,
        bold: r.bold || bold || undefined,
        italics: r.italic || undefined,
        font: r.code ? codeFont : baseFont,
      };
      if (r.link) {
        out.push(new ExternalHyperlink({
          link: r.link,
          children: [new TextRun({ ...common, style: "Hyperlink" })],
        }));
      } else {
        out.push(new TextRun(common));
      }
    }
    return out;
  }

  for (const b of blocks) {
    const runs = b.inline || [];
    switch (b.type) {
      case "h1":
        children.push(new Paragraph({
          heading: HeadingLevel.HEADING_1,
          alignment: firstH1Done ? AlignmentType.LEFT : AlignmentType.CENTER,
          spacing: { before: firstH1Done ? 200 : 0, after: 160 },
          children: runsToDocx(runs, { bold: true }),
        }));
        firstH1Done = true;
        break;
      case "h2":
        children.push(new Paragraph({
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 240, after: 100 },
          border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "9A9A9A", space: 2 } },
          children: runsToDocx(runs, { bold: true }),
        }));
        break;
      case "h3":
        children.push(new Paragraph({
          heading: HeadingLevel.HEADING_3,
          spacing: { before: 140, after: 60 },
          children: runsToDocx(runs, { bold: true }),
        }));
        break;
      case "p":
        children.push(new Paragraph({ spacing: { after: 120 }, children: runsToDocx(runs) }));
        break;
      case "li":
        if (b.ordered) {
          children.push(new Paragraph({
            spacing: { after: 60 },
            indent: { left: 360 + 360 * (b.depth || 0) + 240, hanging: 240 },
            children: [new TextRun({ text: `${b.number}. `, font: baseFont }), ...runsToDocx(runs)],
          }));
        } else {
          children.push(new Paragraph({
            bullet: { level: Math.min(b.depth || 0, 8) },
            spacing: { after: 60 },
            children: runsToDocx(runs),
          }));
        }
        break;
      case "hr":
        children.push(new Paragraph({
          border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: "BBBBBB", space: 1 } },
          spacing: { after: 120 },
          children: [],
        }));
        break;
      default: break;
    }
  }

  const doc = new Document({
    styles: {
      default: {
        document: { run: { font: baseFont, size: 21 } },
        heading1: { run: { font: baseFont, size: 40, bold: true, color: "111111" } },
        heading2: { run: { font: baseFont, size: 26, bold: true, color: "111111" } },
        heading3: { run: { font: baseFont, size: 23, bold: true, color: "222222" } },
      },
    },
    sections: [{
      properties: { page: { margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } },
      children,
    }],
  });

  const buffer = await Packer.toBuffer(doc);
  await writeFile(outPath, buffer);
  return { outPath, format: "docx", warnings: [] };
}

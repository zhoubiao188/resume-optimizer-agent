import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { createRequire } from "node:module";
import TurndownService from "turndown";

const require = createRequire(import.meta.url);

/**
 * 导入简历, 统一转为 Markdown。
 * 支持 .md / .markdown / .txt / .docx / .pdf
 * @returns {{markdown: string, sourceFormat: string, warnings: string[]}}
 */
export async function importResume(filePath) {
  const ext = extname(filePath).toLowerCase();
  const warnings = [];

  if (ext === ".md" || ext === ".markdown" || ext === ".txt") {
    let text = await readFile(filePath, "utf8");
    if (ext === ".txt") {
      text = plainTextToMarkdown(text);
      warnings.push("纯文本导入:已做最基础的标题/列表识别,建议人工检查格式。");
    }
    return { markdown: text.trim(), sourceFormat: ext.slice(1), warnings };
  }

  if (ext === ".docx") {
    const mammoth = require("mammoth");
    const { value: html } = await mammoth.convertToHtml({ path: filePath });
    const turndown = new TurndownService({ headingStyle: "atx", bulletListMarker: "-", codeBlockStyle: "fenced" });
    turndown.keep(["table"]);
    const markdown = turndown.turndown(html).trim();
    if (!markdown) warnings.push("DOCX 中未提取到文本内容。");
    warnings.push("DOCX 导出格式(颜色/字体)不会保留,只保留内容结构;润色后建议重新导出 PDF/DOCX。");
    return { markdown, sourceFormat: "docx", warnings };
  }

  if (ext === ".pdf") {
    const { PDFParse } = require("pdf-parse");
    const buffer = await readFile(filePath);
    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    try {
      const result = await parser.getText();
      const numpages = result.total ?? result.pages?.length ?? 0;
      const markdown = plainTextToMarkdown(result.text || "").trim();
      if (!markdown) warnings.push("PDF 中未提取到文本;如果是扫描件/图片型 PDF,无法解析,请提供 md 或 docx 版本。");
      warnings.push(`PDF 导入(${numpages} 页)会丢失原始排版,只保留文本;建议在导出结果中重新排版。`);
      return { markdown, sourceFormat: "pdf", warnings };
    } finally {
      await parser.destroy().catch(() => {});
    }
  }

  throw new Error(`不支持的文件类型 "${ext}"。支持: .md, .markdown, .txt, .docx, .pdf`);
}

/**
 * 把纯文本尽力还原成基础 Markdown:
 * - 短行(且无句末标点)识别为标题层级
 * - - / • / ● / · / 数字. 开头的行识别为列表
 */
function plainTextToMarkdown(text) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  for (let raw of lines) {
    const line = raw.trimEnd();
    const t = line.trim();
    if (!t) { out.push(""); continue; }

    // 列表
    let m = t.match(/^(?:[•●·▪◦‣]|\d{1,2}[.)、]|[a-z][.)])\s+(.*)$/);
    if (m) { out.push(`- ${m[1]}`); continue; }

    // 疑似姓名/标题行: 很短且不带句末标点
    const isHeadingish =
      t.length <= 25 &&
      !/[。;；,，.!！?？:：]$/.test(t) &&
      !/^[-*>|]/.test(t);
    if (isHeadingish && out.length && out[out.length - 1] === "") {
      // 第一行视为一级标题(姓名), 其余短行按二级处理
      const isFirstContent = out.every((l) => l === "");
      out.push(isFirstContent ? `# ${t}` : `## ${t}`);
      continue;
    }
    out.push(t);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

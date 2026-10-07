#!/usr/bin/env node
/**
 * resume-optimizer-agent — 程序员简历优化 MCP Server
 * 工具: import_resume / analyze_resume / optimize_resume / export_resume
 * 兼容任何支持 MCP 的应用: ZCode, Cursor, Claude Desktop, WorkBuddy 等。
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { readFile } from "node:fs/promises";
import { importResume } from "./importer.mjs";
import { analyzeResume } from "./analyzer.mjs";
import { optimizeWithLLM, buildHostInstruction } from "./optimizer.mjs";
import { exportResume } from "./exporter.mjs";

const server = new McpServer({ name: "resume-optimizer-agent", version: "1.0.0" });

function json(data) {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

function fail(err) {
  return { content: [{ type: "text", text: `错误: ${err?.message || String(err)}` }], isError: true };
}

const PathArg = z.string().describe("简历文件的绝对路径或相对路径, 支持 .md/.markdown/.txt/.docx/.pdf");

/* ------------------------------ import_resume ------------------------------ */
server.registerTool(
  "import_resume",
  {
    title: "导入简历",
    description:
      "导入简历文件并转为 Markdown。支持 .md/.markdown/.txt/.docx/.pdf。返回 {markdown, sourceFormat, warnings}。" +
      "Import a resume file (markdown/PDF/Word) and convert it to markdown text.",
    inputSchema: { path: PathArg },
  },
  async ({ path }) => {
    try {
      return json(await importResume(path));
    } catch (err) {
      return fail(err);
    }
  }
);

/* ------------------------------ analyze_resume ------------------------------ */
server.registerTool(
  "analyze_resume",
  {
    title: "分析简历",
    description:
      "分析简历结构与完整度: 分区识别、完整度评分(0-100)、缺失/偏弱项、需要用户补充真实信息的问题清单、" +
      "占位符检测; 可选传入目标岗位 JD 做关键词匹配。Analyze resume completeness and JD keyword match.",
    inputSchema: {
      content: z.string().optional().describe("简历 Markdown 全文; 与 path 二选一"),
      path: PathArg.optional().describe("简历文件路径; 与 content 二选一"),
      jd: z.string().optional().describe("目标岗位 JD 全文(可选), 用于关键词匹配"),
    },
  },
  async ({ content, path, jd }) => {
    try {
      if (!content && !path) throw new Error("请提供 content 或 path 之一");
      if (!content) content = (await importResume(path)).markdown;
      return json(analyzeResume(content, jd));
    } catch (err) {
      return fail(err);
    }
  }
);

/* ------------------------------ optimize_resume ------------------------------ */
server.registerTool(
  "optimize_resume",
  {
    title: "优化简历",
    description:
      "润色优化简历(不编造事实)。配置了 DEEPSEEK_API_KEY 或 OPENAI_API_KEY 时直接调用 LLM 返回润色结果; " +
      "否则返回 mode=host-llm 与完整润色指令, 由宿主应用中的模型按指令执行。" +
      "Polish a resume honestly (STAR, quantification, JD alignment). Never fabricates employers or numbers.",
    inputSchema: {
      content: z.string().describe("简历 Markdown 全文"),
      jd: z.string().optional().describe("目标岗位 JD(可选)"),
      extra_info: z.string().optional().describe("用户补充的真实信息(可选), 输出会优先采用"),
    },
  },
  async ({ content, jd, extra_info }) => {
    try {
      const llm = await optimizeWithLLM(content, { jd, extraInfo: extra_info });
      if (llm) return json(llm);
      return json(buildHostInstruction(content, { jd, extraInfo: extra_info }));
    } catch (err) {
      return fail(err);
    }
  }
);

/* ------------------------------ export_resume ------------------------------ */
server.registerTool(
  "export_resume",
  {
    title: "导出简历",
    description:
      "把 Markdown 简历导出为 md / pdf / docx 文件。PDF 内置中文字体自动探测(PingFang/Noto/雅黑等)。" +
      "Export markdown resume to md/pdf/docx file at out_path.",
    inputSchema: {
      content: z.string().describe("简历 Markdown 全文"),
      format: z.enum(["md", "pdf", "docx"]).describe("导出格式"),
      out_path: z.string().describe("输出文件路径(含扩展名)"),
    },
  },
  async ({ content, format, out_path }) => {
    try {
      if (!/\.(md|markdown|pdf|docx)$/i.test(out_path)) {
        out_path += format === "md" ? ".md" : format;
      }
      const result = await exportResume(content, format, out_path);
      return json(result);
    } catch (err) {
      return fail(err);
    }
  }
);

/* ------------------------------ 启动 ------------------------------ */
export async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

// 直接运行时启动; 被导入(测试)时不启动
const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

/**
 * 端到端测试: 导入 -> 分析 -> 优化指令 -> 导出(md/pdf/docx) -> 回读验证。
 * 运行: npm test
 */
import { mkdir, writeFile } from "node:fs/promises";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { importResume } from "../src/importer.mjs";
import { analyzeResume } from "../src/analyzer.mjs";
import { buildHostInstruction } from "../src/optimizer.mjs";
import { exportResume } from "../src/exporter.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "test", "out");
await mkdir(outDir, { recursive: true });

const JD = await readFile(join(root, "examples", "sample-jd.txt"), "utf8");
const sample = await readFile(join(root, "examples", "sample-resume.md"), "utf8");

let failures = 0;
function check(name, cond, detail = "") {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!cond) failures++;
}

/* 1. 导入 */
const imported = await importResume(join(root, "examples", "sample-resume.md"));
check("import_resume: markdown 非空", imported.markdown.length > 50);
check("import_resume: 识别为 md", imported.sourceFormat === "md");

/* 2. 分析 */
const analysis = analyzeResume(imported.markdown, JD);
console.log(`      完整度评分: ${analysis.score}/100`);
console.log(`      缺失/偏弱: ${analysis.gaps.map((g) => g.label).join(", ")}`);
console.log(`      补充问题 ${analysis.questions.length} 条, 示例: ${analysis.questions[0] || "-"}`);
check("analyze: 评分在 0-100", analysis.score >= 0 && analysis.score <= 100);
check("analyze: 联系方式缺失被发现", analysis.sections.find((s) => s.key === "contact")?.found === false);
check("analyze: 生成补充问题", analysis.questions.length >= 3);
check("analyze: JD 缺失关键词含 kubernetes/redis", (() => {
  const miss = analysis.jd_match.missing.map((m) => m.term.toLowerCase());
  return miss.includes("kubernetes") && miss.includes("redis");
})(), `missing top: ${analysis.jd_match.missing.slice(0, 8).map((m) => m.term).join("/")}`);

/* 3. 优化指令(host-llm 模式, 未配置 API Key) */
const instruction = buildHostInstruction(imported.markdown, { jd: JD });
check("optimize: 未配 Key 时返回 host-llm 指令", instruction.mode === "host-llm" && instruction.system.includes("绝不虚构"));

/* 4. 导出 md / pdf / docx */
const polished = sample; // 测试用原文代替润色结果, 只验证导出管线
const expMd = await exportResume(polished, "md", join(outDir, "resume.md"));
const expPdf = await exportResume(polished, "pdf", join(outDir, "resume.pdf"));
const expDocx = await exportResume(polished, "docx", join(outDir, "resume.docx"));
check("export: md 写出", expMd.format === "md");
check("export: pdf 写出", expPdf.format === "pdf", `warnings: ${expPdf.warnings.join(" | ") || "无"}`);
check("export: docx 写出", expDocx.format === "docx");

/* 5. 回读验证(往返一致性) */
const docxBack = await importResume(join(outDir, "resume.docx"));
check("roundtrip: docx 回读包含姓名/技能/公司", ["张三", "技能", "某某科技"].every((s) => docxBack.markdown.includes(s)));

const pdfBack = await importResume(join(outDir, "resume.pdf"));
check("roundtrip: pdf 回读包含姓名/公司", pdfBack.markdown.includes("张三") && pdfBack.markdown.includes("某某科技"));

/* 6. MCP 协议层: stdio 握手 + tools/list + tools/call */
{
  const child = spawn("node", [join(root, "src", "server.mjs")], { stdio: ["pipe", "pipe", "pipe"] });
  let buf = "";
  const responses = [];
  child.stdout.on("data", (d) => {
    buf += d.toString();
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (line) { try { responses.push(JSON.parse(line)); } catch { /* 忽略非 JSON 行 */ } }
    }
  });
  child.stderr.on("data", (d) => process.stderr.write(`      [server] ${d}`));

  function send(msg) {
    child.stdin.write(JSON.stringify(msg) + "\n");
  }
  function waitResponse(id, timeout = 15000) {
    return new Promise((resolve, reject) => {
      const t0 = Date.now();
      const timer = setInterval(() => {
        const r = responses.find((x) => x.id === id);
        if (r) { clearInterval(timer); resolve(r); }
        else if (Date.now() - t0 > timeout) { clearInterval(timer); reject(new Error(`MCP 响应超时 id=${id}`)); }
      }, 50);
    });
  }

  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0.0.0" } } });
  const init = await waitResponse(1);
  check("mcp: initialize 成功", init.result?.serverInfo?.name === "resume-optimizer-agent", init.result?.serverInfo?.name);
  send({ jsonrpc: "2.0", method: "notifications/initialized" });

  send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  const list = await waitResponse(2);
  const names = (list.result?.tools || []).map((t) => t.name);
  check("mcp: 注册了 4 个工具", ["import_resume", "analyze_resume", "optimize_resume", "export_resume"].every((n) => names.includes(n)), names.join(", "));

  send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "analyze_resume", arguments: { content: sample, jd: JD } } });
  const call = await waitResponse(3);
  const payload = JSON.parse(call.result?.content?.[0]?.text || "{}");
  check("mcp: tools/call analyze_resume 正常", typeof payload.score === "number" && Array.isArray(payload.questions));

  send({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "export_resume", arguments: { content: sample, format: "pdf", out_path: join(outDir, "via-mcp.pdf") } } });
  const call2 = await waitResponse(4, 30000);
  const payload2 = JSON.parse(call2.result?.content?.[0]?.text || "{}");
  check("mcp: tools/call export_resume(pdf) 正常", payload2.outPath?.endsWith("via-mcp.pdf"), JSON.stringify(payload2.warnings || []));

  child.kill();
}

console.log(failures === 0 ? "\n全部通过 ✅" : `\n${failures} 项失败 ❌`);
process.exit(failures === 0 ? 0 : 1);

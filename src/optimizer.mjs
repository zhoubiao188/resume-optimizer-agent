/**
 * 润色优化模块。
 * 两种工作模式:
 *  1) 独立模式: 配置了 DEEPSEEK_API_KEY / OPENAI_API_KEY 环境变量时, 直接调用 LLM API 完成润色;
 *  2) 宿主模式: 未配置时, 返回一份完整、可直接执行的润色指令(含诚实约束), 由宿主应用里的
 *     模型(Cursor/ZCode 等)来完成润色。
 *
 * 诚实约束(硬性): 不虚构公司/职位/时间/学历/项目/数据; 缺失信息以【待补充: 问题】占位并列出提问清单。
 */

export const HONESTY_RULES = `## 诚实性规则(必须遵守, 优先级最高)
- 绝不虚构任何事实: 不编造公司、职位、任职时间、学校学历、项目、证书、获奖, 不得把实习写成正式工作, 不得拉长任职时间。
- 绝不编造数字: 所有量化指标(百分比、用户量、QPS、金额)必须来自用户原文或用户确认的信息; 没有就保留原样或以【待补充: ...】占位。
- 技术栈不得夸大: 用户没写的技术不要加; 熟练程度只能上调一档以内(如"了解"最多改为"熟悉")。
- 原文中缺失或含糊的信息, 一律生成"补充问题"请用户回答, 而不是替用户填一个看似合理的答案。
- 允许且鼓励的"包装"仅限于: 表达优化(动词、STAR 结构)、真实经历的详略取舍、关键词与 JD 的对齐、格式与排版。`;

export const POLISH_GUIDELINES = `## 润色方法论
1. 结构: 联系方式 -> 个人概述 -> 技能清单 -> 工作经历(倒序) -> 项目经历(2-3 个) -> 教育背景 -> 开源/证书(可选)。
2. 个人概述: 2-3 句 = 技术方向 + 年限 + 核心优势 + 求职意向, 不写空话套话。
3. 工作经历: 每段包含 公司 | 职位 | 起止时间; 用 STAR 写职责与成果, 每条以强动词开头(主导/设计/重构/落地/优化/推动/lead/designed/built/scaled), 目标 60% 以上条目含量化结果。
4. 项目经历: 背景(1句) + 你的角色 + 技术方案 + 难点与解决 + 结果(量化); 突出"你"做了什么, 不是团队做了什么。
5. 技能清单: 按熟练度分层(精通/熟练/了解), 与 JD 关键词对齐但不堆砌。
6. 关键词对齐: 若提供了 JD, 把其中与用户真实经历相符的关键词自然融入; 不相符的不要写。
7. 排版: 简洁 ATS 友好, 使用 Markdown 二级标题分区、条目用列表; 全文控制: 应届 1 页, 3-5 年经验不超过 2 页的信息量。`;

function systemPrompt() {
  return `你是一位资深技术招聘官 + 简历教练, 服务对象是程序员/工程师。你的任务是在**不编造任何事实**的前提下, 把用户的简历润色到最好的表达水平。

${HONESTY_RULES}

${POLISH_GUIDELINES}`;
}

function userPrompt(resumeMarkdown, { jd, extraInfo, analysis } = {}) {
  const parts = [];
  parts.push("## 待润色简历原文\n\n```markdown\n" + resumeMarkdown + "\n```");
  if (jd && jd.trim()) parts.push("## 目标岗位 JD(用于关键词对齐)\n\n```\n" + jd.trim() + "\n```");
  if (extraInfo && extraInfo.trim()) parts.push("## 用户补充的真实信息(优先采用)\n\n" + extraInfo.trim());
  if (analysis) {
    const q = (analysis.questions || []).map((x, i) => `${i + 1}. ${x}`).join("\n");
    if (q) parts.push("## 结构分析发现待补充的点(仅作为提示, 若用户未提供答案, 输出中保留【待补充】占位)\n\n" + q);
  }
  parts.push(`## 输出要求
请严格按以下结构输出:

1. 先输出润色后的完整简历, 放在 \`\`\`markdown 代码块中; 缺失信息用【待补充: 具体问题】占位, 不要编造。
2. 然后输出 "## 修改说明", 列出 5-10 条主要修改点(改了什么、为什么)。
3. 最后输出 "## 需要你补充的信息", 列出让用户回答的具体问题(对应所有【待补充】占位), 问题要具体、可直接回答。`);
  return parts.join("\n\n");
}

/** 给宿主模型(Cursor/ZCode 等)直接执行的润色指令 */
export function buildHostInstruction(resumeMarkdown, options = {}) {
  return {
    mode: "host-llm",
    reason: "未检测到 LLM API Key(可选配置 DEEPSEEK_API_KEY 或 OPENAI_API_KEY)。请由你(宿主应用中的模型)按以下指令完成润色:",
    system: systemPrompt(),
    user: userPrompt(resumeMarkdown, options),
  };
}

function resolveLLMConfig() {
  if (process.env.DEEPSEEK_API_KEY) {
    return {
      base: (process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/$/, ""),
      key: process.env.DEEPSEEK_API_KEY,
      model: process.env.DEEPSEEK_MODEL || "deepseek-chat",
      label: "deepseek",
    };
  }
  if (process.env.OPENAI_API_KEY) {
    return {
      base: (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, ""),
      key: process.env.OPENAI_API_KEY,
      model: process.env.OPENAI_MODEL || "gpt-4o-mini",
      label: "openai-compatible",
    };
  }
  return null;
}

/** 独立模式: 直接调用 LLM API */
export async function optimizeWithLLM(resumeMarkdown, options = {}) {
  const cfg = resolveLLMConfig();
  if (!cfg) return null;

  const body = {
    model: cfg.model,
    messages: [
      { role: "system", content: systemPrompt() },
      { role: "user", content: userPrompt(resumeMarkdown, options) },
    ],
    temperature: 0.4,
    max_tokens: 8192,
    stream: false,
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 180000);
  try {
    const res = await fetch(`${cfg.base}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.key}` },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`LLM API 请求失败 HTTP ${res.status}: ${text.slice(0, 400)}`);
    }
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content || "";
    return parseLLMOutput(content, cfg.label);
  } finally {
    clearTimeout(timer);
  }
}

/** 从模型输出中拆出: 润色后简历 / 修改说明 / 补充问题 */
export function parseLLMOutput(content, provider) {
  const result = { mode: "llm", provider, raw: content };
  const m = content.match(/```(?:markdown|md)?\s*\n([\s\S]*?)```/);
  if (m) result.polished_markdown = m[1].trim();
  else result.polished_markdown = content; // 模型没按格式输出时原样返回
  const zh = content.split(/##\s*修改说明/);
  if (zh.length > 1) {
    const rest = "## 修改说明" + zh.slice(1).join("## 修改说明");
    const q = rest.split(/##\s*需要你补充的信息/);
    result.changelog = q[0].replace(/^##\s*修改说明\s*/, "").trim();
    if (q.length > 1) result.questions = q[1].trim();
  }
  return result;
}

export { systemPrompt, userPrompt };

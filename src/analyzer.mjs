/**
 * 简历结构分析: 分区识别 + 完整度评分 + 缺失项 + 补充真实信息的问题清单 + JD 关键词对比。
 * 诚实原则: 只检测缺失并提问, 绝不代用户编造任何经历/公司/数据。
 */

const SECTION_PATTERNS = {
  contact: { label: "联系方式", re: null },
  summary: { label: "个人概述", re: /(个人(简介|概述|总结)|自我评价|个人优势|summary|profile|about\s*me|objective)/i },
  skills: { label: "技能清单", re: /((技术|专业|核心|个人)?技能|技术栈|技能栈|skills|technical\s+skills|proficiencies)/i },
  experience: { label: "工作/实习经历", re: /(工作(经历|经验)|职业经历|实习(经历|经验)|(work|professional|employment|internship)\s*(experience|history)|experience)/i },
  projects: { label: "项目经历", re: /(项目(经历|经验|实践)?|projects?)/i },
  education: { label: "教育背景", re: /(教育(背景|经历)?|学历|教育信息|(education|academic)\s*(background|history))/i },
  opensource: { label: "开源/社区", re: /(开源(经历|项目|贡献)?|open\s*source|github|技术博客|blog)/i },
  certs: { label: "证书/奖项", re: /(证书|资格证|认证|获奖|奖项|荣誉|certifications?|awards?|honors?)/i },
};

const WEIGHTS = {
  contact: 15, summary: 10, skills: 15, experience: 25, projects: 15, education: 10, opensource: 5, certs: 5,
};

const QUANT_RE = /(\d+(\.\d+)?\s*[%％万wWkKxX×]|QPS|TPS|Q\(P\)S|ms\b|p\d{2,3}\b|CPU|内存|性能|提升|降低|减少|优化了?|增长了?|improv\w*|reduc\w*|increas\w*|decreas\w*|sav\w*|scal\w+|\b\d+x\b)/i;

export function analyzeResume(markdown, jd) {
  const sections = splitSections(markdown);
  const checks = [];
  const questions = [];
  const placeholders = detectPlaceholders(markdown);

  // 联系方式
  {
    const head = sections.__head || "";
    const email = /[\w.+-]+@[\w-]+\.[\w.]+/.test(head);
    const phone = /(\+?86[-\s]?)?1[3-9]\d{9}|\(\d{3}\)\s*\d{3,4}-\d{4}|\d{3,4}-\d{7,8}/.test(head);
    const github = /github\.com\/[\w-]+/i.test(head);
    const linkedin = /linkedin\.com\/in\/[\w-]+/i.test(head);
    const found = email || phone;
    checks.push({ key: "contact", found, weak: found && !(email && phone) });
    if (!email) { questions.push("邮箱联系方式缺失: 请提供常用求职邮箱(建议实名拼音, 避免非正式昵称)。"); }
    if (!phone) { questions.push("手机号缺失: 请提供可接通的电话。"); }
    if (!github && !linkedin) { questions.push("可选优化: 如有 GitHub / 个人博客 / 领英主页, 建议补充链接(技术岗位加分项)。"); }
  }

  for (const key of ["summary", "skills", "experience", "projects", "education", "opensource", "certs"]) {
    const body = sections[key];
    const found = body != null && body.text.trim().length > 0;
    const info = { key, label: SECTION_PATTERNS[key].label, found };
    if (found) {
      const t = body.text;
      if (key === "experience") {
        info.jobs = countJobs(body);
        info.quantified = QUANT_RE.test(t);
        info.weak = info.jobs === 0 || !info.quantified;
        if (info.jobs === 0) questions.push(`「${info.label}」里没有识别出具体时间段(如 2021.07 - 2024.05)。请补充每段经历的真实起止时间、公司与职位。`);
        else if (!info.quantified) questions.push(`「${info.label}」缺少量化结果: 请回忆并补充真实数据, 例如 性能提升 x%、服务用户量、QPS、故障率下降、交付周期缩短等。没有数据的项目不要编造数字。`);
      }
      if (key === "projects") {
        info.quantified = QUANT_RE.test(t);
        info.weak = !info.quantified;
        if (!info.quantified) questions.push(`「${info.label}」缺少量化描述: 请补充项目的真实规模与结果(用户量、Star 数、日活、性能指标、上线效果等)。`);
      }
      if (key === "skills") {
        const items = t.split(/\n/).filter((l) => l.trim()).length;
        info.weak = items < 2;
        if (info.weak) questions.push(`「${info.label}」内容过少: 请按 熟练/掌握/了解 分层列出真实掌握的技术栈。`);
      }
      if (key === "summary") {
        info.weak = t.replace(/\s/g, "").length < 30;
        if (info.weak) questions.push(`「${info.label}」过于简短: 建议用 2-3 句概括真实的技术方向、年限与核心优势。`);
      }
      if (key === "education") {
        const hasSchool = /大学|学院|大学|university|college|institute|school/i.test(t) || /20\d{2}/.test(t);
        info.weak = !hasSchool;
        if (info.weak) questions.push(`「${info.label}」信息不完整: 请补充真实的学校、专业、学历与起止年份。`);
      }
    } else if (WEIGHTS[key] >= 10) {
      questions.push(sectionQuestion(key));
    }
    checks.push(info);
  }

  const score = computeScore(checks);
  const gaps = checks
    .filter((c) => !c.found || c.weak)
    .map((c) => ({
      key: c.key,
      label: SECTION_PATTERNS[c.key]?.label || c.key,
      severity: !c.found ? (WEIGHTS[c.key] >= 15 ? "high" : "medium") : "medium",
      message: !c.found ? "缺失该部分" : "内容偏弱(缺量化/过简)",
    }));

  const result = {
    score,
    sections: checks,
    gaps,
    questions,
    placeholders,
    note: "评分与问题仅基于内容结构; 补充信息一律以用户提供的真实内容为准, Agent 不代为编造。",
  };

  if (jd && jd.trim()) {
    result.jd_match = matchJD(markdown, jd);
  }
  return result;
}

function sectionQuestion(key) {
  const map = {
    summary: "缺少「个人概述」: 请用 2-3 句话描述你的技术方向、工作年限、擅长领域(如 后端/Java/高并发)。",
    skills: "缺少「技能清单」: 请列出真实掌握的技术栈, 并标注熟练程度(精通/熟练/了解)。",
    experience: "缺少「工作经历」: 请提供每段经历的公司、职位、起止时间、主要职责与可量化成果(真实数据)。",
    projects: "缺少「项目经历」: 请提供 1-3 个真实项目: 背景、你的角色、技术方案、难点与结果。",
    education: "缺少「教育背景」: 请提供学校、专业、学历、起止年份。",
  };
  return map[key] || `缺少「${SECTION_PATTERNS[key]?.label || key}」部分, 请补充真实信息。`;
}

function splitSections(markdown) {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const out = { __head: [] };
  let current = null;
  const seen = new Map();
  for (const line of lines) {
    const hm = line.match(/^(#{1,6})\s+(.*)$/);
    if (hm) {
      const title = hm[2].trim();
      let matched = null;
      for (const [key, def] of Object.entries(SECTION_PATTERNS)) {
        if (!def.re) continue;
        if (def.re.test(title)) { matched = key; break; }
      }
      // 已出现过的分区名 -> 第二次出现并入原分区
      if (matched && seen.has(matched)) current = seen.get(matched);
      else if (matched) { current = { title, text: "" }; out[key2name(matched)] = current; seen.set(matched, current); }
      else current = null;
      continue;
    }
    if (current) current.text += line + "\n";
    else out.__head.push(line);
  }
  out.__head = out.__head.join("\n");
  return out;
}

function key2name(k) { return k; }

function countJobs(body) {
  const dates = body.text.match(/(?:19|20)\d{2}\s*[./年\-–—~至]{1,2}\s*(?:\d{1,2}\s*[./月]?\s*)?(?:[-–—~至]|present|至今|现在)?/g) || [];
  return dates.length > 0 ? Math.max(1, Math.round(dates.length / 2)) : 0;
}

function detectPlaceholders(markdown) {
  const hits = [];
  const re = /(【[^】]{0,40}】|\[\s*待[补填写][^\]]{0,30}\]|TODO|XXX{2,}|TBD|待补充|待填写|占位)/g;
  for (const m of markdown.matchAll(re)) hits.push(m[0]);
  return [...new Set(hits)];
}

function computeScore(checks) {
  let score = 0;
  for (const c of checks) {
    const w = WEIGHTS[c.key] || 0;
    if (c.found) score += c.weak ? w * 0.5 : w;
  }
  return Math.round(score);
}

/* --------------------------- JD 关键词匹配 --------------------------- */

const ASCII_STOP = new Set(("a an the and or of to in on at for with by from as is are be been was were will would can could " +
  "you your we our they their it its this that these those have has had do does did not no yes if then than so such " +
  "more most other others new job jobs work working works team teams role roles position positions company companies " +
  "about above after again all also am any because before being below between both but during each few he her here hers " +
  "him his how i into just me my myself once only out over same she some their them there through too under until up very " +
  "what when where which while who whom why 等与或对在了是有能会可要并请将把为").split(/\s+/));

const CJK_STOP = new Set(["我们", "你们", "他们", "自己", "什么", "这个", "那个", "以及", "或者", "并且", "以上", "以下",
  "负责", "参与", "进行", "使用", "通过", "相关", "工作", "人员", "优先", "熟悉", "掌握", "了解", "良好", "优秀", "能力",
  "具备", "能够", "可以", "一定", "较强", "踏实", "认真", "积极", "主动", "沟通", "协作", "团队", "精神", "意识", "经验",
  "开发", "设计", "实现", "完成", "支持", "包括", "根据", "需要", "要求", "岗位", "职责", "任职", "资格", "描述", "加分"]);

export function extractKeywords(text, { topN = 30 } = {}) {
  const counts = new Map();
  const lower = text.toLowerCase();
  for (const m of lower.matchAll(/[a-z][a-z0-9+#.*/-]{1,24}/g)) {
    const w = m[0].replace(/[.*/-]+$/, "");
    if (w.length < 2 || ASCII_STOP.has(w)) continue;
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  const cjk = (text.match(/[\u4e00-\u9fff]/g) || []);
  for (let i = 0; i < cjk.length - 1; i++) {
    const bg = cjk[i] + cjk[i + 1];
    if (CJK_STOP.has(bg)) continue;
    counts.set(bg, (counts.get(bg) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, topN)
    .map(([term, count]) => ({ term, count }));
}

export function matchJD(resumeMarkdown, jd) {
  const resumeLower = resumeMarkdown.toLowerCase();
  const kws = extractKeywords(jd, { topN: 30 });
  const matched = [], missing = [];
  for (const { term, count } of kws) {
    if (resumeLower.includes(term.toLowerCase())) matched.push({ term, count });
    else missing.push({ term, count });
  }
  return {
    jd_keywords: kws,
    matched,
    missing,
    hint: "missing 里的关键词若与你的真实经历相符, 建议在润色时自然地写入简历; 与真实经历不符的不要编造。",
  };
}

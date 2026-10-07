import MarkdownIt from "markdown-it";

const mdit = new MarkdownIt({ html: false, linkify: true, breaks: false });

/**
 * 把 Markdown 解析为块级结构, 供 PDF/DOCX 渲染:
 * { type:'h1'|'h2'|'h3'|'p'|'hr'|'li', depth, ordered, number, inline: Run[] }
 * Run: { text, bold, italic, code, link }
 */
export function mdToBlocks(markdown) {
  const tokens = mdit.parse(markdown, {});
  const blocks = [];
  const state = { i: 0 };

  function flatten(children) {
    const runs = [];
    let bold = false, italic = false, link = null;
    for (const c of children || []) {
      switch (c.type) {
        case "text": push(c.content); break;
        case "code_inline": runs.push({ text: c.content, code: true }); break;
        case "strong_open": bold = true; break;
        case "strong_close": bold = false; break;
        case "em_open": italic = true; break;
        case "em_close": italic = false; break;
        case "link_open": link = c.attrGet("href"); break;
        case "link_close": link = null; break;
        case "softbreak": push(" "); break;
        case "hardbreak": runs.push({ text: "\n" }); break;
        case "image": push(c.children ? c.children.map((x) => x.content).join("") : c.attrGet("alt") || ""); break;
        default: if (c.content) push(c.content);
      }
    }
    function push(text) {
      if (!text) return;
      const last = runs[runs.length - 1];
      if (last && last.text !== "\n" && last.bold === bold && last.italic === italic && last.code === undefined && !last.link === !link && last.link === link) {
        last.text += text;
      } else {
        runs.push({ text, bold, italic, ...(link ? { link } : {}) });
      }
    }
    return runs;
  }

  function parseList(depth, ordered) {
    const openType = tokens[state.i].type;
    state.i++;
    let number = 1;
    while (state.i < tokens.length) {
      const t = tokens[state.i];
      const closeType = openType === "bullet_list_open" ? "bullet_list_close" : "ordered_list_close";
      if (t.type === closeType) { state.i++; return; }
      if (t.type === "list_item_open") {
        state.i++;
        while (state.i < tokens.length && tokens[state.i].type !== "list_item_close") {
          const u = tokens[state.i];
          if (u.type === "paragraph_open" && tokens[state.i + 1]?.type === "inline") {
            blocks.push({ type: "li", depth, ordered, number: ordered ? number++ : null, inline: flatten(tokens[state.i + 1].children) });
            state.i += 2;
          } else if (u.type === "bullet_list_open" || u.type === "ordered_list_open") {
            parseList(depth + 1, u.type === "ordered_list_open");
          } else {
            state.i++;
          }
        }
        state.i++; // list_item_close
      } else {
        state.i++;
      }
    }
    state.i++; // list close (unmatched safety)
  }

  while (state.i < tokens.length) {
    const t = tokens[state.i];
    if (t.type === "heading_open" && tokens[state.i + 1]?.type === "inline") {
      blocks.push({ type: t.tag, inline: flatten(tokens[state.i + 1].children) });
      state.i += 2;
    } else if (t.type === "paragraph_open" && tokens[state.i + 1]?.type === "inline") {
      blocks.push({ type: "p", inline: flatten(tokens[state.i + 1].children) });
      state.i += 2;
    } else if (t.type === "bullet_list_open" || t.type === "ordered_list_open") {
      parseList(0, t.type === "ordered_list_open");
    } else if (t.type === "hr") {
      blocks.push({ type: "hr", inline: [] });
      state.i++;
    } else {
      state.i++;
    }
  }
  return blocks;
}

const CJK_RE = /[\u2E80-\u2FFF\u3040-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]/;
const CJK_GLOBAL = /[\u2E80-\u2FFF\u3040-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/g;

export function hasCJK(text) {
  return CJK_RE.test(text);
}

/** 把一段文本按 CJK/非 CJK 切分为若干小段 */
export function splitByScript(text) {
  const parts = [];
  let cur = "", curCJK = null;
  for (const ch of text) {
    const isCJK = CJK_RE.test(ch);
    if (curCJK === null) { cur = ch; curCJK = isCJK; }
    else if (isCJK === curCJK) { cur += ch; }
    else { parts.push({ text: cur, cjk: curCJK }); cur = ch; curCJK = isCJK; }
  }
  if (cur) parts.push({ text: cur, cjk: curCJK });
  return parts;
}

/** 展开为换行原子: 拉丁文按单词(保留空格), CJK 按字符 */
export function toAtoms(runs) {
  const atoms = [];
  for (const run of runs) {
    if (run.text === "\n") { atoms.push({ text: "\n", run }); continue; }
    for (const seg of splitByScript(run.text)) {
      const pieces = seg.cjk ? [...seg.text] : seg.text.split(/(\s+)/).filter((p) => p !== "");
      for (const p of pieces) atoms.push({ text: p, run });
    }
  }
  return atoms;
}

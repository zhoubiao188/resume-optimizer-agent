# 各应用市场/渠道接入指南

> 最后核对时间: 2026-10-07。各平台的"Agent 商店"形态变化较快, 以官方文档为准; 本文档记录已验证与待办事项。

## 状态总览

| 渠道 | 形态 | 状态 |
|---|---|---|
| GitHub | 源码仓库 | ✅ 已发布(见下) |
| ZCode | 插件市场(skill + MCP) | ✅ 打包完成, 本地市场可装; 公开分发见下 |
| Cursor | MCP 配置 + 社区目录 | ✅ 配置可用; 目录提交需账号操作 |
| DeepSeek | DeepSeek API 直连 | ✅ 代码支持(`DEEPSEEK_API_KEY`); 无公开 Agent 商店可提交 |
| WorkBuddy | MCP 兼容配置 | ⚠️ 未找到公开的官方市场入口; 若其支持 MCP/自定义技能, 按通用步骤接入 |

## 1. GitHub(已完成)

```bash
gh repo create resume-optimizer-agent --public --source . --push
```

## 2. ZCode

本仓库即标准 ZCode 插件(`.zcode-plugin/plugin.json`, skill + MCP 双组件)。

**本地安装(已验证格式)**:
1. 克隆本仓库到本地;
2. ZCode → 插件市场 → 添加 → 添加插件市场 → 粘贴克隆目录路径;
3. 在市场列表安装「程序员简历优化 Agent」;
4. 新会话中试用: 「帮我优化这份简历 <路径>, JD 如下: …」。

**公开分发**: 将仓库地址发给使用者, 对方克隆后按上面 3 步添加即可; 也可把本仓库作为团队内部市场的子目录收录。

## 3. Cursor

Cursor 没有官方"Agent 商店", MCP Server 是官方接入方式:
1. 用户按 README 配置 `~/.cursor/mcp.json`;
2. (可选推广)提交到社区目录 [cursor.directory](https://cursor.directory/): 用 GitHub 账号登录后提交 MCP 条目, 填写仓库地址与使用说明。此步骤需要仓库所有者在网页上完成, 无法脚本化。

## 4. DeepSeek

DeepSeek 对话端目前没有公开的 Agent/MCP 市场; 但本 Agent 原生支持 DeepSeek API:

```bash
export DEEPSEEK_API_KEY=sk-xxx
# 可选: export DEEPSEEK_BASE_URL=https://api.deepseek.com
export DEEPSEEK_MODEL=deepseek-chat
```

配置后 `optimize_resume` 工具直接调用 DeepSeek 完成润色, 不依赖宿主应用模型。若后续 DeepSeek 上线插件/MCP 市场, 本仓库的 MCP 形态可直接提交。

## 5. WorkBuddy

未检索到 WorkBuddy 公开的官方 Agent 市场/提交入口(无法核实, 不做虚假宣称)。若 WorkBuddy 支持 MCP 或自定义技能, 使用与 Cursor 相同的 MCP 配置(command: node, args: src/server.mjs 绝对路径)即可接入。欢迎 PR 补充该平台的验证步骤。

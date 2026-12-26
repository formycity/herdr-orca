import { normalizeArgs, splitArgs } from "./agent-launch.js";

const LEVELS = { none: "无", off: "关闭", minimal: "最低", low: "低", medium: "中", high: "高",
  xhigh: "极高", max: "最大", ultra: "超高", persistent: "持续" };
const TOOLS = {
  codex: {
    effort: "--profile herdr-orca-effort-", levels: ["low", "medium", "high", "xhigh"],
    permissions: { "--sandbox read-only": "只读", "--sandbox workspace-write": "工作区可写",
      "--sandbox danger-full-access": "不使用沙箱", "--dangerously-bypass-approvals-and-sandbox": "完全访问" },
    aliases: { "-m": "--model", "-s": "--sandbox", "--config": "-c", "--yolo": "--dangerously-bypass-approvals-and-sandbox" },
  },
  agy: {
    effort: "--effort ", levels: ["none", "low", "medium", "high", "xhigh", "max"],
    permissions: { "--mode plan": "计划模式", "--mode accept-edits": "自动接受编辑", "--mode auto": "自动",
      "--dangerously-skip-permissions": "完全访问" },
  },
  claude: {
    effort: "--effort ", levels: ["low", "medium", "high", "max"],
    permissions: { "--permission-mode plan": "计划模式", "--permission-mode acceptEdits": "自动接受编辑",
      "--permission-mode dontAsk": "拒绝未授权操作", "--dangerously-skip-permissions": "完全访问" },
  },
  pi: {
    effort: "--thinking ", levels: ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
    permissions: { "--approve": "信任项目文件" }, aliases: { "-a": "--approve" },
  },
  omp: {},
};

export function launchCLI(agent) {
  const name = (agent.run[0] || "").split(/[\\/]/).pop().replace(/\.(cmd|exe|bat)$/i, "").toLowerCase();
  return Object.hasOwn(TOOLS, name) ? name : null;
}

// Keep the original argument string as the single source of truth, including
// paths, quoting and unrecognised flags. Only replace the selected option.
export function launchOptions(cli, text, catalog) {
  const tool = TOOLS[cli];
  text = normalizeArgs(cli, text);
  const ranges = [];
  const args = splitArgs(text, ranges);
  const values = { model: "", effort: "", permission: "" };
  const spans = { model: [], effort: [], permission: [] };
  let end = text.length;
  for (let i = 0; i < args.length; i++) {
    const start = ranges[i][0];
    if (args[i] === "--") { end = start; break; }
    const [raw, inline] = args[i].split(/=(.*)/s);
    const flag = tool.aliases?.[raw] ?? raw;
    const single = Object.hasOwn(tool.permissions ?? {}, flag);
    const val = inline ?? args[i + 1];
    if (!single && (!val || val.startsWith("-"))) continue;
    const option = single ? flag : flag + " " + val;
    let key, value;
    if (flag === "--model") {
      key = "model";
      value = val;
    } else if (cli === "codex" && option.startsWith("-c model_reasoning_effort=")) {
      key = "effort";
      value = option.slice("-c model_reasoning_effort=".length);
    } else if (tool.effort && option.startsWith(tool.effort)) {
      key = "effort";
      value = option.slice(tool.effort.length).replace(/^"(.*)"$/, "$1");
    } else if (cli === "claude" && option === "--permission-mode bypassPermissions") {
      key = "permission";
      value = "--dangerously-skip-permissions";
    } else if (Object.hasOwn(tool.permissions ?? {}, option) && !(single && inline != null)) {
      key = "permission";
      value = option;
    } else continue;
    if (!single && inline == null) i++;
    values[key] = value;
    spans[key].push([start, ranges[i][1]]);
  }
  const suffix = cli === "pi" && values.model.match(/:(off|minimal|low|medium|high|xhigh|max)$/);
  if (suffix) {
    values.model = values.model.slice(0, -suffix[0].length);
    values.effort ||= suffix[1];
  }
  const fields = [{
    key: "model", label: "模型", choices: { "": "CLI 默认模型", ...Object.fromEntries((catalog?.models || []).map(m => [m, m])) },
  }];
  if (tool.effort) {
    const levels = catalog?.efforts?.[values.model] || tool.levels;
    fields.push({ key: "effort", label: "推理强度", choices: { "": "默认",
      ...Object.fromEntries(levels.map(l => [l, (LEVELS[l] || l) + " · " + l])) } });
  }
  if (tool.permissions) fields.push({ key: "permission", label: "权限", choices: { "": "默认", ...tool.permissions } });
  return fields.map(field => {
    const key = field.key;
    return { ...field, value: values[key], change(value) {
      const remove = [...spans[key]];
      const add = [];
      if (key === "model") {
        if (value) add.push("--model", value);
        const supported = catalog?.efforts?.[value];
        if (supported && !supported.includes(values.effort)) remove.push(...spans.effort);
        if (suffix && !spans.effort.length) add.push("--thinking", values.effort);
      } else if (key === "effort") {
        if (suffix) {
          remove.push(...spans.model);
          add.push("--model", values.model);
        }
        if (value) add.push(tool.effort + value);
      } else if (value) add.push(value);
      const parts = [];
      let pos = 0;
      for (const [from, to] of remove.sort((a, b) => a[0] - b[0])) {
        parts.push(text.slice(pos, from).trim());
        pos = to;
      }
      parts.push(text.slice(pos, end).trim(), ...add, text.slice(end).trim());
      return normalizeArgs(cli, parts.filter(Boolean).join(" "));
    } };
  });
}

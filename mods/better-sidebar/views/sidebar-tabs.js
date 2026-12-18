export const TAB_KEY = "better-sidebar.sidebar-tab";
export const normalizeTab = (value) => value === "agents" ? "agents" : "workspaces";
export const blockedCount = (list) => list.filter((a) => a.status === "blocked").length;
export const nextTab = (value) => normalizeTab(value) === "agents" ? "workspaces" : "agents";

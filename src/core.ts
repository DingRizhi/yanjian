export type Folder = { id: number; name: string; parent_id: number | null };
export type Feed = {
  filters: {
    title_abstract?: boolean;
    priority?: string;
    published?: boolean;
    ranks?: string[];
    limit?: number;
    days?: number;
    retention?: number;
  };
  sync_state: "queued" | "paused" | "running" | null;
  id: number;
  name: string;
  query: string;
  sources: string[];
  criteria: string;
  hour: number;
  enabled: boolean;
  note: string;
  last: string | null;
};
export type Model = {
  id: number;
  name: string;
  url: string;
  model: string;
  local: boolean;
};
export type Paper = {
  pinned_at: string | null;
  file_version: string;
  caption_zh: string;
  venue?: { kind?: string; issns?: string[] };
  metrics?: { impact_factor?: string; year?: number; ccf?: string };
  published?: boolean;
  ranks?: string[];
  id: number;
  title: string;
  zh: string;
  authors: string;
  date: string;
  created: string;
  source: string;
  doi: string;
  url: string;
  pdf: string;
  summary: string;
  abstract: string;
  translation: string;
  notes: string;
  star: boolean;
  score: number;
  status: string;
  folders: number[];
  saved: boolean;
  inbox: boolean;
  opened: string | null;
  matches: { feed_id: number; feed: string; rating: string; reason: string }[];
};
export type Job = {
  id: number;
  kind: string;
  state: string;
  info: string;
  created: string;
  paper_id: number;
  feed_id: number;
  paper__title: string;
  feed__name: string;
  model: string;
  tokens: number;
};
export type State = {
  auto_download: boolean;
  auto_translate: "off" | "all" | "filtered";
  prompts: Record<string, string>;
  user: string;
  admin: boolean;
  folders: Folder[];
  papers: Paper[];
  trash: (Pick<
    Paper,
    "id" | "title" | "zh" | "doi" | "score" | "inbox" | "folders" | "saved"
  > & { trashed_at: string })[];
  models: Model[];
  bindings: { task: string; provider_id: number; prompt: string }[];
  feeds: Feed[];
  jobs: Pick<Job, "id" | "kind" | "paper_id" | "state">[];
  download_busy: number;
  busy: number;
};
export type Dialog = {
  kind: string;
  id?: number;
  paper?: Partial<Paper>;
  fileIds?: number[];
  file?: File;
  parent?: number;
};
export type Run = (
  action: string,
  data?: object,
  message?: string,
) => Promise<boolean>;
export const tasks: Record<string, string> = {
  title: "标题翻译",
  summary: "中文速览",
  translation: "摘要翻译",
  screen: "订阅筛选",
};
export const sources = ["arXiv", "PubMed", "OpenAlex"];
export const ranks: Record<string, string> = {
  ccf: "CCF A",
  cas: "中科院大类一区",
  jcr: "JCR Q1",
};
export const statuses = ["待读", "在读", "已读"];
export const format = (value: string) =>
  new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
export function safeLink(url: string) {
  return /^https?:\/\//i.test(url) ? url : undefined;
}
export async function api(action: string, data: object = {}) {
  const csrf =
    document.cookie
      .split("; ")
      .find((v) => v.startsWith("yanjian_csrf="))
      ?.split("=")[1] || "";
  const multipart = data instanceof FormData;
  const resp = await fetch("/api/" + action, {
    method: "POST",
    headers: {
      "X-CSRFToken": csrf,
      ...(!multipart ? { "Content-Type": "application/json" } : {}),
    },
    body: multipart ? data : JSON.stringify(data),
  });
  if (resp.status === 401) location.reload();
  if (resp.status === 403) throw new Error("登录状态已变化，请刷新页面");
  if (!resp.headers.get("content-type")?.includes("application/json"))
    throw new Error("服务暂时不可用，请稍后重试");
  const result = await resp.json();
  if (!resp.ok) throw new Error(result.error || "请求未完成");
  return result;
}
export const errorText = (e: unknown) =>
  e instanceof Error ? e.message : "操作失败";
export const fields = (form: HTMLFormElement) =>
  Object.fromEntries(new FormData(form).entries());
export const example: Partial<Paper> = {
  title: "Brain Imaging Generation with Latent Diffusion Models",
  zh: "用潜在扩散模型生成脑影像",
  authors: "Walter H. L. Pinaya et al.",
  date: "2022-09-15",
  source: "arXiv",
  url: "https://arxiv.org/abs/2209.07162",
  pdf: "https://arxiv.org/pdf/2209.07162",
  summary:
    "使用年龄、性别和脑结构体积等条件控制三维 T1 MRI 的生成，并公开 10 万张合成脑影像。",
  translation:
    "医学影像项目的样本量往往限制了深度学习的应用。该研究利用英国生物样本库中 31,740 例 T1 加权 MRI 训练潜在扩散模型，在年龄、性别、脑结构体积等条件下学习高分辨率三维脑影像的概率分布。研究团队发现，这些条件能够有效控制合成影像的生成，并公开了包含 10 万张合成脑影像的数据集。（摘要节译）",
};

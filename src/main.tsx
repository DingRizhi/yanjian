import { useState, useEffect, useMemo, useRef, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
  Library,
  Pin,
  Inbox,
  BookOpen,
  Columns3,
  Clock,
  Folder,
  Plus,
  Search,
  Settings2,
  Download,
  FileText,
  ChevronDown,
  ChevronRight,
  ArrowUpRight,
  MoreHorizontal,
  PanelLeft,
  Layers,
  Check,
  LoaderCircle,
  FolderPlus,
  Trash2,
  ScanSearch,
  Rss,
  SlidersHorizontal,
  UserRound,
  FileUp,
  ChevronLeft,
  Sun,
  Moon,
  RotateCw,
  Bookmark,
  BookMarked,
} from "lucide-react";
import {
  api,
  errorText,
  statuses,
  ranks,
  tasks,
  safeLink,
  example,
  type State,
  type Dialog,
  type Paper,
  type Run,
} from "./core";
import { Brand, Login, Editor, Modal } from "./forms";
import { FilterSelect } from "./FilterSelect";
import { usePaperDrop } from "./drop";
import { MethodFigure } from "./MethodFigure";
import { Trash } from "./Trash";
import { Tools } from "./tools";
import { VenueMetrics } from "./VenueMetrics";
import { ReadingStatus, Rating, statusLabel } from "./Reading";
import "./style.css";
import "./reading.css";
import "./toolbar.css";

const library = [
  "全部文献",
  "订阅收件箱",
  "我的收藏",
  "未读文献",
  "最近阅读",
  "已下载",
  "回收站",
];
const navIcons = [Library, Inbox, Bookmark, BookOpen, Clock, FileText, Trash2];
const extras = [
  "文献检索",
  "订阅管理",
  "下载管理",
  "后台任务",
  "模型管理",
  "个人设置",
];
const icons = [ScanSearch, Rss, Download, Layers, SlidersHorizontal, UserRound];
function low(p: Paper) {
  return p.matches.length > 0 && p.matches.every((m) => m.rating === "低相关");
}
const addedTime = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
function inView(p: Paper, page: string) {
  if (page === library[1]) return p.inbox;
  if (p.inbox) return false;
  switch (page) {
    case library[2]:
      return p.star;
    case library[3]:
      return p.status === "待读";
    case library[4]:
      return !!p.opened;
    case library[5]:
      return p.saved;
    default:
      return !page.startsWith("#") || p.folders.includes(Number(page.slice(1)));
  }
}
function App() {
  const [state, setState] = useState<State>(),
    [message, setMessage] = useState<ReactNode>(""),
    [failure, fail] = useState(false);
  const timer = useRef(0),
    seq = useRef(0);
  function toast(value: ReactNode) {
    setMessage(value);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMessage(""), 4500);
  }
  async function refresh() {
    const n = ++seq.current;
    try {
      const data = await api("state");
      if (n === seq.current) {
        setState(data);
        fail(false);
      }
    } catch (e) {
      fail(true);
      toast(errorText(e));
    }
  }
  useEffect(() => {
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);
  useEffect(() => {
    if (!state?.user) return;
    const id = setInterval(
      () => {
        if (!document.hidden) refresh();
      },
      state.busy ? 2500 : 60000,
    );
    return () => clearInterval(id);
  }, [state?.user, state?.busy]);
  const run: Run = async (action, data = {}, msg) => {
    try {
      const result = await api(action, data);
      await refresh();
      if (action === "download-inbox")
        toast(
          result.count
            ? "已安排下载 " + result.count + " 篇 PDF"
            : "暂无可补下载的 PDF",
        );
      else if (
        action === "bulk" &&
        "op" in data &&
        data.op === "delete" &&
        "ids" in data
      ) {
        const ids = data.ids;
        toast(
          <>
            已移入回收站{" "}
            <button
              className="undoTrash"
              onClick={() =>
                run("bulk", { op: "restore", ids }, "已恢复到原位置")
              }
            >
              撤销
            </button>
          </>,
        );
      } else if (action === "bulk" && result.queued !== undefined) {
        const notes = [
          result.queued && `已加入 ${result.queued} 项任务`,
          result.active && `${result.active} 项已在队列中`,
          result.filled && `${result.filled} 项已有内容`,
          result.missing_abstract &&
            `${result.missing_abstract} 项缺少原文摘要，已跳过`,
        ];
        toast(notes.filter(Boolean).join("，"));
      } else if (action === "job-action" && result.count && msg)
        toast(msg + "，共 " + result.count + " 项");
      else if (msg) toast(msg);
      return true;
    } catch (e) {
      toast(errorText(e));
      return false;
    }
  };
  return (
    <>
      {!state ? (
        <main className="loading">
          {failure ? (
            <button onClick={refresh}>重新连接</button>
          ) : (
            <LoaderCircle className="spin" />
          )}
        </main>
      ) : !state.user ? (
        <Login refresh={refresh} />
      ) : (
        <Desk key={state.user} {...{ state, run, toast, refresh }} />
      )}
      {message && (
        <div role="status" className="toast">
          {message}
        </div>
      )}
    </>
  );
}
function Desk({
  state: s,
  run,
  toast,
  refresh,
}: {
  state: State;
  run: Run;
  toast: (v: string) => void;
  refresh: () => void;
}) {
  const [page, setPage] = useState(library[0]),
    [dialog, edit] = useState<Dialog | null>(null);
  const drop = usePaperDrop(dialog, edit, toast);
  const [search, query] = useState(""),
    [rank, setRank] = useState(""),
    [category, setCategory] = useState(""),
    [score, setScore] = useState(""),
    [relevance, setRelevance] = useState(""),
    [status, filter] = useState(""),
    [order, sort] = useState("添加时间"),
    [offset, jump] = useState(0);
  const [selected, select] = useState<number[]>([]),
    [opened, expand] = useState(0),
    [original, showOriginal] = useState(false);
  const [sidebar, toggle] = useState(innerWidth > 850),
    [collapsed, fold] = useState<number[]>([]),
    [pending, wait] = useState(false);
  const [dark, theme] = useState(localStorage.getItem("theme") === "dark");
  const prefKey = "yanjian.columns." + s.user;
  const [width, setWidth] = useState(
    Number(localStorage.getItem(prefKey)) || 55,
  );
  const [sourceVisible, setSourceVisible] = useState(
    localStorage.getItem(prefKey + ".source") !== "hide",
  );
  useEffect(() => {
    localStorage.setItem(prefKey, String(width));
    localStorage.setItem(prefKey + ".source", sourceVisible ? "show" : "hide");
  }, [width, sourceVisible, prefKey]);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "";
    localStorage.setItem("theme", dark ? "dark" : "light");
  }, [dark]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") edit(null);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const inbox = page === library[1],
    trash = page === "回收站",
    tool = extras.includes(page),
    folder = s.folders.find((f) => "#" + f.id === page);
  const title = folder?.name || page;
  const folderMap = new Map(s.folders.map((f) => [f.id, f]));
  const folderCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const paper of s.papers) {
      if (paper.inbox) continue;
      for (const id of paper.folders) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  }, [s.papers]);
  function folderPath(id: number) {
    const names: string[] = [];
    let f = folderMap.get(id);
    while (f && names.length < s.folders.length) {
      names.unshift(f.name);
      f = f.parent_id ? folderMap.get(f.parent_id) : undefined;
    }
    return names.join(" / ");
  }
  const categories = s.folders
    .map((f) => ({ id: f.id, path: folderPath(f.id) }))
    .sort((a, b) => a.path.localeCompare(b.path, "zh-CN"));
  const hasFilters = !!(
    search ||
    status ||
    category ||
    score ||
    rank ||
    relevance
  );
  function changeFilter(set: (v: string) => void, value: string) {
    set(value);
    jump(0);
    select([]);
  }
  function clearFilters() {
    query("");
    filter("");
    setRank("");
    setScore("");
    setCategory("");
    setRelevance("");
    select([]);
    jump(0);
  }
  function go(name: string) {
    setPage(name);
    clearFilters();
    expand(0);
    edit(null);
    sort(name === library[4] ? "最近阅读" : "添加时间");
    if (innerWidth <= 850) toggle(false);
  }
  useEffect(() => {
    if (page.startsWith("#") && !folder) go(library[0]);
  }, [folder, page]);
  useEffect(() => {
    if (Number(category) && !s.folders.some((f) => f.id === Number(category)))
      setCategory("");
  }, [category, s.folders]);
  function tree(parent: number | null = null, depth = 0): ReactNode {
    return s.folders
      .filter((f) => f.parent_id === parent)
      .map((f) => {
        const child = s.folders.some((x) => x.parent_id === f.id),
          closed = collapsed.includes(f.id),
          count = folderCounts.get(f.id) ?? 0;
        return (
          <div key={f.id}>
            <div
              className={"tree " + (folder?.id === f.id ? "active" : "")}
              style={{ paddingLeft: Math.min(depth * 12, 55) }}
            >
              {child && (
                <button
                  aria-label="展开或收起"
                  className="icon tiny"
                  onClick={() =>
                    fold(
                      closed
                        ? collapsed.filter((i) => i !== f.id)
                        : [...collapsed, f.id],
                    )
                  }
                >
                  {closed ? <ChevronRight /> : <ChevronDown />}
                </button>
              )}
              <button
                className="folder"
                title={`${f.name} · ${count} 篇`}
                aria-label={`${f.name}，${count} 篇`}
                onClick={() => go("#" + f.id)}
              >
                <Folder />
                <span>{f.name}</span>
                <small>{count}</small>
              </button>
              <button
                aria-label={"编辑分类 " + f.name}
                className="icon tiny"
                onClick={() => edit({ kind: "folder", id: f.id })}
              >
                <MoreHorizontal />
              </button>
            </div>
            {child && !closed && tree(f.id, depth + 1)}
          </div>
        );
      });
  }
  const filtered = s.papers.filter(
    (p) =>
      inView(p, page) &&
      (!rank ||
        (rank === "published" ? p.published : p.ranks?.includes(rank))) &&
      (!status || p.status === status) &&
      (!inbox ||
        (relevance
          ? relevance === "全部" ||
            p.matches.some((m) => m.rating === relevance)
          : !low(p))) &&
      (!category ||
        (category === "none"
          ? p.folders.length === 0
          : category === "filed"
            ? p.folders.length > 0
            : p.folders.includes(Number(category)))) &&
      (!score || (score === "none" ? !p.score : p.score >= Number(score))) &&
      [p.title, p.zh, p.authors, p.doi, p.source, p.summary, p.notes]
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  if (order === "发表时间 ↓" || order === "发表时间 ↑")
    filtered.sort((a, b) => {
      if (!a.date || !b.date) return Number(!!b.date) - Number(!!a.date);
      return a.date.localeCompare(b.date) * (order === "发表时间 ↓" ? -1 : 1);
    });
  if (order === "最近阅读")
    filtered.sort((a, b) => (b.opened || "").localeCompare(a.opened || ""));
  if (order === "星级从高到低") filtered.sort((a, b) => b.score - a.score);
  if (order === "星级从低到高")
    filtered.sort((a, b) => (a.score || 6) - (b.score || 6));
  // Keep the selected sort within each group.
  filtered.sort((a, b) => Number(!!b.pinned_at) - Number(!!a.pinned_at));
  const start = Math.min(
    offset,
    Math.max(0, Math.floor((filtered.length - 1) / 25) * 25),
  );
  const shown = filtered.slice(start, start + 25);
  const current = dialog?.id
    ? s.papers.find((x) => x.id === dialog.id)
    : undefined;
  async function action(op: string, value?: unknown, ids = selected) {
    if (
      op === "delete" &&
      !(inbox && ids.length === 1) &&
      !confirm(
        `将 ${ids.length} 篇文献移入回收站？可随时恢复，订阅会跳过这些论文。`,
      )
    )
      return false;
    const ok = await run(
      "bulk",
      { op, value, ids },
      op === "add" && inbox
        ? "已归类并收入文献库"
        : op in tasks || op === "download"
          ? "任务已加入队列"
          : undefined,
    );
    if (ok) {
      if (op === "pin" && value) jump(0);
      select([]);
      edit(null);
    }
    return ok;
  }
  async function addExample() {
    wait(true);
    try {
      const data = await api("lookup", { identifier: "2209.07162" });
      await run("paper", { ...data, ...example }, "示例论文已入库");
    } catch {
      await run("paper", example, "已添加示例，可稍后补充原文摘要");
    } finally {
      wait(false);
    }
  }
  function row(p: Paper) {
    const link = safeLink(p.pdf) || safeLink(p.url);
    const job = s.jobs.find(
      (j) => j.paper_id === p.id && j.kind === "download",
    );
    const downloading = job && ["running", "queued"].includes(job.state);
    const selectedRow = selected.includes(p.id);
    const added = p.created && (
      <time
        className="addedTime"
        dateTime={p.created}
        title="首次添加时间（北京时间）"
      >
        添加 {addedTime.format(new Date(p.created))}
      </time>
    );
    return (
      <article
        key={p.id}
        data-reading={p.status}
        data-score={p.score || 0}
        {...drop.events(p)}
        className={
          (selectedRow ? "selected " : "") +
          (drop.target === p.id ? "pdfTarget" : "")
        }
      >
        {drop.target === p.id && (
          <div className="pdfDropHint">
            <FileUp />
            {p.saved ? "松开后确认替换 PDF" : "松开后确认上传 PDF"} ·{" "}
            {(p.zh || p.title).slice(0, 42)}
          </div>
        )}
        <div className="gridrow">
          <input
            type="checkbox"
            aria-label={"选择 " + p.title}
            checked={selectedRow}
            onChange={() =>
              select(
                selectedRow
                  ? selected.filter((i) => i !== p.id)
                  : [...selected, p.id],
              )
            }
          />
          <div className="papername">
            <button
              className="pinPaper"
              title={p.pinned_at ? "取消置顶" : "置顶"}
              aria-pressed={!!p.pinned_at}
              onClick={() => action("pin", !p.pinned_at, [p.id])}
            >
              <Pin fill={p.pinned_at ? "currentColor" : "none"} />
              {p.pinned_at && "置顶"}
            </button>
            <ReadingStatus
              value={p.status}
              change={(value) => action("status", value, [p.id])}
            />
            <a
              href={link}
              target="_blank"
              rel="noreferrer"
              title={
                link
                  ? p.pdf
                    ? "打开原始 PDF"
                    : "打开论文主页"
                  : "未设置来源链接"
              }
            >
              {p.zh || p.title}
              {link && <ArrowUpRight />}
              {p.zh && <span>{p.title}</span>}
            </a>
            <p title={p.authors}>{p.authors}</p>
            {added}
            <div className="chips">
              {p.folders.map((id) => (
                <button
                  className="folderChip"
                  key={id}
                  onClick={() => go("#" + id)}
                  title={"查看分类 · " + folderPath(id)}
                >
                  <Folder />
                  {folderPath(id)}
                </button>
              ))}
              {!p.folders.length && !inbox && (
                <button
                  className="unfiled"
                  title="选择分类"
                  onClick={() => edit({ kind: "assign", id: p.id })}
                >
                  <FolderPlus />
                  未分类
                </button>
              )}
              <VenueMetrics paper={p} />
              {p.ranks
                ?.filter((r) => r !== "ccf")
                .map((r) => (
                  <span key={r}>{ranks[r]}</span>
                ))}
              {inbox &&
                p.matches.map((m) => (
                  <span key={m.feed + m.rating} title={m.reason}>
                    {m.feed} · {m.rating}
                  </span>
                ))}
            </div>
          </div>
          <div className="overview">
            {p.summary || (
              <span className="muted">
                {p.abstract ? "尚未生成速览" : "暂无摘要"}
              </span>
            )}
            <button
              className="link"
              onClick={() => {
                expand(opened === p.id ? 0 : p.id);
                showOriginal(!p.translation);
              }}
            >
              {opened === p.id
                ? "收起摘要"
                : p.translation
                  ? "中文摘要"
                  : "展开摘要"}
              <ChevronDown className={opened === p.id ? "up" : ""} />
            </button>
          </div>
          <div className="source">
            <span>{p.source || "—"}</span>
            <VenueMetrics paper={p} />
            {p.date && (
              <p>
                {p.source === "arXiv" ? "提交" : p.published ? "发表" : "原文"}{" "}
                {p.date}
              </p>
            )}
            {added}
          </div>
          <div className="commands">
            <div className="row">
              {p.saved ? (
                <a
                  className="pdf"
                  title="阅读已保存的 PDF"
                  target="_blank"
                  rel="noreferrer"
                  href={"/pdf/" + p.id}
                >
                  <FileText />
                  PDF
                </a>
              ) : p.pdf ? (
                <button
                  className="icon"
                  disabled={downloading}
                  title={
                    job?.state === "paused"
                      ? "下载已暂停，前往下载管理"
                      : job?.state === "failed"
                        ? "重试下载"
                        : "下载 PDF"
                  }
                  onClick={() =>
                    job?.state === "paused"
                      ? go("下载管理")
                      : action("download", null, [p.id])
                  }
                >
                  {downloading ? (
                    <LoaderCircle className="spin" />
                  ) : job?.state === "failed" ? (
                    <RotateCw />
                  ) : (
                    <Download />
                  )}
                </button>
              ) : null}
              <button
                className="icon"
                title={p.saved ? "上传并替换 PDF" : "上传 PDF"}
                aria-label={p.saved ? "上传并替换 PDF" : "上传 PDF"}
                onClick={() => edit({ kind: "upload", id: p.id })}
              >
                <FileUp />
              </button>
              <button
                className={"icon " + (p.star ? "starred" : "")}
                title={p.star ? "取消收藏" : "收藏"}
                aria-label="收藏"
                aria-pressed={p.star}
                onClick={() => action("star", !p.star, [p.id])}
              >
                <Bookmark fill={p.star ? "currentColor" : "none"} />
              </button>
              <button
                className="icon"
                aria-label="更多操作"
                onClick={() => edit({ kind: "more", id: p.id })}
              >
                <MoreHorizontal />
              </button>
            </div>
            <Rating
              value={p.score || 0}
              change={(value) => action("score", value, [p.id])}
            />
            {inbox && (
              <div className="inboxActions">
                <button
                  className="link"
                  onClick={() => edit({ kind: "assign", id: p.id })}
                >
                  <FolderPlus />
                  归类入库
                </button>
                <button
                  className="icon quickTrash"
                  title="移入回收站"
                  aria-label="移入回收站"
                  onClick={() => action("delete", null, [p.id])}
                >
                  <Trash2 />
                </button>
              </div>
            )}
          </div>
        </div>
        {opened === p.id && (
          <div className="abstract">
            <div className="row">
              <button
                className={!original ? "active" : ""}
                onClick={() => showOriginal(false)}
              >
                中文摘要
              </button>
              <button
                className={original ? "active" : ""}
                onClick={() => showOriginal(true)}
              >
                原文摘要
              </button>
              {p.abstract && (
                <button
                  className="link"
                  onClick={() => action("translation", null, [p.id])}
                >
                  {p.translation ? "重新翻译" : "翻译摘要"}
                </button>
              )}
            </div>
            <p>
              {(original ? p.abstract : p.translation) ||
                (original
                  ? "暂无原文摘要，可在编辑文献中补充。"
                  : "尚无中文译文。")}
            </p>
            {p.matches.map(
              (m) =>
                m.reason && (
                  <p key={m.feed}>
                    <b>
                      {m.feed} · {m.rating}
                    </b>
                    　{m.reason}
                  </p>
                ),
            )}
            {p.saved ? (
              <MethodFigure
                key={p.file_version}
                paper={p}
                job={
                  s.jobs.find(
                    (j) => j.kind === "caption" && j.paper_id === p.id,
                  )?.state
                }
                configured={s.bindings.some((b) => b.task === "translation")}
                refresh={refresh}
                run={run}
                go={go}
              />
            ) : p.pdf ? (
              <div className="figureLink">
                {downloading ? (
                  "PDF 下载中，完成后自动查找方法图…"
                ) : job?.state === "paused" ? (
                  <button className="link" onClick={() => go("下载管理")}>
                    下载已暂停，前往下载管理
                  </button>
                ) : (
                  <button
                    className="link"
                    onClick={() => action("download", null, [p.id])}
                  >
                    <Download />
                    {job?.state === "failed"
                      ? "重试下载 PDF"
                      : "下载 PDF 并查找方法图"}
                  </button>
                )}
              </div>
            ) : (
              <div className="figureLink">
                <button
                  className="link"
                  onClick={() => edit({ kind: "upload", id: p.id })}
                >
                  上传 PDF 后查找方法图
                </button>
              </div>
            )}
            {p.notes && (
              <p>
                <b>我的笔记</b>　{p.notes}
              </p>
            )}
          </div>
        )}
      </article>
    );
  }
  return (
    <div className={"shell " + (sidebar ? "" : "hide")}>
      {sidebar && (
        <>
          <div className="shade" onClick={() => toggle(false)} />
          <aside>
            <Brand />
            <nav>
              {library.map((v, i) => {
                const Icon = navIcons[i];
                return (
                  <button
                    key={v}
                    className={page === v ? "active" : ""}
                    onClick={() => go(v)}
                  >
                    <Icon />
                    {v}
                    <small>
                      {v === "回收站"
                        ? s.trash.length
                        : s.papers.filter((p) => inView(p, v)).length}
                    </small>
                  </button>
                );
              })}
              <div className="sectionlabel">
                我的分类
                <button
                  title="添加分类"
                  aria-label="添加分类"
                  className="icon tiny"
                  onClick={() => edit({ kind: "folder", parent: folder?.id })}
                >
                  <Plus />
                </button>
              </div>
              {tree()}
              {!s.folders.length && (
                <button
                  className="muted"
                  onClick={() => edit({ kind: "folder" })}
                >
                  <FolderPlus />
                  新建分类
                </button>
              )}
              <div className="sectionlabel">发现与管理</div>
              {extras.slice(0, -1).map((v, i) => {
                const Icon = icons[i];
                const count =
                  i === 2
                    ? s.download_busy
                    : i === 3
                      ? s.busy - (s.download_busy || 0)
                      : 0;
                return (
                  <button
                    key={v}
                    className={page === v ? "active" : ""}
                    onClick={() => go(v)}
                  >
                    <Icon />
                    {v}
                    {count > 0 && <small>{count}</small>}
                  </button>
                );
              })}
            </nav>
            <button className="account" onClick={() => go("个人设置")}>
              <span>{s.user.slice(0, 1).toUpperCase()}</span>
              <strong>{s.user}</strong>
              <Settings2 />
            </button>
          </aside>
        </>
      )}
      <main className="workspace">
        <header className="top">
          <button
            className="icon"
            aria-label="切换侧栏"
            onClick={() => toggle(!sidebar)}
          >
            <PanelLeft />
          </button>
          <span>{tool ? "工作台" : "文献库"}</span>
          <ChevronRight />
          <b>{title}</b>
          <button
            className="icon theme"
            title="切换主题"
            onClick={() => theme(!dark)}
          >
            {dark ? <Sun /> : <Moon />}
          </button>
        </header>
        <div
          className={"content " + (sourceVisible ? "" : "noSource")}
          style={
            {
              "--title-width": width + "fr",
              "--brief-width": 100 - width + "fr",
            } as React.CSSProperties
          }
        >
          <div className="heading">
            <h1>{title}</h1>
            {trash && <span>{s.trash.length} 篇</span>}
            {!tool && !trash && (
              <>
                <span>{filtered.length} 篇</span>
                {hasFilters && (
                  <button className="link resetFilters" onClick={clearFilters}>
                    清除筛选
                  </button>
                )}
                <button
                  className="primary"
                  onClick={() => edit({ kind: "paper" })}
                >
                  <Plus />
                  添加文献
                </button>
              </>
            )}
          </div>
          {trash ? (
            <Trash papers={s.trash} run={run} folderPath={folderPath} />
          ) : tool ? (
            <Tools key={page} {...{ state: s, page, run, edit, toast, go }} />
          ) : (
            <>
              <div className="toolbar">
                <label className="search">
                  <Search />
                  <input
                    type="search"
                    placeholder="搜索标题、作者、DOI 或笔记"
                    value={search}
                    onChange={(e) => {
                      query(e.target.value);
                      jump(0);
                      select([]);
                    }}
                  />
                </label>
                {inbox && (
                  <FilterSelect
                    label="订阅相关性"
                    value={relevance}
                    onChange={(v) => changeFilter(setRelevance, v)}
                    options={[
                      ["", "隐藏低相关"],
                      ["全部", "全部相关性"],
                      ["高度相关", "高度相关"],
                      ["相关", "相关"],
                      ["待确认", "待确认"],
                      ["低相关", "低相关"],
                    ]}
                  />
                )}
                {page !== library[3] && (
                  <FilterSelect
                    label="按阅读状态筛选"
                    value={status}
                    onChange={(v) => changeFilter(filter, v)}
                    options={[
                      ["", "全部状态"],
                      ...statuses.map((st): [string, string] => [
                        st,
                        statusLabel(st),
                      ]),
                    ]}
                  />
                )}
                {!inbox && (
                  <FilterSelect
                    label="按分类筛选"
                    value={category}
                    onChange={(v) => changeFilter(setCategory, v)}
                    options={[
                      ["", "全部分类"],
                      ["none", "未分类"],
                      ["filed", "已分类"],
                      ...categories.map((f): [string, string] => [
                        String(f.id),
                        f.path,
                      ]),
                    ]}
                  />
                )}
                <FilterSelect
                  label="按星级筛选"
                  value={score}
                  onChange={(v) => changeFilter(setScore, v)}
                  options={[
                    ["", "全部星级"],
                    ["5", "仅 5 星"],
                    ["4", "4 星及以上"],
                    ["3", "3 星及以上"],
                    ["2", "2 星及以上"],
                    ["1", "已评分"],
                    ["none", "未评分"],
                  ]}
                />
                <FilterSelect
                  label="发表与分级"
                  value={rank}
                  onChange={(v) => changeFilter(setRank, v)}
                  options={[
                    ["", "全部级别"],
                    ["published", "仅已发表"],
                    ...Object.entries(ranks),
                  ]}
                />
                <FilterSelect
                  label="排序"
                  value={order}
                  defaultValue="添加时间"
                  onChange={(v) => changeFilter(sort, v)}
                  options={[
                    ["添加时间", "添加时间"],
                    ["发表时间 ↓", "发表时间 · 最新优先"],
                    ["发表时间 ↑", "发表时间 · 最早优先"],
                    ["最近阅读", "最近阅读"],
                    ["星级从高到低", "星级从高到低"],
                    ["星级从低到高", "星级从低到高"],
                  ]}
                />
                <button
                  className="columnsButton"
                  title="表格设置"
                  aria-label="表格设置"
                  onClick={() => edit({ kind: "columns" })}
                >
                  <Columns3 />
                </button>
              </div>
              {selected.length > 0 && (
                <div className="batch row">
                  <span>已选 {selected.length} 篇</span>
                  <button onClick={() => edit({ kind: "assign" })}>
                    <FolderPlus />
                    归类
                  </button>
                  {inbox && (
                    <button onClick={() => action("inbox", false)}>
                      收入文献库
                    </button>
                  )}
                  <button onClick={() => action("download")}>下载 PDF</button>
                  <select
                    value=""
                    aria-label="批量操作"
                    onChange={(e) => {
                      const op = e.target.value;
                      if (statuses.includes(op)) action("status", op);
                      else action(op);
                    }}
                  >
                    <option value="" disabled>
                      更多操作
                    </option>
                    {statuses.map((st) => (
                      <option value={st} key={st}>
                        {statusLabel(st)}
                      </option>
                    ))}
                    <option value="translate_all">一键全翻</option>
                    {Object.keys(tasks)
                      .slice(0, 3)
                      .map((t) => (
                        <option value={t} key={t}>
                          {tasks[t]}
                        </option>
                      ))}
                  </select>
                  <button
                    className="icon danger"
                    title="移入回收站"
                    onClick={() => action("delete")}
                  >
                    <Trash2 />
                  </button>
                  <button className="link" onClick={() => select([])}>
                    取消
                  </button>
                </div>
              )}
              <div className="gridrow columns">
                <input
                  aria-label="全选本页"
                  type="checkbox"
                  disabled={!shown.length}
                  checked={
                    !!shown.length &&
                    shown.every((p) => selected.includes(p.id))
                  }
                  onChange={(e) =>
                    select(e.target.checked ? shown.map((p) => p.id) : [])
                  }
                />
                <span>论文标题</span>
                <span>中文速览</span>
                <span>来源 / 日期</span>
                <span>阅读与操作</span>
              </div>
              {shown.map(row)}
              {!shown.length && (
                <div className="empty">
                  <div>
                    <BookMarked />
                  </div>
                  <h3>
                    {hasFilters
                      ? "未找到匹配的文献"
                      : inbox
                        ? "暂时没有新论文"
                        : page === library[0]
                          ? "添加第一篇文献"
                          : "这里还没有文献"}
                  </h3>
                  {hasFilters ? (
                    <button onClick={clearFilters}>清除筛选条件</button>
                  ) : page === library[0] ? (
                    <>
                      <p>通过 DOI、arXiv 链接或本地 PDF 建立你的文献库。</p>
                      <div className="row">
                        <button onClick={() => go("文献检索")}>
                          <Search />
                          检索论文
                        </button>
                        <button onClick={addExample} disabled={pending}>
                          {pending ? "正在获取…" : "导入一篇示例论文"}
                        </button>
                      </div>
                    </>
                  ) : inbox ? (
                    <button onClick={() => go("订阅管理")}>管理订阅</button>
                  ) : (
                    <button onClick={() => go(library[0])}>查看全部文献</button>
                  )}
                </div>
              )}
              {filtered.length > 25 && (
                <div className="row pager">
                  <button
                    className="icon"
                    disabled={!start}
                    onClick={() => {
                      jump(start - 25);
                      select([]);
                    }}
                  >
                    <ChevronLeft />
                  </button>
                  {start + 1}–{start + shown.length} / {filtered.length}
                  <button
                    className="icon"
                    disabled={start + 25 >= filtered.length}
                    onClick={() => {
                      jump(start + 25);
                      select([]);
                    }}
                  >
                    <ChevronRight />
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </main>
      {dialog &&
        (dialog.kind === "columns" ? (
          <Modal title="表格设置" close={() => edit(null)}>
            <div className="menu">
              <label>
                标题与速览宽度　{width} / {100 - width}
                <input
                  type="range"
                  min={35}
                  max={70}
                  value={width}
                  onChange={(e) => setWidth(Number(e.target.value))}
                />
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={sourceVisible}
                  onChange={(e) => setSourceVisible(e.target.checked)}
                />
                显示来源与日期（宽屏）
              </label>
              <button
                className="link"
                onClick={() => {
                  setWidth(55);
                  setSourceVisible(true);
                }}
              >
                恢复默认
              </button>
            </div>
          </Modal>
        ) : dialog.kind === "more" && current ? (
          <Modal title="文献操作" close={() => edit(null)}>
            <div className="menu">
              <b>{current.zh || current.title}</b>
              <button
                onClick={() =>
                  edit({ kind: "paper", id: current.id, paper: current })
                }
              >
                编辑文献与笔记
              </button>
              <button onClick={() => edit({ kind: "assign", id: current.id })}>
                管理分类
              </button>
              <button onClick={() => edit({ kind: "upload", id: current.id })}>
                {current.saved ? "替换 PDF" : "上传 PDF"}
              </button>
              <button
                className="translateAll"
                onClick={() => action("translate_all", null, [current.id])}
              >
                一键全翻 <small>按模型配置补齐缺失内容</small>
              </button>
              {Object.keys(tasks)
                .slice(0, 3)
                .map((t) => (
                  <button key={t} onClick={() => action(t, null, [current.id])}>
                    {tasks[t]}
                  </button>
                ))}
              <button
                className="danger"
                onClick={() => action("delete", null, [current.id])}
              >
                移入回收站
              </button>
            </div>
          </Modal>
        ) : dialog.kind === "assign" ? (
          <Modal
            title={inbox ? "归类入库" : "管理分类"}
            close={() => edit(null)}
          >
            <div className="menu">
              {inbox && (
                <button
                  onClick={() =>
                    action("inbox", false, current ? [current.id] : selected)
                  }
                >
                  <Plus />
                  仅收入文献库<span>暂不分类</span>
                </button>
              )}
              {s.folders.map((f) => {
                const ids = current ? [current.id] : selected;
                const included = ids.every((id) =>
                  s.papers.find((p) => p.id === id)?.folders.includes(f.id),
                );
                return (
                  <button
                    key={f.id}
                    onClick={() =>
                      action(included ? "remove" : "add", f.id, ids)
                    }
                  >
                    {included ? <Check /> : <Folder />}
                    {folderPath(f.id)}
                    <span>
                      {included ? "移出" : inbox ? "归类入库" : "加入"}
                    </span>
                  </button>
                );
              })}
              <button
                className="link"
                onClick={() =>
                  edit({
                    kind: "folder",
                    fileIds: inbox
                      ? current
                        ? [current.id]
                        : selected
                      : undefined,
                  })
                }
              >
                <Plus />
                {inbox ? "新建分类并入库" : "新建分类"}
              </button>
            </div>
          </Modal>
        ) : (
          <Editor
            {...{ state: s, dialog, run, toast, refresh }}
            close={() => {
              if (dialog.fileIds) select([]);
              edit(null);
            }}
          />
        ))}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);

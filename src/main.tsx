import { useState, useEffect, useRef, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
  Library,
  Inbox,
  Star,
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
import { Tools } from "./tools";
import { VenueMetrics } from "./VenueMetrics";
import "./style.css";

const library = [
  "全部文献",
  "订阅收件箱",
  "我的收藏",
  "待读文献",
  "最近阅读",
  "已下载",
];
const navIcons = [Library, Inbox, Star, Bookmark, Clock, FileText];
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
    [message, setMessage] = useState(""),
    [failure, fail] = useState(false);
  const timer = useRef(0),
    seq = useRef(0);
  function toast(value: string) {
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
      if (action === "bulk" && result.queued !== undefined) {
        const notes = [
          result.queued && `已加入 ${result.queued} 项任务`,
          result.active && `${result.active} 项已在队列中`,
          result.filled && `${result.filled} 项已有内容`,
          result.missing_abstract &&
            `${result.missing_abstract} 项缺少原文摘要，已跳过`,
        ];
        toast(notes.filter(Boolean).join("，"));
      } else if (msg) toast(msg);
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
  const [search, query] = useState(""),
    [rank, setRank] = useState(""),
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
    tool = extras.includes(page),
    folder = s.folders.find((f) => "#" + f.id === page);
  const title = folder?.name || page;
  function go(name: string) {
    setPage(name);
    query("");
    setRank("");
    filter("");
    select([]);
    jump(0);
    expand(0);
    edit(null);
    sort(name === library[4] ? "最近阅读" : "添加时间");
    if (innerWidth <= 850) toggle(false);
  }
  useEffect(() => {
    if (page.startsWith("#") && !folder) go(library[0]);
  }, [folder, page]);
  function tree(parent: number | null = null, depth = 0): ReactNode {
    return s.folders
      .filter((f) => f.parent_id === parent)
      .map((f) => {
        const child = s.folders.some((x) => x.parent_id === f.id),
          closed = collapsed.includes(f.id);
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
                title={f.name}
                onClick={() => go("#" + f.id)}
              >
                <Folder />
                <span>{f.name}</span>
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
      (!status
        ? inbox
          ? !low(p)
          : true
        : inbox
          ? status === "全部" || p.matches.some((m) => m.rating === status)
          : p.status === status) &&
      [p.title, p.zh, p.authors, p.doi, p.source, p.summary, p.notes]
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  if (order === "发表日期")
    filtered.sort((a, b) => b.date.localeCompare(a.date));
  if (order === "最近阅读")
    filtered.sort((a, b) => (b.opened || "").localeCompare(a.opened || ""));
  const start = Math.min(
    offset,
    Math.max(0, Math.floor((filtered.length - 1) / 25) * 25),
  );
  const shown = filtered.slice(start, start + 25);
  const current = dialog?.id
    ? s.papers.find((x) => x.id === dialog.id)
    : undefined;
  async function action(op: string, value?: unknown, ids = selected) {
    if (op === "delete" && !confirm("确定删除选中的文献及已保存的 PDF？"))
      return;
    const ok = await run(
      "bulk",
      { op, value, ids },
      op in tasks || op === "download" ? "任务已加入队列" : undefined,
    );
    if (ok) {
      select([]);
      edit(null);
    }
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
    return (
      <article key={p.id} className={selectedRow ? "selected" : ""}>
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
            <div className="chips">
              <VenueMetrics paper={p} />
              {p.ranks
                ?.filter((r) => r !== "ccf")
                .map((r) => (
                  <span key={r}>{ranks[r]}</span>
                ))}
              {p.folders.map((id) => (
                <button key={id} onClick={() => go("#" + id)}>
                  {s.folders.find((f) => f.id === id)?.name}
                </button>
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
            <p>{p.date}</p>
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
                  title={job?.state === "failed" ? "重试下载" : "下载 PDF"}
                  onClick={() => action("download", null, [p.id])}
                >
                  {downloading ? (
                    <LoaderCircle className="spin" />
                  ) : job?.state === "failed" ? (
                    <RotateCw />
                  ) : (
                    <Download />
                  )}
                </button>
              ) : (
                <button
                  className="icon"
                  title="上传 PDF"
                  onClick={() => edit({ kind: "upload", id: p.id })}
                >
                  <FileUp />
                </button>
              )}
              <button
                className={"icon " + (p.star ? "starred" : "")}
                title="收藏"
                onClick={() => action("star", !p.star, [p.id])}
              >
                <Star fill={p.star ? "currentColor" : "none"} />
              </button>
              <button
                className="icon"
                aria-label="更多操作"
                onClick={() => edit({ kind: "more", id: p.id })}
              >
                <MoreHorizontal />
              </button>
            </div>
            {inbox ? (
              <button
                className="link"
                onClick={() => action("inbox", false, [p.id])}
              >
                <Plus />
                收入文献库
              </button>
            ) : (
              <select
                aria-label="阅读状态"
                value={p.status}
                onChange={(e) => action("status", e.target.value, [p.id])}
              >
                {statuses.map((st) => (
                  <option key={st}>{st}</option>
                ))}
              </select>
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
                    <small>{s.papers.filter((p) => inView(p, v)).length}</small>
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
                return (
                  <button
                    key={v}
                    className={page === v ? "active" : ""}
                    onClick={() => go(v)}
                  >
                    <Icon />
                    {v}
                    {i === 3 && !!s.busy && <small>{s.busy}</small>}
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
            {!tool && (
              <>
                <span>{filtered.length} 篇</span>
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
          {tool ? (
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
                <select
                  aria-label="筛选"
                  value={status}
                  onChange={(e) => {
                    filter(e.target.value);
                    jump(0);
                    select([]);
                  }}
                >
                  <option value="">{inbox ? "隐藏低相关" : "全部状态"}</option>
                  {(inbox
                    ? ["全部", "高度相关", "相关", "待确认", "低相关"]
                    : statuses
                  ).map((st) => (
                    <option key={st}>{st}</option>
                  ))}
                </select>
                <select
                  aria-label="发表与分级"
                  value={rank}
                  onChange={(e) => {
                    setRank(e.target.value);
                    select([]);
                    jump(0);
                  }}
                >
                  <option value="">全部级别</option>
                  <option value="published">仅已发表</option>
                  {Object.entries(ranks).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="排序"
                  value={order}
                  onChange={(e) => {
                    sort(e.target.value);
                    jump(0);
                    select([]);
                  }}
                >
                  {["添加时间", "发表日期", "最近阅读"].map((st) => (
                    <option key={st}>{st}</option>
                  ))}
                </select>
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
                      <option key={st}>{st}</option>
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
                    title="删除"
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
                    {search || status
                      ? "未找到匹配的文献"
                      : inbox
                        ? "暂时没有新论文"
                        : page === library[0]
                          ? "添加第一篇文献"
                          : "这里还没有文献"}
                  </h3>
                  {page === library[0] && !search && !status ? (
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
                删除文献
              </button>
            </div>
          </Modal>
        ) : dialog.kind === "assign" ? (
          <Modal title="管理分类" close={() => edit(null)}>
            <div className="menu">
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
                    {f.name}
                    <span>{included ? "移出" : "加入"}</span>
                  </button>
                );
              })}
              <button className="link" onClick={() => edit({ kind: "folder" })}>
                <Plus />
                新建分类
              </button>
            </div>
          </Modal>
        ) : (
          <Editor
            {...{ state: s, dialog, run, toast, refresh }}
            close={() => edit(null)}
          />
        ))}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);

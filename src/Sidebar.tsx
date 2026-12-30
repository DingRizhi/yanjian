import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  BookOpen,
  Bookmark,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  EllipsisVertical,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Inbox,
  Layers,
  Library,
  Plus,
  Rss,
  ScanSearch,
  Settings2,
  SlidersHorizontal,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { Brand } from "./forms";
import type { Dialog, Paper, State } from "./core";

const tools = {
  文献检索: ScanSearch,
  订阅管理: Rss,
  下载管理: Download,
  后台任务: Layers,
  模型管理: SlidersHorizontal,
};
export function isTool(page: string) {
  return page === "个人设置" || Object.hasOwn(tools, page);
}

export function inView(p: Paper, page: string) {
  if (page === "订阅收件箱") return p.inbox;
  if (p.inbox) return false;
  switch (page) {
    case "全部文献":
      return true;
    case "未分类":
      return p.folders.length === 0;
    case "我的收藏":
      return p.star;
    case "未读文献":
      return p.status === "待读";
    case "最近阅读":
      return !!p.opened;
    case "已下载":
      return p.saved;
    default:
      return page.startsWith("#") && p.folders.includes(Number(page.slice(1)));
  }
}

const reading = {
  我的收藏: Bookmark,
  未读文献: BookOpen,
  最近阅读: Clock,
  已下载: FileText,
};

function loadClosed(key: string): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (Array.isArray(saved) && saved.every((x) => typeof x === "string"))
      return saved;
  } catch {
    /* Fall back to the initial layout for invalid preferences. */
  }
  return ["发现与管理"];
}

export function Sidebar({
  state: s,
  page,
  go,
  edit,
}: {
  state: State;
  page: string;
  go: (name: string) => void;
  edit: (dialog: Dialog) => void;
}) {
  const key = "yanjian.sidebar." + s.user;
  const [closed, setClosed] = useState(() => loadClosed(key));
  useEffect(() => {
    localStorage.setItem(key, JSON.stringify(closed));
  }, [key, closed]);
  function toggle(name: string) {
    setClosed((prev) =>
      prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name],
    );
  }

  const counts = useMemo(() => {
    const result = new Map<string, number>();
    for (const name of [
      "全部文献",
      "订阅收件箱",
      "未分类",
      ...Object.keys(reading),
    ]) {
      result.set(name, s.papers.filter((p) => inView(p, name)).length);
    }
    for (const p of s.papers) {
      if (p.inbox) {
        for (const m of p.matches) {
          const name = "feed:" + m.feed_id;
          result.set(name, (result.get(name) ?? 0) + 1);
        }
        if (!p.matches.length)
          result.set("feed:0", (result.get("feed:0") ?? 0) + 1);
        continue;
      }
      for (const id of p.folders) {
        const name = "#" + id;
        result.set(name, (result.get(name) ?? 0) + 1);
      }
    }
    return result;
  }, [s.papers]);

  const children = useMemo(() => {
    const groups = new Map<number | null, State["folders"]>();
    for (const f of s.folders) {
      if (!groups.has(f.parent_id)) groups.set(f.parent_id, []);
      groups.get(f.parent_id)!.push(f);
    }
    return groups;
  }, [s.folders]);

  function entry(
    name: string,
    Icon: LucideIcon,
    count = counts.get(name),
    tone = "",
  ) {
    return (
      <button
        key={name}
        className={
          "navItem " + (page === name ? "active " : "") + (count ? tone : "")
        }
        aria-current={page === name ? "page" : undefined}
        onClick={() => go(name)}
      >
        <Icon />
        {name}
        {count !== undefined && <small>{count}</small>}
      </button>
    );
  }

  function tree(parent: number | null = null, depth = 0): ReactNode {
    return children.get(parent)?.map((f) => {
      const name = "#" + f.id,
        count = counts.get(name) ?? 0;
      const open = !closed.includes(name),
        child = children.has(f.id);
      return (
        <div key={f.id}>
          <div
            className={"tree " + (page === name ? "active" : "")}
            style={{ paddingLeft: Math.min(depth * 16, 48) }}
          >
            {child && (
              <button
                className="icon tiny branch"
                aria-expanded={open}
                aria-label={"子分类 " + f.name}
                onClick={() => toggle(name)}
              >
                {open ? <ChevronDown /> : <ChevronRight />}
              </button>
            )}
            <button
              className="folder"
              title={f.name + " · " + count + " 篇"}
              aria-current={page === name ? "page" : undefined}
              aria-label={f.name + "，" + count + " 篇"}
              onClick={() => go(name)}
            >
              <Folder />
              <span>{f.name}</span>
              <small>{count}</small>
            </button>
            <button
              className="icon tiny"
              aria-label={"编辑分类 " + f.name}
              title="编辑分类"
              onClick={() => edit({ kind: "folder", id: f.id })}
            >
              <EllipsisVertical />
            </button>
          </div>
          {child && open && tree(f.id, depth + 1)}
        </div>
      );
    });
  }

  function heading(name: string, summary?: ReactNode) {
    const open = !closed.includes(name);
    return (
      <div className="sectionlabel">
        <button
          className="navToggle"
          aria-expanded={open}
          aria-label={name}
          onClick={() => toggle(name)}
        >
          {open ? <ChevronDown /> : <ChevronRight />}
          {name}
          {!open && summary}
        </button>
        {name === "我的分类" && (
          <button
            className="icon tiny"
            title="添加分类"
            aria-label="添加分类"
            onClick={() => {
              if (!open) toggle(name);
              edit({
                kind: "folder",
                parent: page.startsWith("#")
                  ? Number(page.slice(1))
                  : undefined,
              });
            }}
          >
            <Plus />
          </button>
        )}
      </div>
    );
  }

  const downloads = s.download_busy || 0;
  const feeds = s.feeds.map(({ id, name, query }) => ({ id, name, query }));
  if (counts.has("feed:0"))
    feeds.push({ id: 0, name: "无来源订阅", query: "" });
  const showFeeds = !closed.includes("订阅收件箱");
  const busy: Record<string, number | undefined> = {
    下载管理: downloads,
    后台任务: s.busy - downloads,
  };
  return (
    <aside>
      <Brand />
      <nav aria-label="主导航">
        <div className="libraryGroup">
          {heading(
            "文献库",
            <span className="navSummary">
              {!!counts.get("订阅收件箱") && (
                <small className="inboxTone" title="订阅收件箱">
                  <Inbox />
                  {counts.get("订阅收件箱")}
                </small>
              )}
              {!!counts.get("未分类") && (
                <small className="unfiledTone" title="未分类">
                  <FolderOpen />
                  {counts.get("未分类")}
                </small>
              )}
            </span>,
          )}
          {entry("全部文献", Library)}
          {!closed.includes("文献库") && (
            <>
              <div className="inboxNav">
                {entry(
                  "订阅收件箱",
                  Inbox,
                  counts.get("订阅收件箱"),
                  "inboxTone",
                )}
                {!!feeds.length && (
                  <button
                    className="icon"
                    aria-label="按订阅分组"
                    aria-expanded={showFeeds}
                    onClick={() => toggle("订阅收件箱")}
                  >
                    {showFeeds ? <ChevronDown /> : <ChevronRight />}
                  </button>
                )}
              </div>
              {showFeeds && !!feeds.length && (
                <div className="feedGroups">
                  {feeds.map((f) => {
                    const route = "feed:" + f.id;
                    return (
                      <button
                        key={route}
                        title={[f.name, f.query].filter(Boolean).join(" · ")}
                        className={page === route ? "active" : ""}
                        aria-current={page === route ? "page" : undefined}
                        onClick={() => go(route)}
                      >
                        <Rss />
                        <span>{f.name}</span>
                        <small>{counts.get(route) ?? 0}</small>
                      </button>
                    );
                  })}
                </div>
              )}
              {entry("未分类", FolderOpen, counts.get("未分类"), "unfiledTone")}
            </>
          )}
        </div>
        <div className="navScroll">
          {heading("我的分类")}
          {!closed.includes("我的分类") &&
            (tree() ?? (
              <button
                className="navItem muted"
                onClick={() => edit({ kind: "folder" })}
              >
                <FolderPlus />
                新建分类
              </button>
            ))}
          {heading("阅读视图")}
          {!closed.includes("阅读视图") &&
            Object.entries(reading).map(([name, Icon]) => entry(name, Icon))}
          {heading(
            "发现与管理",
            s.busy > 0 && <small title="进行中的任务">{s.busy}</small>,
          )}
          {!closed.includes("发现与管理") &&
            Object.entries(tools).map(([name, Icon]) => {
              const count = busy[name];
              return entry(name, Icon, count || undefined);
            })}
        </div>
        <div className="navBottom">
          {entry("回收站", Trash2, s.trash.length)}
          <button
            className={"account " + (page === "个人设置" ? "active" : "")}
            aria-current={page === "个人设置" ? "page" : undefined}
            title={s.user + " · 个人设置"}
            onClick={() => go("个人设置")}
          >
            <span>{s.user.slice(0, 1).toUpperCase()}</span>
            <strong>{s.user}</strong>个人设置
            <Settings2 />
          </button>
        </div>
      </nav>
    </aside>
  );
}

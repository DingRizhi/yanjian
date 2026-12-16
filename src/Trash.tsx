import { useState } from "react";
import { Search, Trash2, Undo2, ChevronLeft, ChevronRight } from "lucide-react";
import { type Run, type State } from "./core";
import "./trash.css";

export function Trash({
  papers,
  run,
  folderPath,
}: {
  papers: State["trash"];
  run: Run;
  folderPath: (id: number) => string;
}) {
  const [search, setSearch] = useState("");
  const [selected, select] = useState<number[]>([]);
  const [offset, jump] = useState(0);
  const [pending, wait] = useState(false);
  const matches = papers.filter((p) =>
    [p.title, p.zh, p.doi]
      .join(" ")
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const size = 25;
  const start = Math.min(
    offset,
    Math.max(0, Math.floor((matches.length - 1) / size) * size),
  );
  const shown = matches.slice(start, start + size);
  const ids = shown.map((p) => p.id);
  const chosen = ids.filter((id) => selected.includes(id));
  function page(next: number) {
    jump(next);
    select([]);
  }
  async function apply(op: "restore" | "purge", targets: number[]) {
    const purge = op === "purge";
    if (pending || !targets.length) return;
    if (
      purge &&
      !confirm(
        "彻底删除这 " +
          targets.length +
          " 篇文献及其笔记和 PDF？此操作无法撤销。订阅仍会跳过这些论文。",
      )
    )
      return;
    wait(true);
    try {
      if (
        await run(
          "bulk",
          { ids: targets, op, confirmed: purge },
          purge ? "已彻底删除，订阅仍会跳过" : "已恢复到原位置",
        )
      )
        select([]);
    } finally {
      wait(false);
    }
  }
  function buttons(targets: number[]) {
    return (
      <div className="row trashActions">
        <button disabled={pending} onClick={() => apply("restore", targets)}>
          <Undo2 />
          恢复
        </button>
        <button
          className="link danger"
          disabled={pending}
          onClick={() => apply("purge", targets)}
        >
          彻底删除
        </button>
      </div>
    );
  }
  return (
    <section className="trashView">
      <p className="muted">
        文献会保留到你手动彻底删除。恢复后回到原位置，保留分类、评分、笔记和
        PDF。
      </p>
      {papers.length > 0 && (
        <div className="toolbar">
          <label className="search">
            <Search />
            <input
              type="search"
              placeholder="搜索标题或 DOI"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                page(0);
              }}
            />
          </label>
          <span className="muted">彻底删除后，订阅仍会跳过同一篇论文。</span>
        </div>
      )}
      {shown.length === 0 ? (
        <div className="empty">
          <div>
            <Trash2 />
          </div>
          <h3>{papers.length ? "未找到匹配的文献" : "回收站是空的"}</h3>
          <p>
            {papers.length
              ? "试试其他标题或 DOI"
              : "从文献库和订阅收件箱移除的论文会出现在这里。"}
          </p>
        </div>
      ) : (
        <>
          <div className="trashBar row">
            <input
              type="checkbox"
              aria-label="全选本页"
              checked={chosen.length === ids.length}
              ref={(el) => {
                if (el)
                  el.indeterminate =
                    chosen.length > 0 && chosen.length < ids.length;
              }}
              onChange={(e) => select(e.target.checked ? ids : [])}
            />
            {chosen.length ? (
              <>
                <b>已选 {chosen.length} 篇</b>
                {buttons(chosen)}
              </>
            ) : (
              <span>按移入时间从新到旧排列</span>
            )}
          </div>
          {shown.map((p) => (
            <div key={p.id} className="trashItem">
              <input
                type="checkbox"
                aria-label={"选择 " + p.title}
                checked={chosen.includes(p.id)}
                onChange={(e) =>
                  select(
                    e.target.checked
                      ? [...chosen, p.id]
                      : chosen.filter((id) => id !== p.id),
                  )
                }
              />
              <div className="trashTitle">
                <b>{p.zh || p.title}</b>
                {p.zh && <p>{p.title}</p>}
                <div className="trashMeta">
                  <span>
                    {p.inbox
                      ? "订阅收件箱"
                      : p.folders.map(folderPath).join("、") || "文献库"}
                  </span>
                  {p.score > 0 && <span>{p.score} 星</span>}
                  {p.saved && <span>含 PDF</span>}
                  <time dateTime={p.trashed_at}>
                    {new Date(p.trashed_at).toLocaleString("zh-CN", {
                      year: "numeric",
                      month: "2-digit",
                      day: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}{" "}
                    移入
                  </time>
                </div>
              </div>
              {buttons([p.id])}
            </div>
          ))}
          {matches.length > size && (
            <div className="row pager">
              <button
                className="icon"
                aria-label="上一页"
                disabled={!start}
                onClick={() => page(start - size)}
              >
                <ChevronLeft />
              </button>
              {start + 1}–{start + shown.length} / {matches.length}
              <button
                className="icon"
                aria-label="下一页"
                disabled={start + size >= matches.length}
                onClick={() => page(start + size)}
              >
                <ChevronRight />
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

import { useEffect, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  RotateCw,
  Trash2,
  List,
  Clock,
  LoaderCircle,
  CheckCircle2,
  AlertCircle,
  PauseCircle,
} from "lucide-react";
import {
  api,
  errorText,
  format,
  tasks,
  type Job,
  type Run,
  type State,
} from "./core";
import "./jobs.css";

const labels = {
  all: "全部",
  running: "进行中",
  queued: "排队中",
  paused: "已暂停",
  failed: "失败",
  done: "已完成",
};
const icons = {
  all: List,
  running: LoaderCircle,
  queued: Clock,
  paused: PauseCircle,
  failed: AlertCircle,
  done: CheckCircle2,
};
type Filter = keyof typeof labels;
type Item = Job & { state: Exclude<Filter, "all"> };
type Result = {
  counts: Record<Filter, number>;
  rows: Item[];
  paused: boolean;
  page: number;
  size: number;
};
type Props = { scope: "background" | "download"; state: State; run: Run };

export function Jobs({ scope, state, run }: Props) {
  const [filter, change] = useState<Filter>("all"),
    [page, jump] = useState(1);
  const [data, set] = useState<Result>(),
    [error, fail] = useState(""),
    [busy, wait] = useState(false),
    [version, reload] = useState(0);
  useEffect(() => {
    let live = true;
    api("jobs", { scope, state: filter, page })
      .then((result: Result) => {
        if (!live) return;
        set(result);
        fail("");
        if (result.page !== page) jump(result.page);
      })
      .catch((e) => {
        if (live) fail(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [scope, filter, page, version, state]);
  function select(next: Filter, n = 1) {
    change(next);
    jump(n);
  }
  async function act(
    op: string,
    message: string,
    job?: Item,
    question?: string,
  ) {
    if (busy || (question && !confirm(question))) return;
    wait(true);
    try {
      const ok = await run(
        "job-action",
        { scope, op, id: job?.id, state: job?.state, confirmed: !!question },
        message,
      );
      if (ok && op === "retry_failed") select("all");
      reload((v) => v + 1);
    } finally {
      wait(false);
    }
  }
  if (error)
    return (
      <div className="row jobError">
        <span role="alert">{error}</span>
        <button onClick={() => reload((v) => v + 1)}>重新加载</button>
      </div>
    );
  if (!data) return <p className="muted">正在加载任务…</p>;
  const { counts, rows, paused, size } = data;
  const pages = Math.ceil(counts[filter] / size);
  return (
    <section className="jobPanel" aria-label="任务管理">
      <div className="jobStats" aria-label="按状态筛选">
        {(Object.keys(labels) as Filter[]).map((k) => {
          const Icon = icons[k];
          return (
            <button
              key={k}
              data-state={k}
              aria-pressed={filter === k}
              onClick={() => select(k)}
            >
              <span>
                <Icon />
                {labels[k]}
              </span>
              <strong>{counts[k]}</strong>
            </button>
          );
        })}
      </div>
      <div className="row jobToolbar">
        <button
          className="primary"
          disabled={busy || !counts.failed}
          onClick={() => act("retry_failed", "失败任务已重新排队")}
        >
          <RotateCw />
          重试全部失败{counts.failed > 0 ? "（" + counts.failed + "）" : ""}
        </button>
        {paused ? (
          <button
            disabled={busy}
            onClick={() => act("resume_queue", "队列已继续")}
          >
            <Play />
            继续队列
          </button>
        ) : (
          <button
            disabled={busy}
            onClick={() => act("pause_queue", "队列已暂停，当前请求会先完成")}
          >
            <Pause />
            暂停队列
          </button>
        )}
        <button
          className="link"
          disabled={busy || !counts.done}
          onClick={() =>
            act(
              "clear_done",
              "已清理完成记录",
              undefined,
              "清除本队列全部已完成记录？文献、翻译结果和 PDF 均会保留。",
            )
          }
        >
          清除已完成
        </button>
      </div>
      {paused ? (
        <p className="queueNote" role="status">
          <PauseCircle />
          队列已暂停。当前请求会执行完，新任务和排队中的任务都会等待继续。单独暂停的任务需单独恢复。
        </p>
      ) : (
        <p className="jobHint">
          进行中的请求会执行完。暂停队列可阻止后续任务启动。删除任务不会删除文献或
          PDF。
        </p>
      )}
      {!rows.length ? (
        <div className="empty">
          <div>
            <List />
          </div>
          <h3>
            {filter === "all" ? "暂无任务" : "暂无" + labels[filter] + "的任务"}
          </h3>
          {filter !== "all" && (
            <button className="link" onClick={() => select("all")}>
              查看全部任务
            </button>
          )}
        </div>
      ) : (
        rows.map((j) => {
          const Icon = icons[j.state];
          const done = j.state === "done";
          return (
            <div className="jobRow" key={j.id}>
              <span className="jobStatus" data-state={j.state}>
                <Icon className={j.state === "running" ? "spin" : ""} />
                {labels[j.state]}
              </span>
              <div className="jobDetails">
                <b>
                  {tasks[j.kind] ||
                    (j.kind === "caption"
                      ? "图注翻译"
                      : j.kind === "sync"
                        ? "订阅检索"
                        : "下载 PDF")}{" "}
                  · {j.paper__title || j.feed__name}
                </b>
                <div className="jobMeta">
                  {[
                    format(j.created),
                    j.kind === "screen" && j.feed__name,
                    j.model,
                    j.tokens && j.tokens + " tokens",
                    j.state !== "failed" && j.info,
                  ]
                    .filter(Boolean)
                    .join("  ·  ")}
                </div>
                {j.state === "failed" && (
                  <p className="danger">{j.info || "任务执行失败"}</p>
                )}
              </div>
              <div className="row jobActions">
                {j.state === "failed" && (
                  <button
                    disabled={busy}
                    onClick={() => act("retry", "已重新排队", j)}
                  >
                    重试
                  </button>
                )}
                {j.state === "queued" && (
                  <button
                    disabled={busy}
                    onClick={() => act("pause", "已暂停此任务", j)}
                  >
                    暂停
                  </button>
                )}
                {j.state === "paused" && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      act(
                        "resume",
                        paused ? "已排队，继续队列后执行" : "已继续此任务",
                        j,
                      )
                    }
                  >
                    继续
                  </button>
                )}
                {j.kind === "download" && done && (
                  <a
                    href={"/pdf/" + j.paper_id}
                    target="_blank"
                    rel="noreferrer"
                  >
                    阅读
                  </a>
                )}
                {j.state !== "running" && (
                  <button
                    disabled={busy}
                    className="icon jobDelete"
                    title={done ? "删除记录" : "删除任务"}
                    onClick={() =>
                      act(
                        "delete",
                        "已删除",
                        j,
                        done
                          ? "删除该任务记录？已生成的内容会保留。"
                          : "删除该任务？文献和已有结果会保留。",
                      )
                    }
                  >
                    <Trash2 />
                  </button>
                )}
              </div>
            </div>
          );
        })
      )}
      {pages > 1 && (
        <div className="row pager">
          <button
            className="icon"
            disabled={data.page === 1}
            aria-label="上一页"
            onClick={() => select(filter, data.page - 1)}
          >
            <ChevronLeft />
          </button>
          {(data.page - 1) * size + 1}–{(data.page - 1) * size + rows.length} /{" "}
          {counts[filter]}
          <button
            className="icon"
            disabled={data.page >= pages}
            aria-label="下一页"
            onClick={() => select(filter, data.page + 1)}
          >
            <ChevronRight />
          </button>
        </div>
      )}
    </section>
  );
}

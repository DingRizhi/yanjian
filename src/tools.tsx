import { useState } from "react";
import {
  Plus,
  Play,
  Pause,
  Settings2,
  RotateCw,
  Search,
  Check,
  PenLine,
} from "lucide-react";
import {
  api,
  errorText,
  format,
  sources,
  tasks,
  safeLink,
  type State,
  type Run,
  type Dialog,
  type Paper,
} from "./core";
export type ToolsProps = {
  page: string;
  state: State;
  run: Run;
  edit: (d: Dialog) => void;
  toast: (v: string) => void;
  go: (page: string) => void;
};
function BindingForm({ state, run }: Pick<ToolsProps, "state" | "run">) {
  return (
    <form
      className="bindings"
      onSubmit={async (e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const mapping = Object.fromEntries(
          Object.keys(tasks).map((k) => [
            k,
            { provider: data.get(k), prompt: data.get(k + "Prompt") },
          ]),
        );
        await run("bindings", mapping, "任务配置已保存");
      }}
    >
      <h3>任务分配</h3>
      <p className="hint">
        启用后，新论文将自动执行已绑定的任务。模型服务会收到相应的论文标题、摘要或筛选条件。
      </p>
      {Object.entries(tasks).map(([task, name]) => {
        const b = state.bindings.find((b) => b.task === task);
        return (
          <div className="binding" key={task}>
            <label>
              {name}
              <select name={task} defaultValue={b?.provider_id || ""}>
                <option value="">关闭</option>
                {state.models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} · {m.model}
                  </option>
                ))}
              </select>
            </label>
            <details>
              <summary>补充提示词</summary>
              <textarea
                aria-label={name + "提示词"}
                name={task + "Prompt"}
                defaultValue={b?.prompt}
              />
            </details>
          </div>
        );
      })}
      <button className="primary">保存任务配置</button>
    </form>
  );
}
export function Tools({ page, state, run, edit, toast, go }: ToolsProps) {
  const [code, setCode] = useState(""),
    [results, setResults] = useState<Paper[] | null>(null),
    [pending, setPending] = useState(false);
  const jobs = state.jobs.filter((j) =>
    page === "下载管理" ? j.kind === "download" : j.kind !== "download",
  );
  if (page === "个人设置")
    return (
      <section className="tools">
        <h3>账号</h3>
        <div className="entry">
          <div>
            <b>{state.user}</b>
            <p>{state.admin ? "管理员" : "个人用户"}</p>
          </div>
          <button onClick={() => edit({ kind: "password" })}>修改密码</button>
        </div>
        {state.admin && (
          <>
            <h3>邀请新用户</h3>
            <p>邀请码仅限使用一次，7 天内有效。</p>
            <button
              onClick={async () => {
                try {
                  setCode((await api("invite")).code);
                } catch (e) {
                  toast(errorText(e));
                }
              }}
            >
              生成邀请码
            </button>
            {code && (
              <input
                aria-label="邀请码"
                readOnly
                value={code}
                onFocus={(e) => e.target.select()}
              />
            )}
          </>
        )}
        <button className="danger" onClick={() => run("logout")}>
          退出登录
        </button>
      </section>
    );
  if (page === "模型管理")
    return (
      <section className="tools">
        <div className="row between">
          <h3>API 连接</h3>
          <button className="primary" onClick={() => edit({ kind: "model" })}>
            <Plus />
            添加模型
          </button>
        </div>
        {!state.models.length && (
          <p className="hint">
            添加兼容 OpenAI 的服务地址和密钥，再为各项任务选择模型。
          </p>
        )}
        {state.models.map((m) => (
          <div className="entry" key={m.id}>
            <div>
              <b>
                {m.name} · {m.model}
              </b>
              <p>{m.url}</p>
            </div>
            <div className="row">
              <button
                disabled={pending}
                onClick={async () => {
                  setPending(true);
                  await run("test", { id: m.id }, "模型连接成功");
                  setPending(false);
                }}
              >
                测试连接
              </button>
              <button onClick={() => edit({ kind: "model", id: m.id })}>
                <PenLine />
                编辑
              </button>
            </div>
          </div>
        ))}
        <BindingForm state={state} run={run} />
      </section>
    );
  if (page === "订阅管理")
    return (
      <section className="tools">
        <div className="row between">
          <p>每天按北京时间检索，结果进入订阅收件箱。</p>
          <button className="primary" onClick={() => edit({ kind: "feed" })}>
            <Plus />
            新建订阅
          </button>
        </div>
        {state.feeds.map((f) => (
          <div className="entry" key={f.id}>
            <div>
              <b>{f.name}</b>
              <p>
                {f.sources.join("、")} · {f.query} ·{" "}
                {f.enabled
                  ? "每天 " + String(f.hour).padStart(2, "0") + ":00"
                  : "已暂停"}
              </p>
              {f.criteria && <p>筛选要求　{f.criteria}</p>}
              <p>{f.last ? format(f.last) + " · " + f.note : "尚未执行"}</p>
            </div>
            <div className="row">
              <button
                disabled={state.jobs.some(
                  (j) =>
                    j.feed_id === f.id &&
                    j.kind === "sync" &&
                    ["queued", "running"].includes(j.state),
                )}
                onClick={() => run("sync", { id: f.id }, "已加入检索队列")}
              >
                <RotateCw />
                立即运行
              </button>
              <button
                className="icon"
                title={f.enabled ? "暂停" : "启用"}
                onClick={() => run("toggle", { id: f.id })}
              >
                {f.enabled ? <Pause /> : <Play />}
              </button>
              <button
                className="icon"
                title="编辑订阅"
                onClick={() => edit({ kind: "feed", id: f.id })}
              >
                <Settings2 />
              </button>
            </div>
          </div>
        ))}
      </section>
    );
  if (page === "文献检索")
    return (
      <section className="tools">
        <form
          className="row lookup"
          onSubmit={async (e) => {
            e.preventDefault();
            setPending(true);
            setResults(null);
            try {
              setResults(
                (
                  await api(
                    "search",
                    Object.fromEntries(new FormData(e.currentTarget)),
                  )
                ).results,
              );
            } catch (e) {
              toast(errorText(e));
            } finally {
              setPending(false);
            }
          }}
        >
          <select name="source" aria-label="来源">
            {sources.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <input
            name="query"
            placeholder="输入英文关键词，检索近期论文"
            required
          />
          <button className="primary" disabled={pending}>
            <Search />
            {pending ? "检索中" : "检索"}
          </button>
        </form>
        {results?.length === 0 && <p>没有找到相关论文</p>}
        {results?.map((p, i) => {
          const exists = state.papers.some(
            (x) =>
              !x.inbox && ((x.doi && x.doi === p.doi) || x.title === p.title),
          );
          return (
            <div className="entry" key={i}>
              <div>
                <a
                  href={safeLink(p.pdf || p.url)}
                  target="_blank"
                  rel="noreferrer"
                >
                  <b>{p.title}</b>
                </a>
                <p>
                  {p.source} · {p.date}
                </p>
                <details>
                  <summary>查看摘要</summary>
                  {p.abstract || "暂无原文摘要"}
                </details>
              </div>
              <button
                disabled={exists}
                onClick={() => run("paper", p, "已收入文献库")}
              >
                {exists ? <Check /> : <Plus />}
                {exists ? "已入库" : "收入文献库"}
              </button>
            </div>
          );
        })}
      </section>
    );
  return (
    <section className="tools">
      {!jobs.length && <p>暂无任务</p>}
      {jobs.map((j) => (
        <div className="entry" key={j.id}>
          <div>
            <b>
              {tasks[j.kind] || (j.kind === "sync" ? "订阅检索" : "下载 PDF")} ·{" "}
              {j.paper__title || j.feed__name}
            </b>
            <p>
              {format(j.created)}　{j.model}{" "}
              {j.tokens ? j.tokens + " tokens" : ""}
            </p>
            <p className={j.state === "failed" ? "danger" : ""}>{j.info}</p>
          </div>
          {j.state === "failed" ? (
            <button onClick={() => run("retry", { id: j.id }, "已重新排队")}>
              重试
            </button>
          ) : (
            <span>
              {j.state === "queued"
                ? "排队中"
                : j.state === "running"
                  ? "进行中"
                  : "已完成"}
            </span>
          )}
          {j.kind === "download" && j.state === "done" && (
            <a href={"/pdf/" + j.paper_id} target="_blank" rel="noreferrer">
              阅读
            </a>
          )}
        </div>
      ))}
    </section>
  );
}

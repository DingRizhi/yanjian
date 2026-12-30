import { useState } from "react";
import { Jobs } from "./Jobs";
import { LocalModel } from "./LocalModel";
import { Invites } from "./Invites";
import { Advanced } from "./advanced";
import { VenueMetrics } from "./VenueMetrics";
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
  ranks,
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
const instructions: Record<string, [string, string]> = {
  title: [
    "新文献入库时生成中文标题，和原文放在同一格。",
    "保留 MRI、fMRI 和模型缩写。",
  ],
  summary: [
    "有摘要时生成 100 字内的中文速览，方便在列表中浏览。",
    "优先概括研究问题、方法和主要结果。",
  ],
  translation: [
    "生成完整摘要译文，也用于方法图图注。启用自动翻译后，本地模型在首次展开时翻译图注，云端模型需手动点击。",
    "保留数据集名称、数值、单位和统计符号。",
  ],
  screen: [
    "仅在订阅填写 AI 筛选要求后生效，给出相关性等级和理由。",
    "优先关注有临床验证的脑影像研究，并指出入选理由。",
  ],
};
function BindingForm({ state, run }: Pick<ToolsProps, "state" | "run">) {
  const [mode, setMode] = useState<string>(state.auto_translate);
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      state.bindings.map((b) => [b.task, String(b.provider_id)]),
    ),
  );
  const [choice, choose] = useState(String(state.models[0]?.id || ""));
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
        await run(
          "bindings",
          { ...mapping, auto_translate: mode },
          "任务配置已保存",
        );
      }}
    >
      <h3>任务分配</h3>
      <p className="hint">
        {state.models.length
          ? "先测试上方连接，选择模型后点击「保存任务配置」。关闭的任务不会自动调用。"
          : "先添加一个模型并测试连接，再为下面的任务选择模型。"}{" "}
        已有文献可在列表中勾选后使用「一键全翻」。
      </p>
      {!!state.models.length && (
        <div className="row quick-fill">
          <select
            value={choice}
            onChange={(e) => choose(e.target.value)}
            aria-label="统一使用的模型"
          >
            {state.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} · {m.model}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() =>
              setDraft(
                Object.fromEntries(Object.keys(tasks).map((k) => [k, choice])),
              )
            }
          >
            填入全部四项
          </button>
        </div>
      )}
      <div className="binding autoTranslate">
        <div>
          <b>订阅检索后自动翻译</b>
          <p>
            {mode === "all"
              ? "每篇新候选进入收件箱后立即排队，包括低相关论文。无需等待 AI 筛选。"
              : mode === "filtered"
                ? "有筛选要求时，等 AI 筛选成功后跳过低相关论文。未设筛选要求时直接翻译。"
                : "新候选只按订阅要求筛选，翻译由你手动发起。"}
          </p>
          <p>
            {mode !== "off" &&
              (["title", "summary", "translation"].some((t) => draft[t])
                ? "只补齐下方已配置的任务，不覆盖已有内容。没有原文摘要时仅翻译标题。"
                : "请在下方至少为一项翻译或速览任务选择模型。")}
          </p>
        </div>
        <select
          aria-label="订阅检索后自动翻译"
          value={mode}
          onChange={(e) => setMode(e.target.value)}
        >
          <option value="off">关闭，手动翻译</option>
          <option value="all">立即翻译全部新候选</option>
          <option value="filtered">筛选后翻译，跳过低相关</option>
        </select>
      </div>
      {Object.entries(tasks).map(([task, name]) => {
        const b = state.bindings.find((b) => b.task === task);
        return (
          <div className="binding" key={task}>
            <div>
              <b>{name}</b>
              <p>{instructions[task][0]}</p>
            </div>
            <select
              name={task}
              aria-label={name}
              value={draft[task] || ""}
              onChange={(e) => setDraft({ ...draft, [task]: e.target.value })}
            >
              <option value="">关闭</option>
              {state.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} · {m.model}
                </option>
              ))}
            </select>
            <details>
              <summary>默认提示词与示例</summary>
              <p>默认指令　{state.prompts[task]}</p>
              <label>
                补充要求（选填，留空使用默认指令）
                <textarea
                  placeholder={"例如，" + instructions[task][1]}
                  aria-label={name + "提示词"}
                  name={task + "Prompt"}
                  defaultValue={b?.prompt}
                />
              </label>
            </details>
          </div>
        );
      })}
      <p className="hint">
        启用后会将相应的标题、摘要或筛选条件发给模型服务，按服务商规则计费。
      </p>
      <button className="primary" disabled={!state.models.length}>
        保存任务配置
      </button>
    </form>
  );
}
export function Tools({ page, state, run, edit, toast, go }: ToolsProps) {
  const [savingDownload, saving] = useState<boolean | null>(null);
  const [results, setResults] = useState<Paper[] | null>(null),
    [pending, setPending] = useState(false);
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
        <Invites toast={toast} />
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
          <div className="modelEntry" key={m.id}>
            <div className="entry">
              <div>
                <b>
                  {m.name} · {m.model}
                </b>
                <p>{m.url}</p>
              </div>
              <div className="row">
                <button
                  disabled={pending}
                  title={
                    m.local ? "会发送推理请求，可能按需加载模型" : undefined
                  }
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
            {m.local && (
              <LocalModel key={m.url + m.model} model={m} admin={state.admin} />
            )}
          </div>
        ))}
        <BindingForm
          key={state.models.map((m) => m.id).join(",")}
          state={state}
          run={run}
        />
      </section>
    );
  if (page === "订阅管理")
    return (
      <section className="tools">
        <div className="row between">
          <p>每天按北京时间检索，已入库或删除的论文会自动跳过。</p>
          <button className="primary" onClick={() => edit({ kind: "feed" })}>
            <Plus />
            新建订阅
          </button>
        </div>
        <div className="downloadPref">
          <div>
            <label className="row">
              <input
                type="checkbox"
                disabled={savingDownload !== null}
                checked={savingDownload ?? !!state.auto_download}
                onChange={async (e) => {
                  const enabled = e.target.checked;
                  saving(enabled);
                  try {
                    await run(
                      "auto-download",
                      { enabled },
                      enabled ? "已开启自动下载" : "已关闭自动下载",
                    );
                  } finally {
                    saving(null);
                  }
                }}
              />
              自动下载可获取的 PDF
            </label>
            <p>
              适用于所有订阅的新论文和手动入库的论文。未处理候选过期时，会一起清理自动下载的附件。
            </p>
          </div>
          <button
            onClick={() => run("download-inbox", {})}
            disabled={!state.papers.some((p) => p.inbox && !p.saved && p.pdf)}
          >
            补下载收件箱 PDF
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
              {f.criteria && (
                <details>
                  <summary>查看 AI 筛选要求</summary>
                  <p>{f.criteria}</p>
                </details>
              )}
              {f.criteria &&
                !state.bindings.some((b) => b.task === "screen") && (
                  <div className="row">
                    <span className="hint">
                      待绑定模型，候选暂存为「待确认」
                    </span>
                    {state.models.length ? (
                      <button
                        className="link"
                        onClick={() => edit({ kind: "feed", id: f.id })}
                      >
                        选择筛选模型
                      </button>
                    ) : (
                      <button className="link" onClick={() => go("模型管理")}>
                        添加模型连接
                      </button>
                    )}
                  </div>
                )}
              <p>
                {f.filters.title_abstract && "标题和摘要 · "}
                {f.filters.published &&
                  (f.sources.includes("arXiv")
                    ? "arXiv 预印本 + 已发表 · "
                    : "仅已发表 · ")}
                {!!f.filters.ranks?.length &&
                  f.filters.ranks.map((r) => ranks[r]).join(" 或 ") + " · "}
                {f.filters.days ? "近 " + f.filters.days + " 天 · " : ""}每源{" "}
                {f.filters.limit || 10} 篇 ·{" "}
                {f.filters.retention
                  ? f.filters.retention + " 天后清理未处理候选"
                  : "永久保留"}
              </p>
              <p>{f.last ? format(f.last) + " · " + f.note : "尚未执行"}</p>
            </div>
            <div className="row">
              <button
                disabled={!!f.sync_state}
                onClick={() => run("sync", { id: f.id }, "已加入检索队列")}
              >
                {f.sync_state === "paused" ? (
                  <Pause />
                ) : (
                  <RotateCw className={f.sync_state ? "spin" : ""} />
                )}
                {f.sync_state === "queued"
                  ? "排队中"
                  : f.sync_state === "running"
                    ? "检索中"
                    : f.sync_state === "paused"
                      ? "任务已暂停"
                      : "立即检索"}
              </button>
              {f.last && (
                <button className="link" onClick={() => go("feed:" + f.id)}>
                  查看收件箱
                </button>
              )}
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
              const form = new FormData(e.currentTarget);
              setResults(
                (
                  await api("search", {
                    ...Object.fromEntries(form),
                    ranks: form.getAll("ranks"),
                  })
                ).results,
              );
            } catch (e) {
              toast(errorText(e));
            } finally {
              setPending(false);
            }
          }}
        >
          <Advanced />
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
          const trashed = state.trash.some(
            (x) => (x.doi && x.doi === p.doi) || x.title === p.title,
          );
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
                  {p.ranks
                    ?.filter((r) => r !== "ccf")
                    .map((r) => " · " + ranks[r])}
                </p>
                <VenueMetrics paper={p} />
                <details>
                  <summary>查看摘要</summary>
                  {p.abstract || "暂无原文摘要"}
                </details>
              </div>
              <button
                disabled={exists}
                onClick={() =>
                  trashed ? go("回收站") : run("paper", p, "已收入文献库")
                }
              >
                {!trashed && (exists ? <Check /> : <Plus />)}
                {trashed ? "前往回收站" : exists ? "已入库" : "收入文献库"}
              </button>
            </div>
          );
        })}
      </section>
    );
  return (
    <Jobs
      scope={page === "下载管理" ? "download" : "background"}
      state={state}
      run={run}
    />
  );
}

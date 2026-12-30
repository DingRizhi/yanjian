import { pdfError } from "./drop";
import { useState, type FormEvent, type ReactNode } from "react";
import { Advanced } from "./advanced";
import {
  BookOpen,
  ArrowRight,
  X,
  LoaderCircle,
  FileUp,
  Search,
} from "lucide-react";
import {
  api,
  fields,
  errorText,
  type State,
  type Dialog,
  type Paper,
  type Run,
} from "./core";

export function Brand() {
  return (
    <div className="brand">
      <span>
        <BookOpen size={22} />
      </span>
      研笺
    </div>
  );
}
export function Login({ refresh }: { refresh: () => void }) {
  const params = new URLSearchParams(location.hash.slice(1));
  const [register, setRegister] = useState(params.has("invite"));
  const [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      await api(register ? "register" : "login", fields(e.currentTarget));
      history.replaceState(null, "", "/");
      refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }
  return (
    <main className="login">
      <section className="cover">
        <Brand />
        <div>
          <h1>个人科研文献库</h1>
          <p>追踪研究进展，整理与阅读论文。</p>
        </div>
        <svg
          className="landscape"
          viewBox="0 0 720 390"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {Array.from({ length: 46 }, (_, i) => (
            <path
              key={i}
              d={`M -20 ${112 + i * 5} C 130 ${-51 + i * 8} 239 ${70 + i * 3} 360 ${212 + i * 3} C 480 ${90 + i * 2} 558 ${-60 + i * 9} 750 ${56 + i * 6}`}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.1"
            />
          ))}
        </svg>
      </section>
      <section className="loginform">
        <form onSubmit={submit}>
          <div className="mobilebrand">
            <Brand />
          </div>
          <h2>{register ? "创建账号" : "登录研笺"}</h2>
          <label>
            用户名
            <input
              required
              autoComplete="username"
              name="username"
              placeholder="输入用户名"
            />
          </label>
          <label>
            密码
            <input
              required
              type="password"
              minLength={register ? 10 : 1}
              name="password"
              autoComplete={register ? "new-password" : "current-password"}
              placeholder={register ? "至少 10 位" : "输入密码"}
            />
          </label>
          {register && (
            <label>
              邀请码
              <input
                required
                defaultValue={params.get("invite") || ""}
                name="code"
                placeholder="向管理员获取邀请码"
              />
            </label>
          )}
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={loading}>
            {register ? "注册并登录" : "登录"}
            {loading ? <LoaderCircle className="spin" /> : <ArrowRight />}
          </button>
          <button
            type="button"
            className="link"
            onClick={() => {
              setError("");
              setRegister(!register);
            }}
          >
            {register ? "已有账号，返回登录" : "使用邀请码注册"}
          </button>
        </form>
      </section>
    </main>
  );
}

export function Modal({
  title,
  close,
  children,
  wide = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <div
      className="backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={"modal " + (wide ? "wide" : "")}
      >
        <header>
          <h2>{title}</h2>
          <button aria-label="关闭" className="icon" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}
export function Editor({
  state,
  dialog,
  close,
  run,
  toast,
  refresh,
}: {
  state: State;
  dialog: Dialog;
  close: () => void;
  run: Run;
  toast: (v: string) => void;
  refresh: () => void;
}) {
  const { kind, id } = dialog;
  const f = state.folders.find((x) => x.id === id),
    model = state.models.find((x) => x.id === id),
    feed = state.feeds.find((x) => x.id === id);
  const [paper, setPaper] = useState<Partial<Paper>>(dialog.paper || {});
  const [busy, setBusy] = useState(false),
    [identifier, setIdentifier] = useState(""),
    [revision, setRevision] = useState(0);
  const [file, setFile] = useState<File | null>(dialog.file ?? null);
  const target =
    kind === "upload" ? state.papers.find((p) => p.id === id) : undefined;
  const replace = !!target?.saved;
  const [initialVersion] = useState(target?.file_version);
  const stale = !!target && initialVersion !== target.file_version;
  const [savedId, setSavedId] = useState(id);
  const screenBinding = state.bindings.find((b) => b.task === "screen");
  const screenModel = state.models.find(
    (m) => m.id === screenBinding?.provider_id,
  );
  const [screenProvider, setScreenProvider] = useState("");
  const [criteria, setCriteria] = useState(feed?.criteria || "");
  const waitingForModel =
    kind === "feed" && criteria.trim() && !screenModel && !screenProvider;
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  async function testDraft(form: HTMLFormElement) {
    setTesting(true);
    setTestResult(null);
    try {
      await api("test-draft", { ...fields(form), id });
      setTestResult({
        ok: true,
        text: "连接成功，模型已返回有效回复。点击保存后即可分配任务。",
      });
    } catch (e) {
      setTestResult({ ok: false, text: errorText(e) });
    } finally {
      setTesting(false);
    }
  }
  const titles: Record<string, string> = {
    folder: "分类",
    model: "模型连接",
    feed: "订阅",
    paper: "文献",
    password: "登录密码",
    upload: "PDF 附件",
  };
  async function resolve() {
    if (!identifier.trim()) return;
    setBusy(true);
    try {
      setPaper({ ...paper, ...(await api("lookup", { identifier })) });
      setRevision(revision + 1);
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (stale || busy) return;
    const data = new FormData(e.currentTarget);
    const immediate =
      (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ===
      "sync";
    if (
      kind === "feed" &&
      Number(data.get("retention")) > 0 &&
      Number(data.get("retention")) !== feed?.filters.retention &&
      !confirm(
        "启用后，已有和新收到的未处理候选都会按保留天数自动删除。确认使用此期限？",
      )
    )
      return;
    setBusy(true);
    try {
      if (kind === "paper" || kind === "upload") {
        let pk = savedId,
          duplicate = false;
        if (kind === "paper") {
          const result = await api("paper", {
            ...Object.fromEntries(data),
            venue: paper.venue,
            published:
              paper.published &&
              data.get("source") === paper.source &&
              data.get("doi") === (paper.doi || ""),
            id: pk,
          });
          pk = result.id;
          duplicate = result.duplicate;
          setSavedId(pk);
        }
        if (
          file &&
          (!duplicate ||
            confirm("文献已存在，确定用新文件覆盖它的 PDF 附件吗？"))
        ) {
          const fd = new FormData();
          fd.append("id", String(pk));
          fd.append("file", file);
          if (target) fd.append("expected_version", target.file_version || "");
          await api("upload", fd);
        }
        toast(
          kind === "upload"
            ? replace
              ? "PDF 已替换"
              : "PDF 已上传"
            : duplicate
              ? "文献已在个人文献库中"
              : "已保存",
        );
        close();
      } else if (
        await run(
          kind,
          {
            ...Object.fromEntries(data),
            id,
            sources: data.getAll("sources"),
            ranks: data.getAll("ranks"),
            sync_now: immediate,
            file_ids: dialog.fileIds,
          },
          waitingForModel
            ? immediate
              ? "已开始检索，绑定模型前候选保留为待确认"
              : "已保存筛选要求，稍后可选择模型"
            : immediate
              ? "订阅已保存，已加入检索队列"
              : "已保存",
        )
      )
        close();
    } catch (e) {
      toast(errorText(e));
    } finally {
      refresh();
      setBusy(false);
    }
  }
  function upload(chosen: File | null) {
    if (chosen && pdfError(chosen)) {
      setFile(null);
      toast(pdfError(chosen));
      return;
    }
    setFile(chosen);
    const title = document.querySelector<HTMLInputElement>("#paper-title");
    if (chosen && title && !title.value)
      title.value = chosen.name.replace(/\.pdf$/i, "");
  }
  return (
    <Modal
      title={
        kind === "upload"
          ? replace
            ? "替换 PDF"
            : "上传 PDF"
          : (id || kind === "password" ? "编辑" : "添加") + titles[kind]
      }
      close={close}
      wide={kind === "paper" || kind === "feed"}
    >
      <form onSubmit={submit} onInput={() => setTestResult(null)}>
        {kind === "folder" && (
          <>
            <label>
              分类名称
              <input
                name="name"
                autoFocus
                required
                defaultValue={f?.name}
                maxLength={80}
              />
            </label>
            <label>
              上级分类
              <select
                name="parent"
                defaultValue={f?.parent_id || dialog.parent || ""}
              >
                <option value="">顶级分类</option>
                {state.folders
                  .filter((x) => x.id !== id)
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
              </select>
            </label>
          </>
        )}
        {kind === "model" && (
          <>
            <label>
              连接名称
              <input
                required
                name="name"
                defaultValue={model?.name}
                placeholder="科研翻译"
              />
            </label>
            <label>
              API 基础地址
              <input
                type="url"
                name="url"
                required
                defaultValue={model?.url}
                placeholder="https://api.example.com/v1"
              />
            </label>
            <p className="hint">
              使用 OpenAI 兼容接口，自动追加 /chat/completions。
            </p>
            <label>
              API Key
              <input
                type="password"
                autoComplete="new-password"
                name="key"
                placeholder={
                  model ? "留空沿用已保存的密钥" : "输入服务商提供的密钥"
                }
              />
            </label>
            <label>
              模型 ID
              <input
                required
                name="model"
                defaultValue={model?.model}
                placeholder="填写服务商提供的模型名称"
              />
            </label>
          </>
        )}
        {kind === "password" && (
          <>
            <label>
              原密码
              <input type="password" name="old" required />
            </label>
            <label>
              新密码
              <input
                type="password"
                required
                minLength={10}
                name="password"
                placeholder="至少 10 位"
              />
            </label>
          </>
        )}
        {kind === "feed" && (
          <>
            <label>
              订阅名称
              <input
                name="name"
                required
                defaultValue={feed?.name}
                placeholder="多模态神经影像"
              />
            </label>
            <label>
              检索词
              <textarea
                required
                name="query"
                rows={3}
                defaultValue={feed?.query}
                placeholder="例如 brain MRI synthesis"
              />
              <span className="hint">
                可用英文双引号匹配短语，用大写 AND、OR 和括号组合检索词。
              </span>
            </label>
            <Advanced feed={feed} subscription />
            <label>
              每天执行时间（北京时间）
              <select name="hour" defaultValue={feed?.hour ?? 8}>
                {Array.from({ length: 24 }, (_, n) => (
                  <option value={n} key={n}>
                    {String(n).padStart(2, "0")}:00
                  </option>
                ))}
              </select>
            </label>
            <label>
              AI 筛选要求（可选）
              <textarea
                name="criteria"
                rows={4}
                value={criteria}
                onChange={(e) => setCriteria(e.target.value)}
                placeholder="优先关注临床信息生成脑影像，排除单纯分割任务。"
              />
            </label>
            {criteria.trim() ? (
              <div className="stack quick-fill">
                {screenModel ? (
                  <div>
                    订阅筛选模型　
                    <b>
                      {screenModel.name} · {screenModel.model}
                    </b>
                    <p className="hint">
                      更换模型可前往「模型管理」→「订阅筛选」。
                    </p>
                  </div>
                ) : (
                  <>
                    <label>
                      订阅筛选模型
                      <select
                        name="screen_provider"
                        value={screenProvider}
                        onChange={(e) => setScreenProvider(e.target.value)}
                      >
                        <option value="">稍后选择，先保存筛选要求</option>
                        {state.models.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} · {m.model}
                          </option>
                        ))}
                      </select>
                    </label>
                    <p className="hint">
                      {screenProvider
                        ? "保存后，此模型将用于本账号所有填写了筛选要求的订阅。检索会将标题、摘要和筛选要求发给模型，可能产生费用。"
                        : (state.models.length
                            ? "可以直接在上方选择已保存的连接。"
                            : "请先保存订阅，再到「模型管理」添加连接。") +
                          "未选择模型时，检索结果保留为「待确认」。绑定后下次检索会补筛。"}
                    </p>
                  </>
                )}
              </div>
            ) : (
              <p className="hint">
                留空时仅按检索条件查找。填写要求后，可在这里直接选择 AI
                筛选模型。
              </p>
            )}
          </>
        )}
        {kind === "paper" && (
          <>
            {!id && (
              <div className="row lookup">
                <input
                  placeholder="DOI、arXiv 编号或链接"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      resolve();
                    }
                  }}
                />
                <button
                  type="button"
                  disabled={busy || !identifier}
                  onClick={resolve}
                >
                  <Search />
                  获取信息
                </button>
              </div>
            )}
            <div className="stack" key={revision}>
              <label>
                原文标题
                <input
                  name="title"
                  id="paper-title"
                  required
                  defaultValue={paper.title}
                />
              </label>
              <label>
                中文标题
                <input name="zh" defaultValue={paper.zh} />
              </label>
              <div className="pair">
                {(
                  [
                    ["authors", "作者"],
                    ["doi", "DOI"],
                    ["source", "期刊 / 会议"],
                    ["date", "发表日期"],
                    ["url", "论文主页"],
                    ["pdf", "PDF 直链"],
                  ] as const
                ).map(([key, name]) => (
                  <label key={key}>
                    {name}
                    <input name={key} defaultValue={paper[key]} />
                  </label>
                ))}
              </div>
              <label>
                中文速览（100 字内）
                <textarea
                  name="summary"
                  maxLength={100}
                  defaultValue={paper.summary}
                />
              </label>
              <label>
                原文摘要
                <textarea
                  name="abstract"
                  rows={4}
                  defaultValue={paper.abstract}
                />
              </label>
              <label>
                中文摘要
                <textarea
                  name="translation"
                  rows={4}
                  defaultValue={paper.translation}
                />
              </label>
              <label>
                个人笔记
                <textarea name="notes" defaultValue={paper.notes} />
              </label>
            </div>
          </>
        )}
        {kind === "upload" && (
          <>
            <div className="uploadTarget">
              <small>目标文献</small>
              <b>{target?.zh || target?.title || "该文献已不可用"}</b>
              {target?.zh && <small>{target.title}</small>}
            </div>
            <label className="uploadChoice">
              <FileUp />
              <b>{file?.name || "点击选择 PDF"}</b>
              <small>
                {file
                  ? (file.size >= 1048576
                      ? (file.size / 1048576).toFixed(2) + " MB"
                      : Math.ceil(file.size / 1024) + " KB") + " · 点击重新选择"
                  : "可直接将文件拖到论文所在行 · 最大 64 MB"}
              </small>
              <input
                type="file"
                disabled={busy}
                aria-label="选择 PDF"
                accept="application/pdf,.pdf"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) upload(f);
                  e.target.value = "";
                }}
              />
            </label>
            {stale ? (
              <p role="alert">
                此文献的附件刚刚发生变化。请关闭弹窗，核对当前 PDF 后再上传。
              </p>
            ) : replace ? (
              <div className="replaceWarning">
                这篇论文已有
                PDF。确认后原附件将被替换，无法撤销。分类、评分和笔记会保留。
              </div>
            ) : (
              <p className="muted">确认后才会将这份 PDF 上传到目标文献。</p>
            )}
          </>
        )}
        {kind === "paper" && (
          <label className="file">
            <FileUp /> {file?.name || "上传 PDF · 最大 64 MB"}
            <input
              type="file"
              accept="application/pdf"
              onChange={(e) => upload(e.target.files?.[0] || null)}
            />
          </label>
        )}
        {kind === "model" && (
          <div className="draft-test">
            <button
              type="button"
              disabled={testing || busy}
              onClick={(e) => testDraft(e.currentTarget.form!)}
            >
              {testing ? "连接测试中…" : "测试连接"}
            </button>
            <span
              className={testResult && !testResult.ok ? "danger" : "hint"}
              role="status"
            >
              {testResult?.text ||
                "发一条简短测试消息，验证地址、密钥和模型。可在保存前测试。"}
            </span>
          </div>
        )}
        <footer>
          {id && ["folder", "feed", "model"].includes(kind) && (
            <button
              type="button"
              className="danger"
              onClick={async () => {
                if (
                  confirm(
                    "确定删除此" + titles[kind] + "？已保存的论文将保留。",
                  ) &&
                  (await run(kind + "-delete", { id }, "已删除"))
                )
                  close();
              }}
            >
              删除
            </button>
          )}
          <button type="button" onClick={close}>
            取消
          </button>
          {kind === "feed" && <button disabled={busy}>仅保存</button>}
          <button
            value={kind === "feed" ? "sync" : "save"}
            className="primary"
            disabled={
              busy ||
              testing ||
              (kind === "upload" && (!file || !target || stale))
            }
          >
            {busy ? (
              <LoaderCircle className="spin" />
            ) : kind === "upload" ? (
              replace ? (
                "确认替换"
              ) : (
                "确认上传"
              )
            ) : kind === "feed" ? (
              "保存并立即检索"
            ) : (
              "保存"
            )}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Cpu, Play, RefreshCw, Square } from "lucide-react";
import { api, errorText, type Model } from "./core";
import "./local-model.css";

type Card = { id: number; name: string; free: number; total: number };
type Status = {
  managed: boolean;
  gateway: boolean;
  running?: boolean;
  loaded: boolean | null;
  gpu?: number;
  minimum?: number;
  busy?: boolean;
  cards: Card[];
  errors: string[];
};
type Action = "status" | "start" | "stop";
const mib = (n: number) => n.toLocaleString("zh-CN") + " MiB";

export function LocalModel({ model, admin }: { model: Model; admin: boolean }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status>();
  const [choice, choose] = useState<number>();
  const [pending, setPending] = useState<Action>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const working = useRef(false);
  const gpu = choice ?? status?.gpu;
  const card = status?.cards.find((c) => c.id === gpu);
  const short = !!card && !!status?.minimum && card.free < status.minimum;

  async function update(op: Action, auto = false) {
    if (working.current) return;
    if (
      op === "stop" &&
      !confirm("停止共享模型并释放显存？后续推理请求仍可按需加载。")
    )
      return;
    if (
      op === "start" &&
      gpu !== status?.gpu &&
      !confirm("切换到 GPU " + gpu + " 将重启共享推理引擎。确认继续？")
    )
      return;
    working.current = true;
    setPending(op);
    if (!auto) setNotice("");
    try {
      const result: Status = await api("local-model", {
        id: model.id,
        op,
        gpu,
      });
      setStatus(result);
      setError("");
      if (op !== "status" || result.loaded) choose(undefined);
    } catch (e) {
      if (op === "status") {
        setStatus(undefined);
        setError(errorText(e));
      } else {
        setNotice(
          (op === "start" ? "启动失败：" : "停止失败：") + errorText(e),
        );
      }
    } finally {
      setPending(undefined);
      working.current = false;
    }
  }
  useEffect(() => {
    if (!open) return;
    update("status");
    const timer = setInterval(() => {
      if (!document.hidden) update("status", true);
    }, 15000);
    return () => clearInterval(timer);
  }, [open, model.id]);

  const ready = status?.gateway && status.loaded;
  return (
    <div className="localModel">
      <button
        className="link localToggle"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Cpu /> 本地模型管理 <ChevronDown />
      </button>
      {open && (
        <div className="localBody">
          <div className="row between">
            <div className="row localState" role="status">
              {status && (
                <>
                  <b className={status.gateway ? "online" : "danger"}>
                    {status.gateway ? "API 已连接" : "API 不可用"}
                  </b>
                  {status.managed && (
                    <span>
                      {status.loaded === null
                        ? "引擎状态未知"
                        : !status.running
                          ? "引擎已停止"
                          : status.loaded
                            ? ready
                              ? "模型可用"
                              : "模型已加载"
                            : "模型未加载"}
                      {status.gpu != null && " · GPU " + status.gpu}
                      {status.busy && " · 处理中"}
                    </span>
                  )}
                </>
              )}
              {!status && !error && "正在检查本地服务…"}
            </div>
            <button
              className="link"
              disabled={!!pending}
              onClick={() => update("status")}
            >
              <RefreshCw className={pending === "status" ? "spin" : ""} /> 刷新
            </button>
          </div>
          {error && (
            <p className="danger" role="alert">
              {error}
            </p>
          )}
          {status?.errors.map((e) => (
            <p className="danger" role="alert" key={e}>
              {e}
            </p>
          ))}
          {status && !status.managed && (
            <p>仅检查 API 和模型列表。服务器未为此模型配置启停服务。</p>
          )}
          {status?.managed && !admin && (
            <p>仅管理员可选择显卡和启停共享模型。</p>
          )}
          {status?.managed && admin && (
            <>
              <div className="gpuCards" role="group" aria-label="选择部署显卡">
                {status.cards.map((c) => (
                  <button
                    key={c.id}
                    aria-pressed={gpu === c.id}
                    disabled={
                      !!pending || status.loaded !== false || status.busy
                    }
                    onClick={() => {
                      setNotice("");
                      choose(c.id);
                    }}
                  >
                    <b>GPU {c.id}</b>
                    <span>{c.name.replace(/^NVIDIA (GeForce )?/, "")}</span>
                    <meter
                      min={0}
                      max={c.total}
                      value={c.free}
                      aria-label="可用显存"
                    />
                    <span>可用 {mib(c.free)}</span>
                  </button>
                ))}
              </div>
              {card && !status.loaded && status.minimum && (
                <p className={short ? "danger" : ""}>
                  GPU {gpu} {short ? "显存不足" : "显存充足"}，可用{" "}
                  {mib(card.free)} / 总计 {mib(card.total)}，启动至少需要{" "}
                  {mib(status.minimum)}。
                </p>
              )}
              <div className="row">
                <button
                  className="primary"
                  disabled={
                    !!pending ||
                    !card ||
                    !status.gateway ||
                    status.loaded !== false ||
                    status.busy ||
                    short
                  }
                  onClick={() => update("start")}
                >
                  <Play /> {pending === "start" ? "加载中…" : "启动模型"}
                </button>
                <button
                  disabled={!!pending || !status.loaded || status.busy}
                  onClick={() => update("stop")}
                >
                  <Square /> {pending === "stop" ? "卸载中…" : "停止模型"}
                </button>
                {notice && (
                  <span role="alert" className="danger">
                    {notice}
                  </span>
                )}
              </div>
              <p>
                停止会释放显存。测试连接或其他推理请求可重新加载模型。换卡前请先停止模型。
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

import { useEffect, useState, useRef } from "react";
import { Copy, Plus } from "lucide-react";
import { api, errorText } from "./core";

type Invite = {
  id: number;
  code: string;
  suffix: string;
  status: "active" | "used" | "expired";
  created: string;
  expires: string;
  used_at: string | null;
  username: string;
};
const statusText = { active: "未使用", used: "已使用", expired: "已过期" };
function date(value: string) {
  return new Date(value).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}
export function Invites({ toast }: { toast: (s: string) => void }) {
  const [history, update] = useState<{ limit: number; invites: Invite[] }>();
  const [pending, setPending] = useState(false);
  const [error, fail] = useState("");
  const [size, show] = useState(10);
  const [restoring, setRestoring] = useState<number | null>(null);
  const seq = useRef(0);
  async function refresh(create = false) {
    const id = ++seq.current;
    if (create) setPending(true);
    try {
      const data = await api(create ? "invite" : "invites");
      if (id === seq.current) {
        update(data);
        fail("");
      }
      if (create) toast("已生成新邀请码");
    } catch (e) {
      if (create) {
        toast(errorText(e));
        await refresh();
      } else if (id === seq.current) fail(errorText(e));
    } finally {
      if (create) setPending(false);
    }
  }
  useEffect(() => {
    function reload() {
      if (!document.hidden) refresh();
    }
    reload();
    const t = setInterval(reload, 30000);
    window.addEventListener("focus", reload);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", reload);
    };
  }, []);
  const active =
    history?.invites.filter((i) => i.status === "active").length || 0;
  const reached = history && active >= history.limit;
  async function resolveLegacy(id: number, code?: string) {
    const replace = code === undefined;
    if (
      replace &&
      !confirm(
        "确认换新邀请码？已发出的原码将立即失效，到期时间和剩余额度保持不变。",
      )
    )
      return;
    ++seq.current;
    setPending(true);
    try {
      const result = await api(replace ? "invite-replace" : "invite-restore", {
        id,
        code,
        confirmed: replace,
      });
      ++seq.current;
      update(result);
      setRestoring(null);
      fail("");
      toast(replace ? "已换新，原码已失效" : "原码核对成功，已补录");
    } catch (e) {
      toast(errorText(e));
    } finally {
      setPending(false);
    }
  }
  async function copy(code: string, node: HTMLElement) {
    const selectCode = () => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    };
    try {
      if (navigator.clipboard) await navigator.clipboard.writeText(code);
      else {
        selectCode();
        if (!document.execCommand("copy")) throw new Error();
        window.getSelection()?.removeAllRanges();
      }
      toast("邀请码已复制");
    } catch {
      selectCode();
      toast("已选中邀请码，请手动复制");
    }
  }
  return (
    <section className="inviteHistory">
      <div className="row between">
        <div>
          <h3>邀请新用户</h3>
          <p>
            每个邀请码可使用一次，7 天内有效。
            {history &&
              `未使用 ${active} / ${history.limit}，还可生成 ${Math.max(0, history.limit - active)} 个。`}
          </p>
        </div>
        <button
          disabled={!history || pending || reached}
          onClick={() => refresh(true)}
        >
          <Plus />
          {reached ? "已达上限" : "生成邀请码"}
        </button>
      </div>
      {reached && (
        <p className="hint">现有邀请码被使用或过期后，可继续生成。</p>
      )}
      {error && (
        <p role="alert">
          {error}{" "}
          <button className="link" onClick={() => refresh()}>
            重试
          </button>
        </p>
      )}
      <h4>邀请码历史</h4>
      {history?.invites.length === 0 && (
        <p>暂无邀请码，生成后可在此查看和复制。</p>
      )}
      {history?.invites.slice(0, size).map((i) => (
        <div className="inviteItem" key={i.id}>
          <span className={"inviteState " + i.status}>
            {statusText[i.status]}
          </span>
          <div>
            {i.code ? (
              <div className="row inviteValue">
                <code aria-label="邀请码">{i.code}</code>
                {i.status === "active" && (
                  <button
                    className="link"
                    onClick={(e) =>
                      copy(
                        i.code,
                        e.currentTarget.previousElementSibling as HTMLElement,
                      )
                    }
                  >
                    <Copy />
                    复制
                  </button>
                )}
              </div>
            ) : i.status === "active" ? (
              <div className="legacyInvite">
                <div className="row">
                  <span>旧版未保存原码</span>
                  <button
                    className="link"
                    disabled={pending}
                    onClick={() =>
                      setRestoring(restoring === i.id ? null : i.id)
                    }
                  >
                    {restoring === i.id ? "取消补录" : "补录原码"}
                  </button>
                  <button
                    className="link"
                    disabled={pending}
                    onClick={() => resolveLegacy(i.id)}
                  >
                    换新码
                  </button>
                </div>
                {restoring === i.id && (
                  <form
                    className="row"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const code = String(
                        new FormData(e.currentTarget).get("code") || "",
                      ).trim();
                      if (code) resolveLegacy(i.id, code);
                    }}
                  >
                    <input
                      aria-label="原邀请码"
                      name="code"
                      required
                      autoComplete="off"
                      placeholder="粘贴原邀请码，核对后显示"
                    />
                    <button disabled={pending} type="submit">
                      核对并保存
                    </button>
                  </form>
                )}
              </div>
            ) : (
              <span>
                {i.suffix ? "旧版邀请码 · 尾号 " + i.suffix : "旧版未保存原码"}
              </span>
            )}
            <p className="inviteDates">
              <span>生成于 {date(i.created)}</span>
              <span>
                {i.used_at
                  ? (i.username ? i.username + " 于 " : "") +
                    date(i.used_at) +
                    " 使用"
                  : date(i.expires) +
                    (i.status === "expired" ? " 已过期" : " 到期")}
              </span>
            </p>
          </div>
        </div>
      ))}
      {history && history.invites.length > size && (
        <button className="link" onClick={() => show(size + 10)}>
          查看更多
        </button>
      )}
    </section>
  );
}

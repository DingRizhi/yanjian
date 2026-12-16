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
  async function copy(code: string, input: HTMLInputElement) {
    input.focus();
    input.select();
    try {
      if (navigator.clipboard) await navigator.clipboard.writeText(code);
      else if (!document.execCommand("copy")) throw new Error();
      toast("邀请码已复制");
    } catch {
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
              <div className="row">
                <input
                  readOnly
                  aria-label="邀请码"
                  value={i.code}
                  onFocus={(e) => e.target.select()}
                />
                <button
                  onClick={(e) =>
                    copy(
                      i.code,
                      e.currentTarget
                        .previousElementSibling as HTMLInputElement,
                    )
                  }
                >
                  <Copy />
                  复制
                </button>
              </div>
            ) : (
              <b>{i.suffix ? "•••• " + i.suffix : "旧版邀请码"}</b>
            )}
            <p>
              生成于 {date(i.created)}　
              {i.used_at
                ? (i.username ? i.username + " 于 " : "") +
                  date(i.used_at) +
                  " 使用"
                : date(i.expires) +
                  (i.status === "expired" ? " 已过期" : " 到期")}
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

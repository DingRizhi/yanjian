import { useState } from "react";
import { sources, ranks, type Feed } from "./core";

export function Advanced({
  feed,
  subscription = false,
}: {
  feed?: Feed;
  subscription?: boolean;
}) {
  const options = feed?.filters || {};
  const [chosen, choose] = useState(feed?.sources || ["arXiv"]);
  const [published, requirePublished] = useState(!!options.published);
  const [levels, setLevels] = useState<string[]>(options.ranks || []);
  function setPublished(value: boolean) {
    requirePublished(value);
    if (!value) {
      setLevels([]);
      return;
    }
    const indexed = chosen.filter((s) => s !== "arXiv");
    choose(
      indexed.length
        ? indexed
        : subscription
          ? ["PubMed", "OpenAlex"]
          : ["OpenAlex"],
    );
  }
  return (
    <>
      {subscription ? (
        <div className="row">
          {sources.map((s) => (
            <label className="check" key={s}>
              <input
                name="sources"
                type="checkbox"
                value={s}
                disabled={published && s === "arXiv"}
                checked={chosen.includes(s)}
                onChange={(e) =>
                  choose(
                    e.target.checked
                      ? [...chosen, s]
                      : chosen.filter((v) => v !== s),
                  )
                }
              />
              {s}
            </label>
          ))}
        </div>
      ) : (
        <select
          name="source"
          aria-label="来源"
          value={chosen[0]}
          onChange={(e) => choose([e.target.value])}
        >
          {sources.map((s) => (
            <option key={s} disabled={published && s === "arXiv"}>
              {s}
            </option>
          ))}
        </select>
      )}
      <details
        className="advanced"
        open={
          !!(
            options.published ||
            options.days ||
            options.retention ||
            (options.limit && options.limit !== 10)
          )
        }
      >
        <summary>
          {subscription ? "高级设置" : "高级检索"}
          <span>
            发表状态、期刊与会议分级{subscription ? "、过期清理" : ""}
          </span>
        </summary>
        <div className="stack">
          <label className="check">
            <input
              type="checkbox"
              name="published"
              checked={published}
              onChange={(e) => setPublished(e.target.checked)}
            />
            仅已发表
          </label>
          <div className="row">
            {Object.entries(ranks).map(([code, label]) => (
              <label className="check" key={code}>
                <input
                  type="checkbox"
                  name="ranks"
                  value={code}
                  checked={levels.includes(code)}
                  onChange={(e) => {
                    if (e.target.checked) setPublished(true);
                    setLevels(
                      e.target.checked
                        ? [...levels, code]
                        : levels.filter((v) => v !== code),
                    );
                  }}
                />
                {label}
              </label>
            ))}
          </div>
          <p className="hint">
            分级满足任一项即可。启用后仅查正式出版记录，跳过 arXiv。CCF A 按
            2026 版刊会名称匹配，会议需核实长文类型。SCIE 期刊按 2025
            年中科院大类或 JCR 任一学科 Q1 筛选。
          </p>
          <div className="pair">
            <label>
              检索范围
              <select name="days" defaultValue={options.days || 0}>
                {[0, 1, 7, 30, 90, 180, 365, 730].map((n) => (
                  <option key={n} value={n}>
                    {n ? "近 " + n + " 天" : "不限时间"}
                  </option>
                ))}
              </select>
            </label>
            <label>
              每个来源最多返回
              <input
                type="number"
                name="limit"
                required
                min={1}
                max={50}
                defaultValue={options.limit || 10}
              />
            </label>
          </div>
          {subscription && (
            <>
              <label>
                收件箱候选保留天数（0 为永久保留）
                <input
                  type="number"
                  name="retention"
                  min={0}
                  max={3650}
                  required
                  defaultValue={options.retention || 0}
                />
              </label>
              <p className="hint">
                从收到之日计时。仅清理各订阅均到期、仍未处理的候选。入库、收藏、已评分、在读、已读、已存
                PDF 或有笔记的论文均保留。
              </p>
            </>
          )}
        </div>
      </details>
    </>
  );
}

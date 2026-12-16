import { useState } from "react";
import { BookOpen, Check, ChevronDown, Star } from "lucide-react";
import { statuses } from "./core";

export const statusLabel = (value: string) =>
  value === "待读" ? "未读" : value;

export function ReadingStatus({
  value,
  change,
}: {
  value: string;
  change: (s: string) => void;
}) {
  return (
    <span className="readingStatus" data-status={value} title="更改阅读状态">
      {value === "已读" ? <Check /> : value === "在读" ? <BookOpen /> : <i />}
      {statusLabel(value)}
      <ChevronDown className="caret" />
      <select
        aria-label="阅读状态"
        value={value}
        onChange={(e) => change(e.target.value)}
      >
        {statuses.map((st) => (
          <option value={st} key={st}>
            {statusLabel(st)}
          </option>
        ))}
      </select>
    </span>
  );
}

export function Rating({
  value,
  change,
}: {
  value: number;
  change: (score: number) => Promise<boolean>;
}) {
  const [hover, preview] = useState(0);
  const [saving, setSaving] = useState(false);
  async function rate(n: number) {
    if (saving) return;
    setSaving(true);
    preview(0);
    try {
      await change(n === value ? 0 : n);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div
      className="rating"
      role="group"
      aria-label={value ? `个人评分 ${value} 星` : "个人评分，未评分"}
      onPointerLeave={() => preview(0)}
      aria-busy={saving}
    >
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          type="button"
          key={n}
          aria-label={`${n} 星`}
          aria-pressed={value === n}
          title={n === value ? `取消 ${n} 星评分` : `评为 ${n} 星`}
          className={n <= (hover || value) ? "lit" : ""}
          onPointerEnter={(e) => {
            if (e.pointerType === "mouse" && !saving) preview(n);
          }}
          onClick={() => rate(n)}
        >
          <Star fill={n <= (hover || value) ? "currentColor" : "none"} />
        </button>
      ))}
    </div>
  );
}

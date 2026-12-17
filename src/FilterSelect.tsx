import { useState, useEffect, useId, useRef, useLayoutEffect } from "react";
import { Check, ChevronDown } from "lucide-react";
type Option = [string, string];
export function FilterSelect({
  label,
  options,
  value,
  onChange,
  defaultValue = "",
}: {
  label: string;
  options: Option[];
  value: string;
  onChange: (v: string) => void;
  defaultValue?: string;
}) {
  const id = useId(),
    root = useRef<HTMLDivElement>(null),
    menu = useRef<HTMLDivElement>(null);
  const index = Math.max(
    0,
    options.findIndex(([v]) => v === value),
  );
  const [active, set] = useState(-1);
  const open = active >= 0;
  function choose(n: number) {
    if (options[n]) onChange(options[n][0]);
    set(-1);
  }
  useEffect(() => {
    if (!open) return;
    function outside(e: Event) {
      if (!root.current?.contains(e.target as Node)) set(-1);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  useLayoutEffect(() => {
    if (!open) return;
    function fit() {
      const box = root.current?.getBoundingClientRect(),
        list = menu.current;
      if (!box || !list) return;
      list.style.left =
        Math.max(
          10 - box.left,
          Math.min(0, innerWidth - box.left - list.offsetWidth - 10),
        ) + "px";
      list.style.maxHeight =
        Math.max(80, Math.min(330, innerHeight - box.bottom - 18)) + "px";
    }
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [open]);
  useLayoutEffect(() => {
    if (open)
      menu.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active, open]);
  return (
    <div ref={root} className="filterSelect">
      <button
        type="button"
        role="combobox"
        aria-label={label}
        title={label + " · " + options[index][1]}
        className={"filterTrigger" + (value !== defaultValue ? " applied" : "")}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-activedescendant={open ? id + "-" + active : undefined}
        onClick={() => set(open ? -1 : index)}
        onBlur={() => set(-1)}
        onKeyDown={(e) => {
          const n = options.length;
          if (e.key === "Escape") {
            set(-1);
            return;
          }
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            set(
              open
                ? (active + (e.key === "ArrowDown" ? 1 : -1) + n) % n
                : index,
            );
          } else if (open && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            choose(active);
          } else if (open && ["End", "Home"].includes(e.key)) {
            e.preventDefault();
            set(e.key === "Home" ? 0 : n - 1);
          }
        }}
      >
        <span>{value.startsWith("发表时间") ? value : options[index][1]}</span>
        <ChevronDown />
      </button>
      {open && (
        <div
          ref={menu}
          className="filterOptions"
          id={id}
          role="listbox"
          aria-label={label}
          onMouseDown={(e) => e.preventDefault()}
        >
          {options.map(([v, t], i) => (
            <div
              role="option"
              aria-selected={v === value}
              key={v}
              id={id + "-" + i}
              className={active === i ? "highlight" : ""}
              onClick={() => choose(i)}
            >
              {v === value ? <Check /> : <span />}
              <span>{t}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

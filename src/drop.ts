import { useEffect, useState, type DragEvent } from "react";
import type { Dialog, Paper } from "./core";
export function pdfError(file: File) {
  if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf")
    return "请选择 PDF 文件";
  if (!file.size) return "文件为空，请重新选择";
  if (file.size > 64 * 1024 * 1024) return "PDF 不能超过 64 MB";
  return "";
}

export function usePaperDrop(
  dialog: Dialog | null,
  edit: (d: Dialog) => void,
  toast: (s: string) => void,
) {
  const [target, set] = useState<number | null>(null);
  useEffect(() => {
    function protect(e: globalThis.DragEvent) {
      if (e.dataTransfer?.types.includes("Files")) {
        e.preventDefault();
        if (
          e.type === "drop" ||
          !(e.target as Element)?.closest?.("article[data-score]")
        )
          set(null);
      }
    }
    const clear = () => set(null);
    window.addEventListener("dragover", protect);
    window.addEventListener("drop", protect);
    window.addEventListener("dragend", clear);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("dragover", protect);
      window.removeEventListener("drop", protect);
      window.removeEventListener("dragend", clear);
      window.removeEventListener("blur", clear);
    };
  }, []);
  function events(p: Paper) {
    function hover(e: DragEvent) {
      if (dialog || !e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      set(p.id);
    }
    return {
      onDragEnter: hover,
      onDragOver: hover,
      onDragLeave(e: DragEvent) {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          set((id) => (id === p.id ? null : id));
      },
      onDrop(e: DragEvent) {
        if (dialog || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        set(null);
        const files = e.dataTransfer.files;
        if (files.length !== 1) {
          toast("每次请只拖入一份 PDF");
          return;
        }
        const file = files[0],
          error = pdfError(file);
        if (error) {
          toast(error);
          return;
        }
        edit({ kind: "upload", id: p.id, file });
      },
    };
  }
  return { target, events };
}

import { useEffect, useRef, useState } from "react";
import { ExternalLink, X } from "lucide-react";
import { api, errorText } from "./core";

type Preview = { src: string; caption: string; number: string; page: number };
export function MethodFigure({ id }: { id: number }) {
  const [figure, set] = useState<Preview | null>(null);
  const [message, report] = useState("正在从 PDF 查找方法图…");
  const viewer = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    let live = true;
    api("figure", { id })
      .then(({ figure }) => {
        if (!live) return;
        if (figure) set(figure);
        else report("前 12 页未识别出明确的方法图，可打开 PDF 查看。");
      })
      .catch((e) => {
        if (live) report(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [id]);
  if (!figure) return <p className="muted">{message}</p>;
  return (
    <figure className="methodPreview">
      <div className="row between">
        <b>方法图候选 · 图 {figure.number}</b>
        <a
          href={"/pdf/" + id + "#page=" + figure.page}
          target="_blank"
          rel="noreferrer"
        >
          原文第 {figure.page} 页 <ExternalLink />
        </a>
      </div>
      <button
        className="figureZoom"
        onClick={() => viewer.current?.showModal()}
        title="点击放大方法图"
      >
        <img src={figure.src} alt={figure.caption} />
      </button>
      <figcaption>{figure.caption}</figcaption>
      <dialog
        ref={viewer}
        aria-label="放大方法图"
        onClick={(e) => {
          if (e.target === viewer.current) viewer.current?.close();
        }}
      >
        <div className="row between">
          <b>
            图 {figure.number} · 第 {figure.page} 页
          </b>
          <button
            className="icon"
            title="关闭大图"
            onClick={() => viewer.current?.close()}
          >
            <X />
          </button>
        </div>
        <img src={figure.src} alt={figure.caption} />
        <figcaption>{figure.caption}</figcaption>
      </dialog>
    </figure>
  );
}

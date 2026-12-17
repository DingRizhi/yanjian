import { useEffect, useRef, useState } from "react";
import { ExternalLink, X, Languages } from "lucide-react";
import { api, errorText, type Paper, type Run } from "./core";

type Preview = { src: string; caption: string; number: string; page: number };
export function MethodFigure({
  paper,
  job,
  configured,
  run,
  refresh,
  go,
}: {
  paper: Paper;
  job?: string;
  configured: boolean;
  run: Run;
  refresh: () => void;
  go: (page: string) => void;
}) {
  const { id, caption_zh: zh, file_version: version } = paper;
  const [original, showOriginal] = useState(false);
  const [sending, send] = useState(false);
  const [figure, set] = useState<Preview | null>(null);
  const [message, report] = useState("正在从 PDF 查找方法图…");
  const viewer = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    let live = true;
    api("figure", { id, auto_caption: true })
      .then(({ figure, queued }) => {
        if (queued) refresh();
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
  const pending = sending || job === "queued" || job === "running";
  const caption = (
    <figcaption className={zh && !original ? "translatedCaption" : ""}>
      {zh && !original ? zh : figure.caption}
    </figcaption>
  );
  const controls = (
    <div className="row captionTools">
      {zh && (
        <button className="link" onClick={() => showOriginal(!original)}>
          {original ? "查看中文图注" : "查看图注原文"}
        </button>
      )}
      {pending ? (
        <span role="status">
          {job === "queued" ? "图注翻译排队中…" : "正在翻译图注…"}
        </span>
      ) : job === "paused" ? (
        <button className="link" onClick={() => go("后台任务")}>
          翻译已暂停 · 查看任务
        </button>
      ) : !configured ? (
        <button className="link" onClick={() => go("模型管理")}>
          配置摘要翻译模型
        </button>
      ) : (
        <button
          className="link"
          title="使用摘要翻译模型，仅发送图注文本"
          onClick={async () => {
            send(true);
            try {
              if (await run("caption", { id, version })) showOriginal(false);
            } finally {
              send(false);
            }
          }}
        >
          <Languages />
          {job === "failed"
            ? "翻译失败 · 重试"
            : zh
              ? "重新翻译图注"
              : "翻译图注"}
        </button>
      )}
    </div>
  );
  return (
    <figure className="methodPreview">
      <div className="row between">
        <div className="row">
          <b>方法图候选 · 图 {figure.number}</b>
          {controls}
        </div>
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
      {caption}
      <dialog
        ref={viewer}
        aria-label="放大方法图"
        onClick={(e) => {
          if (e.target === viewer.current) viewer.current?.close();
        }}
      >
        <div className="row between">
          <div className="row">
            <b>
              图 {figure.number} · 第 {figure.page} 页
            </b>
            {controls}
          </div>
          <button
            className="icon"
            title="关闭大图"
            onClick={() => viewer.current?.close()}
          >
            <X />
          </button>
        </div>
        <img src={figure.src} alt={figure.caption} />
        {caption}
      </dialog>
    </figure>
  );
}

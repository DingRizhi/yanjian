"""On-demand method-figure preview from the original PDF. No model or network."""

import base64
from functools import lru_cache
import re
import shutil
import subprocess
import tempfile
from xml.etree.ElementTree import ParseError
from defusedxml import ElementTree as ET
from defusedxml.common import DefusedXmlException

CAPTION = re.compile(r"^(?:fig(?:ure)?\.?\s*|图\s*)(\d{1,3})\s*[.:：|–—-]\s*(.+)", re.I)
METHOD = re.compile(
    r"\b(?:overview|architectures?|framework|pipelines?|workflow|schematic|flowchart)\b|架构|框架|流程图|总览",
    re.I,
)
OTHER = re.compile(
    r"\b(?:ablation|comparison|results|examples|visualization|analysis|existing methods|baseline|failure cases)\b|消融|对比|结果",
    re.I,
)


def poppler(args, limit):
    # Bound external parsing of untrusted PDFs in a separate process.
    with tempfile.TemporaryFile() as output:
        subprocess.run(
            [
                "prlimit",
                "--as=1073741824",
                "--cpu=8",
                "--fsize=" + str(limit),
                "--",
                *args,
            ],
            check=True,
            timeout=12,
            stdout=output,
            stderr=subprocess.DEVNULL,
            stdin=subprocess.DEVNULL,
            env={"PATH": "/usr/local/bin:/usr/bin:/bin", "LANG": "C.UTF-8"},
        )
        output.seek(0)
        return output.read(limit)


def candidates(xml):
    root = ET.fromstring(re.sub(rb"[\x00-\x08\x0b\x0c\x0e-\x1f]", b"", xml))
    for number, page in enumerate(root.findall(".//{*}page"), 1):
        width, height = float(page.get("width")), float(page.get("height"))
        if not (100 <= width <= 3000 and 100 <= height <= 3000):
            continue
        blocks = []
        for b in page.findall(".//{*}block"):
            text = " ".join(" ".join(b.itertext()).split())
            x, y, r, bottom = [
                float(b.get(k)) for k in ("xMin", "yMin", "xMax", "yMax")
            ]
            blocks.append((x, y, r, bottom, text))
        for x, y, r, _, text in blocks:
            match = CAPTION.match(text)
            if not match or not 0 < x < r <= width or not 0 < y < height:
                continue
            lead = match[2][:180]
            score = 5 * bool(METHOD.search(lead)) + 3 * bool(METHOD.search(lead[:40]))
            score += 2 * bool(re.search(r"\b(our|proposed|overall)\b", lead, re.I))
            score -= 7 * bool(OTHER.search(lead[:90]))
            if score < 5:
                continue
            # A caption confined to one column should not include the adjacent body text.
            left, right = 0.045 * width, 0.955 * width
            if r < width * 0.51:
                right = width * 0.5
            elif x > width * 0.49:
                left = width * 0.5
            top = 0.045 * height
            for bx, by, br, bb, body in blocks:
                if (
                    bb < y
                    and bx < right
                    and br > left
                    and (len(body) > 180 or CAPTION.match(body))
                ):
                    top = max(top, bb + 2)
            if y - top < height * 0.08:
                continue
            scale = 2100 / max(width, height)
            crop = [round(t * scale) for t in (left, top, right - left, y - top - 1)]
            yield score, number, match[1], text[:360], crop


@lru_cache(maxsize=16)
def extract(path):
    if not all(shutil.which(t) for t in ("pdftoppm", "pdftotext", "prlimit")):
        raise ValueError("服务器缺少 PDF 预览工具")
    try:
        xml = poppler(
            ["pdftotext", "-l", "12", "-bbox-layout", path, "-"], 16 * 1024 * 1024
        )
        best = max(candidates(xml), key=lambda row: row[0], default=None)
        if not best:
            return None
        _, page, num, caption, (x, y, w, h) = best
        png = poppler(
            [
                "pdftoppm",
                "-f",
                str(page),
                "-l",
                str(page),
                "-singlefile",
                "-scale-to",
                "2100",
                "-x",
                str(x),
                "-y",
                str(y),
                "-W",
                str(w),
                "-H",
                str(h),
                "-png",
                path,
            ],
            5 * 1024 * 1024,
        )
        if not png.startswith(b"\x89PNG"):
            return None
        return dict(
            page=page,
            number=num,
            caption=caption,
            src="data:image/png;base64," + base64.b64encode(png).decode("ascii"),
        )
    except (
        OSError,
        subprocess.SubprocessError,
        ParseError,
        DefusedXmlException,
        TypeError,
        ValueError,
    ):
        return None

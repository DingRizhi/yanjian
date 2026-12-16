"""Match publication venues against server-local, versioned directory snapshots."""

import csv
import re
from functools import lru_cache
from django.conf import settings

FILES = {"ccf": "CCF2026", "cas": "FQBJCR2025", "jcr": "JCR2025"}


def options(data):
    ranks = data.get("ranks", [])
    if not isinstance(ranks, list) or any(r not in FILES for r in ranks):
        raise ValueError("不支持该分级")
    missing = [
        FILES[r] for r in ranks if not (settings.DATA / (FILES[r] + ".csv")).exists()
    ]
    if missing:
        raise ValueError("服务器缺少分区目录：" + "、".join(missing))
    values = {"published": bool(data.get("published") or ranks), "ranks": ranks}
    for key, default, low, high in [
        ("limit", 10, 1, 50),
        ("days", 0, 0, 3650),
        ("retention", 0, 0, 3650),
    ]:
        n = int(data.get(key, default))
        if not low <= n <= high:
            raise ValueError(f"请输入 {low} 到 {high} 之间的天数或条数")
        values[key] = n
    return values


def normalize(text):
    return re.sub(r"[^a-z0-9]", "", text.casefold().replace("&", "and"))


@lru_cache(maxsize=1)
def catalog():
    journals = {}
    conferences = set()
    for code, stem in FILES.items():
        path = settings.DATA / (stem + ".csv")
        if not path.is_file():
            continue
        with path.open(encoding="utf-8-sig", newline="") as f:
            for row in csv.DictReader(f):
                name = normalize(row["Journal"])
                if not name:
                    continue
                if code == "ccf":
                    if row["CCF推荐类型"].strip() != "A类":
                        continue
                    if "会议" in row["CCF推荐类别（国际学术刊物/会议）"]:
                        conferences.add(name)
                        continue
                elif "SCIE" not in row["Web of Science"]:
                    continue
                elif code == "cas" and not row["大类分区"].strip().startswith("1"):
                    continue
                elif code == "jcr" and not any(
                    row.get(f"IF Quartile(2025)_{i}") == "Q1" for i in range(1, 7)
                ):
                    continue
                journals.setdefault(name, set()).add(code)
                for field in ["ISSN", "EISSN", "ISSN/EISSN"]:
                    for issn in row.get(field, "").split("/"):
                        if re.fullmatch(r"\d{4}-\d{3}[\dXx]", issn):
                            journals.setdefault(issn.upper(), set()).add(code)
    return journals, conferences


def grades(source, issns=()):
    journals, conferences = catalog()
    name = normalize(source)
    tags = set(journals.get(name, ()))
    for issn in issns:
        tags.update(journals.get(issn.upper(), ()))
    if re.search(
        r"\b(workshops?|findings|companion|short papers?|demos?|posters?|tutorials?)\b",
        source,
        re.I,
    ):
        return []
    venue = re.sub(r"\b(19|20)\d\d\b|\b\d+(st|nd|rd|th)\b|\([A-Z0-9 -]+\)", " ", source)
    venue = re.sub(r"^(proceedings of (the )?|the )", "", venue.strip(), flags=re.I)
    normalized = normalize(venue)
    if normalized in conferences or normalized in {
        "ieeecvfconferenceoncomputervisionandpatternrecognition",
        "ieeeconferenceoncomputervisionandpatternrecognition",
        "ieeecvfinternationalconferenceoncomputervision",
        "ieeeinternationalconferenceoncomputervision",
        "advancesinneuralinformationprocessingsystems",
        "annualmeetingoftheassociationforcomputationallinguistics",
    }:
        tags.add("ccf")
    return sorted(tags)

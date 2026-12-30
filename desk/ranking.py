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
    if data.get("title_abstract"):
        values["title_abstract"] = True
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


def venue_info(kind, issns=()):
    """Only store source identifiers, never client-provided metrics."""
    if kind not in ("journal", "conference"):
        return {}
    ids = []
    if kind == "journal" and isinstance(issns, (list, tuple)):
        ids = sorted(
            {
                v.upper()
                for v in issns
                if isinstance(v, str) and re.fullmatch(r"\d{4}-\d{3}[\dXx]", v)
            }
        )[:8]
    return {"kind": kind, "issns": ids}


def index_unique(index, key, value):
    # Conflicting normalized titles are not reliable lookup keys.
    if index.setdefault(key, value) != value:
        index[key] = None


@lru_cache(maxsize=1)
def catalog():
    journals, conferences, levels, factors, titles = {}, {}, {}, {}, {}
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
                    level = row["CCF推荐类型"].strip().removesuffix("类")
                    if level in ("A", "B", "C"):
                        conference = "会议" in row["CCF推荐类别（国际学术刊物/会议）"]
                        index_unique(conferences if conference else levels, name, level)
                    continue
                ids = venue_info(
                    "journal",
                    [
                        v.strip()
                        for k in ("ISSN", "EISSN", "ISSN/EISSN")
                        for v in row.get(k, "").split("/")
                    ],
                )["issns"]
                keys = [name, *ids]
                if code == "jcr":
                    for issn in ids:
                        index_unique(titles, issn, name)
                    factor = row.get("IF(2025)", "").strip()
                    if re.fullmatch(r"<?\d+(?:\.\d+)?", factor):
                        for key in keys:
                            index_unique(factors, key, factor)
                if "SCIE" not in row["Web of Science"]:
                    continue
                if code == "cas" and not row["大类分区"].strip().startswith("1"):
                    continue
                if code == "jcr" and not any(
                    row.get(f"IF Quartile(2025)_{i}") == "Q1" for i in range(1, 7)
                ):
                    continue
                for key in keys:
                    journals.setdefault(key, set()).add(code)
    return journals, conferences, levels, factors, titles


def conference_level(source, conferences):
    venue = re.sub(r"\b(19|20)\d\d\b|\b\d+(st|nd|rd|th)\b|\([A-Z0-9 -]+\)", " ", source)
    venue = re.sub(r"^(proceedings of (the )?|the )", "", venue.strip(), flags=re.I)
    normalized = normalize(venue)
    if normalized in {
        "ieeecvfconferenceoncomputervisionandpatternrecognition",
        "ieeeconferenceoncomputervisionandpatternrecognition",
        "ieeecvfinternationalconferenceoncomputervision",
        "ieeeinternationalconferenceoncomputervision",
        "advancesinneuralinformationprocessingsystems",
        "annualmeetingoftheassociationforcomputationallinguistics",
    }:
        return "A"
    return conferences.get(normalize(source)) or conferences.get(normalized)


def publication_info(source, venue):
    """Resolve display metrics separately from the three opt-in rank filters."""
    if re.search(
        r"\b(workshops?|findings|companion|short papers?|demos?|posters?|tutorials?)\b",
        source,
        re.I,
    ):
        return [], {}
    journals, conferences, levels, factors, titles = catalog()
    kind = venue.get("kind")
    level = conference_level(source, conferences) if kind != "journal" else None
    tags, metrics = set(), {}
    if kind != "conference" and not level:
        name = normalize(source)
        ids = venue.get("issns", [])
        matched = {titles[i] for i in ids if titles.get(i)}
        if len(matched) > 1:
            return [], {}
        canonical = next(iter(matched), name)
        level = levels.get(canonical) or levels.get(name)
        for key in [*ids, canonical, name]:
            tags.update(journals.get(key, ()))
        factor = next(
            (factors[i] for i in ids if factors.get(i)), factors.get(canonical)
        )
        if factor:
            metrics.update(impact_factor=factor, year=2025)
    if level:
        metrics["ccf"] = level
        if level == "A":
            tags.add("ccf")
    return sorted(tags), metrics


def publication_fields(name, formal, kind, issns=()):
    venue = venue_info(kind, issns) if formal else {}
    return dict(
        published=formal,
        venue=venue,
        ranks=publication_info(name, venue)[0] if formal else [],
    )

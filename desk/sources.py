"""Metadata adapters. Only fixed upstreams receive search terms."""

import html
import re
from datetime import timedelta
from django.utils import timezone
from .ranking import publication_fields
from urllib.parse import quote
import requests
from defusedxml import ElementTree as ET


def get(url, **params):
    r = requests.get(
        url,
        params=params,
        timeout=(7, 20),
        headers={"User-Agent": "Yanjian/0.1 (https://github.com/DingRizhi/yanjian)"},
    )
    r.raise_for_status()
    return r


def clean(value):
    return " ".join(html.unescape(re.sub("<[^>]+>", " ", value or "")).split())


def query_expression(query, source, title_abstract=False):
    """Keep Boolean groups intact and make adjacent terms an implicit AND."""
    if title_abstract and any(c in query for c in ",:|"):
        raise ValueError(
            "标题和摘要检索请用 AND、OR 连接关键词，不使用英文逗号、冒号或竖线"
        )
    parts = []
    depth = 0
    need_term = True
    for token in re.findall(r'"[^"]*"|[()]|[^\s"()]+|"', query):
        if token in ("AND", "OR", ")"):
            if need_term or (token == ")" and not depth):
                raise ValueError("请检查检索词的括号和 AND、OR 的位置")
            if token == ")":
                depth -= 1
            else:
                need_term = True
            parts.append(token)
            continue
        if not need_term:
            parts.append("AND")
        if token == "(":
            depth += 1
            need_term = True
        else:
            if not token.strip('"').strip():
                raise ValueError("请检查检索词中的英文双引号")
            need_term = False
            if source == "arXiv":
                token = (
                    f"(ti:{token} OR abs:{token})" if title_abstract else "all:" + token
                )
            elif source == "PubMed":
                token += "[tiab]"
        parts.append(token)
    if need_term or depth:
        raise ValueError("请补全检索词并检查括号是否成对")
    return " ".join(parts).replace("( ", "(").replace(" )", ")")


def arxiv(
    query, by_id=False, limit=10, since=None, published=False, title_abstract=False
):
    opts = (
        {"id_list": query}
        if by_id
        else {
            "search_query": query_expression(query, "arXiv", title_abstract),
            "sortBy": "submittedDate",
            "sortOrder": "descending",
        }
    )
    if since and not by_id:
        opts["search_query"] = (
            f"({opts['search_query']}) AND "
            f"submittedDate:[{since:%Y%m%d}0000 TO {timezone.localdate():%Y%m%d}2359]"
        )
    root = ET.fromstring(
        get("https://export.arxiv.org/api/query", max_results=limit, **opts).content
    )
    result = []
    for item in root.findall("{*}entry"):
        ident = re.sub(r"v\d+$", "", item.findtext("{*}id").split("/abs/")[-1])
        if not re.fullmatch(r"\d{4}\.\d{4,5}|[\w.-]+/\d{7}", ident):
            continue
        result.append(
            dict(
                title=clean(item.findtext("{*}title")),
                abstract=clean(item.findtext("{*}summary")),
                authors=", ".join(
                    n.text for n in item.findall("{*}author/{*}name") if n.text
                ),
                date=item.findtext("{*}published", "")[:10],
                doi=item.findtext("{*}doi", ""),
                source="arXiv",
                url="https://arxiv.org/abs/" + ident,
                pdf="https://arxiv.org/pdf/" + ident,
            )
        )
    return result


def openalex(query, limit=10, since=None, published=False, title_abstract=False):
    filters = ["to_publication_date:" + timezone.localdate().isoformat()]
    if since:
        filters.append("from_publication_date:" + since.isoformat())
    if published:
        filters.extend(
            [
                "type:article|review",
                "primary_location.source.type:journal|conference",
                "is_retracted:false",
            ]
        )
    if title_abstract:
        filters.append(
            "title_and_abstract.search:" + query_expression(query, "OpenAlex", True)
        )
    items = get(
        "https://api.openalex.org/works",
        search=None if title_abstract else query,
        per_page=limit,
        filter=",".join(filters),
        sort="publication_date:desc",
    ).json()["results"]
    result = []
    for item in items:
        words = item.get("abstract_inverted_index") or {}
        abstract = " ".join(
            w
            for _, w in sorted(
                (p, w) for w, positions in words.items() for p in positions
            )
        )
        place = item.get("primary_location") or {}
        venue = place.get("source") or {}
        formal = (
            item.get("type") in ("article", "review")
            and not item.get("is_retracted")
            and venue.get("type") in ("journal", "conference")
            and (
                place.get("is_published") is True
                or place.get("version") == "publishedVersion"
            )
        )
        name = venue.get("display_name") or "OpenAlex"
        result.append(
            dict(
                title=item.get("title") or "",
                abstract=abstract,
                authors=", ".join(
                    a["author"]["display_name"]
                    for a in item["authorships"]
                    if a["author"].get("display_name")
                ),
                date=item.get("publication_date") or "",
                doi=(item.get("doi") or "").removeprefix("https://doi.org/"),
                source=name,
                **publication_fields(
                    name, formal, venue.get("type"), venue.get("issn")
                ),
                url=place.get("landing_page_url") or item["id"],
                pdf=(item.get("best_oa_location") or {}).get("pdf_url")
                or next(
                    (
                        loc["pdf_url"]
                        for loc in item.get("locations") or []
                        if loc.get("is_oa") and loc.get("pdf_url")
                    ),
                    "",
                ),
            )
        )
    return result


def pubmed(query, limit=10, since=None, published=False, title_abstract=False):
    if title_abstract:
        query = query_expression(query, "PubMed", True)
    base = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/"
    ids = get(
        base + "esearch.fcgi",
        db="pubmed",
        term=f"({query}) NOT preprint[pt]" if published else query,
        retmode="json",
        retmax=limit,
        sort="pub date",
        **(
            {
                "datetype": "pdat",
                "mindate": since.strftime("%Y/%m/%d"),
                "maxdate": timezone.localdate().strftime("%Y/%m/%d"),
            }
            if since
            else {}
        ),
    ).json()["esearchresult"]["idlist"]
    if not ids:
        return []
    data = get(base + "efetch.fcgi", db="pubmed", id=",".join(ids), retmode="xml")
    result = []
    for entry in ET.fromstring(data.content).findall("PubmedArticle"):
        a = entry.find("./MedlineCitation/Article")
        pmid = entry.findtext(".//PMID")
        pmc = entry.findtext(".//ArticleId[@IdType='pmc']")
        types = {node.text for node in a.findall("PublicationTypeList/PublicationType")}
        name = a.findtext("Journal/Title", "PubMed")
        status = entry.findtext("./PubmedData/PublicationStatus", "")
        formal = (
            status in ("ppublish", "epublish", "aheadofprint")
            and bool(
                types
                & {"Journal Article", "Review", "Systematic Review", "Meta-Analysis"}
            )
            and not types
            & {
                "Preprint",
                "Retracted Publication",
                "Retraction of Publication",
                "Published Erratum",
            }
        )
        ids = [a.findtext("Journal/ISSN", ""), entry.findtext(".//ISSNLinking", "")]
        result.append(
            dict(
                title="".join(a.find("ArticleTitle").itertext()),
                authors=", ".join(
                    (
                        n.findtext("ForeName", "") + " " + n.findtext("LastName", "")
                    ).strip()
                    for n in a.findall("AuthorList/Author")
                ),
                abstract=" ".join(
                    "".join(n.itertext()) for n in a.findall("Abstract/AbstractText")
                ),
                date=a.findtext(".//PubDate/Year", ""),
                doi=entry.findtext(".//ArticleId[@IdType='doi']", ""),
                source=name,
                **publication_fields(name, formal, "journal", ids),
                url=f"https://pubmed.ncbi.nlm.nih.gov/{pmid}/",
                pdf=f"https://pmc.ncbi.nlm.nih.gov/articles/{pmc}/pdf/" if pmc else "",
            )
        )
    return result


def lookup(identifier):
    match = re.search(
        r"(?:^|arxiv\.org/(?:pdf|abs)/|arxiv:|10\.48550/arxiv\.)(\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?/?$",
        identifier,
        re.I,
    )
    if match:
        papers = arxiv(match[1], True)
        if not papers:
            raise ValueError("未找到该 arXiv 编号")
        return papers[0]
    doi = re.sub(r"^(?:https?://(?:dx\.)?doi.org/|doi:\s*)", "", identifier, flags=re.I)
    if not re.fullmatch(r"10\.\d{4,9}/\S+", doi):
        raise ValueError("请输入 DOI、arXiv 编号或对应链接。其他来源可手动填写。")
    m = get("https://api.crossref.org/works/" + quote(doi, safe="/")).json()["message"]
    venue = (m.get("container-title") or ["Crossref"])[0]
    formal = m.get("type") in ("journal-article", "proceedings-article") and bool(
        m.get("published-online") or m.get("published-print") or m.get("published")
    )
    return dict(
        title=clean(m["title"][0]),
        authors=", ".join(
            (a.get("given", "") + " " + a.get("family", "")).strip()
            for a in m.get("author", [])
        ),
        abstract=clean(m.get("abstract")),
        date="-".join(str(x).zfill(2) for x in m["published"]["date-parts"][0]),
        source=venue,
        **publication_fields(
            venue,
            formal,
            "journal" if m.get("type") == "journal-article" else "conference",
            m.get("ISSN"),
        ),
        doi=doi,
        url="https://doi.org/" + doi,
        pdf=next(
            (
                x["URL"]
                for x in m.get("link", [])
                if x.get("content-type") == "application/pdf"
            ),
            "",
        ),
    )


SOURCES = {"arXiv": arxiv, "OpenAlex": openalex, "PubMed": pubmed}


def search(source, query, filters):
    published = filters.get("published", False)
    if source == "arXiv" and published:
        return []
    days = filters.get("days", 0)
    since = timezone.localdate() - timedelta(days=days - 1) if days else None
    ranks = set(filters.get("ranks", []))
    limit = filters.get("limit", 10)
    rows = SOURCES[source](
        query,
        limit=100 if ranks else limit,
        since=since,
        published=published,
        title_abstract=filters.get("title_abstract", False),
    )
    return [
        p
        for p in rows
        if (not published or p.get("published"))
        and (not ranks or ranks.intersection(p.get("ranks", [])))
    ][:limit]

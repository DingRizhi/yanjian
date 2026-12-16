"""Metadata adapters. Only fixed upstreams receive search terms."""

import html
import re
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


def arxiv(query, by_id=False):
    terms = re.findall(r'"[^"]+"|\S+', query)
    opts = (
        {"id_list": query}
        if by_id
        else {
            "search_query": " AND ".join("all:" + term for term in terms),
            "sortBy": "submittedDate",
            "sortOrder": "descending",
        }
    )
    root = ET.fromstring(
        get("https://export.arxiv.org/api/query", max_results=10, **opts).content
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


def openalex(query):
    items = get(
        "https://api.openalex.org/works",
        search=query,
        per_page=10,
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
                source=(place.get("source") or {}).get("display_name") or "OpenAlex",
                url=place.get("landing_page_url") or item["id"],
                pdf=(item.get("best_oa_location") or {}).get("pdf_url") or "",
            )
        )
    return result


def pubmed(query):
    base = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/"
    ids = get(
        base + "esearch.fcgi",
        db="pubmed",
        term=query,
        retmode="json",
        retmax=10,
        sort="pub date",
    ).json()["esearchresult"]["idlist"]
    if not ids:
        return []
    data = get(base + "efetch.fcgi", db="pubmed", id=",".join(ids), retmode="xml")
    result = []
    for entry in ET.fromstring(data.content).findall("PubmedArticle"):
        a = entry.find("./MedlineCitation/Article")
        pmid = entry.findtext(".//PMID")
        pmc = entry.findtext(".//ArticleId[@IdType='pmc']")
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
                source=a.findtext("Journal/Title", "PubMed"),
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
    return dict(
        title=clean(m["title"][0]),
        authors=", ".join(
            (a.get("given", "") + " " + a.get("family", "")).strip()
            for a in m.get("author", [])
        ),
        abstract=clean(m.get("abstract")),
        date="-".join(str(x).zfill(2) for x in m["published"]["date-parts"][0]),
        source=(m.get("container-title") or ["Crossref"])[0],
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

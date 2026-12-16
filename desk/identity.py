"""Stable per-account identifiers for subscription deduplication."""

import hashlib
import re
import unicodedata


def digests_v1(data):
    keys = set()
    title = unicodedata.normalize("NFKC", data.get("title", "")).casefold()
    title = re.sub(r"[\W_]+", "", title)
    if title:
        keys.add("title:" + title)
    doi = re.sub(
        r"^(?:https?://(?:dx\.)?doi\.org/|doi:\s*)",
        "",
        data.get("doi", "").strip().casefold(),
    )
    if doi:
        keys.add("doi:" + doi)
    for value in (doi, data.get("url", ""), data.get("pdf", "")):
        match = re.match(
            r"(?:https?://(?:www\.|export\.)?arxiv\.org/(?:abs|pdf)/|10\.48550/arxiv\.|arxiv:\s*)"
            r"(\d{4}\.\d{4,5}|[\w.-]+/\d{7})(?:v\d+)?(?:\.pdf)?(?:[/?#]|$)",
            value.strip().casefold(),
        )
        if match:
            keys.add("arxiv:" + match.group(1))
    return {hashlib.sha256(key.encode()).hexdigest() for key in keys}


def remember(paper, data, *, manual=False):
    from .models import PaperKey

    digests = digests_v1(data)
    existing = PaperKey.objects.filter(owner_id=paper.owner_id, digest__in=digests)
    if manual:
        existing.filter(paper=None).update(paper=paper)
    missing = digests - set(existing.values_list("digest", flat=True))
    PaperKey.objects.bulk_create(
        [PaperKey(owner_id=paper.owner_id, paper=paper, digest=d) for d in missing],
        ignore_conflicts=True,
    )

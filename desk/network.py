"""Pin DNS for user-supplied URLs and validate each redirect independently."""

import base64
import hashlib
import ipaddress
import json
import socket
from urllib.parse import urljoin, urlsplit

import urllib3
from cryptography.fernet import Fernet
from django.conf import settings

cipher = Fernet(
    base64.urlsafe_b64encode(
        hashlib.sha256(("model-key:" + settings.SECRET_KEY).encode()).digest()
    )
)
MAX_PDF = 64 * 1024 * 1024


def request(url, payload=None, key="", redirects=4):
    parts = urlsplit(url)
    host = parts.hostname
    local = (
        payload is not None
        and settings.LOCAL_MODEL_URL
        and url == settings.LOCAL_MODEL_URL + "/chat/completions"
    )
    if (
        not host
        or parts.username
        or parts.password
        or parts.scheme not in ("http", "https")
        or "\\" in url
    ):
        raise ValueError("无效链接")
    if payload is not None and not local and parts.scheme != "https":
        raise ValueError("外部模型必须通过 HTTPS 连接")
    port = parts.port or (443 if parts.scheme == "https" else 80)
    addresses = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    address = addresses[0][4][0]
    ip = ipaddress.ip_address(address)
    if not local and (
        not ip.is_global or ip.is_multicast or getattr(ip, "ipv4_mapped", None)
    ):
        raise ValueError("仅支持公网地址或管理员指定的本地模型")
    headers = {
        "Host": parts.netloc,
        "User-Agent": "Yanjian/0.1",
        "Accept-Encoding": "identity",
    }
    body = None
    if payload is not None:
        body = json.dumps(payload).encode()
        headers["Content-Type"] = "application/json"
        if key:
            headers["Authorization"] = "Bearer " + key
    if parts.scheme == "https":
        pool = urllib3.HTTPSConnectionPool(
            address, port, server_hostname=host, assert_hostname=host
        )
    else:
        pool = urllib3.HTTPConnectionPool(address, port)
    path = parts.path or "/"
    if parts.query:
        path += "?" + parts.query
    with pool:
        res = pool.urlopen(
            "POST" if body else "GET",
            path,
            headers=headers,
            body=body,
            redirect=False,
            retries=False,
            timeout=urllib3.Timeout(connect=8, read=100),
            preload_content=False,
        )
        try:
            if (
                payload is None
                and res.status in (301, 302, 303, 307, 308)
                and redirects
            ):
                return request(
                    urljoin(url, res.headers["Location"]), redirects=redirects - 1
                )
            if res.status != 200:
                raise ValueError(f"上游返回 HTTP {res.status}，请检查地址、权限或配额")
            limit = MAX_PDF if payload is None else 2 * 1024 * 1024
            data = res.read(limit + 1, decode_content=False)
            if len(data) > limit:
                raise ValueError("响应过大，PDF 上限 64 MB")
            return data
        finally:
            res.close()


def chat(provider, instruction, content):
    key = cipher.decrypt(provider.key.encode()).decode() if provider.key else ""
    body = {
        "model": provider.model,
        "messages": [
            {"role": "system", "content": instruction},
            {"role": "user", "content": content},
        ],
    }
    data = request(provider.url + "/chat/completions", body, key)
    try:
        result = json.loads(data)
        output = result["choices"][0]["message"]["content"].strip()
        if not output:
            raise KeyError
        return output, int((result.get("usage") or {}).get("total_tokens", 0))
    except (KeyError, IndexError, ValueError, TypeError, AttributeError):
        raise ValueError("模型需返回 OpenAI Chat Completions 兼容的文本响应") from None

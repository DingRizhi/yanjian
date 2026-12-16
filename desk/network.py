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
    try:
        return send(url, payload, key, redirects)
    except socket.gaierror:
        raise ValueError(
            "服务器无法解析域名，请检查服务地址或服务器的 DNS 和代理。"
        ) from None
    except urllib3.exceptions.SSLError:
        raise ValueError("无法验证 HTTPS 证书，请检查服务域名和证书。") from None
    except urllib3.exceptions.ReadTimeoutError:
        raise ValueError("等待服务响应超时，请稍后重试。") from None
    except urllib3.exceptions.HTTPError:
        raise ValueError("无法连接服务，请检查服务器网络、代理和端口。") from None


def send(url, payload, key, redirects):
    parts = urlsplit(url)
    host = parts.hostname
    local = (
        payload is not None
        and settings.LOCAL_MODEL_URL
        and (
            url == settings.LOCAL_MODEL_URL + "/chat/completions"
            or (
                settings.LOCAL_OLLAMA_MODEL
                and url == settings.LOCAL_MODEL_URL.removesuffix("/v1") + "/api/chat"
            )
        )
    )
    if (
        local
        and settings.LOCAL_OLLAMA_MODEL
        and payload.get("model") != settings.LOCAL_OLLAMA_MODEL
    ):
        raise ValueError("请使用管理员配置的本地模型 ID")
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
    proxied = (
        payload is not None
        and settings.MODEL_PROXY
        and parts.scheme == "https"
        and parts.netloc.lower() in settings.MODEL_PROXY_HOSTS
    )
    if not proxied:
        addresses = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
        address = min(addresses, key=lambda row: row[0] != socket.AF_INET)[4][0]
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
    if proxied:
        pool = urllib3.ProxyManager(settings.MODEL_PROXY)
    elif parts.scheme == "https":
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
            url if proxied else path,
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
                if payload is not None:
                    errors = {
                        400: "请核对模型 ID 和 Chat Completions 兼容性",
                        401: "API Key 无效或已过期",
                        403: "当前密钥没有访问权限",
                        404: "请核对基础地址和模型 ID",
                        429: "请求过于频繁或配额已用完",
                    }
                    raise ValueError(
                        f"模型服务返回 HTTP {res.status}，"
                        + errors.get(res.status, "请稍后重试")
                    )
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
    ollama = bool(
        settings.LOCAL_OLLAMA_MODEL
        and settings.LOCAL_MODEL_URL
        and provider.url == settings.LOCAL_MODEL_URL
    )
    if ollama:
        body.update(stream=False, think=False, options={"temperature": 0.2})
        data = request(provider.url.removesuffix("/v1") + "/api/chat", body)
    else:
        data = request(provider.url + "/chat/completions", body, key)
    try:
        result = json.loads(data)
        if ollama:
            output = result["message"]["content"].strip()
            if not output or result.get("done_reason") == "length":
                raise ValueError
            return output, int(result.get("prompt_eval_count", 0)) + int(
                result.get("eval_count", 0)
            )
        output = result["choices"][0]["message"]["content"].strip()
        if not output:
            raise KeyError
        return output, int((result.get("usage") or {}).get("total_tokens", 0))
    except (KeyError, IndexError, ValueError, TypeError, AttributeError):
        if ollama:
            raise ValueError("本地模型未返回完整文本，请检查模型与上下文长度") from None
        raise ValueError("模型需返回 OpenAI Chat Completions 兼容的文本响应") from None

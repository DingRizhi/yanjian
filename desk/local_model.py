"""Read-only discovery, with opt-in controls for the shared Qwen4 Strata service."""

import fcntl
import json
import os
import re
from pathlib import Path
import subprocess
import time

import urllib3
from django.conf import settings
from .network import cipher

# The gateway key is per user. The engine key never goes to the gateway or browser.
STRATA_MODEL = os.getenv("YANJIAN_STRATA_MODEL", "")
ROOT = Path.home() / "codes/qwen4"
UNIT = "qwen4-strata.service"
OVERRIDE = Path(f"/run/user/{os.getuid()}/systemd/user/{UNIT}.d/90-yanjian.conf")
MIN_FREE = 31000
HTTP = urllib3.PoolManager()


def request_json(url, key, *, post=False):
    headers = {"Content-Type": "application/json"}
    if key:
        headers["Authorization"] = "Bearer " + key
    try:
        r = HTTP.request(
            "POST" if post else "GET",
            url,
            headers=headers,
            body=b"{}" if post else None,
            redirect=False,
            retries=False,
            timeout=urllib3.Timeout(connect=2, read=90 if post else 5),
        )
    except urllib3.exceptions.TimeoutError:
        raise ValueError("等待本地服务超时，请刷新查看模型是否已加载。") from None
    except urllib3.exceptions.HTTPError:
        raise ValueError("无法连接本地服务，请检查监听端口和服务状态。") from None
    if r.status in (401, 403):
        raise ValueError("访问被拒绝，请检查 API Key 和模型权限。")
    if r.status != 200:
        detail = r.data[:2048].lower()
        if any(
            s in detail
            for s in (b"vram", b"out of memory", b"cuda_error_out_of_memory")
        ):
            raise ValueError("显存不足，加载时可用显存发生变化。请刷新或换卡。")
        if r.status == 409 or b"busy" in detail or b"queued" in detail:
            raise ValueError("模型有请求正在处理或排队，请稍后再试。")
        if b"no such file" in detail or b"not found" in detail:
            raise ValueError("未找到模型或接口，请检查模型文件和服务配置。")
        raise ValueError(f"本地服务返回 HTTP {r.status}，请检查引擎日志。")
    try:
        data = json.loads(r.data)
    except (ValueError, UnicodeError):
        data = None
    if not isinstance(data, dict):
        raise ValueError("本地服务未返回有效的 JSON 状态。")
    return data


def check_gateway(provider):
    try:
        key = cipher.decrypt(provider.key.encode()).decode() if provider.key else ""
    except Exception:
        raise ValueError("无法读取连接密钥，请重新保存 API Key。") from None
    data = request_json(settings.LOCAL_MODEL_URL + "/models", key)
    if not any(m.get("id") == provider.model for m in data.get("data", [])):
        raise ValueError("服务未列出此模型，请检查模型 ID 和访问权限。")


def engine(action):
    try:
        key = (ROOT / "config/key.env").read_text().strip().split("=", 1)[1]
        if not key:
            raise IndexError
    except (OSError, IndexError):
        raise ValueError("无法读取 Strata 管理密钥，请检查 config/key.env。") from None
    return request_json(
        "http://127.0.0.1:11440/v1/" + action, key, post=action != "status"
    )


def command(*args, timeout=6):
    try:
        return subprocess.check_output(
            args, timeout=timeout, text=True, stderr=subprocess.DEVNULL
        ).strip()
    except FileNotFoundError:
        raise ValueError(f"服务器未安装 {args[0]}。") from None
    except subprocess.TimeoutExpired:
        raise ValueError(f"{args[0]} 执行超时，请刷新确认服务状态。") from None
    except (OSError, subprocess.CalledProcessError):
        if args[0] == "nvidia-smi":
            raise ValueError("无法读取显卡，请检查 NVIDIA 驱动。") from None
        raise ValueError(
            "无法管理 qwen4-strata 服务，请检查用户服务和启动日志。"
        ) from None


def cards():
    rows = command(
        "nvidia-smi",
        "--query-gpu=index,uuid,name,memory.free,memory.total",
        "--format=csv,noheader,nounits",
    )
    try:
        return [
            dict(id=int(i), uuid=uuid, name=name, free=int(free), total=int(total))
            for i, uuid, name, free, total in (
                [x.strip() for x in line.split(",")] for line in rows.splitlines()
            )
        ]
    except ValueError:
        raise ValueError("无法解析显卡编号或可用显存。") from None


def service():
    pid = command("systemctl", "--user", "show", UNIT, "-p", "MainPID", "--value")
    try:
        default = int(json.loads((ROOT / "config/active.json").read_text())["gpu"])
        if pid == "0":
            return False, default
        args = Path(f"/proc/{int(pid)}/cmdline").read_bytes().decode().split("\0")
        return True, int(args[args.index("--gpu") + 1]) if "--gpu" in args else default
    except (ValueError, OSError, KeyError, IndexError, TypeError):
        raise ValueError(
            "无法确认 Strata 使用的显卡，请检查服务及 active.json。"
        ) from None


def switch_gpu(card, running):
    # Override this boot only. Don't rewrite the shared model's config or enable it.
    override = OVERRIDE
    override.parent.mkdir(parents=True, exist_ok=True)
    previous = override.read_text() if override.exists() else None
    launcher = settings.BASE / "deploy/strata-gpu.sh"
    if not launcher.is_file() or not re.fullmatch(
        r"GPU-[0-9a-fA-F-]{36}", card["uuid"]
    ):
        raise ValueError("缺少 GPU 启动脚本或显卡标识。")
    content = (
        "[Service]\nExecStart=\n"
        f'ExecStart=/bin/bash "{launcher}" {card["id"]} {card["uuid"]}\n'
    )

    def apply(text):
        if text is None:
            override.unlink(missing_ok=True)
        else:
            tmp = override.with_suffix(".tmp")
            tmp.write_text(text)
            tmp.replace(override)
        command("systemctl", "--user", "daemon-reload")

    try:
        apply(content)
        command("systemctl", "--user", "restart", UNIT, timeout=35)
        for _ in range(40):
            time.sleep(0.5)
            try:
                if service() == (True, card["id"]):
                    engine("status")
                    return
            except ValueError:
                pass
        raise ValueError("切换显卡后引擎未就绪，请检查显卡 UUID、端口和 Strata 日志。")
    except (ValueError, OSError):
        apply(previous)
        command(
            "systemctl", "--user", "restart" if running else "stop", UNIT, timeout=35
        )
        raise


def change(op, gpu):
    running, current = service()
    status = engine("status") if running else {}
    if status.get("activity", {}).get("in_flight"):
        raise ValueError("模型正在处理请求，请稍后再操作。")
    if op == "stop":
        if status.get("loaded") and engine("unload").get("loaded") is not False:
            raise ValueError("模型仍在运行，请检查是否有排队请求。")
        return
    card = next((c for c in cards() if type(gpu) is int and c["id"] == gpu), None)
    if not card:
        raise ValueError("请选择服务器上存在的 GPU。")
    if status.get("loaded"):
        if gpu != current:
            raise ValueError("请先停止当前模型并释放显存，再切换显卡。")
        return
    if card["free"] < MIN_FREE:
        raise ValueError(
            f"GPU {gpu} 显存不足：可用 {card['free']:,} MiB，"
            f"至少需要 {MIN_FREE:,} MiB。请换卡或等待其他任务结束。"
        )
    if not running or current != gpu:
        switch_gpu(card, running)
    if engine("load").get("loaded") is not True:
        raise ValueError("引擎未确认模型加载完成，请刷新查看状态。")


def manage(provider, admin, op, gpu=None):
    if not settings.LOCAL_MODEL_URL or provider.url != settings.LOCAL_MODEL_URL:
        raise ValueError("仅支持服务器配置的本地连接。")
    managed = bool(
        STRATA_MODEL
        and provider.model == STRATA_MODEL
        and provider.url == "http://127.0.0.1:11442/v1"
    )
    if op != "status":
        if not admin or not managed or op not in ("start", "stop"):
            raise ValueError("仅管理员可操作已配置的本地推理服务。")
        with (settings.DATA / "local-model.lock").open("a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise ValueError("另一项模型操作正在进行，请稍后刷新。") from None
            if op == "start":
                check_gateway(provider)
            change(op, gpu)
    result = dict(managed=managed, gateway=False, loaded=None, cards=[], errors=[])
    try:
        check_gateway(provider)
        result["gateway"] = True
    except ValueError as e:
        result["errors"].append("API 连接：" + str(e))
    if managed:
        try:
            running, current = service()
            result.update(running=running, gpu=current, minimum=MIN_FREE)
            status = engine("status") if running else {"loaded": False}
            result.update(
                loaded=status["loaded"],
                busy=bool(status.get("activity", {}).get("in_flight")),
            )
        except ValueError as e:
            result["errors"].append("推理引擎：" + str(e))
        if admin:
            try:
                result["cards"] = [
                    {k: v for k, v in c.items() if k != "uuid"} for c in cards()
                ]
            except ValueError as e:
                result["errors"].append(str(e))
    return result

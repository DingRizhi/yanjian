#!/usr/bin/env bash
set -euo pipefail

services=(yanjian.service yanjian-worker.service)

usage() {
    echo "用法：$0 [start|restart|stop|status]"
    echo "不带参数时显示菜单。仅管理 Web 和后台 worker，不操作 Ollama / Qwen。"
}

if (( $# > 1 )); then
    usage >&2
    exit 2
fi

action=${1-}
if (( $# == 0 )); then
    if [[ ! -t 0 ]]; then
        usage >&2
        exit 2
    fi
    echo "研笺 · Web 和后台 worker"
    echo "1 启动   2 重启   3 停止   4 查看状态   0 退出"
    read -r -n 1 -p "请选择：" choice
    echo
    case "$choice" in
        1) action=start ;;
        2) action=restart ;;
        3) action=stop ;;
        4) action=status ;;
        0) exit 0 ;;
        *) echo "无效选项" >&2; exit 2 ;;
    esac
fi

case "$action" in
    start|restart|stop|status) ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
esac

if ! command -v systemctl >/dev/null; then
    echo "请在安装了研笺 systemd 用户服务的 Linux 服务器上运行。" >&2
    exit 1
fi

if [[ "$action" != status ]]; then
    systemctl --user "$action" "${services[@]}"
fi

expected=active
if [[ "$action" == stop ]]; then
    expected=inactive
fi
result=0
for service in "${services[@]}"; do
    state=$(systemctl --user show "$service" --property=ActiveState --value)
    printf '%-24s %s\n' "$service" "$state"
    if [[ "$state" != "$expected" ]]; then
        result=1
    fi
done
exit "$result"

#!/usr/bin/env bash
# Invoked by qwen4-strata.service only on an explicit GPU selection.
set -euo pipefail
cd "$HOME/codes/qwen4"
source config/env.sh
[[ $1 =~ ^[0-9]+$ && $2 == GPU-* ]]
[[ $(nvidia-smi -i "$1" --query-gpu=uuid --format=csv,noheader) == "$2" ]]
export CUDA_VISIBLE_DEVICES="$2"
# Strata applies config.env after --gpu. Pin both to the same physical card.
config="${XDG_RUNTIME_DIR:?}/yanjian-strata.json"
umask 077
strata/python/bin/python3 - "$1" "$2" "$config" <<'PY'
import json, sys
from pathlib import Path

cfg = json.loads(Path("config/active.json").read_text())
cfg["gpu"] = int(sys.argv[1])
cfg.setdefault("env", {})["CUDA_VISIBLE_DEVICES"] = sys.argv[2]
Path(sys.argv[3]).write_text(json.dumps(cfg))
PY
exec strata/python/bin/python3 -u strata/serve/server.py --engine strata \
  --config "$config" --gpu "$1" --host 127.0.0.1 --port 11440 \
  --lazy --idle-unload 3600 --min-free-vram-mib 31000 --offline

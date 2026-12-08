#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
PYTHON_BIN="/Users/jitingdashi/.hermes/hermes-agent/venv/bin/python3"
if [ ! -x "$PYTHON_BIN" ]; then
  PYTHON_BIN="$(which python3)"
fi

cd "$DIR"
echo "=========================================================="
echo "  HoopVision 篮球视频战术分析工作室 (100% 本地运行)"
echo "  访问地址: http://127.0.0.1:8765"
echo "  本地数据: $DIR/local_data"
echo "=========================================================="
exec "$PYTHON_BIN" -m uvicorn backend.main:app --host 127.0.0.1 --port 8765

#!/bin/zsh
# ダブルクリックで家計簿を起動（ターミナルを閉じると停止）
cd "$(dirname "$0")"
(sleep 1; open "http://127.0.0.1:8765/") &
python3 -I -u server.py 8765

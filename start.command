#!/bin/zsh
cd "$(dirname "$0")"

echo "============================================"
echo "  正在启动「腿毛工作台」本地服务..."
echo "============================================"

if [ ! -d "client/dist" ] || [ ! -d "server/dist" ]; then
  echo "首次启动，正在编译前后端..."
  npm run build
fi

(sleep 2 && open "http://127.0.0.1:3888") &
npm start

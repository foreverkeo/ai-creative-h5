#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="/opt/ai-creative-h5"
echo "==> 1. 检查项目目录: ${PROJECT_DIR}"
if [ ! -d "${PROJECT_DIR}" ]; then
  echo "请先把 ai-creative-h5 文件夹放到 ${PROJECT_DIR} 再运行本脚本。"
  exit 1
fi

echo "==> 2. 安装 Python 后端依赖..."
cd "${PROJECT_DIR}/backend"
python3 -m venv .venv
.venv/bin/pip install -q --upgrade pip
.venv/bin/pip install -q -r requirements.txt
if [ ! -f ".env" ]; then
  cp .env.example .env
  echo "已生成 backend/.env（默认 mock 模式，后续可填入国内 API Key）"
fi

echo "==> 3. 打包前端两个独立 H5 应用..."
cd "${PROJECT_DIR}/frontend"
npm install --no-audit --no-fund
npm run build

echo "==> 4. 配置并启动后端 systemd 服务..."
sudo cp "${PROJECT_DIR}/deploy/ai-creative-backend.service" /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now ai-creative-backend

echo "==> 5. 安装/配置 Caddy（自动申请 HTTPS 证书）..."
if ! command -v caddy >/dev/null 2>&1; then
  sudo apt-get update -y
  sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  sudo apt-get update -y
  sudo apt-get install -y caddy
fi

sudo cp "${PROJECT_DIR}/deploy/Caddyfile" /etc/caddy/Caddyfile
sudo systemctl enable --now caddy
sudo systemctl reload caddy

echo ""
echo "============================================"
echo "部署完成！请确认 DNS 解析和 80/443 端口已放行："
echo "  3D 工坊 H5：   https://3d.foreverkeo.com"
echo "  AI 音乐 H5：   https://music.foreverkeo.com"
echo "============================================"

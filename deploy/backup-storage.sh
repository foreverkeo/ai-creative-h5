#!/usr/bin/env bash
# ai-creative-h5 灾备快照脚本（WAL 安全 SQLite 备份 + 音频/模型产物增量同步至 Google Drive）
#
# 推荐在 oracle 宿主机配置每日定时 Cron（oracle 为 UTC 时区，19:00 UTC = 北京时间次日 03:00）：
#   0 19 * * * root /opt/ai-creative-h5/deploy/backup-storage.sh >> /var/log/ai-creative-backup.log 2>&1
#
# 首次配置 Google Drive（在 oracle 上使用 rclone 创建名为 gdrive 的 remote）：
#   rclone config
#
# 紧急恢复步骤：
#   1. 如需从 Google Drive 拉回备份：
#      rclone copy gdrive:Backups/ai-creative-h5 /opt/backups/ai-creative-h5
#   2. cd /opt/ai-creative-h5 && sudo docker compose stop backend
#   3. gzip -dc /opt/backups/ai-creative-h5/db/tasks-YYYYMMDD-HHMMSS.db.gz > backend/storage/tasks.db
#   4. rm -f backend/storage/tasks.db-wal backend/storage/tasks.db-shm
#   5. rsync -a /opt/backups/ai-creative-h5/media/ backend/storage/
#   6. sudo docker compose start backend

set -euo pipefail

PROJECT_DIR="${PROJECT_DIR:-/opt/ai-creative-h5}"
BACKUP_ROOT="${BACKUP_ROOT:-/opt/backups/ai-creative-h5}"
KEEP_DAYS="${KEEP_DAYS:-30}"
CONTAINER_NAME="${CONTAINER_NAME:-ai-creative-backend}"
RCLONE_REMOTE="${RCLONE_REMOTE:-gdrive:Backups/ai-creative-h5}"

# 自动定位 rclone 配置文件（兼容 root cron 与普通用户授权配置）
if [[ -z "${RCLONE_CONFIG:-}" ]]; then
  if [[ -f "/home/ubuntu/.config/rclone/rclone.conf" ]]; then
    RCLONE_CONFIG="/home/ubuntu/.config/rclone/rclone.conf"
  elif [[ -f "/root/.config/rclone/rclone.conf" ]]; then
    RCLONE_CONFIG="/root/.config/rclone/rclone.conf"
  else
    RCLONE_CONFIG=""
  fi
fi

STORAGE_DIR="${PROJECT_DIR}/backend/storage"
DB_BACKUP_DIR="${BACKUP_ROOT}/db"
MEDIA_BACKUP_DIR="${BACKUP_ROOT}/media"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
TMP_DB="${DB_BACKUP_DIR}/tasks-${STAMP}.db"

mkdir -p "${DB_BACKUP_DIR}" "${MEDIA_BACKUP_DIR}"

echo "[$(date -u +%FT%TZ)] Starting backup for ${STORAGE_DIR}..."

# 1. WAL 安全在线热备 SQLite（严禁直接 cp WAL 模式的 tasks.db）
if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' | grep -qx "${CONTAINER_NAME}"; then
  docker exec "${CONTAINER_NAME}" python -c '
import sqlite3
src = sqlite3.connect("/app/storage/tasks.db", timeout=30)
dst = sqlite3.connect("/app/storage/.backup_snapshot.db")
src.backup(dst)
dst.close()
src.close()
'
  mv "${STORAGE_DIR}/.backup_snapshot.db" "${TMP_DB}"
else
  python3 - "${STORAGE_DIR}/tasks.db" "${TMP_DB}" <<'PY'
import sqlite3, sys
src = sqlite3.connect(sys.argv[1], timeout=30)
dst = sqlite3.connect(sys.argv[2])
src.backup(dst)
dst.close()
src.close()
PY
fi

gzip -f "${TMP_DB}"
echo "[$(date -u +%FT%TZ)] SQLite snapshot created: ${TMP_DB}.gz"

# 2. 本地备份签名密钥（仅留存在宿主机本地，不同步到云盘）
if [[ -f "${STORAGE_DIR}/.secret_key" ]]; then
  cp -a "${STORAGE_DIR}/.secret_key" "${BACKUP_ROOT}/.secret_key"
  chmod 600 "${BACKUP_ROOT}/.secret_key"
fi

# 3. 增量同步音频/3D 模型产物目录
if command -v rsync >/dev/null 2>&1; then
  for sub in outputs uploads; do
    if [[ -d "${STORAGE_DIR}/${sub}" ]]; then
      mkdir -p "${MEDIA_BACKUP_DIR}/${sub}"
      rsync -a --delete "${STORAGE_DIR}/${sub}/" "${MEDIA_BACKUP_DIR}/${sub}/"
    fi
  done
  echo "[$(date -u +%FT%TZ)] Media directories synced via rsync."
else
  echo "[$(date -u +%FT%TZ)] WARN: rsync not found; falling back to cp -a."
  for sub in outputs uploads; do
    if [[ -d "${STORAGE_DIR}/${sub}" ]]; then
      mkdir -p "${MEDIA_BACKUP_DIR}/${sub}"
      cp -a "${STORAGE_DIR}/${sub}/." "${MEDIA_BACKUP_DIR}/${sub}/"
    fi
  done
fi

# 4. 清理超过 KEEP_DAYS 天的历史 DB 压缩包
find "${DB_BACKUP_DIR}" -name 'tasks-*.db.gz' -type f -mtime +"${KEEP_DAYS}" -delete

# 5. 同步到 Google Drive（排除 .secret_key）
if ! command -v rclone >/dev/null 2>&1; then
  echo "[$(date -u +%FT%TZ)] WARN: rclone is not installed; skipped Google Drive sync."
  exit 0
fi

if [[ -z "${RCLONE_CONFIG}" || ! -f "${RCLONE_CONFIG}" ]]; then
  echo "[$(date -u +%FT%TZ)] INFO: rclone.conf not found yet; local snapshot succeeded, skipping Google Drive upload until rclone config is completed."
  exit 0
fi

REMOTE_NAME="${RCLONE_REMOTE%%:*}:"
if ! rclone --config "${RCLONE_CONFIG}" listremotes | grep -qx "${REMOTE_NAME}"; then
  echo "[$(date -u +%FT%TZ)] WARN: rclone remote '${REMOTE_NAME}' not configured in ${RCLONE_CONFIG}; local snapshot succeeded, skipping Google Drive upload."
  exit 0
fi

rclone --config "${RCLONE_CONFIG}" sync "${BACKUP_ROOT}" "${RCLONE_REMOTE}" \
  --exclude ".secret_key" \
  --transfers 4 \
  --fast-list
echo "[$(date -u +%FT%TZ)] Google Drive sync completed: ${RCLONE_REMOTE}"

echo "[$(date -u +%FT%TZ)] Backup finished successfully."

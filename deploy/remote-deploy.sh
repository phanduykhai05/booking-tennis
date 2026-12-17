#!/bin/bash
# ============================================================================
#  remote-deploy.sh — chay TREN SERVER production (khong chay o may dev).
#
#  Duoc deploy/deploy.ps1 gui qua:   echo <base64> | base64 -d | bash
#  Bien moi truong:
#     SKIP_BACKUP=1   bo qua pg_dump truoc khi deploy
#     SKIP_WEB=1      chi deploy backend, giu nguyen ban web dang chay
#
#  ⚠️  KHONG BAO GIO dung `pm2 restart all` / `pm2 delete all` / `pm2 flush`:
#      may nay con chay `mocphim-api` cua project khac.
# ============================================================================
set -euo pipefail

APP="$HOME/apps/tennishub"
SERVER_DIR="$APP/server"
PM2_NAME="tennishub-api"
PORT=4000
BASE_URL="http://127.0.0.1:${PORT}"
HEALTH_URL="${BASE_URL}/api/health"

SKIP_BACKUP="${SKIP_BACKUP:-0}"
SKIP_WEB="${SKIP_WEB:-0}"

export PATH="$HOME/.local/bin:$PATH"

step() { echo; echo "=== $* ==="; }
ok()   { echo "[+] $*"; }
die()  { echo "[x] $*" >&2; exit 1; }

# ---------------------------------------------------------------- 0. kiem tra
if [ ! -f /tmp/server.tgz ]; then
  die "Thieu /tmp/server.tgz — deploy.ps1 chua day len?"
fi
if [ "$SKIP_WEB" != "1" ] && [ ! -f /tmp/web.tgz ]; then
  die "Thieu /tmp/web.tgz — deploy.ps1 chua day len?"
fi
if [ ! -f "$SERVER_DIR/.env" ]; then
  die "Khong thay $SERVER_DIR/.env — may nay chua duoc cai dat. Chay bootstrap-server.sh truoc."
fi

step "0. Backup database"
if [ "$SKIP_BACKUP" = "1" ]; then
  echo "[i] bo qua backup DB (SKIP_BACKUP=1)"
else
  export PGPASSWORD="$(cat "$HOME/.tennishub_db_pw")"
  pg_dump -h 127.0.0.1 -U tennishub -d booking_tenis -Fc -f "$HOME/backup-before-deploy.dump"
  ok "da backup DB -> ~/backup-before-deploy.dump ($(du -h "$HOME/backup-before-deploy.dump" | cut -f1))"
fi

# Ban moi duoc giai nen va build o server.new / web.new. Ban dang chay KHONG bi dung toi cho toi
# khi build xong, nen build loi (mang chap chon, lockfile sai...) thi site van chay ban cu.
NEW_SERVER="$SERVER_DIR.new"
NEW_WEB="$APP/web.new"
STAGE="$APP/.stage"

start_api() {
  if pm2 describe "$PM2_NAME" >/dev/null 2>&1; then
    pm2 delete "$PM2_NAME" >/dev/null
  fi
  pm2 start "$SERVER_DIR/dist/main.js" \
    --name "$PM2_NAME" \
    --cwd "$SERVER_DIR" \
    --time \
    --max-memory-restart 512M
}

wait_healthy() {
  for i in $(seq 1 25); do
    if curl -s -m 5 "$HEALTH_URL" | grep -q '"status":"ok"'; then
      ok "API len sau ${i}s"
      return 0
    fi
    sleep 1
  done
  return 1
}

# ------------------------------------------------------- 1. giai nen + .env
step "1. Giai nen vao thu muc moi (giu nguyen ban dang chay)"
rm -rf "$NEW_SERVER" "$NEW_WEB" "$STAGE"
mkdir -p "$STAGE"

tar -xzf /tmp/server.tgz -C "$STAGE"
mv "$STAGE/server" "$NEW_SERVER"
if [ "$SKIP_WEB" != "1" ]; then
  tar -xzf /tmp/web.tgz -C "$STAGE"
  mv "$STAGE/dist" "$NEW_WEB"
fi
rm -rf "$STAGE"

# Secret: tar KHONG chua .env nen copy tu ban dang chay.
cp "$SERVER_DIR/.env" "$NEW_SERVER/.env"
chmod 600 "$NEW_SERVER/.env"

grep -q '^DATABASE_URL=' "$NEW_SERVER/.env" || die ".env thieu DATABASE_URL — dung lai de tranh mat secret"
grep -q '^JWT_SECRET='   "$NEW_SERVER/.env" || die ".env thieu JWT_SECRET — dung lai de tranh mat secret"

rm -f /tmp/server.tgz
if [ "$SKIP_WEB" != "1" ]; then
  rm -f /tmp/web.tgz
fi

ok "server: $(find "$NEW_SERVER" -type f | wc -l) file"
if [ "$SKIP_WEB" != "1" ]; then
  ok "web: $(find "$NEW_WEB" -type f | wc -l) file"
fi

# ---------------------------------------------------------- 2. cai + build
step "2. Cai dat va build (trong $NEW_SERVER)"
cd "$NEW_SERVER"
command -v pnpm >/dev/null 2>&1 || die "Chua co pnpm trong PATH (~/.local/bin) — chay bootstrap-server.sh"

pnpm install --frozen-lockfile
npx prisma generate
pnpm build

if [ ! -f "$NEW_SERVER/dist/main.js" ]; then
  die "Build xong nhung khong co dist/main.js — ban cu van dang chay"
fi
ok "build xong"

# Migration chay sau khi build thanh cong. Neu migration loi (vd. DB da co lich trung gio
# khien rang buoc Booking_no_overlap khong tao duoc) thi dung lai, ban cu van chay.
npx prisma migrate deploy

# ------------------------------------------------------------ 3. doi ban
step "3. Doi sang ban moi va khoi dong lai PM2 (chi $PM2_NAME)"
cd "$APP"
rm -rf "$SERVER_DIR.old" "$APP/web.old"
mv "$SERVER_DIR" "$SERVER_DIR.old"
mv "$NEW_SERVER" "$SERVER_DIR"
if [ "$SKIP_WEB" != "1" ]; then
  if [ -d "$APP/web" ]; then mv "$APP/web" "$APP/web.old"; fi
  mv "$NEW_WEB" "$APP/web"
fi

start_api

if ! wait_healthy; then
  echo "[x] Health check that bai. Response: $(curl -s -m 10 "$HEALTH_URL" || true)"
  echo "--- 30 dong log cuoi ---"
  pm2 logs "$PM2_NAME" --lines 30 --nostream || true

  echo "[!] Quay lai ban cu"
  rm -rf "$SERVER_DIR"
  mv "$SERVER_DIR.old" "$SERVER_DIR"
  if [ "$SKIP_WEB" != "1" ] && [ -d "$APP/web.old" ]; then
    rm -rf "$APP/web"
    mv "$APP/web.old" "$APP/web"
  fi
  start_api
  wait_healthy && pm2 save
  die "Deploy that bai, da quay lai ban cu. Luu y: migration (neu co) da chay tren DB."
fi

# ------------------------------------------------------------- 4. kiem tra
step "4. Kiem tra"
echo -n "api/health       : "; curl -s -m 10 "$HEALTH_URL"; echo
echo -n "api/admin/events : "; curl -s -m 10 -o /dev/null -w '%{http_code} (401 = route ton tai, 404 = thieu)\n' "${BASE_URL}/api/admin/events"
echo -n "web /            : "; curl -s -m 10 -o /dev/null -w '%{http_code}\n' "${BASE_URL}/"
echo -n "web /admin/      : "; curl -s -m 10 -o /dev/null -w '%{http_code}\n' "${BASE_URL}/admin/"
echo -n "web /bookings    : "; curl -s -m 10 -o /dev/null -w '%{http_code}\n' "${BASE_URL}/bookings"

# ----------------------------------------------------------------- 5. save
step "5. Luu trang thai PM2 (de tu chay lai khi reboot)"
pm2 save
pm2 list | grep -E 'name|tennishub|mocphim' || pm2 list
ok "ban truoc giu o $SERVER_DIR.old (va web.old) de quay lai tay neu can"

echo
echo "DEPLOY_OK"

# WorkBuddy 号池（wb-hub）：中控台免密和自动签到

wb-hub 的源码只在服务器 `/opt/workbuddy2api-hub`。这里放对它的改动（`checkin.patch`）和收紧后的 nginx 片段。

## checkin.patch 改了什么
- 原来签到**不管成败都记成“今天签过”**，失败后当天不再重试，也看不到结果。现在只有签成才算，并记下时间、成败、原因。
- 失败的号在后面的排程里重试（每天 01:00 / 09:00 / 21:00 / 22:00），一天最多 3 次、间隔至少 1 小时。
- 每个号一个 `autoCheckin` 开关（默认开）。签到仍然只有它自己这一套定时器，中控台只显示、开关和手动签。
- `/accounts/set` 只带 `autoCheckin` 时不动账号的启用状态。
- 查额度时把每个套餐的周期结束时间、到期时间留下来（原来丢掉了），中控台才能写几点恢复。
- 新增 `/accounts/import`、`/accounts/export`（只认面板登录）。覆盖导入保留停用和自动签到开关。

补丁永远打在**原文件**上。如果旧版补丁已经上过，用备份里的原文件重打，再 `scp` 上去、重建镜像（口令不用再换）。

## 上线（在服务器上，按顺序）
先备份（含账号目录和 nginx 配置）：
```bash
b=/root/backups/wb-hub-$(date +%Y%m%d-%H%M); install -d -m 700 $b
cp -a /opt/workbuddy2api-hub /etc/nginx/relay-locations.conf $b/
podman tag localhost/wb-hub:latest localhost/wb-hub:before-checkin
podman ps -a --format '{{.Names}} {{.Image}}' > $b/containers.txt
```

### 1. 打补丁、换口令、重建号池
服务器上没有 `patch` 和 `git`，补丁在本机打。先在服务器核对三个原文件没变过（不一样就停下）：
```bash
cd /opt/workbuddy2api-hub && sha256sum -c <<'SUM'
5135e941578be312ac588ffbf2b15a68f46f7dcfa1dcdfa6e3346841108c0dfa  wb_accounts.py
d82368ba8b6a9141bfe88eccd8a3887437d8eaeb6e33da0a4d9edb71ab586baa  wb_proxy.py
a84bc0baf52f952e8cdab3ad427f82e619e93b54306a7206e0366f1e472dff27  wb_scheduler.py
SUM
```
本机（Git Bash）：把这三个文件 `scp` 到一个空目录，`patch -p1 < checkin.patch`，再 `scp` 回 `/opt/workbuddy2api-hub/`。
然后在服务器上换口令、重建。新口令只写进文件，不打印。
```bash
cd /opt/workbuddy2api-hub
umask 077; python3 -c 'import secrets;print(secrets.token_urlsafe(32),end="")' > /opt/control-center/data/hub-password
chmod 600 /opt/control-center/data/hub-password
KEY=$(podman inspect wb-hub --format '{{range .Config.Env}}{{println .}}{{end}}' | sed -n 's/^API_KEY=//p')
podman build -t localhost/wb-hub:latest . > /root/hub-build.log 2>&1
podman run --rm -i -v /opt/workbuddy2api-hub/accounts:/app/accounts localhost/wb-hub:latest \
  python -c 'import sys,wb_settings; wb_settings.set_panel_password("/app/accounts", sys.stdin.read().strip())' < /opt/control-center/data/hub-password
podman rm -f wb-hub
API_KEY="$KEY" podman run -d --name wb-hub --restart=unless-stopped -p 8788:8788 \
  -v /opt/workbuddy2api-hub/accounts:/app/accounts -v /opt/workbuddy2api-hub/usage:/app/usage \
  -e API_KEY -e TZ=Asia/Shanghai localhost/wb-hub:latest python wb_proxy.py --host 0.0.0.0 --port 8788
unset KEY
```
启动命令里**不再带 `--panel-password`**（带了每次重启都会把口令改回去，而且 `podman inspect` 能看到）。
`/root/rebuild-hub.sh` 是按旧命令写的，别再用。

### 2. 换中控台
中控台容器照原来的方式重建（新镜像，挂载和环境变量不变）。数据目录已经挂在 `/data`，口令文件自动读到。

### 3. 收紧 nginx
```bash
cp relay-locations.conf /etc/nginx/relay-locations.conf && nginx -t && systemctl reload nginx
```

## 核对
- `https://api.cle0726.cv/` 跳转后 200，`/console/` 200。
- `http://<服务器>/panel/` 是 302 到中控台；`http://<服务器>/accounts` 是 404。
- `http://<服务器>/v1/models` 不带钥匙还是 401（接口没断）。
- 中控台 → WorkBuddy：不用输密码，账号数和上线前一致；线路、会员数不变。
- 选一个号点“签到”，看结果和时间。

## 回滚
```bash
cp $b/relay-locations.conf /etc/nginx/ && nginx -t && systemctl reload nginx
cp $b/workbuddy2api-hub/wb_{accounts,proxy,scheduler}.py /opt/workbuddy2api-hub/
podman rm -f wb-hub && podman tag localhost/wb-hub:before-checkin localhost/wb-hub:latest
```
然后用上面的 `podman run` 命令起回来（旧版本同样认得新口令；账号文件里多出来的两个字段旧版本会忽略并在下次保存时丢掉）。
中控台换回旧镜像即可（旧版会要求手动输口令，值在 `/opt/control-center/data/hub-password`）。

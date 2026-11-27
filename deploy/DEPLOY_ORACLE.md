# Oracle Cloud 一键部署指南（foreverkeo.com）

按照以下 4 步操作，大约 **5~10 分钟** 即可让两个独立 H5 应用上线，并自带免费 HTTPS 证书（手机浏览器和微信都能直接打开）：

- **3D 工坊 H5**：`https://3d.foreverkeo.com`
- **AI 音乐 H5**：`https://music.foreverkeo.com`

---

## 第 1 步：给 `foreverkeo.com` 添加两条 DNS 解析

登录你的域名解析控制台（如 Cloudflare / 阿里云 DNS / 腾讯云 DNSPod），添加两条 **A 记录**：

| 类型 | 主机记录（名称） | 记录值 | 代理/小黄云（如用 Cloudflare） |
| :--- | :--- | :--- | :--- |
| `A` | `3d` | 你的 Oracle 服务器公网 IP | 建议先选「仅 DNS（灰云）」方便签证书 |
| `A` | `music` | 你的 Oracle 服务器公网 IP | 建议先选「仅 DNS（灰云）」方便签证书 |

---

## 第 2 步：在 Oracle 放行 80 和 443 端口（新手最容易踩的坑！）

Oracle 服务器有**两层防火墙**，都需要放行 `80` 和 `443`：

1. **Oracle Cloud 网页控制台**：
   进入实例详情 → 点击「子网（Subnet）」→ 点击「默认安全列表（Default Security List）」→ 添加入站规则（Ingress Rules）：
   - 源 CIDR：`0.0.0.0/0`，目标端口：`80`（TCP）
   - 源 CIDR：`0.0.0.0/0`，目标端口：`443`（TCP）
2. **Oracle 服务器内部防火墙**（SSH 登录服务器后执行）：
   ```bash
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
   sudo netfilter-persistent save || true
   ```

---

## 第 3 步：上传代码并一键启动

把本项目 `ai-creative-h5` 上传到 Oracle 服务器的 `/opt/ai-creative-h5` 目录，然后执行：

```bash
chmod +x /opt/ai-creative-h5/deploy/setup_oracle.sh
bash /opt/ai-creative-h5/deploy/setup_oracle.sh
```

脚本会自动完成：
1. 安装 Python 后端依赖并配置开机自启（`ai-creative-backend`）。
2. 打包前端两个独立 H5 应用（`3d.html` 和 `music.html`）。
3. 安装并启动 **Caddy**，自动向 Let's Encrypt 申请 `3d.foreverkeo.com` 和 `music.foreverkeo.com` 的免费 HTTPS 证书。

---

## 第 4 步：切换为真实国内大模型（填完 Key 后执行）

编辑服务器上的 `/opt/ai-creative-h5/backend/.env`，填入你的腾讯云混元 3D、MiniMax 和 DeepSeek 密钥，并将顶部开关改为：

```env
MODEL3D_PROVIDER=tencent_hunyuan3d
MUSIC_PROVIDER=minimax
```

保存后重启后端立即生效：

```bash
sudo systemctl restart ai-creative-backend
```

查看后端实时运行日志（排查报错用）：

```bash
sudo journalctl -u ai-creative-backend -f
```

# Haoze · Zane — Dual-Device Real-Time Presentation System

基于原有单位圆参数方程课堂演示页增量构建的 **「平板演示端 + 手机演讲者控制端」** 双端跨网络实时同步系统。

- **平板演示端（公开舞台）**：`https://example.com/`
- **手机演讲者控制端（私人入口）**：`https://example.com/zhz-080512`

---

## 1. 项目目录结构

```text
Math-Gemini/
├── server.mjs                # 零外部依赖 Node.js HTTP + RFC 6455 WebSocket 实时同步与鉴权服务
├── package.json              # 项目配置与启动脚本 (Node >= 18)
├── .env.example              # 环境变量示例（端口、演讲者口令、会话签名密钥）
├── favicon.png               # 网站图标
├── public/                   # 静态公共资源目录
│   ├── index.html            # 平板演示端页面（/）
│   ├── css/
│   │   ├── stage.css         # 平板端样式（1920×1080 逻辑画布与自适应缩放）
│   │   └── presenter.css     # 手机控制端样式（明亮极简学术风）
│   └── js/
│       ├── shared-state.js   # 双端与服务端共用的场景常量、步骤计算与状态校验模块
│       ├── notes-data.js     # 英文演讲稿、分步中文操作提示与建议时长模块
│       ├── sync-client.js    # WebSocket 自动重连、心跳保活与唤醒恢复客户端模块
│       ├── stage.js          # 平板端主逻辑（数学动画、压感黑笔、30px 临时橡皮擦、多指手势、权威状态发布）
│       └── presenter.js      # 手机端主逻辑（口令验证、讲稿同步、3:00 计时器、底部单手遥控与第 4 幕运动控制）
└── private/
    └── presenter.html        # 手机演讲者模板（位于静态目录外，仅通过 /zhz-080512 路由提供）
```

---

## 2. 为什么需要服务端组件（关于纯静态托管的说明）

手机与平板是两台独立的物理设备，且在课堂现场可能分别连接校园网 Wi-Fi 与蜂窝移动网络（4G/5G）。`BroadcastChannel`、`localStorage` 等浏览器本地通信无法跨越不同物理设备与不同网络，纯静态托管（如 GitHub Pages、纯对象存储桶）也无法维持双向实时通道。

本项目内置了一个极轻量的零第三方依赖 Node.js 实时服务（`server.mjs`），同时承担：
1. **静态资源与路由服务**：直接响应 `/`（平板端）与 `/zhz-080512`（手机端）。
2. **原生 WebSocket 实时中继（`/ws`）**：将手机端指令转发至平板端，并将平板端执行后的权威状态实时广播至手机端。
3. **私人控制端鉴权（`/api/auth/*`）**：通过服务端环境变量 `PRESENTER_PIN` 校验演讲者口令，签发 `HttpOnly; SameSite=Strict` 签名会话 Cookie，不在前端代码中硬编码任何密钥，防止未授权访问者远程控制演示进度。

---

## 3. 本地运行方式

环境要求：**Node.js 18 或更高版本**（无需 `npm install` 安装任何第三方包）。

```bash
# 1. 复制环境变量配置文件并设置演讲者口令（可选；未设置时启动会自动生成随机 6 位口令并打印在终端）
cp .env.example .env

# 2. 启动服务
npm start
# 或直接运行：
node server.mjs
```

启动后终端会输出访问地址与当前生效的 `Presenter Passcode`：
- 平板浏览器打开：`http://localhost:3000/`
- 手机浏览器打开：`http://<电脑局域网IP>:3000/zhz-080512`

---

## 4. 正式域名部署说明（`https://example.com`）

### 方案 A：云服务器（VPS）+ Nginx + HTTPS（推荐）

1. **上传代码并配置环境变量**
   ```bash
   cd /var/www/math-presentation
   cp .env.example .env
   # 编辑 .env，设置强口令 PRESENTER_PIN、随机长密钥 SESSION_SECRET 以及 TRUST_PROXY=1
   ```

2. **使用 systemd 或 PM2 常驻运行 `server.mjs`**
   ```bash
   pm2 start server.mjs --name unit-circle-pres
   pm2 save
   ```

3. **配置 Nginx 反向代理与 WebSocket `wss://` 转发**
   ```nginx
   server {
       listen 443 ssl http2;
       server_name example.com;

       ssl_certificate     /etc/letsencrypt/live/example.com/fullchain.pem;
       ssl_certificate_key /etc/letsencrypt/live/example.com/privkey.pem;

       location / {
           proxy_pass http://127.0.0.1:3000;
           proxy_http_version 1.1;
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_set_header X-Forwarded-Proto $scheme;
       }

       location /ws {
           proxy_pass http://127.0.0.1:3000/ws;
           proxy_http_version 1.1;
           proxy_set_header Upgrade $http_upgrade;
           proxy_set_header Connection "upgrade";
           proxy_set_header Host $host;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_set_header X-Forwarded-Proto $scheme;
           proxy_read_timeout 3600s;
           proxy_send_timeout 3600s;
       }
   }
   ```

### 方案 B：云原生应用平台（Render / Railway / Fly.io / Zeabur）

1. 将本仓库连接至平台，构建命令留空，启动命令填写 `node server.mjs`。
2. 在平台环境变量面板添加：
   - `PRESENTER_PIN`：自定义演讲者控制口令
   - `SESSION_SECRET`：32 位以上随机字符串
   - `TRUST_PROXY`：`1`
3. 绑定自定义域名 `example.com`（平台自动提供 HTTPS 与 `wss://` 支持）：
   - 平板访问：`https://example.com/`
   - 手机访问：`https://example.com/zhz-080512`

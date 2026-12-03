# Haoze · Zane — Dual-Device Real-Time Presentation System

基于单位圆参数方程课堂演示页构建的 **「平板演示端 + 手机演讲者控制端」** 双端跨网络实时同步系统。

- **平板演示端（公开舞台）**：`https://example.com/`
- **手机演讲者控制端（私人入口）**：`https://example.com/zhz-080512`

---

## 1. 项目目录结构

```text
Math-Gemini/
├── server.mjs                # 零外部依赖 Node.js HTTP + RFC 6455 WebSocket 实时同步与鉴权服务
├── package.json              # 项目配置、启动与测试脚本 (Node >= 18)
├── .env.example              # 环境变量示例（端口、代理信任、演讲者口令、会话签名密钥）
├── favicon.png               # 网站图标
├── public/                   # 静态公共资源目录
│   ├── index.html            # 平板演示端页面（/，1920×1080 逻辑舞台）
│   ├── css/
│   │   ├── stage.css         # 平板端样式（16:9 逻辑画布与自适应缩放）
│   │   └── presenter.css     # 手机控制端样式（明亮极简学术风）
│   └── js/
│       ├── shared-state.js   # 双端与服务端共用的场景常量、步骤计算与状态校验模块
│       ├── notes-data.js     # 英文演讲稿、分步中文操作提示与建议时长模块
│       ├── sync-client.js    # WebSocket 自动重连、心跳保活与唤醒恢复客户端模块
│       ├── ink-engine.js     # 双层透明 Canvas 低延迟手写引擎（统一实时/固化几何、200ms 长按橡皮擦、压感滤波、多指手势与上下文恢复）
│       ├── stage.js          # 平板端主逻辑（5 幕数学动画、按需唤醒渲染与权威状态发布）
│       └── presenter.js      # 手机端主逻辑（口令验证、讲稿同步、3:00 计时器、底部单手遥控与第 4 幕运动控制）
├── private/
│   └── presenter.html        # 手机演讲者模板（位于静态目录外，仅通过 /zhz-080512 路由提供）
└── tests/
    ├── server-sync.test.mjs  # 服务端安全、异常处理、限流、WebSocket 协议与双端同步回归测试
    ├── ink-regression.test.mjs # 手写引擎实时/固化像素一致性、贝塞尔擦除、上下文恢复与 5 幕数学场景测试
    └── perf-bench.mjs        # 静止/动画/0-1000 历史笔迹下的性能与功能基准测试
```

---

## 2. 手写引擎设计要点（`public/js/ink-engine.js`）

- **双层标准透明 Canvas 2D**：`#ink-static`（历史与稳定笔迹）+ `#ink-active`（落笔与实时尾部预览），始终保留 `alpha: true` 且生产环境固定 `USE_DESYNCHRONIZED: false`（避免部分平板浏览器开启 `desynchronized: true` 后出现透明层黑屏覆盖）。
- **实时与最终几何统一**：稳定笔迹段（首半段与中点二次贝塞尔曲线）增量绘制至 `#ink-static`，仅最新笔尖尾部在 `#ink-active` 上进行局部可替换预览，抬笔仅固化最后一段（O(1)），无重复叠加与抬笔跳变。
- **即时落笔与短笔画保护**：`pointerdown` 立即绘制墨点，不等待 200ms 长按判定；保留单点、两点短笔画及 `pointerup` 零压感保护。
- **200ms 长按临时橡皮擦**：触控笔静止长按 200ms 激活 30px 逻辑直径整条笔迹擦除，抬笔自动恢复黑笔；碰撞检测与实际二次贝塞尔曲线几何一致，连续擦除合并为单次 Undo 事务。
- **多指手势与防误触**：双指轻点撤销、三指轻点重做、触控笔优先与手掌误触抑制。
- **异常恢复**：监听 `contextlost` / `contextrestored`、`blur`、`visibilitychange` 与 `resize`，基于内存中的矢量笔迹数据恢复画布。

---

## 3. 为什么需要服务端组件

手机与平板是两台独立的物理设备，在课堂现场可能分别连接不同网络。本项目的 `server.mjs` 采用零第三方运行依赖的原生 Node.js 实现，承担：
1. **静态资源与路由服务**：响应 `/`（平板端）与 `/zhz-080512`（手机端）。
2. **原生 RFC 6455 WebSocket 实时中继（`/ws`）**：将手机端指令转发至主舞台平板，并将平板权威状态广播至手机端；支持主舞台 8 秒重连保护窗口与到期自动切换备用舞台。
3. **私人控制端鉴权（`/api/auth/*`）**：通过环境变量 `PRESENTER_PIN` 校验口令，签发 `HttpOnly; SameSite=Strict`（HTTPS 下附带 `Secure`）签名会话 Cookie，并结合 `TRUST_PROXY` 提供防 `X-Forwarded-For` 伪造的登录限流。

---

## 4. 本地运行与自动化测试

环境要求：**Node.js 18 或更高版本**（无需 `npm install` 安装任何第三方依赖）。

```bash
# 1. 复制环境变量配置文件（本地开发未配置 PRESENTER_PIN 时会自动生成随机 6 位开发口令）
cp .env.example .env

# 2. 启动服务
npm start
# 或直接运行：
node server.mjs
```

运行自动化测试与性能基准（浏览器相关测试需要本机已安装 Google Chrome）：

```bash
# 运行全部回归测试（服务端安全/同步 + 手写引擎与 5 幕数学场景）
npm test

# 仅运行服务端与 WebSocket 同步测试（无浏览器依赖，可在服务器直接运行）
npm run test:server

# 仅运行手写引擎与前端回归测试
npm run test:ink

# 运行性能基准测试（0 / 100 / 500 / 1000 条历史笔迹）
npm run bench
```

---

## 5. 生产环境部署与安全要求

### 5.1 环境变量要求（`.env`）

生产环境（推荐设置 `NODE_ENV=production`）必须配置：

- `PORT=3000`
- `HOST=0.0.0.0`（或 `127.0.0.1` 仅监听本机回环）
- `TRUST_PROXY=1`（部署在单层 Nginx 反向代理后时设为 `1`，用于安全提取客户端真实 IP 进行登录限流与识别 HTTPS）
- `PRESENTER_PIN`：高强度自定义口令（生产模式下拒绝示例默认值 `change-this-passcode` 等弱口令）
- `SESSION_SECRET`：32 位以上随机字符串（至少 16 位，生产模式下拒绝示例默认值）

安全注意事项：
- **切勿**将 `.env` 或真实口令/密钥提交到 Git 仓库。
- 配置 `PRESENTER_PIN` 后，服务启动日志不会输出明文口令或密钥，仅显示 `Presenter authentication: configured`。

### 5.2 systemd + Nginx 部署示例

1. **配置环境变量并拉取代码**
   ```bash
   cd /opt/Math-Gemini
   cp .env.example .env
   # 编辑 .env，设置强口令 PRESENTER_PIN、随机长密钥 SESSION_SECRET 以及 TRUST_PROXY=1
   ```

2. **使用 systemd 常驻运行 `server.mjs`**
   - 执行命令：`node server.mjs`
   - 建议在 systemd unit 中设置 `Environment=NODE_ENV=production` 与 `Restart=on-failure`。

3. **Nginx 反向代理与 WebSocket `wss://` 配置**
   ```nginx
   server {
       listen 443 ssl http2;
       server_name example.com;

       ssl_certificate     /path/to/fullchain.pem;
       ssl_certificate_key /path/to/privkey.pem;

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
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_set_header X-Forwarded-Proto $scheme;
           proxy_read_timeout 3600s;
           proxy_send_timeout 3600s;
       }
   }
   ```

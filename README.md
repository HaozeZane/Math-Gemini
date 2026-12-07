# Haoze · Zane — Dual-Device Real-Time Presentation System (Projectile Motion)

基于抛体运动（Projectile Motion）六幕视觉叙事课堂演示构建的 **「平板演示端 + 手机演讲者控制端」** 双端跨网络实时同步系统（`feature/projectile-motion` 分支）。

- **平板演示端（公开舞台）**：`https://example.com/`
- **手机演讲者控制端（私人入口）**：`https://example.com/zhz-080512`

---

## 1. 数学模型与六幕结构（30 个演讲状态）

所有图形与轨迹均由 `public/js/shared-state.js` 中的真实物理方程驱动（Single Source of Truth）：

- 速度向量：$v(t) = \langle 21,\; 21\sqrt{3} - 10t \rangle\text{ m/s}$
- 初始速率：$|v(0)| = 42\text{ m/s}$，发射仰角：$\theta = 60^\circ$，发射点：$(0, 3)\text{ m}$
- 位置向量：$r(t) = \langle 21t,\; 3 + 21\sqrt{3}t - 5t^2 \rangle\text{ m}$
- 最高点高度：$y_{\max} = 69.15\text{ m}$（$t_A = 2.1\sqrt{3} \approx 3.64\text{ s}$），落地时间：$t_L \approx 7.36\text{ s}$
- 目标位置：$(5, 6)\text{ m}$（发射点右侧 5 m、上方 3 m），石头到达 $x = 5\text{ m}$ 的时间 $t_5 = 5/21 \approx 0.238\text{ s}$，高度 $y(5/21) \approx 11.38\text{ m}$，高出目标约 $5.38\text{ m}$（未命中）

六个演讲场景（`MAX = [3, 4, 2, 6, 4, 5]`，共 30 个状态）：
1. **Introduction** — 悬崖抛石情境、速度分量着色、发射示意图与四个核心问题
2. **Initial Speed** — 速度直角三角形与勾股定理求初速率 $42\text{ m/s}$
3. **Launch Angle** — 由同一速度三角形求 $\theta = 60^\circ$ 并平移至悬崖发射点
4. **Position Vector** — 建系、逐分量积分得 $r(t)$、拉远镜头绘制完整抛物线并实时播放
5. **Will It Hit the Target?** — 局部放大目标 $(5, 6)$、慢动作发射并在 $x = 5\text{ m}$ 精确自动暂停比较高度差
6. **Conclusion** — 四个答案总结、完整抛物线轨迹与最终结语 *Velocity determines motion. Position predicts the path.*

---

## 2. 项目目录结构

```text
Math-Gemini/
├── server.mjs                # 零外部依赖 Node.js HTTP + RFC 6455 WebSocket 实时同步与鉴权服务
├── package.json              # 项目配置、启动与测试脚本 (Node >= 18)
├── .env.example              # 环境变量示例（端口、代理信任、演讲者口令、会话签名密钥）
├── favicon.png               # 网站图标
├── public/                   # 静态公共资源目录
│   ├── index.html            # 平板演示端页面（/，1920×1080 逻辑舞台）
│   ├── css/
│   │   ├── stage.css         # 平板端样式（Light Mode、Swiss Typography 与 16:9 自适应缩放）
│   │   └── presenter.css     # 手机控制端样式（明亮极简学术风）
│   └── js/
│       ├── shared-state.js   # 双端与服务端共用的抛体运动物理模型、6 幕 30 状态常量与校验模块
│       ├── notes-data.js     # 精简英文演讲稿、分步中文操作提示与手写公式清单
│       ├── sync-client.js    # WebSocket 自动重连、心跳保活与唤醒恢复客户端模块（直接复用）
│       ├── ink-engine.js     # 双层透明 Canvas 低延迟手写引擎（直接复用，零修改）
│       ├── stage.js          # 平板端主逻辑（6 幕抛体运动 SVG 动画、按需唤醒渲染与权威状态发布）
│       └── presenter.js      # 手机端主逻辑（口令验证、讲稿同步、3:00 计时器与抛体运动遥控）
├── private/
│   └── presenter.html        # 手机演讲者模板（位于静态目录外，仅通过 /zhz-080512 路由提供）
└── tests/
    ├── server-sync.test.mjs  # 服务端安全、限流、WebSocket 协议、物理常量与双端同步回归测试
    ├── ink-regression.test.mjs # 手写引擎像素一致性、贝塞尔擦除、上下文恢复与 6 幕 30 状态测试
    └── perf-bench.mjs        # 静止/动画/0-1000 历史笔迹下的性能与功能基准测试
```

---

## 3. 手写引擎设计要点（`public/js/ink-engine.js`）

直接复用原 Math-Gemini 零修改版本（`sceneCount: 6`，六个场景独立笔迹与撤销/重做栈）：
- **双层标准透明 Canvas 2D**：`#ink-static` + `#ink-active`，固定 `alpha: true` 与 `USE_DESYNCHRONIZED: false`。
- **实时与最终几何统一**：稳定笔迹段增量绘制至 `#ink-static`，最新尾部在 `#ink-active` 局部预览，抬笔 O(1) 固化。
- **200ms 长按临时橡皮擦**：触控笔静止长按 200ms 激活 30px 逻辑直径整条笔迹擦除，抬笔自动恢复黑笔；连续擦除合并为单次撤销事务。
- **多指手势与防误触**：双指轻点撤销、三指轻点重做、触控笔优先与手掌误触抑制、`contextlost`/`contextrestored` 与缩放恢复。

---

## 4. 本地运行与自动化测试

环境要求：**Node.js 18 或更高版本**（零第三方运行时依赖，无需 `npm install`）。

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
# 运行全部回归测试（服务端安全/同步 + 手写引擎与 6 幕 30 状态）
npm test

# 仅运行服务端与 WebSocket 同步测试（无浏览器依赖）
npm run test:server

# 仅运行手写引擎与前端 6 幕回归测试
npm run test:ink

# 运行性能基准测试（0 / 100 / 500 / 1000 条历史笔迹）
npm run bench
```

---

## 5. 生产环境部署与安全要求

生产环境（`NODE_ENV=production`）必须配置 `.env`：
- `PORT=3000`、`HOST=0.0.0.0`（或 `127.0.0.1`）
- `TRUST_PROXY=1`（单层 Nginx 反向代理后启用，防 `X-Forwarded-For` 伪造限流与识别 HTTPS）
- `PRESENTER_PIN`：高强度自定义口令（生产模式拒绝默认弱口令）
- `SESSION_SECRET`：32 位以上随机密钥（至少 16 位）

兼容原有 `systemd` + `Nginx`（HTTPS + `/ws` WSS 反向代理）部署方式，切勿将 `.env` 提交至 Git。

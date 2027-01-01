# Outpost

**零依赖、单文件的轻量自托管监控与状态页。**

[![GitHub stars](https://img.shields.io/github/stars/jiangguangxiong/outpost?style=flat-square)](https://github.com/jiangguangxiong/outpost/stargazers)
[![GitHub forks](https://img.shields.io/github/forks/jiangguangxiong/outpost?style=flat-square)](https://github.com/jiangguangxiong/outpost/network/members)
[![License](https://img.shields.io/github/license/jiangguangxiong/outpost?style=flat-square)](./LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D18-brightgreen?style=flat-square)](https://nodejs.org)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen?style=flat-square)](https://github.com/jiangguangxiong/outpost/pulls)

用一个命令就能跑起来，不需要 `npm install`，不需要数据库，一个 JSON 文件存所有数据。适合放在树莓派、NAS、低配 VPS 上，帮你盯着网站 / 接口 / 端口是不是还活着，并提供一个公开的漂亮状态页。

## ✨ 特性

- 🪶 **零依赖**：只用到 Node.js 内置模块，克隆下来直接 `node server.js`
- 🗄️ **零数据库**：所有配置和历史写进单个 `data.json`
- 🌐 **HTTP/HTTPS + TCP 端口探测**：支持自定义状态码、超时、检测间隔
- 📈 **可用率统计**：按 24 小时窗口计算 uptime 百分比
- 🖥️ **自带状态页**：移动端友好的实时状态看板，15 秒自动刷新
- 🔌 **Webhook 通知**：目标状态变化时 POST 到你的钉钉 / 飞书 / Slack / 自建接口
- 🔐 **可选鉴权**：写接口支持 Bearer Token

## 🚀 快速开始

```bash
# 1. 克隆
git clone https://github.com/<your-name>/outpost.git
cd outpost

# 2. 直接跑（无需 npm install）
node server.js
# => listening on http://0.0.0.0:3000
```

打开 `http://localhost:3000` 看状态页。

### Docker

```bash
docker run -d --name outpost \
  -p 3000:3000 \
  -v $(pwd)/data:/data \
  -e DATA_FILE=/data/data.json \
  -e AUTH_TOKEN=your-secret \
  your-name/outpost
```

## 🛠 添加监控目标

```bash
# 监控一个网站，期望 200
curl -X POST http://localhost:3000/api/monitors \
  -H "Authorization: Bearer your-secret" \
  -H "Content-Type: application/json" \
  -d '{"name":"我的博客","type":"http","url":"https://example.com","expectedStatus":200}'

# 监控一个 TCP 端口（如数据库 3306）
curl -X POST http://localhost:3000/api/monitors \
  -H "Authorization: Bearer your-secret" \
  -H "Content-Type: application/json" \
  -d '{"name":"MySQL","type":"tcp","url":"127.0.0.1:3306"}'
```

## 📡 API

| 方法 | 路径 | 说明 | 鉴权 |
| --- | --- | --- | --- |
| GET | `/` | 状态页 | 否 |
| GET | `/api/status` | 聚合状态（总数 / 正常 / 异常 / 详情） | 否 |
| GET | `/api/monitors` | 监控列表 | 否 |
| POST | `/api/monitors` | 新增监控 | 是 |
| DELETE | `/api/monitors/:id` | 删除监控 | 是 |
| GET | `/healthz` | 服务健康检查 | 否 |

## ⚙️ 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `DATA_FILE` | `./data.json` | 数据文件路径 |
| `AUTH_TOKEN` | 空 | 写接口的 Bearer Token；为空则不鉴权 |
| `CHECK_INTERVAL` | `60` | 默认检测间隔（秒） |
| `HISTORY_LIMIT` | `200` | 每台监控保留的历史条数 |
| `UPTIME_WINDOW` | `86400` | 可用率统计窗口（秒） |
| `WEBHOOK_URL` | 空 | 状态变化时 POST 通知的地址 |

## 🗺 Roadmap

- [ ] 邮件 / Telegram / 钉钉 / 飞书 内置通知
- [ ] 多状态页、密码保护
- [ ] Web UI 直接增删监控（不用 curl）
- [ ] 时间轴可视化（每个目标的历史曲线）
- [ ] Prometheus `/metrics` 导出

## 📄 License

[MIT](./LICENSE)

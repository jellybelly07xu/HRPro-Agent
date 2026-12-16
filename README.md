# HRPro Agent

中国出海电商企业海外员工智能管理助手 · 课程期末作品

## 在线演示（GitHub Pages，免安装）

https://jellybelly07xu.github.io/HRPro-Agent/

- 首页：`index.html`
- 在线演示：`demo/`（使用原界面 + 演示数据；接口由浏览器内存模拟，无需后端）
- 报告材料：`reports/02-report.html`、`reports/03-demo.html`、`reports/04-ai-reflection.html`

在线演示版覆盖浏览、对话式分析、建议单试算与生成、提交审核、审核、回送、例外审批；员工、KPI、规则、设置的修改为只读。

## 完整后端（Render 免费 Web Service）

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/jellybelly07xu/HRPro-Agent)


本仓库同时包含完整 Node 后端：`server/`、`public/`、`shared/`、`data/db.json`。任意 Node 20+ 环境可运行；`render.yaml` 是 Render Blueprint，可一键创建服务。

### 部署步骤

1. 打开 https://render.com ，用 GitHub 登录
2. 点击 **New + → Blueprint**，选择仓库 `HRPro-Agent`，Branch 选 `main`
   （如果使用手动创建：**New + → Web Service** → 选择仓库 → Runtime 选 Node，Build Command 填 `npm install`，Start Command 填 `node server/index.js`）
3. 创建后进入服务的 **Environment**，复制自动生成的 `HR_ACCESS_KEY`（手动创建时自行填一个）
4. 部署完成后会得到 `https://<service>.onrender.com`
5. 打开该地址，页面会要求输入访问密钥，粘贴 `HR_ACCESS_KEY` 的值；之后即可使用完整可写入的原型

`render.yaml` 已包含环境变量：`NODE_VERSION=20`、`HOST=0.0.0.0`、`HR_REQUIRE_KEY=1`、`HR_ACCESS_KEY`（自动生成）。

### 免费实例注意事项

- 空闲约 15 分钟后会休眠，再次打开需要等 30 秒左右启动
- 免费实例磁盘是临时的：重启或重新部署后，数据会恢复成仓库里的演示数据；使用期间的修改不会永久保存
- 需要长期保存数据时，在 Render 上使用持久磁盘或改用外部数据库
- 不要把 `HR_ACCESS_KEY` 或 `data/access.key` 提交到仓库；仓库里的 `data/db.json` 只有合成演示数据

## 本地运行完整后端

需要 Node.js 20 或更高版本：

```bash
node server/index.js
# 打开 http://127.0.0.1:4780
```

不需要 `npm install`（只用 Node 内置模块）。本机访问不需要访问密钥；设置 `HR_REQUIRE_KEY=1` 后所有访问都需要 `HR_ACCESS_KEY`。

## 目录

- `server/`：Node 后端（规则引擎、员工、KPI、建议单、审核、政策层、访问密钥）
- `public/`：原型前端（设置 页面、ECharts/XLSX 本地库）
- `shared/`：中英双语文案
- `data/db.json`：合成演示数据（6 名海外员工、17 条规则、6 张建议单）
- `demo/`：GitHub Pages 用的在线演示（`mock-api.js` 为浏览器端模拟）
- `reports/`：三份网页版报告
- `render.yaml`：Render Blueprint

# 研笺 Yanjian

面向个人与小型科研团队的中文文献工作台。每个账号独立管理文献、分类、PDF、笔记、订阅和模型连接。界面使用 React、TypeScript 和 Vite，服务端使用 Django、SQLite WAL、Gunicorn 与单实例后台任务进程。

## 首次部署

需要 Python 3.10+ 和 Node.js 22.12+。前端可以在另一台机器构建，把 dist/ 同步到服务器的项目根目录。以下命令在项目根目录执行。

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
npm ci
npm run build
.venv/bin/python manage.py migrate
.venv/bin/python manage.py invite --first-admin
```

首次管理员使用生成的一次性邀请码注册。邀请码七天有效，注册后可在「个人设置」生成普通用户邀请码。密码至少十位。第一位管理员注册后，其他初始管理员邀请码自动失效。

在两个终端中分别启动 Web 与后台进程。

```bash
.venv/bin/gunicorn --bind 127.0.0.1:8088 --workers 2 --threads 4 --timeout 150 desk.wsgi:application
.venv/bin/python manage.py worker
```

访问 http://127.0.0.1:8088/ 。默认仅本机访问。可从远端通过 SSH 端口转发访问。将服务提供给多人使用时，建议在 HTTPS 反向代理后运行，设置 YANJIAN_HOSTS 为逗号分隔的实际主机名，并设置 YANJIAN_HTTPS=1。代理应保留 Host 并允许 64 MB 的 PDF 上传。

## systemd 用户服务

默认代码目录为 ~/codes/yanjian。可在 data/service.env 设置 YANJIAN_BIND、YANJIAN_HOSTS、YANJIAN_HTTPS。管理员可通过 YANJIAN_LOCAL_MODEL 指定一个允许访问的私有模型基础地址，例如 http://127.0.0.1:11434/v1 。外部模型仅支持 HTTPS。

```bash
mkdir -p ~/.config/systemd/user
install -m 644 deploy/yanjian*.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now yanjian yanjian-worker
loginctl enable-linger "$USER"
```

升级时先备份 data/，再更新依赖、重新构建前端和运行 migrate，最后执行 systemctl --user restart yanjian yanjian-worker。data/secret 用于密钥加密和会话签名，备份时需与数据库及 PDF 一并妥善保存。服务默认只允许启动一个 worker，重启时会恢复未完成的任务。

## 使用

1. 在「添加文献」粘贴 DOI、arXiv 编号或对应链接获取信息，也可以手动填写并上传 PDF。使用「文献检索」可从 arXiv、PubMed、OpenAlex 搜索近期论文。
2. 勾选一篇或多篇后点击「归类」。每篇论文可加入多个分类，父分类仅列出直接归入的文献。标题指向原始 PDF 或论文主页，下载后的 PDF 在新标签页内阅读。
3. 在「模型管理」填入 OpenAI 兼容的基础地址、API Key 和模型 ID，测试成功后按任务绑定并保存。服务追加 /chat/completions，密钥在后端加密保存。留空任务表示关闭自动调用。新入库论文按绑定生成中文内容，已有论文可以批量触发。外部模型将接收相应的标题、摘要和筛选要求，调用费用由配置者承担。
4. 在「订阅管理」设置英文检索词、来源与每日执行时刻（北京时间）。可立即运行，也可暂停。每次每源获取最新 10 条候选，依据 DOI 或标题去重。高频主题可能漏掉两次运行间超出此窗口的论文。AI 筛选失败时，候选保留为待确认。默认隐藏低相关条目，切换筛选条件可查看。检查「后台任务」和「下载管理」了解错误并重试。
5. 每个账号独立保存自己的文献数据。PDF 仅接受有效直链或手动上传，出版社登录页不能作为 PDF 保存。成功任务保留 30 天，后台任务记录界面显示最近 150 条。单机 SQLite 和前端分页适用于小型团队，当前版本对每个用户一次加载其文献元数据。

## 验证

```bash
npm run build
.venv/bin/python manage.py test desk
.venv/bin/python manage.py makemigrations --check
```

测试使用隔离数据库与模拟的模型响应，无需真实 API Key。

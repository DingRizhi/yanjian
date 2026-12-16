# 研笺 · Yanjian

研笺是一款面向科研人员和小型课题组的文献阅读与管理工具。你可以按研究方向订阅论文，在同一行浏览中英文标题和百字中文速览，展开摘要，再把值得精读的论文归入个人文献库。

> **本项目仅供科研与学习使用，禁止用于任何商业行为。** 禁止销售本项目、提供付费托管服务或将其集成到商业产品中。

**联系邮箱**　[rizhiding@sjtu.edu.cn](mailto:rizhiding@sjtu.edu.cn)

## 主要功能

| 场景 | 功能 |
| --- | --- |
| 追踪新论文 | 从 arXiv、PubMed、OpenAlex 检索，按天订阅或立即检索，自动去重 |
| 筛选候选 | 可限定已发表文献，按 CCF A、中科院大类一区或 JCR Q1 筛选，也可用 AI 判断主题相关性 |
| 快速阅读 | 同格显示中英文标题，提供 100 字以内的中文速览，支持展开中英文摘要 |
| 整理论文 | 多级分类、批量归类、收藏、个人五星评分、阅读状态、笔记、PDF 下载与在线阅读 |
| 多人使用 | 邀请注册。每个账号独立管理文献、附件、订阅和模型连接 |

## 第一次使用

1. 在「全部文献」导入示例论文，或在「添加文献」里粘贴 DOI 或 arXiv 链接。
2. 如需翻译，进入「模型管理」添加兼容 OpenAI 的模型连接。点击「测试连接」，成功后保存。选择「填入全部四项」或逐项选择模型，再点击「保存任务配置」。补充提示词可以留空。
   在文献的「更多操作」中选择「一键全翻」，也可以勾选多篇后批量执行。研笺只补齐已绑定的标题翻译、中文速览和摘要翻译，跳过已有内容和排队中的任务。缺少原文摘要时只翻译标题。需要覆盖已有结果时，可单独选择对应任务。模型调用按服务商规则计费。
3. 在「订阅管理」新建订阅。例如检索词填写 `brain MRI`，选择 PubMed 和 OpenAlex，在「高级设置」里选择近 30 天、仅已发表和所需分级，然后点击「保存并立即检索」。
4. 打开「订阅收件箱」，勾选感兴趣的论文并点击「归类」。已入库的文献会保留在个人文献库中。

填写 AI 筛选要求后，可直接在订阅弹窗中选择本账号的订阅筛选模型，或先保存、稍后绑定。未绑定时照常检索，候选标为「待确认」。在「模型管理」→「订阅筛选」选择模型并保存后，下一次检索会补筛收件箱中尚未处理的候选。

在「模型管理 → 任务分配」设置「订阅检索后自动翻译」并保存。每个账号独立设置，适用于定时和立即检索。新账号默认关闭。选「立即翻译全部新候选」会直接为新增候选排队，包括低相关论文。选「筛选后翻译，跳过低相关」时，有筛选要求的订阅等 AI 筛选成功后再翻译，其余订阅直接翻译。保存设置不会追溯处理历史收件箱，也不取消已排队的任务。可在「后台任务」查看进度。手动添加文献时仍按已绑定的任务处理。

## 本地部署

前端采用 React、TypeScript 和 Vite，服务端采用 Django、SQLite WAL 和 Gunicorn。独立的后台进程负责定时检索、PDF 下载和模型调用。

### 安装与初始化

需要 Python 3.10+ 和 Node.js 22.12+。前端可以在另一台机器构建，把 dist/ 同步到服务器的项目根目录。以下命令在项目根目录执行。

```bash
git clone https://github.com/DingRizhi/yanjian.git
cd yanjian
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
npm ci
npm run build
.venv/bin/python manage.py migrate
# 如需按刊会分级筛选，安装分区目录
.venv/bin/python manage.py rankdata
.venv/bin/python manage.py invite --first-admin
```

首次管理员使用生成的一次性邀请码注册。邀请码七天有效，每位用户可在「个人设置」生成普通用户邀请码。每人最多同时持有三个未使用且未过期的邀请码。历史记录仅本人可见，显示完整邀请码、生成时间、使用状态和到期时间或使用人及使用时间。仅有效码提供复制按钮。旧版没有保存原码的有效记录可补录原码，或确认换新后使旧码失效，原到期时间保持不变。密码至少十位。第一位管理员注册后，其他初始管理员邀请码自动失效。

在两个终端中分别启动 Web 与后台进程。

```bash
.venv/bin/gunicorn --bind 127.0.0.1:8088 --workers 2 --threads 4 --timeout 150 desk.wsgi:application
.venv/bin/python manage.py worker
```

访问 http://127.0.0.1:8088/ 。默认仅本机访问。可从远端通过 SSH 端口转发访问。将服务提供给多人使用时，建议在 HTTPS 反向代理后运行，设置 YANJIAN_HOSTS 为逗号分隔的实际主机名，并设置 YANJIAN_HTTPS=1。代理应保留 Host 并允许 64 MB 的 PDF 上传。

### systemd 用户服务

默认代码目录为 ~/codes/yanjian。可在 data/service.env 设置 YANJIAN_BIND、YANJIAN_HOSTS、YANJIAN_HTTPS。管理员可通过 YANJIAN_LOCAL_MODEL 指定一个允许访问的私有模型基础地址，例如 http://127.0.0.1:11434/v1 。外部模型仅支持 HTTPS。

可选的独立 Ollama 服务模板在 `deploy/yanjian-ollama.service`。把对应平台的 Ollama 运行包和模型放在 `data/ollama-local/`，在该目录的 `gpu.env` 指定 `CUDA_VISIBLE_DEVICES` 为选定显卡的 UUID。模板只监听本机 11439 端口，单并发、8192 上下文，空闲 45 秒后卸载模型。在 `data/service.env` 同时设置 `YANJIAN_LOCAL_MODEL=http://127.0.0.1:11439/v1` 和 `YANJIAN_OLLAMA_MODEL=qwen3.5:27b` 后重启 Web 与 worker。模型管理中填相同的地址和模型 ID，密钥留空。只有该本地连接会走 Ollama 原生接口并关闭思考，云端仍走 OpenAI 兼容接口。

```bash
mkdir -p ~/.config/systemd/user
install -m 644 deploy/yanjian*.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now yanjian yanjian-worker
loginctl enable-linger "$USER"
```

升级时先备份 data/，再更新依赖、重新构建前端和运行 migrate，最后执行 systemctl --user restart yanjian yanjian-worker。data/secret 用于密钥加密和会话签名，备份时需与数据库及 PDF 一并妥善保存。服务默认只允许启动一个 worker，重启时会恢复未完成的任务。

## 文献、模型与订阅说明

点击标题前的「未读 / 在读 / 已读」切换阅读状态。未读对应原来的待读，打开 PDF 仅记录最近阅读时间。分类标签显示完整路径，点击可进入对应分类，点击「未分类」可直接归类。顶部可组合筛选阅读状态、分类、个人星级及刊会级别，按「星级从高到低」排序可优先查看高分论文。

点击第几颗星就评几星，再点当前星级可取消评分。评分和书签收藏相互独立，已评分的收件箱论文不会被自动清理。

1. 在「添加文献」粘贴 DOI、arXiv 编号或对应链接获取信息，也可以手动填写并上传 PDF。使用「文献检索」可从 arXiv、PubMed、OpenAlex 搜索近期论文。
2. 勾选一篇或多篇后点击「归类」。每篇论文可加入多个分类，父分类仅列出直接归入的文献。标题指向原始 PDF 或论文主页，下载后的 PDF 在新标签页内阅读。
3. 在「模型管理」填入 OpenAI 兼容的基础地址、API Key 和模型 ID，测试成功后按任务绑定并保存。服务追加 /chat/completions，密钥在后端加密保存。留空任务表示关闭自动调用。新入库论文按绑定生成中文内容，已有论文可以批量触发。外部模型将接收相应的标题、摘要和筛选要求，调用费用由配置者承担。
4. 在「订阅管理」设置英文检索词、来源与每日执行时刻（北京时间）。点击「保存并立即检索」，或在已有订阅旁点击「立即检索」。结果按 DOI 或标题去重。AI 筛选失败时，候选保留为待确认。默认隐藏低相关条目，切换筛选条件可查看。检查「后台任务」和「下载管理」了解错误并重试。
5. 每个账号独立保存自己的文献数据。PDF 仅接受有效直链或手动上传，出版社登录页不能作为 PDF 保存。成功任务保留 30 天，后台任务记录界面显示最近 150 条。单机 SQLite 和前端分页适用于小型团队，当前版本对每个用户一次加载其文献元数据。

## 高级检索与保留期限

执行 `.venv/bin/python manage.py rankdata` 下载并校验 [ShowJCR 目录快照](https://github.com/hitfyd/ShowJCR/tree/1e537a2717b81e6595b70c493d86adf2c4612934)，仅在服务器 data 目录缓存。完成后重启两个服务。CCF A 按 2026 年第七版的刊会名称匹配，会议全文类型需要额外核实。期刊使用 2025 年中科院大类一区和 Clarivate JCR 任一学科 Q1，两项均限制为 SCIE。分级仅供个人检索参考。

「来源 / 日期」会为已发表的期刊论文显示目录中的影响因子及指标年份，并为收录的刊会显示 CCF A、B 或 C。新记录优先使用 ISSN，历史记录可按刊名匹配。影响因子取自 JCR 2025 快照，年份指指标年份，与论文发表年份无关。未匹配的指标留空，预印本不标注。筛选「CCF A」仍只匹配 A 类。

文献检索和订阅都可以选择「仅已发表」，启用后跳过 arXiv。以 PubMed 的发表状态或 OpenAlex 的正式出版记录为准。多选分级时满足任意一项即可，每源最多检查近期 100 条候选后再截取指定数量，默认返回 10 条。未知等级不会命中。原有记录缺少发表证据时不会自动认定为已发表。

过期清理默认为 0（永久保留）。设为正数后从每条订阅首次收到候选的时间计算。旧版候选从升级时间开始计时。已入库、已评分、收藏、分类、已打开站内 PDF、有附件、有笔记或存在进行中任务的记录受保护。候选在所有订阅都到期后才会自动删除，同一订阅记录已清理的标识以防重复入箱。

模型连接支持保存前测试，编辑时更换地址需要重填 Key。若某个服务需要代理，在 data/service.env 配置 YANJIAN_MODEL_PROXY（HTTP 代理地址）和 YANJIAN_MODEL_PROXY_HOSTS（逗号分隔的精确域名），再重启服务。代理仅应用于指定 HTTPS 模型域名。

## 验证

```bash
npm run build
.venv/bin/python manage.py test desk
.venv/bin/python manage.py makemigrations --check
```

测试使用隔离数据库与模拟的模型响应，无需真实 API Key。

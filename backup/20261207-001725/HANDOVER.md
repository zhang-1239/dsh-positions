# 持仓成本台（DSH 插件）交接文档

> 最后更新：2026-12-04
> 用法：新会话开始时，把这份文件路径发给助手即可继续。
> 位置：`D:\PositionsWorkbench\HANDOVER.md`

---

## 1. 项目是什么

一个 DSH（DeepSeek Harness）**客户端插件**，侧边栏名称「**持仓成本台**」，页内顶部两个页签：

- **持仓成本台**：个人持仓/成交/成本记录，导入（CSV/Excel/截图 OCR）、分组、测算、图表、归档。
- **理论库**：灵感 / 字段标准 / 策略卡 / 交易日志 / 数据库 五个 Tab，用来沉淀交易规则并验证胜率。

设计约束（用户明确要求，改代码前必读）：

1. **不做行情、不联网取价**，只有用户自己录入/导入的数据；
2. 侧边栏名字必须保持「持仓成本台」，不要看起来像炒股软件（上班隐私）；
3. **理论库与持仓数据完全隔离**：各自独立的文件、路由、组件；
4. 不允许静默丢弃/自动改写数据，任何跳过都要显示出来让用户确认；
5. 改页面优先只动理论页，不要动持仓页；
6. **用户说停就停**：发布 npm / 推送 GitHub 的事不要再主动提，等用户明确说。

---

## 2. 代码位置

```
D:\PositionsWorkbench\plugin\
├─ index.js          # 服务端（Node）：数据读写、HTTP 路由、OCR 调用、导入导出、理论库/评价规则
├─ client.js         # 浏览器端（React + h() 手写）：两个页面的全部 UI
├─ seed.js           # 首次启动示例数据（东方财富，分组 A股/ETF）
├─ cordis.patch.yml  # 插件注册 patch
├─ package.json      # 版本 0.10.11（npm 上最新发布的是 0.3.4）
├─ scripts\
│  ├─ quotes_to_tsv.mjs  # 把 dsh-gs 的 quotes_*.json + holdings.csv 转成可粘贴 TSV
│  ├─ ocr.ps1        # Windows PowerShell 5.1 + WinRT OCR（必须随包发布）
│  ├─ make_shots.py  # 截图脚本
│  ├─ publish-*.mjs  # 发布脚本（npm / GitHub）
│  └─ _archive\      # 166 个一次性 patch/test 脚本，已归档，可整体删除
├─ test\
│  ├─ server.test.mjs   # 12 个服务端测试，改 index.js 后必跑
│  └─ client.smoke.mjs  # 理论库渲染冒烟（假 React，无浏览器），改理论页后跑
└─ backup\
   ├─ 20261204-124830\  # 做 T 分组前的完整备份
   ├─ 20261204-182035\  # 做理论库联动前的备份
   ├─ 20261204-185920\  # 数据库 P2 后
   └─ 20261204-205117\  # 27 组合评价引擎后
```

运行环境：

- 本地安装方式：`link:`（插件目录 = 工作目录），**改服务端要重载插件**（插件管理里关掉再打开），**改客户端 Ctrl+R**；
- Node：`C:\Users\lenovo\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe`；
- 只有 PowerShell 5.1，没有 pwsh（本机 PowerShell 版本较老，脚本注意兼容）。

---

## 3. 数据存储（都在 `%LOCALAPPDATA%\dsh-positions\`）

| 文件 | 内容 |
| --- | --- |
| `state.json` | 持仓数据：`stocks[]`、`groups`、`columns`、`feeRules`、`charts`、`ui`、`notes`、`calc`、`archived` 等 |
| `theory.json` | 理论库：`inbox`、`standards`、`cards`、`logs`、`items`、`values`（**数据集已迁走**） |
| `positions.sqlite` | **数据库的真库**（0.8.0，`node:sqlite`）：`datasets`、`dataset_rows`、文件源元数据 |
| `data\` | **固定数据文件夹**（0.8.2 启动自动建）：放你从网上下的 CSV / Excel，数据库页可一键打开/扫描 |
| `state.json.backup-<ts>.json` | 导入 JSON 前的自动备份 |

关键数据结构：

```js
// 持仓记录
{ date:'2026-12-01', time:'14:44:51', side:'买入'|'卖出'|'分红'|'红利税',
  price, qty, amount?, feeOverride?, excluded:false,
  color:'#fee2e2', groupId:'g...', groupLabel:'T1' }

// 理论库
inbox:    [{ id, text, tag:'term'|'idea'|'avoid', convertedTo:''|'card'|'standard', createdAt }]
standards:[{ id, name, tag, logic, output, content, note }]
cards:    [{ id, name, tag, action:'buy'|'sell'|'wait', ifText, thenText, elseText }]
logs:     [{ id, date, symbol, stage, cardId, entryReason,
             emotionBefore, emotionAfter, planned, deviation, pnl, pnlRatio, review }]

// 数据库（theory.json 的 datasets）
datasets: [{ id, kind:'table'|'eval27', name, note, createdAt, updatedAt,
  fields:  [{ key:'f1', label:'市值', type:'text'|'number'|'date'|'enum', unit:'亿', options:['大','中','小'] }],
  derived: [{ key:'d1', label:'强弱判断', otherwise:'弱',
              rules:[{ when:[{ key:'f1', op:'>', value:1000 }], output:'强' }] }],
  rows:    [{ id, date:'2026-12-01', values:{ f1:1200, f2:'大' }, tags:['机构'], updatedAt }] }]

// 字段标准（0.6.0 起可执行：kind=text 是文档；band/combo 是真正会算的字段）
standards: [
  { id:'text...', name, tag, kind:'text', logic, output, content, note },           // 旧的纯文档标准
  { id:'std-band-vol',  name:'量比档', kind:'band',
    inputs:[{key:'vol',label:'量比',type:'number'}],
    outputs:[{key:'band',label:'档位',type:'enum',options:['低','中','高']}],
    source:{ mode:'manual'|'import'|'ai'|'web', note, url, updatedAt },
    version: 3, effectiveFrom: '2026-12-05', updatedAt: '...',
    versionHistory: [{ version: 3, effectiveFrom: '2026-12-05', changedAt: '...' }],
    engine:{ mode:'constant', thresholds:{low:0.8,mid:3} } },
  { id:'std-band-turn', name:'换手档', kind:'band',
    inputs:[{key:'turn',...},{key:'industry',...}],
    engine:{ mode:'industry', industryInput:'industry',
             industries:[{name:'银行',low:1,mid:3},{name:'默认',low:3,mid:7}] } },
  { id:'std-band-amp',  name:'振幅档', kind:'band', engine:{ mode:'industry', ... } },
  { id:'std-27', name:'27组合评价', kind:'combo',
    inputs:[{key:'volBand',type:'standard',ref:'std-band-vol',refOutput:'band'}, ...3 个],
    outputs:[{key:'id'},{key:'meaning'},{key:'value'},{key:'score'}],
    engine:{ combos:[{id,vol,turn,amp,meaning,value,score} x27] } }
]

// 数据库（theory.json 的 datasets）
datasets: [{ id, kind:'table'|'eval27', standardId, name, note, createdAt, updatedAt,
  fields:  [{ key:'f1', label:'市值', type:'text'|'number'|'date'|'enum', unit:'亿', options:[] }],
  derived: [{ key:'d1', label:'强弱判断', otherwise:'弱',
              rules:[{ when:[{ key:'f1', op:'>', value:1000 }], output:'强' }] }],
  rows:    [{ id, date:'2026-12-01', values:{ f1:1200, f2:'大' }, tags:['机构'], updatedAt }] }]

// eval27 是「从 standards 派生出来的只读视图」，不再单独存规则
//（服务端每次 saveEval27 / saveStandards 后重算并随 state 返回）
```

`time` 只用于排序，**界面只显示日期**。

理论库补充：

- 0.4.0：页签名「收集箱」→「**灵感**」，分类 `idea 想法 / term 名词 / avoid 避雷`；
- 0.4.0：`cards[].action` 是量化动作（**buy 买入红 / sell 卖出绿 / wait 等待灰**），旧卡缺省回落 `wait`；
- `cards[].tag` 是自由文本（下拉候选来自字段标准的 `tag`），服务端不再用固定白名单改写；
- `logs[].cardId` **可以指向已删除的卡**（「仅删卡，保留日志」），界面显示「(已删除)」；加载时不再丢弃这类日志；
- `logs[].pnl` 没填时按 0 处理，所以「未结算」的日志在胜率里算未盈利，暂不区分；
- `datasets[].rows[].values` 只保留**当前字段定义里存在的 key**；删字段前客户端会提示会清掉多少行；
- `datasets[].rows[].date` 是 as-of 日期（回测防偷看未来），非法日期清成空串，底部提示「N 行缺日期」；
- `datasets[].derived` 是判断列：`when[{key,op,value}] → output`，都不命中用 `otherwise`；引用不存在字段的规则会被剔除；
- `eval27.industries` 缺「默认」会自动补；`eval27.combos` 不是 27 条时回落内置默认；
- 0.6.0：27 组合规则改为存在**字段标准**里（4 个可执行标准：量比档 / 换手档 / 振幅档 / 27组合评价），`eval27` 变成从 standards 派生的只读视图；旧 `theory.eval27` 会自动迁移进标准，不丢数据；
- 0.6.0：`datasets[].standardId` 指向使用的标准（eval27 数据集默认 `std-27`），数据行只存输入值；
- 评价结果（档位/编号/含义/评分）**不落盘**，每次按标准现算，改阈值历史自动重算；

---

## 4. 已实现功能清单

### 4.1 持仓页

- 记一笔：股票名、日期、方向（买/卖/分红/红利税）、价格、数量、费用、**时间（可空；日期是今天且没填时间时自动补当前时间）**；明细表日期后跟一个灰色时间；
- 分组管理：分组名、排序、组内股票顺序；
- 表头管理：内置列 + 自定义列（文本）、排序、删除；
- 持仓表：市值/仓位/成本/盈亏，展开某只股票看明细；
- 明细表：
  - 列：日期、方向、价格、数量、费用、当次含费用投入、累计数量、累计投入、累计成本、类型、操作；**列表按 date+time 升序（旧→新）**，同日多条按时间排；
  - 左键多选（高亮）、右键菜单（颜色 + 最近使用色 + 自定义取色 + 编辑/删除）；
  - 多选后「**补时间**」：按从上到下的顺序批量填 `HH:MM`，一次调用 `setRecordsTime` 重排（0.6.1）；
  - 颜色写到 td（CSS 变量 `--row-bg/--row-fg`），深色自动白字；
  - 表头 sticky；「显示最近 N 条 / 共 X 条」可配置（`ui.ledgerLimit`）；
  - 日期区间、方向筛选；「加载更早 / 全部」；
  - 行内编辑（价格/数量/费用/备注/颜色/**日期+时间**）、↑↓ 调序、删除、计入图表开关；
  - **T 分组**：多选行 → 标记为 T 组（自动 T1/T2…，买入自动不计入图表，卖出计入）；同组行左侧彩色竖条 + T 标签；已标记行不能重复标记（服务端 400 兜底）；清除分组；
- 测算：添加多组测算、保存、对比，不写入历史；
- 费率规则：券商 → 分类（A股/ETF 等）→ 佣金/印花税/过户费，启用一条；
- 归档 / 恢复 / 删除股票；
- 备注；
- 图表（每只股票独立配置）：
  - 主/副指标（累计成本、累计投入、累计数量、当日盈亏等），各自独立轴、独立图型（折线/柱状/面积）；
  - **每个数据点画小圆点**；
  - 悬停显示日期 + 数值；
  - 图下时间轴可拖动框选，`一屏 N 条`（默认 30）；
  - **全工作日展示**：按工作日铺开，缺失日沿用前一日值；
  - 未计入图表的记录只隐藏点，不重算累计值；
- 导入：
  - 粘贴 / 拖拽 / 选择文件（CSV、XLSX）；
  - 截图识别：Windows 本地 OCR（坐标）→ 文本模型结构化 → 行预览 → 确认导入；
  - 联网识别开关（`ui.vision`），发送截图前提示；
  - 列映射、模型映射、负数数量=卖出、分红金额、重复检测、逐行可编辑、无效行标红不静默丢；
  - **成交时间列**：表头写「时间 / 成交时间 / 交易时间」会单独映射成 `time`（0.6.2 起，不再和日期抢列）；导入后按 `date+time` 插入，源文件顺序不影响结果；
  - **截图识别带时间**（0.6.3）：OCR/视觉模型的输出 schema 加了 `time`，识别结果会走「日期 时间」合并列；
  - 导入完成后按 `date + time` 排序该股票；
- 数据互通：导出/导入 JSON（导入前自动备份）；
- 顶部按钮：费率 / 数据互通 / **重新读取**（= 重新 GET state）。

### 4.2 理论库（5 Tab）

- **灵感**（原「收集箱」）：输入框 + 分类（想法 / 名词 / **避雷**）+ 保存；列表倒序；每条可编辑、删除；未转化的可「转为策略卡 / 转为字段标准」，转化后标记且不再显示按钮。
- **字段标准**（字段管理）：一列字段，**点行展开只读详情**（类型 / 标签 / **规则来源** / 输入字段 / 输出字段 / 规则摘要 / **规则明细（只读）** / 说明 / 备注）；**编辑按钮在行右侧**（没有「展开/收起」字样），点「编辑」才进入可编辑态——文档标准改文字，分档/组合标准改规则（阈值、27 组合含义/价值/评分）并可标「规则来源：手动 / 导入 / AI / 联网」，保存走 `saveStandards`。
  - **四种规则来源**（0.8.4）：手动直接改表格 / 导入 JSON（带校验）/ **AI 生成**（只支持分档标准，用当前模型生成行业阈值候选，标 ai，需核对后保存；运行中按钮显示「AI 生成中…」并禁用）/ **检索提示词**（生成一段让联网 AI 去查行业阈值的提示词，复制到 DeepSeek 网页版跑，再把 JSON 贴回导入）；
  - **联网获取已移除**：实测插件进程 `fetch` 被环境阻断（`fetch failed`），插件自己上不了网；要真联网只能在外部浏览器/AI 里跑提示词；
  - **最近更新**：详情显示 `规则来源` 的更新时间（导入/AI 会自动写入）；
  - 阈值表列名是 **低 / 中 / 高**（高列只读显示 `>中`），比较关系写在列里，不写在表头；
  - **编辑态就地编辑**（0.8.8）：点「编辑」后，同一批格子直接变成输入框（标签 / 规则来源 / 内容说明 / 备注 / 生效日期 / **输入字段 / 输出字段** / 规则本体）——输入/输出可改显示名、改类型、增删；引擎真正依赖的那几个（band 的 vol/turn/amp/industry、combo 的引用字段、band/combo 的内置输出）标「必用」不可删；
  - **版本**（0.7.4）：内容变了才升版本（服务端对比 name/tag/kind/logic/output/content/note/inputs/outputs/engine），升版本自动带生效日期，保留最近 20 条 `versionHistory`；详情显示「v3 · 生效 2026-12-05」；
  - **被引用**（0.7.4）：详情显示哪些数据集（多少行）和哪些组合字段在用它；
- **策略卡**：名称、量化动作（**买入红 / 卖出绿 / 等待灰**，卡片名前的圆点+文字）、适用标签（下拉来自字段标准，自由文本，不再被白名单改写）、IF/THEN/ELSE；顶部有「全部 / 买入 / 卖出 / 等待」筛选（带数量）；卡片显示验证次数、胜率（带分子/分母）、平均盈亏比、按计划比例、最近验证日期；展开看关联日志（日期/标的/阶段/盈亏/盈亏比/是否按计划，点「编辑」直接跳到日志表单）；展开区有「记录一笔验证」——直接带入该卡新建日志，保存后自动回到这张卡并展开；编辑时列表隐藏当前卡；删除卡二选一：连日志一起删，或「仅删卡，保留日志」。
- **交易日志**：日期（默认今天）、标的、关联策略卡（必填）、阶段（突破期/回踩期/震荡期）、入场理由、入场前/后情绪、是否按计划（否则偏离原因必填）、盈亏、盈亏比、复盘；填表时顶部显示所选卡的 IF/THEN/ELSE 对照；列表筛选（日期/策略卡/标的）、显示阶段与盈亏比、编辑、删除；所属卡已删除的日志显示「(已删除)」并给出条数提示。
- **数据库**：自定义「数据集」= 一张表；字段类型 文本/数值/日期/单选（数值可带单位、单选可配选项）；行 = 一条记录，带 **as-of 日期**、可打标签；支持按值/标签筛选、增删字段与行、整表保存、**CSV/TSV 粘贴导入**（表头对字段名，对不上直接报错不丢列；0.7.6 起可直接选 CSV/TSV 文件读入）；**判断列**用「当 字段 运算 值 → 结果」算 大/中/小 之类结论，不改原始值；新建时有模板：空白 / **股票档案**（游资·机构分类）/ **27组合评价**。数据存 `theory.json`，**只手工录入/导入，不联网取数**。
  - 数据放哪：**数据集存在 `positions.sqlite`**（0.8.0 起，不再放 theory.json）；`theory.json` 里只留理论库本身；
  - **文件源**（0.8.0/0.8.2）：固定数据文件夹 `%LOCALAPPDATA%\dsh-positions\data`（启动自动创建，页面上有「打开文件夹」按钮）；把 CSV/Excel 丢进去 → 「扫描」→ 点文件名建数据集（库里只存**绝对路径 + 表头 + 列映射**）；数据集详情显示文件路径与同步时间，点「从文件同步」重新读文件覆盖行；
  - **库结构 / SQL**（0.8.1，**0.10.3 起界面移除**）：`inspectDb` / `queryDb` 动作仍保留（测试用），但数据库页不再展示表结构与 SQL 框；数据表页只保留「刷新表」+ 表列表。
  - 外部打开：`positions.sqlite` 可用 DB Browser for SQLite / DBeaver / VS Code 的 SQLite 插件直接看；SQLite 本身不带界面；
  - 为什么不是「直接查文件」：SQLite 不能读 CSV，只能导入/同步；要真正零拷贝直查需要 DuckDB（需要额外原生依赖，本环境没有），所以先用「文件源 + 同步」；
- **理论页 5 个主标签（0.11.0）**：灵感 / 策略卡 / **回测** / 交易日志 / 数据库；「字段标准」仍是数据库的子页（分段按钮在主标签下方）：
- **数据集懒加载（0.11.1）**：GET 理论库时数据集只带 `rowCount`，不再把行塞进列表；点开某张表时客户端调 `getDataset` 取整表；`dbLoadDatasets({ withRows: false })` 只做 `COUNT(*)`；回测本来就用 `iterate()` 流式，不加载行。仍然会占内存的只有"当前打开的那一张表"。选字段标准（带版本）+ 选数据集 + 把字段输入映射到表的列 → 服务端用 `dbRead.prepare(...).iterate()` **逐行流式**读取 `dataset_rows`，边读边算，只保留汇总 + 前 50 行样本；结果存 `theory.backtests`（最多 20 次），action `runBacktest` / `deleteBacktest`。分档标准汇总低/中/高计数，组合标准汇总命中组合；**注意**：数据集列表仍会把行读进内存（用于行数/预览），大数据量下一步改懒加载。
- **界面调整（0.14.8）**：联网设置齿轮固定推到标题行最右侧（`margin-left:auto`），持仓页与理论库一致。联网设置改为右上角小齿轮（持仓页与理论库都有，共用一个 `NetModal`）；理论库副标题加「目前在制作中，暂不可用。」；数据表行布局修正（表名固定宽省略号、字段摘要可缩、按钮 nowrap 不竖排）。所有会写数据的按钮都有 busy 态并禁用——导入（导入中…/等待中）、同步文件（同步中…）、扫描（扫描中…）、刷新数据库表（刷新中…）、执行规则（执行中…）、保存规则（保存中…）、保存数据集（保存中…）；执行中关闭弹窗**不会中断**后台请求，结果仍会写回表。导入/同步时数字列会去掉千分位逗号与末尾 `%` 再转数值（`"1,862"` → `1862`），否则会被当文本、规则和回测都用不了。编码探测改为「UTF-8 严格解码失败或中文占比明显低于 GBK 时用 GBK」；表行右侧新增「同步文件」（文件源表），同步时**同时用文件表头更新列名**，可修复早先编码错误导入的乱码列名；时间列 `"2026-10-08,四"`（日期+星期、带引号逗号）能正确解析出 `row.date`。CSV 编码自动识别（UTF-8 严格失败则按 **GBK** 解；支持 UTF-16 BOM），解决同花顺导出中文乱码；行数上限 5000 → **200000**（分钟线够用）；文件导入/同步时从「时间/日期」列解析出 `row.date`（YYYY-MM-DD），不再提示"缺日期"；SQLite 区块按钮改名「刷新数据库表」；「处理规则」弹窗**始终**显示内置模板（可给任意表加）。数据表页分成两块——上「**文件（数据文件夹）**」：路径 + 扫描 + 待导入文件（虚线行 + 导入）；下「**SQLite 数据库**」：库文件路径（`theory.dbFile`）+ 新建表 + 表列表（每行 表字段 / 处理规则）。SQLite 就是一个本地文件 `positions.sqlite`，所有表、行、规则都在里面。保存按钮有「保存中…」且禁用；同表同名同逻辑重复保存复用原 id（不再产生重复规则）；「编辑」在原规则卡片内就地改；模板 RSI 默认 **6**（东财/通达信 6/12/24 口径）；量比新增 `mode:'sameMinute'` = 当前分钟量 ÷ 过去 5 个交易日同一分钟均量（分时量比口径），`mode:'bar'` 仍是过去 N 根均量；计算结果写回 `dataset_rows.values_json`（SQLite），不是内存。`applyRule` 支持 4 种加工步骤，执行后把结果写成新列并回写 SQLite（重跑覆盖）：
- **界面调整（0.14.7）**：
- **加载状态（0.14.6）**：
- **千分位数字（0.14.5）**：
- **GBK 与表头修复（0.14.4）**：
- **导入修复（0.14.3）**：
- **数据表分区（0.14.2）**：
- **规则交互与口径（0.14.1）**：
- **规则执行器（0.14.0）**：
- **处理规则（0.13.0）**：
  - `vwap`：当日累计成交额 ÷ 累计成交量（`unit:'手'` 时 ×100；`金额/总手` 两列名可配）；
  - `rsi`：按指定价格列算 Wilder RSI（period 可配，连续分钟序列，跨日不重置）；
  - `lowest`：前低（`mode:'today'` 当天此前最低，第一根用昨日最低；`prevDay` 昨日最低）；
  - `volratio`：当前量 ÷ 过去 N 根均量（period 可配）。
  - 规则写在内置模板「日内四件套」里（口语说明 + JSON 逻辑），点「用这个模板」→ 保存 → 执行；分钟列不需要单独加，时间列前 10 位即日期。每张表行右侧「表字段」后有「处理规则」按钮；规则 = 名称 + 口语说明 + 执行逻辑（JSON/伪代码），存 `datasets.rules`（SQLite `datasets.rules` 列，0.13.0 自动 ALTER）；一条表可存多条规则，可编辑/删除/执行；action `saveRule` / `deleteRule` / `applyRule`（**执行器还没接**，applyRule 会明确报错）；规则语言用插件自己的 JS（不用 VBA/Python），逻辑以 JSON 步骤描述，便于复用与版本化。回测页两种模式——「字段标准」（原分布统计）和「策略卡条件」；策略卡模式选卡 + 数据表 + 价格列 + 方向（买/卖信号）+ **持有期可选（1/3/5/10/20/60 交易日，默认 5）** + 条件行（列/运算/值，多个 AND）。引擎逐行判断信号，用价格列算未来 N 日收益（卖信号反向），汇总信号数、胜率、平均收益、最好/最差 + 前 50 样本。均线/RSI 等指标仍需在数据库表里先有列（插件不猜）。
- **策略卡回测（0.12.0）**：
  - **数据来源**：数据需求对话（AI 多轮）+ 数据源对比；
  - **表字段（0.10.9）**：「表字段」按钮在新建行（顶部），弹窗里可改字段名/类型/单位/选项、增删字段，保存即生效；表行里不再放这个按钮；
  - **数据表**：最上面一行小灰字「数据位置：路径」+ 蓝色「扫描」/「API接口」；扫描结果以虚线行出现在表列表；新建行：选字段建输出表 / 建输出表 / 刷新表 / 共 N 张表 / 提示（0.10.13 删掉「空白表」，只从字段生成表）；扫描/刷新是右下角 toast（2.8 秒消失）；理论页顶部 note 4 秒自动消失（0.10.14 修：别把 note 定时器加到持仓页，持仓页没有 note 变量，会导致整页空白）；
  - **展开=纯明细（0.10.10）**：打开表后只显示「筛选/粘贴导入 + 只读数据表 + 行数/删除/撤销/保存」；字段管理卡片不再出现在展开区，字段编辑只在顶部「表字段」弹窗；判断列编辑暂时没有入口（原在字段卡片里）。
  - **表格只读预览（0.10.9）**：去掉 as-of 日期列、标签列、操作列；单元格纯文本（11px），保留「粘贴导入」。
  - 「空白表」只建 SQLite 表，不往数据文件夹写文件；数据文件夹只放外部导入的原始文件；
  - **保存反馈（0.10.4）**：保存按钮旁显示「已保存 时间（N 行）」或「保存失败：原因」；表行点一下打开、再点「收起」；「空白表」只存 SQLite，不往数据文件夹写文件（文件夹只放外部导入的原始文件）。
  - **同一文件重复建表修复（0.10.2）**：同路径再点 → 复用已有表并按最新文件覆盖行；启动/读取时自动把「同路径多张表」合并成行数最多的一张；
  - **字段**：原字段标准管理（点行看详情、编辑按钮改规则/输入输出）；
  - 默认落在「数据库 → 数据表」；
  - **行 id 修复（0.10.1）**：行 id 原来用 `Date.now()+4位随机`，几百行时生日碰撞导致 `UNIQUE constraint failed: dataset_rows.id`；改成自增序号 + 随机，插入冲突时自动换新 id 重试。
- **量化五步**：灵感（假设）→ 策略（规则）→ **回测/验证** → 交易日志（实盘）→ 数据库（数据）；回测这一步目前只做了「27 组合试算」和「记一笔验证」，没有独立回测引擎。
- **联网设置（0.8.5）**：理论页右上角「联网设置」→ 两个页面级开关（**理论页默认开、持仓页默认关**，存 localStorage `dsh-positions-net`）；理论页关掉后「AI 生成 / 检索提示词」隐藏；持仓页关掉后「联网智能识别」不能开启。注意这只是**功能门控**，插件进程本身出不了网（实测 `fetch failed`），真正的联网查询仍靠「提示词 → 外部 AI → 导入」。
- **联网取数（0.8.6/0.8.7）**：`aiRules` 支持 `useWeb:true` → 先抓东方财富行业板块实时数据（`push2.eastmoney.com/api/qt/clist/get?fs=m:90+t:2`，字段 f8 换手率、f7 振幅），按行业名匹配后作为提示词里的「锚」，再让模型给阈值；**提示词与匹配都按「全部一级行业」处理**（已有 12 个必须包含，模型返回的新行业会自动补进表格，上限 80）；抓到数据时来源标 `web`、备注写「东方财富板块数据 + AI 生成于 日期」。「联网设置 → 测试联网（东方财富）」可诊断插件进程能否出网，结果写 `theory.netProbe`。注意：这只是**实时快照**，不是历史分布，阈值仍需人工核对；抓不到会直接报错（不再静默降级）。
- **表头管理（0.9.3）**：只显示列名，不显示「内置/自定义/字段输出」标签；每列一行：名称 + **说明输入框**（引用字段时自动带字段的「内容说明」，用户可改）+ **显示/不显示文字按钮** + ↑↓ + 删除；`columns[].visible` 控制页面是否展示，`columns[].desc` 是说明（表头悬停可见）；action `updateColumn {key, patch}` 改 visible/desc/label。
- **数据准备三件套（0.9.5，数据库页）**：
- **字段输出 → 数据库 → 持仓（0.9.2）**：
  - **数据需求对话**：多轮 AI 对话（消息存 `theory.chat`），讲清用途/频率/字段，AI 给获取方案与导入办法；action `aiChat`（同步转单轮 prompt 带历史）、`clearChat`；
  - **数据源对比**：东方财富 / 同花顺 / 通达信 / 聚宽 能拿什么、导出格式、是否要会员；
  - **股票基础信息模板**：代码 / 名称 / 上市日期 / 行业 / 板块 / 总股本 / 流通股本 / 备注，导出后直接导入；
  - 表头管理里的「引用字段输出」直接**从字段标准列出所有输出**（不再依赖先选数据集），勾选即加列、取消即删列；
  - 列定义 `columns[].source = {kind:'standard', standardId, output}`；服务端按 `standardId` 自动找有该字段数据的表（eval27 / `kind:'standard'` 都行），按股票名匹配、取 `date ≤ 今天` 最新一条算值；
  - 数据库 `datasets` 增加了 `input_map` 列（0.9.2，老库会自动 ALTER 补上），`kind:'standard'` 的表靠它把字段输入映射到表列；
  - 数据库页「选字段建输出表」：选一个可执行字段（如「振幅档」），生成数据集 `kind:'standard'`（字段 = 股票 + 该字段的输入，`inputMap` 记录映射），表格**最后一列**自动算该字段输出；
  - 表头管理的「引用字段输出」块**始终显示**：没有可引用输出时给出提示（先去数据库「建输出表」并保存），读不到理论库会显示错误；
  - 取数规则：服务端 GET `/positions/state` 时按 `matchField`（默认股票名列）匹配股票名、取 `date ≤ 今天` 的最新一条，算字段输出后塞进 `stock.published[列key]`；客户端只渲染；
  - 数据集必须有「股票」列且股票名与持仓一致；没有日期时按最新一条算。
- **27 组合评价**（数据库内 `kind:'eval27'` 的数据集，`standardId:'std-27'`）：
  - **规则全部在字段标准里**（量比档 / 换手档 / 振幅档 / 27组合评价），数据库只存输入值；
  - 每行填 日期/股票/行业/量比/换手率/振幅 → 按标准依赖递归算三档 → 命中 27 组合 → 显示编号、市场含义、实战价值、优先级评分；
  - 行尾「记一笔」直接生成交易日志（关联策略卡，review 预填组合含义）；
  - 数据库页只有「评价记录 + 试算」，**没有规则设置**（0.7.0 把 27 项挪进字段）；
  - **表 1 行业阈值**：量比全局阈值 + 每个行业 4 个数字，可增删行业；
  - **表 2 27 组合**：3×3×3 彩色矩阵（红≥4分/黄3分/绿≤2分）+ 可编辑含义/实战价值/评分；
  - 评价记录页有「试算」：选行业 + 填三个数，不写数据直接看命中编号与含义；
  - 默认规则来自用户 `D:\dsh-gs\pingjiayemian` 的 `rules_core.json` / `rules_thresholds.json`（2026-09-18 快照，13 个行业含「默认」）。
- 统计：验证次数 = 引用日志数；胜率 = 盈亏>0 条数 / 总条数；平均盈亏比 = 均值；按计划 = planned 条数 / 总条数。
- 页签按钮统一加大（`.pos-mini.pos-theory-tab`，34px / 13px）。

数据库的数据流转（设计，P3 未实现）：

1. ~~P2 派生列~~ 已做；
2. **P3 发布到表头**：用户显式点「发布到持仓表头」→ 把某派生列映射成持仓页自定义列，写 `state.columns`（跨模块写入必须是一次显式动作，不能自动同步）；
3. 取数仍靠手工 / CSV / 截图 OCR 导入；「联网判断」不实现（违反约束 1）；
4. 量化分层（用户 2026-12-04 定的路线）：数据 → 策略 → 回测 → 执行/复盘；**小样本本地库先跑通，全市场交给聚宽这类平台，结果 CSV 导回**，不在插件里接在线行情。
5. 0.6.0 起规则已按 B 方案拆进**字段标准**（4 个可执行标准，组合标准引用三个分档标准）；`datasets[].standardId` 决定用哪套标准；界面上的「三张表」= 标准视图 + 数据视图，不是物理三表。

---

## 5. HTTP 接口

```
GET  /positions/state
POST /positions/action            { type, payload }
POST /positions/parse-xlsx
POST /positions/map-columns
POST /positions/recognize         { data, mediaType, skipOcr? }
GET  /positions/export-json
POST /positions/import-json

GET  /theory/state
POST /theory/action               { type, payload }
```

持仓 action（主要）：
`addTrade, updateRecord, deleteRecord, deleteStock, setGroup, setVariant, setPrice, setDayPnl, saveCalc, setNote, setField, setChart, setUi, moveRecord, setRecordsTime, sortRecords, setRecordsGroup, clearRecordsGroup, setRecordColor, toggleExcluded, setVision, saveFeeRule, deleteFeeRule, setActiveFeeRule, archiveStock, unarchiveStock, setGroupOrder`

理论库 action：
`addInbox, updateInbox, deleteInbox, convertInbox, saveStandard, saveStandards, deleteStandard, saveCard, deleteCard, saveLog, deleteLog, saveDataset, deleteDataset, scanDir, openFolder, createFileDataset, syncFileDataset, inspectDb, queryDb, aiRules, testNet, saveEval27, saveTheory, deleteTheory, setValue(遗留)`

`deleteCard` payload：`{ id, keepLogs? }`；`keepLogs:true` 只删卡、保留关联日志。
`saveEval27` payload：`{ rules }`，服务端会规范化并写回 4 个标准（向后兼容旧客户端）。
`saveStandards` payload：`{ standards }`，按 id 合并（可一次保存多个标准）。

所有 action 返回 `{ ok, state }` 或 `{ ok, theory }`；错误返回 4xx + `{ ok:false, error }`。

---

## 6. 实现细节 / 踩过的坑（很重要）

1. **图片识别**：
   - 主路径：`scripts/ocr.ps1`（必须随包发布）→ 输出 UTF-8 JSON（含词与坐标）→ Node 组行 → 文本模型（`ctx.llm.stream`，`reasoningEffort:'off'`）→ JSON 行；
   - 兜底：`ctx.attachments.saveImages([...])` 拿到 attachment ref，再发 `{type:'image', attachment:ref}` 给模型；
   - 不要把图片直接塞 data URL 给模型（会被拒/空响应）；
   - PowerShell 必须用 `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe`（5.1），WinRT 类型投递要用 shipped 脚本，临时脚本会被 GBK 破坏。
2. **数值输入**：受控数字框不要每敲一下 clamp（会 30→3→103）；用文本 state + blur/Enter 提交。
3. **表格行背景**：`<tr>` 上的 backgroundColor 会被单元格吃掉，用 CSS 变量写到 td。
4. **右键菜单**：`pos-ctx-mask` 全屏遮罩 + 固定定位；点外面关闭。
5. **明细筛选后的索引**：必须先 `map((r,i)=>({r,i}))` 再 filter/slice，编辑/删除用**原始 index**。
6. **排序（0.6.1/0.6.2 改过）**：`addTrade` 新记录按 `date+time` **插入到正确位置**（不再一律追加到末尾）；编辑日期/时间会重排该股票；导入结束时仍调 `sortRecords`；**没有 time 的记录只能按插入顺序排**（同一天多条时无法还原真实先后，导入时务必带上「成交时间」列）；手动 ↑↓ 仍可覆盖顺序，但下次按日期编辑会再次重排。
7. **分红**：不再自动扣 20% 税；分红减少成本、红利税增加成本；两种输入同一处理。
8. **T 组规则**：标记时买入置 `excluded=true`、卖出置 `false`；重复标记服务端拒绝。
9. 客户端注册：**同一个 slot 只调一次 `inject`**，在回调里 register 多个面板。
10. 服务端 `normalizeRecord` 里 `color/groupId/groupLabel` 必须在使用前声明（分红分支在前面，否则 TDZ 报错）。
11. `client.js` 末尾 `return { inject, apply, __test: { TheoryPage, cardStats } }`——`__test` 只给 `test/client.smoke.mjs` 用，别删。
12. 真实 GUI 里插件是 `link:` 安装：改 `index.js` 要在插件管理里关掉再打开（重载），改 `client.js` 只要 Ctrl+R。
13. **不要用 PowerShell 批量改写中文文档**：`Get-Content`/`Set-Content` 在 5.1 下按 ANSI 读会写坏 UTF-8（本文件就被这样毁过一次）。改文档用编辑器/`[System.IO.File]::WriteAllText` + UTF8 无 BOM。
14. `client.js` 是手写 `h()`，深层嵌套容易丢括号；改完先 `node --check`，再跑 `client.smoke.mjs`。

---

## 7. 验证方式

```powershell
# 语法
node --check D:\PositionsWorkbench\plugin\index.js
node --check D:\PositionsWorkbench\plugin\client.js

# 服务端测试（12 项，全绿才算过）
node D:\PositionsWorkbench\plugin\test\server.test.mjs

# 理论库页面渲染冒烟（假 React，不用浏览器；改理论页后跑）
node D:\PositionsWorkbench\plugin\test\client.smoke.mjs

# 两个一起
npm test   # 在 plugin 目录下

# 从 dsh-gs 的行情快照转出可粘贴的 TSV（离线，不联网）
node D:\PositionsWorkbench\plugin\scripts\quotes_to_tsv.mjs ^
  --quotes D:\dsh-gs\pingjiayemian\data\quotes_20261106.json ^
  --holdings D:\dsh-gs\pingjiayemian\holdings.csv --out %TEMP%\eval-20261106.tsv
```

接口自测示例（端口看当前 GUI URL）：

```js
fetch('http://127.0.0.1:<port>/positions/action', {
  method:'POST', headers:{'content-type':'application/json'},
  body: JSON.stringify({ type:'addTrade', payload:{ name:'测试', date:'2026-12-01', side:'买入', price:10, qty:100 } })
}).then(r=>r.json()).then(console.log)
```

注意：测试脚本请用**临时股票名**，测完 `deleteStock` 清理，不要污染用户真实数据。

---

## 8. 已知限制 / 待办

- **未发布**：本地 0.10.11，npm 上 0.3.4（旧的分红自动扣税逻辑）。发布需要 `secret/token.txt`（npm + GitHub token），用户说先不发布；
- **数据库已在 SQLite**（`positions.sqlite`，`node:sqlite` 零依赖）；`theory.json` 里的旧 `datasets` 只会在首次启动时迁移一次；
- 文件源是「同步」不是「直查」：SQLite 不能读 CSV，同步会覆盖库里的行；文件表头/列数变了会拒绝同步（不静默丢列）；要零拷贝直查得换 DuckDB（需原生依赖，未做）；
- 截图识别依赖本机 Windows OCR 语言包；没有中文识别器时会报 `NO_ENGINE`；
- 图表是 SVG 手写，数据点很多（>1000）时可能要优化；
- 理论库没做「AI 生成分析」；**规则计算不走 AI**（确定性代码），AI 只用于导入时提取文本；
- **P3 未做**：持仓页自定义列还不能「引用字段」——目前字段结果只显示在数据库表里；下一步按「股票 + 最新日期 ≤ 今天」取值发布到表头；
- 字段的「规则来源」中**导入已通**（粘贴 JSON）；AI 生成、联网抓取还没有入口；联网抓取会突破「不联网」约束，需用户明确同意后再做；
- 字段的输入/输出定义（inputs/outputs）目前固定，不能在界面增删；数据集引用字段的「发布到持仓表头」（P3）未做；
- **AI 生成规则是「模型凭知识写」不是「上网查」**：实测插件进程无法访问外网（fetch failed），所以 AI 给的行业阈值必须人工核对，或用「检索提示词」到外部 AI 跑；
- **版本目前只记录，不做按行复算**：评价结果总是用「当前版本」算，历史数据不会按当时版本重算；要做真正可复现，需要给评价行快照 `evalVersion`；
- `logs[].pnl` 未填按 0 处理，胜率里算作未盈利（没有「未结算」状态）；
- **27 组合评价**：四象决策表（趋势位置/偏态/股东户数）**没做**——股东户数取不到、偏态需要另算，口径在 `D:\dsh-gs\pingjiayemian\docs\DATA_NOTES.md`；
- 数据库还没有排序/列宽记忆、分页；整表一次请求保存，行数上千要改增量；
- 判断列只支持单条件（AND 语义留了 4 个条件的位置，界面暂只编辑 1 个）；
- 持仓页 `重新读取` 基本只用于外部改动 state.json 的场景；
- `scripts/_archive` 可整体删除。

---

## 9. 下一会话怎么开始

把这句话发给新会话即可：

> 读 `D:\PositionsWorkbench\HANDOVER.md`，继续开发 DSH 插件「持仓成本台」（本地 0.10.11，未发布，别主动提发布）。先跑一遍 server.test.mjs 确认干净。

继续时的默认纪律：

1. 改之前先看第 1 节约束；
2. 大改动先备份 `plugin\client.js` / `index.js` 到 `plugin\backup\<时间戳>\`；
3. 服务端改完跑测试 + 重载插件；客户端改完 `node --check` + 跑 client.smoke + 让用户 Ctrl+R；
4. 不要动用户真实持仓数据，测试用临时股票并清理。

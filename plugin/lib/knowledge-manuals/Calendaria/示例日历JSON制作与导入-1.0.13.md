# 示例日历 v1.1

导入文件：`示例战役-示例日历-Calendaria-v1.1.json`。下载文件夹里也放了一份相同文件。

适用：用户导出的 Calendaria 1.0.13 格式。

## 导入步骤

1. 在新世界启用 Calendaria，打开「设置 → 模组设置 → Calendaria → 设置面板」。
2. 找到「日历 / Calendar」页，点击「打开导入器 / Open Importer」。
3. 来源选择「Calendaria JSON」，上传上面的 v1.1 文件。预览应显示：12个月、7个星期日名、3轮月亮、全年336天，日期为348年5月1日。
4. 点击「导入」，在随后打开的日历编辑器里点击「保存」。回到设置面板，选用新建的「示例日历 Solamnic Calendar（示例战役·中文）」。
5. 打开「设置日期与时间」，核对为 **348 AC，花绿月（第5月）1日，08:00**。同版导入器处理日期时没有传入时分，因此08:00需要手动确认设置。

导入时使用新的日历ID（例如 `solamnic-zh-v1-1`）。原来的三份JSON均未修改。v1.0是制作过程记录，实际导入请使用v1.1。

## 已配置的内容

- 一年12个月，每月28天，一周7天，每天24小时；全年336天，无闰年、闰月或额外节日。
- 月份和星期译名以用户2026-11-01消息为准，名称保留中英文。星期顺序：林那拉Linaras、帕拉斯Palast、马哲塔Magetag、奇力诺Kirinor、米莎姆Misham、巴库凯Bakukal、布兰查Bracha；分别对应星期日至星期六。
- 月初从林那拉开始，28日为布兰查；未额外指定每周休息日。
- 季节按附件月份分配：12、1、2月冬季；3至5月春季；6至8月夏季；9至11月秋季。
- 普通温带天气沿用用户的`json.json`，并把季节配置键对齐到春季、夏季、秋季、冬季。温度和概率是原导出配置，不是对卡拉曼官方气象的考证。未加入剧情天气、剧情事件或日期固定的「圣光之夜」。
- 显示AC／PC纪年。未向日历JSON添加货币字段，也没有更改任何角色的货币。

| 月份 | 名称 |
|---|---|
| 1 | 新寒月 Newkolt |
| 2 | 深寒月 Deepkolt |
| 3 | 河绿月 Brookgreen |
| 4 | 青绿月 Yurthgreen |
| 5 | 花绿月 Fleurgreen |
| 6 | 渚暑月 Holmswelt |
| 7 | 炎暑月 Fierswelt |
| 8 | 皓暑月 Paleswelt |
| 9 | 丰烬月 Reapember |
| 10 | 金烬月 Gildember |
| 11 | 暗烬月 Darkember |
| 12 | 霜寒月 Frostkolt |

## 三轮月亮

| 月亮 | 周期 | 渐盈／满月／渐亏／新月各阶段 |
|---|---|---|
| 索林纳瑞 Solinari（白月） | 36天 | 每阶段9天 |
| 卢尼塔瑞 Lunitari（红月） | 28天 | 每阶段7天 |
| 努伊塔瑞 Nuitari（黑月） | 8天 | 每阶段2天 |

按用户确认，**348 AC花绿月1日**是本团自定的三月开始渐盈基准，源自附件的演示起点，不是已经考证的官方历史天象。白月第10天进入满月，红月第8天进入满月，黑月第3天进入满月。跨月和跨年持续循环。

需要调整时：日历编辑器 → 月亮 → 各月亮的参考日期与参考月相。当前参考日期为348年5月1日，参考月相为「渐盈」，偏移为0。三月只显示和计算月相，不施加法术加值。

## 核验范围和来源

已完成JSON解析、12×28天、四季全年覆盖、月相阶段长度、普通天气范围、模块图标文件存在性、原文件SHA256不变检查；并在离线环境执行同版原生导入器的`transform`与`validate`，结果有效。原生数据模型和服务器导入尚未实测：本次本机relay返回`fetch failed`。

结构与方法依据用户的三份导出JSON，以及官方仓库`release-1.0.13`（提交`7ced9bc6062d80a47b50011ab8ba86872a16bcf1`）：

- [示例日历内置模板](https://github.com/Sayshal/Calendaria/blob/release-1.0.13/calendars/krynn-solamnia.json)
- [同版导入说明](https://github.com/Sayshal/Calendaria/blob/release-1.0.13/docs/Importing-Calendars.md)
- [同版格式标记](https://github.com/Sayshal/Calendaria/blob/release-1.0.13/docs/Format-Tokens.md)
- `scripts/importers/calendaria-importer.mjs`第41行起：读取当前日期；第99行起：格式转换。
- `scripts/importers/base-importer.mjs`第116行起：日期应用；第140行起：导入验证。
- `scripts/data/calendaria-calendar.mjs`第328行起：纪年；第402行起：时间单位；第1224行起：月相；第1518行起：季节范围。

完整生成代码和上游源码位于工作区`99_临时草稿`；同目录`示例日历-v1.1-校验记录.json`保存输入哈希、输出哈希和核验结果。

# 电吉他练习台 · FretLab

自用电吉他练习工具：网页版 + 安卓 App（APK）。练琴音色、判定、扒歌分析、谱面渲染全部在本地完成；找谱爬虫在 App 内置服务里直接抓 吉他社 / Ultimate Guitar。

## 功能

| 模块 | 内容 |
| --- | --- |
| 练习台 | 指板地图（音阶高亮 + 点击发声）、调音器（麦克风听音）、节拍器（细分 / 渐进提速 / Tap）、和弦库（指法图 + 和弦进行跟弹）、效果器/音箱模拟（Clean / Crunch / Rock / Metal / Lead，增益失真 → 三段均衡 → 合成箱体卷积 → 延迟，参数可调，支持选 USB 音频输入设备）、录音机（WAV 存本机，开监听录效果后的湿声） |
| 跟弹练习 | 8 条基础练习句 + 20 条风格乐句（布鲁斯/摇滚/五声/放克），麦克风逐音判音高与拍子，连续达标自动提速 |
| Jam 伴奏 | 布鲁斯 12 小节 / 流行 G-D-Em-C / 摇滚 Em-C-G-D / 放克 A9 实时合成伴奏循环；当前和弦 + 推荐音阶指板；开麦提示“在不在调”；录即兴 |
| 曲库 | 14 首内置谱（公版旋律 + 原创练习曲），alphaTab 引擎渲染（六线谱 / 五线谱+六线谱 / 仅五线谱）、光标跟随、播放、变速、循环；支持导入 `.gp3/.gp4/.gp5/.gpx/.gp7/MusicXML/alphaTex/PDF` |
| 扒歌室 | 本地音频变速循环（App 内“从手机音乐库选择”或系统文件选择器）、调性 + 和弦草稿（可改、和弦切分可选每小节/每 2 拍/每拍、和弦谱视图）、自动扒谱：**AI 档**离线 Basic Pitch 神经网络（复音：和弦/双音/分解和弦，可调试灵敏度与试听）、**快速档**逐帧 YIN 单音、听写板（点指板记音 → 一键生成六线谱）、自动分配弦/品 → 生成六线谱（alphaTex）或乐谱图 PNG / PDF 存进谱库 |
| 曲库 | 14 首内置谱（公版旋律 + 原创练习曲），alphaTab 引擎渲染（六线谱 / 五线谱+六线谱 / 仅五线谱）、光标跟随、播放、变速、循环；支持导入 `.gp3/.gp4/.gp5/.gpx/.gp7/MusicXML/alphaTex/PDF/图片谱`；生成的六线谱可“保存此谱到谱库” |
| 找谱 | 爬虫搜 吉他社（中文歌）+ Ultimate Guitar（英文歌）；能直接看的图片谱/文字谱优先显示；GTP 文件可下载后导入本地看 |
| 课程 | 实操衔接课 18 节 + 乐理课堂 12 课（3 阶段、带小测与掌握进度），可直接跳转到对应工具/练习/曲目 |
| 我的 | 练习统计、谱库、跟弹成绩、版本检查与一键升级（GitHub Release） |

## 目录

```
index.html / styles.css     网页入口与样式
js/                         前端模块（theory/dsp/audio/atex/scores/fileStore/views...）
vendor/                     alphaTab（MPL-2.0，谱面渲染与播放）、pdf.js（PDF 渲染）
functions/                  网页版找谱后端（Edge Function，与 App 内 Kotlin 爬虫同一套逻辑）
android/                    安卓工程（WebView 壳 + 内置 LocalServer + Kotlin 爬虫 + 升级安装器）
dev/                        本地联调服务器与纯逻辑测试
dist/                       发布产物（网页目录）
```

## 本地开发

```bash
node dev/tests.mjs          # 纯逻辑测试（DSP / 和弦识别 / alphaTex / 曲库）
node dev/serve.mjs          # 本地联调：http://127.0.0.1:4173/（静态 + 找谱接口）
```

## 打包安卓 APK

1. 同步网页到 App 资源：`rm -rf android/app/src/main/assets/www && mkdir -p android/app/src/main/assets/www && cp -r dist/. android/app/src/main/assets/www/`
2. 需要 JDK 17+ 与 Android SDK（`android/local.properties` 里配好 `sdk.dir`）：
   ```bash
   cd android
   JAVA_HOME="<JDK 路径>" <gradle 8.13 路径>/bin/gradle assembleRelease
   ```
3. 产物：`android/app/build/outputs/apk/release/app-release.apk`（签名 keystore 在 `android/fretlab-release.jks`，自用）

## 发版与 App 内升级

- 打 tag（如 `v1.5`）并创建 GitHub Release，把 `FretLab.apk` 挂到该 Release 附件
- App 的“我的 → 关于与升级”会读 `api.github.com/repos/kill4w/fretlab/releases/latest`，比较版本号后一键下载并由系统安装；下载时 GitHub 直连、gh-proxy 中继都失败会兜底改下自家站点 `/download/FretLab.apk`；检查更新失败会切自家站点 `update.json`
- 仓库私有化会导致匿名检查失效，请保持 Public

## 第三方声明

- [alphaTab](https://alphatab.net) v1.9.0 — MPL-2.0（谱面渲染/播放，署名保留在谱面内）
- [Basic Pitch](https://github.com/spotify/basic-pitch)（`@spotify/basic-pitch` 1.0.1 网页版 + TensorFlow.js 3.21，Apache-2.0，版权 Spotify AB）— 离线复音扒谱模型（`vendor/basicpitch/` 内含 LICENSE）
- [pdf.js](https://mozilla.github.io/pdf.js/) — Apache-2.0（PDF 渲染）
- 公版旋律（小星星、欢乐颂、两只老虎、生日快乐、新年好、铃儿响叮当、送别、绿袖子）仅作教学编排

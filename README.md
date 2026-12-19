# 电吉他练习台 · FretLab

自用电吉他练习工具：网页版 + 安卓 App（APK）。练琴音色、判定、扒歌分析、谱面渲染全部在本地完成；找谱爬虫在 App 内置服务里直接抓 吉他社 / Ultimate Guitar。

## 功能

| 模块 | 内容 |
| --- | --- |
| 练习台 | 指板地图（音阶高亮 + 点击发声）、调音器（麦克风听音）、节拍器（细分 / 渐进提速 / Tap）、和弦库（指法图 + 和弦进行跟弹）、效果器/音箱模拟（Clean / Crunch / Rock / Metal / Lead，增益失真 → 三段均衡 → 合成箱体卷积 → 延迟，参数可调，支持选 USB 音频输入设备）、录音机（WAV 存本机，开监听录效果后的湿声） |
| 跟弹练习 | 13 条基础练习句（含闷音+开放音、滑弦、击勾弦开放弦/跨弦、切分节奏等技巧）+ 20 条风格乐句（布鲁斯/摇滚/五声/放克），麦克风逐音判音高与拍子，连续达标自动提速 |
| Jam 伴奏 | 布鲁斯 12 小节 / 流行 G-D-Em-C / 摇滚 Em-C-G-D / 放克 A9 实时合成伴奏循环；当前和弦 + 推荐音阶指板；开麦提示“在不在调”；录即兴 |
| 曲库 | 23 首内置谱：公版旋律 + 原创练习曲 + 3 首技巧示范（滑弦、推弦/揉弦、闷音切分）+ 6 首经典 Riff 教学节选（Smoke on the Water / Seven Nation Army / Iron Man / Back in Black / Paranoid / Enter Sandman，简化练习版，版权归原作者）；alphaTab 引擎渲染（六线谱 / 五线谱+六线谱 / 仅五线谱，支持滑弦/推弦/揉弦/击勾弦/闷音记号）、光标跟随、播放、变速、循环；支持导入 `.gp3/.gp4/.gp5/.gpx/.gp7/MusicXML/alphaTex/PDF/图片谱`；生成的六线谱可“保存此谱到谱库”；看谱页「导出 PDF」（alphaTab 分页渲染 → 多页 PDF 存谱库，内置谱/GP/AI 谱通用） |
| 扒歌室 | 本地音频变速循环（App 内“从手机音乐库选择”或系统文件选择器）、**识别当前位置的音（音名）**（给出 C/D/E + 唱名 + 频率并弹参考音）、调性 + 和弦草稿（可改、和弦切分可选每小节/每 2 拍/每拍、和弦谱视图）、**自动测速 + 自动对齐第 1 小节起点**、自动扒谱：**AI 档**离线 Basic Pitch 神经网络（复音 / 单旋律两模式，灵敏度三档与试听，一次最多 60 秒）、**快速档**逐帧 YIN 单音、**结果可编辑**（逐音 ▶ 试听 / 删 / 改弦品、点指板补音）→ 生成六线谱（alphaTex）或乐谱图 PNG / PDF 存进谱库；**分轨扒谱（仅安卓 App）**：离线 htdemucs_6s ONNX 支持**整首 / AB 片段 / 前 15 秒**流式分块（边算边写、内存不随歌曲变长），拆成 鼓/贝斯/其他/人声/吉他/钢琴 6 轨，可试听；“用这条 → 自动扒谱”= 切换该轨 + 自动测速对齐 + 自动 AI 扒谱（模型首次联网下载约 130MB；吉他/钢琴两轨为实验性拆分，钢琴常进吉他轨；建议 8GB 内存手机） |
| 找谱 | 爬虫搜 吉他社（中文歌）+ Ultimate Guitar（英文歌）；能直接看的图片谱/文字谱优先显示；GTP 结果卡片支持「选择已下载的 GTP / 谱文件直接看谱」（吉他社附件需登录下载，App 不绕过登录；下载后一键导入 alphaTab 看谱/播放，并可导出 PDF）；谱库里的文本谱/图片谱可「存为 PDF」 |
| 课程 | 实操衔接课 18 节 + 电吉他技巧篇 12 节（五和弦/护弦→闷音→击勾弦→滑弦→推弦→揉弦→节奏与经典 Riff，每节直达跟弹练习或曲谱；按常见零基础教程脉络原创整理，参考 B 站“帅帅是把电吉他”技巧篇等公开教程的课程顺序）+ 乐理课堂 12 课（带小测与掌握进度）+ 练耳·音名听辨（随机吉他音→选 C/D/E 或唱名，带连对统计） |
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
- App 的“我的 → 关于与升级”会读 `api.github.com/repos/kill4w/fretlab/releases/latest`，比较版本号后一键下载并由系统安装；下载依次尝试 GitHub 直连 → gh-proxy 中继 → jsDelivr 镜像（仓库内 `apk/FretLab.apk`）→ 自家站点 `/download/FretLab.apk`；检查更新失败会切自家站点 `update.json`（其中 `apkPath` 可直接写绝对 URL）
- APK 约 16MB（内置 ONNX Runtime 压缩后 13MB）；站点发布对 20MB 级产物会上传超时，所以浏览器下载走 jsDelivr 镜像（`https://cdn.jsdelivr.net/gh/kill4w/fretlab@main/apk/FretLab.apk`）或 GitHub Release 附件
- 仓库私有化会导致匿名检查失效，请保持 Public

## 使用与维护（不依赖 Qoder 账号）

- 所有产物都在外部、可独立使用：网站 `https://fretlab-5gp9ak1rbxj.qoder.zone`、APK 镜像 `https://cdn.jsdelivr.net/gh/kill4w/fretlab@main/apk/FretLab.apk`（+ GitHub Release 附件）、代码 `https://github.com/kill4w/fretlab`、分轨模型由 App 首次联网从 hf-mirror / HuggingFace 下载后存本机。App 运行、分轨、AI 扒谱、看谱全部离线本地完成，不需要 Qoder。
- 手机端常见问题：① 整首分轨慢/费电（每 7.8 秒一段，3~4 分钟歌约 1~5 分钟）——先用“前 15 秒”或 AB 片段验证；② 第一次分轨要下 130MB 模型，网络差时重试或换 Wi-Fi；③ 分轨时占用内存较大，建议 8GB 内存手机；④ htdemucs_6s 的「吉他/钢琴」两轨是实验性拆分，钢琴常被分进吉他轨——按“哪条有声音”选轨，AI 扒谱不挑乐器；⑤ 真实歌曲的自动扒谱仍是草稿级，用“识别当前位置的音（音名）”“逐音 A/B 对照”“删/改/补音”人工修成能用的谱。
- 课程页新增「练耳 · 音名听辨」：随机吉他音 → 选 C/D/E 或唱名，练“听到音就知道音名”，与扒歌室的“识别当前位置的音”配合使用。
- 重新打包 / 发版步骤见上（`node dev/tests.mjs` → 同步 `dist` 与 `android/.../assets/www` → `gradle assembleRelease` → 更新 `dist/update.json` 与 `apk/FretLab.apk` → 发布站点 → push + tag + GitHub Release）。

## 第三方声明

- [alphaTab](https://alphatab.net) v1.9.0 — MPL-2.0（谱面渲染/播放，署名保留在谱面内）
- [Basic Pitch](https://github.com/spotify/basic-pitch)（`@spotify/basic-pitch` 1.0.1 网页版 + TensorFlow.js 3.21，Apache-2.0，版权 Spotify AB）— 离线复音扒谱模型（`vendor/basicpitch/` 内含 LICENSE）
- [ONNX Runtime](https://onnxruntime.ai)（`com.microsoft.onnxruntime:onnxruntime-android` 1.32.0，MIT）— 安卓端分轨推理运行时
- [htdemucs_6s ONNX](https://huggingface.co/alekshandru/htdemucs-6s-onnx)（MIT 许可的社区导出；算法来自 [Demucs](https://github.com/facebookresearch/demucs)，MIT）— 6 轨音源分离模型（`htdemucs_6s_fp16weights.onnx`，约 130MB，App 首次分轨时联网下载，不随 APK 打包）
- [pdf.js](https://mozilla.github.io/pdf.js/) — Apache-2.0（PDF 渲染）
- 公版旋律（小星星、欢乐颂、两只老虎、生日快乐、新年好、铃儿响叮当、送别、绿袖子）仅作教学编排

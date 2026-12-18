# 题图 WebP 瘦身执行计划

状态：2026-12-18 已上线，结果见[执行计划](执行计划.md)。2026-12-17 编写，2026-12-18 按“试卷黑白印刷”的先验改为灰度 q80。

执行者开工前先读 [AGENTS.md](../AGENTS.md)、[README](../README.md) 和 [数据与标签规范](数据与标签规范.md) 第 3、4、6 节。实际进度写进 [执行计划](执行计划.md)，不要写在本文件里。

## 1. 为什么要做

GitHub Pages 规定发布站点不能超过 1 GB。2026-12-16 发布后，`dist` 已经到了 933,019,151 字节。本文的 MB 一律按 10^6 字节计：

| 组成 | 体积 | 说明 |
| --- | ---: | --- |
| `images/` | 864.7 MB | 16,685 张 PNG，占 93% |
| `data/` | 36.6 MB | 逐卷 JSON 与索引 |
| `vendor/mathjax/` | 24.1 MB | 整个 `mathjax/es5` 都拷了进来 |
| `client/` | 7.5 MB | 构建期分片 |

- 每多一卷，站点约增加 1.5 MB。剩余空间约 67 MB，只够约 45 卷。积累库里已经有 23 卷标着“待发布”。
- `scripts/check-public.mjs` 末尾的 `bytes<1024**3` 也会在体积到达 1 GiB 时让 CI 构建失败。
- 题图里 76% 是 24 位 RGB PNG，但大多数其实是黑白线图，来自扫描或截图，带噪点，平均每像素 3.1 bit，用 PNG 格式压不下去。

**先验：试卷都是黑白印刷。** 学生拿到的纸卷上所有图都是灰度的，题图里的颜色只是电子版来源带进来的，或者是扫描偏色，对作答没有意义。核对过题文中提到颜色的 93 道题，说的都是“肥皂膜呈彩色条纹”“把红色滤光片换成绿色”这类物理现象，不需要从图里辨认颜色。所以发布副本统一去色，效果和纸卷一致。

方案对比（随机抽 3,000 张；PSNR 以“原图去色、白底合成”为参考）：

| 方案 | 体积（占原 PNG） | 中位 PSNR | 最差 1% | 最低 |
| --- | ---: | ---: | ---: | ---: |
| 彩色 WebP q85 | 15.7% | 44.4 | 39.1 | 38.2 |
| 灰度 WebP q85 | 14.5% | 44.6 | 39.2 | 38.5 |
| **灰度 WebP q80（采用）** | **12.5%** | 42.8 | 37.2 | 36.3 |
| 灰度 WebP q75 | 10.8% | 41.2 | 35.5 | 34.3 |
| 灰度 16 级 + WebP 无损 | 15.3% | 39.8 | 33.6 | 31.1 |
| 灰度 16 色 PNG | 21.5% | 41.9 | 33.1 | 26.9 |

- 单纯去色只省约 8%，因为有损 WebP 本来就只用很低的分辨率存颜色。去色的主要好处是可以把质量降到 q80：比彩色 q85 再小约 20%，最差的图仍在 36 dB 以上。
- 只留 16 级灰度的方案，照片会出现明显色阶，反而更差。

考虑过但不采用的做法：

- **缩小分辨率**：按 `width_mm` 换算，题图约 217 dpi，正好介于手机高清屏（约 192–288 dpi）和打印（300 dpi）之间，再缩会损失清晰度。
- **AVIF**：微信内置浏览器和较旧的 iOS 设备支持情况不确定，不采用。

全量试转换的结果（sharp 0.34.5、libwebp 1.6.0，去色、白底合成、`quality 80, effort 6`）：

- **体积**：16,685 张题图从 864,721,865 字节降到 105,206,080 字节，剩 12.2%。站点总体积预计从 933 MB 降到约 174 MB。按每卷约 0.25 MB 计算，不超过 1 GB 还能再放约 3,300 卷。
- **画质**：以原图去色、白底合成为参考，PSNR 中位数 42.8 dB，最差 1% 为 37.3 dB，最低 35.4 dB，没有一张低于 35 dB。像素尺寸全部不变；解码后 R、G、B 三个通道的差不超过 1，即确实是灰度。
- **速度**：本机 32 核下全量转换用时 124 秒。

作为对比，彩色 q85 全量是 132,496,216 字节（15.3%），而且有 122 张低于 35 dB。

## 2. 目标与边界

**目标**：在 `dist` 里，题图以灰度 WebP 发布，像素尺寸不变。站点体积降到 300 MB 以下，同时保证站点显示、浏览器打印和 PDF 服务的行为都不变。

**以下内容不能动**，碰了任何一条就停下来问负责人：

- `public/data/`、`public/images/`、`metadata/paper-catalog.json`、`scripts/export-bank.mjs` 以及导出合同都保持原样。`public/images/<sha256>.png` 仍然是公开投影和入库的格式。
- 不能让 `scripts/lib/diff.mjs` 认为已上线题目“内容变化”，也不使用 `--allow-change`。题目 JSON 里的 `src` 保持 `images/<sha>.png`。
- 不改 PDF 服务、`pdf-service/deploy_remote.py`，也不碰原 MCP 的 `active.json`。PDF 服务用的是服务器上自己 release 里的 PNG，XeLaTeX 不支持 WebP。
- 不缩放、不裁切图片：WebP 的宽高必须等于题目 JSON 里的 `width`/`height`。
- 校验不能放松：`check-public.mjs dist` 仍要逐张核对图片集合，而且一一对应。体积上限只能收紧，不能放宽。
- 脚本、测试和页面里不能写死卷数、题数或图片数。

**编码参数**：先按白底合成透明部分，再去色，然后编码为有损 WebP，`quality 80, effort 6`。去色只作用于 `dist` 里的发布副本，`public/images` 的 PNG 不变。如果之后要调整质量，只改一个常量。

## 3. 实施步骤

在 `main` 上切出 `codex/webp-images` 分支。每完成一步就跑一遍受影响的测试。

### 3.1 构建期转换模块

新建 `scripts/lib/web-images.mjs`，负责把 `dist` 里的 PNG 转成 WebP：

- 导出常量 `WEB_IMAGE_QUALITY = 80`、`WEB_IMAGE_EFFORT = 6`、`WEB_IMAGE_GRAYSCALE = true`。全仓库只在这里定义一次。
- 导出 `convertDistImages(distDir, { cacheDir })`：
  1. 列出 `distDir/images/*.png`，文件名必须匹配 `^[a-f0-9]{64}\.png$`。
  2. 每张图先查缓存 `cacheDir/<encoderKey>/<sha>.webp`，查不到就用 sharp 编码：

     ```js
     sharp(png).flatten({ background: '#ffffff' }).grayscale().webp({ quality, effort })
     ```

     网站没有深色模式，题图都放在白色卡片里，所以铺白底后显示效果不变。`encoderKey` 由 sharp 版本、`sharp.versions.webp`、是否去色、quality 和 effort 拼成，任何一个变了，缓存自动失效。
  3. 先把缓存写到临时文件，再改名，避免并行构建或中断时留下半截文件。
  4. 校验 WebP 的宽高等于原 PNG，然后写入 `distDir/images/<sha>.webp`，删掉对应的 PNG。
  5. 并发数用 `os.availableParallelism()`。
  6. 返回 `{ images, png_bytes, webp_bytes, encoded, cached }`。
- 在 `package.json` 的 devDependencies 里加入 `sharp`，锁定到具体版本（本机试验用的是 0.34.5），并更新 lock 文件。
- 在 `.gitignore` 里加入 `/.cache/`。缓存目录固定为仓库根下的 `.cache/web-images`。

### 3.2 接入 Vite 构建

在 `vite.config.ts` 里加一个插件，在 `closeBundle` 阶段调用 `convertDistImages('dist', …)`，并打印一行统计。

- 只在 `vite build` 时运行。`npm run dev` 仍然直接用 `public/images` 里的 PNG。
- CI（`npm run build`）和 `scripts/publish.mjs` 都直接调用 `vite build`，挂在插件上两边都能生效，不用另写步骤。
- 先确认 Vite 8 在 `closeBundle` 时已经把 `public/` 复制进了 `dist`。现有的 MathJax 拷贝也依赖这一点。如果顺序不对，改用合适的钩子，并在提交说明里写明原因。

### 3.3 前端引用

[src/render.ts](../src/render.ts) 里 `figure()` 的 `img.src = url(b.src)` 改为：

```ts
img.src = url(import.meta.env.PROD ? b.src.replace(/\.png$/, '.webp') : b.src);
```

- 改之前先用 `rg "images/|\.png" src` 确认这是唯一的引用点。2026-12-17 核对时只有这一处。
- 题干、选项、原卷答案、AI 参考答案和浏览器打印都走 `figure()`，这一处改完就全覆盖了。

### 3.4 Service Worker

把 [public/sw.js](../public/sw.js) 里的 `CACHE_NAME` 从 `zpb-runtime-v1` 改为 `zpb-runtime-v2`。新 SW 激活时会删掉旧缓存，释放用户浏览器里缓存的旧 PNG。缓存策略本身不改。

### 3.5 `check-public.mjs` 区分 public 和 dist

- `root=public` 时：行为完全不变。
- `root=dist` 时：
  - 题目 JSON 里的 `src` 仍要求是 `images/<sha>.png`。
  - 对应的 `dist/images/<sha>.webp` 必须存在，文件头是 `RIFF....WEBP`。
  - 解析 VP8 / VP8L / VP8X 头，宽高要等于 JSON 里的 `width`/`height`。
  - `public/images/<sha>.png` 必须存在，这样每张 WebP 都能追溯到一张已校验的 PNG。
  - `dist/images` 里不能剩下 PNG。目录内容要和引用集合（扩展名换成 `.webp` 之后）完全一致。
- 体积上限从 `1024**3` 收紧为 `1e9`，与 GitHub 的“1 GB”取保守口径一致。超过 `8e8` 时往 stderr 打印预警，但不让检查失败。输出的 JSON 里保留 `bytes`。（上线后补充：`public/` 模式不再设硬上限，超过 2 GB 只提醒，见执行计划。）

### 3.6 线上验证

[scripts/publish.mjs](../scripts/publish.mjs) 在“线上站点验证”这一步会从最新一卷里取一张图请求线上地址（约第 258 行）。改成：

- 把路径映射成 `.webp`；
- 校验返回成功，而且内容开头是 `RIFF` 并且含有 `WEBP`。

### 3.7 CI 缓存

在 `.github/workflows/pages.yml` 的 `npm run build` 之前加一步 `actions/cache`：

- 缓存路径：`.cache/web-images`
- key：`web-images-${{ hashFiles('package-lock.json') }}-${{ github.run_id }}`
- restore-keys：`web-images-${{ hashFiles('package-lock.json') }}-`、`web-images-`

缓存目录按 `encoderKey` 分子目录，所以用旧缓存恢复也不会混入错误参数编出来的图。没有缓存时会全量转换，本机 32 核实测见第 1 节；CI 只有 4 核，会慢一些，但每张图都是独立任务。

### 3.8 测试

新增 `tests/web-images.test.mjs`：

- 在临时目录里生成几张小 PNG（灰度、RGB、带透明各一张）。
- 转换后：PNG 被删除，WebP 宽高不变，返回的统计正确。
- 把 WebP 解码后，每个像素的 R=G=B（已去色），而且没有 alpha 通道；原来透明的区域变成白色。
- 第二次转换时全部命中缓存（`encoded === 0`）。
- 文件名不合法时报错。

再给 `check-public` 的 dist 模式补一个用例，覆盖缺图、多余文件、残留 PNG、宽高不符四种情况。

### 3.9 文档

- [数据与标签规范](数据与标签规范.md) 第 3 节：在“公开静态产物”后面补一句：`dist/images/<sha256>.webp` 是构建期从同名 PNG 派生的发布副本，公开投影和合同仍然是 PNG。第 6 节同步。
- README：在“开发与更新”部分补一句，说明构建会把题图转成 WebP，以及缓存目录在哪。
- [执行计划](执行计划.md)：记录进度和验收结果。

### 3.10 可选：精简 MathJax

单独提交，不要和上面的改动混在一起。现在整个 `mathjax/es5` 都被拷进了站点（23 MB），但页面只加载 `tex-svg-full.js`。

做法：

1. 在 `npm run preview` 里打开公式多的试卷页、单题页和练习打印页，记录 `vendor/mathjax/` 下实际请求过的文件。
2. 只拷贝这些文件和 LICENSE。

要求：`npm run check:math` 0 错误，浏览器控制台里没有 404。如果拿不准哪些是按需加载的，就跳过这一步。

## 4. 验收

以下全部通过才能合并：

1. `npm test`、`npm run check:math`、`npm run build`、`node scripts/check-public.mjs dist`、`python -m unittest discover -s pdf-service -p "test_*.py"` 全部通过。记录 dist 的字节数和图片数。
2. 两次干净构建（删掉 `dist`，保留缓存）得到的 `dist/images` 完全一致（比较各文件哈希）；在没有缓存的情况下再构建一次，结果也一致。
3. `git status`：除了 sharp 相关的依赖文件以外，`public/`、`metadata/` 都没有改动。`node scripts/publish.mjs run --dry-run` 不报任何已上线题目变化。
4. 在 `npm run preview` 里检查：
   - 首页、试卷页、单题页、练习页正常；
   - 浏览器打印预览里图片正常；
   - Network 面板里题图是 `image/webp`；
   - 控制台没有报错。
5. 在 `npm run dev` 下，题图仍然是 PNG 且显示正常。
6. 合并到 `main` 并推送，等 Pages 部署完成后：
   - 线上图片地址返回 WebP；
   - `node scripts/publish.mjs status` 显示三端一致；
   - 记录部署产物的大小（`gh api repos/<owner>/<repo>/actions/runs/<id>/artifacts`）。

## 5. 风险与回退

- **浏览器兼容**：iOS 14 以前的 Safari 不支持 WebP，其他主流浏览器都已支持。不另做 PNG 兜底，因为一旦兜底就又要发布 PNG，体积问题回到原点。
- **颜色信息**：网站上的题图不再有颜色，这和纸卷一致，是有意为之。以后如果出现确实需要颜色的图（比如靠颜色区分的彩色解析图），再在 `web-images.mjs` 里按 sha 加一个保留彩色的显式名单。现在不要预先实现。
- **打印清晰度**：打印用的也是网站上的图。如果负责人反馈打印效果不理想，把质量常量改成 85 后重新构建即可，体积会增加，但仍然远低于上限。
- **回退**：`git revert` 这几次提交后推送，下一次部署就会恢复成 PNG。只要 `public/` 体积还没超过上限，回退就能成功。
- **还没解决的问题**：git 仓库本身（约 818 MB）仍然会随着 PNG 入库继续变大。等仓库接近 1 GB，或者推送明显变慢，再评估把题图移到对象存储（例如阿里云 OSS），那是另一个独立任务。

## 6. 本地对照预览（负责人验收显示效果用）

`.local/webp-preview/` 被 git 忽略，不随仓库发布：

- `encode.mjs`：预览用的编码方案，参数与第 2 节一致。
- `analyze.mjs`：全量试转换，并逐张计算误差。
- `exp-gray.mjs`：第 1 节各方案的抽样对比。
- `server.mjs`：用同一份 `dist` 开两个端口，一个出原图 PNG，一个出灰度 WebP，页面角标显示当前模式和本页图片体积。
- `/__preview/`：难例画廊，把原图、灰度 q80（本方案）、彩色 q85（上一版方案）并排显示。

执行者不需要改动这个目录，也不要把它提交进仓库。

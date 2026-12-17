# MoyuCat

桌面上的黑猫：坐在键盘前，镜像你在全机按下的每一个键与鼠标动作。程序化 Canvas2D 绘制，没有贴图、没有骨骼动画文件——猫的形状、耳朵、手臂、尾巴全部由参数算出来。

- 平台：仅 Windows（全局输入用低级钩子 `WH_KEYBOARD_LL` / `WH_MOUSE_LL`）
- 壳：Tauri v2 + Rust；前端 Vite + TypeScript，零运行时框架
- 外观与动效数值按实测标定

## 快速开始

```bash
npm install
npm run tauri:dev     # 真机：拉起透明置顶的宠物窗口 + 全局键鼠采集
npm run dev           # 浏览器预览：localhost:1420，无 Rust 后端
```

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | Vite 开发服务器，端口 1420（`strictPort`） |
| `npm run build` | `tsc && vite build`，产出 `dist/`（两个入口页） |
| `npm run tauri:dev` / `tauri:build` | 带 Rust 后端的开发运行 / 打包 |
| `npm run icons` | `tauri icon assets/app-icon-source.png --fit cover` 生成图标 |

Rust 侧工具链由 `src-tauri/rust-toolchain.toml` 钉在 1.90.0；`Cargo.toml` 里 `rust-version = "1.90.0"` 配 `resolver = "3"`，把依赖图整体压在 MSRV 内。

## 交互

- 键盘：按下的键由对应侧的爪去戳，键帽下沉、手臂带分离线
- 鼠标：指针手移到鼠标垫（`mouseMode`），身体朝鼠标那侧探身；移动即重新落位
- 前倾按键：够鼠标（`|spineLean|`）与连着敲键（`energy`）都会让上半身**持续**下沉，不是敲一下弹一下；下沉沿脊椎的 `shear` 分布，头顶沉得最多、臀部留在桌面，前爪目标仍固定在键帽上，臂随之变长，读成探身去按。两个增益是 `DEFAULT_MOTION.leanCrouch` / `typeCrouch`，各自对应一种输入——光标居中时 lean 可近 0，但打字照样压低身子
- 静息眼神：**有输入时眼睛照常盯着光标，逻辑不变**；输入停下 `gazeRestDelay` 秒后目光开始松开，`gazeRestRamp` 秒内渐进回到正前方（弹簧刚度、脸转增益、屏幕/窗口两套 basis 全不动，只混合喂给弹簧的目标）。静定后每隔 `gazeGlanceEveryMin`~`+Span` 秒触发一次随机小动作，按 `idleTiltChance` 随机二选一：瞟一眼（从键盘 / 鼠标盘 / 桌面两处空位里随机挑一处，用与光标相同的 tanh 增益换算方位，所以是真「看向」那些物件，停留 `gazeGlanceHold` 秒再回中），或歪头（与 AI 状态的 `moodTilt` 同款角度、独立累加：随机一侧偏 `idleTiltAngle` 弧度，停留 `idleTiltHold` 秒后按 `idleTiltRate` 平滑回正）。两种动作与将来的伸懒腰/抖耳共用 `nextIdleAt` 一个调度钟；睡着（`sleepAmount ≥ 0.2`）时不排新动作，回中交给 `drawFace` 的 `(1 - sleepAmount)`。键盘/鼠标随朝向漂移，目标每次现算。三种眼神动作（回正 / 瞟视 / 打字下看抬起）走**同一档速度**：回正的平滑也用 `gazeGlanceRate`，`typeGazeRate` 与它相近，不再出现某个动作拖到 2 秒的异类
- 静息刷手机：进入静息 `phoneAfterRestMin`~`+phoneAfterRestSpan` 秒后按 `phoneChance` 概率掏出一集（`raise` 0.34s → 浏览 `phoneHoldMin`~`+phoneHoldSpan` 秒 → 收回 0.28s）。手机举在身前、**屏幕朝向猫自己**（观众看到背面镜头模组和爪标，随托举左右微倾），屏幕冷光反射在猫脸、胸口与眼睛下缘，眼底偏下还有一块明显的横向屏幕亮斑（随上划一起变亮，裁在眼裂内）（`lighter` 叠在毛色轮廓内）；浏览时右爪绕到屏幕那侧从右缘露出、随信息流上划（每隔 `phoneSwipeMin`~`+phoneSwipeSpan` 秒掷一次是否上划，按 `phoneSwipeChance` 抽中才划一次、时长 `phoneSwipeTime` 秒，否则继续看）内部向上滚动，视线落到屏幕并带 `phoneTilt` 的轻微歪头；期间暂停瞟视/歪头调度与睡眠判定，收完再重新排期。静息收尾（原本 `SLEEP_AFTER_MS` 后入睡）改为随机二选一：按 `phoneEndChance` 抽中就一直刷手机（不设停留时限、上划照常随机）直到键鼠输入唤醒并快速收回，否则照常睡着。任何键鼠输入、窗口拖拽、暂停都会立即快速收回（0.16s），睡着时不触发
- 打字注视：一有键按下（或刚松开 650ms 内）且鼠标没在用，目光**即时**落到**键盘中央**，像低头看着自己按的键——不是先弹回光标再下移，按键第一帧就位，避免从静息态起手时"瞥一眼鼠标"。`typeGazeGain` 是下看权重，`typeGazeRate` 只管松键后的平滑抬起。鼠标一动（`mouseActive`）立刻让回光标、交互跟随保持原样；睡着时不触发。三层目标按「光标 → 静息回正/瞟视 → 打字看下」叠加，后一层权重高时覆盖前一层
- AI 联动：AI 客户端推一个状态事件，猫就按状态表现——`working` 自动敲键盘（复用真实按键通道，同样的爪子动画与键帽气泡）、头顶显示深色胶囊状态气泡、`thinking` 轻歪头、`waiting`/`done`/`error` 播一声合成提示音（无音频素材）。**真实键鼠一到就暂停自动打字 2.4 秒**，永远优先；睡着时事件会唤醒渲染。状态分 6 种：`working`/`thinking`/`waiting`/`done`/`error`/`idle`，同一时刻只显示当前气泡，`idle` 立即清除。接入方式：`moyucat --agent-event '{"status":"working","text":"写代码中…"}'`（连本机 27421 端口转发给运行中的实例，没启动则退回正常启动），或 MCP 工具 `set_agent_status`。设置面板「AI 联动」可复制 stdio / HTTP MCP 配置与提示词；HTTP 端点 `http://127.0.0.1:27422/mcp` 随桌宠本体启动。完整配置、工具参数、验证与排错见 [`docs/MCP.md`](docs/MCP.md)，共享 MCP 实现见 `src-tauri/src/mcp.rs`，HTTP 传输见 `src-tauri/src/mcp_http.rs`，TCP 桥见 `src-tauri/src/agent.rs`
- 拖拽：抓住身体即 `start_dragging`，松手后 700ms 写回窗口位置
- 穿透：光标不在小猫轮廓（cat 椭圆 ∪ 尾巴带 ∪ 键盘桌面带）内时窗口自动透传，空白处的点击与右键落到下层应用；按住左键期间强制不穿透，否则拖到轮廓边缘会断
- 打开设置：在宠物上**右键**；或托盘**右键**。托盘**左键**显示/隐藏宠物。面板分三个 tab：「猫咪与键鼠」是原有全部控件，「装饰」见下文，「AI 联动」用于复制 MCP 配置与状态同步提示词
- 纯浏览器预览下没有后端，设置落 `localStorage`，右键改为 `window.open("panel.html")`

## 架构

数据流：Rust 钩子线程 → `emit_to("main", "pet-input")` → `PetEngine` 状态积分 → 每帧 `requestAnimationFrame` 重绘。设置反向：面板 → `set_settings` / `preview_settings` → Rust 落盘并 `emit_to("main", "pet-settings")`。

| 位置 | 职责 |
| --- | --- |
| `src-tauri/src/input.rs` | 低级键鼠钩子，去重与节流后发 `pet-input` 事件；`set_paused` 总开关 |
| `src-tauri/src/lib.rs` | 窗口与托盘：设置持久化、置顶/点击穿透、面板窗口尺寸与定位、`go_home` |
| `src/engine.ts` | 全部绘制与动效：脊椎轮廓、耳弧、爪机（idle/curled/poke/mouse）、弹簧、视口变换 |
| `src/petParams.ts` | 标定真值：`DEFAULT_EAR` / `DEFAULT_SHAPE` / `DEFAULT_MOTION` / `DEFAULT_POSE_EAR` |
| `src/keyboard.ts` | 键位表 `KEYS` / `BOARD_ROWS`，把真实键盘布局摆进 420×440 设计空间 |
| `src/main.ts` | 宠物窗口宿主：事件接线、拖拽、光标热区、`resize` |
| `src-tauri/src/updater.rs` | 自更新：GitHub Releases 检查、WinHTTP 下载、SHA-256 校验、NSIS 静默安装、后台轮询，见「自动更新与发版」 |
| `src/updateToast.ts` | 宠物窗口的更新提示卡，消费 `moyu-update-status` 事件 |
| `src/settings.ts` | `Settings` 前后端镜像；壳内走 `invoke`，浏览器退回 `pet-settings:v1` |
| `src/panel.ts` + `panel.html` | 设置面板（常驻、只 hide 不 close） |
| `src/decorations/` | 装饰系统：`types.ts` 词汇表（`AnchorName`/`Layer`/`Mount`/`Ink`/`applyMount`）、`duck.ts`、`glasses.ts`、`sunglasses.ts` 三件样例、`index.ts` 注册表与 `drawLayer` |
| `src/engine.ts` 的 `SKINS` | 花色表：`Skin` 描述被毛/缝线/色块/墨边，面板胶囊与 Rust `Skin` 枚举都以它为源 |
| `src/preview.ts` + `preview*.html` | 标定页：实时滑杆与姿态 delta 编辑（`preview-deco.html` + `src/decoPreview.ts` 是装饰 Mount 的标定页，dev-only，不进打包输入） |

### 视口

设计空间 420×440，一个窗口。`resize()` 把 backing store 的 dpr 上限夹在 2（[src/engine.ts:387](src/engine.ts)），`getViewportTransform()` 做等比缩放并锚右下，`clientToLogical()` 负责命中测试的反向映射——所以非 420:440 比例的窗口是上下/左右留白，不会把猫拉变形。

### 朝向镜像

`kbFacing` = `cat`（键盘背对读者）或 `viewer`。翻转是整套键鼠绕键盘中心转 180°：座位、换爪、道具锚定相关的倾斜符号一起翻，眼睛与光标项仍跟原始光标（[src/engine.ts](src/engine.ts) 的 `mouseSeat()` / `mousePaw`）。

键盘中心不是手摆的常数，`kbCx` 按**小猫坐在「键盘 ∪ 鼠标」并集的中央**推出来：鼠标外缘超出键盘近排半宽 `MOUSE_OVERHANG − KB_HALF = 46.2`，并集中心就朝座位那侧偏一半（23.1），键盘便朝反方向让出这 23.1 —— `cat` 落 219.1、`viewer` 落 172.9，而 `CAT.cx` 始终是 196。这样按鼠标的前肢不必横跨整块键盘；也让的是件而不是猫，Rust 那个静态 `CAT_E` 粗轮廓照旧贴得住，翻 facing 时小猫也不会在窗口里横跳。

## 装饰

**一件装饰 = 一个整体模型。** 面板可调面只有 `Mount { dx, dy, scale, tilt }` 四个数；`occlude` 属性仍保留在设置与渲染路径里，但面板不再给开关，未配置（空表）即恒按装饰出厂的 `layer` 遮挡猫咪。模型内部几何（鸭嘴大小、镜片尺寸、描边重量）在装饰文件里定死，不做成参数。描边重量 `OUTLINE` 全局统一（1.6，与桌面件同档），不逐件调。

锚点帧是有限集合，由引擎拥有（`PetEngine.anchorFrame(name)`，返回设计坐标下的原点与转角）；装饰只声明自己挂哪一帧：

| 帧 | 原点来源 | 视差档 | 备注 |
| --- | --- | --- | --- |
| `crown` | head 原点 + `(faceTurnX·0.18, -32)` | 0.18 | -32 是实测颅顶墨面（design y 106），不是 head 命中椭圆的上缘 -52 |
| `face` | head 原点 + `(faceTurnX·0.72, 0)` | 0.72 | 群内眼位 `(±23, -1)`、眼球约 29.6×26.8 —— 眼镜的镜片中心直接取这两个数 |
| `ear.L` / `ear.R` | 耳根 `side·(rootCx+flatten·spread)`，`pivotY+flatten·drop` | 0.18 | 帧角含耳朵自身 `lean`，所以耳饰跟着竖耳/飞机耳/耳 flick 一起动 |
| `neck` | `spinePoint(0.40)` | — | 0.40 是 `HEAD_NECK_BANDS` 里颅交接给躯干的颈带边界 |
| `back` | `spinePoint(0.55)` | — | 肩背段；有实际装饰后按墨迹复核 |
| `desk` | `(kbCx, KB.cy + kbBounce·1.1)` + `kbTilt` | — | **不跟 `kbFacing` 镜像** |

`neck`/`back` 的帧角取脊柱切线减 90°，静息时为 0，即「跟着躯干倾斜但保持直立」，局部 -y 指向体外。

分层走装饰自己的绘制序，`Layer` 与 `onLayer` 的五个插入点一一对应：

```
keyboard → behind-cat → 后爪 → under-ears → 耳(压体下) → 躯干 → 耳(压体上) → over-ears
         → 脸 → over-face → 腿臂 → over-desk → 气泡
```

眼镜/眼罩必须走 `face` + `over-face`，挂 `crown` 会和眼睛错位。小黄鸭是 `crown` + `over-ears`。`glasses.ts` 就是按这条落的：镜片圆心与眼心 `(±23, -1)` 重合，内径 16.2 比虹膜 `14.8` 大一圈，框落在眼白/毛上不切瞳孔。

`face` 这一格有两件，互斥（同一锚点只能装一件，面板里是同一组 pill）：`glasses.ts` 是「框 + 透明镜片」，读的是那圈米白，眼睛还看得见；`sunglasses.ts` 是「深色半透明镜片 + 斜高光」，眼睛透过来只剩一层暗影。所以两者的参数正好反过来——后者片大（16.6）、框细（2.6，前者 3.4），视觉重心从框移到片。镜片用 `rgba(26,29,35,0.72)` 而不是毛色：填毛色会读成一个洞，边界只剩框在勾，像给眼睛套了两个圈；而 0.72 是实测的取舍，0.56 黄绿太亮不像墨镜、0.86 眼睛只剩暗影等于眼罩。高光**不镜像**，两片同向左上，因为光只有一个方向。

两件都带**短镜腿**（框外缘 → 头侧剪影，末端收窄到 0.35 宽）。长度是量出来的：头部在眼高处半宽约 49.8，框外缘 42.2，只剩 7~8 单位。省掉会像两片框浮在脸上；画到剪影外会变成贴在头外的棍；等宽收口是方头，读成「框上多了个钩」。两件的 `temple` 是同一套几何，改一处要同步另一处。

**颈部第一件：铃铛项圈**（`collar.ts`，`neck` + `over-ears`）。`neck` 帧是 `spineFrame(0.40)`，帧角 = 脊柱切线 − 90°，静息时切线朝下所以帧角是 0，局部 −y 朝体外。带子半宽取 **52**：脖子是整只猫最窄的腰，实测 stage y=170~172 那一行剪影半宽 51.5，多出的 0.5 读作「绕到身后去了」，再宽就成了贴在身上的方条。带子**中段往下坠 6.5 个单位** —— 正面看绕在圆柱上的带子，两端往身后去、中间离眼睛最近，画平会读成贴纸。这个下坠量不是随厚度等比缩的：带子细到 4.3 之后，3.2 在 104 宽的长条上几乎看不出弯，读成一条直横线，带子越细越要靠它撑住「绕颈」的读法。

铃铛是「一颗球 + 赤道箍 + 底缘开口」，不是钟形：钟形下半收窄，14.4 单位直径下读成小袋子。五条经验都写进文件头了：箍要比铃身**亮**一档（凸起迎光，用暗色会读成铃身被切开）；箍压在铃身的**水平中心**、两端各鼓一个圆头凸出球面 1.25，两端平切会读成「贴在球上的一条胶带」；开口必须**切穿底缘**，做法是把缝裁在铃身圆里再填，填色盖掉底缘那一段描边，读作「掏空了」——不能上 `destination-out` 真挖洞，那是同一张画布，挖掉的是猫的身体，透明窗口会直接漏出桌面；吊环只画**一个**，参考实物是两个环串着，但两个环的墨边在 14 单位直径下会并成一个黑疙瘩；箍和带子的描边都比 `OUTLINE` 细（0.8 / 1.0），因为件太小，1.6 的线上下各吃一道就把亮色吃光了。

它是唯一带状态的挂件：`draw(ctx, state)` 的 `state` 是引擎每帧给的 `{ now, lastKeyAt, sway }`（`DecoState`），慢摆走 `sin(now/1450)`，敲键那一下叠一个 16 Hz、260 ms 衰减的振荡，身体横向甩动时按 `sway`（`leanSpring.v`，倾斜**速度**）反向荡开。引擎不替它算摆动，只给这三个数。

**宽件要把帧旋转打折**（`Decoration.frameTiltDamp`，默认 1）。锚点帧的旋转来自脊柱切线，带子有 ±52 宽，整圈跟着转的话两端各翘 `52·sin θ`，猫一歪身就戳到脸上。项圈是绕颈的闭合环、正面投影始终接近水平，所以压到 **0.45**；头顶件和眼镜是小件，保持 1。另外带子上缘从 −7 挪到 −4，离下巴远一点，光靠打折还不够。

**框色必须浅**。三种深色花色的毛都是 `#141314`，黑框戴上去直接消失；米白框 + `INK_OUTLINE` 细描边，黑毛上靠米白读、白背景上靠深线兜底（纯白猫的整张脸就是那个白背景，靠的正是这条深线）。**线条型装饰的描边不走 `OUTLINE`**：镜框本身才 2.6~3.4 厚，1.6 的描边会吃掉一半，`glasses.ts` / `sunglasses.ts` 都用 1.2。`OUTLINE` 那条"全局统一"只约束实心面片。

镜片是**正圆**不是椭圆：猫眼是 14.8 × 13.4，镜片再跟成椭圆两条曲线几乎重合，读起来像给眼睛描了边。

每件装饰声明 `ink` 包围盒（局部单位、不含描边），用来算 `scale` 上限：头顶件的墨面一旦高过穿透轮廓上缘（`input.rs` 的 `CAT_E`，design y 53）就点不到，鸭子按实测约到 **0.88**，出厂 0.62 有余量。轮廓真正随装饰撑开属后续轮次，现在这条上限只是约定。

标定页：`npm run dev` 后开 `preview-deco.html`（`?view=head|full&zoom=&dpr=&still=1`）。它走的就是生产路径 —— 引擎渲染 + `engine.onLayer → drawLayer`，所以页面里看到的遮挡关系就是出厂行为；`still=1` 冻结在 bootstrap 第 120 帧，用于逐像素比对重构前后。

### 面板里的可调面

设置面板第二个 tab「装饰」只暴露一样东西，其余全部定死在装饰文件里：

- **Mount 四数**：左右 / 上下 / 大小 / 旋转。`大小` 上限默认夹到 **0.9**（标定页 1.2），因为头顶件的墨面一出穿透轮廓就点不到，见上；**件可以在 `scaleRange` 里自己声明上下限**，声明了就按件走——面部件整个长在头里面，不吃这条上限，`glasses.ts` / `sunglasses.ts` 都放到了 **0.8–1.5**（再小镜片缩进虹膜里，读不成眼镜）。`旋转` 给到 **±180°**（一整圈），滑杆按度数走、存的是弧度；转动绕 `ink` 墨面中心而不是立足点，否则一侧倾斜会把整只鸭子从头顶甩出去。
- **遮挡不可调**：`occlude` 属性仍保留在设置与 `drawLayer` 路径里，但面板不再给开关；落盘缺省为空表，即恒走装饰自己的 `layer`（遮挡猫咪）。老设置里已存 `false` 的件仍按 `behind-cat` 生效。装饰只会「压住猫」或「被猫挡」，件与件之间不互相遮挡；`behind-cat` 只是引擎的一条 seam，不再由面板选。

`over-ears` 在 `drawCat` 里排在脸组之前（[src/engine.ts:1618](src/engine.ts) 对上 [src/engine.ts:1623](src/engine.ts)），所以眼睛永远盖在头顶装饰上面——鸭子不会有瞳孔。

落盘的是**覆盖层**：`decorations = { equipped, mounts, occlude }` 三张表都稀疏，没配过的键回落到装饰文件的出厂值；`DEFAULT_EQUIPPED` 为空，**出厂不装配任何装饰**，需在面板里自行选中。卸下某件写的是保留 id `"none"` 而不是删键，这样「从没配过」和「故意不装」才分得开；面板取设置后按同一规则回显（`equipped[anchor] ?? DEFAULT_EQUIPPED[anchor]`），所以面板说的和猫身上穿的不会打架。

## 皮肤

一只猫 = 一份 `Skin`（`src/engine.ts` 的 `BLACK_CAT` / `COW_CAT` / `STAR_CAT` / `WHITE_CAT`），按 id 收在 `SKINS` 表里：`black`、`cow`、`star`、`white`。面板「花色」的胶囊由这张表生成，加一种花色只需写一个常量并注册，`panel.html` 不用动；Rust 侧的 `Skin` 枚举是它的镜像，改动两边要一起改。

`Skin` 分三层，第三层只有双色被毛才用到：

| 字段 | 作用 |
| --- | --- |
| `furColor` / `eyeColor` / `pupilColor` / `whiskerColor` / `accentColor` | 被毛、眼、瞳、胡须、键盘高亮与气泡的强调色 |
| `crease` | 腿缝、爪缝、臂缝线的基准 RGB。缝线是**符号相关**的：#141314 上要浅、#f7f3ea 上要深，同一个 alpha 无法两头都成立（深色毛 `#141314` 上要浅、`#ffffff` 上要深），所以基准色放在皮肤里，alpha 留在绘制处 |
| `nose` | **可选，只有浅色口鼻才配**（`cow` / `white`）。白口鼻上才有地方放粉鼻盘和深色 omega 嘴线；`black` / `star` 不写这个字段，`drawMuzzle` 第一行就 `return`，整张脸只剩眼睛、胡须（和额头那颗星） |
| `pattern` | 第二色：`color` + `blaze`（色块几何，签名 `(ctx, rig, head)`）+ `ear`（哪只耳朵整块上色）+ `tail`（尾端染色的比例）+ `paw`（爪是否也用第二色）+ 色块内部的缝线色 |
| `outline` | 剪影墨色，**默认不逐只配**：表尾 `??=` 给没自己写的皮肤补上 `{ color: furColor, width: CONTOUR(1.3) }`（内描边）。墨与毛同色，所以黑处根本看不见；只有白斑贴着桌面那一段（腹部下缘、白爪）显出一条暗边。`white` 是唯一自己配的例外，见下 |
| `limbInk` | **可选，只有白猫配**：前肢 / 前爪专用的墨，覆盖 `outline`。深色三只不需要——臂线落在黑毛上本来就不可见；白猫上剪影墨整圈显形会读成画上去的骨架，见纯白猫小节 |
| `earInner` | **可选，只有白猫配**：耳廓内那层淡粉的叠层形状参数，见纯白猫小节 |

双色被毛有几条硬约束，都是踩过的：

- **白斑是一条闭合路径，4 条三次贝塞尔**（`tuxBlaze`）：头顶尖 → 右脸 → 右胸 → 脚前底尖 → 左胸 → 左颊 → 回头顶。四个顶点是头顶尖、左右颊角、脚前，底部收成尖，没有闭合段——所以没有缝、没有抗锯齿灰线、没有转角。
- **不要拆成"头一块 + 身一块"两条路径**。两块只要有一条边落在同一行，抗锯齿就会把黑压在白上混出一条 2 px 灰线横贯胸口；想让两块接得上就得靠像素对齐，那是容差不是形状。一条填充只有一条边，而且就是色块自己的边。同理也不要写"白底板 + 黑色兜帽"——那正是当初那条灰线和颈部 cusp 的来源。
- **一条 path 只能一个 `ctx` 变换，但每个点可以各自变换**。脸那 4 个点走 `head` 局部（随转头，边仍穿过虹膜中部），胸那 3 个点走 `BodyRig.at(t)/hw(t)`（随呼吸、前倾、困倦）。这是"头随转、身不转"能塞进同一条闭合路径的唯一办法；两种坐标的交界落在右侧那条胸弧内部，是曲线不是接缝。
- **形状是量出来的，不是调出来的**：可见白边的 x 只在 stage 168 变一次方向（196 → 246.5 张开，再 246.5 → 196 收窄），三次贝塞尔只有一个拐点，所以每侧一条曲线就够。对 233 个实测边缘点做最小最大误差拟合：均值 1.4 px、最大 5.7 px，最差在底尖最后 6 px（白从 22 px 收到 0）。
- **色块边界穿过眼睛是可以的**：虹膜画在毛色之后，自己会盖住边界，不必为眼睛留余量。
- **缝线跨色块要分色**：`paintOnCoat()` 把同一段几何画两遍，一遍裁在白毛上、一遍裁在色块里，两遍用互补遮罩（第二遍是体型路径减去色块路径，even-odd）。一条线在两种底色上同时可读，只有分段这条路。
- **爪的几何两色共用一套**：`drawArms` 里唯一的差别是填充色（`pattern.paw` 为真时用 `pattern.color`）。不要为花纹另造爪形——`pawRy` 11.4 是按"椭圆正好穿过腕部两个角"算出来的（`rWrist 9.6 ÷ 0.841`），改 `rWrist` 必须同步重算，双色分界才会落在手臂自己的端线上。前肢锥度是 `13.2 → 9.6`。
- **静息的前腿要有面，前爪靠轮廓读**（`drawIdleLegs`）：参考的 2D 静息只有四条线，猫从胸口到桌面是一整团。我们在这四条线之间填一层**半透明白**（`idleLegFill`，不引入新颜色：黑毛提亮一点、白斑几乎不动，四种花色共用），透明度曲线照抄缝线的 0 → 0.3 → 0.92，腿的上缘就不会比线先出现。填充路径的上端要伸到 `top.y - 40` 去接那个 alpha 0，否则收口会在胸口横一道直线；下端伸到 `oBy + 10` 让前爪盖住。前爪**不能靠颜色读**（黑毛上任何填充都是黑的），要靠"轮廓上多出一个包"——爪心 ±24、rx 13.5、ry 10.2、下缘探出身体，和后爪同一条地平线；两只爪的内缘一旦相碰就糊成一团。腿的粗细由 `armLineInset` 定（0.62：内侧那条缝线在 ±16 左右），调大反而更宽——它算的是"内侧线离外侧线多远"，不是"腿有多细"。
- **花纹必须跟脸部视差**（`starBlaze`）：`drawFace` 里整张脸群有一次 `translate(faceTurnX * PARALLAX_FACE, 0)`，猫看向一侧时眼睛、鼻子、嘴在颅骨上滑约 3.8 px，耳朵只跟 0.18——这个差就是深度。花纹若只走 `headX/headY/angle`，它就会留在原地，读起来是"贴在后层的一张纸"而不是长在脸上。`BlazeHead.faceShiftX` 专为此存在，且要加在 head 的**局部** x 上（`(lx + faceShiftX) * cos − ly * sin`），因为那次 `translate` 在 `rotate` 之后。
- **小色块的外接尺寸由邻居决定，不由"想多大"决定**（`starBlaze`）：芒星的右尖受虹膜内缘约束（`y = −7` 处 9.8）；下尖当初是按鼻子上缘（13.3）留的位，现在黑底不画鼻嘴，那条边界只剩构图参考，位置仍按定稿不动。再往右就被后画的眼睛盖住——看到的不是更大的星，而是被眼睛切掉一角的星。想更醒目只能加腰（`PINCH`）：0.24 仍读成四芒星，0.34 就成菱形了。
- **轮廓线 = 该皮肤的底色，是默认规则不是铁律**：表尾一处 `s.outline ??= { color: s.furColor, width: 1.3 }`，深色三只不逐只配。墨与毛同色，黑处完全看不见（剪影仍是"毛色填到哪，边就在哪"），只有白斑贴着桌面那一段（腹部下缘、白爪）显出一条暗边——那正是它需要的一条边。**黑猫**别填装饰墨 `#2b2d34`：它比毛浅两级，会在黑前肢两侧、臂压在身上那一段、耳朵上各画一道灰边，这正是当初那次"前肢有轮廓线"的来源；纯白猫破例的理由见下一节。
- **墨一律内描边（inset）**：`fillInked` / `strokeInked` 都是先填、再把自己的路径当遮罩、按 2×`width` 描边，外侧那一半被裁掉，所以线落在形状内部，猫不会比路径胖 1 px。老做法（先描 2× 再填）把墨推到外侧：白斑会长出一圈站在形状外面的黑边，读起来像贴纸，白爪在腕部那一圈也会和黑手臂断开。`fillInked` 的第三参数 `strokePath` 只换**描边**路径，遮罩仍是闭合的自身路径，内描边性质不变。
- **鼻嘴按底色给，不按"完整度"给**：`#141314` 上鼻盘只能是比毛色高两级的灰，任何能看清的取值都读成"贴在脸上的银牌"，嘴线则是一根浮在暗处的灰弧——所以纯黑和芒星都不配 `nose`，脸由眼睛承担。浅口鼻上才有对比，粉鼻 + 深嘴是奶牛猫和纯白猫唯一需要第二种颜色的地方。
- **四芒星的四条边就是四条二次贝塞尔**：控制点沿各自的角平分线外推（`PINCH` 是外推比例，0 = 压在星心、1 = 落在弦上退化成菱形），两端的切线沿坐标轴，相邻两边在尖处反向——尖是折出来的，不是把圆角收窄收出来的。
- **耳朵在前，靠四条耳根勾线读出来**（`drawHeadEars`）：两个耳根都在颅骨里面，所以耳朵的边线越过头顶/脸侧轮廓再往里走一小段才收笔，这四条短线是"耳朵站在头上"唯一的深度线索。早年为了躲开"额头横一道线"，把墨用身体路径 even-odd 裁到轮廓外、连底弦一起不画；纯白猫上耳朵就成了从剪影直接长出的两片，没有根。现在墨**不裁剪**、底弦仍然不画，于是有勾线而没有横贯额头的长线。深色三只的勾线是黑墨落在黑头上，看不见，不产生灰边。

### 纯白猫（`white`）：第一个必须破例的花色

白猫的问题不是配色，是**边界消失**。窗口透明，背后是用户自己的壁纸；键帽 `#f8f8f5`、底板 `#d4d6d1`、鼠标 `#fafaf7` 全是近白。只把 `furColor` 改成白、其余沿用黑猫配置的话，轮廓（= 毛色）也跟着变白，缝线仍是给暗底用的浅线，结果只剩两颗眼睛浮在浅色背景和键帽上。所以是七个小改动，全部复用现有机制：

| 改动 | 做法 | 原因 |
| --- | --- | --- |
| 轮廓破例 | `WHITE_CAT` 自带 `outline: { color: "#6b6f78", width: CONTOUR }`，表尾派生从 `=` 改成 `??=` | 中灰比桌面道具的 `CAP_INK` `#2b2d34` 浅一档：纯白毛上用后者会读成一条重黑边，前者把边界压轻；`fillInked` / `strokeInked` 一行不用改 |
| 缝线转深 | `crease: [178, 181, 187]`，奶牛猫白斑内那档 | 四条前肢缝线、趾线、耳内线在白毛上才读得出来；没有 `pattern`，`paintOnCoat` 走单遍分支 |
| 脸 | 沿用奶牛猫的 `nose: { fill: "#d98a92", ink: "#2b2d34" }` | 白猫本来就是粉鼻，语义正确，不是为可见性硬加的颜色 |
| 耳廓内 | `earInner: { fill: "rgba(217, 138, 146, 0.30)", base: 0.12, rise: 0.86, inset: 0.20, bulge: 0, round: 0.24 }` | 白毛上耳壳透出一点血色才像真猫；粉沿用鼻盘色，只靠 alpha 变淡，不描边、不上渐变 |
| 前肢墨 | `limbInk: { color: "#9aa0a8", width: CONTOUR }`，只传给前肢/前爪的 `fillInked` | 臂在身体**里面**，不承担"把猫从壁纸上抠出来"，不该用剪影墨。深色三只墨=毛色、臂线本就不可见，白猫上同一条边整圈显形、比缝线深两级，读成画上去的骨架。这个灰正好落在轮廓 `#6b6f78` 与缝线 `#b2b5bb` 之间 |
| 臂顶端不封口 | `fillInked` 加第三参数 `strokePath`，`drawArms` 传不闭合的 `armEdge` | 见下一段 |
| Zzz | 取 `outline.color` 而非 `furColor` | 深色猫两者同值；白猫取到 `#6b6f78`，否则一只白毛的 z 会飘进浅色壁纸里 |

`earInner` 是 `Skin` 上的可选字段，只有白猫配。绘法在 `drawEars` 的填充分支：填完耳朵后 `clip()` 到耳朵自己的形状，再画一个**与耳廓同向、向内缩的直边圆角三角**（像吉他拨片：三条边直、三个角用 quadratic 圆过去；不是内凹的三角，也不是两头尖的叶片或只有顶被削平）。点是沿耳廓自己的几何插出来的：`q(u,v)` 先在底弦上取 `u`（0 = 内根，1 = 外根），再从那点朝耳尖收 `v`（0 = 底弦，1 = 耳尖），因此底边永远平行于底弦、两腰永远朝耳尖汇聚。`base`/`rise` 定底边和顶点的 `v`，`inset` 定底角从耳廓边往里收多少 `u`，`round` 定三处圆角的切点退让比例（占各边长度），`bulge` 定三边外鼓量、**白猫定稿取 0**（直边）。

每个角沿两条邻边各退 `round` 取切点，边走「切点 → 切点」、角走 `quadraticCurveTo(角点, 下一切点)`，不必另算半径。**若将来要外鼓，必须在屏幕空间算**：外法向取「边中点 − 三角重心」，控制点 = 边中点 + 外法向 × `bulge` × 边长；`q` 是双线性的，`cross*u*(1-v)` 随 `v` 收缩，在 `(u,v)` 里画的直线投到屏幕上会自己往里凹，那正是要避开的「内凹三角」。**不能用「底弦中点 → 耳尖」当纵轴**：底弦和耳轴不垂直（约 104°），那样参数化出来的三角会横过来；也别把下缘兜成 U 形，那是沿耳轴斜兜，方向和耳壳圆角对不上。裁到耳朵形状里是为了不越过轮廓、不盖住 1.3 内描边和四条耳根勾线；`base` 把底边抬到头顶横线之上，粉色才不会落进额头。五个数都是相对耳朵几何的比例，折耳 / 飞机耳时三角跟着变形，不用另写路径。深毛三只没有这个字段，那条分支直接跳过。

`limbInk` 也是可选字段，只有白猫配。`fillInked(path, ink?, strokePath = path)` 的 `ink` 覆盖 `outline`，只用在三处：`drawIdleLegs` 的前爪、`drawArms` 的 `armPath` 与臂端爪椭圆。身体外轮廓（`strokeInked`）、耳朵、耳根勾线、后爪、缝线都不吃它——边界 → 结构的深浅次序因此还在；深色三只不配该字段即回落 `outline`，行为不变。

**臂顶端不该有闭合线**（打字 / 动作状态最明显）：`armPath` 是闭合四边形，`closePath()` 连出的肩端直线只是**填充用的封口**，`fillInked` 原来把整圈都描了，于是两条侧边 + 封口在肩上读成一个空心方框；深毛上墨 = 毛色看不见，只有白猫暴露这个几何错误。现在 clip 仍用闭合 `armPath`（保证内描边不越界），描边改走 `armEdge`——只描「肩外 → 腕外 → 腕内 → 肩内」三条边、不 `closePath()`。臂从躯干里长出来，根部本来就没有边，和耳根勾线是同一类层次判断，对所有花色通用。

底色用 `#ffffff`（和奶牛猫白斑同值）：白猫就该是白的。代价是毛本身与浅色壁纸、近白键帽几乎没有色差，剪影完全由轮廓承担，所以这档灰不能更淡。眼睛维持黄绿虹膜 + 黑瞳，蓝眼 / 异色瞳是另一套配色，单独一轮再议。

这不违反「平涂 + 统一轮廓线」：那条"别填 `#2b2d34`"针对的是**黑猫**（比毛浅两级会显成灰边），白毛上取中灰 `#6b6f78` 深得多，正是需要的边。规则本身应读作"墨与毛的对比要够，深色毛时同色恰好不可见"，而不是"一律同色"。点击穿透走 `input.rs` 的几何，不受颜色影响；`preview-cat.html?skin=white` 可直接看，面板胶囊自动出现。

## 外观标定

运行时只吃 `src/petParams.ts` 里的 `DEFAULT_*`；预览页的滑杆改的是内存副本。

1. `npm run dev`，开 `http://localhost:1420/preview.html`（索引页进 完整场景 / 猫咪 / 键盘鼠标 三视图）
2. 拖滑杆；面板底部会列出「与代码默认值不同」的键，格式 `shape.headWidth=1.07`
3. 满意后把那几个数值抄回 `DEFAULT_*`，前端重新加载即为出厂外观

预览页会把草稿存进 `localStorage` 的 `petcalib:v2`，并在下次加载时无条件 `applyParams` 盖回出厂值。**存档不是配置源**：它可能比代码旧（缺的键自动兜底，存的键会顶掉你后来落盘的值）。以 `petParams.ts` 为准，页面里按「恢复默认」即可清掉。

## 设置项

`Settings` 默认值前后端一致（[src/settings.ts:24](src/settings.ts)、`src-tauri/src/lib.rs` 的 `Default`）：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `skin` | `black` | 花色 id，见「皮肤」；未知 id 回落纯黑 |
| `scale` | 0.65 | 渲染缩放，滑杆 0.30..1.60；改动会回写窗口 x/y 以保持右下角锚定 |
| `opacity` | 1 | 窗口整体不透明度 |
| `alwaysOnTop` | true | 置顶 |
| `clickThrough` | false | 强制整窗穿透；关闭时由 Rust 按小猫轮廓自动判定，见「交互」 |
| `paused` | false | 暂停输入镜像 |
| `kbTilt` | 0 | 键盘倾角：0 平放 / 3.4 斜靠姿态 |
| `kbFacing` | `cat` | 键鼠朝向，见上 |
| `eyeGazeMode` | `screen` | 眼神跟随：`screen` 以屏幕中心为基准、靠近小猫时切到对视 / `window` 始终以小猫为起点直视鼠标 |
| `keyBubbles` | true | 击键气泡 |
| `clickBubbles` | true | 左/右/中键徽标 |
| `decorations` | 三张空表 | `{ equipped, mounts, occlude }`：装了哪件、Mount 覆盖、遮挡。稀疏存，缺键回落装饰文件出厂值；`occlude` 保留但面板不再提供开关，缺省空表即遮挡，见「装饰」 |
| `x` / `y` | -1 | 物理左下角原点；-1 = 首次启动落主屏右下角 |

持久化在应用配置目录的 `settings.json`（Windows 下 `%APPDATA%\com.local.moyucat\settings.json`），写入用临时文件 + `rename` 原子替换。窗口 `420×440`、无边框、透明、无阴影、不进任务栏；面板窗口宽 298，高按工作区算出并夹在 360..608。

## 自动更新与发版

MoyuCat 自带轻量自更新：启动 8 秒后、之后每约 30 分钟（±3 分钟抖动）静默检查一次 GitHub Releases；发现更新时猫咪头顶弹出提示卡，含「立即更新」「发布页」。用户真实键鼠优先，更新 toast 显示期间窗口临时整体可点击（Rust `set_update_toast_visible`），关闭后回到按轮廓穿透。设置面板底部也有「检查更新」按钮可手动触发。

实现只在 Windows，单源、零新 crate 依赖：

| 位置 | 职责 |
| --- | --- |
| `src-tauri/src/updater.rs` | 拉 `/releases/latest`、semver 比对、选 `*-setup.exe`、WinHTTP 下载、`digest` 里的 SHA-256 校验、NSIS `/P /R` 静默安装、后台检查线程。API 被匿名限流时回退到不受限的 releases atom 订阅（按固定命名规则合成下载地址，此路径无 digest 可校验）。SHA-256 是内置纯 Rust 实现，无 `sha2` 依赖 |
| `src-tauri/src/input.rs` | `set_capture_override` 让 toast 期间整窗可点击 |
| `src/updateToast.ts` + `index.html` | 猫咪窗口的更新提示卡 |
| `.github/workflows/release.yml` | 打 `v*` tag 触发，生成图标、构建 NSIS、发 Release |

数据流：Rust 后台线程 `emit("moyu-update-status")` → 前端 `listen` → toast；手动检查走面板 `invoke("check_for_update")` → `emit` 回同一事件。

### 发版步骤

1. 把版本同步到**三处**：`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`、`package.json`（GitHub Actions 会校验三者与 tag 一致，不一致直接失败）
2. `git commit -am "chore: release vX.Y.Z" && git tag vX.Y.Z && git push && git push --tags`
3. workflow 自动：安装依赖 → `npm run icons`（图标目录不入库，必须重新生成）→ `npm run tauri -- build --bundles nsis` → 把安装包重命名为 `MoyuCat-X.Y.Z-x64-setup.exe` → 先建 **draft** Release 上传安装包，上传完成后再正式发布（这样 `/releases/latest` 返回的版本一定带完整安装包，GitHub 也会给 asset 填上 `digest` 供校验）

> `/releases/latest` 只返回已发布、非 pre-release、非 draft 的版本。所以版本号必须递增，且 tag 与三处版本严格一致。客户端当前版本取自 `CARGO_PKG_VERSION`（编译期常量），重装或更新后才生效。

### 校验更新链路

```bash
# 本地看最新版解析结果（需 GitHub 可达）
curl -sS https://api.github.com/repos/DeerCat/MoyuCat/releases/latest \
  | grep -E '"tag_name"|"digest"|browser_download_url'
```

Rust 单测覆盖 semver 比对、SHA-256 向量、digest 提取、资源选择、抖动区间：`cd src-tauri && cargo test --lib`。

## 已知边界

- 只有 Windows：非 Windows 平台没有输入钩子实现，自动更新安装也仅支持 Windows
- 更新检查主路径走 GitHub 匿名 API（60 次/小时/IP）；共享出口 IP 触发限流时回退到 releases atom 订阅，此时拿不到 asset 的 SHA-256，安装前跳过完整性校验（下载仍走 HTTPS）。如需每条路径都校验，需引入自有镜像或带 token 的代理
- 穿透走 Rust 里的粗轮廓（`input.rs` 的 `CAT_E` / `TAIL_R` / `DESK_R`：按侧倾包络算出的猫椭圆 + 尾巴带 + 键盘桌面带，约占整窗面积 51%），不是逐像素：侧倾到极致的耳朵外沿只剩几个像素余量。尾巴加上随机动画后得改成引擎按帧推包围盒（逐帧更新的那条路）
- 手臂没有 IK：单条锥形带 + 长度夹紧（腕恒比掌尖短 8px），不去判断"够不够得着"
- 姿态只有 6 种耳型 delta（专注 / 警觉竖耳 / 放松 / 微愠 / 飞机耳 / 打瞌睡）；grooming、stretch、残影、impactSquash 等未移植
- `src-tauri/icons/` 不入库（`.gitignore`），干净环境需先 `npm run icons` 再打包
- 本项目没有自动化测试；校验用 `npx tsc --noEmit` 加一个离屏 Canvas 探针脚本

## 许可

MIT，见 [`LICENSE`](LICENSE)。

外观与动效数值的参考工程是 [KuroCat](https://github.com/qianyiai/kurocat)（MIT License, Copyright (c) 2026 KuroCat Contributors）。本项目的圣诞帽装饰直接移植其 `src/knitting2dSantaHat.ts` 的 `drawSantaHat2D` 坐标，按 MIT 要求在源文件头保留了原版权与许可声明。

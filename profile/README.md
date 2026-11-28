<div align="center">

**[Lithe](https://github.com/1lck/Lithe-IDEA) 的应用内核、界面框架与插件市场**

</div>

Lithe 是基于 Viva（Go）与 Rust Core 的插件化跨平台原生 IDE，支持 macOS、Windows 和 Linux。桌面应用在主仓库 [1lck/Lithe-IDEA](https://github.com/1lck/Lithe-IDEA)，使用问题和应用本身的 Issue、PR 请提交到那里。这个组织维护 Lithe 依赖的三个核心仓库：

| 仓库 | 是什么 | Lithe 怎样使用它 |
| --- | --- | --- |
| 🦀 [**Lithe-core-rust**](https://github.com/Lithe-IDEA/Lithe-core-rust) | Rust 应用内核；插件契约与官方 SDK 的唯一来源 | 桌面端构建时固定到 Core 的一个 commit |
| 🎨 [**Lithe-viva**](https://github.com/Lithe-IDEA/Lithe-viva) | Go 原生 GPU 桌面框架 Viva 的组织 fork | 桌面端的界面框架，由 `desktop/go.mod` 的 `replace` 固定到一个 commit |
| 🛍️ [**Lithe-store**](https://github.com/Lithe-IDEA/Lithe-store) | 插件市场索引 | 桌面端「设置 → 插件 → 插件市场」的默认来源 |

## 🦀 Lithe-core-rust · 应用内核

Lithe 与界面无关的通用逻辑都在 Core：工作区与项目树、文档与编辑、语言服务器客户端、Git、构建运行与调试、终端、远程开发、Agent 会话，以及插件的安装、生命周期和后端通信。桌面端只负责界面和平台集成，三个平台共用同一份 Core。

插件开发者也从这里开始：[`shared/plugins/`](https://github.com/Lithe-IDEA/Lithe-core-rust/tree/main/shared/plugins) 是插件契约、开发指南、参考文档和四个官方插件后端 SDK（Rust、Go、Node、Java）的唯一来源，开发插件不需要克隆 Lithe 应用仓库。

- 修改内核或插件契约，直接向 Core 提 PR；动手前先读 [CONTRIBUTING.md](https://github.com/Lithe-IDEA/Lithe-core-rust/blob/main/CONTRIBUTING.md)。
- 插件协议的每次改动都记在[协议更新记录](https://github.com/Lithe-IDEA/Lithe-core-rust/blob/main/shared/plugins/reference/protocol-changelog.md)。

## 🎨 Lithe-viva · 界面框架依赖

[Viva](https://github.com/vivaui/viva) 是 Go 优先的原生 GPU 桌面框架，直接调用系统自己的窗口与 GPU 接口（macOS 的 Cocoa + Metal、Windows 的 Win32 + Direct3D 11、Linux 的 XCB + Vulkan），不带 WebView、浏览器引擎或额外运行时。Lithe 桌面端的界面全部由 Viva 绘制。

Lithe-viva 是 Viva 的组织 fork，让 Lithe 不必等上游合入就能用上修复：

- fork 的 `main` 是上游 `main` 加上还没进入上游的 Lithe 修复；每个修复合进 fork 的同时，也向 [vivaui/viva](https://github.com/vivaui/viva) 提 PR。
- Lithe 通过 `desktop/go.mod` 的 `replace` 固定到 fork `main` 上的一个 commit，发版只认这个 commit。
- 同步上游只用 merge，不 rebase、不 force push，保证已发布版本固定的 commit 始终可以取到。
- fork 不发 Release；Viva 的用法、文档和安装以上游的 [vivaui.dev](https://vivaui.dev/zh/) 为准。

## 🛍️ Lithe-store · 插件市场

Lithe 插件市场的索引。插件在作者自己的仓库开发和发布，Store 只记录每个版本的下载地址，并固定每个插件包的 SHA-256。用户在 Lithe 中安装前，会看到包内的全部程序并确认。

- **浏览和安装**：查看 Store 的[插件总览](https://github.com/Lithe-IDEA/Lithe-store#-插件总览)，或在 Lithe 中打开「设置 → 插件 → 插件市场」。
- **发布插件**：第一次收录时提一个 PR；之后插件每发一个新 Release，Store 会自动开 PR 跟进版本，CI 下载并校验后由维护者合并。完整流程见[发布指南](https://github.com/Lithe-IDEA/Lithe-store/blob/main/docs/publishing.md)。
- 收录审查只核对索引格式、SHA-256 和包内清单，不代表对插件代码做过安全审计；插件本身的问题请提到插件自己的仓库。

---
name: vben-ui-dev
description: ypbin 管理后台前端开发与审查。新增/修改 web-antd 页面、弹层、API，或检查 Vue/TS 代码是否符合项目约定时使用。
---

# vben-ui-dev — 管理后台前端规范

面向 `apps/web-antd`（Vue 3 + ant-design-vue + vben5）。开发时按下面的"默认做法"落地；审计时先跑门禁，再按"需要判断"的条目审查，输出 `文件:行 → 规则/理由 → 整改建议`。

## 已由门禁强制（不必在文本里重复）

- `pnpm lint` / `pnpm format`（oxlint + eslint + stylelint + oxfmt）、`pnpm check:type`、`pnpm check:cspell`、单测与构建。
- `pnpm check:ui-conventions`：views/api 的 `$t('key')` 在 zh-CN 与 en-US 都必须存在；views 下禁止 `.getData<...>()`、`.setData({})`、`.resetForm()`/`.resetValidate()`。
- `node scripts/check-i18n-message-compile.mjs`：两份语言包的所有字符串可被 vue-i18n 编译。
- `typecheck` 还会直接报 `getData<T>()` 这类已移除泛型参数的写法。
- 在 `ypbin-iot-ui` 仓改共享路径时还要过 `node scripts/check-fork-sync.mjs --check`，分歧必须按 `SYNC.md` 登记。

## 需要判断的约定

### 1. 优先复用，不重造

写 UI 前按顺序找现成的：`#/adapter` → `@vben/common-ui`（`Page`、`useVbenForm`、`useVbenModal`、`useVbenDrawer`、`EllipsisText` 等）→ `playground/src/views/examples/*` → `views/system/_shared/`（`CronInput`、`ImageUpload`、`MessagePreview` 等复合组件；表单字段用同名 slot 接入，不是 schema `component`）。

默认强制（R1–R4），但确实不合用时可豁免：在调用处上方留 `<!-- vben-ui-dev-exempt: R3 理由 -->`，审计时带合规理由的按通过处理。

- **表单**：业务录入字段用 `useVbenForm` + schema（`component: 'Input' | 'Select' | 'ApiSelect' | 'ApiTreeSelect' | ...`），不在页面里裸 import antd 表单控件拼表单。`Button`/`Card`/`message`/`Modal.confirm` 等展示/布局用途可直接用。需要新字段类型就在 adapter 注册。
- **表格**：列表用 `useVbenVxeGrid`（`#/adapter/vxe-table`），不手写 `<a-table>` 做 CRUD 列表；状态/开关/图片/链接用已注册渲染器（`CellTag`/`CellSwitch`/`CellImage`/`CellLink`），缺渲染器就在 `vxe-table.ts` 注册。纯展示的小表格（日志、追踪明细等）不按此条判违规。
- **操作列**：用 `VbenTableAction` 的 `actions`/`dropdownActions`，每个 action 写 `auth`；删除用 `popConfirm`。
- **列表页结构**：`Page` + grid + `useVbenDrawer`/`useVbenModal`；`data.ts` 放 `useColumns`/搜索与表单 schema，`list.vue` 只编排，弹层放 `modules/`。参照 `views/system/user/`（最全）、`views/system/role/`（较简）。非 CRUD 管理页（如消息中心）允许合理内联。
- **状态开关**：即时切换用 `CellSwitch` 的 `beforeChange`（返回 `false` 中止）+ `Modal.confirm` 二次确认。下拉数据源优先 `ApiSelect`/`ApiTreeSelect`。
- **图标**：用 `@vben/icons` 或 `IconifyIcon`；企业界面不用 emoji 当图标/头像，用首字符色块或具名图标。

### 2. 文案与 i18n

所有用户可见文案走 `$t()`，zh-CN 与 en-US 两份同时加。门禁保证"用到即存在"，下面这些语义仍需人工判断：

- `system.<模块>.name` 是**实体名单数**，只用于弹层标题 `ui.actionTitle.create/edit` 的占位实参（传数组：`$t('ui.actionTitle.create', [$t('system.user.name')])`）。
- `system.<模块>.title` 是**页面/菜单标题**；`system.<模块>.<字段>Name` 是字段标签。列头、表单 label 用字段名键，弹层标题用 `.name`，别串。
- 标题统一 `ui.actionTitle.create/edit`，不直接用 `common.add` 简写。
- `$t` 从 `#/locales` 导入；仅当需要 `#/locales` 未导出的 `$te` 等 API 时才用 `@vben/locales`，并注明原因。

### 3. 字段、ID 与错误

- **字段全程同名**：DB 列、后端实体、接口 JSON、前端 TS 类型、表单 `fieldName`、表格 `field` 同一个名字；不在 api 层 `map`/改名。
- **Long 型 ID 当字符串**：TS 类型用 `string`，不 `Number()` 后再比。
- **不掩盖失败**：不 catch 后返回空数组/默认值假装成功。注意本仓 `api/request.ts` 有全局 `errorMessageResponseInterceptor`，请求失败已经会弹提示；业务页的 `.catch(() => {})` 若只为防未捕获 rejection 且走全局提示，不算违规——不要重复 `message.error`。真正要抓的是吞掉错误、让流程继续假装成功的情况。

### 4. 弹层共享数据（类型契约）

`useVbenDrawer`/`useVbenModal` 的 `getData()` 没有泛型参数，类型由 hook 上的 `TData` 决定：

- 在 connected 子组件里 `useVbenDrawer<XxxData>({...})` 并在文件末尾 `defineExpose({ drawerApi })`，父组件 `useVbenDrawer({ connectedComponent: Form })` 自动推导；无法推导时才用父子都显式泛型或 `createVbenDrawer<XxxData>()` 工厂。
- 新增语义 `setData(null)`（不是 `{}`）；`TData` 写成 `XxxResp | null`。`getData()` 可能是 `undefined`，取值一律 `data?.xxx`。
- 不要改写 `getData()` 返回的共享对象，需要改就展开成新对象。`onOpenChange` 里按 `reset()` → `nextTick()` → `setValues()` 的顺序回填。
- 调用 `getData()` 后仍然不要把 `null` 当空对象；用可选链。

### 5. 弹层事件命名

按行为分三种，不加 `update`/`saved` 变体：`success` = 保存成功并关闭 + 刷新父列表；`reload` = 保存成功但不关闭，仅刷新（连续录入场景）；额外事件（如 `secret`）= 关闭并回传一次性数据。变量名统一 `emit`。

### 6. 下载、导入导出

- 文件下载统一用 `#/utils/file` 的下载工具：需要识别「HTTP 200 + JSON 业务错误体」时用 `downloadBlobSafe`（内部复用 `downloadByBlob`），已知是真实文件内容时才直接 `downloadByBlob`；不在业务页内联裸写临时 `<a>`。
- 导入弹窗单独放 `modules/import.vue`，用 `useVbenModal`，支持模板下载、拖拽上传、错误行明细。导出用列表权限（GET），导入用新增权限（POST）。

### 7. API 层

- 一个模块一个文件；类型收进 `XxxApi` namespace，Long ID 用 `string`，字段与后端同名。
- `requestClient` 已 `responseReturn: 'data'` 自动解包，页面不用再 `.data` 或手动剥 `code/message`。
- 值导入用模块全路径（如 `#/api/system/role`），`#/api` 聚合器只用于 `import type`；`import type` 与值导入分开。同一模块不要重复导出同名 API 函数。
- 微服务版 API 路径要带服务前缀（`/system/**`、`/ai/**`、`/auth/**`），由网关统一路由；dev 代理与生产 nginx 也要把前缀转发到网关，不直连各服务端口。

## 验证

改完至少跑受影响包的 `typecheck`、`lint`，再跑 `pnpm run check:ui-conventions`；涉及文案跑 `check-i18n-message-compile.mjs`。不要引入 prettier 等重复工具。提交前让 lefthook 正常运行。命令行有 node/pnpm，Java/Maven 不在前端链路内。

# Disable-Hydro-Pages

对**普通用户**关闭 Hydro OJ 的指定前端页面，把 OJ 收敛成一个只留「首页 / 比赛 / 作业」的简洁界面。

默认会关闭：**一言、推荐、题库、训练、讨论、评测记录、排名**。

- 关闭后，普通用户的导航栏 / 用户菜单里不再出现对应入口；
- 直接访问对应 URL 会得到 **404**（也可配置成跳转）；
- 首页侧边栏里的「一言」「推荐」等卡片会一并移除，右侧整列为空时主内容自动占满 12 栅格；
- 管理员（系统管理员 / 域管理员 / `root` 角色 / 指定 UID）完全不受影响；
- 比赛 / 作业上下文（URL 带 `tid`）默认放行，比赛内仍可看题、提交、查看自己的记录。

不修改任何模板、不写入数据库、不改动权限配置，卸载后一切恢复原样。

---

## 一、安装

> 需要 Hydro 5.x（在 hydrooj 5.1.0 上开发与自测）。

```bash
# 1. 把插件放到 Hydro 的插件目录（目录名随意）
git clone <本仓库地址> ~/.hydro/addons/hydro-plugin-disable-pages

# 2. 注册插件（会把路径写进 ~/.hydro/addon.json）
hydrooj addon add ~/.hydro/addons/hydro-plugin-disable-pages

# 3. 重启 Hydro 服务
pm2 restart hydrooj          # 或 systemctl restart hydrooj / docker restart <容器名>
```

重启后查看日志，出现下面这行即表示生效：

```
[disable-pages] 已启用：关闭 hitokoto, recommend, problem, ...；拦截路由 [...]；模式=404。
```

插件本身没有运行时依赖，不需要在插件目录里 `yarn install`（`yarn` 只用于开发自测）。

## 二、配置

配置放在 **系统管理 → 系统配置**（`/manage/config`）里，键名就是包名 `hydro-plugin-disable-pages`。
保存后插件会自动重新加载，**不需要重启**。

```yaml
hydro-plugin-disable-pages:
  enabled: true
  sections:
    - hitokoto
    - recommend
    - problem
    - training
    - discussion
    - record
    - ranking
```

### 配置项

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `enabled` | boolean | `true` | 总开关。关掉后不做任何拦截。 |
| `sections` | string[] | 见上 | 要关闭的区域，可选：`hitokoto` `recommend` `problem` `training` `discussion` `record` `ranking` `contest` `homework`。 |
| `mode` | `404` \| `redirect` | `404` | 普通用户访问被关闭页面时的处理方式。 |
| `redirectTo` | string | `/` | `mode=redirect` 时的跳转目标。 |
| `hideNav` | boolean | `true` | 是否同时隐藏导航栏 / 用户菜单里的入口。 |
| `hideHomepageSections` | boolean | `true` | 是否同时移除首页里与被关闭区域相关的卡片。 |
| `allowContestContext` | boolean | `true` | 比赛 / 作业上下文（URL 带 `tid`）是否放行。 |
| `blockRecordDetail` | boolean | `false` | 是否连单条评测详情也禁止访问。 |
| `extraRoutes` | string[] | `[]` | 额外关闭的路由名，或 `/` 开头的路径前缀（如 `/custom`）。 |
| `allowRoutes` | string[] | `[]` | 始终放行的路由名，优先级最高。 |
| `extraNavNames` | string[] | `[]` | 额外隐藏的 UI 注入项名字（通常就是路由名）。 |
| `extraHomepageSections` | string[] | `[]` | 额外从首页移除的卡片键名（`hydrooj.homepage` 里的键）。 |
| `exemptPrivs` | string[] | `[PRIV_EDIT_SYSTEM, PRIV_MANAGE_ALL_DOMAIN]` | 不受限制的系统权限（`PRIV_*` 名字）。 |
| `exemptPerms` | string[] | `[PERM_EDIT_DOMAIN]` | 不受限制的域权限（`PERM_*` 名字）。 |
| `exemptRoles` | string[] | `[root]` | 不受限制的域角色名。 |
| `exemptUids` | number[] | `[]` | 不受限制的用户 UID。 |

### 常用示例

**只关闭「一言」和「推荐」，其它照旧**

```yaml
hydro-plugin-disable-pages:
  sections:
    - hitokoto
    - recommend
```

**关闭题库列表，但保留题目详情 / 提交入口（例如希望学生能直接打开题目链接）**

```yaml
hydro-plugin-disable-pages:
  sections:
    - problem
  allowRoutes:
    - problem_detail
    - problem_submit
```

**被关闭的页面改成跳回首页**

```yaml
hydro-plugin-disable-pages:
  mode: redirect
  redirectTo: /
```

**放行助教 / 指定用户**

```yaml
hydro-plugin-disable-pages:
  exemptUids:
    - 12
    - 34
  exemptRoles:
    - root
    - assistant      # 你在「域管理 → 角色」里创建的角色名
```

**连游客也放行（`guest` 是未登录用户的域角色）**

```yaml
hydro-plugin-disable-pages:
  exemptRoles:
    - root
    - guest
```

**连比赛也一起关闭（谨慎）**

```yaml
hydro-plugin-disable-pages:
  sections:
    - hitokoto
    - recommend
    - problem
    - training
    - discussion
    - record
    - ranking
    - contest
```

## 三、默认关闭的具体内容

### 1. 页面路由

按 Hydro 的路由名拦截（`handler/before-prepare`），因此无论从导航、首页卡片还是手输 URL 进入都会被拦下。

| 区域 | 关闭的路由 |
| --- | --- |
| 题库 | `problem_main` `problem_random` `problem_category_compat`；题目详情、提交、题解、统计、数据文件等（`problem_detail` `problem_submit` `problem_hack` `problem_solution*` `problem_statistics` `problem_files` `problem_file_download`）在**没有 `tid`** 时同样 404 |
| 训练 | `training_main` `training_detail` `training_files` `training_file_download` `training_edit` `training_create` |
| 讨论 | `discussion_main` `discussion_detail` `discussion_node` `discussion_create` `discussion_edit` `discussion_raw` `discussion_reply_raw` `discussion_tail_reply_raw` |
| 评测记录 | `record_main`（**没有 `tid`** 时；单条详情 `record_detail` 默认不拦，见下） |
| 排名 | `ranking` |

### 2. 导航入口

通过包装 Hydro 的 UI 注入节点（`global.Hydro.ui` 的 `Nav` / `UserDropdown` 等）的 `checker` 实现：
隐藏 `problem_main` `training_main` `discussion_main` `record_main` `ranking` 对应的入口。
因此「我的评测记录」这类用户菜单项如果使用同名路由，也会一起隐藏。

### 3. 首页卡片

首页内容由 `hydrooj.homepage` 配置驱动，插件在渲染前把相关卡片从 `contents` 里移除：

| 区域 | 移除的首页卡片键 |
| --- | --- |
| 一言 | `hitokoto` |
| 推荐 | `recent_problems`（Hydro 中文界面里显示为「推荐」） |
| 题库 | `starred_problems` `recent_problems` |
| 训练 | `training` |
| 讨论 | `discussion` `discussion_nodes` |
| 排名 | `ranking` |

如果你的首页用了自定义键名（比如 `recommend`、`hitokoto_card`），把键名加到 `extraHomepageSections` 即可；
默认已兼容 `hitokoto` / `recommend` / `recommended` / `recent_problems`。

## 四、比赛与作业

比赛内查看题目、提交、看自己的提交记录，都依赖 URL 上的 `tid` 参数（Hydro 原生行为）。
默认 `allowContestContext: true`，因此以下场景不会被拦：

- `/p/1001?tid=<比赛 ID>` 看题 / 提交；
- `/record?tid=<比赛 ID>` 比赛内的提交记录；
- 比赛题目里的数据文件下载。

`record_detail`（单条评测详情）默认**不拦**：Hydro 自身已经做了「只能看自己（或同队）的记录、看他人记录需要 `PERM_VIEW_RECORD`」的校验，保留它可以让比赛内的“查看详情 / 查看代码”正常工作。
如果需要彻底禁止，把 `blockRecordDetail` 设为 `true`。

## 五、工作原理

插件只使用 Hydro 公开的插件钩子，不改模板、不写数据库：

1. **`handler/before-prepare`**：在请求进入 handler 之前，用 koa-router 的 `_matchedRouteName`（即 `ctx.Route('problem_main', ...)` 里的名字）判断是否属于被关闭的页面；不是管理员就抛 `NotFoundError`（或设置 `response.redirect` 并终止 handler）。
2. **`global.Hydro.ui`**：包装注入节点（`Nav` / `UserDropdown` / `ProblemAdd` / `ControlPanel` / `DomainManage`）的 `checker`，让导航项只对管理员可见；插件卸载 / 配置变更时自动还原。
3. **`handler/after/Home`**：在首页模板渲染前，从 `HomeHandler` 的返回数据里去掉一言 / 推荐等卡片。

管理员判定（任意一条成立即豁免）：`exemptUids` 命中、`user.role` 在 `exemptRoles` 中、拥有 `exemptPrivs` 中的任一权限、拥有 `exemptPerms` 中的任一项域权限。

## 六、卸载

```bash
hydrooj addon remove ~/.hydro/addons/hydro-plugin-disable-pages
rm -rf ~/.hydro/addons/hydro-plugin-disable-pages
pm2 restart hydrooj
```

插件没有写入任何数据，卸载即完全恢复。

## 七、开发与自测

```bash
yarn          # 安装开发依赖（hydrooj 类型 + schemastery）
yarn test     # 离线冒烟测试，不需要 MongoDB
```

`test/` 下的测试通过一个 loader 把 `hydrooj` 替换成桩模块（`test/hydrooj-stub.mjs`），
直接加载真实的 `index.ts`，覆盖 31 项检查：配置默认值、各页面的拦截、比赛上下文放行、
导航隐藏、首页卡片过滤、`allowRoutes` / `extraRoutes` 优先级、跳转模式、卸载还原等。

目录结构：

```
index.ts        # 插件本体（后端，Hydro 用 esbuild 直接加载 TypeScript）
package.json    # 包名即配置键名：hydro-plugin-disable-pages
test/           # 离线测试（hydrooj 桩 + 冒烟用例）
README.md
```

> `frontend/`、`locales/`、`public/`、`templates/` 是 Hydro 插件的标准目录，本插件不需要，可留空或删除。

> 如果以后升级 Hydro 大版本，路由名可能变化；届时用 `extraRoutes` / `allowRoutes` 调整即可，
> 也可以对照 `hydrooj/src/handler/*.ts` 里 `ctx.Route('name', ...)` 的注册名。

## 八、兼容性

| Hydro | 状态 |
| --- | --- |
| 5.x（hydrooj ≥ 5.1） | ✅ 开发并自测 |
| 4.x | ⚠️ 未测试（UI 注入与路由机制不同，可能需要调整） |

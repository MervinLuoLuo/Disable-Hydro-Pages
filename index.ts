/**
 * hydro-plugin-disable-pages
 *
 * 对「普通用户」关闭 Hydro OJ 的指定前端页面（题库 / 训练 / 讨论 / 评测记录 / 排名 ...），
 * 并隐藏首页的「一言」「推荐」卡片与顶部导航入口。
 *
 * 实现方式（只使用 Hydro 公开的插件钩子，不修改任何模板 / 数据）：
 *   1. handler/before-prepare   —— 按「路由名」拦截请求，返回 404（或跳转），普通用户拿不到入口；
 *   2. global.Hydro.ui.nodes    —— 包装 Nav / UserDropdown 等注入项的 checker，隐藏导航入口；
 *   3. handler/after/Home       —— 从首页（HomeHandler）返回的 contents 中移除一言 / 推荐卡片。
 *
 * 管理员（默认：系统管理员 / 域管理员 / root 角色）不受影响；
 * 比赛、作业上下文（URL 带 tid）默认放行，避免影响比赛内查看题目与提交记录。
 */
import type { Context } from 'hydrooj';
import {
    NotFoundError, PERM, PRIV, Schema,
} from 'hydrooj';

export const name = 'disable-pages';

// ---------------------------------------------------------------------------
// 配置定义（会出现在 系统管理 -> 系统配置 中，配置文件里的键名为包名）
// ---------------------------------------------------------------------------

const SECTION_KEYS = [
    'hitokoto', 'recommend', 'problem', 'training', 'discussion', 'record', 'ranking', 'contest', 'homework',
] as const;

type SectionKey = typeof SECTION_KEYS[number];

const SECTION_DESC: Record<SectionKey, string> = {
    hitokoto: '一言（首页卡片）',
    recommend: '推荐（首页卡片）',
    problem: '题库',
    training: '训练',
    discussion: '讨论',
    record: '评测记录',
    ranking: '排名',
    contest: '比赛（一般不需要关闭）',
    homework: '作业（一般不需要关闭）',
};

const SECTION_HINT = SECTION_KEYS.map((key) => `${key}（${SECTION_DESC[key]}）`).join('、');

export const Config = Schema.object({
    enabled: Schema.boolean().default(true)
        .description('总开关。关闭后本插件不做任何拦截，所有页面恢复原样。'),

    // 用 string[] 而不是 union，避免写错一个值导致整份配置校验失败、插件无法加载
    sections: Schema.array(Schema.string())
        .default(['hitokoto', 'recommend', 'problem', 'training', 'discussion', 'record', 'ranking'])
        .description(`需要向普通用户关闭的功能区域，可选：${SECTION_HINT}。未知的值会被忽略。`),

    mode: Schema.string().default('404')
        .description('普通用户访问被关闭页面时的处理方式：404（不暴露页面存在）或 redirect（302 跳转）。'),

    redirectTo: Schema.string().default('/')
        .description('mode=redirect 时的跳转目标。'),

    hideNav: Schema.boolean().default(true)
        .description('是否同时隐藏导航栏 / 用户菜单中对应的入口。'),

    hideHomepageSections: Schema.boolean().default(true)
        .description('是否同时隐藏首页中与被关闭功能相关的卡片（含一言、推荐）。'),

    allowContestContext: Schema.boolean().default(true)
        .description('比赛 / 作业上下文（URL 中带 tid）是否放行，以保证比赛内可查看题目、提交和记录。'),

    blockRecordDetail: Schema.boolean().default(false)
        .description('是否连单条评测详情也禁止访问。默认关闭：评测记录列表被关闭，但用户仍可在比赛/作业中查看自己的提交详情。'),

    extraRoutes: Schema.array(Schema.string()).default([])
        .description('额外要关闭的路由名（如 contest_main），或 / 开头的路径前缀（如 /custom）。'),

    allowRoutes: Schema.array(Schema.string()).default([])
        .description('始终放行的路由名（优先级最高）。例如把 problem_detail 放行，只关闭题库列表而保留题目详情。'),

    extraNavNames: Schema.array(Schema.string()).default([])
        .description('额外要隐藏的导航注入项名字（对应 ctx.injectUI 的 name，通常是路由名）。'),

    extraHomepageSections: Schema.array(Schema.string()).default([])
        .description('额外要从首页移除的卡片键名（对应 hydrooj.homepage 配置里的键，如 suggestion）。'),

    hideContestBackNav: Schema.string().default('user')
        .description('比赛页面顶部导航里的「返回比赛列表」按钮（contest 路由的 overrideNav）隐藏给谁：all（所有用户，含管理员）'
            + ' / user（仅普通用户，默认） / none（不隐藏）。'),

    exemptPrivs: Schema.array(Schema.string()).default(['PRIV_EDIT_SYSTEM', 'PRIV_MANAGE_ALL_DOMAIN'])
        .description('不受限制的系统权限名（PRIV_*），如 PRIV_EDIT_SYSTEM。'),

    exemptPerms: Schema.array(Schema.string()).default(['PERM_EDIT_DOMAIN'])
        .description('不受限制的域权限名（PERM_*），如 PERM_EDIT_DOMAIN。'),

    exemptRoles: Schema.array(Schema.string()).default(['root'])
        .description('不受限制的域角色名，如 root / admin。'),

    exemptUids: Schema.array(Schema.number()).default([])
        .description('不受限制的用户 UID 列表。'),
});

type ConfigType = ReturnType<typeof Config>;

// ---------------------------------------------------------------------------
// 功能 -> 路由 / 导航 / 首页卡片 映射
// ---------------------------------------------------------------------------

interface FeatureRule {
    /** 任何情况下都拦截的路由名 */
    always?: string[];
    /** 仅在没有比赛/作业上下文（无 tid）时拦截的路由名 */
    contestOnly?: string[];
    /** 需要隐藏的导航注入项（通常等于路由名） */
    nav?: string[];
    /** 需要从首页移除的卡片键名（hydrooj.homepage 的键） */
    homepage?: string[];
}

const FEATURES: Record<SectionKey, FeatureRule> = {
    hitokoto: {
        homepage: ['hitokoto'],
    },
    recommend: {
        homepage: ['recent_problems', 'recommend', 'recommended'],
    },
    problem: {
        // 题库入口页 & 管理页：彻底关闭
        always: [
            'problem_main', 'problem_random', 'problem_category_compat',
            'problem_create', 'problem_edit', 'problem_config', 'problem_import_hydro',
        ],
        // 题目详情 / 提交 / 题解 / 统计 / 数据文件：比赛 & 作业（带 tid）时放行
        contestOnly: [
            'problem_detail', 'problem_submit', 'problem_hack',
            'problem_solution', 'problem_solution_detail',
            'problem_solution_raw', 'problem_solution_reply_raw',
            'problem_statistics', 'problem_files', 'problem_file_download',
        ],
        nav: ['problem_main'],
        homepage: ['starred_problems', 'recent_problems'],
    },
    training: {
        always: [
            'training_main', 'training_detail', 'training_files',
            'training_file_download', 'training_edit', 'training_create',
        ],
        nav: ['training_main'],
        homepage: ['training'],
    },
    discussion: {
        always: [
            'discussion_main', 'discussion_detail', 'discussion_node', 'discussion_create',
            'discussion_edit', 'discussion_raw', 'discussion_reply_raw', 'discussion_tail_reply_raw',
        ],
        nav: ['discussion_main'],
        homepage: ['discussion', 'discussion_nodes'],
    },
    record: {
        // 评测记录列表：比赛 / 作业内（?tid=）放行
        contestOnly: ['record_main'],
        nav: ['record_main'],
        homepage: [],
    },
    ranking: {
        always: ['ranking'],
        nav: ['ranking'],
        homepage: ['ranking'],
    },
    contest: {
        always: [
            'contest_main', 'contest_detail', 'contest_problemlist', 'contest_print', 'contest_print_alt',
            'contest_code', 'contest_user', 'contest_balloon', 'contest_clarification', 'contest_manage',
            'contest_edit', 'contest_create', 'contest_team', 'contest_file_download',
        ],
        nav: ['contest_main'],
        homepage: ['contest'],
    },
    homework: {
        always: [
            'homework_main', 'homework_detail', 'homework_code', 'homework_files',
            'homework_file_download', 'homework_edit', 'homework_create',
        ],
        nav: ['homework_main'],
        homepage: ['homework'],
    },
};

/** 会参与「隐藏入口」的 UI 注入点 */
const UI_FIELDS = ['Nav', 'UserDropdown', 'ProblemAdd', 'ControlPanel', 'DomainManage'] as const;

// ---------------------------------------------------------------------------
// 工具函数
// ---------------------------------------------------------------------------

function getLogger() {
    const LoggerCtor = (global as any).Hydro?.Logger;
    if (typeof LoggerCtor === 'function') return new LoggerCtor('disable-pages');
    return {
        info: (...args: any[]) => console.log('[disable-pages]', ...args),
        warn: (...args: any[]) => console.warn('[disable-pages]', ...args),
        error: (...args: any[]) => console.error('[disable-pages]', ...args),
    };
}

function getUiNodeLists(): any[][] {
    const lists: any[][] = [];
    const ui = (global as any).Hydro?.ui;
    if (!ui) return lists;
    for (const field of UI_FIELDS) {
        let list: any;
        try {
            list = typeof ui.getNodes === 'function' ? ui.getNodes(field) : ui.nodes?.[field];
        } catch (e) {
            list = null;
        }
        if (Array.isArray(list)) lists.push(list);
    }
    return lists;
}

function getRouteName(h: any): string {
    const route = h?.context?._matchedRouteName;
    return typeof route === 'string' ? route : '';
}

/** 请求是否处于比赛 / 作业上下文（题目详情、提交记录等都会带 tid） */
function hasContestContext(h: any): boolean {
    const tid = h?.args?.tid ?? h?.request?.query?.tid;
    return !!tid && tid !== 'undefined' && tid !== 'null';
}

function buildExempt(config: ConfigType) {
    const privs: number[] = [];
    const perms: bigint[] = [];
    for (const key of config.exemptPrivs || []) {
        const value = (PRIV as any)[String(key)];
        if (typeof value === 'number' && value > 0) privs.push(value);
    }
    for (const key of config.exemptPerms || []) {
        const value = (PERM as any)[String(key)];
        // PERM_NONE（0n）会让 hasPerm 恒为真，必须排除
        if (typeof value === 'bigint' && value !== 0n) perms.push(value);
    }
    const roles = new Set<string>((config.exemptRoles || []).map((role) => String(role)));
    const uids = new Set<number>((config.exemptUids || []).map((uid) => Number(uid)));
    return function isExempt(user: any): boolean {
        if (!user || typeof user !== 'object') return false;
        if (uids.has(Number(user._id))) return true;
        const role = user.role ?? user._dudoc?.role;
        if (role && roles.has(String(role))) return true;
        try {
            if (privs.length && typeof user.hasPriv === 'function' && user.hasPriv(...privs)) return true;
        } catch (e) { /* ignore */ }
        try {
            if (perms.length && typeof user.hasPerm === 'function' && user.hasPerm(...perms)) return true;
        } catch (e) { /* ignore */ }
        return false;
    };
}

interface Resolved {
    enabled: boolean;
    hideNav: boolean;
    hideContestBackNav: 'none' | 'user' | 'all';
    hideHomepage: boolean;
    mode: '404' | 'redirect';
    redirectTo: string;
    allowContestContext: boolean;
    alwaysRoutes: Set<string>;
    contestRoutes: Set<string>;
    allowRoutes: Set<string>;
    hiddenUiNames: Set<string>;
    homepageKeys: Set<string>;
    pathPrefixes: string[];
    isExempt: (user: any) => boolean;
}

function resolveConfig(config: ConfigType): Resolved {
    const alwaysRoutes = new Set<string>();
    const contestRoutes = new Set<string>();
    const hiddenUiNames = new Set<string>((config.extraNavNames || []).map(String));
    const homepageKeys = new Set<string>();

    const enabledSections = new Set<string>(config.sections || []);
    for (const key of SECTION_KEYS) {
        if (!enabledSections.has(key)) continue;
        const rule = FEATURES[key];
        if (!rule) continue;
        for (const route of rule.always || []) alwaysRoutes.add(route);
        for (const route of rule.contestOnly || []) contestRoutes.add(route);
        for (const navName of rule.nav || []) hiddenUiNames.add(navName);
        for (const section of rule.homepage || []) homepageKeys.add(section.toLowerCase());
    }

    if (config.blockRecordDetail) alwaysRoutes.add('record_detail');
    for (const entry of config.extraHomepageSections || []) homepageKeys.add(String(entry).toLowerCase());

    const pathPrefixes: string[] = [];
    for (const entry of config.extraRoutes || []) {
        const value = String(entry || '').trim();
        if (!value) continue;
        if (value.startsWith('/')) pathPrefixes.push(value.replace(/\/+$/, ''));
        else alwaysRoutes.add(value);
    }

    return {
        enabled: !!config.enabled,
        hideNav: !!config.hideNav,
        hideContestBackNav: (['none', 'user', 'all'].includes(String(config.hideContestBackNav))
            ? config.hideContestBackNav : 'user') as 'none' | 'user' | 'all',
        hideHomepage: !!config.hideHomepageSections,
        mode: config.mode === 'redirect' ? 'redirect' : '404',
        redirectTo: config.redirectTo || '/',
        allowContestContext: !!config.allowContestContext,
        alwaysRoutes,
        contestRoutes,
        allowRoutes: new Set<string>((config.allowRoutes || []).map(String)),
        hiddenUiNames,
        homepageKeys,
        pathPrefixes,
        isExempt: buildExempt(config),
    };
}

// ---------------------------------------------------------------------------
// 首页卡片过滤
// ---------------------------------------------------------------------------

/**
 * HomeHandler 返回的 contents 形如：
 *   [{ width: 9, sections: [['bulletin', true], ['contest', tdocs], ...] }, ...]
 * 这里直接移除被关闭的卡片；如果某一列被清空，则删掉该列并把剩余宽度补足到 12。
 */
function filterHomepage(contents: any[], hiddenKeys: Set<string>): boolean {
    if (!hiddenKeys.size) return false;
    let dropped = false;
    const keptColumns: any[] = [];
    for (const column of contents) {
        if (!column || !Array.isArray(column.sections)) {
            keptColumns.push(column);
            continue;
        }
        const sections = column.sections.filter((section: any) => {
            const key = Array.isArray(section) ? section[0] : section?.name;
            return !hiddenKeys.has(String(key ?? '').toLowerCase());
        });
        if (sections.length !== column.sections.length) dropped = true;
        if (!sections.length) {
            dropped = true;
            continue;
        }
        column.sections = sections;
        keptColumns.push(column);
    }
    if (!dropped) return false;
    contents.length = 0;
    contents.push(...keptColumns);
    if (keptColumns.length) {
        const widths = keptColumns.map((column) => Number(column.width) || 0);
        const total = widths.reduce((sum, width) => sum + width, 0);
        if (total > 0 && total < 12) {
            const last = keptColumns[keptColumns.length - 1];
            last.width = (Number(last.width) || 0) + (12 - total);
        }
    }
    return true;
}

/**
 * 比赛页顶部导航由 Handler 在响应里塞 overrideNav（而不是 ui.inject），其中第一项就是
 * 「返回比赛列表」。它是每次请求新建的普通数组，改 checker 即可生效——但必须用一份快照，
 * 因为 `args` 会被 nav.html 的 url() 原地修改（塞进 query/prefix），复用原对象会互相污染。
 * `visible(user)` 返回 true 表示这个用户仍然显示按钮。
 */
function hideContestBackNav(h: any, visible: (user: any) => boolean): boolean {
    const nav = h?.response?.body?.overrideNav;
    if (!Array.isArray(nav)) return false;
    let changed = false;
    for (const item of nav) {
        if (!item || item.name !== 'contest_main') continue;
        const original = typeof item.checker === 'function' ? item.checker : null;
        item.checker = (x: any) => {
            try {
                // 原 checker 本来就不让这个人看（例如别的插件已经隐藏）→ 继续不给看
                if (original && !original.call(item, x)) return false;
                return !!x?.user && visible(x.user);
            } catch (e) {
                return true; // 出错时宁可显示，也不要把管理员卡死在比赛页里
            }
        };
        item.args = { ...(item.args || {}) };
        changed = true;
    }
    return changed;
}

// ---------------------------------------------------------------------------
// 插件入口
// ---------------------------------------------------------------------------

export function apply(ctx: Context, config: ConfigType) {
    const logger = getLogger();
    const resolved = resolveConfig(config);
    if (!resolved.enabled) {
        logger.info('插件已关闭（enabled=false），不做任何拦截。');
        return;
    }

    const patchedNodes = new WeakSet<object>();
    const originalCheckers = new WeakMap<object, any>();
    const installedCheckers = new WeakMap<object, any>();

    const patchNode = (node: any) => {
        if (!resolved.hideNav || !node || typeof node !== 'object') return;
        if (patchedNodes.has(node) || !resolved.hiddenUiNames.has(node.name)) return;
        patchedNodes.add(node);
        const original = node.checker;
        originalCheckers.set(node, original);
        const installed = (h: any) => {
            try {
                if (typeof original === 'function' && !original(h)) return false;
            } catch (e) {
                return false;
            }
            if (!h?.user) return true; // 拿不到用户时不擅自隐藏，避免破坏管理界面
            return resolved.isExempt(h.user);
        };
        installedCheckers.set(node, installed);
        node.checker = installed;
    };

    const patchAllNodes = () => {
        for (const list of getUiNodeLists()) {
            for (const node of list) patchNode(node);
        }
    };

    const restoreAllNodes = () => {
        for (const list of getUiNodeLists()) {
            for (const node of list) {
                if (!patchedNodes.has(node)) continue;
                // 若 checker 已被其他插件/主题改写，则不要覆盖对方的实现
                if (node.checker === installedCheckers.get(node)) node.checker = originalCheckers.get(node);
            }
        }
    };

    const shouldBlock = (h: any): boolean => {
        const route = getRouteName(h);
        if (route && resolved.allowRoutes.has(route)) return false;
        if (route && resolved.alwaysRoutes.has(route)) return true;
        if (resolved.pathPrefixes.length) {
            const path = String(h?.request?.path || '');
            for (const prefix of resolved.pathPrefixes) {
                if (path === prefix || path.startsWith(`${prefix}/`)) return true;
            }
        }
        if (route && resolved.contestRoutes.has(route)) {
            if (resolved.allowContestContext && hasContestContext(h)) return false;
            return true;
        }
        return false;
    };

    // 1) 拦截页面请求
    ctx.on('handler/before-prepare', (h: any) => {
        if (!h || !shouldBlock(h)) return;
        if (resolved.isExempt(h.user)) return;
        const route = getRouteName(h);
        if (resolved.mode === 'redirect') {
            if (h.response) {
                h.response.redirect = resolved.redirectTo;
                h.response.template = null;
                h.response.body = {};
            }
            // 跳转的同时终止 handler 执行（框架会把返回的步骤名当作跳转目标）
            return 'cleanup';
        }
        throw new NotFoundError(h?.request?.path || route || '');
    });

    // 2) 隐藏导航 / 用户菜单入口（每个请求都补一次，兼容后加载的注入项）
    patchAllNodes();
    if (resolved.hideNav && !getUiNodeLists().length) {
        logger.warn('未能读取 Hydro UI 注入节点（global.Hydro.ui），导航入口不会被隐藏；页面访问仍会被拦截。');
    }
    ctx.on('handler/create', () => {
        patchAllNodes();
    });

    // 3) 移除首页中的一言 / 推荐等卡片
    ctx.on('handler/after/Home', (h: any) => {
        if (!resolved.hideHomepage || resolved.isExempt(h?.user)) return;
        const contents = h?.response?.body?.contents;
        if (!Array.isArray(contents)) return;
        filterHomepage(contents, resolved.homepageKeys);
    });

    // 4) 比赛页顶部导航的「返回比赛列表」
    //    Hydro 的 ContestDetailBaseHandler.after() 会把整个 overrideNav 写进 response.body，
    //    所以必须在自己的 handler/after 里改（挂在 handler/before 会被覆盖）。
    //    cordis 的 serial 按注册顺序同步执行，本监听器是在 Hydro 注册路由之后才注册的，
    //    因此一定排在它后面；这里返回 undefined 不会中断后续监听器。
    if (resolved.hideContestBackNav !== 'none') {
        // 'user'：普通用户隐藏、管理员保留；'all'：所有人（含管理员）都隐藏
        const visible = resolved.hideContestBackNav === 'all' ? () => false : resolved.isExempt;
        ctx.on('handler/after', (h: any) => {
            hideContestBackNav(h, visible);
        });
    }

    ctx.effect(() => () => {
        restoreAllNodes();
    });

    const sections = [...resolved.alwaysRoutes].concat([...resolved.contestRoutes]);
    logger.info(
        '已启用：关闭 %s；拦截路由 [%s]；隐藏导航 [%s]；移除首页卡片 [%s]；模式=%s。',
        (config.sections || []).join(', ') || '(无)',
        sections.join(', ') || '(无)',
        [...resolved.hiddenUiNames].join(', ') || '(无)',
        [...resolved.homepageKeys].join(', ') || '(无)',
        resolved.mode,
    );
}

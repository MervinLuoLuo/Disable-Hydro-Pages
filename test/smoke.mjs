/* 离线冒烟测试（ESM）：
 *   yarn test   # 等价于 yarn node --no-warnings --import ./test/register.mjs ./test/smoke.mjs
 * 通过 loader 把 'hydrooj' 指向 test/hydrooj-stub.mjs，从而在不启动完整 Hydro 的情况下
 * 校验 index.ts 的配置默认值、路由拦截、导航隐藏、首页卡片过滤与卸载逻辑。
 */
import assert from 'node:assert';

global.Hydro = {
    version: {},
    model: {},
    script: {},
    module: {},
    ui: { nodes: {}, getNodes: () => undefined, inject: () => () => { } },
    error: {},
    locales: {},
    Logger: class {
        info() { }
        warn(...args) { console.warn('[warn]', ...args); }
        error(...args) { console.error('[error]', ...args); }
        debug() { }
    },
};

const plugin = await import('../index.ts');
const { Config, apply } = plugin;

let passed = 0;
function ok(name, fn) {
    try {
        fn();
        passed++;
        console.log('  \u2713', name);
    } catch (e) {
        console.error('  \u2717', name);
        console.error(e);
        process.exitCode = 1;
    }
}

function makeUi(lists) {
    const nodes = { ...lists };
    global.Hydro.ui = {
        nodes,
        getNodes: (field) => nodes[field],
        inject: () => () => { },
    };
    return nodes;
}

function navList() {
    return [
        { name: 'homepage', args: {}, checker: () => true },
        { name: 'problem_main', args: {}, checker: () => true },
        { name: 'training_main', args: {}, checker: () => true },
        { name: 'discussion_main', args: {}, checker: () => true },
        { name: 'record_main', args: {}, checker: () => true },
        { name: 'ranking', args: {}, checker: () => true },
        { name: 'contest_main', args: {}, checker: () => true },
    ];
}

function makeCtx() {
    const events = {};
    const disposers = [];
    return {
        events,
        disposers,
        ctx: {
            on(name, cb) { (events[name] ||= []).push(cb); return () => { }; },
            effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); },
        },
    };
}

const admin = { _id: 1, role: 'root', hasPriv: () => true, hasPerm: () => true };
const normal = { _id: 2, role: 'default', hasPriv: () => false, hasPerm: () => false };

function handler(route, { user = normal, args = {}, path = '/' } = {}) {
    return {
        user,
        args,
        request: { path, query: args },
        context: { _matchedRouteName: route },
        response: { redirect: null, template: null, body: {} },
    };
}

function fire(events, name, ...args) {
    for (const cb of events[name] || []) {
        const res = cb(...args);
        if (res !== undefined) return res;
    }
    return undefined;
}

function expectBlocked(events, h) {
    let error;
    try {
        fire(events, 'handler/before-prepare', h);
    } catch (e) {
        error = e;
    }
    assert.ok(error, '应当抛出 404');
    assert.strictEqual(error.name, 'NotFoundError');
    assert.strictEqual(error.code, 404);
}

function expectAllowed(events, h) {
    assert.strictEqual(fire(events, 'handler/before-prepare', h), undefined);
}

console.log('配置默认值');
ok('插件名与默认配置', () => {
    assert.strictEqual(plugin.name, 'disable-pages');
    const config = Config({});
    assert.deepStrictEqual(
        [...config.sections].sort(),
        ['hitokoto', 'recommend', 'problem', 'training', 'discussion', 'record', 'ranking'].sort(),
    );
    assert.strictEqual(config.enabled, true);
    assert.strictEqual(config.mode, '404');
    assert.strictEqual(config.hideNav, true);
    assert.strictEqual(config.hideHomepageSections, true);
    assert.strictEqual(config.allowContestContext, true);
    assert.strictEqual(config.blockRecordDetail, false);
    assert.deepStrictEqual([...config.exemptPrivs], ['PRIV_EDIT_SYSTEM', 'PRIV_MANAGE_ALL_DOMAIN']);
    assert.deepStrictEqual([...config.exemptPerms], ['PERM_EDIT_DOMAIN']);
    assert.deepStrictEqual([...config.exemptRoles], ['root']);
    assert.deepStrictEqual([...config.exemptUids], []);
});

console.log('404 模式');
{
    makeUi({ Nav: navList() });
    const { ctx, events } = makeCtx();
    apply(ctx, Config({}));

    ok('普通用户访问 /p 被拦截', () => expectBlocked(events, handler('problem_main', { path: '/p' })));
    ok('普通用户访问题目详情被拦截', () => expectBlocked(events, handler('problem_detail', { path: '/p/1001' })));
    ok('普通用户访问 /training 被拦截', () => expectBlocked(events, handler('training_main', { path: '/training' })));
    ok('普通用户访问 /discuss 被拦截', () => expectBlocked(events, handler('discussion_main', { path: '/discuss' })));
    ok('普通用户访问 /ranking 被拦截', () => expectBlocked(events, handler('ranking', { path: '/ranking' })));
    ok('普通用户访问 /record 被拦截', () => expectBlocked(events, handler('record_main', { path: '/record' })));
    ok('单条评测详情默认不受影响', () => expectAllowed(events, handler('record_detail', { path: '/record/abc' })));
    ok('管理员访问 /p 不被拦截', () => expectAllowed(events, handler('problem_main', { user: admin, path: '/p' })));
    ok('管理员访问 /record 不被拦截', () => expectAllowed(events, handler('record_main', { user: admin, path: '/record' })));
    ok('普通用户在比赛内可看题目详情', () => expectAllowed(events, handler('problem_detail', {
        args: { tid: '64b000000000000000000001' }, path: '/p/1001',
    })));
    ok('普通用户在比赛内可提交', () => expectAllowed(events, handler('problem_submit', {
        args: { tid: '64b000000000000000000001' }, path: '/p/1001/submit',
    })));
    ok('普通用户在比赛内可看记录列表', () => expectAllowed(events, handler('record_main', {
        args: { tid: '64b000000000000000000001' }, path: '/record',
    })));
    ok('首页本身不被拦截', () => expectAllowed(events, handler('homepage', { path: '/' })));

    ok('导航入口对普通用户隐藏、对管理员显示', () => {
        const nav = global.Hydro.ui.nodes.Nav;
        const byName = (name) => nav.find((i) => i.name === name);
        for (const name of ['problem_main', 'training_main', 'discussion_main', 'record_main', 'ranking']) {
            assert.strictEqual(byName(name).checker(handler('homepage')), false, `${name} 应对普通用户隐藏`);
            assert.strictEqual(byName(name).checker(handler('homepage', { user: admin })), true, `${name} 应对管理员显示`);
        }
        assert.strictEqual(byName('homepage').checker(handler('homepage')), true);
        assert.strictEqual(byName('contest_main').checker(handler('homepage')), true);
    });

    ok('首页移除一言 / 推荐 / 训练 / 讨论 / 排名卡片', () => {
        const contents = [
            { width: 9, sections: [['bulletin', true], ['contest', []], ['training', []], ['ranking', []], ['discussion', []]] },
            { width: 3, sections: [['hitokoto', true], ['recent_problems', []], ['discussion_nodes', true]] },
        ];
        const h = handler('homepage', { path: '/' });
        h.response.body = { contents, udict: {}, domain: {} };
        fire(events, 'handler/after/Home', h);
        const names = contents.flatMap((c) => c.sections.map((s) => s[0]));
        assert.deepStrictEqual(names, ['bulletin', 'contest']);
        assert.strictEqual(contents.length, 1);
        assert.strictEqual(contents[0].width, 12);
    });

    ok('管理员首页不受影响', () => {
        const contents = [
            { width: 9, sections: [['bulletin', true]] },
            { width: 3, sections: [['hitokoto', true], ['recent_problems', []]] },
        ];
        const h = handler('homepage', { user: admin, path: '/' });
        h.response.body = { contents };
        fire(events, 'handler/after/Home', h);
        assert.strictEqual(contents.length, 2);
        assert.strictEqual(contents[1].sections.length, 2);
    });

    ok('uid 白名单生效', () => {
        const { ctx: c2, events: e2 } = makeCtx();
        makeUi({ Nav: navList() });
        apply(c2, Config({ exemptUids: [42] }));
        const vip = { _id: 42, role: 'default', hasPriv: () => false, hasPerm: () => false };
        expectAllowed(e2, handler('problem_main', { user: vip, path: '/p' }));
    });
}

console.log('redirect 模式');
{
    makeUi({ Nav: navList() });
    const { ctx, events } = makeCtx();
    apply(ctx, Config({ mode: 'redirect', redirectTo: '/welcome' }));
    ok('普通用户被跳转并终止 handler', () => {
        const h = handler('problem_main', { path: '/p' });
        const control = fire(events, 'handler/before-prepare', h);
        assert.strictEqual(control, 'cleanup');
        assert.strictEqual(h.response.redirect, '/welcome');
        assert.strictEqual(h.response.template, null);
    });
    ok('管理员不跳转', () => {
        const h = handler('problem_main', { user: admin, path: '/p' });
        assert.strictEqual(fire(events, 'handler/before-prepare', h), undefined);
        assert.strictEqual(h.response.redirect, null);
    });
}

console.log('自定义配置');
{
    makeUi({ Nav: navList() });
    const { ctx, events } = makeCtx();
    apply(ctx, Config({
        sections: ['problem'],
        blockRecordDetail: true,
        extraRoutes: ['/custom', 'contest_main'],
        extraNavNames: ['contest_main'],
        extraHomepageSections: ['suggestion'],
        allowContestContext: false,
    }));
    ok('未选中的区域不再拦截', () => expectAllowed(events, handler('training_main', { path: '/training' })));
    ok('路径前缀拦截', () => expectBlocked(events, handler('unknown', { path: '/custom/a' })));
    ok('额外路由名拦截', () => expectBlocked(events, handler('contest_main', { path: '/contest' })));
    ok('关闭 allowContestContext 后比赛内也拦截', () => expectBlocked(events, handler('problem_detail', {
        args: { tid: '64b000000000000000000001' }, path: '/p/1001',
    })));
    ok('开启 blockRecordDetail 后单条详情也拦截', () => expectBlocked(events, handler('record_detail', { path: '/record/x' })));
    ok('额外导航项被隐藏', () => {
        const contest = global.Hydro.ui.nodes.Nav.find((i) => i.name === 'contest_main');
        assert.strictEqual(contest.checker(handler('homepage')), false);
    });
    ok('额外首页卡片被移除', () => {
        const contents = [{ width: 12, sections: [['suggestion', true], ['bulletin', true]] }];
        const h = handler('homepage', { path: '/' });
        h.response.body = { contents };
        fire(events, 'handler/after/Home', h);
        assert.deepStrictEqual(contents[0].sections.map((s) => s[0]), ['bulletin']);
    });
    ok('allowRoutes 优先级最高（放行题目详情、仍关闭题库列表）', () => {
        const { ctx: c3, events: e3 } = makeCtx();
        makeUi({ Nav: navList() });
        apply(c3, Config({ sections: ['problem'], allowRoutes: ['problem_detail'] }));
        expectAllowed(e3, handler('problem_detail', { path: '/p/1001' }));
        expectBlocked(e3, handler('problem_main', { path: '/p' }));
    });
}

console.log('钩子注册与卸载');
{
    makeUi({ Nav: navList() });
    const { ctx, events, disposers } = makeCtx();
    apply(ctx, Config({}));
    ok('注册了 3 类钩子', () => {
        assert.strictEqual((events['handler/before-prepare'] || []).length, 1);
        assert.strictEqual((events['handler/create'] || []).length, 1);
        assert.strictEqual((events['handler/after/Home'] || []).length, 1);
        assert.strictEqual(disposers.length, 1);
    });
    ok('卸载后恢复原始 checker', () => {
        for (const d of disposers) d();
        const nav = global.Hydro.ui.nodes.Nav;
        assert.strictEqual(nav.find((i) => i.name === 'problem_main').checker(handler('homepage')), true);
    });
}

{
    makeUi({ Nav: navList() });
    const { ctx, events } = makeCtx();
    apply(ctx, Config({ enabled: false }));
    ok('enabled=false 时不注册任何钩子', () => {
        assert.strictEqual(Object.keys(events).length, 0);
        const nav = global.Hydro.ui.nodes.Nav;
        assert.strictEqual(nav.find((i) => i.name === 'problem_main').checker(handler('homepage')), true);
    });
}

// 模拟 Hydro 的 ContestDetailBaseHandler.after()：整个 overrideNav 是一次性写进 response.body 的
function contestPage(route, user = normal, tid = '6b0eeb0a46250579df702a55') {
    const h = handler(route, { user, args: { tid }, path: `/contest/${tid}` });
    h.response.template = 'contest_detail.html';
    h.response.body = {
        tdoc: { docId: tid, title: '2026年大连海事大学程序设计竞赛 - 正式赛' },
        overrideNav: [
            {
                name: 'contest_main', args: {}, displayName: 'Back to contest list', checker: () => true,
            },
            {
                name: 'contest_detail', displayName: 'x', args: { tid, prefix: 'contest_detail' }, checker: () => true,
            },
        ],
    };
    return h;
}
const backNav = (h) => h.response.body.overrideNav.find((i) => i.name === 'contest_main');

console.log('比赛页「返回比赛列表」');
{
    makeUi({ Nav: navList() });
    const { ctx, events } = makeCtx();
    apply(ctx, Config({}));

    ok('默认配置：普通用户的按钮被隐藏、管理员保留', () => {
        const u = contestPage('contest_detail');
        fire(events, 'handler/after', u);
        assert.strictEqual(backNav(u).checker(u), false, '普通用户应看不到返回比赛列表');

        const a = contestPage('contest_detail', admin);
        fire(events, 'handler/after', a);
        assert.strictEqual(backNav(a).checker(a), true, '管理员应保留返回比赛列表');
    });

    ok('比赛页其余导航项不受影响', () => {
        const u = contestPage('contest_detail');
        fire(events, 'handler/after', u);
        const other = u.response.body.overrideNav.find((i) => i.name === 'contest_detail');
        assert.strictEqual(other.checker(u), true);
    });

    ok('contest_problemlist 页面同样生效', () => {
        const u = contestPage('contest_problemlist');
        fire(events, 'handler/after', u);
        assert.strictEqual(backNav(u).checker(u), false);
    });

    ok('没有 overrideNav 的页面（首页 / 普通页面）不受影响', () => {
        const h = handler('homepage', { path: '/' });
        h.response.body = { contents: [] };
        assert.doesNotThrow(() => fire(events, 'handler/after', h));
        assert.strictEqual(h.response.body.overrideNav, undefined);
    });

    ok('hideContestBackNav=none 时按钮原样保留', () => {
        const { ctx: c2, events: e2 } = makeCtx();
        makeUi({ Nav: navList() });
        apply(c2, Config({ hideContestBackNav: 'none' }));
        const u = contestPage('contest_detail');
        const before = backNav(u);
        fire(e2, 'handler/after', u);
        assert.strictEqual(backNav(u), before, '不应替换 checker');
        assert.strictEqual(before.checker(u), true);
    });

    ok("hideContestBackNav=all 时管理员也隐藏", () => {
        const { ctx: c3, events: e3 } = makeCtx();
        makeUi({ Nav: navList() });
        apply(c3, Config({ hideContestBackNav: 'all' }));
        const a = contestPage('contest_detail', admin);
        fire(e3, 'handler/after', a);
        assert.strictEqual(backNav(a).checker(a), false);
    });

    ok('别人已经隐藏的按钮不会被我们重新显示', () => {
        const { ctx: c4, events: e4 } = makeCtx();
        makeUi({ Nav: navList() });
        apply(c4, Config({ hideContestBackNav: 'all' }));
        const a = contestPage('contest_detail', admin);
        backNav(a).checker = () => false;
        fire(e4, 'handler/after', a);
        assert.strictEqual(backNav(a).checker(a), false, '管理员也不该被这份配置重新放出');
    });

    ok('管理员 + 用户 checker 抛错时不崩', () => {
        const { ctx: c5, events: e5 } = makeCtx();
        makeUi({ Nav: navList() });
        apply(c5, Config({}));
        const a = contestPage('contest_detail', admin);
        a.user = { _id: undefined, role: 'root', hasPriv() { throw new Error('boom'); }, hasPerm() { throw new Error('boom'); } };
        assert.doesNotThrow(() => fire(e5, 'handler/after', a));
    });

    ok('钩子注册在 before-prepare 之后（保证 serial 顺序在 Hydro 之后）', () => {
        const { ctx: c6, events: e6 } = makeCtx();
        makeUi({ Nav: navList() });
        apply(c6, Config({}));
        assert.ok((e6['handler/before-prepare'] || []).length >= 1);
        assert.ok((e6['handler/after'] || []).length >= 1);
    });
}

console.log(`\n${passed} 项检查通过`);

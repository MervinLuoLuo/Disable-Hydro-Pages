/* 测试用 hydrooj 桩：只提供 index.ts 实际用到的导出。
 * 这样就能在不启动完整 Hydro（不需要 MongoDB）的情况下验证插件逻辑。
 */
import Schema from 'schemastery';

export { Schema };

export const PERM = {
    PERM_EDIT_DOMAIN: 1n << 1n,
    PERM_VIEW_PROBLEM: 1n << 7n,
};

export const PRIV = {
    PRIV_EDIT_SYSTEM: 1 << 0,
    PRIV_MANAGE_ALL_DOMAIN: 1 << 12,
};

export class NotFoundError extends Error {
    constructor(...params) {
        super('NotFoundError');
        this.name = 'NotFoundError';
        this.params = params;
        this.code = 404;
    }
}

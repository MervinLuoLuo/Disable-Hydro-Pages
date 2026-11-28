import { register } from 'node:module';

// 把 'hydrooj' 指向 test/hydrooj-stub.mjs，避免加载完整的 Hydro 服务
register(new URL('./loader.mjs', import.meta.url));

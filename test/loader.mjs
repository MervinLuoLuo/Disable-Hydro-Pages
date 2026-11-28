export async function resolve(specifier, context, nextResolve) {
    if (specifier === 'hydrooj') {
        return { url: new URL('./hydrooj-stub.mjs', import.meta.url).href, shortCircuit: true, format: 'module' };
    }
    return nextResolve(specifier, context);
}

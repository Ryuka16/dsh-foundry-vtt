export const shapeOf = (v) => v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v;
export function readPath(root, path) {
    const parts = path.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
    let value = root;
    for (let i = 0; i < parts.length; i++) {
        if (value === null || typeof value !== 'object' || !Object.hasOwn(value, parts[i])) {
            return { exists: false, parentExists: i === parts.length - 1 && value !== null && typeof value === 'object', type: 'missing', value: null };
        }
        value = value[parts[i]];
    }
    return { exists: true, parentExists: true, type: shapeOf(value), value: value === undefined ? null : value };
}
export function compareExpected(doc, expected, mode = 'strict', absent = []) {
    const matched = Object.create(null);
    const checks = [];
    const differences = [];
    const additionalFields = [];
    const normalizations = [];
    const walk = (path, want, got) => {
        if (want === got)
            return;
        const unsupported = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.prototype.toString.call(v) !== '[object Object]';
        if (unsupported(want) || unsupported(got)) {
            differences.push({ path, reason: 'unsupportedNonJsonValue', wantShape: Object.prototype.toString.call(want), gotShape: Object.prototype.toString.call(got) });
            return;
        }
        if (mode === 'legacy' && ((want === null && got === '') || (want === '' && got === null) ||
            ((typeof want === 'number' && typeof got === 'string') || (typeof want === 'string' && typeof got === 'number')) && String(want) === String(got))) {
            normalizations.push({ path, want, got, rule: 'explicit-legacy-coercion', schemaVerified: false });
            return;
        }
        if (want !== null && got !== null && typeof want === 'object' && typeof got === 'object' && Array.isArray(want) === Array.isArray(got)) {
            const w = want, g = got;
            if (Array.isArray(want) && want.length !== got.length)
                differences.push({ path: path + '.length', want: want.length, got: got.length, reason: 'arrayLength' });
            for (const key of Object.keys(w)) {
                const next = path ? path + '.' + key : key;
                if (!Object.hasOwn(g, key))
                    differences.push({ path: next, want: w[key], got: null, exists: false, wantShape: shapeOf(w[key]), gotShape: 'missing', reason: 'missingExpectedPath' });
                else
                    walk(next, w[key], g[key]);
            }
            for (const key of Object.keys(g).filter(k => !Object.hasOwn(w, k))) {
                const extra = { path: path ? path + '.' + key : key, got: g[key], reason: 'additionalField', schemaDefault: 'unverified' };
                additionalFields.push(extra);
                if (mode !== 'requested-fields' || Array.isArray(want))
                    differences.push(extra);
            }
            return;
        }
        differences.push({ path, want, got, exists: true, wantShape: shapeOf(want), gotShape: shapeOf(got), reason: 'unexpectedDifference' });
    };
    for (const [path, want] of Object.entries(expected)) {
        const actual = readPath(doc, path), before = differences.length, normBefore = normalizations.length, extraBefore = additionalFields.length;
        if (!actual.exists)
            differences.push({ path, want, got: null, ...actual, wantShape: shapeOf(want), gotShape: 'missing', reason: 'missingExpectedPath' });
        else
            walk(path, want, actual.type === 'undefined' ? undefined : actual.value);
        const status = differences.length > before ? 'unexpectedDifference' : normalizations.length > normBefore ? 'normalizedMatch' : additionalFields.length > extraBefore ? 'requestedFieldsMatch' : 'exactMatch';
        checks.push({ path, want, got: actual.value, exists: actual.exists, parentExists: actual.parentExists, gotShape: actual.type, status });
        if (differences.length === before)
            matched[path] = actual.value;
    }
    for (const path of absent) {
        const actual = readPath(doc, path);
        checks.push({ path, expectedAbsent: true, ...actual, status: actual.exists ? 'unexpectedDifference' : 'exactMatch' });
        if (actual.exists)
            differences.push({ path, got: actual.value, reason: 'expectedAbsent' });
    }
    return { mode, total: checks.length, matchedCount: checks.filter(x => x.status !== 'unexpectedDifference').length,
        allMatched: differences.length === 0, exactMatch: differences.length === 0 && normalizations.length === 0 && additionalFields.length === 0,
        matched, mismatched: differences, checks, normalizations, additionalFields,
        hint: '结果仅说明此次读取与期望的关系；新增字段未自动认定为 schema 默认值，未见字段不等于该版本不支持。' };
}
/** Foundry partial updates: nested objects are patches; arrays replace as a whole. */
export function patchExpectations(data, prefix = '', expected = {}, absent = []) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        if (prefix)
            expected[prefix] = data;
        return { expected, absent };
    }
    for (const [key, value] of Object.entries(data)) {
        const path = prefix ? prefix + '.' + key : key;
        const parts = path.split('.'), last = parts.at(-1);
        if (last.startsWith('-='))
            absent.push([...parts.slice(0, -1), last.slice(2)].join('.'));
        else if (value && typeof value === 'object' && !Array.isArray(value))
            patchExpectations(value, path, expected, absent);
        else
            expected[path] = value;
    }
    return { expected, absent };
}
//# sourceMappingURL=comparison.js.map
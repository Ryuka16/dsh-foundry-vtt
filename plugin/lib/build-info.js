import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
export function buildInfo() {
    const packageUrl = new URL('../package.json', import.meta.url);
    const pkg = JSON.parse(readFileSync(packageUrl, 'utf8'));
    const sourcePresent = existsSync(new URL('../src', import.meta.url));
    try {
        const manifest = JSON.parse(readFileSync(new URL('./build-info.json', import.meta.url), 'utf8'));
        const mismatches = [];
        for (const [relative, expected] of Object.entries(manifest.files)) {
            if (relative.startsWith('src/') && !sourcePresent)
                continue;
            const url = new URL('../' + relative, import.meta.url);
            if (!existsSync(url) || createHash('sha256').update(readFileSync(url)).digest('hex') !== expected)
                mismatches.push(relative);
        }
        if (pkg.version !== manifest.version)
            mismatches.push('package.version');
        return { version: pkg.version, loadedLib: fileURLToPath(new URL('./index.js', import.meta.url)), builtAt: manifest.builtAt, sourceDigest: manifest.sourceDigest, sourcePresent, integrity: mismatches.length ? 'mismatch' : 'verified', mismatches };
    }
    catch (error) {
        return { version: pkg.version, loadedLib: fileURLToPath(new URL('./index.js', import.meta.url)), sourcePresent, integrity: 'unavailable', message: error instanceof Error ? error.message : String(error) };
    }
}
//# sourceMappingURL=build-info.js.map
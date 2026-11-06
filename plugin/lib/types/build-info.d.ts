export declare function buildInfo(): {
    version: string;
    loadedLib: string;
    builtAt: string;
    sourceDigest: string;
    sourcePresent: boolean;
    integrity: string;
    mismatches: string[];
    message?: undefined;
} | {
    version: string;
    loadedLib: string;
    sourcePresent: boolean;
    integrity: string;
    message: string;
    builtAt?: undefined;
    sourceDigest?: undefined;
    mismatches?: undefined;
};

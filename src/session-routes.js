export const MAX_EXIT_ATTEMPTS = 4;

// Zepto answers these per exit IP, so the storefront and user agent cannot recover them.
export const isWallError = (code) => code === 'LOGIN_REQUIRED' || code === 'BLOCKED';

// A walled IP can render the login or challenge page without firing a search XHR.
export const isWallText = (text) =>
    /please login to continue|verify you are human|captcha|access denied|forbidden|http error 429|request blocked/i.test(
        text || '',
    );

// A warm-up XHR can answer LOGIN_REQUIRED while the real search XHR is still arriving.
// Other error codes are unrelated and must not cut the capture wait short.
export const isWarmupLoginError = (captures) =>
    (captures || []).some((entry) => entry?.payload?.error_code === 'LOGIN_REQUIRED');

// Retry-After is in seconds when numeric. Cap it so one slow server cannot stall the page loop.
export const parseRetryAfter = (value, maxMs) => {
    const seconds = Number(value);
    if (!Number.isFinite(seconds) || seconds <= 0) return 0;
    return Math.min(Math.floor(seconds * 1000), maxMs);
};

const residentialRoutes = (count) =>
    Array.from({ length: count }, (_, index) => ({ kind: 'residential', attempt: index + 1 }));

// Zepto answers 299 LOGIN_REQUIRED per exit IP, so a walled session is retried on a different
// IP. An Apify Proxy pool can hand out a new IP per newUrl(); fixed proxy URLs cannot, and a
// caller's single URL is never silently replaced.
export const buildSessionRoutes = ({ hasProxy = false, rotatableProxy = false, skipDirect = false }) => {
    if (hasProxy) {
        const count = rotatableProxy ? MAX_EXIT_ATTEMPTS : 1;
        return Array.from({ length: count }, (_, index) => ({ kind: 'proxy', attempt: index + 1 }));
    }
    if (skipDirect) return residentialRoutes(MAX_EXIT_ATTEMPTS - 1);
    return [{ kind: 'direct' }, ...residentialRoutes(MAX_EXIT_ATTEMPTS - 1)];
};

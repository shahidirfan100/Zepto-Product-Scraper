export const MAX_EXIT_ATTEMPTS = 3;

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

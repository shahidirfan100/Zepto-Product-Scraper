export function parsePageNumber(value) {
    if (typeof value === 'string' && /^\d+$/.test(value.trim())) value = Number(value);
    return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

export function nextPageNumber(value, currentPage) {
    const next = parsePageNumber(value);
    return next !== undefined && next > currentPage ? next : currentPage + 1;
}

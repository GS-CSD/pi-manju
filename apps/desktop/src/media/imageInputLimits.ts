/** Agent attachment transport includes the data-URL prefix in its character cap. */
export const AGENT_IMAGE_DATA_URL_MAX_CHARS = 420_000;
export const PNG_DATA_URL_PREFIX = 'data:image/png;base64,';
// Base64 rounds up to groups of four. 314982 bytes -> 419998 total chars;
// the next byte -> 420002 chars, over the unchanged host transport limit.
export const AGENT_PNG_MAX_BYTES = Math.floor((AGENT_IMAGE_DATA_URL_MAX_CHARS - PNG_DATA_URL_PREFIX.length) / 4) * 3;

/** Official model families only; opaque Endpoint IDs keep conservative defaults. */
export function seedreamOptions(modelId = '') {
  const id = modelId.toLowerCase().replace(/[_.]/g, '-');
  const modern = /seedream-5-5|seedream-5-0-(?:pro|flash)/.test(id);
  const lite = /seedream-5-0-lite/.test(id), v45 = /seedream-4-5/.test(id), v40 = /seedream-4-0/.test(id);
  return { modern, referenceLimit: lite || v45 || v40 ? 14 : 10,
    sizes: modern ? ['1K','1.5K','2K'] : lite ? ['2K','3K','4K'] : v45 ? ['2K','4K'] : v40 ? ['1K','2K','4K'] : ['1K','1.5K','2K','3K','4K'],
    minimumArea: lite || v45 ? 3686400 : 921600, maximumArea: modern ? 4624220 : 16777216 };
}

// Optional summary fields are consumed here until the host contract is integrated.
// Keep this renderer adapter structural: older bridges need not send these fields.
export type CatalogPresentation = {
  catalogSource?: 'preset' | 'manual' | 'remote';
  catalogRefresh?: {
    state: 'success' | 'empty' | 'error';
    attemptedAt: string;
    lastSuccessAt?: string;
  };
};

export function canPresentCatalog(summary?: CatalogPresentation): boolean {
  const refresh = summary?.catalogRefresh;
  // An unsuccessful attempt with no successful account-scoped snapshot must not
  // resurrect cached model approvals from a previous credential or endpoint.
  return !refresh || refresh.state === 'success' || Boolean(refresh.lastSuccessAt);
}

export function catalogRefreshMessage(summary: CatalogPresentation, hasModels: boolean): string | undefined {
  const refresh = summary.catalogRefresh;
  if (!refresh || refresh.state === 'success') return undefined;
  const attempt = refresh.state === 'empty' ? '本次接口未返回可用模型。' : '本次模型刷新失败。';
  return attempt + (hasModels && refresh.lastSuccessAt
    ? '下方保留此账号上次成功读取的目录，不是本次返回结果；账号权限与模型能力仍需确认。'
    : '当前没有此账号可用的成功目录，请检查连接与账号权限后重新读取。');
}

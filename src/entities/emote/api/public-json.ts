export async function fetchPublicJson(
  url: string,
  { cache = 'default' }: { cache?: RequestCache } = {},
): Promise<unknown> {
  const response = await fetch(url, {
    cache,
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.json();
}

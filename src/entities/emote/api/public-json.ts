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
  // Only HTTP 404 yields undefined. A JSON null must go through provider validation.
  if (response.status === 404) {
    return;
  }
  if (!response.ok) {
    throw new Error('HTTP ' + response.status);
  }
  return response.json();
}

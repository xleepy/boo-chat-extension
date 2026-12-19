export function previewPathKind(pathname: string): 'image' | 'extensionless' | 'other-file' {
  if (/\.(?:apng|bmp|gif|jfif|jpe?g|png|webp)$/i.test(pathname)) {
    return 'image';
  }
  if (/\.[^/]+\/*$/.test(pathname)) {
    return 'other-file';
  }
  return 'extensionless';
}

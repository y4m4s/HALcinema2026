import { useState } from 'react'

type PosterProps = {
  url: string
  title: string
  size: 'sm' | 'md'
}

// ポスター未登録のときは、Figmaのダミーと同じグラデーションの枠を出す。
export function Poster({ url, title, size }: PosterProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  if (!url || failedUrl === url) return <span className={`admin-poster admin-poster--${size} admin-poster--empty`} aria-hidden="true" />
  return <img className={`admin-poster admin-poster--${size}`} src={url} alt={`${title}のポスター`} loading="lazy" onError={() => setFailedUrl(url)} />
}

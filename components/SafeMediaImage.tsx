'use client'

import Image, { type ImageProps } from 'next/image'
import { getAllowedMediaImageUrl, getLegacyImageDisplayUrl, isTmdbPreviewImage } from '../lib/media-image-policy'

type MetadataUsage = 'legacy' | 'provider-preview'
export function SafeMediaImage({ metadataUsage = 'legacy', ...props }: Omit<ImageProps, 'src'> & { src: string; metadataUsage?: MetadataUsage }) {
  const src = metadataUsage === 'provider-preview' ? getAllowedMediaImageUrl(props.src) : getLegacyImageDisplayUrl(props.src)
  return src ? <Image {...props} alt={props.alt} src={src} unoptimized={src.startsWith('/api/private-cover?') || isTmdbPreviewImage(src) || props.unoptimized} referrerPolicy={isTmdbPreviewImage(src) ? 'no-referrer' : props.referrerPolicy} overrideSrc={undefined} /> : null
}

export function SafeMediaImg({ metadataUsage = 'legacy', ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { alt: string; metadataUsage?: MetadataUsage }) {
  const src = typeof props.src === 'string' ? metadataUsage === 'provider-preview' ? getAllowedMediaImageUrl(props.src) : getLegacyImageDisplayUrl(props.src) : null
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img {...props} alt={props.alt} src={src} referrerPolicy={isTmdbPreviewImage(src) ? 'no-referrer' : props.referrerPolicy} srcSet={undefined} /> : null
}

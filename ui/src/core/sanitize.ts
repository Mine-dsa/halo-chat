import DOMPurify from 'dompurify'

const ALLOWED_TAGS = [
  'p',
  'br',
  'div',
  'span',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'del',
  'mark',
  'code',
  'pre',
  'blockquote',
  'ul',
  'ol',
  'li',
  'a',
  'img',
  'h1',
  'h2',
  'h3',
  'h4',
  'hr',
  'figure',
  'figcaption',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
]

const ALLOWED_ATTR = ['href', 'src', 'alt', 'title', 'target', 'rel', 'colspan', 'rowspan', 'width', 'height']

const SAFE_IMAGE_DATA = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,[a-z0-9+/=\s]+$/i

function parsedUrl(value: string, base?: string): URL | null {
  const trimmed = value.trim()
  if (!trimmed || hasControlCharacters(trimmed)) return null
  try {
    return base ? new URL(trimmed, base) : new URL(trimmed)
  } catch {
    return null
  }
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

export function isSafeLinkUrl(value: string): boolean {
  const url = parsedUrl(value, window.location.origin)
  if (!url) return false
  if (url.protocol === 'http:' || url.protocol === 'https:') {
    return !url.username && !url.password
  }
  if (url.protocol === 'mailto:') return true
  if (url.protocol === 'tel:') return true
  return false
}

export function isSafeImageUrl(value: string): boolean {
  const trimmed = value.trim()
  if (SAFE_IMAGE_DATA.test(trimmed)) return true
  const url = parsedUrl(trimmed, window.location.origin)
  if (!url) return false
  return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password
}

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (!(node instanceof Element)) return
  if (node.tagName === 'A') {
    const href = node.getAttribute('href')
    if (href && !isSafeLinkUrl(href)) node.removeAttribute('href')
    node.setAttribute('target', '_blank')
    node.setAttribute('rel', 'noopener noreferrer nofollow ugc')
  } else {
    node.removeAttribute('target')
    node.removeAttribute('rel')
    node.removeAttribute('href')
  }
  if (node.tagName === 'IMG') {
    const src = node.getAttribute('src')
    if (!src || !isSafeImageUrl(src)) node.removeAttribute('src')
    node.setAttribute('loading', 'lazy')
    node.setAttribute('decoding', 'async')
    node.setAttribute('referrerpolicy', 'no-referrer')
  } else {
    node.removeAttribute('src')
  }
})

/**
 * Rich text is only mirrored from Halo comments. DOMPurify handles mutation-XSS
 * edge cases; the hook enforces protocol-safe links and raster-only images.
 */
export function sanitizeHtml(html: string): string {
  if (!html) return ''
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    ALLOW_UNKNOWN_PROTOCOLS: false,
    FORCE_BODY: true,
    RETURN_TRUSTED_TYPE: false,
    KEEP_CONTENT: true,
  }) as string
}

import { describe, expect, it } from 'vitest'
import { isSafeImageUrl, isSafeLinkUrl, sanitizeHtml } from '../core/sanitize'

describe('rich text sanitizer', () => {
  it('removes scripts, event handlers and dangerous links while keeping formatting', () => {
    const output = sanitizeHtml(
      '<p onclick="alert(1)">Hello <strong>world</strong><script>alert(2)</script></p>' +
        '<a href="javascript:alert(3)" target="_self">bad</a>' +
        '<img src="https://example.com/a.png" onerror="alert(4)">',
    )
    expect(output).toContain('<strong>world</strong>')
    expect(output).not.toMatch(/script|onclick|onerror|javascript:/i)
    expect(output).toContain('bad')
  })

  it('hardens remaining anchors and images', () => {
    const output = sanitizeHtml(
      '<a href="https://example.com/doc">doc</a><img src="/upload/a.jpg" alt="a">',
    )
    expect(output).toContain('target="_blank"')
    expect(output).toContain('rel="noopener noreferrer nofollow ugc"')
    expect(output).toContain('referrerpolicy="no-referrer"')
    expect(output).toContain('loading="lazy"')
  })

  it('drops active embedded content and obfuscated protocols', () => {
    const output = sanitizeHtml(
      '<svg onload="alert(1)"></svg><iframe src="https://evil.example"></iframe>' +
        '<form action="https://evil.example"><input name="x"></form>' +
        '<a href="java&#x09;script:alert(1)">tab</a>' +
        '<img src="data:image/svg+xml;base64,PHN2Zz4=">',
    )
    expect(output).not.toMatch(/<svg|<iframe|<form|<input|onload|data:image\/svg/i)
    expect(output).not.toContain('href="java')
  })

  it('allows raster data images and blocks unsafe URL schemes', () => {
    const output = sanitizeHtml('<img src="data:image/png;base64,iVBORw0KGgo=">')
    expect(output).toContain('data:image/png;base64')
    expect(isSafeImageUrl('javascript:alert(1)')).toBe(false)
    expect(isSafeImageUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false)
    expect(isSafeImageUrl('https://user:pass@example.com/a.png')).toBe(false)
    expect(isSafeLinkUrl('file:///etc/passwd')).toBe(false)
    expect(isSafeLinkUrl('mailto:test@example.com')).toBe(true)
    expect(isSafeLinkUrl('https://example.com')).toBe(true)
  })
})

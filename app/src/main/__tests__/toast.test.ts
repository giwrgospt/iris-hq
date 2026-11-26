import {describe, expect, it} from 'vitest'
import {escapeHtml, computeToastPosition, buildToastHtml} from '../toast'

describe('toast', () => {
  describe('escapeHtml', () => {
    it('escapes HTML entities', () => {
      expect(escapeHtml('<script>alert("xss")</script>')).toBe('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;')
      expect(escapeHtml("O'Reilly & Sons")).toBe('O&#039;Reilly &amp; Sons')
      expect(escapeHtml('plain text')).toBe('plain text')
    })

    it('handles Greek text', () => {
      expect(escapeHtml('Το Pi τελείωσε')).toBe('Το Pi τελείωσε')
      expect(escapeHtml('Χρειάζεται την έγκρισή σου')).toBe('Χρειάζεται την έγκρισή σου')
    })
  })

  describe('computeToastPosition', () => {
    it('is exported for testing', () => {
      expect(typeof computeToastPosition).toBe('function')
    })
  })

  describe('buildToastHtml', () => {
    it('builds HTML with title only', () => {
      const html = buildToastHtml('✓ Το Pi τελείωσε')
      expect(html).toContain('<!DOCTYPE html>')
      expect(html).toContain('✓ Το Pi τελείωσε')
      expect(html).toContain('<div class="pi-done-badge">✓</div>')
      // Should not have actual project/reply content
      expect(html).not.toContain('<span class="pi-done-project">')
      expect(html).not.toContain('<p class="pi-done-reply">')
    })

    it('builds HTML with title and project', () => {
      const html = buildToastHtml('✓ Το Pi τελείωσε', 'iris-hq')
      expect(html).toContain('✓ Το Pi τελείωσε')
      expect(html).toContain('<span class="pi-done-project">iris-hq</span>')
      // Should not have actual reply content
      expect(html).not.toContain('<p class="pi-done-reply">')
    })

    it('builds HTML with title, project, and line', () => {
      const html = buildToastHtml('✓ Το Pi τελείωσε', 'iris-hq', 'Task completed successfully')
      expect(html).toContain('✓ Το Pi τελείωσε')
      expect(html).toContain('<span class="pi-done-project">iris-hq</span>')
      expect(html).toContain('<p class="pi-done-reply">Task completed successfully</p>')
    })

    it('shows bell badge for notification title', () => {
      const html = buildToastHtml('🔔 Χρειάζεται την έγκρισή σου')
      expect(html).toContain('<div class="pi-done-badge">🔔</div>')
    })

    it('escapes HTML in content', () => {
      const html = buildToastHtml('<script>xss</script>', '<img onerror=alert(1)>', '<b>bold</b>')
      expect(html).not.toContain('<script>')
      expect(html).not.toContain('<img')
      expect(html).toContain('&lt;script&gt;')
      expect(html).toContain('&lt;img')
      expect(html).toContain('&lt;b&gt;')
    })

    it('contains required styles', () => {
      const html = buildToastHtml('Test')
      expect(html).toContain('.pi-done')
      expect(html).toContain('background: #1a1428')
      expect(html).toContain('border-left: 3px solid #6edab3')
      expect(html).toContain('@keyframes pi-slide-in')
      expect(html).toContain('onclick="document.title=\'iris-toast-click\'"')
    })
  })
})

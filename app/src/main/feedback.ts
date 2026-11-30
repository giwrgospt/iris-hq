import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { readJson, writeJson } from '../../../hooks/state-lib.mjs'
import type { FeedbackItem, FeedbackFile, FeedbackDecision, FeedbackDecideResult } from '../contracts'

export function feedbackPath(projectDir: string): string {
  return join(projectDir, 'feedback.json')
}

export async function readFeedback(projectDir: string): Promise<FeedbackItem[]> {
  try {
    const file = await readJson<unknown>(feedbackPath(projectDir), null)
    
    // Missing file → []
    if (!file) return []
    
    // Validate structure
    if (!file || typeof file !== 'object' || Array.isArray(file)) {
      console.warn('[feedback] Invalid feedback file structure in', projectDir)
      return []
    }
    
    const data = file as Record<string, unknown>
    
    // Wrong version → []
    if (data.version !== 1) {
      console.warn('[feedback] Unsupported feedback file version in', projectDir, ':', data.version)
      return []
    }
    
    // No items or not an array → []
    if (!Array.isArray(data.items)) {
      console.warn('[feedback] Invalid or missing items array in', projectDir)
      return []
    }
    
    // Sort: status new/triaged first, then createdAt desc
    const items = data.items as FeedbackItem[]
    return items.sort((a, b) => {
      const statusOrder = { new: 0, triaged: 0, approved: 1, rejected: 1 }
      const aOrder = statusOrder[a.status] ?? 1
      const bOrder = statusOrder[b.status] ?? 1
      if (aOrder !== bOrder) return aOrder - bOrder
      return Date.parse(b.createdAt) - Date.parse(a.createdAt)
    })
  } catch (error) {
    // Log but never throw to renderer
    console.warn('[feedback] Error reading feedback in', projectDir, ':', error)
    return []
  }
}

export function isFeedbackDecision(x: unknown): x is FeedbackDecision {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return false
  
  const d = x as Record<string, unknown>
  
  // id: non-empty string ≤200 chars
  if (typeof d.id !== 'string' || d.id.length === 0 || d.id.length > 200) return false
  
  // decision: in enum
  if (d.decision !== 'approve' && d.decision !== 'reject') return false
  
  // target: optional, in enum if present
  if (d.target !== undefined && d.target !== 'plan' && d.target !== 'issue') return false
  
  return true
}

function safeId(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/g, '_')
}

function titleFromText(text: string, max: number = 80): string {
  // First line, truncated to max chars
  const firstLine = text.split(/\r?\n/)[0]?.trim() || 'Feedback'
  if (firstLine.length <= max) return firstLine
  return firstLine.slice(0, max - 1).trim() + '…'
}

function quoteText(text: string): string {
  // Quote each line with '> ' prefix
  return text.split(/\r?\n/).map(line => `> ${line}`).join('\n')
}

function formatVerdictsForDraft(item: FeedbackItem): string {
  if (!item.verdicts || item.verdicts.length === 0) return ''
  
  const lines = ['', '## Team verdicts', '']
  for (const v of item.verdicts) {
    lines.push(`**${v.agent}** (${v.verdict}): ${v.note}`)
    if (v.evidence) {
      lines.push(`  Evidence: ${v.evidence}`)
    }
  }
  
  if (item.recommendation) {
    lines.push('')
    lines.push(`**Recommendation**: ${item.recommendation}`)
    if (item.recommendationNote) {
      lines.push(`  ${item.recommendationNote}`)
    }
  }
  
  return lines.join('\n')
}

function createIssueDraft(item: FeedbackItem): string {
  const title = titleFromText(item.text)
  
  const lines = [
    `# ${title}`,
    '',
    `**Source**: [${item.source}](${item.url})`,
    `**Author**: ${item.author}`,
    `**Type**: ${item.kind}`,
    '',
    '## Original feedback',
    '',
    quoteText(item.text),
    formatVerdictsForDraft(item),
    '',
    '---',
    `_Draft generated from feedback item ${item.id}_`
  ]
  
  return lines.join('\n')
}

function createPlanDraft(item: FeedbackItem): string {
  const title = titleFromText(item.text)
  
  const lines = [
    `# Plan draft: ${title}`,
    '',
    '## Suggested title',
    '',
    title,
    '',
    '## Suggested scope',
    '',
    '_TODO: Define scope based on feedback below_',
    '',
    '## Suggested risks',
    '',
    '- _TODO: Identify risks_',
    '',
    '## Original feedback',
    '',
    `**Source**: [${item.source}](${item.url})`,
    `**Author**: ${item.author}`,
    `**Type**: ${item.kind}`,
    '',
    quoteText(item.text),
    formatVerdictsForDraft(item),
    '',
    '---',
    `_This is a plan DRAFT, not a plan.json. Use this to create a formal plan._`,
    `_Draft generated from feedback item ${item.id}_`
  ]
  
  return lines.join('\n')
}

export async function decideFeedback(
  projectDir: string,
  decision: FeedbackDecision,
  now: Date = new Date()
): Promise<FeedbackDecideResult> {
  // Validate decision
  if (!isFeedbackDecision(decision)) {
    return { ok: false, error: 'Invalid decision format' }
  }
  
  try {
    const file = feedbackPath(projectDir)
    const data = await readJson<FeedbackFile>(file, { version: 1, items: [] })
    
    // Validate file structure
    if (!data || data.version !== 1 || !Array.isArray(data.items)) {
      return { ok: false, error: 'Invalid feedback file' }
    }
    
    // Find item
    const item = data.items.find(i => i.id === decision.id)
    if (!item) {
      return { ok: false, error: `Unknown feedback id: ${decision.id}` }
    }
    
    // Check if already decided
    if (item.status === 'approved' || item.status === 'rejected') {
      return { ok: false, error: 'already decided' }
    }
    
    const decidedAt = now.toISOString()
    
    if (decision.decision === 'reject') {
      // Reject: just update status
      item.status = 'rejected'
      item.decidedAt = decidedAt
      
      // Write atomically
      await writeJson(file, data)
      
      return { ok: true, item }
    }
    
    // Approve: update status AND create draft file
    item.status = 'approved'
    item.decidedAt = decidedAt
    
    // Determine target
    const target = decision.target || (item.kind === 'bug' ? 'issue' : 'plan')
    
    // Create draft directory
    const draftsDir = join(projectDir, 'feedback-drafts')
    await mkdir(draftsDir, { recursive: true })
    
    // Create draft file
    const draftName = `${safeId(item.id)}.md`
    const draftPath = join(draftsDir, draftName)
    
    const draftContent = target === 'issue' 
      ? createIssueDraft(item) 
      : createPlanDraft(item)
    
    await writeJson(file, data)
    
    // Write draft as plain text, not JSON
    const { writeFile } = await import('node:fs/promises')
    await writeFile(draftPath, draftContent, 'utf8')
    
    // Store relative draft path in item
    item.draftPath = `feedback-drafts/${draftName}`
    
    // Write again with draftPath
    await writeJson(file, data)
    
    return { ok: true, item, draftPath: item.draftPath }
  } catch (error) {
    console.error('[feedback] Error deciding feedback:', error)
    return { ok: false, error: String(error) }
  }
}

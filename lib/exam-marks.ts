/**
 * Pure helpers for exam question ordering, preview marks resolution,
 * total score computation, and batched persistence payloads.
 */

export function sanitizeExamQuestionMarks(
  value: number | string | null | undefined,
  fallback = 1
): number {
  const num = Number(value)
  if (!Number.isFinite(num) || num <= 0) {
    return fallback
  }
  return Math.max(0.5, Math.round(num * 100) / 100)
}

export function resolveOrderedExamQuestions<T extends { id: string }>(
  questionIds: string[],
  questionBank: T[]
): T[] {
  if (!Array.isArray(questionIds) || questionIds.length === 0) return []
  const byId = new Map<string, T>()
  for (const q of questionBank) {
    byId.set(q.id, q)
  }

  const ordered: T[] = []
  const seen = new Set<string>()
  for (const id of questionIds) {
    if (seen.has(id)) continue
    const found = byId.get(id)
    if (found) {
      ordered.push(found)
      seen.add(id)
    }
  }
  return ordered
}

export function getEffectiveQuestionMarks(
  questionId: string,
  bankMarks: number,
  examQuestionMarks?: Record<string, number>,
  draftMarks?: Record<string, number>
): number {
  if (draftMarks && draftMarks[questionId] !== undefined) {
    return sanitizeExamQuestionMarks(draftMarks[questionId], bankMarks)
  }
  if (examQuestionMarks && examQuestionMarks[questionId] !== undefined) {
    return sanitizeExamQuestionMarks(examQuestionMarks[questionId], bankMarks)
  }
  return sanitizeExamQuestionMarks(bankMarks, 1)
}

export function computeTotalExamMarks<T extends { id: string; marks: number }>(
  orderedQuestions: T[],
  examQuestionMarks?: Record<string, number>,
  draftMarks?: Record<string, number>
): number {
  const sum = orderedQuestions.reduce(
    (acc, q) =>
      acc +
      getEffectiveQuestionMarks(q.id, q.marks, examQuestionMarks, draftMarks),
    0
  )
  return Math.round(sum * 100) / 100
}

export function groupMarkUpdatesByValue(
  updates: Array<{ question_id: string; marks: number }>
): Array<{ marks: number; questionIds: string[] }> {
  const grouped = new Map<number, string[]>()
  for (const item of updates) {
    if (!item.question_id) continue
    const cleanMarks = sanitizeExamQuestionMarks(item.marks, 1)
    const list = grouped.get(cleanMarks) || []
    list.push(item.question_id)
    grouped.set(cleanMarks, list)
  }

  return Array.from(grouped.entries()).map(([marks, questionIds]) => ({
    marks,
    questionIds,
  }))
}

/**
 * Test Suite: AI Auto-Grader & Question Correctness Verification
 * Tests Smart Batching, MCQ Native Grading, Blank Answer 0-Token Handling,
 * Local Fallback Heuristics, and Teacher Exam Report Generation.
 */

import {
  chunkArray,
  gradeExamSubmissionsBatch,
  generateTeacherExamReport,
} from '../lib/ai-grader.js'
import {
  normalizeRawPowers,
  cleanGeminiArtifacts,
  hasBareProseOutsideText,
  containsProseWords,
} from '../components/ui/math-renderer.js'
import { parseJsonQuestions } from '../lib/question-parser.js'
import {
  formatQuestionLabel,
  getOptionLetters,
  formatMarksBadge,
  normalizeExamLanguage,
  toArabicIndicDigits,
} from '../lib/exam-language.js'
import {
  sanitizeExamQuestionMarks,
  resolveOrderedExamQuestions,
  getEffectiveQuestionMarks,
  computeTotalExamMarks,
  groupMarkUpdatesByValue,
} from '../lib/exam-marks.js'
import fs from 'node:fs'

let totalTests = 0
let passedTests = 0

function assert(condition, testName) {
  totalTests++
  if (condition) {
    console.log(`  ✓ PASS: ${testName}`)
    passedTests++
  } else {
    console.error(`  ✗ FAIL: ${testName}`)
    throw new Error(`Assertion failed: ${testName}`)
  }
}

async function runTests() {
  console.log('====================================================')
  console.log('   RUNNING AI AUTO-GRADER & PROMPT VERIFICATION TESTS')
  console.log('====================================================\n')

  // ----------------------------------------------------------------
  // Test Suite 1: Chunk Array / Batching Logic
  // ----------------------------------------------------------------
  console.log('Test Suite 1: Smart Batching (chunkArray)')
  {
    const empty = chunkArray([], 10)
    assert(empty.length === 0, 'Empty array yields 0 chunks')

    const small = chunkArray([1, 2, 3], 10)
    assert(small.length === 1 && small[0].length === 3, '3 items yield 1 chunk of 3')

    const exact = chunkArray(Array.from({ length: 20 }, (_, i) => i), 10)
    assert(exact.length === 2 && exact[0].length === 10 && exact[1].length === 10, '20 items yield 2 chunks of 10')

    const uneven = chunkArray(Array.from({ length: 25 }, (_, i) => i), 10)
    assert(uneven.length === 3 && uneven[2].length === 5, '25 items yield 3 chunks (10, 10, 5)')
  }
  console.log('')

  // ----------------------------------------------------------------
  // Test Suite 2: Question Model & Correctness Validation
  // ----------------------------------------------------------------
  console.log('Test Suite 2: Question JSON Correctness Verification Rules')
  {
    const sampleValidQuestions = [
      {
        type: 'mcq',
        body: 'أيٌّ من التعبيرات الآتية يمثل مفكوك المقدار $(X - 2)^2$؟',
        options: [
          '$X^2 - 4X + 4$',
          '$X^2 - 4$',
          '$X^2 + 4X + 4$',
          '$X^2 - 2X + 4$',
        ],
        correct: [0], // 0-based index pointing to options[0]
        marks: 2,
      },
      {
        type: 'true_false',
        body: 'مجموع قياسات زوايا المثلث يساوي $180^\\circ$',
        options: ['صواب', 'خطأ'],
        correct: [0], // 0-based: [0] = صواب
        marks: 1,
      },
      {
        type: 'essay',
        body: 'أوجد مجموعة حل المعادلة $\\sqrt{X + 5} = X - 1$',
        options: [],
        correct: [],
        model_answer: 'خطوات الحل: بتربيع الطرفين... إذن الحل {4}',
        marks: 4,
      },
    ]

    for (const q of sampleValidQuestions) {
      if (q.type === 'mcq') {
        assert(q.options.length >= 2, `MCQ "${q.body.slice(0, 20)}..." has at least 2 options`)
        assert(
          Array.isArray(q.correct) && q.correct.every((idx) => idx >= 0 && idx < q.options.length),
          `MCQ correct indices are valid zero-based indices (0 <= idx < ${q.options.length})`
        )
      } else if (q.type === 'true_false') {
        assert(q.options.length === 2, 'True/False has exactly 2 options (صواب/خطأ)')
        assert(
          q.correct[0] === 0 || q.correct[0] === 1,
          'True/False correct index is strictly 0 (صواب) or 1 (خطأ)'
        )
      } else if (q.type === 'essay') {
        assert(q.options.length === 0, 'Essay options array is empty')
        assert(q.correct.length === 0, 'Essay correct array is empty')
        assert(Boolean(q.model_answer && q.model_answer.length > 5), 'Essay has comprehensive model answer')
      }
    }
  }
  console.log('')

  // ----------------------------------------------------------------
  // Test Suite 3: Batch Auto-Grading (MCQ + Blank + Essay with Fallback)
  // ----------------------------------------------------------------
  console.log('Test Suite 3: Batch Auto-Grading & Heuristics')
  {
    const questions = [
      {
        id: 'q1',
        type: 'mcq',
        body: 'قيمة المقدار $\\sqrt{16}$ تساوي:',
        options: ['4', '8', '2', '16'],
        correct: [0],
        marks: 2,
      },
      {
        id: 'q2',
        type: 'mcq',
        body: 'أي المعادلتين تمثل خطاً مستقيماً؟',
        options: ['$y = x^2$', '$y = 2x + 1$'],
        correct: [1],
        marks: 2,
      },
      {
        id: 'q3',
        type: 'essay',
        body: 'حل المعادلة $2x + 6 = 10$',
        model_answer: 'خطوات الحل: 2x = 10 - 6 => 2x = 4 => x = 2',
        marks: 3,
        options: [],
        correct: [],
      },
    ]

    const submissions = [
      // Student 1: All correct
      {
        id: 'sub-1',
        student_id: 'st-1',
        student_name: 'أحمد محمود',
        answers: {
          q1: 0, // correct MCQ
          q2: [1], // correct MCQ in array format
          q3: '2x = 4 إذن x = 2 الناتج النهائي 2', // matching essay
        },
      },
      // Student 2: MCQ errors + Empty essay
      {
        id: 'sub-2',
        student_id: 'st-2',
        student_name: 'سارة خالد',
        answers: {
          q1: 2, // wrong
          q2: 0, // wrong
          q3: '', // empty essay -> should be 0 marks automatically without AI calls
        },
      },
      // Student 3: Partial essay
      {
        id: 'sub-3',
        student_id: 'st-3',
        student_name: 'محمد علي',
        answers: {
          q1: 0, // correct
          q2: 1, // correct
          q3: 'خطوات الحل 2x = 4',
        },
      },
    ]

    const gradedResults = await gradeExamSubmissionsBatch({
      examTitle: 'اختبار الجبر الشهري',
      questions,
      submissions,
      apiKey: '', // Test offline fallback mode
    })

    assert(gradedResults.length === 3, 'All 3 submissions were graded')

    // Inspect Student 1
    const s1 = gradedResults.find((r) => r.submission_id === 'sub-1')
    assert(s1 !== undefined, 'Student 1 result found')
    assert(s1.max_score === 7, 'Total max score is 7 (2+2+3)')
    assert(s1.score >= 5.5, `Student 1 got high score (${s1.score}/7)`)

    // Inspect Student 2 (Empty answer test)
    const s2 = gradedResults.find((r) => r.submission_id === 'sub-2')
    assert(s2 !== undefined, 'Student 2 result found')
    const s2Essay = s2.evaluations.find((e) => e.question_id === 'q3')
    assert(s2Essay.marks_awarded === 0, 'Blank essay awarded strictly 0 marks')
    assert(s2Essay.feedback.includes('لم يتم تقديم إجابة'), 'Blank essay has appropriate Arabic feedback')
    assert(s2.score === 0, 'Student 2 with all wrong answers has score 0')

    // Inspect Student 3
    const s3 = gradedResults.find((r) => r.submission_id === 'sub-3')
    assert(s3 !== undefined, 'Student 3 result found')
    assert(s3.score >= 4, `Student 3 scored at least 4 for two correct MCQs (${s3.score}/7)`)

    // ----------------------------------------------------------------
    // Test Suite 4: Teacher Exam Report Generation
    // ----------------------------------------------------------------
    console.log('\nTest Suite 4: Teacher Exam Pedagogical Report Generation')
    const report = await generateTeacherExamReport({
      examTitle: 'اختبار الجبر الشهري',
      questions,
      evaluatedSubmissions: gradedResults,
      apiKey: '', // offline report generator
    })

    assert(report.total_students === 3, 'Report reflects 3 total students')
    assert(report.average_score > 0, `Report calculated average score (${report.average_score})`)
    assert(report.average_percentage > 0, `Report calculated average percentage (${report.average_percentage}%)`)
    assert(report.highest_score >= report.lowest_score, 'Highest score >= Lowest score')
    assert(report.strengths.length > 0, 'Report includes student strengths')
    assert(report.recommendations_for_teacher.length > 0, 'Report includes actionable recommendations for teacher')
  }

  // ----------------------------------------------------------------
  // Test Suite 5: Mathematical Powers Normalization (x^2, Unicode Exponents, Polynomials)
  // ----------------------------------------------------------------
  console.log('\nTest Suite 5: Mathematical Powers Normalization (x^2 & Exponents)')
  {
    // 1. Raw simple powers
    assert(normalizeRawPowers('x^2') === '$x^2$', 'Normalizes bare "x^2" to "$x^2$"')
    assert(normalizeRawPowers('X^2') === '$X^2$', 'Normalizes bare "X^2" to "$X^2$"')
    assert(normalizeRawPowers('2^3') === '$2^3$', 'Normalizes bare "2^3" to "$2^3$"')
    assert(normalizeRawPowers('10^-3') === '$10^-3$', 'Normalizes bare "10^-3" to "$10^-3$"')

    // 2. Polynomial expressions (entire option)
    assert(normalizeRawPowers('X^2 - 4X + 4') === '$X^2 - 4X + 4$', 'Normalizes polynomial "X^2 - 4X + 4" to single KaTeX block')
    assert(normalizeRawPowers('x^2 - 4') === '$x^2 - 4$', 'Normalizes "x^2 - 4" to "$x^2 - 4$"')

    // 3. Unicode superscripts (e.g. x², 10⁻³, (x-2)²)
    assert(normalizeRawPowers('x²') === '$x^2$', 'Converts unicode superscript "x²" to "$x^2$"')
    assert(normalizeRawPowers('(x - 2)²') === '$(x - 2)^2$', 'Converts unicode "(x - 2)²" to "$(x - 2)^2$"')
    assert(normalizeRawPowers('10⁻³') === '$10^{-3}$', 'Converts unicode "10⁻³" to "$10^{-3}$"')

    // 4. Spaces around carat
    assert(normalizeRawPowers('x ^ 2') === '$x^2$', 'Removes spaces around carat "x ^ 2" -> "$x^2$"')

    // 5. Mixed Arabic text with embedded powers
    const arabicQuestion = 'أيٌّ من التعبيرات الآتية يمثل مفكوك المقدار (X - 2)^2؟'
    const normalizedArabic = normalizeRawPowers(arabicQuestion)
    assert(normalizedArabic.includes('$(X - 2)^2$'), 'Wraps embedded power in Arabic sentence without breaking surrounding text')

    // 6. Already wrapped math blocks (should not double wrap)
    assert(normalizeRawPowers('$x^2$') === '$x^2$', 'Preserves already wrapped "$x^2$" without double wrapping')
    assert(normalizeRawPowers('$$\\frac{a}{b}$$') === '$$\\frac{a}{b}$$', 'Preserves display math blocks')

    // 7. cleanGeminiArtifacts integration
    assert(cleanGeminiArtifacts('X² - 4X + 4') === '$X^2 - 4X + 4$', 'cleanGeminiArtifacts handles raw powers and unicode')

    // 8. English sentences with powers or ordinals (e.g. 4^{th}) - must NOT wrap whole sentence in $!
    const engQuestion = 'In a geometric sequence, the sum of the 4^{th} and 6^{th} terms is 120 and the sum of the 5^{th} and 7^{th} terms = 240, then the sum of first 10 terms = .........'
    const cleanedEng = cleanGeminiArtifacts(engQuestion)
    assert(cleanedEng.startsWith('In a geometric sequence, the sum of the $4^{th}$'), 'English question text remains normal readable font with only powers wrapped')
    assert(!cleanedEng.startsWith('$In a geometric sequence'), 'English question is never wrapped as a whole in $')

    // 9. Accidentally wrapped English sentence in $...$ must be unwrapped to normal text font
    const wrappedEng = '$' + engQuestion + '$'
    const unwrappedResult = cleanGeminiArtifacts(wrappedEng)
    assert(unwrappedResult.startsWith('In a geometric sequence, the sum of the $4^{th}$'), 'Accidentally wrapped English sentence is unwrapped so font matches standard text')

    // 10. Accidentally wrapped English sentence containing \text{th} or \mathrm{th} (e.g. 4^{\text{th}}) MUST ALSO be unwrapped!
    const wrappedWithTextTh = '$In a geometric sequence, the sum of the 4^{\\text{th}} and 6^{\\text{th}} terms is 120 and the sum of the 5^{\\text{th}} and 7^{\\text{th}} terms = 240, then the sum of first 10 terms = ............$'
    const cleanedTextTh = cleanGeminiArtifacts(wrappedWithTextTh)
    assert(
      cleanedTextTh === 'In a geometric sequence, the sum of the $4^{\\text{th}}$ and $6^{\\text{th}}$ terms is 120 and the sum of the $5^{\\text{th}}$ and $7^{\\text{th}}$ terms = 240, then the sum of first 10 terms = ............',
      'Unwraps English prose containing \\text{th} and wraps only ordinal powers in $...$'
    )

    const wrappedWithMathrmTh = '\\(In a geometric sequence,\nthe sum of the 4^{\\mathrm{th}} terms\\)'
    const cleanedMathrmTh = cleanGeminiArtifacts(wrappedWithMathrmTh)
    assert(
      cleanedMathrmTh.startsWith('In a geometric sequence,\nthe sum of the $4^{\\mathrm{th}}$ terms'),
      'Unwraps multiline \\(...\\) prose containing \\mathrm{th}'
    )

    // 11. Genuine math with \text{...} or \mathrm{...} must NOT be detected as bare prose
    assert(hasBareProseOutsideText('4^{\\text{th}}') === false, 'Genuine math "4^{\\text{th}}" is kept as KaTeX math')
    assert(hasBareProseOutsideText('x = 5\\text{ cm}') === false, 'Genuine math "x = 5\\text{ cm}" is kept as KaTeX math')
    assert(hasBareProseOutsideText('In a geometric sequence, 4^{\\text{th}}') === true, 'Bare prose outside \\text{th} is detected and unwrapped')

    // 12. LaTeX commands like \left, \right, \geq, \begin{pmatrix} must NOT be flagged as English prose words
    assert(containsProseWords('\\left(\\frac{1}{a} + \\frac{1}{b}\\right) \\geq 4') === false, 'LaTeX commands (\\left, \\right, \\geq) are not mistaken for English prose')
    assert(containsProseWords('\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}') === false, 'LaTeX matrix environment is not mistaken for English prose')
    assert(cleanGeminiArtifacts('$\\left(\\frac{1}{a} + \\frac{1}{b}\\right) \\geq 4$') === '$\\left(\\frac{1}{a} + \\frac{1}{b}\\right) \\geq 4$', 'Preserves $...$ wrapping around \\left...\\right \\geq formula')

    // 13. Multiline single-$ block wrapping prose is unwrapped cleanly
    const multilineDollarProse = '$Find f(X) in its simplest form:\nf(X) = \\frac{1}{X}$'
    assert(cleanGeminiArtifacts(multilineDollarProse) === 'Find f(X) in its simplest form:\nf(X) = \\frac{1}{X}', 'Unwraps multiline single-$ prose block')
  }

  // ----------------------------------------------------------------
  // Test Suite 6: AI Prompt Template Verification (Arabic Math & JSON Safety)
  // ----------------------------------------------------------------
  console.log('\nTest Suite 6: AI Prompt Template Verification (Arabic Math & JSON Safety)')
  {
    const questionsViewContent = fs.readFileSync('components/questions/QuestionsView.tsx', 'utf8')
    assert(questionsViewContent.includes('export const AI_PROMPT_TEMPLATE'), 'AI_PROMPT_TEMPLATE is exported')

    // Extract JSON block from template
    const jsonMatch = questionsViewContent.match(/\{\s*"questions":\s*\[[\s\S]*?\]\s*\}/)
    assert(jsonMatch !== null, 'Found questions JSON block inside AI_PROMPT_TEMPLATE')

    // Verify valid JSON syntax
    let templateData
    try {
      templateData = JSON.parse(jsonMatch[0])
      assert(true, 'AI prompt JSON block parses cleanly without syntax errors')
    } catch (err) {
      assert(false, `AI prompt JSON block failed JSON.parse: ${err.message}`)
    }

    assert(Array.isArray(templateData.questions), 'Template contains "questions" array')
    assert(templateData.questions.length >= 4, `Template contains ${templateData.questions.length} questions (at least 4)`)

    // 1. Arabic Math MCQ (Geometric Series)
    const arabicMcq = templateData.questions.find((q) => q.topic === 'الجبر' && q.body.includes('متتابعة هندسية'))
    assert(arabicMcq !== undefined, 'Contains Arabic Geometric Series MCQ question')
    assert(!arabicMcq.body.startsWith('$'), 'Arabic question body does NOT start with "$" (avoids KaTeX font corruption)')
    assert(!arabicMcq.body.endsWith('$'), 'Arabic question body is NOT wrapped in "$" as a whole')
    assert(arabicMcq.body.includes('$120$'), 'Math values in Arabic question are wrapped in $ ($120$)')
    assert(arabicMcq.options.every((opt) => opt.startsWith('$') && opt.endsWith('$')), 'All numerical options in MCQ are wrapped in $')
    assert(Array.isArray(arabicMcq.correct) && arabicMcq.correct[0] === 2, 'Correct answer uses 0-based indexing ([2])')

    // 2. English Math MCQ (Languages / لغات School)
    const engMcq = templateData.questions.find((q) => q.body.includes('In a geometric sequence'))
    assert(engMcq !== undefined, 'Contains English Geometric Series MCQ for Languages schools')
    assert(!engMcq.body.startsWith('$'), 'English question body does NOT start with "$" (avoids KaTeX italicizing/jamming words)')
    assert(!engMcq.body.endsWith('$'), 'English question body is NOT wrapped in "$" as a whole')
    assert(engMcq.body.includes('$120$') && engMcq.body.includes('$4^{th}$'), 'English math symbols/powers wrapped in $ while prose stays plain text')

    // 3. Arabic Descriptive Text Options
    const textOptionsQ = templateData.questions.find((q) => q.body.includes('الدالة') && q.options.includes('فردية'))
    assert(textOptionsQ !== undefined, 'Contains question with Arabic descriptive text options')
    assert(textOptionsQ.options.every((opt) => !opt.includes('$')), 'Descriptive Arabic options (فردية/زوجية) are plain text without $')

    // 4. Arabic True / False Question
    const tfQ = templateData.questions.find((q) => q.type === 'true_false')
    assert(tfQ !== undefined, 'Contains True/False question')
    assert(tfQ.options.length === 2 && tfQ.options[0] === 'صواب' && tfQ.options[1] === 'خطأ', 'True/False options are ["صواب", "خطأ"]')
    assert(tfQ.correct[0] === 0 || tfQ.correct[0] === 1, 'True/False correct index is 0 or 1')

    // 5. Arabic Essay Question
    const essayQ = templateData.questions.find((q) => q.type === 'essay')
    assert(essayQ !== undefined, 'Contains Essay question')
    assert(essayQ.options.length === 0 && essayQ.correct.length === 0, 'Essay options and correct are empty arrays []')
    assert(typeof essayQ.model_answer === 'string' && essayQ.model_answer.length > 20, 'Essay has detailed model answer')

    // 6. Test with parseJsonQuestions (application parser)
    const parseResult = parseJsonQuestions(jsonMatch[0])
    assert(parseResult.errors.length === 0, `parseJsonQuestions parses AI prompt JSON with 0 errors (errors: ${parseResult.errors.join(', ')})`)
    assert(parseResult.questions.length === templateData.questions.length, `parseJsonQuestions successfully parsed all ${templateData.questions.length} questions`)
  }

  // ----------------------------------------------------------------
  // Test Suite 7: Exam Language Formatting (Arabic س١ vs English Q1)
  // ----------------------------------------------------------------
  console.log('\nTest Suite 7: Exam Language Formatting (Arabic س١ vs English Q1)')
  {
    assert(normalizeExamLanguage('en') === 'en', 'Normalizes "en" to "en"')
    assert(normalizeExamLanguage('ar') === 'ar', 'Normalizes "ar" to "ar"')
    assert(normalizeExamLanguage(null) === 'ar', 'Defaults null/missing language to "ar"')

    assert(toArabicIndicDigits(1) === '١', 'Converts 1 to Arabic-Indic digit ١')
    assert(toArabicIndicDigits(12) === '١٢', 'Converts 12 to Arabic-Indic digits ١٢')

    assert(formatQuestionLabel(0, 'ar') === 'س١', 'Arabic Q1 label is س١')
    assert(formatQuestionLabel(1, 'ar') === 'س٢', 'Arabic Q2 label is س٢')
    assert(formatQuestionLabel(9, 'ar') === 'س١٠', 'Arabic Q10 label is س١٠')

    assert(formatQuestionLabel(0, 'en') === 'Q1', 'English Q1 label is Q1')
    assert(formatQuestionLabel(9, 'en') === 'Q10', 'English Q10 label is Q10')

    const arOpts = getOptionLetters('ar')
    const enOpts = getOptionLetters('en')
    assert(arOpts[0] === 'أ' && arOpts[1] === 'ب' && arOpts[2] === 'ج' && arOpts[3] === 'د', 'Arabic options are أ، ب، ج، د')
    assert(enOpts[0] === 'A' && enOpts[1] === 'B' && enOpts[2] === 'C' && enOpts[3] === 'D', 'English options are A, B, C, D')

    assert(formatMarksBadge(1, 'ar') === '(١ درجة)', 'Arabic 1 mark badge is (١ درجة)')
    assert(formatMarksBadge(3, 'ar') === '(٣ درجات)', 'Arabic 3 marks badge is (٣ درجات)')
    assert(formatMarksBadge(1, 'en') === '(1 mark)', 'English 1 mark badge is (1 mark)')
    assert(formatMarksBadge(3, 'en') === '(3 marks)', 'English 3 marks badge is (3 marks)')
  }

  // ----------------------------------------------------------------
  // Test Suite 8: Exam Preview Ordering & Per-Question Marks Sync Helpers
  // ----------------------------------------------------------------
  console.log('\nTest Suite 8: Exam Preview Ordering & Per-Question Marks Sync Helpers')
  {
    const bank = [
      { id: 'q1', marks: 1 },
      { id: 'q2', marks: 2 },
      { id: 'q3', marks: 3 },
    ]

    // Preserves randomized/custom exam question order (e.g. q3, q1, q2) and ignores missing/dup IDs
    const ordered = resolveOrderedExamQuestions(['q3', 'q1', 'q3', 'missing', 'q2'], bank)
    assert(
      ordered.length === 3 && ordered[0].id === 'q3' && ordered[1].id === 'q1' && ordered[2].id === 'q2',
      'Preserves exact exam question_ids order and ignores duplicates/missing'
    )

    // Effective marks fallback chain: draft -> exam override -> bank marks
    assert(getEffectiveQuestionMarks('q1', 1, undefined, undefined) === 1, 'Falls back to bank marks')
    assert(getEffectiveQuestionMarks('q1', 1, { q1: 2.5 }, undefined) === 2.5, 'Prefers exam override over bank')
    assert(getEffectiveQuestionMarks('q1', 1, { q1: 2.5 }, { q1: 4 }) === 4, 'Prefers draft marks over override and bank')

    // Total exam marks calculation with decimals
    const total = computeTotalExamMarks(ordered, { q1: 1.5 }, { q3: 5 })
    assert(total === 8.5, `Computes accurate total exam marks (5 + 1.5 + 2 = 8.5, got ${total})`)

    // Sanitizes invalid or zero marks safely
    assert(sanitizeExamQuestionMarks(0, 2) === 2, 'Zero marks falls back cleanly')
    assert(sanitizeExamQuestionMarks(-5, 1) === 1, 'Negative marks falls back cleanly')
    assert(sanitizeExamQuestionMarks(0.2, 1) === 0.5, 'Clamps positive marks to minimum 0.5')

    // Groups updates by mark value for minimal DB calls
    const grouped = groupMarkUpdatesByValue([
      { question_id: 'q1', marks: 2 },
      { question_id: 'q2', marks: 5 },
      { question_id: 'q3', marks: 2 },
    ])
    assert(grouped.length === 2, 'Groups 3 updates into 2 mark-value batches')
    const twoBatch = grouped.find((g) => g.marks === 2)
    assert(twoBatch !== undefined && twoBatch.questionIds.length === 2, 'Groups q1 and q3 under marks=2')
  }

  console.log('\n====================================================')
  console.log(`   ALL TESTS PASSED: ${passedTests}/${totalTests} ✓`)
  console.log('====================================================\n')
}

runTests().catch((err) => {
  console.error('\nTests failed with error:', err)
  process.exit(1)
})

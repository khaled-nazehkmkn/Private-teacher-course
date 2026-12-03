'use client'

import React, { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/browser'
import { evaluateTeacherStatus, type TeacherStatus } from '@/lib/teacher-status'
import { generateOccurrencesForWeeks, formatLocalDate } from '@/lib/occurrences'
import { normalizeArabicDigits } from '@/lib/access-code'
import { groupMarkUpdatesByValue, sanitizeExamQuestionMarks } from '@/lib/exam-marks'

// UI Components
import { Sidebar } from '@/components/Sidebar'
import { Header } from '@/components/Header'
import { MobileBottomNav } from '@/components/MobileBottomNav'
import { TeacherStatusBanner } from '@/components/TeacherStatusBanner'
import { DashboardView } from '@/components/dashboard/DashboardView'
import { GroupsView, type GroupItem } from '@/components/groups/GroupsView'
import { StudentsView, type StudentItem } from '@/components/students/StudentsView'
import { AttendanceView, type OccurrenceItem, type AttendanceStatus } from '@/components/attendance/AttendanceView'
import { AbsenceView, type AbsenceRecord } from '@/components/absence/AbsenceView'
import { MakeupView, type MakeupRequestItem } from '@/components/makeup/MakeupView'
import { QuestionsView, type QuestionBankItem } from '@/components/questions/QuestionsView'
import {
  cleanGeminiArtifacts,
  cleanGeminiOption,
  extractLessonFromTopic,
} from '@/components/ui/math-renderer'
import { ExamsView, type ExamItem, type ExamSubmissionDetail } from '@/components/exams/ExamsView'
import { RemindersView, type ReminderItem } from '@/components/reminders/RemindersView'
import { ReportsView } from '@/components/reports/ReportsView'
import { MessageLogView, type MessageLogItem } from '@/components/messages/MessageLogView'
import { AdminView, type AdminTeacherItem } from '@/components/admin/AdminView'

import { Loader2 } from 'lucide-react'

// Demo Fallback Data for instant offline/dev testing
const INITIAL_GROUPS: GroupItem[] = [
  {
    id: 'grp-1',
    name: 'مجموعة الصف الثاني الإعدادي (أ)',
    grade: 'الصف الثاني الإعدادي',
    capacity: 20,
    studentCount: 3,
    sessions: [
      { weekday: 0, start_time: '17:00', end_time: '18:30' },
      { weekday: 2, start_time: '17:00', end_time: '18:30' },
    ],
  },
  {
    id: 'grp-2',
    name: 'مجموعة الصف الأول الثانوي (متفوقين)',
    grade: 'الصف الأول الثانوي',
    capacity: 25,
    studentCount: 3,
    sessions: [
      { weekday: 1, start_time: '18:00', end_time: '19:30' },
      { weekday: 3, start_time: '18:00', end_time: '19:30' },
    ],
  },
]

const INITIAL_STUDENTS: StudentItem[] = [
  {
    id: 'st-1',
    full_name: 'يوسف أحمد علي',
    parent_phone: '01012345678',
    grade: 'الصف الثاني الإعدادي',
    group_id: 'grp-1',
    group_name: 'مجموعة الصف الثاني الإعدادي (أ)',
    access_code: '48291',
  },
  {
    id: 'st-2',
    full_name: 'ملك محمود إبراهيم',
    parent_phone: '01198765432',
    grade: 'الصف الثاني الإعدادي',
    group_id: 'grp-1',
    group_name: 'مجموعة الصف الثاني الإعدادي (أ)',
    access_code: '59382',
  },
  {
    id: 'st-3',
    full_name: 'عمر خالد حسن',
    parent_phone: '01234567890',
    grade: 'الصف الأول الثانوي',
    group_id: 'grp-2',
    group_name: 'مجموعة الصف الأول الثانوي (متفوقين)',
    access_code: '31849',
  },
]

const INITIAL_QUESTIONS: QuestionBankItem[] = [
  {
    id: 'q-1',
    body: 'ما قيمة x إذا كانت 2x + 4 = 10؟',
    options: ['2', '3', '4', '5'],
    correct: [1],
    marks: 2,
    topic: 'المعادلات الخطية',
    grade: 'الصف الثاني الإعدادي',
    difficulty: 'easy',
  },
  {
    id: 'q-2',
    body: 'مجموع قياسات زوايا المثلث الداخلة تساوي:',
    options: ['90 درجة', '180 درجة', '270 درجة', '360 درجة'],
    correct: [1],
    marks: 1,
    topic: 'الهندسة',
    grade: 'الصف الأول الإعدادي',
    difficulty: 'easy',
  },
]

export default function TeacherAppPage() {
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [activeTab, setActiveTab] = useState('الرئيسية')
  const [sidebarOpen, setSidebarOpen] = useState(false)

  // Current Teacher Profile & Status
  const [teacherProfile, setTeacherProfile] = useState<{
    id: string
    full_name: string
    subject: string
    is_admin: boolean
  }>({
    id: 'demo-teacher',
    full_name: 'أحمد محمود',
    subject: 'الرياضيات',
    is_admin: true,
  })

  const [teacherStatus, setTeacherStatus] = useState<TeacherStatus>({
    isActive: true,
    isSuspended: false,
    isExpired: false,
    isAdmin: true,
  })

  // State data
  const [groups, setGroups] = useState<GroupItem[]>(INITIAL_GROUPS)
  const [students, setStudents] = useState<StudentItem[]>(INITIAL_STUDENTS)
  const [occurrences, setOccurrences] = useState<OccurrenceItem[]>([])
  const [absencesData, setAbsencesData] = useState<Record<string, AbsenceRecord>>({})
  const [makeupRequests, setMakeupRequests] = useState<MakeupRequestItem[]>([])
  const [questions, setQuestions] = useState<QuestionBankItem[]>(INITIAL_QUESTIONS)
  const [exams, setExams] = useState<ExamItem[]>([])
  const [reminders, setReminders] = useState<ReminderItem[]>([])
  const [messageLogs, setMessageLogs] = useState<MessageLogItem[]>([])
  const [adminTeachers, setAdminTeachers] = useState<AdminTeacherItem[]>([])
  const [isNewYearPrep, setIsNewYearPrep] = useState(false)

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const stored = localStorage.getItem('is_new_year_prep')
      if (stored === 'true') {
        setIsNewYearPrep(true)
      }
    }
  }, [])

  const unassignedStudentsCount = students.filter((s) => !s.group_id).length

  // Load all data from Supabase
  const loadData = useCallback(async () => {
    try {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()

      if (user) {
        // Fetch teacher record
        const { data: tRow } = await supabase
          .from('teachers')
          .select('*')
          .eq('id', user.id)
          .single()

        if (tRow) {
          setTeacherProfile({
            id: tRow.id,
            full_name: tRow.full_name,
            subject: tRow.subject || 'المادة',
            is_admin: tRow.is_admin,
          })
          const evaluated = evaluateTeacherStatus(tRow)
          setTeacherStatus(evaluated)
        }

        // Fetch Groups with sessions
        const { data: groupsData } = await supabase
          .from('groups')
          .select(`
            id,
            name,
            grade,
            capacity,
            sessions:group_sessions (
              id,
              weekday,
              start_time,
              end_time
            )
          `)
          .order('created_at', { ascending: false })

        // Fetch Students
        let { data: studentsData, error: stErr } = await supabase
          .from('students')
          .select('id, full_name, phone, parent_phone, grade, group_id, access_code')
          .order('full_name', { ascending: true })

        if (stErr && (stErr.code === 'PGRST204' || stErr.message?.includes('phone'))) {
          console.warn('[Students] Phone column not found in schema cache, falling back to select without phone')
          const fallback = await supabase
            .from('students')
            .select('id, full_name, parent_phone, grade, group_id, access_code')
            .order('full_name', { ascending: true })
          studentsData = fallback.data as any
        }

        const groupNameMap = new Map<string, string>()
        const groupCountMap = new Map<string, number>()

        if (groupsData) {
          groupsData.forEach((g: any) => {
            groupNameMap.set(g.id, g.name)
          })
        }

        if (studentsData) {
          studentsData.forEach((s: any) => {
            if (s.group_id) {
              groupCountMap.set(s.group_id, (groupCountMap.get(s.group_id) || 0) + 1)
            }
          })
          setStudents(
            studentsData.map((s: any) => ({
              ...s,
              group_name: s.group_id ? groupNameMap.get(s.group_id) : undefined,
            })) as StudentItem[]
          )
        }

        if (groupsData && groupsData.length > 0) {
          const mappedGroups: GroupItem[] = groupsData.map((g: any) => ({
            id: g.id,
            name: g.name,
            grade: g.grade,
            capacity: g.capacity,
            studentCount: groupCountMap.get(g.id) || 0,
            sessions: g.sessions || [],
          }))
          setGroups(mappedGroups)
        } else if (groupsData) {
          setGroups([])
        }

        // Fetch Occurrences
        let { data: occData } = await supabase
          .from('session_occurrences')
          .select('*')
          .order('session_date', { ascending: true })

        // Auto-generate occurrences for groups with weekly sessions if none exist
        if ((!occData || occData.length === 0) && groupsData && groupsData.length > 0) {
          const toInsert: any[] = []
          groupsData.forEach((grp: any) => {
            const sessions = grp.sessions || []
            if (sessions.length > 0) {
              const occs = generateOccurrencesForWeeks({
                weeklySessions: sessions.map((s: any) => ({
                  weekday: s.weekday,
                  start_time: s.start_time.slice(0, 5),
                  end_time: s.end_time.slice(0, 5),
                })),
                weeksAhead: 4,
                weeksBehind: 2,
              })
              occs.forEach((o) => {
                toInsert.push({
                  teacher_id: user.id,
                  group_id: grp.id,
                  session_date: o.session_date,
                  start_time: o.start_time,
                  end_time: o.end_time,
                  status: 'held',
                })
              })
            }
          })

          if (toInsert.length > 0) {
            await supabase
              .from('session_occurrences')
              .upsert(toInsert, { onConflict: 'group_id,session_date,start_time' })

            const { data: refreshedOcc } = await supabase
              .from('session_occurrences')
              .select('*')
              .order('session_date', { ascending: true })

            occData = refreshedOcc
          }
        }

        setOccurrences((occData || []) as OccurrenceItem[])

        // Fetch Questions
        const { data: qData } = await supabase
          .from('questions')
          .select('*')
          .order('created_at', { ascending: false })

        if (qData) {
          setQuestions(
            qData.map((q: any) => ({
              id: q.id,
              body: cleanGeminiArtifacts(q.body),
              type: q.type || 'mcq',
              image_path: q.image_path,
              options: Array.isArray(q.options)
                ? q.options.map((opt: any) => cleanGeminiOption(String(opt)))
                : [],
              correct: Array.isArray(q.correct) ? q.correct : [0],
              marks: q.marks,
              grade: q.grade,
              topic: q.topic,
              lesson: q.lesson || extractLessonFromTopic(q.topic) || null,
              difficulty: q.difficulty,
              model_answer:
                cleanGeminiArtifacts(q.model_answer || '') ||
                (q.type === 'essay' && Array.isArray(q.correct) && q.correct.length > 0
                  ? cleanGeminiArtifacts(String(q.correct[0]))
                  : null) ||
                null,
            }))
          )
        }

        // Fetch Exams
        const { data: exData } = await supabase
          .from('exams')
          .select('*, exam_questions(question_id, position, marks_override)')
          .order('created_at', { ascending: false })

        if (exData) {
          setExams(
            exData.map((e: any) => {
              const sortedLinks = [...(e.exam_questions || [])].sort(
                (a: any, b: any) => (a.position ?? 0) - (b.position ?? 0)
              )
              const questionMarks: Record<string, number> = {}
              for (const eq of sortedLinks) {
                if (eq.marks_override !== null && eq.marks_override !== undefined) {
                  questionMarks[eq.question_id] = Number(eq.marks_override)
                }
              }
              return {
                id: e.id,
                title: e.title,
                group_id: e.group_id,
                grade: e.grade,
                duration_min: e.duration_min,
                opens_at: e.opens_at,
                closes_at: e.closes_at,
                shuffle: e.shuffle,
                language: e.language === 'en' ? 'en' : 'ar',
                results_released: e.results_released,
                public_token: e.public_token,
                question_ids: sortedLinks.map((eq: any) => eq.question_id),
                question_marks: questionMarks,
                created_at: e.created_at,
              }
            })
          )
        }

        // Fetch Message Log & Reminders
        const { data: mlData } = await supabase
          .from('message_log')
          .select('*, student:students(full_name)')
          .order('created_at', { ascending: false })

        if (mlData) {
          setMessageLogs(
            mlData.map((m: any) => ({
              id: m.id,
              student_id: m.student_id,
              student_name: m.student?.full_name,
              kind: m.kind,
              body: m.body,
              created_at: m.created_at,
            }))
          )

          const loadedReminders: ReminderItem[] = []
          mlData.forEach((m: any) => {
            if (m.kind === 'custom') {
              try {
                const parsed = JSON.parse(m.body)
                if (parsed && parsed.is_reminder) {
                  loadedReminders.push({
                    id: m.id,
                    title: parsed.title,
                    group_id: parsed.group_id || null,
                    group_name: parsed.group_name || null,
                    remind_date: parsed.remind_date,
                    remind_time: parsed.remind_time,
                    notes: parsed.notes,
                    completed: Boolean(parsed.completed),
                    created_at: m.created_at,
                  })
                }
              } catch (_) {}
            }
          })
          setReminders(loadedReminders)
        }

        // Fetch Absences with Bulletproof Fallback
        const { data: absData, error: absError } = await supabase
          .from('student_absences')
          .select('student_id, session_date, occurrence_id')
          .order('session_date', { ascending: true })

        let effectiveAbsData = absData || []
        if (absError || !absData || absData.length === 0) {
          const { data: directAtt } = await supabase
            .from('attendance')
            .select('student_id, occurrence_id, session_occurrences(session_date, status)')
            .eq('status', 'absent')

          if (directAtt && directAtt.length > 0) {
            effectiveAbsData = directAtt
              .filter((r: any) => r.session_occurrences?.status !== 'cancelled')
              .map((r: any) => ({
                student_id: r.student_id,
                occurrence_id: r.occurrence_id,
                session_date: r.session_occurrences?.session_date,
              }))
          }
        }

        const map: Record<string, AbsenceRecord> = {}
        if (studentsData) {
          studentsData.forEach((st: any) => {
            map[st.id] = { student_id: st.id, dates: [], consecutive: 0 }
          })
        }
        effectiveAbsData.forEach((row: any) => {
          if (!map[row.student_id]) {
            map[row.student_id] = { student_id: row.student_id, dates: [], consecutive: 0 }
          }
          if (row.session_date && !map[row.student_id].dates.includes(row.session_date)) {
            map[row.student_id].dates.push(row.session_date)
          }
        })
        Object.values(map).forEach((rec) => {
          rec.consecutive = rec.dates.length
        })
        setAbsencesData(map)

        // Fetch Admin Teachers if Admin
        if (tRow?.is_admin) {
          try {
            const adminRes = await fetch('/api/admin/teachers')
            if (adminRes.ok) {
              const resJson = await adminRes.json()
              if (resJson.teachers) {
                setAdminTeachers(resJson.teachers as AdminTeacherItem[])
              }
            }
          } catch (e) {
            console.error('[Admin] Error fetching enriched teachers via API:', e)
          }
        }
      }
    } catch (err) {
      console.error('[App] Supabase data load error:', err)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  // Handlers for Groups
  const handleAddGroup = async (newGroupData: Omit<GroupItem, 'id'>) => {
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (user) {
      const { data: insertedGroup, error: grpError } = await supabase
        .from('groups')
        .insert({
          teacher_id: user.id,
          name: newGroupData.name,
          grade: newGroupData.grade,
          capacity: newGroupData.capacity,
        })
        .select()
        .single()

      if (!grpError && insertedGroup) {
        if (newGroupData.sessions.length > 0) {
          await supabase.from('group_sessions').insert(
            newGroupData.sessions.map((s) => ({
              group_id: insertedGroup.id,
              weekday: s.weekday,
              start_time: s.start_time,
              end_time: s.end_time,
            }))
          )

          const occs = generateOccurrencesForWeeks({
            weeklySessions: newGroupData.sessions,
            weeksAhead: 4,
            weeksBehind: 2,
          })
          if (occs.length > 0) {
            await supabase.from('session_occurrences').upsert(
              occs.map((o) => ({
                teacher_id: user.id,
                group_id: insertedGroup.id,
                session_date: o.session_date,
                start_time: o.start_time,
                end_time: o.end_time,
                status: 'held',
              })),
              { onConflict: 'group_id,session_date,start_time' }
            )
          }
        }
        await loadData()
        return
      }
    }

    // Local fallback update
    const id = `grp-${Date.now()}`
    setGroups((prev) => [...prev, { id, ...newGroupData, studentCount: 0 }])
  }

  const handleDeleteGroup = async (groupId: string) => {
    const supabase = createClient()
    await supabase.from('groups').delete().eq('id', groupId)
    setGroups((prev) => prev.filter((g) => g.id !== groupId))
    setOccurrences((prev) => prev.filter((o) => o.group_id !== groupId))
  }

  const handleUpdateGroup = async (
    groupId: string,
    updatedData: {
      name: string
      grade: string
      capacity: number
      sessions: Array<{ weekday: number; start_time: string; end_time: string }>
    }
  ) => {
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (user) {
      await supabase
        .from('groups')
        .update({
          name: updatedData.name,
          grade: updatedData.grade,
          capacity: updatedData.capacity,
        })
        .eq('id', groupId)

      await supabase.from('group_sessions').delete().eq('group_id', groupId)

      // Clean up future occurrences for this group before repopulating
      await supabase
        .from('session_occurrences')
        .delete()
        .eq('group_id', groupId)
        .gte('session_date', formatLocalDate(new Date()))

      if (updatedData.sessions.length > 0) {
        await supabase.from('group_sessions').insert(
          updatedData.sessions.map((s) => ({
            group_id: groupId,
            weekday: s.weekday,
            start_time: s.start_time,
            end_time: s.end_time,
          }))
        )

        const occs = generateOccurrencesForWeeks({
          weeklySessions: updatedData.sessions,
          weeksAhead: 4,
          weeksBehind: 1,
        })
        if (occs.length > 0) {
          await supabase.from('session_occurrences').upsert(
            occs.map((o) => ({
              teacher_id: user.id,
              group_id: groupId,
              session_date: o.session_date,
              start_time: o.start_time,
              end_time: o.end_time,
              status: 'held',
            })),
            { onConflict: 'group_id,session_date,start_time' }
          )
        }
      }
      await loadData()
      return
    }

    setGroups((prev) =>
      prev.map((g) => (g.id === groupId ? { ...g, ...updatedData } : g))
    )
  }

  // Reminder Handlers
  const handleAddReminder = async (rem: Omit<ReminderItem, 'id' | 'created_at'>) => {
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    const reminderPayload = {
      is_reminder: true,
      title: rem.title,
      group_id: rem.group_id,
      group_name: rem.group_name,
      remind_date: rem.remind_date,
      remind_time: rem.remind_time,
      notes: rem.notes,
      completed: false,
    }

    if (user) {
      const { data: inserted, error } = await supabase
        .from('message_log')
        .insert({
          teacher_id: user.id,
          kind: 'custom',
          body: JSON.stringify(reminderPayload),
        })
        .select()
        .single()

      if (!error && inserted) {
        setReminders((prev) => [
          {
            id: inserted.id,
            ...rem,
            created_at: inserted.created_at,
          },
          ...prev,
        ])
        return
      }
    }

    const localItem: ReminderItem = {
      id: `rem-${Date.now()}`,
      ...rem,
      created_at: new Date().toISOString(),
    }
    setReminders((prev) => [localItem, ...prev])
  }

  const handleToggleReminder = async (id: string, currentCompleted: boolean) => {
    const target = reminders.find((r) => r.id === id)
    if (!target) return
    const updatedCompleted = !currentCompleted

    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (user) {
      const updatedPayload = {
        is_reminder: true,
        title: target.title,
        group_id: target.group_id,
        group_name: target.group_name,
        remind_date: target.remind_date,
        remind_time: target.remind_time,
        notes: target.notes,
        completed: updatedCompleted,
      }
      await supabase
        .from('message_log')
        .update({ body: JSON.stringify(updatedPayload) })
        .eq('id', id)
    }

    setReminders((prev) =>
      prev.map((r) => (r.id === id ? { ...r, completed: updatedCompleted } : r))
    )
  }

  const handleDeleteReminder = async (id: string) => {
    const supabase = createClient()
    await supabase.from('message_log').delete().eq('id', id)
    setReminders((prev) => prev.filter((r) => r.id !== id))
  }

  // Handlers for Students
  const handleAddStudent = async (studentData: Omit<StudentItem, 'id'>) => {
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    const normalizedCode = normalizeArabicDigits(studentData.access_code || '').trim()

    if (user) {
      const record: any = {
        teacher_id: user.id,
        group_id: studentData.group_id || null,
        full_name: studentData.full_name,
        phone: studentData.phone || null,
        parent_phone: studentData.parent_phone,
        grade: studentData.grade,
        access_code: normalizedCode,
      }

      let { error } = await supabase.from('students').insert(record)
      if (error && (error.code === 'PGRST204' || error.message?.includes('phone'))) {
        console.warn('[AddStudent] Phone column not found in schema cache, inserting without phone')
        delete record.phone
        const retry = await supabase.from('students').insert(record)
        error = retry.error
      }
      if (error) {
        if (error.code === '23505') {
          throw new Error('كود الدخول مستخدم بالفعل لطالب آخر، يرجى اختيار كود مختلف')
        }
        throw new Error(error.message || 'فشل إضافة الطالب')
      }
      await loadData()
      return
    }

    const id = `st-${Date.now()}`
    const grp = groups.find((g) => g.id === studentData.group_id)
    setStudents((prev) => [
      ...prev,
      { id, ...studentData, access_code: normalizedCode, group_name: grp?.name || undefined },
    ])
  }

  const handleUpdateStudent = async (
    studentId: string,
    updatedData: Omit<StudentItem, 'id' | 'group_name'>
  ) => {
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    const normalizedCode = normalizeArabicDigits(updatedData.access_code || '').trim()
    if (!normalizedCode) {
      throw new Error('يرجى إدخال كود دخول صحيح للطالب')
    }

    if (user) {
      const updatePayload: any = {
        group_id: updatedData.group_id || null,
        full_name: updatedData.full_name.trim(),
        phone: updatedData.phone?.trim() || null,
        parent_phone: updatedData.parent_phone.trim(),
        grade: updatedData.grade.trim(),
        access_code: normalizedCode,
      }

      let { error } = await supabase
        .from('students')
        .update(updatePayload)
        .eq('id', studentId)
        .eq('teacher_id', user.id)

      if (error && (error.code === 'PGRST204' || error.message?.includes('phone'))) {
        console.warn('[UpdateStudent] Phone column not found in schema cache, updating without phone')
        delete updatePayload.phone
        const retry = await supabase
          .from('students')
          .update(updatePayload)
          .eq('id', studentId)
          .eq('teacher_id', user.id)
        error = retry.error
      }

      if (error) {
        if (error.code === '23505') {
          throw new Error('كود الدخول مستخدم بالفعل لطالب آخر، يرجى اختيار كود مختلف')
        }
        throw new Error(error.message || 'فشل تحديث بيانات الطالب')
      }

      await loadData()
      return
    }

    const grp = groups.find((g) => g.id === updatedData.group_id)
    setStudents((prev) =>
      prev.map((s) =>
        s.id === studentId
          ? {
              ...s,
              ...updatedData,
              access_code: normalizedCode,
              group_name: grp?.name || undefined,
            }
          : s
      )
    )
  }

  const handleBatchImportStudents = async (list: Omit<StudentItem, 'id'>[]) => {
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (user) {
      const records = list.map((s) => ({
        teacher_id: user.id,
        group_id: s.group_id,
        full_name: s.full_name,
        phone: s.phone || null,
        parent_phone: s.parent_phone,
        grade: s.grade,
        access_code: normalizeArabicDigits(s.access_code || '').trim(),
      }))

      let { error } = await supabase.from('students').insert(records)
      if (error && (error.code === 'PGRST204' || error.message?.includes('phone'))) {
        console.warn('[BatchImportStudents] Phone column not found in schema cache, retrying without phone')
        const fallbackRecords = records.map(({ phone, ...rest }) => rest)
        await supabase.from('students').insert(fallbackRecords)
      }
      await loadData()
      return
    }

    const newItems: StudentItem[] = list.map((s, idx) => ({
      id: `st-import-${Date.now()}-${idx}`,
      ...s,
      access_code: normalizeArabicDigits(s.access_code || '').trim(),
      group_name: groups.find((g) => g.id === s.group_id)?.name,
    }))
    setStudents((prev) => [...prev, ...newItems])
  }

  const handleMoveStudent = async (studentId: string, newGroupId: string) => {
    const supabase = createClient()
    const targetGroup = groups.find((g) => g.id === newGroupId)
    const newGrade = targetGroup?.grade

    if (newGrade) {
      await supabase
        .from('students')
        .update({ group_id: newGroupId, grade: newGrade })
        .eq('id', studentId)
    } else {
      await supabase.from('students').update({ group_id: newGroupId }).eq('id', studentId)
    }

    setStudents((prev) =>
      prev.map((s) =>
        s.id === studentId
          ? {
              ...s,
              group_id: newGroupId,
              group_name: targetGroup?.name,
              grade: newGrade || s.grade,
            }
          : s
      )
    )
  }

  const handleDeleteStudent = async (studentId: string) => {
    const supabase = createClient()
    await supabase.from('students').delete().eq('id', studentId)
    setStudents((prev) => prev.filter((s) => s.id !== studentId))
  }

  // Academic Year Handlers
  const handlePrepareNewYear = async () => {
    try {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()

      if (user) {
        const res = await fetch('/api/teacher/academic-year', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'prepare_new_year' }),
        })
        if (!res.ok) {
          const err = await res.json()
          throw new Error(err.error || 'فشل التحضير للعام الدراسي الجديد')
        }
        setIsNewYearPrep(true)
        if (typeof window !== 'undefined') {
          localStorage.setItem('is_new_year_prep', 'true')
        }
        await loadData()
        return
      }

      // Local state fallback
      setGroups([])
      setOccurrences([])
      setStudents((prev) => prev.map((s) => ({ ...s, group_id: null, group_name: undefined })))
      setIsNewYearPrep(true)
    } catch (err: any) {
      console.error('[PrepareNewYear] Error:', err)
      throw err
    }
  }

  const handleFinalizeNewYear = async () => {
    try {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()

      if (user) {
        const res = await fetch('/api/teacher/academic-year', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'finalize_new_year' }),
        })
        if (!res.ok) {
          const err = await res.json()
          throw new Error(err.error || 'فشل بدء العام الجديد وحذف الطلاب')
        }
        setIsNewYearPrep(false)
        if (typeof window !== 'undefined') {
          localStorage.removeItem('is_new_year_prep')
        }
        await loadData()
        return
      }

      // Local state fallback
      setStudents((prev) => prev.filter((s) => s.group_id !== null))
      setIsNewYearPrep(false)
    } catch (err: any) {
      console.error('[FinalizeNewYear] Error:', err)
      throw err
    }
  }

  // Attendance Handlers
  const handleSaveAttendance = async (
    occurrenceId: string,
    records: Array<{ student_id: string; status: AttendanceStatus; note?: string }>
  ) => {
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (user) {
      const payload = records.map((rec) => ({
        teacher_id: user.id,
        occurrence_id: occurrenceId,
        student_id: rec.student_id,
        status: rec.status,
        note: rec.note || null,
      }))

      const { error } = await supabase
        .from('attendance')
        .upsert(payload, { onConflict: 'occurrence_id,student_id' })

      if (error) {
        console.error('[Attendance Save] Upsert Error:', error)
        throw error
      }

      // Refresh absences and application state
      await loadData()
    }
  }

  const handleToggleCancelOccurrence = async (
    occurrenceId: string,
    currentStatus: 'held' | 'cancelled'
  ) => {
    const nextStatus = currentStatus === 'held' ? 'cancelled' : 'held'
    const supabase = createClient()
    await supabase
      .from('session_occurrences')
      .update({ status: nextStatus })
      .eq('id', occurrenceId)

    setOccurrences((prev) =>
      prev.map((o) => (o.id === occurrenceId ? { ...o, status: nextStatus } : o))
    )
  }

  const handleAddOccurrence = async (newOcc: {
    group_id: string
    session_date: string
    start_time: string
    end_time: string
  }): Promise<string | undefined> => {
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (user) {
      const { data, error } = await supabase
        .from('session_occurrences')
        .upsert(
          {
            teacher_id: user.id,
            group_id: newOcc.group_id,
            session_date: newOcc.session_date,
            start_time: newOcc.start_time,
            end_time: newOcc.end_time,
            status: 'held',
          },
          { onConflict: 'group_id,session_date,start_time' }
        )
        .select()
        .single()

      if (!error && data) {
        setOccurrences((prev) => {
          const filtered = prev.filter((o) => o.id !== data.id)
          return [...filtered, data as OccurrenceItem].sort((a, b) =>
            a.session_date.localeCompare(b.session_date)
          )
        })
        return data.id
      }
    }

    const id = `occ-${Date.now()}`
    const localItem: OccurrenceItem = {
      id,
      group_id: newOcc.group_id,
      session_date: newOcc.session_date,
      start_time: newOcc.start_time,
      end_time: newOcc.end_time,
      status: 'held',
    }
    setOccurrences((prev) => [...prev, localItem])
    return id
  }

  // Questions Handlers
  const handleAddQuestion = async (qData: Omit<QuestionBankItem, 'id'>) => {
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (user) {
      const correctVal =
        qData.type === 'essay'
          ? (qData.model_answer ? [qData.model_answer] : [])
          : (qData.correct || [0])

      const cleanBody = cleanGeminiArtifacts(qData.body)
      const cleanOpts = (qData.options || []).map((o: string) => cleanGeminiOption(o))
      const cleanLesson = qData.lesson ? cleanGeminiArtifacts(qData.lesson) : null

      const baseRecord = {
        teacher_id: user.id,
        body: cleanBody,
        type: qData.type || 'mcq',
        options: cleanOpts as any,
        correct: correctVal as any,
        marks: qData.marks,
        grade: qData.grade,
        topic: qData.topic,
        difficulty: qData.difficulty,
        image_path: qData.image_path,
      }

      // Try inserting with lesson column first; fallback if migration 0003 is not yet run
      let { error } = await supabase.from('questions').insert({
        ...baseRecord,
        lesson: cleanLesson,
      })

      if (error && (error.code === 'PGRST204' || error.message?.includes('lesson'))) {
        console.warn('[AddQuestion] Lesson column not found in schema cache, inserting without it:', error.message)
        const fallback = await supabase.from('questions').insert(baseRecord)
        error = fallback.error
      }

      if (error) {
        console.error('[AddQuestion] Supabase insert error:', error)
        throw new Error(error.message || 'فشل حفظ السؤال في قاعدة البيانات')
      }

      await loadData()
      return
    }

    const id = `q-${Date.now()}`
    setQuestions((prev) => [
      {
        id,
        ...qData,
        body: cleanGeminiArtifacts(qData.body),
        options: (qData.options || []).map((o: string) => cleanGeminiOption(o)),
      },
      ...prev,
    ])
  }

  const handleBatchAddQuestions = async (qList: Omit<QuestionBankItem, 'id'>[]) => {
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (user) {
      const records = qList.map((q) => {
        const correctVal =
          q.type === 'essay'
            ? (q.model_answer ? [q.model_answer] : [])
            : (q.correct || [0])

        return {
          teacher_id: user.id,
          body: cleanGeminiArtifacts(q.body),
          type: q.type || 'mcq',
          options: (q.options || []).map((o: string) => cleanGeminiOption(o)) as any,
          correct: correctVal as any,
          marks: q.marks,
          grade: q.grade,
          topic: q.topic,
          lesson: q.lesson ? cleanGeminiArtifacts(q.lesson) : null,
          difficulty: q.difficulty,
          image_path: q.image_path,
        }
      })

      let { error } = await supabase.from('questions').insert(records)
      if (error && (error.code === 'PGRST204' || error.message?.includes('lesson'))) {
        console.warn('[BatchAddQuestions] Lesson column not found in schema cache, retrying without lesson column')
        const fallbackRecords = records.map(({ lesson, ...rest }) => rest)
        const fallback = await supabase.from('questions').insert(fallbackRecords)
        error = fallback.error
      }

      if (error) {
        console.error('[BatchAddQuestions] Supabase error:', error)
        throw new Error(error.message || 'فشل استيراد الأسئلة في قاعدة البيانات')
      }

      await loadData()
      return
    }

    const newItems: QuestionBankItem[] = qList.map((q, idx) => ({
      id: `q-import-${Date.now()}-${idx}`,
      ...q,
      body: cleanGeminiArtifacts(q.body),
      options: (q.options || []).map((o: string) => cleanGeminiOption(o)),
    }))
    setQuestions((prev) => [...newItems, ...prev])
  }

  const handleDeleteQuestion = async (id: string) => {
    const supabase = createClient()
    await supabase.from('questions').delete().eq('id', id)
    setQuestions((prev) => prev.filter((q) => q.id !== id))
  }

  const handleUpdateQuestion = async (
    id: string,
    qData: Partial<QuestionBankItem>
  ) => {
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (user) {
      const correctVal =
        qData.type === 'essay'
          ? (qData.model_answer ? [qData.model_answer] : [])
          : (qData.correct !== undefined ? qData.correct : undefined)

      const cleanBody = qData.body !== undefined ? cleanGeminiArtifacts(qData.body) : undefined
      const cleanOpts = qData.options !== undefined ? qData.options.map((o: string) => cleanGeminiOption(o)) : undefined
      const cleanLesson = qData.lesson !== undefined ? (qData.lesson ? cleanGeminiArtifacts(qData.lesson) : null) : undefined

      const updateRecord: Record<string, any> = {}
      if (cleanBody !== undefined) updateRecord.body = cleanBody
      if (qData.type !== undefined) updateRecord.type = qData.type
      if (cleanOpts !== undefined) updateRecord.options = cleanOpts
      if (correctVal !== undefined) updateRecord.correct = correctVal
      if (qData.marks !== undefined) updateRecord.marks = qData.marks
      if (qData.grade !== undefined) updateRecord.grade = qData.grade
      if (qData.topic !== undefined) updateRecord.topic = qData.topic
      if (qData.difficulty !== undefined) updateRecord.difficulty = qData.difficulty
      if (qData.image_path !== undefined) updateRecord.image_path = qData.image_path
      if (qData.model_answer !== undefined) updateRecord.model_answer = qData.model_answer

      if (cleanLesson !== undefined) {
        updateRecord.lesson = cleanLesson
      }

      let { error } = await supabase.from('questions').update(updateRecord as any).eq('id', id)

      if (error && (error.code === 'PGRST204' || error.message?.includes('lesson'))) {
        console.warn('[UpdateQuestion] Lesson column not found in schema cache, updating without it:', error.message)
        delete updateRecord.lesson
        const fallback = await supabase.from('questions').update(updateRecord as any).eq('id', id)
        error = fallback.error
      }

      if (error) {
        console.error('[UpdateQuestion] Supabase update error:', error)
        throw new Error(error.message || 'فشل تحديث السؤال في قاعدة البيانات')
      }

      await loadData()
      return
    }

    setQuestions((prev) =>
      prev.map((q) => {
        if (q.id === id) {
          return {
            ...q,
            ...qData,
            body: qData.body !== undefined ? cleanGeminiArtifacts(qData.body) : q.body,
            options: qData.options !== undefined ? qData.options.map((o: string) => cleanGeminiOption(o)) : q.options,
            lesson: qData.lesson !== undefined ? (qData.lesson ? cleanGeminiArtifacts(qData.lesson) : null) : q.lesson,
          }
        }
        return q
      })
    )
  }

  const handleBatchUpdateQuestionMarks = async (
    updates: { ids: string[]; marks: number }[]
  ) => {
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (user) {
      for (const update of updates) {
        if (!update.ids || update.ids.length === 0) continue
        const numericMarks = Math.max(0.5, Number(update.marks) || 1)
        for (let i = 0; i < update.ids.length; i += 100) {
          const chunk = update.ids.slice(i, i + 100)
          const { error } = await supabase
            .from('questions')
            .update({ marks: numericMarks })
            .eq('teacher_id', user.id)
            .in('id', chunk)

          if (error) {
            console.error('[BatchUpdateQuestionMarks] Error:', error)
            throw new Error(error.message || 'فشل التعديل الجماعي لدرجات الأسئلة')
          }
        }
      }
      await loadData()
      return
    }

    setQuestions((prev) =>
      prev.map((q) => {
        for (const u of updates) {
          if (u.ids.includes(q.id)) {
            return { ...q, marks: Math.max(0.5, Number(u.marks) || 1) }
          }
        }
        return q
      })
    )
  }

  const handleUploadImage = async (fileBlob: Blob, fileName: string): Promise<string> => {
    try {
      const formData = new FormData()
      formData.append('file', fileBlob, fileName)
      const res = await fetch('/api/upload', {
        method: 'POST',
        body: formData,
      })
      if (res.ok) {
        const json = await res.json()
        if (json.url) return json.url
      }
    } catch (err) {
      console.warn('[Image Upload] Server API error, falling back to Data URL:', err)
    }

    // Direct Data URL fallback
    return new Promise<string>((resolve) => {
      const reader = new FileReader()
      reader.onloadend = () => resolve(reader.result as string)
      reader.readAsDataURL(fileBlob)
    })
  }

  // Exams Handlers
  const handleCreateExam = async (examData: {
    title: string
    group_id?: string | null
    grade?: string | null
    duration_min: number
    opens_at?: string | null
    closes_at?: string | null
    shuffle: boolean
    language?: 'ar' | 'en'
    question_ids: string[]
  }): Promise<ExamItem> => {
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    const examLang: 'ar' | 'en' = examData.language === 'en' ? 'en' : 'ar'

    if (user) {
      const basePayload = {
        teacher_id: user.id,
        title: examData.title,
        group_id: examData.group_id || null,
        grade: examData.grade || null,
        duration_min: examData.duration_min,
        opens_at: examData.opens_at || null,
        closes_at: examData.closes_at || null,
        shuffle: examData.shuffle,
      }

      let { data: newExam, error: examErr } = await supabase
        .from('exams')
        .insert({ ...basePayload, language: examLang })
        .select()
        .single()

      if (examErr && (examErr.code === '42703' || examErr.message?.includes('language'))) {
        const retry = await supabase
          .from('exams')
          .insert(basePayload)
          .select()
          .single()
        newExam = retry.data
        examErr = retry.error
      }

      if (!examErr && newExam) {
        if (examData.question_ids.length > 0) {
          await supabase.from('exam_questions').insert(
            examData.question_ids.map((qId, idx) => ({
              exam_id: newExam.id,
              question_id: qId,
              position: idx,
            }))
          )
        }
        await loadData()
        return {
          id: newExam.id,
          title: newExam.title,
          group_id: newExam.group_id,
          grade: newExam.grade,
          duration_min: newExam.duration_min,
          opens_at: newExam.opens_at,
          closes_at: newExam.closes_at,
          shuffle: newExam.shuffle,
          language: (newExam as any).language === 'en' ? 'en' : examLang,
          results_released: Boolean(newExam.results_released),
          public_token: newExam.public_token,
          question_ids: examData.question_ids,
          question_marks: {},
          created_at: newExam.created_at,
        }
      }
    }

    // Local fallback
    const id = `exam-${Date.now()}`
    const token = Math.random().toString(36).substring(2, 14)
    const createdFallback: ExamItem = {
      id,
      title: examData.title,
      group_id: examData.group_id || null,
      grade: examData.grade || null,
      duration_min: examData.duration_min,
      opens_at: examData.opens_at || null,
      closes_at: examData.closes_at || null,
      shuffle: examData.shuffle,
      language: examLang,
      results_released: false,
      public_token: token,
      question_ids: examData.question_ids,
      question_marks: {},
      created_at: new Date().toISOString(),
    }
    setExams((prev) => [createdFallback, ...prev])
    return createdFallback
  }

  const handleUpdateExamQuestionMarks = async (
    examId: string,
    updates: { question_id: string; marks: number }[]
  ) => {
    if (!updates || updates.length === 0) return

    const grouped = groupMarkUpdatesByValue(updates)
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (user) {
      for (const group of grouped) {
        for (let i = 0; i < group.questionIds.length; i += 100) {
          const chunk = group.questionIds.slice(i, i + 100)

          // Update Question Bank marks
          const { error: qErr } = await supabase
            .from('questions')
            .update({ marks: group.marks })
            .eq('teacher_id', user.id)
            .in('id', chunk)

          if (qErr) {
            console.error('[UpdateExamQuestionMarks] Error updating questions bank:', qErr)
            throw new Error(qErr.message || 'فشل تحديث درجات الأسئلة في بنك الأسئلة')
          }

          // Sync marks inside exam_questions as well
          const { error: eqErr } = await supabase
            .from('exam_questions')
            .update({ marks_override: group.marks })
            .eq('exam_id', examId)
            .in('question_id', chunk)

          if (eqErr) {
            console.error('[UpdateExamQuestionMarks] Error updating exam_questions:', eqErr)
            throw new Error(eqErr.message || 'فشل تحديث درجات الأسئلة داخل الاختبار')
          }
        }
      }

      await loadData()
      return
    }

    // Local fallback update for both Question Bank and Exam
    const updateMap = new Map<string, number>()
    for (const item of updates) {
      updateMap.set(item.question_id, sanitizeExamQuestionMarks(item.marks, 1))
    }

    setQuestions((prev) =>
      prev.map((q) => (updateMap.has(q.id) ? { ...q, marks: updateMap.get(q.id)! } : q))
    )
    setExams((prev) =>
      prev.map((ex) => {
        if (ex.id !== examId) return ex
        const nextQuestionMarks = { ...(ex.question_marks || {}) }
        updateMap.forEach((m, qId) => {
          nextQuestionMarks[qId] = m
        })
        return { ...ex, question_marks: nextQuestionMarks }
      })
    )
  }

  const handleToggleResultsRelease = async (examId: string, currentReleased: boolean) => {
    const nextState = !currentReleased
    const supabase = createClient()
    await supabase.from('exams').update({ results_released: nextState }).eq('id', examId)

    setExams((prev) =>
      prev.map((e) => (e.id === examId ? { ...e, results_released: nextState } : e))
    )
  }

  const handleUpdateExamLanguage = async (examId: string, language: 'ar' | 'en') => {
    const supabase = createClient()
    const { error } = await supabase.from('exams').update({ language }).eq('id', examId)
    if (error) {
      console.error('[ExamLanguage] Error updating exam language:', error)
      if (error.code === '42703' || error.message?.includes('language')) {
        alert('يرجى تشغيل ملف الترقية 0006_add_exam_language.sql في Supabase لحفظ لغة الاختبار في قاعدة البيانات.')
      }
      return
    }

    setExams((prev) =>
      prev.map((e) => (e.id === examId ? { ...e, language } : e))
    )
  }

  const handleDeleteExam = async (examId: string) => {
    const supabase = createClient()
    await supabase.from('exams').delete().eq('id', examId)
    setExams((prev) => prev.filter((e) => e.id !== examId))
  }

  const handleRepublishExam = async (data: {
    examId: string
    mode: 'reopen' | 'clone'
    title?: string
    opens_at: string | null
    closes_at: string | null
    duration_min: number
    resetIncomplete?: boolean
    hideResults?: boolean
  }) => {
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (user) {
      if (data.mode === 'reopen') {
        const updatePayload: Record<string, any> = {
          opens_at: data.opens_at ? new Date(data.opens_at).toISOString() : null,
          closes_at: data.closes_at ? new Date(data.closes_at).toISOString() : null,
          duration_min: Math.max(1, Number(data.duration_min) || 30),
        }
        if (data.hideResults) {
          updatePayload.results_released = false
        }

        const { error: updateErr } = await supabase
          .from('exams')
          .update(updatePayload)
          .eq('id', data.examId)
          .eq('teacher_id', user.id)

        if (updateErr) {
          console.error('[RepublishExam] Error reopening exam:', updateErr)
          throw new Error(updateErr.message || 'فشل إعادة فتح الاختبار')
        }

        if (data.resetIncomplete) {
          await supabase
            .from('submissions')
            .delete()
            .eq('exam_id', data.examId)
            .is('submitted_at', null)
        }

        await loadData()
        return
      } else {
        // Clone mode: create a new exam with the same questions and answers
        const { data: origExam, error: fetchErr } = await supabase
          .from('exams')
          .select('*')
          .eq('id', data.examId)
          .eq('teacher_id', user.id)
          .single()

        if (fetchErr || !origExam) {
          throw new Error('الاختبار الأصلي غير موجود')
        }

        const newTitle = data.title || `${origExam.title} (إعادة)`

        const clonePayload = {
          teacher_id: user.id,
          title: newTitle,
          group_id: origExam.group_id,
          grade: origExam.grade,
          duration_min: Math.max(1, Number(data.duration_min) || origExam.duration_min || 30),
          opens_at: data.opens_at ? new Date(data.opens_at).toISOString() : null,
          closes_at: data.closes_at ? new Date(data.closes_at).toISOString() : null,
          shuffle: origExam.shuffle,
          results_released: false,
        }

        let { data: newExam, error: insertErr } = await supabase
          .from('exams')
          .insert({ ...clonePayload, language: origExam.language === 'en' ? 'en' : 'ar' })
          .select()
          .single()

        if (insertErr && (insertErr.code === '42703' || insertErr.message?.includes('language'))) {
          const retry = await supabase
            .from('exams')
            .insert(clonePayload)
            .select()
            .single()
          newExam = retry.data
          insertErr = retry.error
        }

        if (insertErr || !newExam) {
          console.error('[RepublishExam] Error cloning exam:', insertErr)
          throw new Error(insertErr?.message || 'فشل نشر النسخة الجديدة من الاختبار')
        }

        // Clone questions mapping
        const { data: origQuestions } = await supabase
          .from('exam_questions')
          .select('question_id, position, marks_override')
          .eq('exam_id', data.examId)

        if (origQuestions && origQuestions.length > 0) {
          await supabase.from('exam_questions').insert(
            origQuestions.map((q) => ({
              exam_id: newExam.id,
              question_id: q.question_id,
              position: q.position,
              marks_override: q.marks_override,
            }))
          )
        }

        await loadData()
        return
      }
    }

    // Local fallback for offline/demo
    if (data.mode === 'reopen') {
      setExams((prev) =>
        prev.map((e) =>
          e.id === data.examId
            ? {
                ...e,
                opens_at: data.opens_at || null,
                closes_at: data.closes_at || null,
                duration_min: data.duration_min,
                results_released: data.hideResults ? false : e.results_released,
              }
            : e
        )
      )
    } else {
      const orig = exams.find((e) => e.id === data.examId)
      if (orig) {
        const id = `exam-${Date.now()}`
        const token = Math.random().toString(36).substring(2, 14)
        setExams((prev) => [
          {
            ...orig,
            id,
            title: data.title || `${orig.title} (إعادة)`,
            opens_at: data.opens_at || null,
            closes_at: data.closes_at || null,
            duration_min: data.duration_min,
            results_released: false,
            public_token: token,
            created_at: new Date().toISOString(),
          },
          ...prev,
        ])
      }
    }
  }

  const handleFetchExamSubmissions = async (examId: string): Promise<ExamSubmissionDetail[]> => {
    try {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()

      if (user) {
        let { data: subsData, error } = await supabase
          .from('submissions')
          .select(`
            id,
            student_id,
            score,
            max_score,
            started_at,
            submitted_at,
            termination_reason,
            student:students(full_name, parent_phone),
            answers:answers(question_id, is_correct, marks_awarded)
          `)
          .eq('exam_id', examId)
          .order('started_at', { ascending: false })

        if (
          error &&
          (error.code === 'PGRST204' || error.message?.includes('termination_reason'))
        ) {
          console.warn('[FetchSubmissions] termination_reason missing in schema cache, falling back')
          const fallback = await supabase
            .from('submissions')
            .select(`
              id,
              student_id,
              score,
              max_score,
              started_at,
              submitted_at,
              student:students(full_name, parent_phone),
              answers:answers(question_id, is_correct, marks_awarded)
            `)
            .eq('exam_id', examId)
            .order('started_at', { ascending: false })
          subsData = fallback.data as any
          error = fallback.error
        }

        if (error) {
          console.error('[FetchSubmissions] Error:', error)
          return []
        }

        return (subsData || []).map((s: any) => ({
          id: s.id,
          student_id: s.student_id,
          student_name: s.student?.full_name || 'طالب',
          parent_phone: s.student?.parent_phone || '',
          score: Number(s.score || 0),
          max_score: Number(s.max_score || 0),
          started_at: s.started_at,
          submitted_at: s.submitted_at,
          termination_reason: s.termination_reason || null,
          answers: s.answers || [],
        }))
      }
    } catch (err) {
      console.error('[FetchSubmissions] Exception:', err)
      return []
    }

    // Mock submissions for testing if offline
    return [
      {
        id: 'sub-1',
        student_id: 'st-1',
        student_name: 'يوسف أحمد علي',
        parent_phone: '01012345678',
        score: 18,
        max_score: 20,
        submitted_at: new Date().toISOString(),
        termination_reason: null,
        answers: [],
      },
      {
        id: 'sub-2',
        student_id: 'st-2',
        student_name: 'ملك محمود إبراهيم',
        parent_phone: '01198765432',
        score: 14,
        max_score: 20,
        submitted_at: new Date().toISOString(),
        termination_reason: 'left_session',
        answers: [],
      },
    ]
  }

  const handleDeleteExamSubmission = async (submissionId: string) => {
    try {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()

      if (user) {
        const res = await fetch(`/api/exam/submission/${submissionId}`, {
          method: 'DELETE',
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          throw new Error(data?.error || 'فشل حذف سجل الطالب')
        }
      }
    } catch (err: any) {
      console.error('[DeleteExamSubmission] Error:', err)
      throw err
    }
  }

  // Make-up Handlers
  const handleCreateMakeupRequest = async (req: {
    student_id: string
    missed_occurrence_id: string
    target_occurrence_id: string
  }) => {
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (user) {
      await supabase.from('makeup_requests').insert({
        teacher_id: user.id,
        student_id: req.student_id,
        missed_occurrence_id: req.missed_occurrence_id,
        target_occurrence_id: req.target_occurrence_id,
        status: 'pending',
      })
    }

    const st = students.find((s) => s.id === req.student_id)
    const missedOcc = occurrences.find((o) => o.id === req.missed_occurrence_id)
    const targetOcc = occurrences.find((o) => o.id === req.target_occurrence_id)
    const targetGrp = groups.find((g) => g.id === targetOcc?.group_id)

    setMakeupRequests((prev) => [
      {
        id: `mr-${Date.now()}`,
        student_id: req.student_id,
        student_name: st?.full_name || 'طالب',
        missed_occurrence_id: req.missed_occurrence_id,
        missed_date: missedOcc?.session_date || '',
        target_occurrence_id: req.target_occurrence_id,
        target_date: targetOcc?.session_date || '',
        target_group_name: targetGrp?.name || 'مجموعة بديلة',
        status: 'pending',
        created_at: new Date().toISOString(),
      },
      ...prev,
    ])
  }

  const handleUpdateMakeupStatus = async (
    requestId: string,
    newStatus: 'approved' | 'rejected'
  ) => {
    const supabase = createClient()
    await supabase.from('makeup_requests').update({ status: newStatus }).eq('id', requestId)

    setMakeupRequests((prev) =>
      prev.map((r) => (r.id === requestId ? { ...r, status: newStatus } : r))
    )
  }

  // Message Logging Handler
  const handleLogWhatsAppMessage = async (
    studentId: string,
    message: string,
    kind: 'absence' | 'result' | 'custom' = 'absence'
  ) => {
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (user) {
      await supabase.from('message_log').insert({
        teacher_id: user.id,
        student_id: studentId,
        kind,
        body: message,
      })
    }

    const st = students.find((s) => s.id === studentId)
    setMessageLogs((prev) => [
      {
        id: `ml-${Date.now()}`,
        student_id: studentId,
        student_name: st?.full_name,
        kind,
        body: message,
        created_at: new Date().toISOString(),
      },
      ...prev,
    ])
  }

  // Logout Handler
  const handleLogout = async () => {
    try {
      const supabase = createClient()
      await supabase.auth.signOut()
      router.push('/login')
    } catch (err) {
      console.error(err)
      router.push('/login')
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f6f8fb]">
        <div className="flex items-center gap-3 rounded-2xl bg-white px-6 py-4 shadow-sm">
          <Loader2 className="size-5 animate-spin text-[#1d5ca8]" />
          <span className="text-sm font-bold text-slate-700">جاري تحميل البيانات...</span>
        </div>
      </div>
    )
  }

  return (
    <div className="flex min-h-screen w-full max-w-full overflow-x-clip bg-[#f6f8fb] text-[#17263b]">
      {/* Responsive Sidebar */}
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        teacherName={teacherProfile.full_name}
        subject={teacherProfile.subject}
        isAdmin={teacherProfile.is_admin}
        onLogout={handleLogout}
        absenceAlertsCount={
          Object.values(absencesData).filter((a) => a.dates.length >= 3 || a.consecutive >= 2).length
        }
        pendingMakeupsCount={makeupRequests.filter((m) => m.status === 'pending').length}
        remindersCount={reminders.filter((r) => !r.completed).length}
      />

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <Header
          onOpenSidebar={() => setSidebarOpen(true)}
          teacherName={teacherProfile.full_name}
          activeTab={activeTab}
        />

        <main className="mx-auto w-full min-w-0 max-w-7xl flex-1 px-3.5 py-4 sm:px-8 sm:py-6 pb-24 lg:pb-8">
          {/* Read-Only Status Banner if suspended or expired */}
          <TeacherStatusBanner status={teacherStatus} />

          {/* Tab Views */}
          {activeTab === 'الرئيسية' && (
            <DashboardView
              teacherName={teacherProfile.full_name}
              subject={teacherProfile.subject}
              groups={groups}
              students={students}
              occurrences={occurrences}
              absencesData={absencesData}
              makeupRequests={makeupRequests}
              exams={exams}
              onNavigateTab={setActiveTab}
            />
          )}

          {activeTab === 'المجموعات' && (
            <GroupsView
              groups={groups}
              onAddGroup={handleAddGroup}
              onUpdateGroup={handleUpdateGroup}
              onDeleteGroup={handleDeleteGroup}
              teacherStatus={teacherStatus}
              onPrepareNewYear={handlePrepareNewYear}
              onFinalizeNewYear={handleFinalizeNewYear}
              unassignedStudentsCount={unassignedStudentsCount}
              totalStudentsCount={students.length}
              isNewYearPrep={isNewYearPrep}
              onNavigateToStudents={(filter) => {
                setActiveTab('الطلاب')
              }}
            />
          )}

          {activeTab === 'الطلاب' && (
            <StudentsView
              students={students}
              groups={groups}
              onAddStudent={handleAddStudent}
              onUpdateStudent={handleUpdateStudent}
              onBatchImport={handleBatchImportStudents}
              onMoveStudent={handleMoveStudent}
              onDeleteStudent={handleDeleteStudent}
              teacherStatus={teacherStatus}
              onFinalizeNewYear={handleFinalizeNewYear}
              isNewYearPrep={isNewYearPrep}
            />
          )}

          {activeTab === 'الحضور والغياب' && (
            <AttendanceView
              groups={groups}
              students={students}
              occurrences={occurrences}
              absencesData={absencesData}
              reminders={reminders}
              onSaveAttendance={handleSaveAttendance}
              onToggleCancelOccurrence={handleToggleCancelOccurrence}
              onAddOccurrence={handleAddOccurrence}
              teacherStatus={teacherStatus}
            />
          )}

          {activeTab === 'الغياب والتنبيهات' && (
            <AbsenceView
              students={students}
              absencesData={absencesData}
              teacherName={teacherProfile.full_name}
              subject={teacherProfile.subject}
              onLogWhatsAppMessage={handleLogWhatsAppMessage}
              teacherStatus={teacherStatus}
            />
          )}

          {activeTab === 'الحصص التعويضية' && (
            <MakeupView
              requests={makeupRequests}
              students={students}
              groups={groups}
              occurrences={occurrences}
              onCreateRequest={handleCreateMakeupRequest}
              onUpdateStatus={handleUpdateMakeupStatus}
              teacherStatus={teacherStatus}
            />
          )}

          {activeTab === 'التذكيرات' && (
            <RemindersView
              reminders={reminders}
              groups={groups}
              onAddReminder={handleAddReminder}
              onToggleReminder={handleToggleReminder}
              onDeleteReminder={handleDeleteReminder}
              teacherStatus={teacherStatus}
            />
          )}

          {activeTab === 'بنك الأسئلة' && (
            <QuestionsView
              questions={questions}
              groups={groups}
              onAddQuestion={handleAddQuestion}
              onBatchAddQuestions={handleBatchAddQuestions}
              onDeleteQuestion={handleDeleteQuestion}
              onUpdateQuestion={handleUpdateQuestion}
              onBatchUpdateQuestionMarks={handleBatchUpdateQuestionMarks}
              onUploadImage={handleUploadImage}
              teacherStatus={teacherStatus}
            />
          )}

          {activeTab === 'الاختبارات' && (
            <ExamsView
              exams={exams}
              groups={groups}
              questions={questions}
              students={students}
              teacherName={teacherProfile.full_name}
              onCreateExam={handleCreateExam}
              onToggleResultsRelease={handleToggleResultsRelease}
              onUpdateExamLanguage={handleUpdateExamLanguage}
              onUpdateExamQuestionMarks={handleUpdateExamQuestionMarks}
              onUpdateQuestion={handleUpdateQuestion}
              onUploadImage={handleUploadImage}
              onDeleteExam={handleDeleteExam}
              onRepublishExam={handleRepublishExam}
              onFetchExamSubmissions={handleFetchExamSubmissions}
              onDeleteSubmission={handleDeleteExamSubmission}
              onLogWhatsAppResult={(sId, msg) => handleLogWhatsAppMessage(sId, msg, 'result')}
              teacherStatus={teacherStatus}
            />
          )}

          {activeTab === 'التقارير' && (
            <ReportsView
              groups={groups}
              students={students}
              absencesData={absencesData}
              teacherName={teacherProfile.full_name}
              subject={teacherProfile.subject}
            />
          )}

          {activeTab === 'سجل الرسائل' && <MessageLogView logs={messageLogs} />}

          {activeTab === 'المشرف العام' && teacherProfile.is_admin && (
            <AdminView
              teachers={adminTeachers}
              onRefreshTeachers={loadData}
            />
          )}
        </main>

        {/* Phone Bottom Navigation Bar */}
        <MobileBottomNav
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          onOpenSidebar={() => setSidebarOpen(true)}
          absenceAlertsCount={
            Object.values(absencesData).filter((a) => a.dates.length >= 3 || a.consecutive >= 2).length
          }
        />
      </div>
    </div>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity, ArrowDownToLine, ArrowLeft, ArrowRight, Bell, CalendarDays, Check, CheckCircle2,
  ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Clock3, CloudUpload, Download, FileSpreadsheet,
  Filter, Headphones, LayoutDashboard, ListChecks, LogOut, Menu, MoreHorizontal,
  Phone, PhoneCall, Play, Plus, Search, Settings, Shield, SlidersHorizontal, Sparkles,
  Upload, Users, X, XCircle,
} from 'lucide-react'
import { initialCampaigns, initialStudents, type CallState, type Campaign, type FollowUpStatus, type Interest, type Student } from './data'
import { apiRequest, isNeonApiConfigured, type DashboardData, type TokenGetter } from './api'

type Props = {
  authenticated?: boolean
  role?: string
  userName?: string
  userEmail?: string
  onSignOut?: () => void
  getToken?: TokenGetter
}

type PageId = 'Overview' | 'Upload Students' | 'Calling Campaigns' | 'All Students' | 'Interested Students' | 'Not Interested' | 'Follow-ups' | 'Call History' | 'Reports & Export' | 'Settings' | 'Owner dashboard'

const collegeNav: { label: PageId; icon: typeof LayoutDashboard; group?: string }[] = [
  { label: 'Overview', icon: LayoutDashboard, group: 'WORKSPACE' },
  { label: 'Upload Students', icon: CloudUpload },
  { label: 'Calling Campaigns', icon: PhoneCall },
  { label: 'All Students', icon: Users, group: 'STUDENTS' },
  { label: 'Interested Students', icon: CheckCircle2 },
  { label: 'Not Interested', icon: XCircle },
  { label: 'Follow-ups', icon: Clock3 },
  { label: 'Call History', icon: ListChecks, group: 'ACTIVITY' },
  { label: 'Reports & Export', icon: FileSpreadsheet },
  { label: 'Settings', icon: Settings, group: 'PREFERENCES' },
]

const pageDescriptions: Record<PageId, string> = {
  Overview: 'Your admissions calling activity at a glance.',
  'Upload Students': 'Import and prepare student lists for outbound calling.',
  'Calling Campaigns': 'Create, monitor and manage your outbound campaigns.',
  'All Students': 'Search and manage every student in your calling lists.',
  'Interested Students': 'Prioritise students who are interested in admission.',
  'Not Interested': 'Review students who declined or opted out of calls.',
  'Follow-ups': 'Keep callbacks and important conversations on track.',
  'Call History': 'Review every outbound call and its AI-generated insights.',
  'Reports & Export': 'Export admissions activity and campaign performance.',
  Settings: 'Manage your workspace preferences.',
  'Owner dashboard': 'Platform operations and client usage.',
}

const categoryForPage: Partial<Record<PageId, string>> = {
  'Interested Students': 'Interested', 'Not Interested': 'Not interested', 'Follow-ups': 'Follow-up',
}

const statusClass = (value: string) => value.toLowerCase().replace(/[\s/]+/g, '-')

function initials(name: string) {
  return name.split(' ').slice(0, 2).map((part) => part[0]).join('').toUpperCase()
}

function parseDate(value: string) {
  return new Date(value.includes(' · ') ? value.replace(' · ', ' ') : value)
}

function displayDate(value: string) {
  if (value === '—') return value
  const date = parseDate(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
}

function createDemoStudents(): Student[] {
  return Array.from({ length: 10 }, (_, index) => {
    const number = String(index + 1).padStart(3, '0')
    return {
      id: `DEMO-STU-${number}`,
      name: `Demo Student ${number}`,
      phone: `DEMO-NOT-CALLABLE-${number}`,
      isDemo: true,
      className: `Sample course ${number}`,
      parent: `Demo Guardian ${number}`,
      sourceList: 'Synthetic demo data',
      callStatus: 'Not called',
      interest: 'Undetermined',
      strength: '—',
      lastCall: '—',
      attempts: 0,
      summary: '',
      questions: [],
      concerns: [],
      calls: [],
    }
  })
}

export default function App({ authenticated = false, role = 'staff', userName = 'Admissions Team', userEmail = '', onSignOut, getToken }: Props) {
  const [page, setPage] = useState<PageId>('Overview')
  const [students, setStudents] = useState(initialStudents)
  const [campaigns, setCampaigns] = useState(initialCampaigns)
  const [currentCampaign, setCurrentCampaign] = useState('')
  const [query, setQuery] = useState('')
  const [callFilter, setCallFilter] = useState('All status')
  const [interestFilter, setInterestFilter] = useState('All interest')
  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null)
  const [createCampaignOpen, setCreateCampaignOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [demoRole, setDemoRole] = useState<'staff' | 'owner'>('staff')
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [campaignName, setCampaignName] = useState('')
  const [campaignRetries, setCampaignRetries] = useState('2')
  const [campaignCallLimit, setCampaignCallLimit] = useState('300')
  const [campaignList, setCampaignList] = useState('')
  const [uploadError, setUploadError] = useState('')
  const [uploadResult, setUploadResult] = useState('')
  const [uploadedFile, setUploadedFile] = useState('')
  const [headers, setHeaders] = useState<string[]>([])
  const [previewRows, setPreviewRows] = useState<Record<string, string>[]>([])
  const [allRows, setAllRows] = useState<Record<string, string>[]>([])
  const [columnMap, setColumnMap] = useState({ name: '', phone: '', className: '', parent: '' })
  const [uploadHistory, setUploadHistory] = useState<{ file: string; date: string; count: number; status: string }[]>([])
  const [followupStatus, setFollowupStatus] = useState<Record<string, string>>({})
  const [reportMessage, setReportMessage] = useState('')
  const [dateFilter, setDateFilter] = useState('All time')
  const [databaseStatus, setDatabaseStatus] = useState<'prototype' | 'connecting' | 'connected' | 'error' | 'unconfigured'>(authenticated ? 'unconfigured' : 'prototype')
  const [databaseError, setDatabaseError] = useState('')
  const [migrationMessage, setMigrationMessage] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const isOwner = authenticated ? role === 'owner' || role === 'admin' : demoRole === 'owner'
  const demoDataLoaded = students.some((student) => student.isDemo)
  const databaseConnected = databaseStatus === 'connected'

  useEffect(() => {
    if (!authenticated) {
      setDatabaseStatus('prototype')
      return
    }
    if (!getToken || !isNeonApiConfigured) {
      setDatabaseStatus('unconfigured')
      return
    }

    let cancelled = false
    setDatabaseStatus('connecting')
    setDatabaseError('')
    apiRequest<DashboardData>('/api/dashboard', getToken)
      .then((data) => {
        if (cancelled) return
        setStudents(data.students)
        setCampaigns(data.campaigns)
        setUploadHistory(data.uploads)
        setCurrentCampaign(data.campaigns[0]?.id ?? '')
        const availableLists = [...new Set(data.students.map((student) => student.sourceList).filter((list): list is string => Boolean(list)))]
        setCampaignList((current) => current || availableLists[0] || '')
        setDatabaseStatus('connected')
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setDatabaseError(error instanceof Error ? error.message : 'Unable to load records from Neon.')
        setDatabaseStatus('error')
      })

    return () => { cancelled = true }
  }, [authenticated, getToken])

  const filteredStudents = useMemo(() => {
    let rows = [...students]
    if (page === 'Interested Students') rows = rows.filter((s) => s.interest === 'Willing')
    if (page === 'Not Interested') rows = rows.filter((s) => s.interest === 'Not willing')
    if (page === 'Follow-ups') rows = rows.filter((s) => s.interest === 'Follow-up' || Boolean(s.callback))
    if (query.trim()) {
      const needle = query.trim().toLowerCase()
      rows = rows.filter((s) => [s.name, s.phone, s.className, s.id].some((field) => field.toLowerCase().includes(needle)))
    }
    if (callFilter !== 'All status') rows = rows.filter((s) => s.callStatus === callFilter)
    if (interestFilter !== 'All interest') rows = rows.filter((s) => s.interest === interestFilter)
    return rows
  }, [students, page, query, callFilter, interestFilter])

  const allCalls = useMemo(() => students.flatMap((student) => student.calls.map((call) => ({ ...call, student }))).sort((a, b) => {
    return parseDate(b.date).getTime() - parseDate(a.date).getTime()
  }), [students])
  const completedCalls = allCalls.filter((call) => call.outcome === 'Completed').length
  const pendingCalls = students.filter((s) => s.callStatus === 'Pending' || s.callStatus === 'Unanswered' || s.callStatus === 'Busy').length
  const interestedCount = students.filter((s) => s.interest === 'Willing').length
  const notInterestedCount = students.filter((s) => s.interest === 'Not willing').length
  const followupCount = students.filter((s) => s.interest === 'Follow-up' || s.callback).length
  const failedCount = allCalls.filter((call) => ['Failed', 'Unanswered', 'Busy'].includes(call.outcome)).length

  function navigate(nextPage: PageId) {
    if (nextPage === 'Owner dashboard' && !isOwner) return
    setPage(nextPage)
    setQuery('')
    setMobileNavOpen(false)
  }

  async function exportRows(rows: Record<string, unknown>[], filename: string) {
    if (!rows.length) {
      setReportMessage('There are no records to export for this selection.')
      return
    }
    try {
      const XLSX = await import('@e965/xlsx')
      const sheet = XLSX.utils.json_to_sheet(rows)
      const workbook = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(workbook, sheet, 'Export')
      XLSX.writeFile(workbook, filename)
      setReportMessage(`${rows.length} records exported to ${filename}`)
    } catch (error) {
      console.error('Report export failed', error)
      setReportMessage('Export failed. Please try again or contact your administrator.')
    }
  }

  async function handleFile(file?: File) {
    if (fileInput.current) fileInput.current.value = ''
    setUploadError('')
    setUploadResult('')
    if (!file) return
    if (file.size > 10 * 1024 * 1024) {
      setUploadError('This file is larger than 10 MB. Choose a smaller spreadsheet and try again.')
      return
    }
    if (!/\.(xlsx|xls|csv)$/i.test(file.name)) {
      setUploadError('Choose an Excel workbook (.xlsx or .xls) or CSV file.')
      return
    }
    try {
      const data = await file.arrayBuffer()
      const XLSX = await import('@e965/xlsx')
      const workbook = XLSX.read(data, { type: 'array' })
      const firstSheetName = workbook.SheetNames[0]
      const firstSheet = firstSheetName ? workbook.Sheets[firstSheetName] : undefined
      if (!firstSheet) {
        setUploadError('This file does not contain a readable worksheet.')
        return
      }
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, { defval: '' })
      if (!rows.length) {
        setUploadError('This file does not contain any student rows.')
        return
      }
      const keys = Object.keys(rows[0])
      setHeaders(keys)
      setAllRows(rows.map((row) => Object.fromEntries(keys.map((key) => [key, String(row[key] ?? '')]))))
      setPreviewRows(rows.slice(0, 5).map((row) => Object.fromEntries(keys.map((key) => [key, String(row[key] ?? '')]))))
      const fallbackMap = smartHeaderMap(keys)
      setColumnMap(fallbackMap)
      if (authenticated && getToken && isNeonApiConfigured) {
        try {
          const samples = Object.fromEntries(keys.map((key) => [key, String(rows[0]?.[key] ?? '')]))
          const aiMap = await apiRequest<{ name: string; phone: string; className: string; parent: string }>(
            '/api/import/map-columns',
            getToken,
            { method: 'POST', body: JSON.stringify({ headers: keys, samples }) },
          )
          setColumnMap({
            name: aiMap.name && keys.includes(aiMap.name) ? aiMap.name : fallbackMap.name,
            phone: aiMap.phone && keys.includes(aiMap.phone) ? aiMap.phone : fallbackMap.phone,
            className: aiMap.className && keys.includes(aiMap.className) ? aiMap.className : fallbackMap.className,
            parent: aiMap.parent && keys.includes(aiMap.parent) ? aiMap.parent : fallbackMap.parent,
          })
        } catch (error) {
          console.warn('AI column mapping unavailable; using local header matching.', error)
        }
      }
      setUploadedFile(file.name)
    } catch (error) {
      console.error('Student file parsing failed', error)
      setUploadError('We could not read this file. Check that it is a valid Excel or CSV file and try again.')
    }
  }

function smartHeaderMap(headers: string[]): { name: string; phone: string; className: string; parent: string } {
  const normalized = headers.map((header) => ({
    original: header,
    normalized: header.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(),
  }))
  const find = (terms: string[], exactTerms: string[] = []) => {
    for (const term of exactTerms) {
      const exact = normalized.find((header) => header.normalized === term)
      if (exact) return exact.original
    }
    for (const term of terms) {
      const match = normalized.find((header) => header.normalized.includes(term) && header.normalized !== 'school name')
      if (match) return match.original
    }
    return ''
  }
  return {
    name: find(['student name', 'student name', 'name'], ['name', 'student name']),
    phone: find(['mobile number', 'mobile no', 'mobile', 'phone number', 'phone', 'contact number', 'contact'], ['mobile no', 'phone', 'mobile']),
    className: find(['class name', 'course', 'grade', 'standard', 'class'], ['class', 'class name']),
    parent: find(['parent name', 'guardian', 'father', 'mother', 'parent'], ['parent name', 'guardian']),
  }
}

  async function confirmImport() {
    if (!columnMap.name || !columnMap.phone) {
      setUploadError('Map at least the student name and phone number columns before importing.')
      return
    }
    const validRows = allRows.filter((row) => /^[6-9]\d{9}$/.test(row[columnMap.phone].replace(/\D/g, '').slice(-10)) && row[columnMap.name].trim())
    const existingPhones = new Set(students.map((student) => student.phone.replace(/\D/g, '').slice(-10)))
    const seen = new Set<string>()
    const uniqueRows = validRows.filter((row) => {
      const phone = row[columnMap.phone].replace(/\D/g, '').slice(-10)
      if (existingPhones.has(phone) || seen.has(phone)) return false
      seen.add(phone)
      return true
    })

    if (authenticated) {
      if (!getToken || !databaseConnected) {
        setUploadError(databaseError || 'Neon is not connected. Student records were not imported.')
        return
      }
      if (allRows.length > 5000) {
        setUploadError('Neon imports are limited to 5,000 rows per spreadsheet. Split this file and try again.')
        return
      }
      try {
        const result = await apiRequest<{
          students: Student[]
          upload: { file: string; date: string; count: number; status: string }
          imported: number
          skipped: number
        }>('/api/students/import', getToken, {
          method: 'POST',
          body: JSON.stringify({
            fileName: uploadedFile,
            rows: allRows.map((row) => ({
              name: row[columnMap.name] ?? '',
              phone: row[columnMap.phone] ?? '',
              className: columnMap.className ? row[columnMap.className] ?? '' : '',
              parentName: columnMap.parent ? row[columnMap.parent] ?? '' : '',
            })),
          }),
        })
        setStudents((current) => [...result.students, ...current])
        setUploadHistory((current) => [result.upload, ...current])
        if (result.imported > 0) setCampaignList(uploadedFile)
        setUploadResult(`Imported ${result.imported} ${result.imported === 1 ? 'student' : 'students'}. ${result.skipped} rows were skipped due to missing, invalid, or duplicate phone numbers.`)
        setPreviewRows([])
        setAllRows([])
        setHeaders([])
        setUploadedFile('')
        setUploadError('')
        setDatabaseError('')
      } catch (error) {
        setUploadError(error instanceof Error ? error.message : 'Neon could not import these records.')
      }
      return
    }

    const imported: Student[] = uniqueRows.map((row, index) => {
      const phone = row[columnMap.phone].replace(/\D/g, '').slice(-10)
      return {
        id: `STU-${Date.now().toString().slice(-5)}${index}`,
        name: row[columnMap.name].trim(),
        phone: `+91 ${phone.slice(0, 5)} ${phone.slice(5)}`,
        className: columnMap.className ? row[columnMap.className] : 'Not specified',
        parent: columnMap.parent ? row[columnMap.parent] : '',
        sourceList: uploadedFile,
        callStatus: 'Not called', interest: 'Undetermined', strength: '—', lastCall: '—', attempts: 0,
        summary: '', questions: [], concerns: [], calls: [],
      }
    })
    setStudents((current) => [...imported, ...current])
    setUploadHistory((current) => [{ file: uploadedFile, date: new Date().toLocaleDateString('en-IN'), count: uniqueRows.length, status: 'Imported' }, ...current])
    if (uniqueRows.length > 0) setCampaignList(uploadedFile)
    const importedCount = uniqueRows.length
    setUploadResult(`Imported ${importedCount} ${importedCount === 1 ? 'student' : 'students'}. ${allRows.length - importedCount} rows were skipped due to missing, invalid, or duplicate phone numbers.`)
    setPreviewRows([])
    setAllRows([])
    setHeaders([])
    setUploadedFile('')
  }

  function loadDemoData() {
    if (students.length > 0) {
      setUploadError('Synthetic demo records can only be loaded into an empty session. They were not added to your existing students.')
      return
    }
    const demoStudents = createDemoStudents()
    setStudents(demoStudents)
    setCampaignList('Synthetic demo data')
    setUploadHistory((current) => [{ file: 'Synthetic demo data', date: new Date().toLocaleDateString('en-IN'), count: demoStudents.length, status: 'Demo only' }, ...current])
    navigate('All Students')
  }

  async function createCampaign() {
    const cleanName = campaignName.trim()
    const listCount = students.filter((student) => (student.sourceList ?? '').trim() === campaignList.trim()).length
    if (!cleanName || !campaignList || listCount === 0) return
    let newCampaign: Campaign
    if (authenticated) {
      if (!getToken || !databaseConnected) {
        setDatabaseError(databaseError || 'Neon is not connected. The campaign draft was not saved.')
        return
      }
      try {
        newCampaign = await apiRequest<Campaign>('/api/campaigns', getToken, {
          method: 'POST',
          body: JSON.stringify({ name: cleanName, list: campaignList, retries: Number(campaignRetries), callLimit: Number(campaignCallLimit) }),
        })
      } catch (error) {
        setDatabaseError(error instanceof Error ? error.message : 'Neon could not save this campaign draft.')
        return
      }
    } else {
      newCampaign = { id: `CMP-${Date.now().toString().slice(-5)}`, name: cleanName, list: campaignList, status: 'Draft', total: listCount, retries: Number(campaignRetries), callLimit: Number(campaignCallLimit) }
    }
    setCampaigns((current) => [newCampaign, ...current])
    setCurrentCampaign(newCampaign.id)
    setDatabaseError('')
    setCampaignName('')
    setCreateCampaignOpen(false)
    setPage('Calling Campaigns')
  }

  async function startCampaign(campaign: Campaign) {
    if (!authenticated || !getToken) {
      setDatabaseError('Campaign calling is available only in the connected workspace.')
      return
    }
    if (!databaseConnected) {
      setDatabaseError(databaseError || 'Neon is not connected.')
      return
    }

    try {
      const result = await apiRequest<{ initiated: unknown[]; failed: unknown[] }>(
        `/api/campaigns/${encodeURIComponent(campaign.id)}/start`,
        getToken,
        { method: 'POST' },
      )
      setDatabaseError('')
      setReportMessage(`Campaign start requested: ${result.initiated.length} initiated, ${result.failed.length} failed.`)
    } catch (error) {
      setDatabaseError(error instanceof Error ? error.message : 'The campaign could not be started.')
    }
  }

  async function updateStudent(updated: Student) {
    if (authenticated) {
      if (!getToken || !databaseConnected) {
        throw new Error(databaseError || 'Neon is not connected. This classification was not saved.')
      }
      await apiRequest(`/api/students/${encodeURIComponent(updated.id)}`, getToken, {
        method: 'PATCH',
        body: JSON.stringify({ interest: updated.interest, strength: updated.strength }),
      })
    }
    setStudents((rows) => rows.map((row) => row.id === updated.id ? updated : row))
    setSelectedStudent(updated)
    setDatabaseError('')
  }

  async function callStudent(student: Student) {
    if (authenticated && getToken) {
      const token = await getToken()
      if (!token) throw new Error('Your Clerk session is unavailable. Sign in again.')
      const response = await fetch('/api/call', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: student.phone, name: student.name, className: student.className }),
      })
      const body = await response.text()
      if (!response.ok) {
        let message = body
        try {
          const parsed = JSON.parse(body) as { error?: string }
          message = parsed.error ?? body
        } catch {
          // Keep the upstream response as the error message.
        }
        throw new Error(message || `Call request failed (${response.status}).`)
      }
      return body
    }
    if (['127.0.0.1', 'localhost'].includes(window.location.hostname)) {
      const response = await fetch('/__dograh-test/call', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: student.phone, name: student.name, className: student.className }),
      })
      const body = await response.text()
      if (!response.ok) {
        let message = body
        try {
          const parsed = JSON.parse(body) as { error?: string }
          message = parsed.error ?? body
        } catch {
          // Keep the upstream response as the error message.
        }
        throw new Error(message || `Dograh request failed (${response.status}).`)
      }
      return body
    }
    throw new Error('Telephony is available only in the configured connected workspace or local development server.')
  }

  async function initializeNeon() {
    if (!authenticated || !getToken) {
      setMigrationMessage('Sign in before initializing Neon.')
      return
    }
    try {
      setMigrationMessage('Initializing Neon tables…')
      await apiRequest('/api/migrate', getToken, { method: 'POST' })
      setMigrationMessage('Neon tables initialized. Reloading dashboard…')
      window.location.reload()
    } catch (error) {
      setMigrationMessage(error instanceof Error ? error.message : 'Neon initialization failed.')
    }
  }

  async function updateFollowupStatus(studentId: string, status: FollowUpStatus) {
    if (authenticated) {
      if (!getToken || !databaseConnected) {
        setDatabaseError(databaseError || 'Neon is not connected. The follow-up status was not saved.')
        return
      }
      try {
        await apiRequest(`/api/students/${encodeURIComponent(studentId)}`, getToken, {
          method: 'PATCH',
          body: JSON.stringify({ followUpStatus: status }),
        })
      } catch (error) {
        setDatabaseError(error instanceof Error ? error.message : 'Neon could not save the follow-up status.')
        return
      }
    }
    setFollowupStatus((current) => ({ ...current, [studentId]: status }))
    setStudents((current) => current.map((student) => student.id === studentId ? { ...student, followUpStatus: status } : student))
    setDatabaseError('')
  }

  const pageTitle = page === 'Owner dashboard' && !isOwner ? 'Overview' : page
  const category = categoryForPage[page]
  const staffPage = page === 'All Students' || page === 'Interested Students' || page === 'Not Interested' || page === 'Follow-ups'
  const reportExport = (kind: string) => {
    let records: Record<string, unknown>[] = []
    let filename = 'voxora-export.xlsx'
    if (kind === 'All students') {
      records = students.map(({ calls, questions, concerns, ...student }) => student)
      filename = 'voxora-all-students.xlsx'
    } else if (kind === 'Interested students') {
      records = students.filter((s) => s.interest === 'Willing').map(({ calls, ...student }) => student)
      filename = 'voxora-interested-students.xlsx'
    } else if (kind === 'Not interested') {
      records = students.filter((s) => s.interest === 'Not willing').map(({ calls, ...student }) => student)
      filename = 'voxora-not-interested.xlsx'
    } else if (kind === 'Follow-ups') {
      records = students.filter((s) => s.interest === 'Follow-up' || s.callback).map(({ calls, ...student }) => student)
      filename = 'voxora-follow-ups.xlsx'
    } else if (kind === 'Call history') {
      records = allCalls.map(({ student, ...call }) => ({ studentName: student.name, phone: student.phone, ...call }))
      filename = 'voxora-call-history.xlsx'
    } else {
      records = campaigns.map(({ id, ...campaign }) => campaign)
      filename = 'voxora-campaign-performance.xlsx'
    }
    exportRows(records, filename)
  }

  return (
    <div className="app-shell">
      {mobileNavOpen && <button className="mobile-backdrop" onClick={() => setMobileNavOpen(false)} aria-label="Close navigation" />}
      <aside className={`sidebar ${mobileNavOpen ? 'sidebar-open' : ''}`}>
        <div className="brand">
          <div className="brand-mark"><span>M</span></div>
          <div><strong>voxora</strong><small>ADMISSIONS · GUNTUR</small></div>
          <button className="icon-button mobile-close" onClick={() => setMobileNavOpen(false)} aria-label="Close menu"><X size={18} /></button>
        </div>
        <div className="workspace-chip"><div className="college-seal">V</div><div><strong>Voxora</strong><small>Admissions workspace</small></div><ChevronDown size={15} /></div>
        <nav className="side-nav">
          {collegeNav.map((item) => (
            <div key={item.label}>
              {item.group && <div className="nav-group">{item.group}</div>}
              <button className={`nav-item ${page === item.label ? 'nav-active' : ''}`} onClick={() => navigate(item.label)}>
                <item.icon size={18} strokeWidth={1.8} /><span>{item.label}</span>
                {item.label === 'Follow-ups' && followupCount > 0 && <span className="nav-count">{followupCount}</span>}
              </button>
            </div>
          ))}
          {isOwner && <><div className="nav-group admin-group">PLATFORM</div><button className={`nav-item ${page === 'Owner dashboard' ? 'nav-active' : ''}`} onClick={() => navigate('Owner dashboard')}><Shield size={18} /><span>Owner dashboard</span></button></>}
        </nav>
        <div className="sidebar-bottom">
          <div className="support-card"><div className="support-icon"><CircleHelp size={17} /></div><div><strong>Need a hand?</strong><small>Visit the help centre</small></div><ArrowRight size={14} /></div>
          <div className="sidebar-user">
            <div className="avatar">{initials(userName)}</div><div className="user-copy"><strong>{userName}</strong><small>{authenticated ? (role === 'owner' || role === 'admin' ? 'Platform owner' : 'College staff') : demoRole === 'owner' ? 'Platform owner · demo' : 'Admissions staff · demo'}</small></div>
            <button className="icon-button user-menu-trigger" onClick={() => setProfileOpen((open) => !open)} aria-label="Open profile menu"><MoreHorizontal size={19} /></button>
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="topbar-left"><button className="icon-button menu-button" onClick={() => setMobileNavOpen(true)} aria-label="Open menu"><Menu size={20} /></button>
            <div className="breadcrumb"><span>Voxora</span><ChevronRight size={14} /><strong>{pageTitle}</strong></div>
          </div>
          <div className="topbar-right">
            {page !== 'Owner dashboard' && campaigns.length > 0 && <label className="campaign-picker"><span>Campaign</span><select value={currentCampaign} onChange={(event) => setCurrentCampaign(event.target.value)} aria-label="Current campaign">{campaigns.map((campaign) => <option value={campaign.id} key={campaign.id}>{campaign.name}</option>)}</select><ChevronDown size={14} /></label>}
            <button className={`icon-button notification-button ${notificationsOpen ? 'toggled' : ''}`} aria-label="Notifications" onClick={() => setNotificationsOpen((open) => !open)}><Bell size={19} /><i /></button>
            <button className="top-avatar" onClick={() => setProfileOpen((open) => !open)} aria-label="Profile menu">{initials(userName)}</button>
          </div>
          {notificationsOpen && <div className="popover notification-popover"><div className="popover-title">Notifications</div><div className="notification-empty"><Bell size={18} /><strong>No notifications yet</strong><span>Updates will appear when calling workflows are connected.</span></div></div>}
          {profileOpen && <div className="popover profile-popover"><div className="profile-summary"><div className="avatar avatar-large">{initials(userName)}</div><div><strong>{userName}</strong><small>{userEmail || (authenticated ? 'Signed in with Clerk' : 'Prototype preview')}</small></div></div>
            {!authenticated && <><div className="popover-divider" /><small className="role-label">PROTOTYPE ROLE</small><button className="role-option" onClick={() => { setDemoRole('staff'); setProfileOpen(false); if (page === 'Owner dashboard') setPage('Overview') }}><Users size={15} />College staff {demoRole === 'staff' && <Check size={14} />}</button><button className="role-option" onClick={() => { setDemoRole('owner'); setProfileOpen(false) }}><Shield size={15} />Platform owner {demoRole === 'owner' && <Check size={14} />}</button><p className="role-note">Role switching is for prototype preview only.</p></>}
            <div className="popover-divider" /><button className="role-option signout-option" onClick={onSignOut}><LogOut size={15} />{authenticated ? 'Sign out' : 'Close menu'}</button>
          </div>}
        </header>
        <div className="content-wrap">
          <div className="prototype-notice" aria-live="polite"><Sparkles size={14} /><span><strong>{demoDataLoaded ? 'Synthetic demo data loaded' : databaseConnected ? 'Neon database connected' : databaseStatus === 'connecting' ? 'Connecting to Neon' : databaseStatus === 'error' ? 'Neon connection unavailable' : authenticated ? 'Neon API is not configured' : 'Prototype mode'}</strong> · {demoDataLoaded ? 'These clearly labeled demo students are fictional, non-callable and only kept in this browser session.' : databaseConnected ? 'Students, upload history and campaign drafts are stored in Neon. Calling and recording integrations are not connected.' : databaseStatus === 'connecting' ? 'Loading student and campaign records from Neon.' : databaseStatus === 'error' ? databaseError : authenticated ? 'Imports and campaign drafts are disabled until the authenticated Neon API is configured.' : 'Imported rows stay in this browser session; no calls are placed.'}</span>{authenticated && databaseStatus === 'error' && <button className="button button-secondary button-small" onClick={() => void initializeNeon()}>Initialize Neon</button>} {migrationMessage && <small className="call-message">{migrationMessage}</small>}</div>
          <div className="page-heading"><div><div className="eyebrow">{page === 'Owner dashboard' ? 'PLATFORM OPERATIONS' : 'ADMISSIONS WORKSPACE'}</div><h1>{pageTitle}</h1><p>{pageDescriptions[pageTitle]}</p></div>
            {page === 'Overview' && <button className="button button-primary" onClick={() => navigate('Upload Students')}><Plus size={16} />Upload students</button>}
            {page === 'Upload Students' && !authenticated && students.length === 0 && headers.length === 0 && <button className="button button-secondary" onClick={loadDemoData}><Users size={15} />Load synthetic demo data</button>}
            {page === 'Calling Campaigns' && <button className="button button-primary" onClick={() => setCreateCampaignOpen(true)}><Plus size={16} />Create campaign</button>}
            {page === 'Call History' && <button className="button button-secondary" onClick={() => reportExport('Call history')}><Download size={16} />Export</button>}
          </div>
          {page === 'Overview' && <Overview students={students} campaigns={campaigns} completed={completedCalls} pending={pendingCalls} interested={interestedCount} notInterested={notInterestedCount} followups={followupCount} failed={failedCount} persistent={databaseConnected} onNavigate={navigate} onStudent={setSelectedStudent} />}
          {page === 'Upload Students' && <UploadPage fileInput={fileInput} onFile={handleFile} uploadError={uploadError} uploadResult={uploadResult} uploadedFile={uploadedFile} headers={headers} previewRows={previewRows} allRows={allRows} existingPhones={students.map((student) => student.phone)} columnMap={columnMap} setColumnMap={setColumnMap} onImport={confirmImport} onClear={() => { setUploadedFile(''); setHeaders([]); setPreviewRows([]); setAllRows([]); setUploadError('') }} uploadHistory={uploadHistory} persistent={databaseConnected} />}
          {page === 'Calling Campaigns' && <CampaignPage campaigns={campaigns} persistent={databaseConnected} onCreate={() => setCreateCampaignOpen(true)} onUpload={() => navigate('Upload Students')} onStart={startCampaign} />}
          {staffPage && <StudentsPage page={page} rows={filteredStudents} allStudents={students} query={query} setQuery={setQuery} callFilter={callFilter} setCallFilter={setCallFilter} interestFilter={interestFilter} setInterestFilter={setInterestFilter} onStudent={setSelectedStudent} onCall={callStudent} followupStatus={followupStatus} onFollowupStatusChange={updateFollowupStatus} category={category} />}
          {page === 'Call History' && <CallHistoryPage calls={allCalls} query={query} setQuery={setQuery} dateFilter={dateFilter} setDateFilter={setDateFilter} onStudent={setSelectedStudent} />}
          {page === 'Reports & Export' && <ReportsPage onExport={reportExport} message={reportMessage} clearMessage={() => setReportMessage('')} campaigns={campaigns} />}
          {page === 'Settings' && <SettingsPage persistent={databaseConnected} />}
          {page === 'Owner dashboard' && isOwner && <OwnerDashboard students={students} campaigns={campaigns} authenticated={authenticated} persistent={databaseConnected} />}
        </div>
      </main>
      {selectedStudent && <StudentModal student={selectedStudent} onClose={() => setSelectedStudent(null)} onUpdate={updateStudent} onCall={callStudent} />}
      {createCampaignOpen && <CampaignModal name={campaignName} setName={setCampaignName} retries={campaignRetries} setRetries={setCampaignRetries} callLimit={campaignCallLimit} setCallLimit={setCampaignCallLimit} lists={[...new Set(students.map((student) => student.sourceList).filter((list): list is string => Boolean(list)))].map((name) => ({ name, count: students.filter((student) => student.sourceList === name).length }))} selectedList={campaignList} setSelectedList={setCampaignList} onClose={() => setCreateCampaignOpen(false)} onCreate={createCampaign} onUpload={() => { setCreateCampaignOpen(false); navigate('Upload Students') }} />}
    </div>
  )
}

function MetricCard({ title, value, note, icon: Icon, tone, onClick }: { title: string; value: number | null; note: string; icon: typeof Users; tone: string; onClick?: () => void }) {
  function tilt(event: React.MouseEvent<HTMLButtonElement>) {
    const bounds = event.currentTarget.getBoundingClientRect()
    const x = (event.clientX - bounds.left) / bounds.width - 0.5
    const y = (event.clientY - bounds.top) / bounds.height - 0.5
    event.currentTarget.style.setProperty('--tilt-x', `${-y * 4}deg`)
    event.currentTarget.style.setProperty('--tilt-y', `${x * 4}deg`)
  }
  function resetTilt(event: React.MouseEvent<HTMLButtonElement>) {
    event.currentTarget.style.setProperty('--tilt-x', '0deg')
    event.currentTarget.style.setProperty('--tilt-y', '0deg')
  }
  return <button className={`metric-card ${onClick ? 'metric-clickable' : ''}`} onClick={onClick} onMouseMove={tilt} onMouseLeave={resetTilt}><div className="metric-top"><span>{title}</span><span className={`metric-icon ${tone}`}><Icon size={17} /></span></div><div className="metric-value">{value === null ? '—' : value.toLocaleString('en-IN')}</div><div className="metric-note">{note}</div></button>
}

function Overview({ students, campaigns, completed, pending, interested, notInterested, followups, failed, persistent, onNavigate, onStudent }: {
  students: Student[]; campaigns: Campaign[]; completed: number; pending: number; interested: number; notInterested: number; followups: number; failed: number; persistent: boolean; onNavigate: (page: PageId) => void; onStudent: (student: Student) => void
}) {
  const allCalls = students.flatMap((student) => student.calls)
  const classifiedCount = students.filter((student) => student.interest !== 'Undetermined').length
  const strengthCount = students.filter((student) => student.strength !== '—').length
  const hasStudents = students.length > 0
  const hasDemoStudents = students.some((student) => student.isDemo)
  const today = new Date()
  const activity = Array.from({ length: 14 }, (_, index) => {
    const date = new Date(today)
    date.setHours(0, 0, 0, 0)
    date.setDate(today.getDate() - (13 - index))
    const count = allCalls.filter((call) => {
      const callDate = parseDate(call.date)
      return !Number.isNaN(callDate.getTime()) && callDate.toDateString() === date.toDateString()
    }).length
    return { date, count }
  })
  const maxActivity = Math.max(1, ...activity.map((day) => day.count))
  const interestTotal = students.length ? students.length : 0
  const recent = [...students].filter((student) => student.calls.length).sort((a, b) => {
    const parse = (student: Student) => parseDate(student.calls[0].date).getTime()
    return parse(b) - parse(a)
  }).slice(0, 4)
  const hasCallData = allCalls.length > 0
  const hasInterestData = classifiedCount > 0
  return <div className="page-content">
    <div className="metrics-grid">
      <MetricCard title={hasDemoStudents ? 'Demo students' : 'Students uploaded'} value={persistent || hasStudents ? students.length : null} note={hasDemoStudents ? 'Synthetic, non-callable records' : persistent ? 'From Neon records' : hasStudents ? 'Current browser session' : 'Waiting for an import'} icon={Users} tone="green" onClick={() => onNavigate('All Students')} />
      <MetricCard title="Calls completed" value={persistent || hasCallData ? completed : null} note={hasCallData ? 'From available call records' : persistent ? 'No call records in Neon' : 'No call records available'} icon={PhoneCall} tone="blue" onClick={() => onNavigate('Call History')} />
      <MetricCard title="Calls pending" value={persistent || hasCallData ? pending : null} note={hasCallData ? 'From available call records' : persistent ? 'No pending call records in Neon' : 'No call records available'} icon={Clock3} tone="amber" onClick={() => onNavigate('All Students')} />
      <MetricCard title="Interested" value={persistent || hasInterestData ? interested : null} note={hasInterestData ? 'From available classifications' : persistent ? 'No interested students in Neon' : 'No classifications available'} icon={CheckCircle2} tone="green" onClick={() => onNavigate('Interested Students')} />
      <MetricCard title="Not interested" value={persistent || hasInterestData ? notInterested : null} note={hasInterestData ? 'From available classifications' : persistent ? 'No classifications in Neon' : 'No classifications available'} icon={XCircle} tone="slate" onClick={() => onNavigate('Not Interested')} />
      <MetricCard title="Follow-up required" value={persistent || hasInterestData ? followups : null} note={hasInterestData ? 'From available classifications' : persistent ? 'No callbacks in Neon' : 'No callback records available'} icon={CalendarDays} tone="purple" onClick={() => onNavigate('Follow-ups')} />
      <MetricCard title="Failed / unanswered" value={persistent || hasCallData ? failed : null} note={hasCallData ? 'From available call records' : persistent ? 'No failed calls in Neon' : 'No call records available'} icon={Phone} tone="red" onClick={() => onNavigate('All Students')} />
    </div>
    <div className="dashboard-grid">
      <section className="panel campaign-progress-panel">
        <PanelHeading title="Campaign progress" sub="Progress will appear when campaign data is connected." action={<button className="text-button" onClick={() => onNavigate('Calling Campaigns')}>Campaigns <ArrowRight size={14} /></button>} />
        <EmptyState title="No campaign activity" text="No campaign records are available in this session." />
      </section>
      <section className="panel interest-panel">
        <PanelHeading title="Interest distribution" sub="Student response classification" />
        {hasInterestData ? <div className="interest-summary"><div className="donut-chart" style={{ background: `conic-gradient(#39a779 0 ${interested / interestTotal * 100}%, #d98a77 ${interested / interestTotal * 100}% ${(interested + notInterested) / interestTotal * 100}%, #d6a64b ${(interested + notInterested) / interestTotal * 100}% ${(interested + notInterested + followups) / interestTotal * 100}%, #dce4e0 ${(interested + notInterested + followups) / interestTotal * 100}% 100%)` }}><div className="donut-hole"><strong>{classifiedCount}</strong><small>classified</small></div></div><div className="interest-legend"><div><span className="legend-dot green-dot" /><span>Willing</span><strong>{interested}</strong></div><div><span className="legend-dot coral-dot" /><span>Not willing</span><strong>{notInterested}</strong></div><div><span className="legend-dot amber-dot" /><span>Follow-up</span><strong>{followups}</strong></div></div></div> : <EmptyState title="No call outcomes yet" text="Interest distribution appears when call classifications are available." />}
      </section>
      <section className="panel activity-chart-panel">
        <PanelHeading title="Calling activity" sub="Outbound calls · last 14 days" />
        {hasCallData ? <div className="bar-chart"><div className="chart-y-labels"><span>{maxActivity}</span><span>{Math.ceil(maxActivity * .75)}</span><span>{Math.ceil(maxActivity * .5)}</span><span>{Math.ceil(maxActivity * .25)}</span><span>0</span></div><div className="chart-plot"><div className="chart-grid-lines"><i /><i /><i /><i /><i /></div><div className="bar-list">{activity.map(({ date, count }) => <div className="bar-column" key={date.toISOString()}><div className="bar" style={{ height: `${count / maxActivity * 100}%` }} /><small>{date.getDate() % 2 === 0 ? date.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' }) : ''}</small></div>)}</div></div></div> : <EmptyState title="No call activity yet" text="Calling activity will show once call records are connected." />}
      </section>
      <section className="panel strength-panel">
        <PanelHeading title="Interest strength" sub="Based on AI call analysis" />
        {strengthCount ? <div className="strength-bars"><StrengthRow label="Strong" count={students.filter((student) => student.strength === 'Strong').length} max={strengthCount} color="strong-bar" /><StrengthRow label="Medium" count={students.filter((student) => student.strength === 'Medium').length} max={strengthCount} color="medium-bar" /><StrengthRow label="Weak" count={students.filter((student) => student.strength === 'Weak').length} max={strengthCount} color="weak-bar" /></div> : <EmptyState title="No AI classifications yet" text="Interest strength appears after call analysis is available." />}
      </section>
      <section className="panel recent-panel">
        <PanelHeading title="Recent activity" sub="Latest available call records" action={<button className="text-button" onClick={() => onNavigate('Call History')}>View all <ArrowRight size={14} /></button>} />
        <div className="activity-list">{recent.length ? recent.map((student) => {
          const call = student.calls[0]
          return <button className="activity-item" key={call.id} onClick={() => onStudent(student)}><span className={`activity-type ${student.callStatus === 'Completed' ? 'activity-call' : 'activity-missed'}`}><Phone size={15} /></span><span className="activity-copy"><strong>{student.name}</strong><small>{call.summary}</small></span><span className={`pill pill-${statusClass(student.interest)}`}>{student.interest}</span><time>{displayDate(student.lastCall)}</time></button>
        }) : <EmptyState title="No recent calls" text="Activity will appear when calls are completed." />}</div>
      </section>
      <section className="panel campaign-mini-panel">
        <PanelHeading title="Campaigns" sub={persistent ? 'Drafts stored in Neon' : 'Drafts created in this session'} action={<button className="text-button" onClick={() => onNavigate('Calling Campaigns')}>Manage <ArrowRight size={14} /></button>} />
        {campaigns.length ? campaigns.map((campaign) => <div className="mini-campaign" key={campaign.id}><span className="legend-dot grey-dot" /><div><strong>{campaign.name}</strong><small>{campaign.total} imported students · {campaign.status}</small></div></div>) : <EmptyState title="No campaign drafts" text="Drafts appear after importing a student list." />}
      </section>
    </div>
  </div>
}

function StrengthRow({ label, count, max, color }: { label: string; count: number; max: number; color: string }) {
  return <div className="strength-row"><div><span>{label} interest</span><strong>{count}</strong></div><div className="strength-track"><i className={color} style={{ width: `${Math.max(4, count / max * 100)}%` }} /></div></div>
}

function PanelHeading({ title, sub, action }: { title: string; sub: string; action?: React.ReactNode }) {
  return <div className="panel-heading"><div><h2>{title}</h2><p>{sub}</p></div>{action}</div>
}

function EmptyState({ title, text }: { title: string; text: string }) {
  return <div className="empty-state"><div className="empty-icon"><FileSpreadsheet size={19} /></div><strong>{title}</strong><span>{text}</span></div>
}

function UploadPage({ fileInput, onFile, uploadError, uploadResult, uploadedFile, headers, previewRows, allRows, existingPhones, columnMap, setColumnMap, onImport, onClear, uploadHistory, persistent }: {
  fileInput: React.RefObject<HTMLInputElement>; onFile: (file?: File) => void; uploadError: string; uploadResult: string; uploadedFile: string; headers: string[]; previewRows: Record<string, string>[]; allRows: Record<string, string>[]; existingPhones: string[]; columnMap: { name: string; phone: string; className: string; parent: string }; setColumnMap: React.Dispatch<React.SetStateAction<{ name: string; phone: string; className: string; parent: string }>>; onImport: () => void; onClear: () => void; uploadHistory: { file: string; date: string; count: number; status: string }[]; persistent: boolean
}) {
  const validCandidates = allRows.filter((row) => columnMap.phone && /^[6-9]\d{9}$/.test((row[columnMap.phone] ?? '').replace(/\D/g, '').slice(-10)) && columnMap.name && row[columnMap.name]?.trim())
  const duplicatePhones = new Set(existingPhones.map((phone) => phone.replace(/\D/g, '').slice(-10)))
  let validCount = 0
  let duplicateCount = 0
  for (const row of validCandidates) {
    const phone = row[columnMap.phone].replace(/\D/g, '').slice(-10)
    if (duplicatePhones.has(phone)) duplicateCount += 1
    else {
      duplicatePhones.add(phone)
      validCount += 1
    }
  }
  const invalidCount = allRows.length - validCandidates.length
  const fields: { key: keyof typeof columnMap; label: string; required?: boolean }[] = [{ key: 'name', label: 'Student name', required: true }, { key: 'phone', label: 'Phone number', required: true }, { key: 'className', label: 'Class / course' }, { key: 'parent', label: 'Parent / guardian' }]
  return <div className="page-content upload-page">
    <div className="upload-layout">
      <div className="upload-main">
        {!headers.length ?         <section className="panel upload-drop-panel"><div className="upload-illustration"><CloudUpload size={27} /></div><h2>Upload a student list</h2><p>{persistent ? 'Preview and map your admissions list. Confirmed rows are saved in Neon.' : 'Preview and map your admissions list. In prototype mode, imported rows stay in this browser session.'}</p><button className="button button-primary" onClick={() => fileInput.current?.click()}><Upload size={16} />Choose a file</button><input ref={fileInput} hidden type="file" accept=".xlsx,.xls,.csv" onChange={(event) => onFile(event.target.files?.[0])} /><span className="accepted-files">Excel (.xlsx, .xls) or CSV · Up to 10 MB</span></section> :
          <section className="panel import-panel"><div className="import-file-row"><span className="file-icon"><FileSpreadsheet size={20} /></span><div><strong>{uploadedFile}</strong><small>{allRows.length} rows detected · Previewing first {previewRows.length}</small></div><button className="subtle-icon" onClick={onClear} aria-label="Remove file"><X size={17} /></button></div><div className="import-steps"><span className="step-active"><i>1</i>Map columns</span><span><i>2</i>Review & import</span></div><h3>Match spreadsheet columns</h3><p className="muted-copy">Choose which spreadsheet column contains each student detail.</p><div className="mapping-grid">{fields.map((field) => <label key={field.key}><span>{field.label}{field.required && <em>Required</em>}</span><select value={columnMap[field.key]} onChange={(event) => setColumnMap((current) => ({ ...current, [field.key]: event.target.value }))}><option value="">Do not import</option>{headers.map((header) => <option value={header} key={header}>{header}</option>)}</select></label>)}</div><div className="preview-heading"><div><h3>Data preview</h3><p>First {previewRows.length} rows of {allRows.length}</p></div><div className="validation-chips"><span className="valid-chip"><CheckCircle2 size={13} />{validCount} valid</span><span className="invalid-chip"><XCircle size={13} />{invalidCount} invalid</span><span className="invalid-chip"><XCircle size={13} />{duplicateCount} duplicate</span></div></div><div className="table-scroll"><table className="data-table preview-table"><thead><tr>{headers.map((header) => <th key={header}>{header}</th>)}</tr></thead><tbody>{previewRows.map((row, index) => <tr key={index}>{headers.map((header) => <td key={header}>{row[header] || <span className="empty-cell">—</span>}</td>)}</tr>)}</tbody></table></div><div className="import-actions"><span className="privacy-note"><Shield size={14} />Phone numbers are validated before import.</span><button className="button button-primary" disabled={validCount === 0} onClick={onImport}>Import {validCount} students <ArrowRight size={15} /></button></div></section>}
        {headers.length > 0 && validCount === 0 && (uploadedFile === 'matrix-demo-students.csv'
          ? <div className="alert alert-success"><CheckCircle2 size={16} />This synthetic demo file is for preview only. Its phone values are intentionally non-callable, so its rows cannot be imported.</div>
          : <div className="alert alert-error"><XCircle size={16} />No new rows are ready to import. Map the student name and phone columns, and use valid 10-digit Indian mobile numbers.</div>)}
        {uploadError && <div className="alert alert-error"><XCircle size={16} />{uploadError}</div>}
        {uploadResult && <div className="alert alert-success"><CheckCircle2 size={16} />{uploadResult}</div>}
        <section className="panel upload-guide"><h2>Before you upload</h2><div className="guide-grid"><div><span className="guide-number">01</span><strong>Use one row per student</strong><p>Keep column headers in the first row for easier mapping.</p></div><div><span className="guide-number">02</span><strong>Check phone numbers</strong><p>Use valid 10-digit Indian mobile numbers for best results.</p></div><div><span className="guide-number">03</span><strong>Review consent</strong><p>Only add contacts permitted for admissions outreach.</p></div></div></section>
      </div>
      <aside className="panel upload-aside"><div className="aside-heading"><div className="file-icon"><Activity size={18} /></div><div><h2>Upload history</h2><p>Recent student list imports</p></div></div>{uploadHistory.length ? <div className="upload-history-list">{uploadHistory.map((record, index) => <div className="upload-history-item" key={`${record.file}-${index}`}><FileSpreadsheet size={16} /><div><strong>{record.file}</strong><small>{record.count} records · {record.date}</small></div><span className="history-status">{record.status}</span></div>)}</div> : <EmptyState title="No uploads yet" text="Your imported lists will appear here." />}<div className="aside-tip"><Shield size={15} /><span><strong>Student privacy matters</strong>Student data is sensitive. Limit access to authorised college staff.</span></div></aside>
    </div>
  </div>
}

function CampaignPage({ campaigns, persistent, onCreate, onUpload, onStart }: {
  campaigns: Campaign[]
  persistent: boolean
  onCreate: () => void
  onUpload: () => void
  onStart: (campaign: Campaign) => void | Promise<void>
}) {
  return <div className="page-content">
    <div className="campaign-toolbar"><div className="campaign-count">{campaigns.length} campaign {campaigns.length === 1 ? 'draft' : 'drafts'} {persistent ? 'stored in Neon' : 'in this session'}</div><button className="button button-secondary" onClick={onCreate}><Plus size={15} />New campaign draft</button></div>
    {campaigns.length ? <div className="campaign-list">{campaigns.map((campaign) => <section className="panel campaign-card" key={campaign.id}>
      <div className="campaign-card-top"><div className="campaign-title-block"><span className="campaign-icon"><PhoneCall size={18} /></span><div><h2>{campaign.name}</h2><p>Student list: {campaign.list}</p></div></div><span className="pill campaign-status">Draft · not sent</span></div>
      <div className="campaign-card-stats"><div><span>Students in list</span><strong>{campaign.total}</strong></div><div><span>Calls to place</span><strong>{campaign.callLimit}</strong></div><div><span>Campaign state</span><strong>Draft</strong></div><div><span>Retry limit</span><strong>{campaign.retries}</strong></div></div>
      <div className="campaign-actions"><button className="button button-primary button-small" disabled={!persistent} onClick={() => void onStart(campaign)}><PhoneCall size={15} />Start campaign</button></div>
      <div className="campaign-footnote"><Shield size={15} /><span>Starting sends calls through the configured Dograh campaign backend.</span></div>
    </section>)}</div> : <section className="panel campaign-empty"><EmptyState title="No campaign drafts yet" text="Import a student list to create an outbound campaign draft." /><button className="button button-primary" onClick={onUpload}><Upload size={15} />Upload student list</button></section>}
  </div>
}

function StudentsPage({ page, rows, allStudents, query, setQuery, callFilter, setCallFilter, interestFilter, setInterestFilter, onStudent, onCall, followupStatus, onFollowupStatusChange, category }: {
  page: PageId; rows: Student[]; allStudents: Student[]; query: string; setQuery: (value: string) => void; callFilter: string; setCallFilter: (value: string) => void; interestFilter: string; setInterestFilter: (value: string) => void; onStudent: (student: Student) => void; onCall: (student: Student) => Promise<unknown>; followupStatus: Record<string, string>; onFollowupStatusChange: (studentId: string, status: FollowUpStatus) => void; category?: string
}) {
  const tableTitle = page === 'All Students' ? 'Student directory' : page === 'Interested Students' ? 'Interested leads' : page === 'Not Interested' ? 'Not interested' : 'Upcoming follow-ups'
  const [callingId, setCallingId] = useState('')
  const [callMessage, setCallMessage] = useState('')
  async function handleCall(student: Student) {
    setCallingId(student.id)
    setCallMessage('')
    try {
      await onCall(student)
      setCallMessage(`Call request sent for ${student.name}.`)
    } catch (error) {
      setCallMessage(error instanceof Error ? error.message : `Call request failed for ${student.name}.`)
    } finally {
      setCallingId('')
    }
  }
  return <div className="page-content"><div className="panel table-panel"><div className="table-toolbar"><div><h2>{tableTitle}</h2><p>{rows.length} {rows.length === 1 ? 'student' : 'students'}{category ? ` · ${category}` : ''}</p></div>  <div className="table-controls"><label className="search-field"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name or phone" /></label><label className="filter-select"><SlidersHorizontal size={15} /><select value={callFilter} onChange={(event) => setCallFilter(event.target.value)}><option>All status</option>{(['Completed', 'Pending', 'Unanswered', 'Busy', 'Failed', 'Not called'] as CallState[]).map((state) => <option key={state}>{state}</option>)}</select></label><label className="filter-select"><Filter size={15} /><select value={interestFilter} onChange={(event) => setInterestFilter(event.target.value)}><option>All interest</option>{(['Willing', 'Not willing', 'Follow-up', 'Undetermined'] as Interest[]).map((interest) => <option key={interest}>{interest}</option>)}</select></label></div></div>
      {page === 'Interested Students' && <div className="interest-tabs"><span><i className="legend-dot green-dot" />Strong interest <b>{allStudents.filter((s) => s.interest === 'Willing' && s.strength === 'Strong').length}</b></span><span><i className="legend-dot blue-dot" />Medium interest <b>{allStudents.filter((s) => s.interest === 'Willing' && s.strength === 'Medium').length}</b></span><span><i className="legend-dot amber-dot" />Weak interest <b>{allStudents.filter((s) => s.interest === 'Willing' && s.strength === 'Weak').length}</b></span></div>}
      {callMessage && <div className="alert alert-success" role="status">{callMessage}</div>}
      <div className="table-scroll"><table className="data-table students-table"><thead><tr><th>STUDENT</th><th>CLASS</th><th>CALL STATUS</th><th>INTEREST</th><th>STRENGTH</th><th>LAST CALL</th><th>ATTEMPTS</th>{page === 'Follow-ups' && <th>CALLBACK</th>}<th /></tr></thead><tbody>{rows.map((student) => <tr key={student.id} className="clickable-row" onClick={() => onStudent(student)}><td><div className="student-cell"><span className="avatar avatar-table">{initials(student.name)}</span><span><strong>{student.name}</strong><small>{student.phone}</small></span></div></td><td>{student.className}</td><td><span className={`pill pill-${statusClass(student.callStatus)}`}>{student.callStatus}</span></td><td><span className={`pill pill-${statusClass(student.interest)}`}>{student.interest}</span></td><td>{student.strength !== '—' ? <span className={`strength-label strength-${statusClass(student.strength)}`}><i />{student.strength}</span> : <span className="empty-cell">—</span>}</td><td>{displayDate(student.lastCall)}</td><td>{student.attempts}</td>{page === 'Follow-ups' && <td onClick={(event) => event.stopPropagation()}><select className="followup-select" value={followupStatus[student.id] ?? student.followUpStatus ?? 'Open'} onChange={(event) => onFollowupStatusChange(student.id, event.target.value as FollowUpStatus)}><option>Open</option><option>Scheduled</option><option>Completed</option></select></td>}      <td><div className="row-actions"><button className="button button-secondary button-small" disabled={student.isDemo || callingId === student.id} onClick={(event) => { event.stopPropagation(); void handleCall(student) }}><PhoneCall size={14} />{callingId === student.id ? 'Calling…' : 'Call'}</button><button className="subtle-icon row-more" onClick={(event) => { event.stopPropagation(); onStudent(student) }} aria-label={`View ${student.name}`}><ChevronRight size={16} /></button></div></td></tr>)}</tbody></table></div>{rows.length === 0 && <EmptyState title="No students found" text="Try changing your search or filters." />}<div className="table-footer"><span>Showing {rows.length} of {allStudents.length} students</span><div><button className="page-button" disabled><ChevronLeft size={15} /></button><button className="page-button page-current">1</button><button className="page-button" disabled><ChevronRight size={15} /></button></div></div></div></div>
}

function CallHistoryPage({ calls, query, setQuery, dateFilter, setDateFilter, onStudent }: { calls: (Student['calls'][number] & { student: Student })[]; query: string; setQuery: (value: string) => void; dateFilter: string; setDateFilter: (value: string) => void; onStudent: (student: Student) => void }) {
  const [outcomeFilter, setOutcomeFilter] = useState('All outcomes')
  const [interestFilter, setInterestFilter] = useState('All interest')
  const filtered = calls.filter((call) => {
    const matchesText = !query || [call.student.name, call.student.phone, call.id].some((item) => item.toLowerCase().includes(query.toLowerCase()))
    const matchesOutcome = outcomeFilter === 'All outcomes' || call.outcome === outcomeFilter
    const matchesInterest = interestFilter === 'All interest' || call.student.interest === interestFilter
    const callDate = parseDate(call.date)
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const ageInDays = (today.getTime() - callDate.getTime()) / 86_400_000
    const matchesDate = dateFilter === 'All time' || (
      !Number.isNaN(callDate.getTime()) &&
      (dateFilter === 'Today' ? ageInDays >= 0 && ageInDays < 1 :
        dateFilter === 'Last 7 days' ? ageInDays >= 0 && ageInDays < 7 :
          ageInDays >= 0 && ageInDays < 30)
    )
    return matchesText && matchesOutcome && matchesInterest && matchesDate
  })
  return <div className="page-content"><div className="panel table-panel"><div className="table-toolbar"><div><h2>Outbound call log</h2><p>{filtered.length} call records</p></div><div className="table-controls"><label className="search-field"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search student or phone" /></label><label className="filter-select"><CalendarDays size={15} /><select value={dateFilter} onChange={(event) => setDateFilter(event.target.value)}><option>All time</option><option>Today</option><option>Last 7 days</option><option>Last 30 days</option></select></label><label className="filter-select"><Filter size={15} /><select value={outcomeFilter} onChange={(event) => setOutcomeFilter(event.target.value)}><option>All outcomes</option>{(['Completed', 'Unanswered', 'Busy', 'Failed'] as CallState[]).map((value) => <option key={value}>{value}</option>)}</select></label><label className="filter-select"><select value={interestFilter} onChange={(event) => setInterestFilter(event.target.value)}><option>All interest</option><option>Willing</option><option>Not willing</option><option>Follow-up</option><option>Undetermined</option></select></label></div></div><div className="table-scroll"><table className="data-table calls-table"><thead><tr><th>STUDENT</th><th>DATE & TIME</th><th>DURATION</th><th>OUTCOME</th><th>INTEREST</th><th>STRENGTH</th><th>RECORDING</th><th /></tr></thead><tbody>{filtered.map((call) => <tr key={call.id} className="clickable-row" onClick={() => onStudent(call.student)}><td><div className="student-cell"><span className="avatar avatar-table">{initials(call.student.name)}</span><span><strong>{call.student.name}</strong><small>{call.student.phone}</small></span></div></td><td>{displayDate(call.date)}</td><td>{call.duration}</td><td><span className={`pill pill-${statusClass(call.outcome)}`}>{call.outcome}</span></td><td><span className={`pill pill-${statusClass(call.student.interest)}`}>{call.student.interest}</span></td><td>{call.student.strength}</td><td><span className="recording-unavailable"><Headphones size={14} />{call.recording ? 'Reference available' : 'Unavailable'}</span></td><td><button className="subtle-icon row-more" aria-label="View call details" onClick={(event) => { event.stopPropagation(); onStudent(call.student) }}><ChevronRight size={16} /></button></td></tr>)}</tbody></table></div>{filtered.length === 0 && <EmptyState title="No calls match" text="Adjust your search or filters and try again." />}<div className="table-footer"><span>Showing {filtered.length} of {calls.length} call records</span><div><button className="page-button" disabled><ChevronLeft size={15} /></button><button className="page-button page-current">1</button><button className="page-button" disabled><ChevronRight size={15} /></button></div></div></div><div className="call-privacy-note"><Shield size={15} /><span>No recording storage integration is connected. Recording links must be issued by an authenticated backend before playback or download.</span></div></div>
}

function StudentModal({ student, onClose, onUpdate, onCall }: { student: Student; onClose: () => void; onUpdate: (student: Student) => Promise<void>; onCall: (student: Student) => Promise<unknown> }) {
  const [activeTab, setActiveTab] = useState('Overview')
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)
  const [updateError, setUpdateError] = useState('')
  const [calling, setCalling] = useState(false)
  const [callMessage, setCallMessage] = useState('')
  const handleCall = async () => {
    setCalling(true)
    setCallMessage('')
    try {
      await onCall(student)
      setCallMessage('Call request accepted by the telephony backend.')
    } catch (error) {
      setCallMessage(error instanceof Error ? error.message : 'Call request failed.')
    } finally {
      setCalling(false)
    }
  }
  const updateClassification = async (updates: Partial<Pick<Student, 'interest' | 'strength'>>) => {
    const updated = { ...student, ...updates }
    setSaving(true)
    setUpdateError('')
    try {
      await onUpdate(updated)
      setSaved(true)
      window.setTimeout(() => setSaved(false), 1800)
    } catch (error) {
      setUpdateError(error instanceof Error ? error.message : 'Classification could not be saved.')
    } finally {
      setSaving(false)
    }
  }
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}><section className="student-modal" role="dialog" aria-modal="true" aria-label={`${student.name} profile`}><div className="modal-header"><button className="back-button" onClick={onClose}><ArrowLeft size={16} />Back to students</button><button className="subtle-icon" onClick={onClose} aria-label="Close student details"><X size={18} /></button></div><div className="student-profile-heading"><div className="avatar avatar-profile">{initials(student.name)}</div><div className="profile-heading-copy"><div><h2>{student.name}</h2><span className={`pill pill-${statusClass(student.interest)}`}>{student.interest}</span></div><p>{student.phone} <span>·</span> {student.className}</p></div>  <div><button className="button button-secondary profile-call-button" onClick={() => void handleCall()} disabled={calling || student.isDemo}><PhoneCall size={15} />{calling ? 'Calling…' : 'Call student'}</button>{callMessage && <small className="call-message" role="status">{callMessage}</small>}</div></div><div className="profile-tabs">{['Overview', 'Call history', 'Student data'].map((tab) => <button key={tab} onClick={() => setActiveTab(tab)} className={activeTab === tab ? 'tab-active' : ''}>{tab}{tab === 'Call history' && <span className="tab-count">{student.calls.length}</span>}</button>)}</div>
      <div className="modal-content">{activeTab === 'Overview' && <><div className="profile-columns"><div className="profile-main-column"><section className="detail-section"><div className="section-title"><div><h3>AI call analysis</h3><p>Latest conversation insight</p></div><span className="ai-label"><Sparkles size={13} />AI summary</span></div><div className="summary-box">{student.summary || 'No AI call summary is available yet.'}</div><div className="analysis-grid"><div><span>Interest strength</span><strong className={`strength-label strength-${statusClass(student.strength)}`}><i />{student.strength}</strong></div><div><span>Last call</span><strong>{displayDate(student.lastCall)}</strong></div><div><span>Call attempts</span><strong>{student.attempts}</strong></div><div><span>Recommended action</span><strong>{student.interest === 'Follow-up' ? 'Schedule a callback' : student.interest === 'Willing' ? 'Share admission details' : student.interest === 'Not willing' ? 'Respect opt-out' : 'Retry when permitted'}</strong></div></div></section><section className="detail-section"><div className="section-title"><div><h3>Questions & concerns</h3><p>Topics raised during calls</p></div></div>{student.questions.length || student.concerns.length ? <><div className="topic-list">{student.questions.map((question) => <span className="topic-chip" key={question}><CircleHelp size={13} />{question}</span>)}</div><div className="concern-list">{student.concerns.map((concern) => <span key={concern}>{concern}</span>)}</div></> : <div className="no-data-inline">No questions or concerns recorded.</div>}</section><section className="detail-section"><div className="section-title"><div><h3>Recent call</h3><p>Audio and transcript are associated with each call record.</p></div></div>{student.calls.length ? <CallCard call={student.calls[0]} /> : <div className="recording-empty"><Headphones size={18} /><div><strong>No calls yet</strong><small>A call recording and transcript will appear here after a connected call.</small></div></div>}</section></div><aside className="profile-side-column"><section className="detail-section student-info-section"><h3>Student information</h3><InfoPair label="Student ID" value={student.id} /><InfoPair label="Phone number" value={student.phone} /><InfoPair label="Parent / guardian" value={student.parent || 'Not provided'} /><InfoPair label="Class / course" value={student.className} /><InfoPair label="Last call" value={displayDate(student.lastCall)} /></section><section className="detail-section"><div className="section-title"><div><h3>Classification</h3><p>Correct an AI suggestion if needed</p></div></div><label className="class-select-label">Interest status<select disabled={saving} value={student.interest} onChange={(event) => { void updateClassification({ interest: event.target.value as Interest }) }}><option>Willing</option><option>Not willing</option><option>Follow-up</option><option>Undetermined</option></select></label><label className="class-select-label">Interest strength<select disabled={saving} value={student.strength} onChange={(event) => { void updateClassification({ strength: event.target.value as Student['strength'] }) }}><option>Strong</option><option>Medium</option><option>Weak</option><option value="—">Undetermined</option></select></label>{saving && <span className="saved-state">Saving classification…</span>}{saved && <span className="saved-state"><Check size={13} />Classification updated</span>}{updateError && <div className="no-data-inline">{updateError}</div>}</section>{student.callback && <section className="callback-card"><CalendarDays size={16} /><div><strong>Callback requested</strong><span>{student.callback}</span></div></section>}</aside></div></>}
        {activeTab === 'Call history' && <div className="full-call-list">{student.calls.length ? student.calls.map((call) => <CallCard call={call} key={call.id} expanded />) : <EmptyState title="No call history yet" text="Call attempts will appear here once they are made." />}</div>}
        {activeTab === 'Student data' && <section className="detail-section uploaded-data-section"><div className="section-title"><div><h3>Uploaded spreadsheet data</h3><p>Information imported from the student list</p></div></div><InfoPair label="Student ID" value={student.id} /><InfoPair label="Student name" value={student.name} /><InfoPair label="Phone number" value={student.phone} /><InfoPair label="Parent / guardian" value={student.parent || 'Not provided'} /><InfoPair label="Class / course" value={student.className} /><InfoPair label="Import status" value="In workspace" /></section>}</div>
    </section></div>
}

function InfoPair({ label, value }: { label: string; value: string }) {
  return <div className="info-pair"><span>{label}</span><strong>{value}</strong></div>
}

function CallCard({ call, expanded = false }: { call: Student['calls'][number]; expanded?: boolean }) {
  const [transcriptOpen, setTranscriptOpen] = useState(false)
  return <article className="call-card"><div className="call-card-heading"><div className="call-card-icon"><Phone size={15} /></div><div><strong>{displayDate(call.date)}</strong><small>{call.id} · {call.duration}</small></div><span className={`pill pill-${statusClass(call.outcome)}`}>{call.outcome}</span></div><p>{call.summary}</p><div className="audio-unavailable"><button className="audio-play-disabled" disabled aria-label="Recording unavailable"><Play size={13} /></button><div className="audio-track"><strong>Recording unavailable</strong><span>Audio recording has not been attached to this prototype record.</span></div><button className="subtle-icon" disabled aria-label="Download unavailable"><Download size={15} /></button></div>{call.transcript ? <><button className="transcript-toggle" onClick={() => setTranscriptOpen((open) => !open)}>{transcriptOpen ? 'Hide transcript' : 'View transcript'}<ChevronDown size={14} className={transcriptOpen ? 'rotate-icon' : ''} /></button>{transcriptOpen && <pre className="transcript-text">{call.transcript}</pre>}</> : <div className="transcript-unavailable">Transcript unavailable for this call.</div>}{expanded && <div className="call-card-id"><span>Call reference</span><strong>{call.id}</strong></div>}</article>
}

function CampaignModal({ name, setName, retries, setRetries, callLimit, setCallLimit, lists, selectedList, setSelectedList, onClose, onCreate, onUpload }: {
  name: string
  setName: (name: string) => void
  retries: string
  setRetries: (retries: string) => void
  callLimit: string
  setCallLimit: (callLimit: string) => void
  lists: { name: string; count: number }[]
  selectedList: string
  setSelectedList: (list: string) => void
  onClose: () => void
  onCreate: () => void
  onUpload: () => void
}) {
  const selectedCount = lists.find((list) => list.name === selectedList)?.count ?? 0
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}><section className="small-modal" role="dialog" aria-modal="true" aria-label="Create campaign draft"><div className="modal-header"><div><h2>Create a campaign draft</h2><p>Prepare an outbound admissions calling list.</p></div><button className="subtle-icon" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
    <label className="form-field">Campaign name<input value={name} onChange={(event) => setName(event.target.value)} placeholder="Enter a campaign name" autoFocus /></label>
    {lists.length ? <><label className="form-field">Imported student list<select value={selectedList} onChange={(event) => setSelectedList(event.target.value)}>{lists.map((list) => <option value={list.name} key={list.name}>{list.name} ({list.count})</option>)}</select></label><div className="campaign-audience"><Users size={17} /><span><strong>{selectedCount} students in this list</strong><small>Draft only; no calls will be placed.</small></span></div></> : <div className="no-data-inline">Import a student spreadsheet before creating a campaign draft. <button className="text-button" onClick={onUpload}>Upload a list</button></div>}
    <label className="form-field">Calls to place (campaign limit)<input type="number" min="1" max={selectedCount || undefined} value={callLimit} onChange={(event) => setCallLimit(event.target.value)} /><small>The campaign will start only this many eligible students, even if the list contains more.</small></label>
    <label className="form-field">Maximum retry attempts<select value={retries} onChange={(event) => setRetries(event.target.value)}><option value="0">No retries</option><option value="1">1 retry</option><option value="2">2 retries</option><option value="3">3 retries</option></select><small>This value is saved on the draft only; calling rules are not configured.</small></label>
    <div className="modal-safety"><Shield size={14} />Creating a draft does not start a campaign or place calls.</div><div className="modal-actions"><button className="button button-secondary" onClick={onClose}>Cancel</button><button className="button button-primary" onClick={onCreate} disabled={!name.trim() || !selectedList || selectedCount === 0 || Number(callLimit) < 1 || Number(callLimit) > selectedCount}><Plus size={15} />Create draft</button></div></section></div>
}

function ReportsPage({ onExport, message, clearMessage, campaigns }: { onExport: (kind: string) => void; message: string; clearMessage: () => void; campaigns: typeof initialCampaigns }) {
  const exports = [{ name: 'All students', detail: 'Student details, call status and interest classification', icon: Users }, { name: 'Interested students', detail: 'Interested leads with AI summaries and call-back details', icon: CheckCircle2 }, { name: 'Not interested', detail: 'Declined students and opt-out records', icon: XCircle }, { name: 'Follow-ups', detail: 'Callback requests and their latest status', icon: CalendarDays }, { name: 'Call history', detail: 'Complete call log with classifications and durations', icon: PhoneCall }, { name: 'Campaign performance', detail: 'Campaign progress and outcomes', icon: Activity }]
  return <div className="page-content"><section className="panel report-filter-panel"><div className="report-filter-copy"><span className="report-filter-icon"><SlidersHorizontal size={17} /></span><div><h2>Filter your report</h2><p>Choose an optional time range or campaign before exporting.</p></div></div><div className="report-filters"><label><span>Date range</span><select><option>All time</option><option>Today</option><option>Last 7 days</option><option>Last 30 days</option><option>This month</option></select></label><label><span>Campaign</span><select><option>All campaigns</option>{campaigns.map((campaign) => <option key={campaign.id}>{campaign.name}</option>)}</select></label><label><span>Call outcome</span><select><option>All outcomes</option><option>Completed</option><option>Unanswered</option><option>Failed</option></select></label></div></section><div className="report-grid">{exports.map(({ name, detail, icon: Icon }) => <section className="panel export-card" key={name}><span className="export-icon"><Icon size={19} /></span><div><h3>{name}</h3><p>{detail}</p></div><button className="button button-secondary button-small" onClick={() => onExport(name)}><ArrowDownToLine size={14} />Excel</button></section>)}</div>{message && <div className="alert alert-success export-message"><CheckCircle2 size={16} />{message}<button className="subtle-icon" onClick={clearMessage} aria-label="Dismiss"><X size={15} /></button></div>}<div className="export-note"><Shield size={16} /><span><strong>Handle exported files with care.</strong> Exports may include personal student information. Store and share them only with authorised staff.</span></div></div>
}

function SettingsPage({ persistent }: { persistent: boolean }) {
  return <div className="page-content settings-layout"><section className="panel settings-panel"><PanelHeading title="Workspace profile" sub="Workspace information for this dashboard" /><div className="setting-row"><div><strong>Workspace</strong><small>Workspace name</small></div><span>Voxora</span></div><div className="setting-row"><div><strong>Location</strong><small>Workspace location</small></div><span>Guntur, Andhra Pradesh, India</span></div><p className="disabled-hint">Profile settings are not connected to a database and cannot be changed here.</p></section><section className="panel settings-panel"><PanelHeading title="Calling preferences" sub="No calling policies have been configured." /><div className="no-data-inline">Outbound calling is not connected. Permitted hours, retry policy and opt-out enforcement must be configured in the calling backend before launch.</div></section><section className="panel settings-panel security-panel"><Shield size={19} /><div><h3>Student data protection</h3><p>{persistent ? 'Student data and classifications are stored in Neon and served through a Clerk-authenticated API. Recording access remains unavailable until private R2 signing is connected.' : 'In prototype mode, student data stays in this browser session. Production access to phone numbers, transcripts and recordings must be enforced by authenticated APIs.'}</p></div></section></div>
}

function OwnerDashboard({ students, campaigns, authenticated, persistent }: { students: Student[]; campaigns: typeof initialCampaigns; authenticated: boolean; persistent: boolean }) {
  const calls = students.flatMap((student) => student.calls)
  const recordings = calls.filter((call) => Boolean(call.recording)).length
  return <div className="page-content owner-page">
    <div className="owner-banner"><span className="owner-shield"><Shield size={18} /></span><div><strong>Owner-only platform overview</strong><span>This prototype does not report live infrastructure, usage or billing data. Enforce owner access in backend APIs too.</span></div></div>
    <div className="metrics-grid owner-metrics">
      <MetricCard title={persistent ? 'Students stored' : 'Students in session'} value={students.length} note={persistent ? 'Current Neon records' : 'Browser session only'} icon={Users} tone="green" />
      <MetricCard title="Campaign drafts" value={campaigns.length} note={persistent ? 'Saved in Neon; not sent' : 'Not sent to a calling service'} icon={PhoneCall} tone="blue" />
      <MetricCard title="Call records" value={calls.length || null} note={calls.length ? 'Available in this session' : 'No call records available'} icon={Activity} tone="purple" />
      <MetricCard title="Recordings" value={recordings || null} note={recordings ? 'References in this session' : 'No recording references available'} icon={CloudUpload} tone="red" />
    </div>
    <div className="owner-grid">
      <section className="panel"><PanelHeading title="Client overview" sub="Voxora · Guntur, Andhra Pradesh" /><div className="client-overview"><div className="client-logo">V</div><div><h3>Voxora</h3><p>Admissions workspace</p></div></div><div className="owner-stat-grid"><div><span>Students in session</span><strong>{students.length}</strong></div><div><span>Campaign drafts</span><strong>{campaigns.length}</strong></div><div><span>Call records</span><strong>{calls.length}</strong></div></div></section>
      <section className="panel"><PanelHeading title="Integration setup" sub="Only verified connection status is shown." />{[{ name: 'Clerk', status: authenticated ? 'Authentication active for this session' : 'Not configured for this session' }, { name: 'Neon Postgres', status: persistent ? 'Connected through the authenticated API' : 'Not connected to this frontend' }, ...['Cloudflare R2', 'Dograh / VoiceLink', 'n8n'].map((name) => ({ name, status: 'Not connected to this frontend' }))].map((service) => <div className="service-status" key={service.name}><span className={`service-indicator ${service.status.startsWith('Not ') ? 'service-indicator-off' : ''}`}><i /></span><div><strong>{service.name}</strong><small>{service.status}</small></div></div>)}</section>
      <section className="panel"><PanelHeading title="Usage & billing" sub="Usage and subscription data are unavailable." /><EmptyState title="No billing data" text="Connect a billing and usage source to display verified account data." /></section>
      <section className="panel system-issues"><PanelHeading title="System events" sub="No event source is connected." /><EmptyState title="No system events" text="Events will appear here after a verified monitoring source is connected." /></section>
    </div>
  </div>
}

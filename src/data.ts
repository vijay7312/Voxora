export type Interest = 'Willing' | 'Not willing' | 'Follow-up' | 'Undetermined'
export type Strength = 'Strong' | 'Medium' | 'Weak' | '—'
export type CallState = 'Completed' | 'Pending' | 'Unanswered' | 'Failed' | 'Busy' | 'Not called'
export type CampaignState = 'Draft'
export type FollowUpStatus = 'Open' | 'Scheduled' | 'Completed'

export type CallRecord = {
  id: string
  date: string
  duration: string
  outcome: CallState
  summary: string
  recording?: string
  transcript?: string
}

export type Student = {
  id: string
  name: string
  phone: string
  isDemo?: boolean
  className: string
  parent: string
  sourceList?: string
  callStatus: CallState
  interest: Interest
  strength: Strength
  lastCall: string
  attempts: number
  summary: string
  questions: string[]
  concerns: string[]
  callback?: string
  followUpReason?: string
  followUpStatus?: FollowUpStatus
  calls: CallRecord[]
}

export type Campaign = {
  id: string
  name: string
  list: string
  status: CampaignState
  total: number
  retries: number
  callLimit: number
}

export const initialStudents: Student[] = []
export const initialCampaigns: Campaign[] = []

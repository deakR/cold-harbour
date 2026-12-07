export type JobRow = {
  jobId: string
  status: string
  acceptedAt: string
  inputSample?: string
}

export type JobDetail = {
  jobId: string
  status: string
  originalInput?: string
  result?: unknown
  signature?: string
  signingKeyId?: string
  tenantId?: string
}

export type SentinelNode = {
  nodeId: string
  lastSeen: string
  policyVersion: number
  counts: Record<string, number>
  held: number
  dropped: number
  failOpen: number
}

export const demoJobs: JobRow[] = [
  {
    jobId: 'ch-job-8f2a1b94',
    status: 'COMPLETED',
    acceptedAt: new Date(Date.now() - 1000 * 60 * 12).toISOString(),
    inputSample: 'Please contact support at alice.smith@example.com or direct dial 415-555-0199 for verification.',
  },
  {
    jobId: 'ch-job-4c91e088',
    status: 'COMPLETED',
    acceptedAt: new Date(Date.now() - 1000 * 60 * 45).toISOString(),
    inputSample: 'Applicant records: Primary SSN 987-65-4321, Tax ID PAN ABCDE1234F verified on entry.',
  },
  {
    jobId: 'ch-job-99a32c71',
    status: 'COMPLETED',
    acceptedAt: new Date(Date.now() - 1000 * 60 * 120).toISOString(),
    inputSample: '{"document":{"email":"admin@corp.internal","department":"Security"},"fields":["email"]}',
  },
  {
    jobId: 'ch-job-11b93f05',
    status: 'QUEUED',
    acceptedAt: new Date(Date.now() - 1000 * 20).toISOString(),
    inputSample: 'Customer batch export: 200 raw notification logs pending worker dispatch.',
  },
]

export const demoDetails: Record<string, JobDetail> = {
  'ch-job-8f2a1b94': {
    jobId: 'ch-job-8f2a1b94',
    status: 'COMPLETED',
    originalInput: 'Please contact support at alice.smith@example.com or direct dial 415-555-0199 for verification.',
    result: {
      redactedText: 'Please contact support at [EMAIL_REDACTED] or direct dial [PHONE_REDACTED] for verification.',
      counts: { emailsRedacted: 1, phonesRedacted: 1, ssnRedacted: 0 },
      policyVersion: 2,
    },
    signature: '7H8zVw8s9K1p...B6c9A1= (Ed25519 verified)',
    signingKeyId: 'ed25519-key-prod-01',
    tenantId: 'tenant-demo-corp',
  },
  'ch-job-4c91e088': {
    jobId: 'ch-job-4c91e088',
    status: 'COMPLETED',
    originalInput: 'Applicant records: Primary SSN 987-65-4321, Tax ID PAN ABCDE1234F verified on entry.',
    result: {
      redactedText: 'Applicant records: Primary SSN [SSN_REDACTED], Tax ID PAN [PAN_REDACTED] verified on entry.',
      counts: { emailsRedacted: 0, phonesRedacted: 0, ssnRedacted: 1 },
      policyVersion: 2,
    },
    signature: '5N3kLm2p7Q4v...X9m2P0= (Ed25519 verified)',
    signingKeyId: 'ed25519-key-prod-01',
    tenantId: 'tenant-demo-corp',
  },
  'ch-job-99a32c71': {
    jobId: 'ch-job-99a32c71',
    status: 'COMPLETED',
    originalInput: '{"document":{"email":"admin@corp.internal","department":"Security"},"fields":["email"]}',
    result: {
      document: {
        email: '[MASKED]',
        department: 'Security',
      },
    },
    signature: '1A9bCd4e5F6g...Z8y7X6= (Ed25519 verified)',
    signingKeyId: 'ed25519-key-prod-01',
    tenantId: 'tenant-demo-corp',
  },
  'ch-job-11b93f05': {
    jobId: 'ch-job-11b93f05',
    status: 'QUEUED',
    originalInput: 'Customer batch export: 200 raw notification logs pending worker dispatch.',
    result: undefined,
  },
}

export const demoNodes: SentinelNode[] = [
  {
    nodeId: 'sentinel-prod-api-01',
    lastSeen: '3s ago',
    policyVersion: 2,
    counts: { email: 4120, phone_us: 382, ssn: 14, pan: 2 },
    held: 3,
    dropped: 0,
    failOpen: 0,
  },
  {
    nodeId: 'sentinel-prod-worker-02',
    lastSeen: '12s ago',
    policyVersion: 2,
    counts: { email: 1840, phone_us: 95, ssn: 0 },
    held: 1,
    dropped: 0,
    failOpen: 0,
  },
  {
    nodeId: 'sentinel-edge-ingress-03',
    lastSeen: '1s ago',
    policyVersion: 2,
    counts: { email: 9240, phone_us: 1102, ssn: 68, pan: 12 },
    held: 8,
    dropped: 0,
    failOpen: 0,
  },
]

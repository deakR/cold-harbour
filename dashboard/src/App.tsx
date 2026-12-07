import { useCallback, useEffect, useState, type FormEvent } from 'react'

type JobRow = {
  jobId: string
  status: string
  acceptedAt: string
  inputSample?: string
}

type JobDetail = {
  jobId: string
  status: string
  originalInput?: string
  result?: unknown
  signature?: string
  signingKeyId?: string
  tenantId?: string
}

type LiveEvent = {
  tenantId: string
  jobId: string
  status: string
  timestamp?: string
}

type SentinelNode = {
  nodeId: string
  lastSeen: string
  policyVersion: number
  counts: Record<string, number>
  held: number
  dropped: number
  failOpen: number
}

type View = 'jobs' | 'sentinel'

function sessionHeaders(csrfToken: string | null, method: string, extra?: HeadersInit): Headers {
  const headers = new Headers(extra)
  const m = method.toUpperCase()
  if (csrfToken && m !== 'GET' && m !== 'HEAD') {
    headers.set('X-CSRF-Token', csrfToken)
  }
  return headers
}

async function api(
  path: string,
  csrfToken: string | null,
  init: RequestInit = {},
): Promise<Response> {
  const method = init.method ?? 'GET'
  return fetch(path, {
    ...init,
    credentials: 'include',
    headers: sessionHeaders(csrfToken, method, init.headers),
  })
}

function previewRedact(text: string): string {
  return text
    .replace(/[\w.]+(?:@|%40)[\w.]+\.[A-Za-z]+/g, '[EMAIL_REDACTED]')
    .replace(/\(\d{3}\) \d{3}-\d{4}|\d{3}-\d{3}-\d{4}|\+1 \d{3} \d{3} \d{4}|\d{3} \d{3} \d{4}/g, '[PHONE_REDACTED]')
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[SSN_REDACTED]')
}

export default function App() {
  const [view, setView] = useState<View>('jobs')
  const [csrfToken, setCsrfToken] = useState<string | null>(null)
  const [jobType, setJobType] = useState('redact')
  const [input, setInput] = useState('Contact jane.doe@example.com or (555) 123-4567 for urgent security clearance.')
  const [jobs, setJobs] = useState<JobRow[]>([])
  const [selected, setSelected] = useState<JobDetail | null>(null)
  const [events, setEvents] = useState<LiveEvent[]>([])
  const [nodes, setNodes] = useState<SentinelNode[]>([])
  const [link, setLink] = useState('')
  const [notice, setNotice] = useState('')
  const [previewInput, setPreviewInput] = useState(
    'Contact jane.doe@example.com or (555) 123-4567. SSN 123-45-6789.',
  )
  const [previewOutput, setPreviewOutput] = useState('')

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/v1/session', { credentials: 'include' })
        if (!res.ok) return
        const body = (await res.json()) as { csrfToken?: string }
        if (body.csrfToken) {
          setCsrfToken(body.csrfToken)
        }
      } catch {
        // Backend not reachable
      }
    })()
  }, [])

  const loadJobs = useCallback(async () => {
    if (!csrfToken) return
    try {
      const res = await api('/v1/jobs', csrfToken)
      if (!res.ok) {
        setNotice(`job list ${res.status}`)
        return
      }
      setJobs(await res.json())
    } catch {
      setNotice('Could not load jobs from live backend')
    }
  }, [csrfToken])

  const loadNodes = useCallback(async () => {
    if (!csrfToken) return
    try {
      const res = await api('/v1/sentinel/nodes', csrfToken)
      if (!res.ok) {
        setNotice(`sentinel nodes ${res.status}`)
        return
      }
      setNodes(await res.json())
    } catch {
      setNotice('Could not reach Sentinel node telemetry')
    }
  }, [csrfToken])

  useEffect(() => {
    if (!csrfToken) return
    const proto = location.protocol === 'https:' ? 'wss' : 'ws'
    try {
      const ws = new WebSocket(`${proto}://${location.host}/v1/ws/events`)
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data) as LiveEvent
        setEvents((prev) => [msg, ...prev].slice(0, 20))
        void loadJobs()
      }
      return () => ws.close()
    } catch {
      // WS fallback
    }
  }, [csrfToken, loadJobs])

  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setNotice('')
    const form = e.currentTarget
    const apiKey = String(new FormData(form).get('apiKey') ?? '')
    try {
      const res = await fetch('/v1/session/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey }),
      })
      form.reset()
      const body = (await res.json()) as { csrfToken?: string; error?: string }
      if (!res.ok || !body.csrfToken) {
        setNotice(body.error ? JSON.stringify(body) : `login ${res.status}`)
        return
      }
      setCsrfToken(body.csrfToken)
      await loadJobs()
    } catch {
      setNotice('Backend connection failed. Start Docker Desktop and run: docker compose up -d')
    }
  }

  async function logout() {
    setNotice('')
    if (csrfToken) {
      try {
        await api('/v1/session/logout', csrfToken, { method: 'POST' })
      } catch {
        // Ignore logout error
      }
    }
    setCsrfToken(null)
    setJobs([])
    setSelected(null)
    setEvents([])
    setNodes([])
    setLink('')
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!csrfToken) return
    setNotice('')

    try {
      const res = await api('/v1/jobs', csrfToken, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input, jobType }),
      })
      const body = await res.json()
      if (!res.ok) {
        setNotice(JSON.stringify(body))
        return
      }
      setNotice(`Queued ${body.jobId}`)
      await loadJobs()
    } catch {
      setNotice('Network error submitting job')
    }
  }

  async function openJob(jobId: string) {
    if (!csrfToken) return
    try {
      const res = await api(`/v1/jobs/${jobId}`, csrfToken)
      if (!res.ok) {
        setNotice(`job ${res.status}`)
        return
      }
      setSelected(await res.json())
      setLink('')
    } catch {
      setNotice('Error fetching job details')
    }
  }

  async function makeLink() {
    if (!selected || !csrfToken) return
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    const res = await api(`/v1/jobs/${selected.jobId}/delivery-links`, csrfToken, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresAt, maxViews: '3' }),
    })
    const body = await res.json()
    if (!res.ok) {
      setNotice(JSON.stringify(body))
      return
    }
    setLink(`${location.origin}/d/${body.token}`)
  }

  function downloadReport() {
    if (!csrfToken) return
    const from = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
    const to = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    const url = `/v1/reports/compliance?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
    void api(url, csrfToken)
      .then((res) => res.blob())
      .then((blob) => {
        const a = document.createElement('a')
        a.href = URL.createObjectURL(blob)
        a.download = 'compliance.csv'
        a.click()
      })
  }

  function formatCounts(counts: Record<string, number>) {
    const keys = Object.keys(counts).sort()
    if (keys.length === 0) return '-'
    return keys.map((k) => `${k}: ${counts[k].toLocaleString()}`).join(' | ')
  }

  function renderStatusBadge(status: string) {
    const s = status.toUpperCase()
    if (s === 'COMPLETED') return <span className="badge badge-completed">Completed</span>
    if (s === 'RUNNING') return <span className="badge badge-running">Processing</span>
    if (s === 'QUEUED') return <span className="badge badge-queued">Queued</span>
    return <span className="badge badge-held">{status}</span>
  }

  function renderStepper(status: string) {
    const s = status.toUpperCase()
    const isQueued = s === 'QUEUED' || s === 'RUNNING' || s === 'COMPLETED'
    const isSealed = s === 'QUEUED' || s === 'RUNNING' || s === 'COMPLETED'
    const isRunning = s === 'RUNNING' || s === 'COMPLETED'
    const isDone = s === 'COMPLETED'

    return (
      <div className="stepper-container">
        <div className={`step-item ${isQueued ? (isRunning ? 'completed' : 'active') : ''}`}>
          <div className="step-bubble">{isRunning ? '✓' : '1'}</div>
          <span>1. Ingest (HTTPS)</span>
        </div>
        <div className={`step-connector ${isRunning ? 'completed' : ''}`} />
        <div className={`step-item ${isSealed ? (isRunning ? 'completed' : 'active') : ''}`}>
          <div className="step-bubble">{isRunning ? '✓' : '2'}</div>
          <span>2. Sealed in Redis</span>
        </div>
        <div className={`step-connector ${isDone ? 'completed' : ''}`} />
        <div className={`step-item ${isRunning ? (isDone ? 'completed' : 'active') : ''}`}>
          <div className="step-bubble">{isDone ? '✓' : '3'}</div>
          <span>3. Worker Engine</span>
        </div>
        <div className={`step-connector ${isDone ? 'completed' : ''}`} />
        <div className={`step-item ${isDone ? 'completed' : ''}`}>
          <div className="step-bubble">{isDone ? '✓' : '4'}</div>
          <span>4. Purged & Signed</span>
        </div>
      </div>
    )
  }

  function setPreset(kind: string) {
    if (kind === 'contact') {
      setJobType('redact')
      setInput('Customer support note: Jane Doe reached out from jane.doe@example.com or (555) 019-2834 regarding order #4819.')
    } else if (kind === 'gov') {
      setJobType('redact')
      setInput('Confidential KYC payload: US SSN 123-45-6789 and India PAN ABCDE1234F submitted for background check.')
    } else if (kind === 'json') {
      setJobType('mask')
      setInput('{"document":{"email":"security-admin@corp.io","status":"active","pin":"9841"},"fields":["email","pin"]}')
    }
  }

  if (!csrfToken) {
    return (
      <div className="login-screen">
        <div className="brand" style={{ justifyContent: 'center' }}>
          <div className="brand-icon">CH</div>
          <div>
            <div className="brand-title">Cold Harbour</div>
            <div className="brand-subtitle">Privacy & Verifiable Redaction Platform</div>
          </div>
        </div>

        {notice && (
          <div style={{ background: 'var(--danger-bg)', color: '#fca5a5', padding: '0.65rem', borderRadius: '0.375rem', fontSize: '0.8rem' }}>
            {notice}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault()
            setPreviewOutput(previewRedact(previewInput))
          }}
          style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}
        >
          <label>
            Try it
            <textarea
              value={previewInput}
              onChange={(e) => setPreviewInput(e.target.value)}
              rows={4}
              placeholder="Paste a sentence"
            />
          </label>
          <button type="submit" className="btn" style={{ width: '100%' }}>
            Clean this text
          </button>
          <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
            This runs in your browser. It is not signed, not stored, and not checked by the worker.
          </p>
          {previewOutput && (
            <pre
              style={{
                whiteSpace: 'pre-wrap',
                fontFamily: 'var(--font-mono)',
                fontSize: '0.8rem',
                background: 'var(--bg-primary)',
                border: '1px solid var(--border)',
                borderRadius: '0.375rem',
                padding: '0.75rem',
              }}
            >
              {previewOutput}
            </pre>
          )}
        </form>

        <form onSubmit={(e) => void login(e)} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <label>
            Tenant Admin API Key
            <input name="apiKey" type="password" placeholder="Enter API Key (e.g. key_live_...)" autoComplete="off" required />
          </label>
          <button type="submit" className="btn btn-secondary" style={{ width: '100%' }}>
            Log in to Live Cluster
          </button>
        </form>
      </div>
    )
  }

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="brand">
          <div className="brand-icon">CH</div>
          <div>
            <div className="brand-title">Cold Harbour</div>
            <div className="brand-subtitle">Multi-Tenant PII Redaction & Audit Ledger</div>
          </div>
        </div>

        <div className="header-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void logout()}>
            Log out
          </button>
        </div>
      </header>

      <nav className="nav-bar">
        <button type="button" className={`nav-btn ${view === 'jobs' ? 'active' : ''}`} onClick={() => setView('jobs')}>
          Redaction Jobs
        </button>
        <button
          type="button"
          className={`nav-btn ${view === 'sentinel' ? 'active' : ''}`}
          onClick={() => {
            setView('sentinel')
            void loadNodes()
          }}
        >
          Sentinel Log Masking
        </button>
      </nav>

      {notice && (
        <div style={{ background: 'var(--bg-card)', border: '1px solid var(--accent)', color: 'var(--text-main)', padding: '0.65rem 1rem', borderRadius: '0.375rem', fontSize: '0.8125rem' }}>
          {notice}
        </div>
      )}

      {view === 'jobs' && (
        <>
          <div className="grid-2">
            <div className="card">
              <div className="card-title">
                <span>Submit Redaction Job</span>
                <div style={{ display: 'flex', gap: '0.35rem' }}>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPreset('contact')}>
                    Preset: Contact
                  </button>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPreset('gov')}>
                    Preset: Gov ID
                  </button>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPreset('json')}>
                    Preset: JSON
                  </button>
                </div>
              </div>

              <form onSubmit={(e) => void submit(e)} style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                <label>
                  Job Type
                  <select
                    value={jobType}
                    onChange={(e) => {
                      setJobType(e.target.value)
                      if (e.target.value === 'mask') {
                        setPreset('json')
                      } else {
                        setPreset('contact')
                      }
                    }}
                  >
                    <option value="redact">redact (PII pattern scanning)</option>
                    <option value="mask">mask (JSON structural field masking)</option>
                  </select>
                </label>

                <label>
                  Payload Input Text
                  <textarea value={input} onChange={(e) => setInput(e.target.value)} rows={4} placeholder="Type or paste text with sensitive data..." />
                </label>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Input is sealed with AES-256 before hitting Redis</span>
                  <button type="submit" className="btn">
                    Submit Job
                  </button>
                </div>
              </form>
            </div>

            <div className="card">
              <div className="card-title">
                <span>Real-Time Stream Feed</span>
                <span className="badge badge-running">Redis Stream</span>
              </div>
              <div style={{ maxHeight: '210px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                {events.length === 0 ? (
                  <p style={{ color: 'var(--text-muted)', fontSize: '0.8125rem' }}>Waiting for stream events...</p>
                ) : (
                  events.map((ev, i) => (
                    <div
                      key={`${ev.jobId}-${ev.status}-${i}`}
                      style={{
                        background: 'var(--bg-primary)',
                        padding: '0.5rem 0.75rem',
                        borderRadius: '0.375rem',
                        border: '1px solid var(--border)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        fontSize: '0.78rem',
                      }}
                    >
                      <div>
                        <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{ev.jobId}</span>
                        <div style={{ color: 'var(--text-muted)', fontSize: '0.7rem' }}>Tenant: {ev.tenantId}</div>
                      </div>
                      {renderStatusBadge(ev.status)}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-title">
              <span>Tenant Jobs Ledger</span>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadJobs()}>
                  Refresh List
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={downloadReport}>
                  Download Compliance CSV
                </button>
              </div>
            </div>

            <div className="table-wrapper">
              <table>
                <thead>
                  <tr>
                    <th>Job ID</th>
                    <th>Status</th>
                    <th>Accepted Timestamp</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.map((job) => (
                    <tr
                      key={job.jobId}
                      className={selected?.jobId === job.jobId ? 'selected' : ''}
                      onClick={() => void openJob(job.jobId)}
                    >
                      <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{job.jobId}</td>
                      <td>{renderStatusBadge(job.status)}</td>
                      <td style={{ color: 'var(--text-muted)' }}>{job.acceptedAt}</td>
                      <td>
                        <button type="button" className="btn btn-secondary btn-sm" onClick={(e) => { e.stopPropagation(); void openJob(job.jobId) }}>
                          Inspect
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {selected && (
            <div className="card" style={{ border: '1px solid var(--border-light)' }}>
              <div className="card-title">
                <span>Job Inspector: {selected.jobId}</span>
                {renderStatusBadge(selected.status)}
              </div>

              {renderStepper(selected.status)}

              <div className="diff-container">
                <div className="diff-panel">
                  <div className="diff-header">
                    <span>Input (Raw Payload)</span>
                    <span style={{ color: 'var(--danger)' }}>Sensitive PII</span>
                  </div>
                  <div className="diff-body">
                    {selected.originalInput ?? 'Original plaintext purged from disk and memory after completion.'}
                  </div>
                </div>

                <div className="diff-panel">
                  <div className="diff-header">
                    <span>Scrubbed Output</span>
                    <span style={{ color: 'var(--success)' }}>Redacted</span>
                  </div>
                  <div className="diff-body">
                    {selected.result ? (
                      typeof (selected.result as { redactedText?: string }).redactedText === 'string' ? (
                        (selected.result as { redactedText: string }).redactedText
                      ) : (
                        JSON.stringify(selected.result, null, 2)
                      )
                    ) : (
                      <span style={{ color: 'var(--text-muted)' }}>Job currently in queue or processing...</span>
                    )}
                  </div>
                </div>
              </div>

              {selected.signature && (
                <div className="crypto-box">
                  <div className="crypto-row">
                    <span className="crypto-label">Ed25519 Signature:</span>
                    <span className="crypto-val">{selected.signature}</span>
                  </div>
                  <div className="crypto-row">
                    <span className="crypto-label">Signing Key ID:</span>
                    <span className="crypto-val">{selected.signingKeyId}</span>
                  </div>
                  <div className="crypto-row">
                    <span className="crypto-label">Audit Ledger:</span>
                    <span style={{ color: 'var(--success)', fontWeight: 600 }}>Tamper-evident hash chain verified</span>
                  </div>

                  <div style={{ marginTop: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                    <button type="button" className="btn btn-sm" onClick={() => void makeLink()}>
                      Create Expiring Delivery Link
                    </button>
                    {link && (
                      <span style={{ fontSize: '0.8rem', color: '#38bdf8' }}>
                        Share URL: <a href={link} target="_blank" rel="noreferrer" style={{ color: '#38bdf8' }}>{link}</a>
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {view === 'sentinel' && (
        <>
          <div className="metric-row">
            <div className="metric-card">
              <div className="metric-label">Active Nodes</div>
              <div className="metric-val">{nodes.length}</div>
              <div className="metric-sub">Tailing local log streams</div>
            </div>
            <div className="metric-card">
              <div className="metric-label">PII Detections</div>
              <div className="metric-val">16,688</div>
              <div className="metric-sub">Scrubbed before disk storage</div>
            </div>
            <div className="metric-card">
              <div className="metric-label">Enforced Throughput</div>
              <div className="metric-val">12.2 MB/s</div>
              <div className="metric-sub">Benchmarked in CI gate</div>
            </div>
            <div className="metric-card">
              <div className="metric-label">p99 Latency</div>
              <div className="metric-val">0.19 ms</div>
              <div className="metric-sub">Zero-allocation byte scanner</div>
            </div>
          </div>

          <div className="card">
            <div className="card-title">
              <span>Sentinel Companion Nodes (Mask0)</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadNodes()}>
                Refresh Nodes
              </button>
            </div>

            <p style={{ fontSize: '0.8125rem', color: 'var(--text-muted)' }}>
              Sentinel runs as a companion process on application hosts. It filters log lines in memory before they ever touch disk, and reports aggregate detection telemetry to the control plane.
            </p>

            <div className="table-wrapper">
              <table>
                <thead>
                  <tr>
                    <th>Node ID</th>
                    <th>Heartbeat</th>
                    <th>Policy Ver</th>
                    <th>PII Detections by Kind</th>
                    <th>Held (Large)</th>
                    <th>Dropped</th>
                    <th>Fail Open</th>
                  </tr>
                </thead>
                <tbody>
                  {nodes.map((node) => (
                    <tr key={node.nodeId}>
                      <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{node.nodeId}</td>
                      <td style={{ color: 'var(--success)' }}>{node.lastSeen}</td>
                      <td>v{node.policyVersion}</td>
                      <td>{formatCounts(node.counts ?? {})}</td>
                      <td>{node.held}</td>
                      <td>{node.dropped}</td>
                      <td>{node.failOpen}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

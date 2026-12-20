
import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Button, Field, Notice, PageTitle } from '../components/UI.jsx'
import { SeasonalIllustration, SeasonalNote } from '../components/SeasonalIllustrations.jsx'
import { createBackendGroup, joinBackendGroup } from '../services/groups.js'
import { copyText } from '../utils/clipboard.js'

function localCalendarDate(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

export function CreateExchange() {
  const [error, setError] = useState('')
  const [created, setCreated] = useState(null)
  const [copyFeedback, setCopyFeedback] = useState(null)
  const [submitting, setSubmitting] = useState(false)

  async function submit(event) {
    event.preventDefault()
    setError('')
    setCopyFeedback(null)

    const form = new FormData(event.currentTarget)
    const exchangeDate = String(form.get('date'))
    const deadline = String(form.get('deadline') || '')

    if (exchangeDate < localCalendarDate()) {
      return setError('Choose a date today or later.')
    }

    if (deadline && deadline > exchangeDate) {
      return setError('The wishlist deadline must be on or before the exchange date.')
    }

    setSubmitting(true)

    try {
      const group = await createBackendGroup({
        name: String(form.get('name')).trim(),
        description: String(form.get('description')).trim() || null,
        budget: String(form.get('budget')),
        currency: String(form.get('currency')),
        exchange_date: exchangeDate,
        time_zone: 'Asia/Kolkata',
        wishlist_deadline: deadline || null,
      })

      setCreated(group)
    } catch (err) {
      setError(err.message || 'Could not create this exchange. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  async function copyInviteCode() {
    try {
      await copyText(created.inviteCode)
      setCopyFeedback({ tone: 'success', message: 'Invite code copied to clipboard.' })
    } catch (copyError) {
      setCopyFeedback({ tone: 'error', message: copyError.message || 'Could not copy the invite code.' })
    }
  }

  if (created) {
    return (
      <section className="success-card">
        <SeasonalIllustration motif="gift" className="exchange-success-illustration" />
        <span className="eyebrow">THE FUN PART STARTS NOW</span>
        <h1>Your exchange is ready!</h1>
        <p>Share this invite code with your favourite people so they can join.</p>
        <div className="invite-code">{created.inviteCode}</div>
        <small>Invite codes are case-insensitive.</small>
        <div className="success-actions">
          <Link className="button button-primary" to={`/exchange/${created.id}`}>
            View exchange →
          </Link>
          <Button type="button" variant="secondary" onClick={copyInviteCode}>
            Copy invite code
          </Button>
        </div>
        {copyFeedback && <Notice tone={copyFeedback.tone}>{copyFeedback.message}</Notice>}
      </section>
    )
  }

  return (
    <div className="form-page">
      <Link className="back-link" to="/dashboard">← Back to dashboard</Link>
      <PageTitle eyebrow="A NEW LITTLE TRADITION" title="Create an exchange" detail="Set the scene. You can invite everyone as soon as it’s ready." />
      <SeasonalNote motif="pine" className="form-seasonal-note">
        A few thoughtful details set the scene for a lovely exchange.
      </SeasonalNote>
      <div className="form-panel">
        <form className="form-stack" onSubmit={submit}>
          <Field label="Exchange name" name="name" placeholder="e.g. The Morgan Family Christmas" required minLength={3} maxLength={60} />
          <label className="field">
            <span>Description <i>Optional</i></span>
            <textarea name="description" rows="3" placeholder="A note about this year's exchange" maxLength={240} />
          </label>
          <div className="form-row">
            <Field label="Gift budget" name="budget" type="number" placeholder="1500" min="1" max="1000000" required />
            <label className="field">
              <span>Currency</span>
              <select name="currency" defaultValue="INR">
                <option value="INR">INR · Indian Rupee</option>
                <option value="USD">USD · US Dollar</option>
                <option value="GBP">GBP · British Pound</option>
                <option value="EUR">EUR · Euro</option>
                <option value="AUD">AUD · Australian Dollar</option>
              </select>
            </label>
          </div>
          <div className="form-row">
            <Field label="Exchange date" name="date" type="date" required min={localCalendarDate()} />
            <Field label="Wishlist deadline" name="deadline" type="date" min={localCalendarDate()} hint="Optional · choose a date for wishlist suggestions" />
          </div>
          {error && <Notice>{error}</Notice>}
          <Button type="submit" className="button-wide" disabled={submitting}>
            {submitting ? 'Creating your exchange…' : <>Create my exchange <span>↗</span></>}
          </Button>
        </form>
      </div>
    </div>
  )
}

export function JoinExchange() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const inviteCode = searchParams.get('code') || ''
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  async function submit(event) {
    event.preventDefault()
    setError('')

    const code = String(new FormData(event.currentTarget).get('code') || '').trim()

    if (!/^[0-9a-fA-F]{16}$/.test(code)) {
      setError('Please enter the 16-character invite code shared by your organiser.')
      return
    }

    setSubmitting(true)

    try {
      const exchange = await joinBackendGroup(code)
      navigate(`/exchange/${exchange.id}`, { state: { joined: true } })
    } catch (err) {
      setError(err.message || 'Could not join this exchange. Please check your invite code.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="form-page">
      <Link className="back-link" to="/dashboard">← Back to dashboard</Link>
      <PageTitle eyebrow="YOU’RE INVITED" title="Join an exchange" detail="Enter the invite code your organiser shared with you." />
      <SeasonalNote motif="ornament" className="form-seasonal-note">
        One little invite brings the gift circle together.
      </SeasonalNote>
      <div className="form-panel join-panel">
        <SeasonalIllustration motif="candy-cane" className="form-icon-illustration" />
        <form key={inviteCode} className="form-stack" onSubmit={submit}>
          <Field
            label="Invite code"
            name="code"
            placeholder="Enter your 16-character code"
            defaultValue={inviteCode}
            required
            minLength={16}
            maxLength={16}
            autoCapitalize="characters"
          />
          <small className="form-hint">Codes contain 16 letters or numbers and are not case-sensitive.</small>
          {error && <Notice>{error}</Notice>}
          <Button type="submit" className="button-wide" disabled={submitting}>
            {submitting ? 'Joining exchange…' : <>Find my exchange <span>↗</span></>}
          </Button>
        </form>
      </div>
    </div>
  )
}

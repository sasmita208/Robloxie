import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Button, Field, Notice, PageTitle } from '../components/UI.jsx'
import { useAuth } from '../context/useAuth.js'
import { createExchange, joinExchange } from '../services/exchanges.js'

const TODAY = new Date().toISOString().slice(0, 10)

export function CreateExchange() {
  const { user } = useAuth(); const [error, setError] = useState(''); const [created, setCreated] = useState(null)
  function submit(event) {
    event.preventDefault(); setError('')
    const form = new FormData(event.currentTarget)
    const exchangeDate = String(form.get('date'))
    const deadline = String(form.get('deadline') || '')
    if (exchangeDate < TODAY) return setError('Choose a date today or later.')
    if (deadline && deadline > exchangeDate) return setError('The wishlist deadline must be on or before the exchange date.')
    try { setCreated(createExchange({ name: String(form.get('name')).trim(), description: String(form.get('description')).trim(), budget: form.get('budget'), currency: String(form.get('currency')), date: exchangeDate, wishlistDeadline: deadline }, user)) }
    catch (err) { setError(err.message || 'Could not save this exchange. Check your browser storage and try again.') }
  }
  if (created) return <section className="success-card"><div className="success-emblem">✳</div><span className="eyebrow">THE FUN PART STARTS NOW</span><h1>Your exchange is ready!</h1><p>Share this invite code with your favourite people so they can join.</p><div className="invite-code">{created.inviteCode}</div><small>Invite codes are case-insensitive.</small><div className="success-actions"><Link className="button button-primary" to={`/exchange/${created.id}`}>View exchange →</Link><Button variant="secondary" onClick={() => navigator.clipboard?.writeText(created.inviteCode)}>Copy invite code</Button></div></section>
  return <div className="form-page"><Link className="back-link" to="/dashboard">← Back to dashboard</Link><PageTitle eyebrow="A NEW LITTLE TRADITION" title="Create an exchange" detail="Set the scene. You can invite everyone as soon as it’s ready."/><div className="form-panel"><form className="form-stack" onSubmit={submit}><Field label="Exchange name" name="name" placeholder="e.g. The Morgan Family Christmas" required minLength={3} maxLength={60}/><label className="field"><span>Description <i>Optional</i></span><textarea name="description" rows="3" placeholder="A note about this year's exchange" maxLength={240}/></label><div className="form-row"><Field label="Gift budget" name="budget" type="number" placeholder="1500" min="1" max="1000000" required/><label className="field"><span>Currency</span><select name="currency" defaultValue="INR"><option value="INR">INR · Indian Rupee</option><option value="USD">USD · US Dollar</option><option value="GBP">GBP · British Pound</option><option value="EUR">EUR · Euro</option><option value="AUD">AUD · Australian Dollar</option></select></label></div><div className="form-row"><Field label="Exchange date" name="date" type="date" required min={TODAY}/><Field label="Wishlist deadline" name="deadline" type="date" min={TODAY} hint="Optional · wishlist features arrive in a later milestone"/></div>{error && <Notice>{error}</Notice>}<Button type="submit" className="button-wide">Create my exchange <span>↗</span></Button></form></div></div>
}

export function JoinExchange() {
  const { user } = useAuth(); const navigate = useNavigate(); const [searchParams] = useSearchParams(); const inviteCode = searchParams.get('code') || ''; const [error, setError] = useState('')
  function submit(event) {
    event.preventDefault(); setError('')
    const code = new FormData(event.currentTarget).get('code')
    try { const exchange = joinExchange(String(code), user); navigate(`/exchange/${exchange.id}`, { state: { joined: true } }) }
    catch (err) { setError(err.message) }
  }
  return <div className="form-page"><Link className="back-link" to="/dashboard">← Back to dashboard</Link><PageTitle eyebrow="YOU’RE INVITED" title="Join an exchange" detail="Enter the invite code your organiser shared with you."/><div className="form-panel join-panel"><div className="join-icon">✳</div><form key={inviteCode} className="form-stack" onSubmit={submit}><Field label="Invite code" name="code" placeholder="e.g. SANTA25" defaultValue={inviteCode} required minLength={4} maxLength={12} autoCapitalize="characters"/><small className="form-hint">Codes are not case-sensitive. Try <b>SANTA25</b> to explore the sample exchange.</small>{error && <Notice>{error}</Notice>}<Button type="submit" className="button-wide">Find my exchange <span>↗</span></Button></form></div></div>
}

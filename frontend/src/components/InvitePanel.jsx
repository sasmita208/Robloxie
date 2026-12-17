import { useState } from 'react'
import { Button } from './UI.jsx'
import { copyText } from '../utils/clipboard.js'
import { createInvitationLink } from '../utils/invitationLinks.js'

export default function InvitePanel({ exchange }) {
  const [message, setMessage] = useState('')
  const invitationLink = createInvitationLink(exchange.inviteCode)

  async function copy(value, label) {
    try {
      await copyText(value)
      setMessage(`${label} copied to clipboard.`)
    } catch (error) {
      setMessage(error.message)
    }
  }

  async function share() {
    if (typeof navigator.share !== 'function') {
      await copy(invitationLink, 'Invitation link')
      return
    }
    try {
      await navigator.share({ title: exchange.name, text: `Join ${exchange.name}`, url: invitationLink })
      setMessage('Invitation ready to share.')
    } catch (error) {
      if (error.name !== 'AbortError') await copy(invitationLink, 'Invitation link')
    }
  }

  return <section className="invite-panel">
    <div className="invite-panel-heading"><span className="eyebrow">BRING YOUR PEOPLE TOGETHER</span><h2>Invite people</h2><p>Share a code or send a link to join this exchange.</p></div>
    <div className="invite-code-display"><span>INVITE CODE</span><strong>{exchange.inviteCode}</strong></div>
    <div className="invite-actions">
      <Button type="button" variant="secondary" onClick={() => copy(exchange.inviteCode, 'Invite code')}>Copy invite code</Button>
      <Button type="button" variant="secondary" onClick={() => copy(invitationLink, 'Invitation link')}>Copy invitation link</Button>
      <Button type="button" onClick={share}>Share invitation <span>↗</span></Button>
    </div>
    <p className="invite-link-preview">{invitationLink}</p>
    {message && <small className="invite-feedback" role="status">{message}</small>}
  </section>
}

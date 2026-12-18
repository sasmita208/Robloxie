import { useState } from 'react'
import ConfirmModal from './ConfirmModal.jsx'
import { Button, Notice } from './UI.jsx'
import { approveRedrawRequest, cancelRedrawRequest, createRedrawRequest, getRedrawRequestData, rejectRedrawRequest } from '../services/redrawRequests.js'

function statusLabel(status) {
  return status.charAt(0).toUpperCase() + status.slice(1)
}

export default function RedrawRequests({ exchange, user }) {
  const [, setRevision] = useState(0)
  const [reason, setReason] = useState('')
  const [confirmSubmit, setConfirmSubmit] = useState(false)
  const [feedback, setFeedback] = useState(null)
  const data = getRedrawRequestData(exchange.id)

  function submitRequest() {
    try {
      createRedrawRequest(exchange.id, user.id, reason)
      setReason('')
      setConfirmSubmit(false)
      setFeedback({ tone: 'success', text: 'Your private redraw request was sent to the organiser.' })
      setRevision((value) => value + 1)
    } catch (error) {
      setConfirmSubmit(false)
      setFeedback({ tone: 'error', text: error.message })
    }
  }

  function cancelRequest(requestId) {
    try {
      cancelRedrawRequest(exchange.id, user.id, requestId)
      setFeedback({ tone: 'success', text: 'Your pending redraw request was cancelled.' })
      setRevision((value) => value + 1)
    } catch (error) {
      setFeedback({ tone: 'error', text: error.message })
    }
  }

  function reviewRequest(requestId, approve) {
    try {
      if (approve) approveRedrawRequest(exchange.id, user.id, requestId)
      else rejectRedrawRequest(exchange.id, user.id, requestId)
      setFeedback({
        tone: 'success',
        text: approve
          ? 'Request approved for consideration. The current draw remains active until you separately choose Redraw Secret Santa.'
          : 'Request declined. The current draw remains active.',
      })
      setRevision((value) => value + 1)
    } catch (error) {
      setFeedback({ tone: 'error', text: error.message })
    }
  }

  const pendingRequest = data.requests.find((request) => request.status === 'pending')

  if (data.isOrganizer) {
    return <section className="redraw-requests redraw-requests-organiser" aria-label="Participant redraw requests">
      <div className="redraw-requests-heading"><div><span className="eyebrow">ORGANISER REVIEW</span><h3>Redraw requests</h3></div><span className="redraw-request-count">{data.requests.filter((request) => request.status === 'pending').length} pending</span></div>
      <p className="redraw-request-help">Approving a request only records that you may consider a redraw. It does not change assignments; use <b>Redraw Secret Santa</b> separately if you decide to proceed.</p>
      {feedback && <Notice tone={feedback.tone}>{feedback.text}</Notice>}
      {data.requests.length ? <div className="redraw-request-list">{data.requests.map((request) => <article className="redraw-request-card" key={request.id}>
        <div className="redraw-request-card-heading"><div><h4>{request.requesterName}</h4><time dateTime={request.createdAt}>Requested {new Date(request.createdAt).toLocaleString()}</time></div><span className={`redraw-request-status redraw-request-status-${request.status}`}>{statusLabel(request.status)}</span></div>
        <p className="redraw-request-reason">{request.reason || 'No reason provided.'}</p>
        {request.status === 'pending' && <div className="redraw-request-actions"><Button type="button" variant="secondary" onClick={() => reviewRequest(request.id, false)}>Reject request</Button><Button type="button" onClick={() => reviewRequest(request.id, true)}>Approve request</Button></div>}
        {request.status === 'approved' && <small className="redraw-request-decision">Approved for consideration · No draw has been started.</small>}
      </article>)}</div> : <div className="redraw-request-empty"><span aria-hidden="true">✧</span><p>No participants have requested a redraw.</p></div>}
    </section>
  }

  return <section className="redraw-requests redraw-requests-participant" aria-label="Your private redraw requests">
    <div className="redraw-requests-heading"><div><span className="eyebrow">A PRIVATE NOTE TO YOUR ORGANISER</span><h3>Request a redraw</h3></div></div>
    <p className="redraw-request-help">If something has spoiled the surprise, you can privately ask the organiser to consider a fresh draw. Your current assignment stays active while they decide.</p>
    {feedback && <Notice tone={feedback.tone}>{feedback.text}</Notice>}
    {pendingRequest ? <div className="redraw-own-pending"><span className="redraw-request-status redraw-request-status-pending">Pending</span><p>Your request was sent on {new Date(pendingRequest.createdAt).toLocaleString()}.</p>{pendingRequest.reason && <blockquote>{pendingRequest.reason}</blockquote>}<Button type="button" variant="secondary" onClick={() => cancelRequest(pendingRequest.id)}>Cancel pending request</Button></div> : <>
      <label className="field redraw-reason-field"><span>Optional reason</span><textarea value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} placeholder="Share a little context, if you’d like." /></label>
      <Button type="button" variant="secondary" className="redraw-request-submit" disabled={exchange.drawStatus !== 'drawn'} onClick={() => setConfirmSubmit(true)}>Request a redraw</Button>
      {exchange.drawStatus !== 'drawn' && <small className="redraw-request-help">Requests are available while a valid assignment is active.</small>}
      {data.requests.filter((request) => request.status !== 'pending').map((request) => <article className="redraw-own-history" key={request.id}><span className={`redraw-request-status redraw-request-status-${request.status}`}>{statusLabel(request.status)}</span><p>{request.status === 'approved' ? 'The organiser approved your request to consider a redraw. Your current assignment remains active until they start one.' : request.status === 'rejected' ? 'The organiser declined your request. Your current assignment remains active.' : 'You cancelled this request.'}</p><time dateTime={request.createdAt}>{new Date(request.createdAt).toLocaleString()}</time></article>)}
    </>}
    <ConfirmModal open={confirmSubmit} title="Send your private request?" description={`Send your redraw request to the organiser${reason.trim() ? ` with this note: “${reason.trim()}”` : ''}? This will not change or invalidate the current draw.`} confirmLabel="Send redraw request" cancelLabel="Keep editing" onClose={() => setConfirmSubmit(false)} onConfirm={submitRequest} />
  </section>
}

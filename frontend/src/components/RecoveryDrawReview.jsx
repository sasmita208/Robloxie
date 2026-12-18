import { useState } from 'react'
import ConfirmModal from './ConfirmModal.jsx'
import { Button, Notice } from './UI.jsx'
import { approveRecoveryDraw, discardRecoveryCandidate, getRecoveryReview, prepareRecoveryDraw } from '../services/exchanges.js'

export default function RecoveryDrawReview({ exchange, user, onChange }) {
  const [modal, setModal] = useState(null)
  const [feedback, setFeedback] = useState(null)
  const review = getRecoveryReview(exchange.id, user.id)

  function prepareCandidate() {
    try {
      prepareRecoveryDraw(exchange.id, user)
      setFeedback({ tone: 'success', text: 'A valid replacement candidate is ready for your private review. No assignments have been released.' })
      onChange()
    } catch (error) {
      setFeedback({ tone: 'error', text: error.message })
    }
  }

  function confirmAction() {
    try {
      if (modal === 'approve') {
        approveRecoveryDraw(exchange.id, user)
        setFeedback({ tone: 'success', text: 'The replacement draw is active. Each participant can now view only their own assignment.' })
      } else {
        discardRecoveryCandidate(exchange.id, user)
        setFeedback({ tone: 'info', text: 'The candidate was discarded. The exchange still requires a replacement draw.' })
      }
      setModal(null)
      onChange()
    } catch (error) {
      setModal(null)
      setFeedback({ tone: 'error', text: error.message })
    }
  }

  return <section className="recovery-review" aria-label="Dropout recovery review">
    <div className="recovery-review-heading"><div><span className="eyebrow">ORGANISER APPROVAL REQUIRED</span><h3>{review.candidatePending ? 'Review replacement draw' : 'Prepare a replacement draw'}</h3></div><span className="recovery-private-badge">Assignments private</span></div>
    <p className="recovery-review-copy">The previous assignments are invalid. The replacement stays hidden and inactive until you approve it.</p>
    {feedback && <Notice tone={feedback.tone}>{feedback.text}</Notice>}

    {review.candidatePending ? <>
      <div className="recovery-summary" aria-label="Replacement matching summary">
        <div><span>Participants remaining</span><strong>{review.participantCount}</strong></div>
        <div><span>Restrictions</span><strong>{review.restrictionsFinalized ? 'Finalised' : 'Needs review'}</strong></div>
        <div><span>Matching validity</span><strong>{review.matchingValid ? 'Valid' : 'Needs attention'}</strong></div>
      </div>
      <p className="recovery-candidate-time">Candidate prepared {new Date(review.createdAt).toLocaleString()}. Names and assignments are intentionally omitted from this review.</p>
      {!review.matchingValid && <Notice tone="error">This candidate no longer matches the current finalised participant and restriction set. Discard it and prepare a fresh candidate.</Notice>}
      {review.matchingValid && <div className="recovery-review-actions"><Button type="button" variant="secondary" onClick={() => setModal('discard')}>Discard candidate</Button><Button type="button" onClick={() => setModal('approve')}>Approve and release assignments</Button></div>}
      {!review.matchingValid && <Button type="button" variant="secondary" className="recovery-discard-button" onClick={() => setModal('discard')}>Discard candidate</Button>}
    </> : <>
      <div className="recovery-summary" aria-label="Recovery requirements">
        <div><span>Participants remaining</span><strong>{review.participantCount}</strong></div>
        <div><span>Restrictions</span><strong>{review.restrictionsFinalized ? 'Finalised' : 'Needs finalisation'}</strong></div>
        <div><span>Matching validity</span><strong>Not generated</strong></div>
      </div>
      {!review.restrictionsFinalized && <Notice tone="info">Review active restrictions and finalise them before preparing a recovery matching.</Notice>}
      <Button type="button" className="recovery-prepare-button" disabled={!review.restrictionsFinalized || review.participantCount < 2} onClick={prepareCandidate}>Prepare replacement matching</Button>
    </>}

    <ConfirmModal
      open={Boolean(modal)}
      title={modal === 'approve' ? 'Approve this replacement draw?' : 'Discard this candidate?'}
      description={modal === 'approve'
        ? 'This activates the reviewed matching and sends each remaining participant a private notice to view only their own assignment.'
        : 'The hidden candidate will be removed. The old assignments remain invalid and the exchange will still require recovery.'}
      confirmLabel={modal === 'approve' ? 'Approve and release' : 'Discard candidate'}
      cancelLabel="Go back"
      onClose={() => setModal(null)}
      onConfirm={confirmAction}
    />
  </section>
}


import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { PageTitle } from '../components/UI.jsx'
import { SeasonalIllustration, SeasonalNote } from '../components/SeasonalIllustrations.jsx'
import { money } from '../utils/format.js'
import { useAuth } from '../context/useAuth.js'
import { listBackendGroups } from '../services/groups.js'

export default function Dashboard() {
  const { user } = useAuth()
  const [exchanges, setExchanges] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true

    async function loadGroups() {
      setLoading(true)
      setError('')

      try {
        const groups = await listBackendGroups()
        if (active) setExchanges(groups)
      } catch (err) {
        if (active) {
          setError(err.message || 'Could not load your exchanges. Please try again.')
        }
      } finally {
        if (active) setLoading(false)
      }
    }

    loadGroups()

    return () => {
      active = false
    }
  }, [])

  return <>
    <div className="dashboard-welcome">
      <div className="dashboard-welcome-copy">
        <PageTitle
          eyebrow="YOUR GIVING SEASON"
          title={`Hello, ${user.name}.`}
          detail="Your holiday plans, all sorted in one happy place."
        />
        <SeasonalNote motif="pine" className="dashboard-seasonal-note">
          A little planning makes more room for holiday magic.
        </SeasonalNote>
      </div>
      <div className="dashboard-actions">
        <Link className="button button-primary" to="/exchange/create">＋ Create exchange</Link>
        <Link className="button button-secondary" to="/exchange/join">Join with a code</Link>
      </div>
    </div>

    <div className="section-heading">
      <div>
        <span className="eyebrow">THE GOOD GIVING</span>
        <h2>Your exchanges <span className="count-pill">{loading ? '…' : exchanges.length}</span></h2>
      </div>
    </div>

    {loading ? (
      <div className="empty-state">
        <p role="status">Gathering your exchanges…</p>
      </div>
    ) : error ? (
      <div className="empty-state">
        <h3>We couldn't load your exchanges</h3>
        <p>{error}</p>
        <button className="button button-primary" onClick={() => window.location.reload()}>
          Try again
        </button>
      </div>
    ) : exchanges.length ? (
      <div className="exchange-grid">
        {exchanges.map((exchange) => {
          const disbanded = exchange.status === 'disbanded'
          const count = exchange.participantCount ?? exchange.participants.length

          return (
            <Link
              className={`exchange-card ${disbanded ? 'exchange-card-disbanded' : ''}`}
              key={exchange.id}
              to={`/exchange/${exchange.id}`}
            >
              <div className="exchange-card-top">
                <span className="card-flower">✳</span>
                <span className={`status-pill ${disbanded ? 'status-disbanded' : ''}`}>
                  {disbanded ? 'Disbanded' : `${count} ${count === 1 ? 'person' : 'people'}`}
                </span>
              </div>
              <h3>{exchange.name}</h3>
              <p>{disbanded ? 'This exchange is closed.' : exchange.description || 'A little seasonal surprise is in the making.'}</p>
              <div className="exchange-meta">
                {disbanded ? (
                  <span>Closed</span>
                ) : (
                  <>
                    <span>Budget <b>{money(exchange.budget, exchange.currency)}</b></span>
                    <span>
                      {exchange.date
                        ? new Date(`${exchange.date}T12:00:00`).toLocaleDateString('en-IN', {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                          })
                        : 'Date to be decided'}
                    </span>
                  </>
                )}
              </div>
              <span className="card-arrow">{disbanded ? 'View history →' : 'Open exchange →'}</span>
            </Link>
          )
        })}
      </div>
    ) : (
      <div className="empty-state seasonal-empty-state">
        <SeasonalIllustration motif="teddy" className="seasonal-empty-illustration" />
        <h3>Your first exchange starts here</h3>
        <p>Create an exchange for your group, or join one with an invite code.</p>
        <div>
          <Link className="button button-primary" to="/exchange/create">Create an exchange</Link>
          <Link className="text-link" to="/exchange/join">I have an invite code →</Link>
        </div>
      </div>
    )}

    <aside className="holiday-tip">
      <span className="holiday-tip-sparkle" aria-hidden="true">✦</span>
      <div>
        <strong>A little holiday tip</strong>
        <p><b>Good gifts start with good hints.</b> Add a few ideas to your wishlist so your Secret Santa knows what would make you smile!</p>
      </div>
    </aside>
  </>
}

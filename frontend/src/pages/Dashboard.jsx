import { Link } from 'react-router-dom'
import { PageTitle } from '../components/UI.jsx'
import { money } from '../utils/format.js'
import { useAuth } from '../context/useAuth.js'
import { listForUser } from '../services/exchanges.js'

export default function Dashboard() {
  const { user } = useAuth()
  const exchanges = listForUser(user.id)
  return <>
    <div className="dashboard-welcome">
      <PageTitle eyebrow="YOUR GIVING SEASON" title={`Hello, ${user.name}.`} detail="Your holiday plans, all sorted in one happy place." />
      <div className="dashboard-actions"><Link className="button button-primary" to="/exchange/create">＋ Create exchange</Link><Link className="button button-secondary" to="/exchange/join">Join with a code</Link></div>
    </div>
    <div className="section-heading"><div><span className="eyebrow">THE GOOD GIVING</span><h2>Your exchanges <span className="count-pill">{exchanges.length}</span></h2></div></div>
    {exchanges.length ? <div className="exchange-grid">{exchanges.map((exchange) => {
      const disbanded = exchange.status === 'disbanded'
      return <Link className={`exchange-card ${disbanded ? 'exchange-card-disbanded' : ''}`} key={exchange.id} to={`/exchange/${exchange.id}`}>
        <div className="exchange-card-top"><span className="card-flower">✳</span><span className={`status-pill ${disbanded ? 'status-disbanded' : ''}`}>{disbanded ? 'Disbanded' : `${exchange.participants.length} ${exchange.participants.length === 1 ? 'person' : 'people'}`}</span></div>
        <h3>{exchange.name}</h3>
        <p>{disbanded ? 'This exchange is closed. View its activity history.' : exchange.description || 'A little seasonal surprise is in the making.'}</p>
        <div className="exchange-meta">{disbanded ? <span>Closed <b>{new Date(exchange.disbandedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</b></span> : <><span>Budget <b>{money(exchange.budget, exchange.currency)}</b></span><span>{exchange.date ? new Date(`${exchange.date}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Date to be decided'}</span></>}</div>
        <span className="card-arrow">{disbanded ? 'View history →' : 'Open exchange →'}</span>
      </Link>
    })}</div> : <div className="empty-state"><span className="empty-icon">✳</span><h3>Your first exchange starts here</h3><p>Create an exchange for your group, or join one with an invite code.</p><div><Link className="button button-primary" to="/exchange/create">Create an exchange</Link><Link className="text-link" to="/exchange/join">I have an invite code →</Link></div></div>}
    <div className="demo-callout"><span>✦</span><p><b>Want to try joining?</b> Use invite code <code>SANTA25</code> for the sample exchange.</p><Link to="/exchange/join">Join it →</Link></div>
  </>
}

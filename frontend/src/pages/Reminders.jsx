import { Link } from 'react-router-dom'
import { PageTitle } from '../components/UI.jsx'
import { SeasonalIllustration, SeasonalNote } from '../components/SeasonalIllustrations.jsx'
import { getReminders } from '../services/reminders.js'
import './Reminders.css'

function formatReminderDate(reminder) {
  const date = reminder.dateOnly
    ? new Date(`${reminder.dateValue}T12:00:00`)
    : new Date(reminder.dateValue)
  return reminder.dateOnly
    ? date.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })
    : date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
}

export default function Reminders() {
  const reminders = getReminders()

  return <section className="reminders-page">
    <PageTitle eyebrow="A LITTLE SOMETHING TO REMEMBER" title="Scheduled reminders" detail="Dates saved on your active exchanges, all in one place." />
    <SeasonalNote motif="snowflake" className="reminders-seasonal-note">The loveliest surprises leave a little room to prepare.</SeasonalNote>
    {reminders.length ? <div className="reminders-list">
      {reminders.map((reminder) => <article className="reminder-card" data-reminder-id={reminder.id} data-reminder-type={reminder.type} key={reminder.id}>
        <div className="reminder-mark" aria-hidden="true">✦</div>
        <div className="reminder-content">
          <div className="reminder-heading">
            <h2>{reminder.title}</h2>
            <span className={`reminder-status reminder-status-${reminder.status.toLowerCase()}`}>{reminder.status}</span>
          </div>
          <p className="reminder-description">{reminder.description}</p>
          <p className="reminder-exchange-name">{reminder.exchangeName}</p>
          <time className="reminder-date" dateTime={reminder.dateValue}>{formatReminderDate(reminder)}</time>
          <Link className="reminder-link" to={`/exchange/${encodeURIComponent(reminder.exchangeId)}`}>View exchange →</Link>
        </div>
      </article>)}
    </div> : <div className="empty-state reminders-empty seasonal-empty-state">
      <SeasonalIllustration motif="gift" className="seasonal-empty-illustration"/>
      <h3>No reminders yet</h3>
      <p>When your active exchanges have dates to look forward to, you’ll find them here.</p>
      <Link className="button button-primary" to="/dashboard">Back to your exchanges</Link>
    </div>}
  </section>
}

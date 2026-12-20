import { Link } from 'react-router-dom'
import { Brand } from '../components/UI.jsx'
import HolidayGiftIllustration from '../components/HolidayGiftIllustration.jsx'
import { useAuth } from '../context/useAuth.js'
import './Home.css'

export default function Home() {
  const { user, logoutError } = useAuth()
  const exchangePath = user ? '/exchange/create' : '/signup'
  return <div className="home-page">
    <header className="home-nav"><Brand /><div className="nav-actions">{user ? <Link className="text-link" to="/dashboard">Go to dashboard →</Link> : <><Link className="text-link" to="/login">Log in</Link><Link className="button button-primary button-small" to="/signup">Create account</Link></>}</div></header>
    <main>
      {logoutError && <p className="notice" role="status">{logoutError}</p>}
      <section className="hero-layout" aria-labelledby="home-heading">
        <div className="hero-copy"><span className="eyebrow"><span className="eyebrow-dot"/> THE JOY OF GIVING, MADE SIMPLE</span><h1 id="home-heading">Merry<br/><em>Christmas!</em></h1><p className="hero-lede">Bring your favourite people together. We’ll take care of the names, the wishlists, and all the lovely little details.</p><div className="hero-buttons"><Link to={user ? '/dashboard' : '/signup'} className="button button-primary">{user ? 'Open your dashboard' : 'Create your exchange'} <span>↗</span></Link><Link to={user ? '/exchange/create' : '/login'} className="button button-secondary">{user ? 'Start an exchange' : 'Log in'}</Link></div><p className="demo-note"><span>✳</span> A little holiday magic, without the group-chat chaos.</p></div>
        <div className="hero-art" role="img" aria-label="Burgundy and evergreen gifts wrapped with gold ribbons"><div className="art-sun"/><div className="art-spark spark-one" aria-hidden="true">✦</div><div className="art-spark spark-two" aria-hidden="true">✳</div><div className="art-caption" aria-hidden="true">GOOD THINGS<br/>COME WRAPPED</div><HolidayGiftIllustration/><div className="art-ground"/></div>
      </section>
      <section className="home-how" id="how-it-works" aria-labelledby="how-heading">
        <span className="eyebrow">A BETTER WAY TO SECRET SANTA</span><h2 className="home-section-title" id="how-heading">How it works</h2><p className="home-section-intro">A little structure makes more room for the lovely surprises.</p>
        <div className="how-grid"><article><span className="step-number">01</span><h3>Create a Christmas exchange</h3><p>Set up a thoughtful gift exchange for your group in just a few steps.</p></article><article><span className="step-number">02</span><h3>Invite your favourite people</h3><p>Share an invite so everyone can join the same merry little gathering.</p></article><article><span className="step-number">03</span><h3>Add wishlists and discover your Secret Santa</h3><p>Collect gift ideas, then let everyone find out their private assignment.</p></article></div>
      </section>
      <section className="home-features" id="features" aria-labelledby="features-heading">
        <span className="eyebrow">THOUGHTFUL DETAILS, ALL IN ONE PLACE</span><h2 className="home-section-title" id="features-heading">Small details. More Christmas magic.</h2><p className="home-section-intro">Everything your group needs to enjoy giving, without the extra fuss.</p>
        <div className="home-feature-grid">
          <article className="home-feature-card"><span className="home-feature-mark" aria-hidden="true">♡</span><h3>Personal wishlists</h3><p>Share gift ideas, useful notes and a few different price points.</p></article>
          <article className="home-feature-card"><span className="home-feature-mark" aria-hidden="true">✦</span><h3>Private assignments</h3><p>Keep each Secret Santa pairing a surprise until the right moment.</p></article>
          <article className="home-feature-card"><span className="home-feature-mark" aria-hidden="true">✉</span><h3>Easy invitations</h3><p>Bring your people together and keep participant details organised.</p></article>
          <article className="home-feature-card"><span className="home-feature-mark" aria-hidden="true">✧</span><h3>Gift progress</h3><p>Keep track of your own thoughtful surprises along the way.</p></article>
        </div>
      </section>
      <section className="home-notes" aria-labelledby="notes-heading">
        <span className="eyebrow">A LITTLE FESTIVE REMINDER</span><h2 className="home-section-title" id="notes-heading">The magic is in the giving.</h2>
        <div className="home-note-grid"><blockquote>“A thoughtful gift starts with a thoughtful wishlist.”</blockquote><blockquote>“A little hint can make someone’s Christmas extra special.”</blockquote><blockquote>“Keep your Secret Santa a secret until the big reveal!”</blockquote></div>
      </section>
      <section className="home-cta" aria-labelledby="cta-heading"><div><span className="eyebrow">MAKE SOMEONE’S DECEMBER</span><h2 id="cta-heading">Good things come wrapped.</h2><p>Gather your favourite people and start a small tradition of giving.</p></div><Link className="button button-light" to={exchangePath}>{user ? 'Create an exchange' : 'Create your exchange'} <span>↗</span></Link></section>
    </main>
    <footer className="home-footer"><div className="home-footer-brand"><Brand /><span>Thoughtfully sorted for the season.</span></div><nav className="home-footer-nav" aria-label="Footer navigation"><a href="#how-it-works">How it works</a><a href="#features">Features</a>{user ? <Link to="/dashboard">Dashboard</Link> : <><Link to="/login">Log in</Link><Link to="/signup">Create account</Link></>}</nav><p className="home-footer-greeting">Warm wishes and happy giving. <span aria-hidden="true">✦</span></p></footer>
  </div>
}

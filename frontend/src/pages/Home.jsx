import { Link } from 'react-router-dom'
import { Brand } from '../components/UI.jsx'
import { useAuth } from '../context/useAuth.js'

export default function Home() {
  const { user } = useAuth()
  return <div className="home-page"><header className="home-nav"><Brand /><div className="nav-actions">{user ? <Link className="text-link" to="/dashboard">Go to dashboard →</Link> : <><Link className="text-link" to="/login">Log in</Link><Link className="button button-primary button-small" to="/signup">Create account</Link></>}</div></header>
    <main className="hero-layout"><div className="hero-copy"><span className="eyebrow"><span className="eyebrow-dot"/> THE JOY OF GIVING, MADE SIMPLE</span><h1>Merry<br/><em>Christmas!</em></h1><p className="hero-lede">Bring your favourite people together. We’ll take care of the names, the wishlists, and all the lovely little details.</p><div className="hero-buttons"><Link to={user ? '/dashboard' : '/signup'} className="button button-primary">{user ? 'Open your dashboard' : 'Create your exchange'} <span>↗</span></Link><Link to={user ? '/exchange/create' : '/login'} className="button button-secondary">{user ? 'Start an exchange' : 'Log in'}</Link></div><p className="demo-note"><span>✳</span> A little holiday magic, without the group-chat chaos.</p></div>
    <div className="hero-art" aria-label="Illustration of wrapped holiday gifts"><div className="art-sun"/><div className="art-spark spark-one">✦</div><div className="art-spark spark-two">✳</div><div className="art-caption">GOOD THINGS<br/>COME WRAPPED</div><div className="gift gift-back"><i/><b/></div><div className="gift gift-front"><i/><b/></div><div className="art-ground"/></div></main>
    <section className="home-how"><span className="eyebrow">A BETTER WAY TO SECRET SANTA</span><div className="how-grid"><article><span className="step-number">01</span><h2>Gather your people</h2><p>Create an exchange and share one little invite code.</p></article><article><span className="step-number">02</span><h2>Let the magic happen</h2><p>Everyone joins in one place, with the details all in order.</p></article><article><span className="step-number">03</span><h2>Give with joy</h2><p>Keep the surprise and enjoy a more thoughtful holiday.</p></article></div></section>
    <footer className="home-footer"><Brand /><span>Thoughtfully sorted for the season.</span></footer></div>
}

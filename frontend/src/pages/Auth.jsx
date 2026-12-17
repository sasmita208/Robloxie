import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Button, Field, Notice } from '../components/UI.jsx'
import { useAuth } from '../context/useAuth.js'

export default function Auth({ mode = 'login' }) {
  const isSignup = mode === 'signup'
  const { signup, login } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const returnTo = location.state?.returnTo || '/dashboard'
  const [error, setError] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  async function submit(event) {
    event.preventDefault(); setError('')
    const form = new FormData(event.currentTarget)
    const name = String(form.get('name') || '')
    const email = String(form.get('email') || '')
    const password = String(form.get('password') || '')
    const confirm = String(form.get('confirm') || '')
    if (isSignup && password.length < 8) return setError('Choose a password with at least 8 characters.')
    if (isSignup && password !== confirm) return setError('Those passwords do not match. Give it another try.')
    try {
      await (isSignup ? signup : login)({ name, email, password })
      navigate(returnTo, { replace: true })
    }
    catch (err) { setError(err.message) }
  }
  return <section className="auth-card"><div className="auth-emblem">✳</div><span className="eyebrow">{isSignup ? 'YOUR SEASON STARTS HERE' : 'WELCOME BACK'}</span><h1>{isSignup ? 'Let’s make it merry.' : 'Lovely to have you back.'}</h1><p className="auth-subtitle">{isSignup ? 'Create your account to start a little giving tradition.' : 'Sign in to pick up where the holiday magic left off.'}</p>
    <Notice tone="info">Demo authentication: profiles and password verifiers are saved in this browser. Passwords are not stored in plain text. This is not production sign-in.</Notice>
    <form onSubmit={submit} className="form-stack">{isSignup && <Field label="Full name" name="name" autoComplete="name" placeholder="e.g. Riley Morgan" required minLength={2}/>}<Field label="Email address" type="email" name="email" autoComplete="email" placeholder="you@example.com" required/>
      <label className="field"><span>Password</span><div className="password-wrap"><input name="password" type={showPassword ? 'text' : 'password'} autoComplete={isSignup ? 'new-password' : 'current-password'} placeholder={isSignup ? 'At least 8 characters' : 'Your password'} minLength={isSignup ? 8 : 1} required/><button type="button" className="show-password" onClick={() => setShowPassword(!showPassword)}>{showPassword ? 'Hide' : 'Show'}</button></div>{isSignup && <small>At least 8 characters. The demo checks your password but is not secure production sign-in.</small>}</label>
      {isSignup && <label className="field"><span>Confirm password</span><div className="password-wrap"><input name="confirm" type={showConfirm ? 'text' : 'password'} autoComplete="new-password" placeholder="Type it again" required/><button type="button" className="show-password" onClick={() => setShowConfirm(!showConfirm)}>{showConfirm ? 'Hide' : 'Show'}</button></div></label>}
      {error && <Notice>{error}</Notice>}<Button type="submit" className="button-wide">{isSignup ? 'Create my account' : 'Log in'} <span>↗</span></Button></form>
    <p className="auth-switch">{isSignup ? 'Already have an account?' : 'New to Secret Santa, Sorted?'} <Link to={isSignup ? '/login' : '/signup'} state={{ returnTo }}>{isSignup ? 'Log in' : 'Create an account'}</Link></p></section>
}

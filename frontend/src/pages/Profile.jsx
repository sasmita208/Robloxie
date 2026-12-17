import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AvatarArt } from '../components/Avatar.jsx'
import { Button, Notice, PageTitle } from '../components/UI.jsx'
import { useAuth } from '../context/useAuth.js'
import { avatarOptions } from '../data/avatars.js'

const MAX_PHOTO_SIZE = 2 * 1024 * 1024
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp']

export default function Profile() {
  const { user, updateProfile, logout } = useAuth()
  const navigate = useNavigate()
  const fileInput = useRef(null)
  const [nameDraft, setNameDraft] = useState({ userId: user.id, profileName: user.name || '', value: user.name || '' })
  const name = nameDraft.userId === user.id && nameDraft.profileName === user.name ? nameDraft.value : user.name || ''
  const [avatar, setAvatar] = useState(user.avatar || 'tree')
  const [avatarData, setAvatarData] = useState(user.avatarData || '')
  const [avatarFallback, setAvatarFallback] = useState(user.avatarFallback || (user.avatar === 'photo' ? 'tree' : user.avatar || 'tree'))
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [saveMessage, setSaveMessage] = useState('Your profile has been saved. It will be here next time you sign in.')

  function selectAvatar(id) {
    setAvatar(id)
    setAvatarData('')
    setAvatarFallback(id)
    setError('')
    setSaved(false)
  }

  function handlePhoto(event) {
    const file = event.target.files?.[0]
    if (!file) return
    setError('')
    setSaved(false)
    if (!ALLOWED_TYPES.includes(file.type)) {
      setError('Choose a JPEG, PNG or WebP image.')
      event.target.value = ''
      return
    }
    if (file.size > MAX_PHOTO_SIZE) {
      setError('Choose an image smaller than 2 MB.')
      event.target.value = ''
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        setError('We could not read that image. Please choose another file.')
        return
      }
      setAvatarData(reader.result)
      setAvatarFallback(avatar === 'photo' ? avatarFallback : avatar)
      setAvatar('photo')
    }
    reader.onerror = () => setError('We could not read that image. Please choose another file.')
    reader.readAsDataURL(file)
  }

  function removePhoto() {
    setError('')
    try {
      updateProfile({ avatar: avatarFallback, avatarData: '', avatarFallback })
      setAvatar(avatarFallback)
      setAvatarData('')
      setSaved(true)
      setSaveMessage('Your photo was removed and your previous avatar restored.')
    } catch (saveError) {
      setError(saveError.message)
    }
  }

  function submit(event) {
    event.preventDefault()
    setError('')
    setSaved(false)
    try {
      updateProfile({ name: name.trim(), avatar, avatarData, avatarFallback })
      setSaved(true)
      setSaveMessage('Your profile has been saved. It will be here next time you sign in.')
    } catch (saveError) {
      setError(saveError.message)
    }
  }

  return <div className="profile-page">
    <Link className="back-link" to="/dashboard">← Back to your exchanges</Link>
    <PageTitle eyebrow="A LITTLE ABOUT YOU" title="Your profile" detail="Make your account feel a little more like you." />
    <form onSubmit={submit} className="profile-layout">
      <section className="profile-card profile-editor">
        <div className="profile-preview">
          <div className="profile-avatar-wrap"><AvatarArt type={avatar} photo={avatarData} className="profile-avatar-large" />{avatar === 'photo' && <button type="button" className="remove-photo" onClick={removePhoto}>Remove photo</button>}</div>
          <div><span className="eyebrow">YOUR GIFTING IDENTITY</span><h2>{name.trim() || 'Your name'}</h2><p>{user.email}</p></div>
        </div>
        <label className="field profile-name-field"><span>Display name</span><input value={name} onChange={(event) => { setNameDraft({ userId: user.id, profileName: user.name, value: event.target.value }); setSaved(false) }} autoComplete="name" minLength={2} maxLength={80} required placeholder="Your name" /></label>

        <div className="avatar-picker"><div className="avatar-picker-heading"><div><h3>Choose your holiday avatar</h3><p>Pick one that feels like you.</p></div><span>10 to choose from</span></div>
          <div className="avatar-grid" role="group" aria-label="Choose a holiday avatar">{avatarOptions.map((option) => <button key={option.id} type="button" className={`avatar-option ${avatar === option.id ? 'selected' : ''}`} onClick={() => selectAvatar(option.id)} aria-pressed={avatar === option.id} aria-label={`Choose ${option.label}`}><AvatarArt type={option.id} /><span>{option.label}</span></button>)}</div>
        </div>

        <div className={`upload-card ${avatar === 'photo' ? 'upload-selected' : ''}`}>
          <div className="upload-symbol">↑</div><div className="upload-copy"><b>Use your own picture</b><span>JPEG, PNG or WebP · up to 2 MB</span></div>
          <input ref={fileInput} className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp" onChange={handlePhoto} aria-label="Upload a profile picture" />
          <Button type="button" variant="secondary" className="upload-button" onClick={() => fileInput.current?.click()}>Upload photo</Button>
        </div>
        {error && <Notice>{error}</Notice>}{saved && <Notice tone="success">{saveMessage}</Notice>}
        <div className="profile-save-row"><span>Your display name and avatar appear in your dashboard.</span><Button type="submit">Save profile <span>↗</span></Button></div>
      </section>

      <aside className="profile-side">
        <section className="profile-card settings-card"><span className="eyebrow">ACCOUNT SETTINGS</span><h2>The basics</h2><div className="account-detail"><span>EMAIL ADDRESS</span><b>{user.email}</b><small>Your email is used to sign in and cannot be changed here.</small></div><div className="account-detail password-setting"><span>PASSWORD</span><b>Keep your account snug</b><small>Password changes will be available when account services are connected.</small><button type="button" disabled>Change password · coming soon</button></div></section>
        <section className="profile-card logout-card"><div><span className="eyebrow">THAT’S A WRAP</span><h2>Taking a break?</h2><p>You can log out and come back whenever you like.</p></div><Button type="button" variant="secondary" onClick={() => { logout(); navigate('/') }}>Log out</Button></section>
      </aside>
    </form>
  </div>
}

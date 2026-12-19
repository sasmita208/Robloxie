import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AvatarArt } from '../components/Avatar.jsx'
import { SeasonalNote } from '../components/SeasonalIllustrations.jsx'
import { Button, Notice, PageTitle } from '../components/UI.jsx'
import { useAuth } from '../context/useAuth.js'
import { avatarOptions } from '../data/avatars.js'
import { getSession } from '../services/auth.js'
import { getNotificationPreferences, saveNotificationPreferences } from '../services/notifications.js'
import './Profile.css'

const MAX_PHOTO_SIZE = 2 * 1024 * 1024
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const NOTIFICATION_PREFERENCE_OPTIONS = [
  { key: 'inAppNotifications', label: 'In-app notifications', description: 'Show updates from your exchanges in Robloxie.' },
  { key: 'wishlistReminders', label: 'Wishlist reminders', description: 'Get reminders to add ideas to your wishlist.' },
  { key: 'giftReminders', label: 'Gift reminders', description: 'Get a nudge to prepare your Secret Santa gift.' },
  { key: 'drawAnnouncements', label: 'Draw announcements', description: 'Know when a new Secret Santa draw is ready.' },
  { key: 'eventDayReminders', label: 'Event-day reminders', description: 'Get a reminder when your exchange day arrives.' },
]

function createProfileDraft(user) {
  const avatar = user.avatar || 'tree'
  return {
    userId: user.id,
    name: user.name || '',
    avatar,
    avatarData: user.avatarData || '',
    avatarFallback: user.avatarFallback || (avatar === 'photo' ? 'tree' : avatar),
  }
}

export default function Profile() {
  const { user, updateProfile, logout } = useAuth()
  return <ProfileContent key={user.id} user={user} updateProfile={updateProfile} logout={logout} />
}

function ProfileContent({ user, updateProfile, logout }) {
  const fileInput = useRef(null)
  const readerRef = useRef(null)
  const uploadRequestRef = useRef(0)
  const [profileDraft, setProfileDraft] = useState(() => createProfileDraft(user))
  const draft = profileDraft.userId === user.id ? profileDraft : createProfileDraft(user)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [photoRemovedMessage, setPhotoRemovedMessage] = useState('')
  const [uploadingUserId, setUploadingUserId] = useState(null)
  const [notificationPreferenceDraft, setNotificationPreferenceDraft] = useState(() => ({
    userId: user.id,
    values: getNotificationPreferences(),
  }))
  const notificationPreferences = notificationPreferenceDraft.userId === user.id
    ? notificationPreferenceDraft.values
    : getNotificationPreferences()
  const [preferencesSaved, setPreferencesSaved] = useState(false)
  const [preferencesError, setPreferencesError] = useState('')
  const isUploading = uploadingUserId === user.id

  useEffect(() => {
    return () => {
      uploadRequestRef.current += 1
      const reader = readerRef.current
      readerRef.current = null
      if (reader?.readyState === 1) reader.abort()
    }
  }, [])

  function isCurrentAccount() {
    return getSession()?.id === user.id
  }

  function invalidateUpload() {
    uploadRequestRef.current += 1
    const reader = readerRef.current
    readerRef.current = null
    if (reader?.readyState === 1) reader.abort()
    setUploadingUserId(null)
    return uploadRequestRef.current
  }

  function updateDraft(changes) {
    setProfileDraft((current) => {
      const activeDraft = current.userId === user.id ? current : createProfileDraft(user)
      return { ...activeDraft, ...changes, userId: user.id }
    })
  }

  function updateNotificationPreference(key, value) {
    if (!isCurrentAccount() || notificationPreferenceDraft.userId !== user.id) {
      setPreferencesError('Your signed-in account changed. Please reload before updating preferences.')
      return
    }
    setPreferencesSaved(false)
    setPreferencesError('')
    try {
      const currentPreferences = notificationPreferenceDraft.values
      const updatedPreferences = saveNotificationPreferences({ ...currentPreferences, [key]: value })
      setNotificationPreferenceDraft({ userId: user.id, values: updatedPreferences })
      setPreferencesSaved(true)
    } catch (saveError) {
      setPreferencesError(saveError.message)
    }
  }

  function selectAvatar(id) {
    invalidateUpload()
    updateDraft({ avatar: id, avatarData: '', avatarFallback: id })
    setError('')
    setSaved(false)
    setPhotoRemovedMessage('')
  }

  function handlePhoto(event) {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    const requestId = invalidateUpload()
    setError('')
    setSaved(false)
    setPhotoRemovedMessage('')
    if (!isCurrentAccount()) {
      setError('Your signed-in account changed. Please reload before updating your profile.')
      return
    }
    if (!ALLOWED_TYPES.includes(file.type)) {
      setError('Choose a JPEG, PNG or WebP image.')
      return
    }
    if (file.size > MAX_PHOTO_SIZE) {
      setError('Choose an image smaller than 2 MB.')
      return
    }
    const reader = new FileReader()
    readerRef.current = reader
    setUploadingUserId(user.id)
    const isCurrentRead = () => (
      uploadRequestRef.current === requestId
      && readerRef.current === reader
      && getSession()?.id === user.id
    )
    const finishRead = () => {
      if (readerRef.current === reader) readerRef.current = null
      setUploadingUserId((current) => current === user.id ? null : current)
    }
    reader.onload = () => {
      if (!isCurrentRead()) return
      finishRead()
      if (typeof reader.result !== 'string') {
        setError('We could not read that image. Please choose another file.')
        return
      }
      const activeDraft = profileDraft.userId === user.id ? profileDraft : createProfileDraft(user)
      updateDraft({
        avatar: 'photo',
        avatarData: reader.result,
        avatarFallback: activeDraft.avatar === 'photo' ? activeDraft.avatarFallback : activeDraft.avatar,
      })
    }
    reader.onerror = () => {
      if (!isCurrentRead()) return
      finishRead()
      setError('We could not read that image. Please choose another file.')
    }
    try {
      reader.readAsDataURL(file)
    } catch {
      if (isCurrentRead()) {
        finishRead()
        setError('We could not read that image. Please choose another file.')
      }
    }
  }

  function removePhoto() {
    invalidateUpload()
    setError('')
    setSaved(false)
    if (!isCurrentAccount() || profileDraft.userId !== user.id) {
      setError('Your signed-in account changed. Please reload before updating your profile.')
      return
    }
    try {
      updateProfile({ avatar: draft.avatarFallback, avatarData: '', avatarFallback: draft.avatarFallback })
      updateDraft({ avatar: draft.avatarFallback, avatarData: '', avatarFallback: draft.avatarFallback })
      setPhotoRemovedMessage(draft.name.trim() !== user.name
        ? 'Your photo was removed and your previous avatar restored immediately. Your display name changes are still unsaved.'
        : 'Your photo was removed and your previous avatar restored immediately.')
    } catch (saveError) {
      setError(saveError.message)
    }
  }

  async function submit(event) {
  event.preventDefault()
  setError('')
  setSaved(false)
  setPhotoRemovedMessage('')

  if (isUploading) {
    setError('Wait for your photo to finish loading before saving your profile.')
    return
  }

  if (!isCurrentAccount() || profileDraft.userId !== user.id) {
    setError('Your signed-in account changed. Please reload before saving your profile.')
    return
  }

  try {
    const updated = await updateProfile({
      name: draft.name.trim(),
      avatar: draft.avatar,
    })

    setProfileDraft(createProfileDraft(updated))
    setSaved(true)
  } catch (saveError) {
    setError(saveError.message)
  }
}

  return <div className="profile-page">
    <Link className="back-link" to="/dashboard">← Back to your exchanges</Link>
    <PageTitle eyebrow="A LITTLE ABOUT YOU" title="Your profile" detail="Make your account feel a little more like you." />
    <SeasonalNote motif="ornament" className="profile-seasonal-note">Choose the little touches that make this corner feel like yours.</SeasonalNote>
    <form onSubmit={submit} className="profile-layout">
      <section className="profile-card profile-editor">
        <div className="profile-preview">
          <div className="profile-avatar-wrap"><AvatarArt type={draft.avatar} photo={draft.avatarData} className="profile-avatar-large" />{draft.avatar === 'photo' && <button type="button" className="remove-photo" disabled onClick={removePhoto}>Remove photo</button>}</div>
          <div><span className="eyebrow">YOUR GIFTING IDENTITY</span><h2>{draft.name.trim() || 'Your name'}</h2><p>{user.email}</p></div>
        </div>
        <label className="field profile-name-field"><span>Display name</span><input
  value={draft.name}
  onChange={(event) => {
    updateDraft({ name: event.target.value })
    setSaved(false)
  }}
  aria-describedby="profile-read-only-note"
  autoComplete="name"
  minLength={2}
  maxLength={80}
  required
  placeholder="Your name"
/></label>
        <p id="profile-read-only-note" className="form-hint">Your display name and avatar are saved to your account.</p>

        <div className="avatar-picker"><div className="avatar-picker-heading"><div><h3>Choose your holiday avatar</h3><p>Pick one that feels like you.</p></div><span>10 to choose from</span></div>
          <div className="avatar-grid" role="group" aria-label="Choose a holiday avatar">{avatarOptions.map((option) => <button key={option.id} type="button" className={`avatar-option ${draft.avatar === option.id ? 'selected' : ''}`} onClick={() => selectAvatar(option.id)} aria-pressed={draft.avatar === option.id} aria-label={`Choose ${option.label}`}><AvatarArt type={option.id} /><span>{option.label}</span></button>)}</div>
        </div>

        <div className={`upload-card ${draft.avatar === 'photo' ? 'upload-selected' : ''}`}>
          <div className="upload-symbol">↑</div><div className="upload-copy"><b>Use your own picture</b><span>JPEG, PNG or WebP · up to 2 MB</span></div>
          <input ref={fileInput} className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp" onChange={handlePhoto} aria-label="Upload a profile picture" disabled />
          <Button type="button" variant="secondary" className="upload-button" disabled onClick={() => fileInput.current?.click()}>Upload photo</Button>
        </div>
        {isUploading && <p role="status">Reading your photo…</p>}
        {error && <Notice>{error}</Notice>}{saved && <Notice tone="success">Your profile has been saved. It will be here next time you sign in.</Notice>}{photoRemovedMessage && <Notice tone="success">{photoRemovedMessage}</Notice>}
        <div className="profile-save-row"><span>Your display name and avatar appear in your dashboard.</span><Button type="submit">Save profile <span>↗</span></Button></div>
      </section>

      <aside className="profile-side">
        <section className="profile-card settings-card"><span className="eyebrow">ACCOUNT SETTINGS</span><h2>The basics</h2><div className="account-detail"><span>EMAIL ADDRESS</span><b>{user.email}</b><small>Your email is used to sign in and cannot be changed here.</small></div><div className="account-detail password-setting"><span>PASSWORD</span><b>Keep your account snug</b><small>Password changes will be available when account services are connected.</small><button type="button" disabled>Change password · coming soon</button></div></section>
        <section className="profile-card settings-card notification-preferences-card" aria-labelledby="notification-preferences-heading">
          <span className="eyebrow">YOUR UPDATES</span>
          <h2 id="notification-preferences-heading">Notification preferences</h2>
          <div className="notification-preferences-list">{NOTIFICATION_PREFERENCE_OPTIONS.map(({ key, label, description }) => <label className="notification-preference" key={key}>
            <span className="notification-preference-copy"><strong>{label}</strong><small id={`notification-preference-${key}-description`}>{description}</small></span>
            <span className="notification-preference-control">
              <input type="checkbox" role="switch" aria-label={label} aria-describedby={`notification-preference-${key}-description`} checked={notificationPreferences[key]} onChange={(event) => updateNotificationPreference(key, event.currentTarget.checked)} />
              <span className="notification-preference-switch" aria-hidden="true" />
            </span>
          </label>)}</div>
          {preferencesError && <Notice>{preferencesError}</Notice>}
          {preferencesSaved && <p className="notification-preferences-saved" role="status">Notification preferences saved.</p>}
        </section>
        <section className="profile-card logout-card"><div><span className="eyebrow">THAT’S A WRAP</span><h2>Taking a break?</h2><p>You can log out and come back whenever you like.</p></div><Button type="button" variant="secondary" onClick={logout}>Log out</Button></section>
      </aside>
    </form>
  </div>
}

import { apiClient } from './api.js'

const TOKEN_KEY = 'robloxie.accessToken'
const profiles = new Map()
let currentProfile = null
let unauthenticatedRequests = 0

function storedToken() {
  return window.sessionStorage.getItem(TOKEN_KEY)
}

function cacheProfile(data) {
  if (!data || typeof data.id !== 'string' || typeof data.name !== 'string' || typeof data.email !== 'string') {
    throw new Error('The API returned an invalid user profile.')
  }

  const avatarFallback = data.avatar_fallback || 'tree'
  const profile = {
    id: data.id,
    name: data.name,
    email: data.email,
    avatar: data.avatar === 'photo' ? avatarFallback : data.avatar || avatarFallback,
    avatarData: '',
    avatarFallback,
  }
  currentProfile = profile
  profiles.set(profile.id, profile)
  return profile
}

function clearCurrentProfile() {
  currentProfile = null
  profiles.clear()
}

function clearAuthentication(error) {
  if (unauthenticatedRequests > 0) return
  window.sessionStorage.removeItem(TOKEN_KEY)
  clearCurrentProfile()
  const event = new Event('robloxie:auth-unauthorized')
  event.detail = error?.message || ''
  window.dispatchEvent(event)
}

apiClient.setTokenProvider(storedToken)
apiClient.setUnauthorizedHandler(clearAuthentication)

async function requestAsGuest(request) {
  unauthenticatedRequests += 1
  try {
    return await request()
  } finally {
    unauthenticatedRequests -= 1
  }
}

export function getSession() {
  return currentProfile
}

export function getProfileById(userId) {
  return profiles.get(userId) || null
}

export function setSessionForTesting(profile) {
  if (typeof window !== 'undefined' && 'sessionStorage' in window) {
    throw new Error('Test session profiles are available only outside a browser.')
  }
  profiles.clear()
  currentProfile = profile
  if (profile?.id) profiles.set(profile.id, profile)
}

export async function restoreSession() {
  if (!storedToken()) {
    clearCurrentProfile()
    return null
  }

  return cacheProfile(await apiClient.get('/me'))
}

export async function register({ name, email, password }) {
  const cleanName = typeof name === 'string' ? name.trim() : ''
  const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : ''
  const cleanPassword = typeof password === 'string' ? password : ''
  const nameLength = Array.from(cleanName).length
  const passwordLength = Array.from(cleanPassword).length

  if (nameLength < 2 || nameLength > 80) {
    throw new Error('Your name must be between 2 and 80 characters.')
  }
  if (!cleanEmail) throw new Error('Enter your email address to continue.')
  if (passwordLength < 12 || passwordLength > 128) {
    throw new Error('Choose a password between 12 and 128 characters.')
  }

  await requestAsGuest(() => apiClient.post('/signup', { name: cleanName, email: cleanEmail, password: cleanPassword }, { token: null }))
  return login({ email: cleanEmail, password: cleanPassword })
}

export async function login({ email, password }) {
  const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : ''
  const cleanPassword = typeof password === 'string' ? password : ''
  if (!cleanEmail) throw new Error('Enter your email address to continue.')
  if (!cleanPassword) throw new Error('Enter your password to continue.')

  const session = await requestAsGuest(() => apiClient.post('/login', { email: cleanEmail, password: cleanPassword }, { token: null }))
  if (typeof session?.access_token !== 'string' || !session.access_token) {
    throw new Error('The API returned an invalid sign-in response.')
  }

  window.sessionStorage.setItem(TOKEN_KEY, session.access_token)
  try {
    return cacheProfile(await apiClient.get('/me'))
  } catch (error) {
    window.sessionStorage.removeItem(TOKEN_KEY)
    clearCurrentProfile()
    throw error
  }
}

export async function logout() {
  const token = storedToken()
  window.sessionStorage.removeItem(TOKEN_KEY)
  clearCurrentProfile()
  if (token) await apiClient.post('/logout', undefined, { token })
}

export async function updateProfile({ name, avatar }) {
  const cleanName = typeof name === 'string' ? name.trim() : ''

  if (Array.from(cleanName).length < 2 || Array.from(cleanName).length > 80) {
    throw new Error('Your name must be between 2 and 80 characters.')
  }

  if (typeof avatar !== 'string' || !avatar) {
    throw new Error('Please choose a valid avatar.')
  }

  const updatedProfile = await apiClient.patch('/me', {
    name: cleanName,
    avatar,
  })

  return cacheProfile(updatedProfile)
}

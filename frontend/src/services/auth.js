import { readStorage, writeStorage } from './storage.js'

const ACCOUNT_KEY = 'accounts'
const SESSION_KEY = 'session'
const PASSWORD_ITERATIONS = 120_000
const MAX_PROFILE_IMAGE_DATA_LENGTH = 2_800_000
const AVATAR_IDS = ['tree', 'reindeer', 'snowman', 'santa', 'mrs-claus', 'teddy', 'penguin', 'fox', 'gift', 'snowflake']

function accounts() {
  return readStorage(ACCOUNT_KEY, [])
}

function profileFor(account) {
  return {
    id: account.id,
    name: account.name,
    email: account.email,
    avatar: account.avatar || 'tree',
    avatarData: account.avatarData || '',
    avatarFallback: account.avatarFallback || 'tree',
  }
}

export function getSession() {
  const session = readStorage(SESSION_KEY, null)
  if (!session) return null
  const account = accounts().find((savedAccount) => savedAccount.id === session.id)
  return account ? profileFor(account) : session
}

export function getProfileById(userId) {
  const account = accounts().find((savedAccount) => savedAccount.id === userId)
  return account ? profileFor(account) : null
}

async function passwordVerifier(password, salt) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  )
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PASSWORD_ITERATIONS },
    key,
    256,
  )
  return Array.from(new Uint8Array(bits), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function newSalt() {
  return crypto.getRandomValues(new Uint8Array(16))
}

function encodeSalt(salt) {
  return Array.from(salt, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function decodeSalt(value) {
  return new Uint8Array(value.match(/.{2}/g).map((byte) => Number.parseInt(byte, 16)))
}

function sameVerifier(left, right) {
  if (left.length !== right.length) return false
  let difference = 0
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index)
  }
  return difference === 0
}

export async function register({ name, email, password }) {
  const cleanEmail = email.trim().toLowerCase()
  const cleanName = name.trim()
  if (!cleanName) throw new Error('Enter your full name to continue.')
  if (!cleanEmail) throw new Error('Enter your email address to continue.')
  if (!password) throw new Error('Enter a password to continue.')
  if (password.length < 8) throw new Error('Choose a password with at least 8 characters.')

  const users = accounts()
  const existingUserIndex = users.findIndex((user) => user.email === cleanEmail)
  const existingUser = users[existingUserIndex]
  if (existingUser?.passwordSalt && existingUser?.passwordHash) {
    throw new Error('An account with this email already exists. Try logging in instead.')
  }
  const salt = newSalt()
  const account = {
    id: existingUser?.id || crypto.randomUUID(),
    name: cleanName,
    email: cleanEmail,
    avatar: 'tree',
    avatarData: '',
    avatarFallback: 'tree',
    passwordSalt: encodeSalt(salt),
    passwordHash: await passwordVerifier(password, salt),
  }
  if (existingUserIndex >= 0) users[existingUserIndex] = account
  else users.push(account)
  writeStorage(ACCOUNT_KEY, users)
  const user = profileFor(account)
  writeStorage(SESSION_KEY, { id: user.id })
  return user
}

export async function login({ email, password }) {
  const cleanEmail = email.trim().toLowerCase()
  if (!cleanEmail) throw new Error('Enter your email address to continue.')
  if (!password) throw new Error('Enter your password to continue.')

  const account = accounts().find((savedAccount) => savedAccount.email === cleanEmail)
  if (!account) throw new Error('No demo account found for this email. Create an account first.')

  if (!account.passwordSalt || !account.passwordHash) {
    throw new Error('This demo account predates password verification. Create it again from signup to set a password.')
  }
  const verifier = await passwordVerifier(password, decodeSalt(account.passwordSalt))
  if (!sameVerifier(verifier, account.passwordHash)) {
    throw new Error('Incorrect password. Check it and try again.')
  }

  const user = profileFor(account)
  writeStorage(SESSION_KEY, { id: user.id })
  return user
}

export function updateProfile(userId, { name, avatar, avatarData = '', avatarFallback }) {
  const users = accounts()
  const index = users.findIndex((account) => account.id === userId)
  if (index < 0) throw new Error('We could not find your demo account. Please log in again.')

  const cleanName = name === undefined ? users[index].name : name.trim()
  if (cleanName.length < 2 || cleanName.length > 80) {
    throw new Error('Your display name must be between 2 and 80 characters.')
  }
  if (!AVATAR_IDS.includes(avatar) && avatar !== 'photo') {
    throw new Error('Choose one of the available holiday avatars.')
  }
  const fallback = avatar === 'photo' ? avatarFallback : avatar
  if (!AVATAR_IDS.includes(fallback)) throw new Error('Choose a Christmas avatar to restore if you remove your photo.')
  if (avatar === 'photo' && !/^data:image\/(?:png|jpeg|webp);base64,/.test(avatarData)) {
    throw new Error('Choose a valid PNG, JPEG or WebP profile photo.')
  }
  if (avatar === 'photo' && avatarData.length > MAX_PROFILE_IMAGE_DATA_LENGTH) {
    throw new Error('Choose an image smaller than 2 MB.')
  }

  const updatedAccount = {
    ...users[index],
    name: cleanName,
    avatar,
    avatarData: avatar === 'photo' ? avatarData : '',
    avatarFallback: fallback,
  }
  users[index] = updatedAccount
  writeStorage(ACCOUNT_KEY, users)

  const user = profileFor(updatedAccount)
  if (getSession()?.id === userId) writeStorage(SESSION_KEY, { id: user.id })
  return user
}

export function logout() {
  window.localStorage.removeItem('robloxie.' + SESSION_KEY)
}

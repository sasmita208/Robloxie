import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import { getProfileById, getSession, login, logout, register, updateProfile } from './auth.js'
import { postLoginPath } from '../utils/authNavigation.js'

const data = new Map()
globalThis.window = {
  localStorage: {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  },
}

beforeEach(() => data.clear())

async function createAccount() {
  return register({ name: 'Riley Morgan', email: 'riley@example.com', password: 'holiday-pass-1' })
}

describe('demo authentication', () => {
  it('always sends a successful login to the dashboard, ignoring stale exchange return paths', () => {
    assert.equal(postLoginPath('/exchange/old-piper-exchange'), '/dashboard')
    assert.equal(postLoginPath('/exchange/join?code=WINTER25'), '/dashboard')
  })

  it('accepts the correct password and persists the profile session', async () => {
    const created = await createAccount()
    logout()

    const signedIn = await login({ email: ' RILEY@example.com ', password: 'holiday-pass-1' })

    assert.equal(signedIn.id, created.id)
    assert.deepEqual(getSession(), created)
    const storedAccounts = JSON.parse(data.get('robloxie.accounts'))
    assert.equal(storedAccounts[0].passwordHash.length, 64)
    assert.equal(storedAccounts[0].passwordSalt.length, 32)
    assert.equal(JSON.stringify(storedAccounts).includes('holiday-pass-1'), false)
    assert.equal(JSON.stringify(getSession()).includes('passwordHash'), false)
  })

  it('rejects an incorrect password without creating a session', async () => {
    await createAccount()
    logout()

    await assert.rejects(
      login({ email: 'riley@example.com', password: 'wrong-password' }),
      /Incorrect password/,
    )
    assert.equal(getSession(), null)
  })

  it('rejects an email that is not registered', async () => {
    await assert.rejects(
      login({ email: 'unknown@example.com', password: 'holiday-pass-1' }),
      /No demo account found/,
    )
    assert.equal(getSession(), null)
  })

  it('rejects empty email and password fields', async () => {
    await assert.rejects(login({ email: '', password: 'holiday-pass-1' }), /Enter your email address/)
    await assert.rejects(login({ email: 'riley@example.com', password: '' }), /Enter your password/)
    assert.equal(getSession(), null)
  })

  it('logs out and keeps a successful session available after reading storage again', async () => {
    const created = await createAccount()
    assert.deepEqual(getSession(), created)

    logout()

    assert.equal(getSession(), null)
    await login({ email: created.email, password: 'holiday-pass-1' })
    assert.deepEqual(getSession(), created)
  })

  it('restores and persists the previous holiday avatar when removing a photo', async () => {
    const created = await createAccount()
    updateProfile(created.id, {
      name: created.name,
      avatar: 'photo',
      avatarData: 'data:image/png;base64,ZmFrZQ==',
      avatarFallback: 'reindeer',
    })
    logout()
    await login({ email: created.email, password: 'holiday-pass-1' })
    assert.equal(getSession().avatar, 'photo')
    assert.equal(getSession().avatarFallback, 'reindeer')

    updateProfile(created.id, { avatar: 'reindeer', avatarFallback: 'reindeer' })
    logout()
    await login({ email: created.email, password: 'holiday-pass-1' })

    assert.equal(getSession().avatar, 'reindeer')
    assert.equal(getSession().avatarData, '')
    assert.equal(getSession().avatarFallback, 'reindeer')
  })

  it('keeps names isolated and persistent across two accounts and repeated logins', async () => {
    const alice = await register({ name: 'Alice', email: 'alice@example.com', password: 'alice-password-1' })
    updateProfile(alice.id, { name: 'Alice Wonderland', avatar: alice.avatar, avatarData: '', avatarFallback: alice.avatarFallback })
    assert.equal(getSession().name, 'Alice Wonderland')
    logout()

    await register({ name: 'Bob', email: 'bob@example.com', password: 'bob-password-1' })
    logout()
    const bob = await login({ email: 'bob@example.com', password: 'bob-password-1' })
    assert.equal(bob.name, 'Bob')
    assert.equal(getProfileById(alice.id).name, 'Alice Wonderland')
    updateProfile(bob.id, { name: 'Bob Builder', avatar: bob.avatar, avatarData: '', avatarFallback: bob.avatarFallback })
    assert.equal(getSession().name, 'Bob Builder')
    logout()

    const aliceAgain = await login({ email: 'alice@example.com', password: 'alice-password-1' })
    assert.equal(aliceAgain.name, 'Alice Wonderland')
    assert.equal(getProfileById(bob.id).name, 'Bob Builder')
    logout()

    const bobAgain = await login({ email: 'bob@example.com', password: 'bob-password-1' })
    assert.equal(bobAgain.name, 'Bob Builder')
    assert.equal(getProfileById(alice.id).name, 'Alice Wonderland')
  })

  it('preserves complete display names with spaces and emoji', async () => {
    const user = await register({ name: 'Pyper Wolf', email: 'pyper@example.com', password: 'pyper-password-1' })
    assert.equal(user.name, 'Pyper Wolf')

    updateProfile(user.id, { name: 'Alice Wonderland', avatar: user.avatar, avatarFallback: user.avatarFallback })
    assert.equal(getSession().name, 'Alice Wonderland')

    updateProfile(user.id, { name: 'Pyper Wolf 🥰', avatar: user.avatar, avatarFallback: user.avatarFallback })
    logout()
    const signedIn = await login({ email: user.email, password: 'pyper-password-1' })
    assert.equal(signedIn.name, 'Pyper Wolf 🥰')
  })
})

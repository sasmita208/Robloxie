import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  API_BASE_URL,
  ApiError,
  ApiNetworkError,
  ApiResponseError,
  createApiClient,
} from './api.js'

const BASE_URL = 'http://127.0.0.1:8000'

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('shared API client', () => {
  it('uses the local backend URL by default and returns successful JSON', async () => {
    let requestedUrl
    const client = createApiClient({
      fetchImpl: async (url) => {
        requestedUrl = url
        return jsonResponse({ id: 7, status: 'open' })
      },
    })

    assert.equal(API_BASE_URL, BASE_URL)
    assert.deepEqual(await client.get('/groups/7'), { id: 7, status: 'open' })
    assert.equal(requestedUrl, `${BASE_URL}/groups/7`)
  })

  it('resolves endpoint paths under a configured API base path', async () => {
    let requestedUrl
    const client = createApiClient({
      baseUrl: 'https://api.example.test/v1/',
      fetchImpl: async (url) => {
        requestedUrl = url
        return jsonResponse({ ok: true })
      },
    })

    await client.get('/groups')
    assert.equal(requestedUrl, 'https://api.example.test/v1/groups')
  })

  it('returns null for empty and 204 responses', async () => {
    const responses = [new Response(null, { status: 200 }), new Response(null, { status: 204 })]
    const client = createApiClient({ fetchImpl: async () => responses.shift() })

    assert.equal(await client.get('/empty'), null)
    assert.equal(await client.delete('/groups/1'), null)
  })

  it('supports all documented methods and serializes JSON request bodies', async () => {
    const requests = []
    const client = createApiClient({
      fetchImpl: async (url, options) => {
        requests.push({ url, options })
        return jsonResponse({ ok: true })
      },
    })
    const payload = { name: 'Holiday group' }

    await client.get('/groups')
    await client.post('/groups', payload)
    await client.patch('/groups/1', payload)
    await client.put('/groups/1', payload)
    await client.delete('/groups/1')

    assert.deepEqual(requests.map(({ options }) => options.method), ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'])
    for (const { options } of requests.slice(1, 4)) {
      assert.equal(options.headers.get('Content-Type'), 'application/json')
      assert.equal(options.body, JSON.stringify(payload))
    }
    assert.equal(requests[0].options.body, undefined)
    assert.equal(requests[4].options.body, undefined)
  })

  it('attaches the bearer token from an explicit option or configured provider', async () => {
    const authorizationHeaders = []
    const client = createApiClient({
      getToken: () => 'provider-token',
      fetchImpl: async (_url, options) => {
        authorizationHeaders.push(options.headers.get('Authorization'))
        return jsonResponse({ ok: true })
      },
    })

    await client.get('/me')
    await client.get('/me', { token: 'request-token' })

    assert.deepEqual(authorizationHeaders, ['Bearer provider-token', 'Bearer request-token'])
  })

  it('uploads FormData without setting a multipart Content-Type header', async () => {
    let requestOptions
    const formData = new FormData()
    formData.append('file', new Blob(['image-bytes'], { type: 'image/png' }), 'avatar.png')
    const client = createApiClient({
      fetchImpl: async (_url, options) => {
        requestOptions = options
        return jsonResponse({ avatar_url: '/media/avatars/key' })
      },
    })

    const result = await client.put('/me/avatar/photo', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      token: 'photo-token',
    })

    assert.equal(result.avatar_url, '/media/avatars/key')
    assert.equal(requestOptions.body, formData)
    assert.equal(requestOptions.headers.has('Content-Type'), false)
    assert.equal(requestOptions.headers.get('Authorization'), 'Bearer photo-token')
  })

  it('preserves API status and safe detail for backend errors', async () => {
    const statuses = [401, 403, 404, 409, 413, 415, 422]
    for (const status of statuses) {
      const detail = status === 422
        ? [{ loc: ['body', 'name'], msg: 'Name is too short.', type: 'string_too_short', input: 'private-value' }]
        : `Backend rejected request with ${status}.`
      const client = createApiClient({
        fetchImpl: async () => jsonResponse({ detail }, status),
      })

      await assert.rejects(client.get('/test'), (error) => {
        assert.ok(error instanceof ApiError)
        assert.equal(error.status, status)
        if (status === 422) {
          assert.deepEqual(error.validationErrors, [{
            loc: ['body', 'name'],
            msg: 'Name is too short.',
            type: 'string_too_short',
          }])
          assert.equal(JSON.stringify(error).includes('private-value'), false)
        } else {
          assert.equal(error.detail, detail)
          assert.equal(error.message, detail)
        }
        return true
      })
    }
  })

  it('invokes the central 401 handler before rejecting the request', async () => {
    const handledStatuses = []
    const client = createApiClient({
      onUnauthorized: (error) => handledStatuses.push(error.status),
      fetchImpl: async () => jsonResponse({ detail: 'Token expired.' }, 401),
    })

    await assert.rejects(client.get('/me'), (error) => error instanceof ApiError && error.status === 401)
    assert.deepEqual(handledStatuses, [401])
  })

  it('reports network failures without exposing request credentials', async () => {
    const client = createApiClient({
      fetchImpl: async () => { throw new TypeError('network failure') },
    })

    await assert.rejects(client.get('/me', { token: 'do-not-leak-this-token' }), (error) => {
      assert.ok(error instanceof ApiNetworkError)
      assert.equal(error.status, null)
      assert.match(error.message, /Could not connect/)
      assert.equal(error.message.includes('do-not-leak-this-token'), false)
      return true
    })
  })

  it('disables caching and refuses cross-origin requests', async () => {
    let requestOptions
    const client = createApiClient({
      fetchImpl: async (_url, options) => {
        requestOptions = options
        return jsonResponse({ ok: true })
      },
    })

    await client.get('/private')
    assert.equal(requestOptions.cache, 'no-store')
    await assert.rejects(client.get('https://attacker.example/collect'), /configured API origin/)
  })

  it('rejects malformed JSON success responses with their HTTP status', async () => {
    const client = createApiClient({
      fetchImpl: async () => new Response('{not json', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    })

    await assert.rejects(client.get('/groups'), (error) => {
      assert.ok(error instanceof ApiResponseError)
      assert.equal(error.status, 200)
      return true
    })
  })
})

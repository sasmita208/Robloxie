const DEFAULT_API_BASE_URL = 'http://127.0.0.1:8000'
const configuredApiBaseUrl = import.meta.env?.VITE_API_BASE_URL

function normalizeBaseUrl(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw new TypeError('VITE_API_BASE_URL must be a valid absolute URL.')
  }

  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new TypeError('VITE_API_BASE_URL must use HTTP or HTTPS and must not contain credentials.')
  }

  url.search = ''
  url.hash = ''
  url.pathname = url.pathname.replace(/\/+$/, '')
  return url.toString().replace(/\/$/, '')
}

export const API_BASE_URL = normalizeBaseUrl(configuredApiBaseUrl || DEFAULT_API_BASE_URL)

const ERROR_MESSAGES = {
  401: 'Your session has expired or is invalid. Please sign in again.',
  403: 'You do not have permission to perform this action.',
  404: 'The requested resource was not found or is unavailable.',
  409: 'This action conflicts with the current state. Refresh and try again.',
  413: 'The uploaded file is too large.',
  415: 'The uploaded file type is not supported.',
  422: 'Some of the supplied information is invalid.',
}

function safeValidationDetails(detail) {
  if (!Array.isArray(detail)) return null

  return detail.flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return []
    const safeEntry = {}
    if (Array.isArray(entry.loc)) {
      safeEntry.loc = entry.loc.filter((part) => typeof part === 'string' || typeof part === 'number')
    }
    if (typeof entry.msg === 'string') safeEntry.msg = entry.msg
    if (typeof entry.type === 'string') safeEntry.type = entry.type
    return Object.keys(safeEntry).length ? [safeEntry] : []
  })
}

function errorMessage(status, detail) {
  if (typeof detail === 'string' && detail.trim()) return detail
  if (Array.isArray(detail)) {
    const messages = detail.map((entry) => entry.msg).filter((message) => typeof message === 'string' && message.trim())
    if (messages.length) return messages.join(' ')
  }
  return ERROR_MESSAGES[status] || `The API request failed with status ${status}.`
}

export class ApiError extends Error {
  constructor(status, detail) {
    const safeDetail = typeof detail === 'string' && detail.trim()
      ? detail
      : safeValidationDetails(detail)
    super(errorMessage(status, safeDetail))
    this.name = 'ApiError'
    this.status = status
    this.detail = safeDetail
    this.validationErrors = Array.isArray(safeDetail) ? safeDetail : []
  }
}

export class ApiNetworkError extends Error {
  constructor(cause) {
    super('Could not connect to the Robloxie API. Check your connection and try again.', { cause })
    this.name = 'ApiNetworkError'
    this.status = null
  }
}

export class ApiResponseError extends Error {
  constructor(status) {
    super('The API returned an invalid JSON response.')
    this.name = 'ApiResponseError'
    this.status = status
  }
}

async function readResponseBody(response) {
  let text
  try {
    text = await response.text()
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    throw new ApiNetworkError(error)
  }

  if (!text) return { data: null, invalidJson: false }

  const contentType = response.headers.get('content-type') || ''
  if (!contentType.toLowerCase().includes('json')) {
    return { data: null, invalidJson: true }
  }

  try {
    return { data: JSON.parse(text), invalidJson: false }
  } catch {
    return { data: null, invalidJson: true }
  }
}

function getErrorDetail(data) {
  if (!data || typeof data !== 'object' || !Object.hasOwn(data, 'detail')) return null
  return data.detail
}

function apiUrl(baseUrl, path) {
  if (typeof path !== 'string' || !path || path.startsWith('//') || /^[a-z][a-z\d+.-]*:/i.test(path)) {
    throw new TypeError('API paths must be non-empty paths on the configured API origin.')
  }

  const base = new URL(baseUrl)
  base.pathname = `${base.pathname.replace(/\/+$/, '')}/`
  const url = new URL(path.replace(/^\/+/, ''), base)
  if (url.origin !== base.origin) {
    throw new TypeError('API paths must stay on the configured API origin.')
  }
  return url
}

export function createApiClient({
  baseUrl = API_BASE_URL,
  fetchImpl = globalThis.fetch,
  getToken = () => null,
  onUnauthorized = () => {},
} = {}) {
  const normalizedBaseUrl = normalizeBaseUrl(baseUrl)
  let tokenProvider = getToken
  let unauthorizedHandler = onUnauthorized

  if (typeof tokenProvider !== 'function' || typeof unauthorizedHandler !== 'function') {
    throw new TypeError('API client token and unauthorized handlers must be functions.')
  }

  async function request(path, { method = 'GET', token, body, headers, signal } = {}) {
    const requestMethod = String(method).toUpperCase()
    if (!['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(requestMethod)) {
      throw new TypeError(`Unsupported API method: ${requestMethod}.`)
    }

    const url = apiUrl(normalizedBaseUrl, path)
    const requestHeaders = new Headers(headers)
    requestHeaders.set('Accept', 'application/json')
    requestHeaders.delete('Authorization')

    let requestBody
    if (body !== undefined) {
      if (typeof FormData !== 'undefined' && body instanceof FormData) {
        requestBody = body
        requestHeaders.delete('Content-Type')
      } else {
        requestHeaders.set('Content-Type', 'application/json')
        requestBody = JSON.stringify(body)
      }
    }

    const accessToken = token === undefined ? await tokenProvider() : token
    if (accessToken !== null && accessToken !== undefined && accessToken !== '') {
      if (typeof accessToken !== 'string') throw new TypeError('The API access token must be a string.')
      requestHeaders.set('Authorization', `Bearer ${accessToken}`)
    }

    if (typeof fetchImpl !== 'function') {
      throw new TypeError('Fetch is unavailable in this environment.')
    }

    let response
    try {
      response = await fetchImpl(url.toString(), {
        method: requestMethod,
        headers: requestHeaders,
        body: requestBody,
        signal,
        cache: 'no-store',
      })
    } catch (error) {
      if (error?.name === 'AbortError') throw error
      throw new ApiNetworkError(error)
    }

    const { data, invalidJson } = await readResponseBody(response)
    if (!response.ok) {
      const error = new ApiError(response.status, getErrorDetail(data))
      if (response.status === 401) await unauthorizedHandler(error)
      throw error
    }
    if (invalidJson) throw new ApiResponseError(response.status)
    return data
  }

  const client = {
    request,
    get: (path, options = {}) => request(path, { ...options, method: 'GET' }),
    post: (path, body, options = {}) => request(path, { ...options, method: 'POST', body }),
    patch: (path, body, options = {}) => request(path, { ...options, method: 'PATCH', body }),
    put: (path, body, options = {}) => request(path, { ...options, method: 'PUT', body }),
    delete: (path, options = {}) => request(path, { ...options, method: 'DELETE' }),
    setTokenProvider(provider) {
      if (typeof provider !== 'function') throw new TypeError('The API token provider must be a function.')
      tokenProvider = provider
    },
    setUnauthorizedHandler(handler) {
      if (typeof handler !== 'function') throw new TypeError('The API unauthorized handler must be a function.')
      unauthorizedHandler = handler
    },
  }

  return Object.freeze(client)
}

export const apiClient = createApiClient()

export function createInvitationLink(inviteCode, origin = window.location.origin) {
  const url = new URL('/exchange/join', origin)
  url.searchParams.set('code', inviteCode)
  return url.toString()
}

export function inviteCodeFromSearch(search) {
  return new URLSearchParams(search).get('code') || ''
}

export function protectedReturnTo(location) {
  return `${location.pathname}${location.search}${location.hash}`
}

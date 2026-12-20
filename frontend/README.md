# Secret Santa, Sorted · Frontend

React and Vite prototype for creating and joining Secret Santa exchanges. The app uses React Router and stores demo profiles, the active session, and exchanges in this browser's local storage.

## Run locally

```sh
npm install
npm run dev
```

From this directory, `npm run build` creates a production build and `npm run lint` runs Oxlint.

The shared API client uses `http://127.0.0.1:8000` by default. Override the backend URL with Vite's `VITE_API_BASE_URL` environment variable when starting or building the frontend.

## Demo authentication

Create an account with a name, email, and password of at least eight characters. The browser stores a salted PBKDF2 password verifier rather than the password itself. Login requires both a registered email and the matching password. This is demo authentication, not production-secure authentication.

Accounts created before password verification was added can be upgraded by signing up again with the same email and a new password.

The sample exchange uses invite code `SANTA25`. Demo data remains in local storage for this browser. Clear the `robloxie.*` local-storage entries to reset it.

The frontend includes exchange-scoped wishlists and a mock restriction request/review flow. Organisers can approve requests directionally or bidirectionally, add/remove restrictions, and finalise them before running the demo draw. Pending and rejected requests do not affect matching. This remains browser-local demo functionality and is not backend-connected. Draw assignments are generated in the frontend and are not secure or suitable for production use.

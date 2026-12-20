# AWS deployment notes

This document describes the hackathon demonstration deployment. Do not treat the temporary tunnel hostname as a permanent production URL.

## Components

- EC2 Ubuntu instance in `ap-south-1` (Mumbai).
- FastAPI/Uvicorn running as the `robloxie.service` systemd unit.
- Nginx serving the Vite production build from `/var/www/robloxie`.
- Nginx proxies backend API routes to `http://127.0.0.1:8000`.
- SQLite database stored at `/var/lib/robloxie/secret_santa.sqlite3`.
- Profile photos stored under `/var/lib/robloxie/profile_photos/`.
- JWT signing key stored outside version control at `backend/secrets/jwt.key` in the deployment checkout.
- Cloudflare Quick Tunnel forwards HTTPS traffic to the EC2 Nginx listener on port 80.

## Operational checks

Check the backend service:

```bash
sudo systemctl status robloxie --no-pager
sudo journalctl -u robloxie -n 100 --no-pager
```

Check Nginx:

```bash
sudo nginx -t
sudo systemctl status nginx --no-pager
sudo tail -n 100 /var/log/nginx/access.log
```

Check the local health endpoint on the EC2 instance:

```bash
curl http://127.0.0.1:8000/health
```

Check the public health endpoint using the currently active demo HTTPS hostname:

```text
https://<current-demo-hostname>/health
```

## Frontend build

The Vite API base URL is embedded at build time. Set `VITE_API_BASE_URL` to the intended public API origin before running `npm run build`. Rebuild and publish `frontend/dist/` after changing it.

## Important operational limitations

- Cloudflare Quick Tunnel URLs are temporary. Keep the tunnel process running for the duration of a demo; restarting it may produce a different hostname.
- The EC2 instance must remain running for the website and API to be available.
- The SQLite database and profile-photo directory must remain on persistent storage and must be backed up before risky changes.
- Do not expose port 8000 publicly. Use Nginx as the public origin.
- The deployment should use HTTPS for user credentials and private data.
- Review AWS credits, usage and billing regularly. Stop resources when no longer needed.
- Do not commit `.pem` files, JWT keys, environment secrets, SQLite databases or real user data.

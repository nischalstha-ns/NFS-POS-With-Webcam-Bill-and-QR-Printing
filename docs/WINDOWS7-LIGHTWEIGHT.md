# NFS-POS on Windows 7 (2 GB RAM, dual-core) — verified verdict

## Short answer

**Current NFS-POS does NOT run "maja le" directly on Windows 7.**
The shop PC can still be used, but not as the Docker/Node server.

| Part | Current requirement | Windows 7 |
|---|---|---|
| Docker Desktop | Windows 10 22H2 / 11, WSL2, 8 GB RAM (Docker docs) | ❌ No |
| Node.js | frontend `>=20.9.0`, backend `>=20` (package.json engines) | ❌ Official Node 20.9+ does not run on Win7; last hackable build is 20.2.0 with `NODE_SKIP_PLATFORM_CHECK=1`, unsupported |
| Native modules | better-sqlite3, Prisma engines, usb | ❌ Prebuilds/toolchain for Win7 not guaranteed |
| Browser | modern JS (Next 16 / React 19) | ⚠️ Firefox 115 ESR (last Win7 Firefox, patches to Mar 2027) or Chrome 109 (unpatched since 2023) |
| RAM | low-end profile caps stack ~700 MB | ⚠️ 2 GB is enough for the stack on Linux, not for Docker Desktop on Windows |

## Route A (recommended): same PC, lightweight Linux

Install antiX / MX Linux XFCE (dual-boot or replace Win7), then:

```bash
docker compose -f docker-compose.yml -f docker-compose.lowend.yml up -d
```

or native Node 20 + `npm ci` in backend/frontend. This is the only route
where the 2 GB dual-core PC is both server and till, offline, with printer/
scanner attached. NOT TESTED on the shop PC yet — antiX install errored
once; send the error photo before retrying.

## Route B: Windows 7 as browser terminal only

Keep Win7, run NFS-POS server on another device on shop Wi-Fi (newer laptop,
mini-PC, Raspberry Pi). On the Win7 PC:

1. Install Firefox 115 ESR (only patched Win7 browser).
2. Double-click `NFS-POS-Win7-Terminal.bat`, enter server IP.
3. Billing happens in browser; data stays on server device.
4. USB printer/scanner must attach to server device, not Win7 PC
   (network/shared printer may work, NOT TESTED).

Performance on 2 GB: one tab only, close other apps, disable browser
animations/extensions, wired LAN if possible.

## Route C (not recommended): portable Node 20.2 hack

Node 20.2.0 zip + `NODE_SKIP_PLATFORM_CHECK=1` can start Node on Win7, but
frontend needs >=20.9, native modules may fail to load/build, and there are
no security updates for Win7/Node. Do not run shop billing this way.

## Security

Windows 7 has had no security updates since Jan 2023. Keep it offline or
LAN-only, never for banking/passwords, and plan Route A or a newer till PC.

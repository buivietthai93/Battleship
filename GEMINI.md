# DrakenGame Project Workflow Rules

- **Project folder:** `D:\dowload\drakengame` (multi-game portal: Hải Chiến 1v1, 2048 Classic + Solo 1v1, Cờ Caro 1v1, Cờ Vua Hoàng Gia 1v1 & AI).
- **Production Render URL:** `https://drakengames.onrender.com/` (auto-deploys from `origin/main` at `https://github.com/buivietthai93/Battleship.git`).
- **Auto Git Push after edits:** Every time the user asks to edit, fix, or add features to this project:
  1. Complete and verify the changes (syntax check / tests as appropriate).
  2. Never stage or commit sensitive/local files (`.env`, `data.json`, `*.bak`, `node_modules/`).
  3. Automatically run `git add`, `git commit` (with a clear commit message), and `git push origin main` without waiting to ask the user first.
- **Command style:** Prefer simple, prefix-matchable `git` and `node` commands so the user's "Always allow" approvals apply cleanly.

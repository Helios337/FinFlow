# FinFlow dashboard

React 19 and TypeScript single-page app for the FinFlow API.
See the [project README](../README.md) for the product overview.

## Commands

```bash
npm install
npm run dev        # http://localhost:5173, proxies /api to FINFLOW_API_URL (default http://localhost:8000)
npm run typecheck
npm run lint       # oxlint
npm test           # vitest
npm run build      # production bundle in dist/
```

Set `PORT` to change the dev server port and `FINFLOW_API_URL` to point at another API.

## Structure

- `src/pages/` - one module per route, loaded on demand.
- `src/components/` - layout, UI primitives (`ui.tsx`) and charts (`charts.tsx`).
- `src/lib/` - API client, formatting, URL-state hooks and the acting-user session.
- `src/index.css` - Tailwind v4 theme tokens for light and dark mode.

Filters and pagination live in the URL, so every view can be linked and survives a reload.

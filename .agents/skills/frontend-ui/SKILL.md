---
name: frontend-ui
description: Frontend UI development skill for React components, Zustand stores, Cytoscape graph rendering, TipTap editor, and styling in the KGMS frontend.
---

# Frontend UI Skill

## Scope
This skill covers all frontend development in `frontend/src/`:
- `components/` — React JSX components
- `stores/` — Zustand state stores
- `lib/api.js` — API client functions
- `lib/mockData.js` — Fallback mock data
- `index.css` — Global styles and design system
- `App.jsx` — Root application layout

## Key Components
| Component | Purpose |
|-----------|---------|
| App.jsx | Root layout, tab navigation, health status footer |
| Sidebar.jsx | Note list, search, sort, create/delete |
| NoteEditor.jsx | TipTap rich text editor, image upload, consolidation trigger |
| GraphCanvas.jsx | Cytoscape.js graph rendering with layout controls |
| GraphControls.jsx | Layout mode, zoom, expand/collapse controls |
| QueryPanel.jsx | Natural language + structural graph queries |
| StagingInbox.jsx | Pending AI suggestions with approve/dismiss |
| OptimizationPanel.jsx | Quick Fix scans + Deep Analysis triggers |
| ImageUpload.jsx | Drag-and-drop image upload zone |

## Boundary Conditions
- **Always** use `isLocalNote(id)` helper to check if a note is local (not string prefix)
- **Always** use `editor.getHTML()` not `editor.getText()` for content
- **Always** import `toast` from `react-hot-toast` for user-facing errors
- **Never** use `console.error()` for user-facing failures — use `toast.error()`
- Mock data is fallback-only; always attempt API first via `api.isBackendOnline()`
- CytoscapeComponent expects a flat array of elements — normalize `{nodes, edges}` to `[...nodes, ...edges]`

## Design System Variables
```css
--bg-primary: #09090b
--bg-secondary: #18181b
--accent-violet: #8b5cf6
--accent-cyan: #06b6d4
--node-definition: #3b82f6  /* Blue */
--node-feature: #8b5cf6     /* Purple */
--node-pro: #22c55e         /* Green */
--node-con: #ef4444         /* Red */
--node-example: #f59e0b     /* Orange */
```

## Semantic Type Indicators
| Type | Color | Symbol | Meaning |
|------|-------|--------|---------|
| Definition | Blue 🔵 | 📘 | Core concepts |
| Feature | Purple 🟣 | ⚙️ | Properties/mechanisms |
| Pro | Green 🟢 | ↑ | Advantages |
| Con | Red 🔴 | ↓ | Disadvantages |
| Example | Orange 🟠 | 💡 | Use cases |
